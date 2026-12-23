-- Предупреждения безопасности Supabase 23.12 (замечание Дота 22.12). Только ветка; в рабочую базу — после «да» Оли.
-- 1) 14 функций с правами владельца открыты без входа (anon). Проверено 23.12 в рабочей базе в транзакции только
--    для чтения от имени anon: receipt_journal, cp_settle, fleet_shifts_list отвечают not_allowed, fleet_shift_get и
--    fleet_route_points — пусто, fleet_my_day — без данных. Данных без входа они не отдают, но право лишнее: снимаем.
-- 2) 5 функций app_private без закреплённого search_path не трогаем: все с правами вызывающего, в теле только встроенные
--    функции и public.app_chart_query с указанной схемой; закрепление пути отключило бы встраивание SQL-функций в запросы.
revoke execute on function
  public.cp_settle(jsonb), public.fleet_cost_save(jsonb), public.fleet_my_day(), public.fleet_ref(jsonb),
  public.fleet_route_points(bigint), public.fleet_save(jsonb), public.fleet_shift_end(jsonb), public.fleet_shift_get(bigint),
  public.fleet_shift_start(jsonb), public.fleet_shifts_list(jsonb), public.fleet_stop_save(jsonb),
  public.receipt_doc(jsonb), public.receipt_filters(jsonb), public.receipt_journal(jsonb)
  from public, anon;
grant execute on function
  public.cp_settle(jsonb), public.fleet_cost_save(jsonb), public.fleet_my_day(), public.fleet_ref(jsonb),
  public.fleet_route_points(bigint), public.fleet_save(jsonb), public.fleet_shift_end(jsonb), public.fleet_shift_get(bigint),
  public.fleet_shift_start(jsonb), public.fleet_shifts_list(jsonb), public.fleet_stop_save(jsonb),
  public.receipt_doc(jsonb), public.receipt_filters(jsonb), public.receipt_journal(jsonb)
  to authenticated;
-- Не входит сюда: вид public.site_counterparties (ERROR «security definer view») переделывает ветка прав
-- claude/access-areas; проверку утёкших паролей включает Оля в настройках Supabase (Auth), это не SQL.
