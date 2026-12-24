-- Пробный день А-Банка: одна организация, один завершённый день, все строки в карантин (справочник статусов пуст).
-- Запускать только по отдельному «да» Оли с названной ТОВ и датой, после приёмки Дота и Gemini.
-- psql -v org=ЄДРПОУ -v day=ГГГГ-ММ-ДД -f 01_on.sql
-- Счёт и день пилота после этого задаёт владелец (abank_scope_set). Выключить: 09_off.sql.
\set ON_ERROR_STOP 1
begin;
select set_config('abank.org', :'org', true), set_config('abank.day', :'day', true) \gset x_
do $$ declare o text := current_setting('abank.org'); d date := nullif(current_setting('abank.day'), '')::date; begin
  if (select stage from bank_private.abank_switch) <> 1 then raise exception 'пробный день включают только с этапа 1'; end if;
  if exists (select 1 from bank_private.abank_flags) then raise exception 'справочник статусов не пуст: это уже не проба'; end if;
  if exists (select 1 from cron.job where jobname like 'adonai-abank%') then raise exception 'стоит расписание А-Банка'; end if;
  if d is null or d >= (now() at time zone 'Europe/Kyiv')::date then raise exception 'день ещё не закончился'; end if;
  if not exists (select 1 from bank_private.abank_tokens where tax_id = o and not disabled and status = 'работает') then raise exception 'у организации нет работающего токена'; end if;
  update bank_private.abank_allowed set enabled = (tax_id = o);
  update bank_private.abank_tokens set pilot_iban = null, load_from = null, load_to = null;
  update bank_private.abank_switch set stage = 2, allowed_from = d, allowed_to = d, closed_to = d - 1, changed_at = now(), note = 'пробный день, всё в карантин';
end $$;
commit;
