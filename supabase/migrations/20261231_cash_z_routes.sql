-- Маршруты точек для черновиков дня (Оля, 28.12.2026: «По маршрутам вообще удобно. А маршруты прописаны у нас в НТТ. Склад НТТ»).
-- Маршрут точки — «Регион» её склада вида НТТ в один-эс. Склад находится по названию точки, а если такого названия нет — по подразделению.
-- Только чтение: точки, которые за два месяца сдавали в эту кассу, и только тому, кто видит журнал этой кассы. В один-эс ничего не пишется.
create or replace function app_private.cash_routes_fn(p jsonb) returns jsonb language plpgsql stable security definer set search_path to '' set jit to 'off' as $$
declare v_desk uuid := nullif(p->>'desk', '')::uuid;
begin
  if auth.uid() is null or not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_desk is null or not app_private.desk_ok(v_desk) or not exists (select 1 from public.cash_desks k where k.id = v_desk and k.active) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return (with ok as materialized (select k.company_id from app_private.cash_ok_set() k where k.desk_id = v_desk),
    w as materialized (select app_private.cash_wait_nm(r.data->>'Наименование') nm, app_private.cash_wait_nm(app_private.onec_ref_name(r.data->>'Подразделение')) dn,
        nullif(regexp_replace(btrim(coalesce(app_private.onec_ref_name(r.data->>'Регион'), '')), '\s+', ' ', 'g'), '') route
      from public.onec_raw r where r.meta = 'Справочник.Склады' and not r.removed and r.data->>'ВидСклада' = 'Перечисление.ВидыСкладов:НТТ' and coalesce((r.data->>'ПометкаУдаления')::boolean, false) is false),
    pt as (select distinct on (q.key) q.* from (select coalesce(o.counterparty_id::text, 'n:' || o.counterparty_name) key, app_private.cash_wait_nm(o.counterparty_name) nm, o.op_at,
          app_private.cash_wait_nm(coalesce(o.onec->>'dept', app_private.onec_ref_name('Справочник.Подразделения:' || o.dept_1c))) dn
        from public.cash_ops o where o.desk_id = v_desk and o.op_at > now() - interval '60 days' and o.direction = 'in' and o.kind = 'retail' and o.cancelled_at is null
         and coalesce(o.counterparty_name, '') <> '' and exists (select 1 from ok where ok.company_id is not distinct from o.company_id)) q order by q.key, q.op_at desc),
    -- по названию или по подразделению подошли склады разных маршрутов — маршрут не угадываем
    z as (select pt.key, coalesce((select min(w.route) from w where w.nm = pt.nm having count(distinct w.route) = 1),
        (select min(w.route) from w where w.dn = pt.dn and pt.dn like 'тт %' having count(distinct w.route) = 1)) route from pt)
    select jsonb_build_object('desk', v_desk, 'rows', coalesce(jsonb_agg(jsonb_build_object('key', z.key, 'route', z.route) order by z.key) filter (where z.route is not null), '[]'::jsonb)) from z);
end $$;
create or replace function public.cash_routes(p jsonb) returns jsonb language sql stable set search_path to '' as $$ select app_private.out_mask(app_private.cash_routes_fn(p)) $$;
do $$
declare f text;
begin
  foreach f in array array['app_private.cash_routes_fn(jsonb)', 'public.cash_routes(jsonb)'] loop
    execute format('revoke all on function %s from public, anon', f); execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
notify pgrst, 'reload schema';
