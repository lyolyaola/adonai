-- Полный откат 20261224_inspector.sql: доступ пропадает вместе с таблицами. Данных Адоная не касается. Edge Function inspector удалить отдельно
-- (без этих функций она отвечает 503). Записи «Журнала регистрации» остаются.
drop function if exists public.inspector_report(text), public.inspector_access(jsonb);
drop function if exists app_private.inspector_access(jsonb), app_private.inspector_build(), app_private.inspector_safe(jsonb, int), app_private.inspector_ts(timestamptz);
drop table if exists app_private.inspector_state, app_private.inspector_calls, app_private.inspector_key;
