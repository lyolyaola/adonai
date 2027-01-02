-- Поверх supabase/tests/donai_team/base.sql и 20261231_donai_team.sql: чего в маленькой копии нет
create extension if not exists pgcrypto with schema extensions;
alter table app_private.digest_settings add column if not exists site text; update app_private.digest_settings set site = 'https://site.invalid/adonai/';
create or replace function vault.create_secret(a text, b text, c text default null) returns uuid language sql as $$ insert into vault.decrypted_secrets values (b, a); select gen_random_uuid() $$;
create table if not exists vault.secrets(name text);
update app_private.donai_team_cfg set enabled = true;
create table if not exists cron.job(jobname text); create or replace function cron.unschedule(text) returns boolean language sql as $$ select true $$;
-- чат сайта: чего не было в маленькой копии (для 20270102120000_tg_chat.sql)
alter table public.chat_msgs add column if not exists file_name text; alter table public.chat_rooms add column if not exists direct_key text;
create table if not exists public.chat_reads(room_id bigint, user_id uuid, last_id bigint default 0, primary key (room_id, user_id));
create table if not exists app_private.chat_notify_prefs(room_id bigint, user_id uuid, silent boolean default false, primary key (room_id, user_id));
create table if not exists app_private.sec_blocks(user_id uuid); create table if not exists app_private.sec_lock(id int, on_at timestamptz);
create or replace function app_private.aal_ok() returns boolean language sql stable as $$ select coalesce(current_setting('t.aal', true), '') <> 'no' $$;
