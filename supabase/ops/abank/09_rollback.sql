-- Откат А-Банка в рабочей базе: ВЫКЛЮЧИТЬ ВСЁ, НИЧЕГО НЕ УДАЛЯЯ.
-- Загруженные операции, проводки, карантин, журнал и токены остаются. Приват не затрагивается.
-- Выключатель общий: действует и на организации, у которых ещё нет токена.
begin;
set local lock_timeout = '120s';
-- 1. общий выключатель. UPDATE ждёт, пока закончатся идущие записи (они держат строку FOR SHARE);
--    после коммита все пишущие функции отказывают (abank_off): ни начатая загрузка, ни выдача токена ничего не меняют
update bank_private.abank_switch set stage = 0, changed_at = now(), note = 'откат';
update bank_private.abank_allowed set enabled = false;
update bank_private.abank_tokens set disabled = true;
-- 2. аренда: снять, чтобы следующий запуск не ждал (он всё равно получит «выключено»)
update bank_private.abank_lease set holder = null, until = null;
-- 3. расписание
do $$ begin
  perform cron.unschedule(jobname) from cron.job where jobname in ('adonai-abank-sync','adonai-abank-night');
end $$;
commit;
-- Проверка после отката:
select (select stage from bank_private.abank_switch) stage,
       (select count(*) from cron.job where jobname like 'adonai-abank%') cron_left,
       (select count(*) from bank_private.abank_allowed where enabled) enabled_left,
       (select count(*) from bank_private.abank_tokens where not disabled) tokens_on,
       (select count(*) from public.bank_transactions t join public.bank_connections c on c.id = t.connection_id where c.provider = 'abank') abank_rows_kept;
