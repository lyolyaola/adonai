-- Откат 20261224_personal_card.sql. ВНИМАНИЕ: вместе с таблицей удаляются внесённые рабочие операции по карте. Документы один-эс, банк и касса не затрагиваются.
begin;
drop function if exists public.pcard_open(jsonb), public.pcard_save(jsonb), public.pcard_set(jsonb), public.pcard_del(jsonb);
drop function if exists app_private.pcard_similar(text, text, text, numeric, date, text), app_private.pcard_take(text, text, text, numeric, bigint), app_private.pcard_refs(uuid, text, smallint),
  app_private.pcard_relink(date, date), app_private.pcard_docs(date, date), app_private.pcard_live(public.onec_raw), app_private.pcard_cards(), app_private.pcard_num(text), app_private.pcard_clean(text, int);
drop table if exists app_private.pcard_ops, app_private.pcard_state;
drop index if exists public.onec_raw_pay_acc;
commit;
