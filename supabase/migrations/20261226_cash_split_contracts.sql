-- CASH-ALL-001 (Дот, 26.12.2026): один ордер по нескольким договорам уходит в один-эс одним документом. Договор, статья и счета — у каждой строки свои.
-- Так устроены такие ордера в самой один-эс (149 за 2026 год, до трёх договоров): договор и статья в шапке пустые, у строки договор свой, статья — из её договора,
-- организация и контрагент общие. Счета расчётов и НДС зависят от договора, поэтому строка берёт их из прошлого ордера этого же договора.
-- Деньги не размножаются: ордер на сайте один, документ один, сумма строк равна сумме ордера. Ставится после 20261225_cash_join.sql. Откат: supabase/ops/cash_split_contracts/rollback.sql
begin;
do $$ begin if to_regprocedure('app_private.cash_pur_text(bigint,text)') is null then raise exception 'сначала 20261225_cash_join.sql'; end if; end $$;

-- документ по нескольким договорам: f — уже собранная шапка, p_it — статья из прежнего соответствия, p_st — статья образца
create or replace function app_private.cash_1c_split_doc(p_op bigint, f jsonb, p_it text, p_st text) returns jsonb language plpgsql stable security definer set search_path to '' as $f$
declare o public.cash_ops; org text; every text; l jsonb;
begin
  select * into o from public.cash_ops where id = p_op; org := app_private.cash_1c_org(o.desk_id, o.company_id);
  if exists (select 1 from app_private.cash_split s left join public.onec_contracts c on c.code_1c = s.contract where s.op_id = p_op and s.off_at is null
      and (c.code_1c is null or c.deleted or not app_private.cash_1c_contract_ok(s.contract, o.counterparty_id))) then return jsonb_build_object('err', 'contract'); end if;
  if exists (select 1 from app_private.cash_split s join public.onec_contracts c on c.code_1c = s.contract where s.op_id = p_op and s.off_at is null and c.org_1c is distinct from org) then return jsonb_build_object('err', 'contract_org'); end if;
  if (select sum(s.amt) from app_private.cash_split s where s.op_id = p_op and s.off_at is null) is distinct from o.amount then return jsonb_build_object('err', 'split'); end if;
  -- статья: у строки — из её договора. Выбрали в ордере статью, которой нет ни у одного договора этого контрагента, — значит, её и хотели во все строки
  every := case when o.item_1c is null then p_it
    when not exists (select 1 from public.onec_contracts z join public.onec_partners t on t.code_1c = z.partner_1c where t.counterparty_id = o.counterparty_id and z.org_1c = org and not z.deleted
      and app_private.cash_contract_info(z.code_1c)->>'item' = o.item_1c) then o.item_1c end;
  with s as (select x.contract, case when coalesce((r.data->>'ВестиПоДокументамРасчетовСКонтрагентом')::boolean, false) and x.doc like 'Документ.%' and x.doc !~ 'Ордер|Поручение|Корректировка' then x.doc else '' end doc, x.amt, x.line
      from app_private.cash_split x left join public.onec_raw r on r.meta = 'Справочник.ДоговорыКонтрагентов' and r.id = x.contract where x.op_id = p_op and x.off_at is null),
    g as (select contract, doc, sum(amt) amt, min(line) line from s group by 1, 2),
    c as (select z.contract, coalesce(every, app_private.cash_contract_info(z.contract)->>'item', o.item_1c, p_st) item,
        (select r.meta || ':' || r.id from (select coalesce(q.onec_id, y.uid) rid, q.op_at from public.cash_ops q left join app_private.cash_1c y on y.op_id = q.id and y.acked > 0
             where q.kind = o.kind and q.cancelled_at is null and q.id <> o.id and q.counterparty_id = o.counterparty_id and (q.onec_id is not null or y.op_id is not null)
               and (q.contract_1c = z.contract or q.onec->'pays' @> jsonb_build_array(jsonb_build_object('contract', z.contract)) or exists (select 1 from app_private.cash_split w where w.op_id = q.id and w.contract = z.contract and w.off_at is null))) q
           join public.onec_raw r on r.meta = f->>'meta' and r.id = q.rid and not r.removed and split_part(r.data->>'ВидОперации', ':', 2) = f->>'vid'
          where exists (select 1 from jsonb_array_elements(case when jsonb_typeof(r.data->'ТЧ.РасшифровкаПлатежа') = 'array' then r.data->'ТЧ.РасшифровкаПлатежа' else '[]' end) e where e->>'ДоговорКонтрагента' = 'Справочник.ДоговорыКонтрагентов:' || z.contract)
          order by q.op_at desc limit 1) sample
      from (select distinct contract from g) z)
  select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('sum', g.amt::text, 'doc', g.doc, 'contract', 'Справочник.ДоговорыКонтрагентов:' || g.contract, 'item', c.item, 'sample', c.sample)) order by g.line) into l from g join c using (contract);
  return jsonb_build_object('f', (f - 'item') || jsonb_build_object('contract', '*'), 'lines', l);
end $f$;

-- в один-эс у того же ордера другие договоры или суммы по ним (набрали вручную иначе или поправили там)
create or replace function app_private.cash_1c_ct_diff(o public.cash_ops, p_data jsonb) returns boolean language sql stable security definer set search_path to '' as $f$
  with a as (select contract c, sum(amt) s from (select s.contract, s.amt from app_private.cash_split s where s.op_id = o.id and s.off_at is null
        union all select o.contract_1c, o.amount where o.contract_1c is not null and not exists (select 1 from app_private.cash_split s where s.op_id = o.id and s.off_at is null)) z group by 1),
    b as (select split_part(e->>'ДоговорКонтрагента', ':', 2) c, sum((e->>'СуммаПлатежа')::numeric) s from jsonb_array_elements(case when jsonb_typeof(p_data->'ТЧ.РасшифровкаПлатежа') = 'array' then p_data->'ТЧ.РасшифровкаПлатежа' else '[]' end) e where e->>'ДоговорКонтрагента' <> '' group by 1)
  select exists (select 1 from a) and exists (select 1 from b) and exists (select 1 from a full join b using (c) where a.s is distinct from b.s) $f$;
revoke all on function app_private.cash_1c_split_doc(bigint, jsonb, text, text), app_private.cash_1c_ct_diff(public.cash_ops, jsonb) from public, anon, authenticated;

-- Точечные правки: каждое место обязано найтись ровно один раз, иначе миграция останавливается целиком.
do $do$
declare e record; d text; n int;
begin
  for e in select * from (values
    ('app_private.cash_1c_doc(bigint)', $a$> 1 then return jsonb_build_object('err', 'split'); end if;$a$,
      $b$> 1 then return app_private.cash_1c_split_doc(o.id, f, (select m.dst from app_private.cash_1c_map m where m.kind = 'item' and m.src = o.item_id::text), st); end if;$b$),
    -- у строки такого ордера свои договор, статья и образец: «line=сумма накладная|договор|статья|образец»
    ('public.exchange_cash_queue(text,integer)', $a$for x in select e->>'sum' v, e->>'doc' doc from$a$, $b$for x in select e->>'sum' v, e->>'doc' || case when e ? 'contract' then concat('|', e->>'contract', '|', e->>'item', '|', e->>'sample') else '' end doc from$b$),
    -- связали с набранным вручную, а договоры в нём другие: сразу видно «не совпадает»
    ('app_private.cash_1c_fn(jsonb)', $a$acked_at = greatest(now(), r.at)$a$, $b$acked_at = case when app_private.cash_1c_ct_diff(o, r.data) then r.at - interval '1 millisecond' else greatest(now(), r.at) end$b$),
    ('app_private.cash_1c_state(app_private.cash_1c,public.cash_ops)', $a$is distinct from o.amount then k := 'sum'; end if;$a$, $b$is distinct from o.amount then k := 'sum';
      elsif o.cancelled_at is null and app_private.cash_1c_ct_diff(o, r.data) then k := 'ct'; end if;$b$)
  ) v(fn, a, b) loop
    d := pg_get_functiondef(e.fn::regprocedure);
    continue when position(e.b in d) > 0;
    n := (length(d) - length(replace(d, e.a, ''))) / length(e.a);
    if n <> 1 then raise exception '%: место для правки найдено % раз: %', e.fn, n, left(e.a, 60); end if;
    execute replace(d, e.a, e.b);
  end loop;
end $do$;
commit;
