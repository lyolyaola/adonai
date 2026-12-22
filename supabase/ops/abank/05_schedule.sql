-- Расписание (ставить только после её «да» на рабочую базу): 8:00–20:00 Киев раз в 15 минут и ночью в 3:00.
-- Секрет расписания создаётся в Vault случайным; в чат и журналы не выводится.
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'abank_cron_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'abank_cron_secret', 'расписание загрузки А-Банка');
  end if;
end $$;
select cron.schedule('adonai-abank-sync', '4,19,34,49 6-17 * * *', $c$
  select set_config('http.timeout_msec', '150000', true);
  select extensions.http((
    'POST', 'https://vfsjrwdxrcvdwgfvktla.supabase.co/functions/v1/abank',
    array[extensions.http_header('x-abank-cron', (select decrypted_secret from vault.decrypted_secrets where name = 'abank_cron_secret'))],
    'application/json', '{"action":"sync"}')::extensions.http_request)
$c$);
select cron.schedule('adonai-abank-night', '4 1 * * *', $c$
  select set_config('http.timeout_msec', '150000', true);
  select extensions.http((
    'POST', 'https://vfsjrwdxrcvdwgfvktla.supabase.co/functions/v1/abank',
    array[extensions.http_header('x-abank-cron', (select decrypted_secret from vault.decrypted_secrets where name = 'abank_cron_secret'))],
    'application/json', '{"action":"sync"}')::extensions.http_request)
$c$);
