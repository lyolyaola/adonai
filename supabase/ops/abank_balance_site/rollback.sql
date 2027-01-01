-- Откат показа остатка А-Банка: сначала файлы сайта прошлой версии, потом этот файл. Записанные остатки не трогает.
begin;
create or replace function public.site_account_period(p_from date default null, p_to date default null)
 returns table(account text, income numeric, expense numeric, ops bigint, last_op_at timestamp with time zone, last_op_date date, opening numeric, closing numeric)
 language sql stable set search_path to ''
as $function$
  select b.account,
    coalesce(sum(o.income) filter (where o.day >= coalesce(p_from, '-infinity'::date) and o.day <= coalesce(p_to, 'infinity'::date)), 0),
    coalesce(sum(o.expense) filter (where o.day >= coalesce(p_from, '-infinity'::date) and o.day <= coalesce(p_to, 'infinity'::date)), 0),
    coalesce(sum(o.n) filter (where o.day >= coalesce(p_from, '-infinity'::date) and o.day <= coalesce(p_to, 'infinity'::date)), 0)::bigint,
    max(o.last_at) filter (where o.day >= coalesce(p_from, '-infinity'::date) and o.day <= coalesce(p_to, 'infinity'::date)),
    max(o.day) filter (where o.day >= coalesce(p_from, '-infinity'::date) and o.day <= coalesce(p_to, 'infinity'::date)),
    case when p_from is null then null else coalesce(b.balance, 0) - coalesce(sum(o.income - o.expense) filter (where o.day >= p_from), 0) end,
    coalesce(b.balance, 0) - coalesce(sum(o.income - o.expense) filter (where o.day > coalesce(p_to, 'infinity'::date)), 0)
  from public.site_balances b
  left join public.bank_daily o on o.account = b.account
  group by b.account, b.balance
$function$;
-- столбцы available и history_from остаются пустыми: убрать их без удаления вида нельзя
create or replace view public.site_balances with (security_invoker = true) as
select distinct on (b.account) b.account, c.name as account_name, coalesce(co.name, c.name) as company, c.owner_tax_id as company_code, b.currency, b.period_end as balance_date,
       nullif(b.source_balanceout, '')::numeric as balance, nullif(b.source_balancein, '')::numeric as balance_start,
       nullif(b.source_turnovercred, '')::numeric as day_income, nullif(b.source_turnoverdebt, '')::numeric as day_expense,
       b.source_state as state, b.fetched_at, null::numeric as available, null::date as history_from
  from public.bank_balances b left join public.bank_connections c on c.account = b.account left join public.bank_companies co on co.id = c.company_id
 order by b.account, b.period_end desc, b.fetched_at desc;
drop function app_private.abank_site_balances();
commit;
