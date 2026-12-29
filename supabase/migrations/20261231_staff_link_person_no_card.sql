-- Подбор людей из один-эс: вход уже связан с физлицом, а карточки сотрудника у физлица нет. Окно отвечало «уже связан» и дальше не пускало.
-- Теперь говорит, что карточки нет (есть кнопка «Завести карточку»), и даёт присоединить карточку, выбранную по имени. Права не меняются.
-- Откат: вернуть прежнюю строку (supabase/migrations/20261231_staff_link.sql).
do $m$
declare d text := pg_get_functiondef('public.staff_link(jsonb)'::regprocedure);
  a text := 'if v_cur is not null and v_cur = v_pid then block := ''already''; elsif'; b text := 'if v_cur is not null and v_cur = v_pid then if r.card is not null then block := ''already''; end if; elsif';
begin
  if position(b in d) > 0 then return; end if;
  if (length(d) - length(replace(d, a, ''))) <> length(a) then raise exception 'staff_link: текст не тот, ничего не меняю'; end if;
  execute replace(d, a, b);
end $m$;
