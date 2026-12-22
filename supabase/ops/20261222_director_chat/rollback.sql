-- Откат v130: вернуть запрет директору на переписку (как было до 22.12).
begin;
create or replace function app_private.ro_guard_all()
 returns integer
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare r record; n int := 0;
begin
  for r in select c.relname from pg_class c join pg_namespace s on s.oid = c.relnamespace
    where s.nspname = 'public' and c.relkind in ('r','p') and not c.relispartition
      and c.relname not in ('app_users','audit_log','user_activity','user_home','user_photos','feedback','password_reset_requests','tasks')
      and not exists (select 1 from pg_trigger t where t.tgrelid = c.oid and t.tgname = 'director_ro')
  loop
    execute format('create trigger director_ro before insert or update or delete or truncate on public.%I for each statement execute function app_private.director_ro()', r.relname);
    n := n + 1;
  end loop;
  return n;
end $function$;
select app_private.ro_guard_all();
commit;
