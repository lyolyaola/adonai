-- Конец пробного дня: снова этап 1, пилот снят, обе организации включены как до пробы. Ничего не удаляет.
\set ON_ERROR_STOP 1
begin;
set local lock_timeout = '120s';
update bank_private.abank_switch set stage = 1, allowed_from = null, allowed_to = null, closed_to = null, changed_at = now(), note = 'проба закончена, этап 1';
update bank_private.abank_tokens set pilot_iban = null, load_from = null, load_to = null;
update bank_private.abank_allowed set enabled = true;
commit;
