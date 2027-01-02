-- Откат «Затрат подразделения». Сначала вернуть прежние файлы сайта, потом выполнить это. Документы не затрагиваются.
drop function if exists public.dept_costs(jsonb);
drop function if exists app_private.dept_costs(jsonb);
drop function if exists app_private.dept_lines(text, date, text[]);
drop table if exists app_private.dept_home;
