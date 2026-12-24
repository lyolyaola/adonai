-- Откат 20261224_cash_fast.sql: сначала сайт назад на v142, потом этот файл.
-- Проведённые ордера остаются как есть. Таблица черновиков и столбец подразделения остаются, если в них уже что-то записано.
drop function if exists public.cash_fast(jsonb);
drop function if exists app_private.cash_fast_fn(jsonb);
drop function if exists app_private.cash_draft_clean(jsonb);
do $do$
declare d text := pg_get_functiondef('app_private.cash_journal(jsonb)'::regprocedure);
  a text := $q$coalesce(o.onec->>'dept', case when o.dept_1c is not null then app_private.onec_ref_name('Справочник.Подразделения:' || o.dept_1c) end) onec_dept$q$;
begin
  if position(a in d) > 0 then execute replace(d, a, $q$o.onec->>'dept' onec_dept$q$); end if;
  if to_regclass('app_private.cash_draft') is not null then
    if exists (select 1 from app_private.cash_draft) then raise notice 'cash_draft оставлена: в ней есть строки'; else drop table app_private.cash_draft; end if;
  end if;
  if exists (select 1 from public.cash_ops where dept_1c is not null) then raise notice 'dept_1c оставлен: есть ордера с подразделением'; else alter table public.cash_ops drop column if exists dept_1c; end if;
end $do$;
notify pgrst, 'reload schema';
