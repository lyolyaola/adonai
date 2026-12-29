-- Выключить ежедневную загрузку: снять расписание, этап 1 (проверка токена), даты сняты. Ничего не удаляется:
-- загруженные операции, проводки, карантин, журнал, токены и справочник статусов остаются.
\set ON_ERROR_STOP 1
begin;
select cron.unschedule(jobname) from cron.job where jobname like 'adonai-abank%';
update bank_private.abank_switch set stage = 1, allowed_from = null, allowed_to = null, changed_at = now(), note = 'ежедневная загрузка выключена' where id = 1;
select stage, allowed_from, allowed_to, closed_to, (select count(*) from cron.job where jobname like 'adonai-abank%') cron from bank_private.abank_switch;
commit;
