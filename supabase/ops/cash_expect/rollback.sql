-- откат 20261231_cash_expect.sql: ожидаемых сумм в черновиках дня больше нет, сама таблица работает как прежде
drop function if exists public.cash_expect(jsonb);
drop function if exists app_private.cash_expect_fn(jsonb);
notify pgrst, 'reload schema';
