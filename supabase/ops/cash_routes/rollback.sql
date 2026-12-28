-- откат 20261231_cash_z_routes.sql: сайт без маршрутов сам показывает точки по алфавиту
drop function if exists public.cash_routes(jsonb);
drop function if exists app_private.cash_routes_fn(jsonb);
notify pgrst, 'reload schema';
