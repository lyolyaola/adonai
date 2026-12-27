-- Утренняя сводка: владелец и тот, кто меняет «Пользователей», видят все путевые листы, даже если сами заведены водителями (как fleet_manage на сайте).
-- Откат: supabase/ops/digest/rollback.sql убирает сводку целиком.
do $$
declare f text := pg_get_functiondef('app_private.digest_data(uuid,date,timestamptz)'::regprocedure); a text := $q$viewer := app_private.dg_edit(u, 'fleet') and not exists$q$;
begin
  if position(a in f) = 0 then raise exception 'digest_data изменилась'; end if;
  execute replace(f, a, $q$viewer := app_private.dg_edit(u, 'sys.users') or app_private.dg_edit(u, 'fleet') and not exists$q$);
end $$;
