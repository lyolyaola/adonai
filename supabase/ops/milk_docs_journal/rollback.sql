-- Откат 20261224_milk_docs_journal.sql. Журнал снова показывает только накладные сайта (milk_doc, действие list) — сначала вернуть сайт.
-- Документы сайта и один-эс не затрагиваются. Подтверждённые связи не теряются: если они есть, таблица остаётся (закрыта от всех, RLS).
drop function if exists public.milk_docs(jsonb);
drop function if exists app_private.milk_docs_fn(jsonb);
drop function if exists app_private.milk_num(text);
do $do$
declare d text;
begin
  -- ключи маски убираем, только если их не ставил и другой выпуск (visibility_fix)
  if to_regprocedure('app_private.onec_num(text)') is null then
    d := pg_get_functiondef('app_private.out_mask_keys(text)'::regprocedure);
    execute replace(d, '''bank_error'',''void_note'',''void'']', '''bank_error'']');
  end if;
end $do$;
do $$ begin
  if to_regclass('app_private.milk_doc_link') is not null then
    if not exists (select 1 from app_private.milk_doc_link) then drop table app_private.milk_doc_link;
    else raise notice 'milk_doc_link оставлена: в ней есть подтверждённые связи'; end if;
  end if;
end $$;
notify pgrst, 'reload schema';
