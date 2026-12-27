-- DIGEST-001: подключить отправителя. Выполнять только после выпуска и отдельного «да» владельца; рассылку это НЕ включает (enabled остаётся false).
-- Порядок: 1) миграция; 2) функция digest (без проверки JWT: её вызывает база своим ключом); 3) пароль приложения почты владелец сам вписывает
-- в секреты Edge Functions под именем DIGEST_SMTP_PASS; 4) этот файл:
--   psql -v mail_user='<почта фирмы>' -v site='<адрес сайта>/' -v send_url='<адрес проекта>/functions/v1/digest' -f connect.sql
-- 5) отдельное «да» владельца на рассылку: enable.sql.
update app_private.digest_settings set mail_user = :'mail_user', site = :'site', send_url = :'send_url' where id = 1;
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'adonai_digest_key') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'adonai_digest_key', 'Адонай: ключ между базой и отправителем сводки'); end if;
end $$;
