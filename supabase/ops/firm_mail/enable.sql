-- FIRM-MAIL-001: включить чтение почты фирмы. Выполнять после миграции и функции firm-mail (без проверки JWT: ключ базы и вход владельца она проверяет сама).
--   psql -v func_url='<адрес проекта>/functions/v1/firm-mail' -f enable.sql
-- Адрес почты берётся тот же, что у отправителя утренних писем; пароль приложения — тот же секрет DIGEST_SMTP_PASS. Пока его нет, раздел пишет «ждёт пароль», ошибок не копит.
do $$ begin if (select mail_user from app_private.digest_settings where id = 1) is null or not exists (select 1 from vault.secrets where name = 'adonai_digest_key') then raise exception 'сначала ops/digest/connect.sql'; end if; end $$;
update app_private.mail_settings set mail_user = (select mail_user from app_private.digest_settings where id = 1), func_url = :'func_url', enabled = true where id = 1;
select cron.schedule('adonai-firm-mail', '6-59/10 * * * *', $$set statement_timeout = '20s'; select app_private.mail_tick()$$);
