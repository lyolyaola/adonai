-- Откат 20261231090000_cash_same_moment_digest_year.sql: те же места, обратная замена (функции как в v302). Пересчёты кассы остаются. Повторять можно.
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
  ) v(fn, now_, was)
  loop
    d := pg_get_functiondef(e.fn::regprocedure);
    if position(e.now_ in d) > 0 then continue; end if;
    n := (length(d) - length(replace(d, e.was, ''))) / length(e.was);
    if n <> 1 then raise exception 'cash_same_moment: в % ожидаемое место найдено % раз', e.fn, n; end if;
    execute replace(d, e.was, e.now_);
  end loop;
end $do$;
commit;
