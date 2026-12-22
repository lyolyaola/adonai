-- Этап 1 и для ТОВ ОПТОМОЛ (Оля 22.12: «Оба сразу»): только выдача и проверка токена. Этап остаётся 1.
-- Без расписания, без счетов и остатков, без пилота и операций. Ничего не удаляет. Приват (bank_companies.active) не трогается.
begin;
update bank_private.abank_allowed set enabled = true where tax_id = '45446849';
commit;
select stage, (select string_agg(tax_id, ',' order by tax_id) from bank_private.abank_allowed where enabled) enabled,
       (select count(*) from cron.job where jobname like 'adonai-abank%') cron from bank_private.abank_switch;
