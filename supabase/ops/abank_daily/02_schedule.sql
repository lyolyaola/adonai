-- Расписание ежедневной загрузки (только после 01_on.sql и отдельного «да»): каждый день в 03:20 и 07:20 по Киеву (01:20 и 05:20 UTC зимой).
-- Второй запуск догружает, если первый не успел или банк не ответил. Загруженный день повторно не читается.
-- Секрет расписания создаётся в Vault случайным; в чат и журналы не выводится.
\set ON_ERROR_STOP 1
do $$ begin
  if (select stage from bank_private.abank_switch) <> 3 then raise exception 'сначала 01_on.sql'; end if;
  if not exists (select 1 from vault.secrets where name = 'abank_cron_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'abank_cron_secret', 'расписание загрузки А-Банка');
  end if;
end $$;
select cron.schedule('adonai-abank-daily', '20 1,5 * * *', $c$
  select set_config('http.timeout_msec', '150000', true);
  select extensions.http((
    'POST', 'https://vfsjrwdxrcvdwgfvktla.supabase.co/functions/v1/abank',
    array[extensions.http_header('x-abank-cron', (select decrypted_secret from vault.decrypted_secrets where name = 'abank_cron_secret'))],
    'application/json', '{"action":"sync"}')::extensions.http_request)
$c$);
