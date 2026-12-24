-- Если взломали вход самого владельца. Выполняется напрямую в базе (Supabase → SQL Editor), сайт для этого не нужен.
-- Вход в Supabase отдельный от сайта: свой пароль и своя почта. Общая остановка сотрудников при этом не снимается.
-- 1) Закрыть все сеансы владельца и забыть его устройства: со старым токеном сразу ничего не открыть.
-- 2) Затем владелец на сайте нажимает «Забыл пароль» и задаёт новый пароль по письму на свою почту.
do $$ declare o uuid; n int; begin
  select user_id into strict o from public.app_users where role = 'owner' and status = 'active';
  delete from app_private.sec_trusted_devices where user_id = o;
  delete from auth.sessions where user_id = o; get diagnostics n = row_count;
  delete from app_private.sec_trusted_sessions t where not exists (select 1 from auth.sessions x where x.id = t.session_id);
  insert into public.audit_log(user_name, section, tbl, row_id, action, note) values ('Восстановление', 'login', 'app_users', o::text, 'sec_end_user', 'владелец · сеансов: ' || n);
end $$;
