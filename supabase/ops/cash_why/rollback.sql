-- откат 20261231_cash_z_why.sql. Сначала вернуть прежние файлы сайта (cash-why.js, cash-home.js, cash-grid.js, app.js, index.html): кнопка «?» зовёт эту функцию. Само «ждём ещё» от неё не зависит
drop function if exists public.cash_expect_why(jsonb);
drop function if exists app_private.cash_expect_why_fn(jsonb);
notify pgrst, 'reload schema';
