-- Поверх supabase/tests/donai_team/base.sql и 20261231_donai_team.sql: чего в маленькой копии нет
create extension if not exists pgcrypto with schema extensions;
alter table app_private.digest_settings add column if not exists site text; update app_private.digest_settings set site = 'https://site.invalid/adonai/';
create or replace function vault.create_secret(a text, b text, c text default null) returns uuid language sql as $$ insert into vault.decrypted_secrets values (b, a); select gen_random_uuid() $$;
create table if not exists vault.secrets(name text);
update app_private.donai_team_cfg set enabled = true;
create table if not exists cron.job(jobname text); create or replace function cron.unschedule(text) returns boolean language sql as $$ select true $$;
