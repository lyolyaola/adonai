-- Этап 1 (только по отдельному «да» Оли после ревью Дота): только выдача и проверка токена для ТОВ АДОНАЙ 2026.
-- Без расписания, без счетов и остатков, без пилота и операций. Ничего не удаляет.
begin;
update bank_private.abank_switch set stage = 1, changed_at = now(), note = 'этап 1: только токен, ТОВ АДОНАЙ 2026';
update bank_private.abank_allowed set enabled = (tax_id = '45672673');
commit;
select stage, (select string_agg(tax_id, ',') from bank_private.abank_allowed where enabled) enabled,
       (select count(*) from cron.job where jobname like 'adonai-abank%') cron from bank_private.abank_switch;
