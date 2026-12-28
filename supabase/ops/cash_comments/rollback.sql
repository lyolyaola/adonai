-- откат 20261231_cash_z_comments.sql: без функции комментарий просто пишут сами
drop function if exists public.cash_comments(jsonb);
drop function if exists app_private.cash_comments_fn(jsonb);
notify pgrst, 'reload schema';
