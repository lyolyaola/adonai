-- Касса, отбор «Контрагент»: чужие кассы и точки в подсказке не видны. Это часть 5 из visibility_fix, вынесена, чтобы выпустить кассу
-- отдельно от молока, погрузочного листа и рейсов (они ждут своего «да»). Когда будет выпускаться visibility_fix, часть 5 оттуда убрать:
-- после cash_join функция cash_who уже новее. Данные не меняются. Откат: supabase/ops/cash_who/rollback.sql
do $do$
declare d text;
begin
  d := (select md5(regexp_replace(prosrc, '\s+', '', 'g')) from pg_proc where oid = 'app_private.cash_who(jsonb)'::regprocedure);
  if d <> 'a691853cbbc9f792580177a702b9ecc7' and position('v_all' in (select prosrc from pg_proc where oid = 'app_private.cash_who(jsonb)'::regprocedure)) = 0 then
    raise exception 'cash_a_who: cash_who изменилась'; end if;
end $do$;

CREATE OR REPLACE FUNCTION app_private.cash_who(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v text := btrim(coalesce(p->>'q', '')); v_only text := nullif(p->>'only', ''); v_like text;
  v_all boolean := app_private.acc_view('ref.cps'); v_dk uuid[]; v_ck uuid[]; v_cp bigint[] := '{}'; v_nm text[] := '{}';
begin
  if not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  -- те же кассы и организации, что в app_private.cash_journal: чужих названий в подсказке нет
  v_dk := array(select k.id from public.cash_desks k where app_private.desk_ok(k.id));
  v_ck := array(select c.id from public.bank_companies c where app_private.co_ok(c.id));
  if not v_all then
    select coalesce(array_agg(distinct o.counterparty_id) filter (where o.counterparty_id is not null), '{}'),
           coalesce(array_agg(distinct o.counterparty_name) filter (where o.counterparty_id is null and o.counterparty_name <> ''), '{}')
      into v_cp, v_nm from public.cash_ops o where o.desk_id = any(v_dk) and (o.company_id is null or o.company_id = any(v_ck));
  end if;
  v_like := '%' || replace(replace(v, '%', ''), '_', '') || '%';
  return coalesce((select json_agg(z) from (
    (select 'cp' t, c.id::text id, c.name, c.code sub from public.counterparties c
      where c.kind <> 'bank' and (v_all or c.id = any(v_cp)) and (v = '' or c.name ilike v_like or c.code like v_like or exists (select 1 from unnest(c.names) n where n ilike v_like))
        and (v_only is null or v_only = 'cp')
        and (v_only <> 'head' or v_only is null or true)
      order by (c.name ilike v || '%') desc, c.last_op desc nulls last limit 15)
    union all
    (select 'cp' t, c.id::text, c.name, c.code from public.counterparties c
      where v_only = 'head' and c.kind <> 'bank' and (v_all or c.id = any(v_cp) or exists (select 1 from public.counterparties cv where cv.parent_id = c.id and cv.id = any(v_cp))) and (v = '' or c.name ilike v_like or c.code like v_like)
        and (exists (select 1 from public.counterparties ch where ch.parent_id = c.id) or v <> '')
      order by (c.name ilike v || '%') desc, c.last_op desc nulls last limit 15)
    union all
    (select 'user', u.user_id::text, u.full_name, null from public.app_users u
      where v_only is null and u.status = 'approved' and coalesce(u.full_name, '') <> '' and (v_all or u.full_name = any(v_nm)) and (v = '' or u.full_name ilike v_like)
      order by u.full_name limit 10)
    union all
    (select 'point', pt.id::text, pt.name, pt.city from public.cash_points pt
      where v_only is null and pt.active and (v_all or pt.desk_id = any(v_dk) and (pt.company_id is null or pt.company_id = any(v_ck))) and (v = '' or pt.name ilike v_like or pt.city ilike v_like or pt.terminal like v_like)
      order by pt.city, pt.name limit case when v = '' then 60 else 15 end)
    union all
    (select 'name', null, n.counterparty_name, null from (select distinct o.counterparty_name from public.cash_ops o
       where o.counterparty_id is null and coalesce(o.counterparty_name, '') <> ''
         and o.desk_id = any(v_dk) and (o.company_id is null or o.company_id = any(v_ck))) n
      where v_only is null and (v = '' or n.counterparty_name ilike v_like) order by 3 limit 10)
  ) z), '[]'::json);
end $function$;

notify pgrst, 'reload schema';
