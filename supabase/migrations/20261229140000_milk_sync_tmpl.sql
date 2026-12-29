-- Загрузка листа таблицы «Молоко»: образцы формул считались заново для каждой новой и пустой строки.
-- На листе «Производство» (10 тысяч строк, 367 пустых) это перегрузило базу 29.12.2026. Теперь считаются один раз. Результат загрузки тот же, права не меняются.
do $do$
declare d text := pg_get_functiondef('app_private.milk_sync_load(jsonb)'::regprocedure); a text := 'with tmpl as (  --'; b text := 'with tmpl as materialized (  --';
begin
  if position(b in d) > 0 then return; end if;
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'milk_sync_load: место правки не найдено'; end if;
  execute replace(d, a, b);
end $do$;
