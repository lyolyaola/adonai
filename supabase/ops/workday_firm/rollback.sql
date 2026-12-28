-- Откат WORKDAY-FIRM. Сначала вернуть прежний сайт, потом это. Перенесённая таблица табеля удалится, её источник (Google Таблица) остаётся на месте.
begin;
drop function if exists public.workday_firm(jsonb);
drop function if exists app_private.firm_facts(date, date);
drop function if exists app_private.staff_sheet_put(jsonb);
drop function if exists app_private.firm_name_key(text);
drop table if exists app_private.staff_sheet;
commit;
