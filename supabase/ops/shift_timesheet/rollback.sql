-- Откат «табель сам по сменам» (20261227_shift_timesheet.sql). Данные не удаляются: смены продавцов (shop_shifts)
-- и пометка timesheet.src остаются, часы в табеле остаются как были. Перестают работать кнопки смены и автозапись часов.
-- Сайт откатывается отдельно: git revert коммита выпуска.
drop trigger if exists ts_auto on public.fleet_shifts;
drop trigger if exists ts_auto on public.fleet_drivers;
drop trigger if exists ts_auto on public.shop_shifts;
do $$
declare d text;
begin
  d := pg_get_functiondef('public.timesheet_set(jsonb)'::regprocedure);
  if position('src = null;' in d) > 0 then
    execute replace(d, 'updated_at = now(), src = null;', 'updated_at = now();');
  end if;
  d := pg_get_functiondef('app_private.timesheet_month__raw(date)'::regprocedure);
  if position('shop_ts_month' in d) > 0 then
    d := replace(d, ' ''shops'', app_private.shop_ts_month(m0),', '');
    d := replace(d, '''auto'', coalesce((select jsonb_agg(extract(day from t.day)::int) from public.timesheet t where t.employee_id = e.id and t.day between m0 and m1 and t.src = ''auto''), ''[]''::jsonb),
        ', '');
    if position('shop_ts_month' in d) > 0 or position('t.src = ''auto''' in d) > 0 then raise exception 'rollback: timesheet_month__raw not restored'; end if;
    execute d;
  end if;
end $$;
drop function if exists public.shop_shift_state();
drop function if exists public.shop_shift_start();
drop function if exists public.shop_shift_end();
drop function if exists public.shop_shift_fix(bigint, timestamptz);
drop function if exists app_private.shop_ts_month(date);
drop function if exists app_private.fleet_ts_auto_trg();
drop function if exists app_private.fleet_driver_ts_trg();
drop function if exists app_private.shop_ts_auto_trg();
drop function if exists app_private.ts_auto(bigint, date, date);
