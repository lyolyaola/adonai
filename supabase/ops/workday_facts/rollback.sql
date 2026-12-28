-- Откат WORKDAY-HELP: данных миграция не хранит. Сначала вернуть прежнюю функцию ai и сайт, потом это.
drop function if exists public.workday_facts(jsonb);
drop function if exists app_private.wd_act_label(text, text);
drop function if exists app_private.wd_doc_area(text);
