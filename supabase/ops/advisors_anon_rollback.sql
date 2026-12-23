-- Откат 20261223_advisors_anon.sql: вернуть право anon (как в рабочей базе 23.12).
grant execute on function
  public.cp_settle(jsonb), public.fleet_cost_save(jsonb), public.fleet_my_day(), public.fleet_ref(jsonb),
  public.fleet_route_points(bigint), public.fleet_save(jsonb), public.fleet_shift_end(jsonb), public.fleet_shift_get(bigint),
  public.fleet_shift_start(jsonb), public.fleet_shifts_list(jsonb), public.fleet_stop_save(jsonb),
  public.receipt_doc(jsonb), public.receipt_filters(jsonb), public.receipt_journal(jsonb)
  to public, anon;
