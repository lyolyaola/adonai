-- Статья и показатели ордера — из договора контрагента, как в один-эс (Оля, 24.12.2026: «Статья должна подтягиваться из договора контрагента»;
-- «и ответственный, и все остальное»). Договоры целиком уже лежат в onec_raw, обмен не меняется, в один-эс ничего не пишется.
-- Ставится после 20261224_cash_to_1c.sql. Откат: supabase/ops/cash_contract_fields/rollback.sql
begin;
do $$ begin if to_regprocedure('app_private.cash_1c_fn(jsonb)') is null then raise exception 'сначала 20261224_cash_to_1c.sql'; end if; end $$;

alter table public.cash_ops add column if not exists item_1c text;
comment on column public.cash_ops.item_1c is 'Статья движения денежных средств один-эс (ссылка), из договора или выбранная в ордере';

-- Показатели договора, нужные в ордере; пустые не отдаются. Лимит и отсрочка — только если в договоре включён их контроль.
create or replace function app_private.cash_contract_info(p_contract text) returns jsonb language sql stable security definer set search_path to '' as $f$
  select jsonb_strip_nulls(jsonb_build_object(
      'item', (select r.meta || ':' || r.id from public.onec_raw r where r.meta = split_part(d->>'ОсновнаяСтатьяДвиженияДенежныхСредств', ':', 1) and r.id = split_part(d->>'ОсновнаяСтатьяДвиженияДенежныхСредств', ':', 2)
        and r.meta = 'Справочник.СтатьиДвиженияДенежныхСредств' and not r.removed and not coalesce((r.data->>'ЭтоГруппа')::boolean, false) and not coalesce((r.data->>'ПометкаУдаления')::boolean, false)),
      'agent', coalesce((select h.name from public.onec_persons h where h.code_1c = split_part(d->>'Агент', ':', 2)), app_private.onec_ref_name(d->>'Агент')),
      'region', app_private.onec_ref_name(d->>'Регион'),
      'form', nullif(btrim(d->>'ФормаРасчетов'), ''),
      'limit', case when d->>'КонтролироватьСуммуЗадолженности' = 'true' and d->>'ДопустимаяСуммаЗадолженности' ~ '^[0-9.]+$' then nullif((d->>'ДопустимаяСуммаЗадолженности')::numeric, 0) end,
      'days', case when d->>'КонтролироватьЧислоДнейЗадолженности' = 'true' and d->>'ДопустимоеЧислоДнейЗадолженности' ~ '^[0-9.]+$' then nullif((d->>'ДопустимоеЧислоДнейЗадолженности')::numeric, 0) end,
      'till', case when d->>'СрокДействия' ~ '^(19[8-9]|2)\d+-\d\d-\d\d' then left(d->>'СрокДействия', 10) end,
      'comment', nullif(btrim(d->>'Комментарий'), '')))
    from (select r.data d from public.onec_raw r where r.meta = 'Справочник.ДоговорыКонтрагентов' and r.id = p_contract) x $f$;
revoke all on function app_private.cash_contract_info(text) from public, anon, authenticated;

create or replace function app_private.cash_item_1c_ok(p_item text) returns boolean language sql stable security definer set search_path to '' as $f$
  select exists (select 1 from jsonb_array_elements(app_private.cash_1c_options('item')) e where e->>'id' = p_item) $f$;
revoke all on function app_private.cash_item_1c_ok(text) from public, anon, authenticated;

-- Точечные правки функций: каждое место обязано найтись ровно один раз, иначе миграция останавливается целиком.
do $do$
declare e record; d text; n int;
begin
  for e in select * from (values
    -- форма: к договорам — их показатели, и список статей один-эс
    ('app_private.cash_1c_fn(jsonb)', $a$'name', c.name, 'kind', c.kind) order by c.last$a$, $b$'name', c.name, 'kind', c.kind, 'info', app_private.cash_contract_info(c.code_1c)) order by c.last$b$),
    ('app_private.cash_1c_fn(jsonb)', $a$      'shops', case when p->>'kind' = 'retail'$a$, $b$      'items', case when (select k.who from app_private.cash_1c_kind(p->>'kind') k) = 'contract' then app_private.cash_1c_options('item') end,
      'shops', case when p->>'kind' = 'retail'$b$),
    -- документ для один-эс: статья ордера, затем прежнее соответствие статей, затем статья договора
    ('app_private.cash_1c_doc(bigint)', $a$  it := (select m.dst from app_private.cash_1c_map m where m.kind = 'item' and m.src = o.item_id::text);$a$,
      $b$  it := coalesce(o.item_1c, (select m.dst from app_private.cash_1c_map m where m.kind = 'item' and m.src = o.item_id::text), case when k.who = 'contract' then app_private.cash_contract_info(o.contract_1c)->>'item' end);$b$),
    -- запись
    ('app_private.cash_op_save_ho(jsonb)', $a$  if p ? 'handovers' then$a$, $b$  if o.onec_id is null and (p ? 'item_1c' or o.item_1c is not null) then
    v_sh := case when exists (select 1 from app_private.cash_1c_kind(o.kind) k where k.who = 'contract') then case when p ? 'item_1c' then nullif(p->>'item_1c', '') else o.item_1c end end;
    if v_sh is not null and v_sh is distinct from o.item_1c and not app_private.cash_item_1c_ok(v_sh) then raise exception using errcode = '22023', message = 'bad_item'; end if;
    update public.cash_ops set item_1c = v_sh where id = v_id and item_1c is distinct from v_sh;
  end if;
  if p ? 'handovers' then$b$),
    -- журнал и карточка
    ('app_private.cash_journal(jsonb)', $a$o.onec_op, o.contract_1c,$a$, $b$o.onec_op, o.contract_1c, o.item_1c,$b$),
    ('app_private.cash_journal(jsonb)', $a$coalesce(o.onec->>'item', (select i.name_ru$a$, $b$coalesce(o.onec->>'item', app_private.onec_ref_name(o.item_1c), (select i.name_ru$b$)
  ) v(fn, a, b) loop
    d := pg_get_functiondef(e.fn::regprocedure);
    continue when position(e.b in d) > 0;
    n := (length(d) - length(replace(d, e.a, ''))) / length(e.a);
    if n <> 1 then raise exception '%: место для правки найдено % раз: %', e.fn, n, left(e.a, 60); end if;
    execute replace(d, e.a, e.b);
  end loop;
end $do$;
commit;
