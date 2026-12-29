-- Подбор людей из один-эс: в справочнике есть записи из одного слова («Прізвище» без имени). Имени нет, сравнение давало «неизвестно»,
-- и такой человек попадал в ответ на любой запрос. Теперь нет имени — нет совпадения по имени. Права, связи и карточки не меняются.
-- Откат: вернуть строку без coalesce (supabase/migrations/20261231_staff_link.sql).
do $m$
declare d text := pg_get_functiondef('public.staff_link(jsonb)'::regprocedure);
  a text := 'app_private.nm_key(a.t[2]) = app_private.nm_key(w)'; b text := 'coalesce(app_private.nm_key(a.t[2]) = app_private.nm_key(w), false)';
begin
  if position(b in d) > 0 then return; end if;
  if (length(d) - length(replace(d, a, ''))) <> length(a) then raise exception 'staff_link: текст не тот, ничего не меняю'; end if;
  execute replace(d, a, b);
end $m$;
