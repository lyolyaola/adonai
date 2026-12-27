-- «Заказы»: в выборе клиента видны все покупатели, а не 2000 первых попавшихся (Оля 27.12.2026: «Да, исправь»). Права и данные те же.
CREATE OR REPLACE FUNCTION app_private.sales_clients__raw(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_ag bigint := app_private.my_agent(); v_q text := lower(btrim(coalesce(p->>'q','')));
begin
  if not app_private.acc_view('sales.orders') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return coalesce((select jsonb_agg(x order by x->>'route' nulls last, (x->>'sort')::int, x->>'name') from (
    select jsonb_build_object('id', c.id, 'name', c.name, 'code', c.code, 'kind', c.kind,
      'route_id', rc.route_id, 'route', r.name, 'sort', coalesce(rc.sort, 0)) x
    from public.counterparties c
    left join lateral (select rc.route_id, rc.sort from public.route_clients rc join public.sales_routes r2 on r2.id = rc.route_id
      where rc.counterparty_id = c.id and (v_ag is null or r2.agent_id = v_ag) order by rc.sort limit 1) rc on true
    left join public.sales_routes r on r.id = rc.route_id
    where (rc.route_id is not null or (v_ag is null and c.kind in ('buyer','external','shop')))
      and (v_q = '' or lower(c.name) like '%' || v_q || '%' or c.code like v_q || '%')) s), '[]');
end $function$;
