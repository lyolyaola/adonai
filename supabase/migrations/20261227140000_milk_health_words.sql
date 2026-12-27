-- Сверка молока, только слова (27.12.2026). Свежесть считается по накладным с молоком, а писали «один-эс не присылал документы»:
-- выглядело так, будто стоит весь обмен. Сами правила и цифры не меняются. Зависит от 20261224_milk_sync.sql.
do $$ declare f regprocedure := 'app_private.milk_check_health()'::regprocedure; d text := pg_get_functiondef(f); n text;
  a1 text := 'один-эс не присылал документы больше 2 дней'; b1 text := 'новых накладных на молоко из один-эс нет больше 2 дней';
  a2 text := 'последний документ один-эс старше 3 дней'; b2 text := 'последняя накладная на молоко в один-эс старше 3 дней';
begin
  if strpos(d, b1) > 0 and strpos(d, b2) > 0 then return; end if;
  if strpos(d, a1) = 0 or strpos(d, a2) = 0 then raise exception 'milk_check_health другая: слова не найдены'; end if;
  insert into app_private.fn_snapshot(tag, fn, def) values ('milk_health_words_20261227', f, d) on conflict (tag, fn) do nothing;
  n := replace(replace(d, a1, b1), a2, b2);
  execute n;
end $$;
