-- Donai и сотрудники: убрать. Разговоры остаются в app_private.donai_talk (это слова людей), таблицы удалять отдельно по слову владельца.
begin;
do $$ begin perform cron.unschedule(jobname) from cron.job where jobname in ('adonai-donai-team', 'adonai-donai-team-mail'); end $$;
create or replace function public.digest_send_next() returns jsonb language sql security definer set search_path to '' as $f$ select app_private.digest_next() $f$;
create or replace function public.digest_send_result(p_id bigint, p_result text, p_provider_id text default null, p_code text default null) returns text language sql security definer set search_path to '' as $f$
  select app_private.digest_result(p_id, p_result, p_provider_id, p_code) $f$;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('app_private', 'public') and p.proname like 'donai\_team%' loop execute format('drop function %s', f); end loop; end $$;
commit;
