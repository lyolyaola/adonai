-- Откат WORKDAY-BOARD: данных миграция не хранит. Сначала вернуть прежний сайт, потом это.
drop function if exists public.workday_board(jsonb);
