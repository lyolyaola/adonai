-- Итог пробного дня: только причины, статусы и количества. Сумм, счетов и названий нет.
select reason, raw->>'process_flag' as process_flag, count(*) as rows,
       count(*) filter (where left(raw->>'date_create', 10) = raw->>'date') as time_same_day
  from bank_private.abank_rejects where kind = 'payment' and resolved_at is null group by 1, 2 order by 1, 2;
select period_from, ok, received, saved, rejected, error_code from bank_private.abank_runs where kind = 'payments' order by id;
select count(*) as posted_must_be_0 from public.bank_transactions t join public.bank_connections c on c.id = t.connection_id where c.provider = 'abank';
