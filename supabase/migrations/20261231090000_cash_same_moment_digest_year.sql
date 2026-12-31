-- Проверка Дота за 30.12.2026.
-- 1) Закрытие кассы (v302): факт сравнивается с остатком на минуту пересчёта, а не с остатком «сейчас». Расход или приход после пересчёта больше не
--    выглядит недостачей или излишком; документ, внесённый позже задним числом, учитывается.
-- 2) Утренняя сводка: год лимитов ФОП берётся из дня сводки, а не из дня отправки. Сводка за 31 декабря, которая уходит 1 января, показывает итог старого года.
-- Меняются только эти места, повторная установка ничего не делает. Откат: ops/cash_same_moment/rollback.sql
begin;
do $do$
declare e record; d text; n int;
begin
  for e in select * from (values
    ('app_private.cash_counts_list(uuid)', '''live_diff'', c.counted - v_live,', '''live_diff'', c.counted - app_private.cash_balance(c.desk_id, c.counted_at),'),
    ('app_private.cash_desks_list()', '''live_diff'', lc.counted - bal.val,', '''live_diff'', lc.counted - app_private.cash_balance(lc.desk_id, lc.counted_at),'),
    ('app_private.cash_closing_status(date)', '''live_diff'', dc.counted - bal.val,', '''live_diff'', dc.counted - app_private.cash_balance(dc.desk_id, dc.counted_at),'),
    ('app_private.cash_closing_status(date)', '''live_diff'', lc.counted - bal.val,', '''live_diff'', lc.counted - app_private.cash_balance(lc.desk_id, lc.counted_at),'),
    ('app_private.digest_data(uuid,date,timestamptz)', 'v_year int := extract(year from p_now at time zone ''Europe/Kyiv'')::int;', 'v_year int := extract(year from p_day)::int; v_lim_to date := least((p_now at time zone ''Europe/Kyiv'')::date, make_date(extract(year from p_day)::int, 12, 31));'),
    ('app_private.digest_data(uuid,date,timestamptz)', 'app_private.fop_income(make_date(v_year, 1, 1), v_today) d on d.owner_tax_id = c.tax_id and d.day between make_date(v_year, 1, 1) and v_today and', 'app_private.fop_income(make_date(v_year, 1, 1), v_lim_to) d on d.owner_tax_id = c.tax_id and d.day between make_date(v_year, 1, 1) and v_lim_to and')
  ) v(fn, was, now_)
  loop
    d := pg_get_functiondef(e.fn::regprocedure);
    if position(e.now_ in d) > 0 then continue; end if;
    n := (length(d) - length(replace(d, e.was, ''))) / length(e.was);
    if n <> 1 then raise exception 'cash_same_moment: в % ожидаемое место найдено % раз', e.fn, n; end if;
    execute replace(d, e.was, e.now_);
  end loop;
end $do$;
commit;
