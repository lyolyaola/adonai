-- Откат А-Банка в рабочей базе: ВЫКЛЮЧИТЬ, НИЧЕГО НЕ УДАЛЯЯ.
-- Загруженные операции, проводки, карантин, журнал и токены остаются. Приват не затрагивается.
begin;
-- 1. расписание
do $$ begin
  perform cron.unschedule(jobname) from cron.job where jobname in ('adonai-abank-sync','adonai-abank-night');
end $$;
-- 2. ручные вызовы и расписание: функция abank видит disabled и ничего не грузит (abank_job не отдаёт выключенные токены)
update bank_private.abank_tokens set disabled = true;
-- 3. кнопка «Получить токен»: закрыть список разрешённых организаций нельзя без удаления — функция link тоже смотрит disabled
commit;
-- Проверка после отката:
select (select count(*) from cron.job where jobname like 'adonai-abank%') cron_left,
       (select count(*) from bank_private.abank_tokens where not disabled) enabled_left,
       (select count(*) from public.bank_transactions t join public.bank_connections c on c.id = t.connection_id where c.provider = 'abank') abank_rows_kept;
