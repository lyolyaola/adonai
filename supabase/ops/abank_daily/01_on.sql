-- А-Банк, ежедневная загрузка (этап 3). Запускать в рабочей базе только по отдельному «да» Оли с датой начала.
-- psql -v from=ГГГГ-ММ-ДД -f 01_on.sql        дата начала: первый день, который грузится (не раньше 01.12.2026 и не сегодня)
-- Что делает: обе ТОВ включены; пилот снят; статус банка 3 («успешно», ответ банка 29.12) идёт в учёт; этап 3 с этой даты, без конца.
-- Строки, которые лежат в карантине за дни с этой даты, при загрузке своего дня снимутся сами. Расписание ставит 02_schedule.sql.
\set ON_ERROR_STOP 1
begin;
select set_config('abank.from', :'from', true) \gset x_
do $$ declare d date := nullif(current_setting('abank.from'), '')::date; begin
  if (select stage from bank_private.abank_switch) not in (1, 2) then raise exception 'включают с этапа 1 или 2'; end if;
  if position('abank_daily' in pg_get_functiondef('public.abank_save_payments(uuid,date,date,jsonb,boolean)'::regprocedure)) = 0 then
    raise exception 'нет миграции 20261229120000_abank_daily'; end if;
  if d is null or d >= (now() at time zone 'Europe/Kyiv')::date then raise exception 'дата начала должна быть прошедшим днём'; end if;
  if d < date '2026-12-01' then raise exception 'дата начала раньше 01.12.2026: так много сразу не грузим'; end if;
  if exists (select 1 from bank_private.abank_flags where flag <> '3') then raise exception 'в справочнике статусов есть не только 3'; end if;
  if not exists (select 1 from bank_private.abank_tokens t join bank_private.abank_allowed a using (tax_id)
                  where a.enabled and not t.disabled and t.status = 'работает') then raise exception 'нет организации с работающим токеном'; end if;
  insert into bank_private.abank_flags(flag, meaning, post) values ('3', 'успешно (ответ А-Банка 29.12.2026)', true)
    on conflict (flag) do update set post = true;
  update bank_private.abank_tokens set pilot_iban = null, load_from = null, load_to = null where pilot_iban is not null or load_from is not null;
  update bank_private.abank_switch set stage = 3, allowed_from = d, allowed_to = null, closed_to = d - 1,   -- день до начала: раньше А-Банк не пишет (после пилота там стояло 24.12)
         changed_at = now(), note = 'каждый день с ' || to_char(d, 'DD.MM.YYYY') where id = 1;
end $$;
select stage, allowed_from, allowed_to, closed_to from bank_private.abank_switch;
commit;
