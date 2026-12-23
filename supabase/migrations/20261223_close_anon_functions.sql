-- Ночная проверка 23.12: 15 функций запускались без входа (данных не отдавали — внутри проверка прав).
-- Оля «Закрыть» 23.12. Убираем право запуска у всех (PUBLIC) и у anon; вошедшим (authenticated) оставляем.
do $$
declare f text;
begin
  foreach f in array array[
    'public.cp_settle(jsonb)',
    'public.fleet_cost_save(jsonb)',
    'public.fleet_my_day()',
    'public.fleet_ref(jsonb)',
    'public.fleet_route_points(bigint)',
    'public.fleet_save(jsonb)',
    'public.fleet_shift_end(jsonb)',
    'public.fleet_shift_get(bigint)',
    'public.fleet_shift_start(jsonb)',
    'public.fleet_shifts_list(jsonb)',
    'public.fleet_stop_save(jsonb)',
    'public.milk_doc(jsonb)',
    'public.receipt_doc(jsonb)',
    'public.receipt_filters(jsonb)',
    'public.receipt_journal(jsonb)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;
