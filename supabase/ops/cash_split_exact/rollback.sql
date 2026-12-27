-- Откат 20261228_cash_split_exact.sql: сверка и образцы как в 20261226_cash_split_contracts.sql. Данные не трогаются, повторять можно.
begin;
do $$ begin if to_regprocedure('app_private.cash_1c_ct_diff(public.cash_ops, jsonb)') is null then return; end if;
execute $q$
create or replace function app_private.cash_1c_ct_diff(o public.cash_ops, p_data jsonb) returns boolean language sql stable security definer set search_path to '' as $f$
  with a as (select contract c, sum(amt) s from (select s.contract, s.amt from app_private.cash_split s where s.op_id = o.id and s.off_at is null
        union all select o.contract_1c, o.amount where o.contract_1c is not null and not exists (select 1 from app_private.cash_split s where s.op_id = o.id and s.off_at is null)) z group by 1),
    b as (select split_part(e->>'ДоговорКонтрагента', ':', 2) c, sum((e->>'СуммаПлатежа')::numeric) s from jsonb_array_elements(case when jsonb_typeof(p_data->'ТЧ.РасшифровкаПлатежа') = 'array' then p_data->'ТЧ.РасшифровкаПлатежа' else '[]' end) e where e->>'ДоговорКонтрагента' <> '' group by 1)
  select exists (select 1 from a) and exists (select 1 from b) and exists (select 1 from a full join b using (c) where a.s is distinct from b.s) $f$;
$q$; end $$;
do $do$
declare e record; d text; n int; fn regprocedure := to_regprocedure('app_private.cash_1c_split_doc(bigint,jsonb,text,text)');
begin
  if fn is null then return; end if;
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
    if position(e.b in d) > 0 then execute replace(d, e.b, e.a); end if;
  end loop;
end $do$;
commit;
