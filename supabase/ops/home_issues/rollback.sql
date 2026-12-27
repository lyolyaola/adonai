-- Откат функций «Незаконченные вопросы» на Главной (таблицу tasks не трогает)
begin;
drop function if exists public.home_issue_assign(jsonb);
drop function if exists public.home_issues();
drop function if exists app_private.home_issue_assign(jsonb);
drop function if exists app_private.home_issues();
drop index if exists public.tasks_kind_ref_open_idx;
commit;
