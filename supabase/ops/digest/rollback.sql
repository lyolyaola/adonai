-- Убирает утреннюю сводку целиком (настройки, очередь, журнал отправок). Рассылка должна быть выключена.
do $$ begin
  if to_regclass('app_private.digest_settings') is not null and (select enabled from app_private.digest_settings where id = 1) then raise exception 'сначала выключить рассылку'; end if;
end $$;
-- расписание и ключ, если их ставили; пароль почты (DIGEST_SMTP_PASS) убирает владелец в секретах, функцию digest — отдельно
do $$ begin
  perform cron.unschedule(jobname) from cron.job where jobname in ('adonai-digest-prepare', 'adonai-digest-send', 'adonai-digest-widen');
  delete from vault.secrets where name = 'adonai_digest_key';
end $$;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('app_private', 'public') and (p.proname like 'digest\_%' or p.proname like 'dg\_%') loop
    execute format('drop function %s', f); end loop;
end $$;
drop table if exists app_private.digest_events, app_private.digest_outbox, app_private.digest_prefs, app_private.digest_settings;
do $$ declare f text := pg_get_functiondef('app_private.site_releases_sync()'::regprocedure); begin
  execute replace(f, $q$, 'areas', e->'areas', 'news', e->'news'$q$, '');
end $$;
