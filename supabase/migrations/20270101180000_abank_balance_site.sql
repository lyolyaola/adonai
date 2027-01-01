-- Остаток А-Банка на сайте (Оля 01.01.2027: «Да, приведи А банк в порядок», «Запроси сейчас»).
-- site_balances = остатки Привата как раньше + последний снимок остатка каждого счёта А-Банка (balance_ledger).
-- Новые столбцы в конце: available — доступно с учётом лимита (только А-Банк), history_from — с какого дня загружены операции.
-- Кто видит: те же, кому открыт «Банк» и своя организация (как в правиле таблицы bank_balances); закрытый сеанс не видит ничего.
do $$ begin
  if md5(pg_get_viewdef('public.site_balances'::regclass)) <> '86e296bb1e8c061f44d5b3def59a2364' and position('abank_site_balances' in pg_get_viewdef('public.site_balances'::regclass)) = 0
     and current_setting('abank.test', true) is distinct from 'on' then raise exception 'site_balances изменился, показ остатка А-Банка не применён'; end if;
  if position('history_from' in pg_get_functiondef('public.site_account_period(date,date)'::regprocedure)) = 0
     and md5(pg_get_functiondef('public.site_account_period(date,date)'::regprocedure)) <> '35f89faeef5036fb98d8206b60745ecc' then raise exception 'site_account_period изменилась, показ остатка А-Банка не применён'; end if;
end $$;

create or replace function app_private.abank_site_balances()
returns table(account text, account_name text, company text, company_code text, currency text, balance_date date, balance numeric, available numeric, fetched_at timestamptz, history_from date)
language sql stable security definer set search_path to '' rows 5 as $$
  select distinct on (c.account) c.account, c.name, coalesce(co.name, c.name), c.owner_tax_id, b.currency, (b.at at time zone 'Europe/Kyiv')::date, b.balance, b.available, b.at,
         (select s.allowed_from from bank_private.abank_switch s where s.id = 1)
    from bank_private.abank_balances b join public.bank_connections c on c.id = b.connection_id and c.provider = 'abank'
    left join public.bank_companies co on co.id = c.company_id
   where case when auth.uid() is null then session_user = 'postgres' or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '') = 'service_role'
              else app_private.aal_ok() and app_private.acc_view('bank.journal') and (app_private.is_owner() or c.company_id = any (app_private.my_companies())) end
   order by c.account, b.at desc $$;
revoke all on function app_private.abank_site_balances() from public, anon;
grant execute on function app_private.abank_site_balances() to authenticated, service_role, backup_reader;

create or replace view public.site_balances with (security_invoker = true) as
select * from (select distinct on (b.account) b.account, c.name as account_name, coalesce(co.name, c.name) as company, c.owner_tax_id as company_code, b.currency, b.period_end as balance_date,
       nullif(b.source_balanceout, '')::numeric as balance, nullif(b.source_balancein, '')::numeric as balance_start,
       nullif(b.source_turnovercred, '')::numeric as day_income, nullif(b.source_turnoverdebt, '')::numeric as day_expense,
       b.source_state as state, b.fetched_at, null::numeric as available, null::date as history_from
  from public.bank_balances b left join public.bank_connections c on c.account = b.account left join public.bank_companies co on co.id = c.company_id
 order by b.account, b.period_end desc, b.fetched_at desc) p
union all
select a.account, a.account_name, a.company, a.company_code, a.currency, a.balance_date, a.balance, null, null, null, 'a', a.fetched_at, a.available, a.history_from
  from app_private.abank_site_balances() a;

-- До history_from операций нет, поэтому остатка на те дни нет: пусто, а не выдуманное число. Приват считается как раньше.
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
    case when p_from is null or p_from < b.history_from then null else coalesce(b.balance, 0) - coalesce(sum(o.income - o.expense) filter (where o.day >= p_from), 0) end,
    case when p_to < b.history_from - 1 then null else coalesce(b.balance, 0) - coalesce(sum(o.income - o.expense) filter (where o.day > coalesce(p_to, 'infinity'::date)), 0) end
  from public.site_balances b
  left join public.bank_daily o on o.account = b.account
  group by b.account, b.balance, b.history_from
$function$;
