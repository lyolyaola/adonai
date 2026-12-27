-- DIGEST-001: включить рассылку. Только после «да» владельца на список получателей. Нужны connect.sql и секрет DIGEST_SMTP_PASS.
--   psql -v only_users='{<id>,<id>}' -f enable.sql      только этим людям;  psql -v only_users=all -f enable.sql      всем действующим
-- Выключить сразу: update app_private.digest_settings set enabled = false where id = 1;
do $$ begin
  if (select mail_user is null or site is null or send_url is null from app_private.digest_settings where id = 1) or not exists (select 1 from vault.secrets where name = 'adonai_digest_key') then raise exception 'сначала connect.sql'; end if;
  perform cron.unschedule(jobname) from cron.job where jobname in ('adonai-digest-prepare', 'adonai-digest-send');
end $$;
update app_private.digest_settings set only_users = case when :'only_users' = 'all' then null else nullif(:'only_users', 'all')::uuid[] end, enabled = true where id = 1;
select cron.schedule('adonai-digest-prepare', '*/10 5-10 * * *', $$set statement_timeout = '60s'; select app_private.digest_prepare()$$);   -- UTC; окно 08:00–12:00 по Киеву проверяют сами функции
select cron.schedule('adonai-digest-send', '3-59/5 5-10 * * *', $$set statement_timeout = '120s'; select app_private.digest_tick()$$);
