-- Проверка после первых двух ночных загрузок, только чтение: изменение остатка между снимками против суммы операций за это время. Суммы не печатаются.
select right(c.account, 4) tail, x.at, x.at_prev, x.balance - x.prev = coalesce(s.v, 0) as ledger_ok,
       x.available - x.prev_av = coalesce(s.v, 0) as available_ok, x.balance = x.available as same
  from (select b.*, lag(at) over w at_prev, lag(balance) over w prev, lag(available) over w prev_av from bank_private.abank_balances b window w as (partition by connection_id, currency order by at)) x
  join public.bank_connections c on c.id = x.connection_id
  left join lateral (select sum(case t.direction when 'C' then t.amount else -t.amount end) v from public.bank_transactions t where t.connection_id = x.connection_id and t.currency = x.currency
     and bank_private.abank_tx_at(t.source_date_time_dat_od_tim_p) > x.at_prev and bank_private.abank_tx_at(t.source_date_time_dat_od_tim_p) <= x.at) s on true
 where x.at_prev is not null order by 1, 2;
