-- Откат 20261228200000_fop_cash.sql: лимит снова считается только по банку. ВНИМАНИЕ: загруженные наличные чеки удаляются вместе с таблицей.
-- Сначала вернуть прежний сайт. Банк, касса и права не затрагиваются.
begin;
CREATE OR REPLACE FUNCTION app_private.app_tax_limits__raw(p_year integer DEFAULT NULL::integer)
 RETURNS json
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  today date := (now() at time zone 'Europe/Kyiv')::date;
  y int := coalesce(p_year, extract(year from (now() at time zone 'Europe/Kyiv'))::int);
  f date := make_date(y, 1, 1);
  t date := least(make_date(y, 12, 31), today);
  r json;
begin
  if y < 2020 or y > 2100 then raise exception using errcode = '22023', message = 'bad_year'; end if;
  with inc as (
    select d.owner_tax_id code, sum(d.amount) v from public.bank_daily d
     where d.day between f and t and d.direction = 'C' and coalesce(d.internal_kind, '') not in ('self', 'cash_own') and not d.refund
     group by 1),
  co as (
    select c.id, c.name, c.tax_id, c.tax_group, c.tax_group_confirmed, l.limit_uah, coalesce(i.v, 0) v
      from public.bank_companies c
      left join public.tax_limits l on l.year = y and l.grp = c.tax_group
      left join inc i on i.code = c.tax_id)
  select json_agg(json_build_object('id', id, 'k', name, 'code', tax_id, 'g', tax_group, 'ok', tax_group_confirmed,
      'lim', limit_uah, 'v', round(v, 2), 'pct', case when limit_uah > 0 then round(100 * v / limit_uah, 1) end)
    order by (case when limit_uah > 0 then v / limit_uah end) desc nulls last, v desc) into r from co;
  return json_build_object('dataset', 'limits', 'year', y, 'from', f, 'to', t, 'edit', app_private.can_tax_group(),
    'source', (select min(source) from public.tax_limits where year = y),
    'limits', (select json_object_agg(grp, limit_uah) from public.tax_limits where year = y),
    'rows', coalesce(r, '[]'::json));
end $function$;
do $$
declare x text; d text;
begin
  foreach x in array array['app_private.home_issues()', 'app_private.morning_brief()', 'app_private.digest_data(uuid,date,timestamptz)'] loop
    d := pg_get_functiondef(x::regprocedure);
    if position('app_private.fop_income(make_date(v_year, 1, 1), v_today) d' in d) > 0 then execute replace(d, 'app_private.fop_income(make_date(v_year, 1, 1), v_today) d', 'public.bank_daily d'); end if;
  end loop;
end $$;
drop function if exists public.fop_cash_open(jsonb), public.fop_cash_save(jsonb), public.fop_cash_del(jsonb),
  app_private.fop_fee(date, date), app_private.fop_income(date, date), app_private.fop_cash_miss(date, date), app_private.fop_cash_sum(date, date), app_private.fop_cash_dup(text, date, date), app_private.fop_cash_terms(text, int), app_private.fop_cash_may(text), app_private.fop_cash_key(text);
drop table if exists public.fop_cash;
commit;
