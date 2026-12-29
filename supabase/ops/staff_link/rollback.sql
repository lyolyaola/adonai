-- Откат подбора людей: сначала вернуть сайт и функцию ai. Уже сделанные связи остаются, их видно в «Журнале регистрации».
begin;
drop function if exists public.staff_link(jsonb);
drop function if exists app_private.staff_people();
do $m$ declare d text := pg_get_functiondef('public.workday_link_1c(jsonb)'::regprocedure); i int := position('  if v_emp is not null and ((v_1c <>' in d); j int := position('  -- Вариант А: привязать пользователя сайта' in d); begin
  if i > 0 and j > i then execute left(d, i - 1) || substr(d, j); end if; end $m$;
commit;
