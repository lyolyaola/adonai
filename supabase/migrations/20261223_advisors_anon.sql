-- Предупреждения безопасности Supabase 23.12 (замечания Дота 22.12 и 23.12). Только ветка; в рабочую базу — после «да» Оли.
-- 14 функций с правами владельца открыты без входа (anon). Проверено 23.12 в рабочей базе в транзакции только для
-- чтения от имени anon: receipt_journal, cp_settle, fleet_shifts_list отвечают not_allowed, fleet_shift_get и
-- fleet_route_points — пусто, fleet_my_day — без данных. Данных без входа они не отдают, но право лишнее: снимаем.
-- В рабочей базе 23.12 у них права: PUBLIC, postgres, authenticated, service_role (anon — только через PUBLIC).
-- Ревью Дота 23.12: откат не должен расширять права. Поэтому перед изменением точный снимок прав (proacl) каждой
-- функции сохраняется в app_private.acl_snapshot, а откат восстанавливает ровно его, какими бы права ни были.
-- 5 функций app_private без закреплённого search_path не трогаем (с правами вызывающего, только встроенные функции;
-- закрепление пути отключило бы встраивание SQL-функций в запросы).

create table if not exists app_private.acl_snapshot (
  tag text not null, fn regprocedure not null, acl aclitem[], taken_at timestamptz not null default now(),
  primary key (tag, fn));
revoke all on app_private.acl_snapshot from public, anon, authenticated;

do $$
declare f regprocedure;
  fns regprocedure[] := array[
    'public.cp_settle(jsonb)', 'public.fleet_cost_save(jsonb)', 'public.fleet_my_day()', 'public.fleet_ref(jsonb)',
    'public.fleet_route_points(bigint)', 'public.fleet_save(jsonb)', 'public.fleet_shift_end(jsonb)', 'public.fleet_shift_get(bigint)',
    'public.fleet_shift_start(jsonb)', 'public.fleet_shifts_list(jsonb)', 'public.fleet_stop_save(jsonb)',
    'public.receipt_doc(jsonb)', 'public.receipt_filters(jsonb)', 'public.receipt_journal(jsonb)']::regprocedure[];
begin
  foreach f in array fns loop
    -- снимок только один раз: повторный запуск миграции не затирает исходные права
    insert into app_private.acl_snapshot(tag, fn, acl) select 'advisors_anon_20261223', f, p.proacl from pg_proc p where p.oid = f
      on conflict (tag, fn) do nothing;
    -- authenticated должен сохранить вызов: если он шёл только через PUBLIC, выдаём явно
    if not has_function_privilege('authenticated', f, 'execute') then raise exception 'authenticated has no execute on %', f; end if;
    execute format('grant execute on function %s to authenticated', f);
    execute format('revoke execute on function %s from public, anon', f);
  end loop;
end $$;
