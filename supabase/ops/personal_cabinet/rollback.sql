-- Откат Личного кабинета сотрудника: удаляет только новые функции, политики и таблицы кабинета.
-- Существующие таблицы зарплаты, табеля, сотрудников, физлиц и кассы не затрагиваются.
begin;

drop policy if exists "employee docs read" on storage.objects;
drop policy if exists "employee docs add" on storage.objects;
drop policy if exists "employee docs remove" on storage.objects;

drop function if exists public.cabinet_overview(bigint);
drop function if exists public.cabinet_month(date, bigint);
drop function if exists public.cabinet_docs(bigint);
drop function if exists public.cabinet_staff_docs(bigint);
drop function if exists public.cabinet_doc_save(jsonb);
drop function if exists public.cabinet_doc_verify(jsonb);
drop function if exists public.cabinet_doc_delete(bigint);
drop function if exists public.cabinet_advances(bigint);
drop function if exists public.cabinet_questions(bigint);
drop function if exists public.cabinet_question_add(jsonb);
drop function if exists public.cabinet_question_reply(jsonb);
drop function if exists public.cabinet_inbox();

drop function if exists app_private.cabinet_overview(bigint);
drop function if exists app_private.cabinet_month(date, bigint);
drop function if exists app_private.cabinet_docs(bigint);
drop function if exists app_private.cabinet_staff_docs(bigint);
drop function if exists app_private.cabinet_doc_save(jsonb);
drop function if exists app_private.cabinet_doc_verify(jsonb);
drop function if exists app_private.cabinet_doc_delete(bigint);
drop function if exists app_private.cabinet_advances(bigint);
drop function if exists app_private.cabinet_questions(bigint);
drop function if exists app_private.cabinet_question_add(jsonb);
drop function if exists app_private.cabinet_question_reply(jsonb);
drop function if exists app_private.cabinet_inbox();
drop function if exists app_private.cabinet_month_data(bigint, date);
drop function if exists app_private.cabinet_doc_can_delete(text);
drop function if exists app_private.cabinet_doc_can_upload(bigint);
drop function if exists app_private.cabinet_doc_can_read(bigint);
drop function if exists app_private.cabinet_can_view_staff_person(bigint);
drop function if exists app_private.cabinet_can_manage_person(bigint);
drop function if exists app_private.cabinet_person_cp_ids(bigint);
drop function if exists app_private.cabinet_person_emp_ids(bigint);
drop function if exists app_private.cabinet_resolve_person(bigint);
drop function if exists app_private.cabinet_my_person_id();

drop table if exists public.cabinet_questions;
drop table if exists public.employee_documents;

commit;
