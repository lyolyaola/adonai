-- Маленькая выдуманная база: роли, вход и два человека. Чужие таблицы счётчику не нужны.
do $$ begin create role anon; exception when duplicate_object then null; end $$; do $$ begin create role authenticated; exception when duplicate_object then null; end $$; do $$ begin create role service_role; exception when duplicate_object then null; end $$;
create schema app_private; create schema auth; grant usage on schema public, auth, app_private to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role; alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$;
create table public.app_users(user_id uuid primary key, role text, status text); insert into public.app_users values ('00000000-0000-0000-0000-0000000000a1', 'owner', 'active'), ('00000000-0000-0000-0000-0000000000b1', 'member', 'active'), ('00000000-0000-0000-0000-0000000000a9', 'owner', 'disabled');
create function app_private.is_owner() returns boolean language sql stable security definer set search_path to '' as $$ select exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active' and u.role = 'owner') $$;
