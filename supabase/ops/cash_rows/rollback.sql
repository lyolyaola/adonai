-- Откат 20261227_cash_rows.sql: сначала сайт назад, потом этот файл (и только потом откаты остальной кассы, если нужны).
-- Комментарии и пометки остаются, если они уже есть: данные откат не стирает.
drop function if exists public.cash_cell(jsonb);
drop function if exists app_private.cash_cell_fn(jsonb);
drop function if exists app_private.cash_cell_item_1c(public.cash_ops);
drop function if exists app_private.cash_cell_name(text, jsonb, boolean);
drop trigger if exists cash_edit_mark on public.cash_ops;
drop function if exists app_private.cash_edit_mark();
do $do$
declare d text := pg_get_functiondef('app_private.cash_journal(jsonb)'::regprocedure);
begin
  d := replace(d, $q$o.acc, o.comment, o.dept_1c, coalesce(o.onec->>'item', '') <> '' fix_item, coalesce(o.onec->>'dept', '') <> '' fix_dept, o.edited_at, o.edited_by_name, o.entered_at, $q$, 'o.acc, o.entered_at, ');
  d := replace(d, $q$or v_free and x.comment <> '' and (case when v_iban then x.comment else app_private.mask_acc_text(x.comment) end) ilike '%' || v_q || '%' $q$, '');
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
