-- Погрузочный лист: откуда вес строки (Оля 24.12 «Да, пометить»; разбор письма Дота: у 3 накладных маршрута
-- Применено к рабочей базе 24.12 и выпущено v144 после слов Оли «Поменять и выпустить».
-- вес на сайте больше, чем в один-эс). Один-эс считает вес = количество × вес единицы; если вес единицы
-- не заполнен — строка 0. Сайт для весовых товаров берёт количество в кг — это реальный вес, его оставляем,
-- но строку помечаем: w_src = 'unit' (как в один-эс) или 'kg' (в один-эс вес не заполнен).
-- Меняется только то, что функция отдаёт; таблицы и данные не трогаются.
do $$
declare d text;
begin
  d := pg_get_functiondef('app_private.fleet_load_rows(jsonb,jsonb)'::regprocedure);
  if position('''w_src''' in d) = 0 then
    d := replace(d, E'      ''weight'', case\n',
      E'      ''w_src'', case\n          when nullif(u.data->>''Вес'', '''')::numeric > 0 then ''unit''\n          when (n.data->>''Весовой'') = ''true'' and coalesce(nullif(u.data->>''Коэффициент'', '''')::numeric, 0) > 0 then ''kg''\n        end,\n      ''weight'', case\n');
    if position('''w_src''' in d) = 0 then raise exception 'fleet_load_rows: anchor not found'; end if;
    execute d;
  end if;
end $$;
