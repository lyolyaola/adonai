-- Откат 20261224_cash_rows.sql: сначала сайт назад, потом этот файл (и только потом откат cash_fast, если нужен).
-- Комментарии и пометки остаются, если они уже есть: данные откат не стирает.
drop function if exists public.cash_cell(jsonb);
drop function if exists app_private.cash_cell_fn(jsonb);
drop function if exists app_private.cash_cell_name(text, jsonb, boolean);
drop trigger if exists cash_edit_mark on public.cash_ops;
drop function if exists app_private.cash_edit_mark();
do $do$
declare d text := pg_get_functiondef('app_private.cash_journal(jsonb)'::regprocedure);
begin
  d := replace(d, 'o.acc, o.comment, o.dept_1c, o.edited_at, o.edited_by_name, o.entered_at, ', 'o.acc, o.entered_at, ');
  d := replace(d, $q$ or (x.comment <> '' and x.comment ilike '%' || v_q || '%' and (select app_private.acc_view('data.free_text')))$q$, '');
  execute d;
  if to_regprocedure('app_private.cash_fast_fn(jsonb)') is not null then
    execute replace(pg_get_functiondef('app_private.cash_draft_clean(jsonb)'::regprocedure), $q$'purp', 'cmt', 'cpn'$q$, $q$'purp', 'cpn'$q$);
    execute replace(pg_get_functiondef('app_private.cash_fast_fn(jsonb)'::regprocedure), $q$if btrim(coalesce(x->>'cmt', '')) <> '' then update public.cash_ops set comment = btrim(x->>'cmt') where id = v_id; end if;
      $q$, '');
  end if;
  if exists (select 1 from public.cash_ops where comment <> '' or edited_at is not null) then
    raise notice 'comment, edited_at, edited_by_name оставлены: в них есть данные';
  else
    create or replace trigger audit_row after insert or delete or update on public.cash_ops for each row execute function app_private.audit_row('cash', '');
    alter table public.cash_ops drop column if exists comment, drop column if exists edited_at, drop column if exists edited_by_name;
  end if;
end $do$;
notify pgrst, 'reload schema';
