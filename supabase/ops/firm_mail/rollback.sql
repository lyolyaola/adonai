-- Убирает раздел «Почта» из базы целиком вместе с сохранёнными письмами (в самой почте всё остаётся). Функцию firm-mail удалить отдельно. Пароль и ключ общие с утренними письмами: не трогать.
begin;
do $$ begin perform cron.unschedule(jobname) from cron.job where jobname = 'adonai-firm-mail'; end $$;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('app_private', 'public') and p.proname like 'mail\_%' loop execute format('drop function %s', f); end loop; end $$;
drop table app_private.mail_msgs, app_private.mail_rules, app_private.mail_settings;
commit;
