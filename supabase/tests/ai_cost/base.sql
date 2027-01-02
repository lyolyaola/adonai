-- Маленькая выдуманная база: роли, вход и два человека. Чужие таблицы счётчику не нужны.
do $$ begin create role anon; exception when duplicate_object then null; end $$; do $$ begin create role authenticated; exception when duplicate_object then null; end $$; do $$ begin create role service_role; exception when duplicate_object then null; end $$;
create schema app_private; create schema auth; grant usage on schema public, auth, app_private to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role; alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$;
create table public.app_users(user_id uuid primary key, role text, status text, full_name text); insert into public.app_users values ('00000000-0000-0000-0000-0000000000a1', 'owner', 'active', 'Власниця Тест'), ('00000000-0000-0000-0000-0000000000b1', 'member', 'active', 'Касир Тест'), ('00000000-0000-0000-0000-0000000000b2', 'member', 'active', ' '), ('00000000-0000-0000-0000-0000000000a9', 'owner', 'disabled', 'x');
create function app_private.me_active() returns boolean language sql stable security definer set search_path to '' as $$ select exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active') $$;
create function app_private.sec_gate() returns boolean language plpgsql stable as $$ begin if current_setting('t.shut', true) = '1' then raise exception using errcode = '42501', message = 'session_ended'; end if; return true; end $$;
create table app_private.tg_in(chat_id bigint, tg_id bigint, user_id uuid, primary key (chat_id, tg_id)); insert into app_private.tg_in values (5, 6, '00000000-0000-0000-0000-0000000000b2');
-- от настоящей donai_mem только кусок, который правит миграция
create function public.donai_mem(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$ declare x jsonb := p; begin return
        jsonb_strip_nulls(jsonb_build_object(
          'wd', case when x ->> 'wd' ~ '^\d{4}-\d\d-\d\d$' then x ->> 'wd' end, 'pics', case when x ->> 'pics' ~ '^[1-4]$' then (x ->> 'pics')::int end)); end $$;
create function app_private.is_owner() returns boolean language sql stable security definer set search_path to '' as $$ select exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active' and u.role = 'owner') $$;
-- курс НБУ, который сайт уже хранит (кнопка в бухгалтерии), и сохранённые ответы
create table public.audit_nbu_rates(cc text primary key, txt text, rate numeric, rate_date date, synced_at timestamptz default now()); insert into public.audit_nbu_rates values ('USD', 'Долар США', 40, '2026-12-28'), ('EUR', 'Євро', 50, '2026-12-28');
create table app_private.donai_msgs(id bigserial primary key, at timestamptz not null default now(), extra jsonb not null default '{}');
