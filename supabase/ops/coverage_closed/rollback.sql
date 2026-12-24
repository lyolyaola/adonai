-- Откат 20261224_coverage_closed.sql
-- Определение из рабочей базы 24.12 (только текст функции, прочитан на чтение)
CREATE OR REPLACE FUNCTION bank_private.coverage_check()
 RETURNS TABLE(company text, token_status text, account_tail text, kind text, from_day date, to_day date, days integer)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with acc as (
    select co.name, co.token_status st, bc.id, right(bc.account, 4) tail, co.history_from
      from public.bank_connections bc join public.bank_companies co on co.id = bc.company_id
     where co.active and bc.provider = 'privatbank'),
  y as (select (now() at time zone 'Europe/Kyiv')::date - 1 d),
  tday as (
    select a.*, g::date d from acc a, y, generate_series(a.history_from, y.d, interval '1 day') g),
  tmiss as (
    select t.* from tday t
     where not exists (select 1 from public.bank_import_runs r where r.connection_id = t.id and r.endpoint = 'transactions'
                         and r.status = 'complete' and t.d between r.period_start and r.period_end)),
  bfirst as (
    select a.id, min(b.period_start) f from acc a join public.bank_balances b on b.connection_id = a.id and b.period_start = b.period_end group by a.id),
  bday as (
    select a.*, g::date d from acc a join bfirst f on f.id = a.id, y, generate_series(f.f, y.d, interval '1 day') g),
  bmiss as (
    select x.*, 'пропуск остатков'::text k from bday x
     where not exists (select 1 from public.bank_balances b where b.connection_id = x.id and b.period_start = x.d and b.period_end = x.d)
    union all
    select x.*, 'остаток не окончательный' from bday x
     where exists (select 1 from public.bank_balances b where b.connection_id = x.id and b.period_start = x.d and b.period_end = x.d)
       and not exists (select 1 from public.bank_balances b where b.connection_id = x.id and b.period_start = x.d and b.period_end = x.d
                         and b.source_is_final_bal = 'true')),
  grp as (
    select name, st, tail, id, 'пропуск выписки'::text k, d, d - (row_number() over (partition by id order by d))::int g from tmiss
    union all
    select name, st, tail, id, k, d, d - (row_number() over (partition by id, k order by d))::int from bmiss)
  select name, st, tail, k, min(d), max(d), count(*)::int from grp group by name, st, tail, id, k, g
  union all
  select a.name, a.st, a.tail, 'попытки исчерпаны', r.period_start, r.period_end, (r.period_end - r.period_start + 1)
    from public.bank_import_runs r join acc a on a.id = r.connection_id where r.status = 'exhausted'
  union all
  select a.name, a.st, a.tail, 'нет данных по остаткам', a.history_from, y.d, (y.d - a.history_from + 1)
    from acc a, y where not exists (select 1 from bfirst f where f.id = a.id)
  union all
  select co.name, co.token_status, null::text, 'поиск счетов не работает', (co.discover_error_since at time zone 'Europe/Kyiv')::date,
         (now() at time zone 'Europe/Kyiv')::date,
         ((now() at time zone 'Europe/Kyiv')::date - (co.discover_error_since at time zone 'Europe/Kyiv')::date + 1)
    from public.bank_companies co where co.active and co.discover_attempts >= 5
  union all
  select co.name, co.token_status, right(t.account, 4), 'дубль', null::date, null::date, count(*)::int
    from public.bank_transactions t join public.bank_connections bc on bc.id = t.connection_id
    join public.bank_companies co on co.id = bc.company_id
   group by co.name, co.token_status, t.account, t.currency, t.bank_ref, t.bank_ref_line having count(*) > 1
$function$;
