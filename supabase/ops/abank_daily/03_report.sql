-- Итог ежедневной загрузки без сумм и номеров счетов: дни по статусам, карантин по причинам, последние ошибки.
with w as (select greatest(allowed_from, coalesce(closed_to + 1, allowed_from)) f, least(coalesce(allowed_to, (now() at time zone 'Europe/Kyiv')::date - 1), (now() at time zone 'Europe/Kyiv')::date - 1) t
             from bank_private.abank_switch where id = 1 and allowed_from is not null),
     x as (select bc.owner_tax_id tax_id, right(bc.account, 4) account_tail, g::date as day, bank_private.abank_day_status(bc.id, g::date) status
             from public.bank_connections bc cross join w cross join generate_series(w.f, w.t, interval '1 day') g where bc.provider = 'abank')
select tax_id, account_tail, status, count(*) days, min(day) first_day, max(day) last_day from x group by 1, 2, 3 order by 1, 2, 3;
select c.owner_tax_id, j.reason, count(*) from bank_private.abank_rejects j join public.bank_connections c on c.id = j.connection_id
 where j.resolved_at is null group by 1, 2 order by 1, 2;
select tax_id, kind, error_code, count(*), max(at) from bank_private.abank_runs where not ok and at > now() - interval '3 days' group by 1, 2, 3 order by 5 desc;
