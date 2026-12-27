-- Проверка Дота за 26.12.2026: ордер по нескольким договорам сверяется с один-эс точнее. Данные не меняются. Откат: supabase/ops/cash_split_exact/rollback.sql
-- 1) та же сумма, но закрыта другая накладная — «не совпадает» (если оплату разбил человек и договор ведётся по накладным);
-- 2) в документе один-эс нет расшифровки — раньше считалось, что сошлось;
-- 3) у договора ещё не было своего ордера — строка уходила без образца и взяла бы счета и НДС чужого договора; теперь ордер ждёт с причиной «такого ордера ещё не было».
--    Уже принятый один-эс ордер — образец сам себе, поэтому правка отправленного не застревает.
begin;
-- в один-эс у того же ордера другие договоры, накладные или суммы по ним (набрали вручную иначе или поправили там)
create or replace function app_private.cash_1c_ct_diff(o public.cash_ops, p_data jsonb) returns boolean language sql stable security definer set search_path to '' as $f$
  with sp as (select s.contract c, s.doc, s.amt from app_private.cash_split s where s.op_id = o.id and s.off_at is null),
    want as (select c, doc, amt from sp union all select o.contract_1c, null, o.amount
       where o.contract_1c is not null and (select k.who from app_private.cash_1c_kind(o.kind) k) = 'contract' and not exists (select 1 from sp)),
    byd as (select w.c, exists (select 1 from sp) and coalesce((select (r.data->>'ВестиПоДокументамРасчетовСКонтрагентом')::boolean from public.onec_raw r where r.meta = 'Справочник.ДоговорыКонтрагентов' and r.id = w.c), false) y from (select distinct c from want) w),
    rows as (select split_part(e->>'ДоговорКонтрагента', ':', 2) c, e->>'ДокументРасчетовСКонтрагентом' doc, (e->>'СуммаПлатежа')::numeric amt
       from jsonb_array_elements(case when jsonb_typeof(p_data->'ТЧ.РасшифровкаПлатежа') = 'array' then p_data->'ТЧ.РасшифровкаПлатежа' else '[]' end) e where e->>'ДоговорКонтрагента' <> ''),
    -- без разбивки договор может стоять только в шапке; у разбитой оплаты строки обязаны быть
    have as (select c, doc, amt from rows union all select split_part(p_data->>'ДоговорКонтрагента', ':', 2), null, (p_data->>'СуммаДокумента')::numeric
       where p_data->>'ДоговорКонтрагента' <> '' and not exists (select 1 from rows) and not exists (select 1 from sp)),
    a as (select w.c, case when b.y and w.doc like 'Документ.%' and w.doc !~ 'Ордер|Поручение|Корректировка' then w.doc else '' end d, sum(w.amt) s from want w left join byd b on b.c = w.c group by 1, 2),
    b as (select h.c, case when b.y and h.doc like 'Документ.%' and h.doc !~ 'Ордер|Поручение|Корректировка' then h.doc else '' end d, sum(h.amt) s from have h left join byd b on b.c = h.c group by 1, 2)
  select exists (select 1 from a) and exists (select 1 from a full join b using (c, d) where a.s is distinct from b.s) $f$;
revoke all on function app_private.cash_1c_ct_diff(public.cash_ops, jsonb) from public, anon, authenticated;

-- каждое место обязано найтись ровно один раз, иначе миграция останавливается целиком
do $do$
declare e record; d text; n int; fn regprocedure := to_regprocedure('app_private.cash_1c_split_doc(bigint,jsonb,text,text)');
begin
  if fn is null then raise exception 'нет функции app_private.cash_1c_split_doc(bigint,jsonb,text,text)'; end if;
  for e in select * from (values
    ($a$where q.kind = o.kind and q.cancelled_at is null and q.id <> o.id and q.counterparty_id = o.counterparty_id$a$,
      $b$where q.kind = o.kind and q.cancelled_at is null and (q.id <> o.id or y.acked > 0) and q.counterparty_id = o.counterparty_id$b$),
    ($a$(select r.meta || ':' || r.id from (select coalesce(q.onec_id, y.uid) rid, q.op_at from$a$,
      $b$(select r.meta || ':' || r.id from (select coalesce(q.onec_id, y.uid) rid, q.op_at, q.id = o.id own from$b$),
    ($a$order by q.op_at desc limit 1) sample$a$,
      $b$order by q.own, q.op_at desc limit 1) sample$b$),
    ($a$  return jsonb_build_object('f', (f - 'item')$a$,
      $b$  if exists (select 1 from jsonb_array_elements(l) e where not e ? 'sample') then return jsonb_build_object('err', 'sample'); end if;
  return jsonb_build_object('f', (f - 'item')$b$)
  ) v(a, b) loop
    d := pg_get_functiondef(fn);
    continue when position(e.b in d) > 0;
    n := (length(d) - length(replace(d, e.a, ''))) / length(e.a);
    if n <> 1 then raise exception '%: место для правки найдено % раз: %', fn, n, left(e.a, 60); end if;
    execute replace(d, e.a, e.b);
  end loop;
end $do$;
commit;
