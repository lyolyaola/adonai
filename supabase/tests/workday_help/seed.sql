-- Люди стенда получают карточки (без карточки в «Моём кабинете» нет вкладок). Выдуманное, поверх seed_stand.sql
begin; set session_replication_role = replica;
insert into public.persons(id, full_name, created_at, updated_at) overriding system value select 9300 + row_number() over (order by user_id), full_name, now(), now() from public.app_users where person_id is null and user_id::text ~ '(a1|b1|b2|c1)$' on conflict do nothing;
update public.app_users a set person_id = x.id from (select user_id, 9300 + row_number() over (order by user_id) id from public.app_users where person_id is null and user_id::text ~ '(a1|b1|b2|c1)$') x where a.user_id = x.user_id;
commit;
