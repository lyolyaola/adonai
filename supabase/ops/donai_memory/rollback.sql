-- Откат памяти Donai. Сначала вернуть сайт и функцию ai на прежний выпуск: без donai_mem они работают как раньше, разговор живёт в браузере.
-- Таблицы с разговорами людей НЕ удаляются: функция уходит, прочитать их через сайт нельзя. Удалять таблицы только по слову Оли.
begin;
drop function if exists public.donai_mem(jsonb);
drop function if exists app_private.donai_rights();
drop function if exists app_private.donai_open(text[], text[]);
drop function if exists app_private.donai_clean(text, int);
drop function if exists app_private.donai_words(text);
commit;
