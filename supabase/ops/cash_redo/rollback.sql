-- Откат 20261231_cash_z_redo.sql: функции как были. Столбцы redo_of и redo_to остаются: в них след исправлений.
begin;
drop function if exists public.cash_redo(jsonb); drop function if exists app_private.cash_redo_fn(jsonb);
do $do$
declare d text := pg_get_functiondef('app_private.cash_wait_row(app_private.cash_wait)'::regprocedure);
begin execute replace(d, $b$'project_1c', w.project_1c, 'redo_of', to_jsonb(w.redo_of), 'redo_to', to_jsonb(w.redo_to), 'matched_by', w.matched_by_name,$b$, $a$'matched_by', w.matched_by_name,$a$); end $do$;
commit;
notify pgrst, 'reload schema';
