-- Donai и графики: касса снова читается (замечание Андрея № 5 и DONAI-REPORTS-001 Дота, 27.12.2026).
-- Было: app_chart_query с набором cash читал таблицу cash_ops напрямую, а прямого чтения у вошедших нет (так и должно быть) — отказ у всех, даже у владельца.
-- Стало: строки отдаёт app_private.chart_cash_rows. Права те же, что у журнала кассы: «Касса: журнал», свои кассы, свои организации; назначение — только с правом на тексты, номера счетов под маской.
-- Таблица остаётся закрытой, права людей не меняются, данные не пишутся. Переводы между кассами и банком — не оборот (как у банка); раньше касса их считала.
-- Откат: supabase/ops/chart_cash/rollback.sql
insert into app_private.fn_snapshot(tag, fn, def)
select 'chart_cash_20261228', p.oid::regprocedure, pg_get_functiondef(p.oid) from pg_proc p
 where p.oid = 'app_private.app_chart_query__raw(jsonb)'::regprocedure and not exists (select 1 from app_private.fn_snapshot where tag = 'chart_cash_20261228') on conflict (tag, fn) do nothing;

create or replace function app_private.chart_cash_rows(p_from date, p_to date)
returns table(d date, desk text, counterparty text, counterparty_code text, direction text, person text, company text, company_code text, internal text, income numeric, expense numeric, amount numeric, purpose text)
language plpgsql stable security definer set search_path = '' as $$
declare v_dk uuid[]; v_ck uuid[]; v_free boolean; v_iban boolean;
begin
  if auth.uid() is null or not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception using errcode = '22023', message = 'bad_dates'; end if;
  v_dk := array(select k.id from public.cash_desks k where app_private.desk_ok(k.id));
  v_ck := array(select c.id from public.bank_companies c where app_private.co_ok(c.id));
  v_free := app_private.acc_view('data.free_text'); v_iban := app_private.see_iban();
  return query select (o.op_at at time zone 'Europe/Kyiv')::date, k.name, coalesce(nullif(coalesce(cp.name, o.counterparty_name), ''), '—'), cp.code, o.direction, coalesce(nullif(o.entered_by_name, ''), '—'),
      coalesce(co.name, '—'), co.tax_id, case when app_private.cash_kind_internal(o.kind) then 'yes' else 'no' end,
      case when o.direction = 'in' then o.amount else 0 end, case when o.direction = 'out' then o.amount else 0 end, o.amount,
      case when v_free then case when v_iban then o.purpose else app_private.mask_acc_text(o.purpose) end end
    from public.cash_ops o join public.cash_desks k on k.id = o.desk_id left join public.counterparties cp on cp.id = o.counterparty_id left join public.bank_companies co on co.id = o.company_id
   where o.cancelled_at is null and k.currency = 'UAH' and o.desk_id = any(v_dk) and (o.company_id is null or o.company_id = any(v_ck))
     and o.op_at >= p_from::timestamp at time zone 'Europe/Kyiv' and o.op_at < (p_to + 1)::timestamp at time zone 'Europe/Kyiv';
end $$;
revoke all on function app_private.chart_cash_rows(date, date) from public, anon;
grant execute on function app_private.chart_cash_rows(date, date) to authenticated;

CREATE OR REPLACE FUNCTION app_private.app_chart_query__raw(q jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '8s'
AS $function$
declare
  ds text := coalesce(nullif(q->>'dataset',''), 'ops');
  xk text := nullif(q->>'x','');
  sk text := nullif(q->>'split','');
  per text := coalesce(nullif(q->>'period',''), '30d');
  fl jsonb := coalesce(q->'filters', '{}'::jsonb);
  lang text := coalesce(nullif(q->>'lang',''), 'ru');
  today date := (now() at time zone 'Europe/Kyiv')::date;
  f date; t date; pf date; pt date;
  dims jsonb; meas jsonb; base text; addv text[];
  ms text[] := '{}'; m text; mexpr text[] := '{}';
  xexpr text; sexpr text; timed boolean := false; step text; tr text;
  topn int; srt text; cmp boolean := coalesce(q->>'compare','') in ('true','1','yes');
  sqltxt text; res json; rows_json json; rest_json json; series_json json; prev_json json;
  p_company text; p_compname text; p_cp text; p_cpcode text; p_q text; p_dir text; p_min numeric; p_status text; p_desk text; p_person text;
  p_internal text := coalesce(nullif(fl->>'internal',''), 'exclude');
  esc text;
  n_buckets int;
  v_found bigint; v_bal numeric; v_week numeric; v_pend int; v_pend_sum numeric; v_avg numeric; v_start numeric; v_end numeric; v_inc numeric; v_exp numeric; v_int numeric;
begin
  if (q->>'from') ~ '^\d{4}-\d{2}-\d{2}$' and (q->>'to') ~ '^\d{4}-\d{2}-\d{2}$' then
    f := (q->>'from')::date; t := (q->>'to')::date; per := 'custom';
  else
    case per
      when 'today' then f := today; t := today;
      when 'yesterday' then f := today - 1; t := today - 1;
      when '7d' then f := today - 6; t := today;
      when '30d' then f := today - 29; t := today;
      when '90d' then f := today - 89; t := today;
      when 'this_week' then f := date_trunc('week', today)::date; t := today;
      when 'last_week' then f := date_trunc('week', today)::date - 7; t := date_trunc('week', today)::date - 1;
      when 'this_month' then f := date_trunc('month', today)::date; t := today;
      when 'last_month' then f := (date_trunc('month', today) - interval '1 month')::date; t := date_trunc('month', today)::date - 1;
      when 'this_quarter' then f := date_trunc('quarter', today)::date; t := today;
      when 'last_quarter' then f := (date_trunc('quarter', today) - interval '3 months')::date; t := date_trunc('quarter', today)::date - 1;
      when 'this_year' then f := date_trunc('year', today)::date; t := today;
      when 'last_year' then f := (date_trunc('year', today) - interval '1 year')::date; t := date_trunc('year', today)::date - 1;
      when '6m' then f := (date_trunc('month', today) - interval '5 months')::date; t := today;
      when '12m' then f := (date_trunc('month', today) - interval '11 months')::date; t := today;
      when 'all' then f := date '2020-01-01'; t := today;
      else raise exception 'bad period' using hint = 'period: today, yesterday, 7d, 30d, 90d, this_week, last_week, this_month, last_month, this_quarter, last_quarter, this_year, last_year, 6m, 12m, all, or from/to dates';
    end case;
  end if;
  if f > t or t - f > 4000 then raise exception 'bad dates'; end if;
  if per in ('this_month','last_month') then pf := (date_trunc('month', f) - interval '1 month')::date; pt := pf + (t - f);
    if pt >= f then pt := f - 1; end if;
  else pf := f - (t - f) - 1; pt := f - 1; end if;

  esc := replace(replace(replace(coalesce(fl->>'company',''), '\', '\\'), '%', '\%'), '_', '\_');
  if esc ~ '^\d{8,10}$' then p_company := esc; elsif esc <> '' then p_compname := '%' || left(esc, 80) || '%'; end if;
  esc := replace(replace(replace(coalesce(fl->>'counterparty',''), '\', '\\'), '%', '\%'), '_', '\_');
  if esc ~ '^\d{8,10}$' then p_cpcode := esc; elsif esc <> '' then p_cp := '%' || left(esc, 80) || '%'; end if;
  esc := replace(replace(replace(coalesce(fl->>'purpose',''), '\', '\\'), '%', '\%'), '_', '\_');
  if esc <> '' then p_q := '%' || left(esc, 80) || '%'; end if;
  p_dir := case fl->>'direction' when 'in' then 'in' when 'out' then 'out' end;
  if (fl->>'min_amount') ~ '^\d+(\.\d+)?$' then p_min := (fl->>'min_amount')::numeric; end if;
  p_status := case when fl->>'status' in ('draft','pending','approved','rejected','sent','paid','cancelled') then fl->>'status' end;
  esc := replace(replace(replace(coalesce(fl->>'desk',''), '\', '\\'), '%', '\%'), '_', '\_');
  if esc <> '' then p_desk := '%' || left(esc, 80) || '%'; end if;
  esc := replace(replace(replace(coalesce(fl->>'person',''), '\', '\\'), '%', '\%'), '_', '\_');
  if esc <> '' then p_person := '%' || left(esc, 80) || '%'; end if;
  if p_internal not in ('exclude','include','only') then p_internal := 'exclude'; end if;

  if ds = 'limits' then return public.app_tax_limits(null); end if;
  if ds = 'kpi' then
    select coalesce(sum(balance), 0) into v_bal from site_balances where currency = 'UAH';
    select coalesce(sum(income) - sum(expense), 0) into v_week from site_daily where op_date between today - 6 and today and currency = 'UAH' and internal_kind is null;
    select count(*), coalesce(sum(amount), 0) into v_pend, v_pend_sum from site_spend_requests where status = 'pending';
    return json_build_object('dataset','kpi','balance',v_bal,'week',v_week,'pending',v_pend,'pending_sum',v_pend_sum,'to',today,'from',today-6);
  end if;

  if ds = 'waterfall' then
    select coalesce(sum(p.opening), 0), coalesce(sum(p.closing), 0) into v_start, v_end
      from site_account_period(f, t) p join site_balances b on b.account = p.account and b.currency = 'UAH';
    with o as (
      select income, expense, internal_kind is not null as internal
      from site_daily where op_date between f and t and currency = 'UAH')
    select coalesce(sum(income) filter (where not internal), 0), coalesce(sum(expense) filter (where not internal), 0),
           coalesce(sum(income - expense) filter (where internal), 0)
      into v_inc, v_exp, v_int from o;
    with o as (
      select coalesce(nullif(counterparty,''),'—') k, expense from site_daily
      where op_date between f and t and currency = 'UAH' and expense > 0 and internal_kind is null),
    g as (select k, sum(expense) v from o group by 1 order by 2 desc limit 4)
    select json_agg(json_build_object('k', k, 'v', v) order by v desc) into rows_json from g;
    return json_build_object('dataset','waterfall','from',f,'to',t,'start',v_start,'income',v_inc,'expense',v_exp,
      'internal',v_int,'end',v_end,'top',coalesce(rows_json,'[]'::json));
  end if;

  if ds = 'forecast' then
    select coalesce(sum(balance), 0) into v_bal from site_balances where currency = 'UAH';
    select coalesce((sum(income) - sum(expense)) / 90.0, 0) into v_avg
      from site_daily where op_date between today - 90 and today - 1 and currency = 'UAH';
    with days as (select generate_series(today - 29, today, interval '1 day')::date d),
    net as (select op_date d, sum(income - expense) v from site_daily where op_date > today - 30 and currency = 'UAH' group by 1),
    past as (select d.d, v_bal - coalesce((select sum(v) from net where net.d > d.d), 0) b from days d),
    fut as (select (today + i) d, v_bal + v_avg * i b from generate_series(1, 30) i)
    select json_agg(json_build_object('k', to_char(d,'YYYY-MM-DD'), 'b', round(b, 2), 'f', d > today) order by d)
      into rows_json from (select * from past union all select * from fut) z;
    return json_build_object('dataset','forecast','balance',v_bal,'avg',round(v_avg,2),'end',round(v_bal + v_avg*30,2),'today',today,'rows',rows_json);
  end if;

  if ds = 'ops' and p_q is null and p_min is null then
    base := $b$select op_date d, company, company_code, coalesce(nullif(account_name,''), account) account,
        coalesce(nullif(counterparty,''),'—') counterparty, case direction when 'C' then 'in' else 'out' end direction,
        income, expense, amount_uah amount, n, max_amount mx,
        case when internal_kind is not null then 'yes' else 'no' end internal
      from site_daily
      where op_date between $1 and $2 and currency = 'UAH'
        and ($3::text is null or company_code = $3) and ($4::text is null or company ilike $4)
        and ($5::text is null or counterparty ilike $5 or coalesce(counterparty_code,'') = $5) and ($6::text is null or counterparty_code = $6)
        and ($7::text is null or $9::numeric is null)
        and ($8::text is null or direction = case $8 when 'in' then 'C' else 'D' end)
        and ($14::text = 'include' or (($14::text = 'only') = (internal_kind is not null)))$b$;
    dims := '{"company":"company","account":"account","counterparty":"counterparty","direction":"direction","internal":"internal"}';
    meas := '{"income":"sum(income)","expense":"sum(expense)","net":"sum(income) - sum(expense)","count":"sum(n)::numeric","avg":"round(sum(amount) / nullif(sum(n), 0), 2)","max":"max(mx)"}';
    addv := '{income,expense,net,count}';
  elsif ds = 'ops' then
    base := $b$select op_date d, company, company_code, coalesce(nullif(account_name,''), account) account,
        coalesce(nullif(counterparty,''),'—') counterparty, case direction when 'C' then 'in' else 'out' end direction,
        income, expense, amount_uah amount,
        case when internal_kind is not null then 'yes' else 'no' end internal
      from site_operations_x
      where op_date between $1 and $2 and currency = 'UAH'
        and ($3::text is null or company_code = $3) and ($4::text is null or company ilike $4)
        and ($5::text is null or counterparty ilike $5 or coalesce(counterparty_code,'') = $5) and ($6::text is null or counterparty_code = $6)
        and ($7::text is null or purpose ilike $7)
        and ($8::text is null or direction = case $8 when 'in' then 'C' else 'D' end)
        and ($9::numeric is null or amount_uah >= $9)
        and ($14::text = 'include' or (($14::text = 'only') = (internal_kind is not null)))$b$;
    dims := '{"company":"company","account":"account","counterparty":"counterparty","direction":"direction","internal":"internal"}';
    meas := '{"income":"sum(income)","expense":"sum(expense)","net":"sum(income) - sum(expense)","count":"count(*)::numeric","avg":"round(avg(amount), 2)","max":"max(amount)"}';
    addv := '{income,expense,net,count}';
  elsif ds = 'cash' then
    -- Таблица кассы закрыта для прямого чтения; строки отдаёт app_private.chart_cash_rows с теми же правами, что у журнала кассы
    if p_q is not null and not app_private.acc_view('data.free_text') then raise exception using errcode = '42501', message = 'not_allowed', detail = 'purpose'; end if;
    base := $b$select o.d, o.desk, o.counterparty, o.direction, o.person, o.company, o.internal, o.income, o.expense, o.amount
      from app_private.chart_cash_rows($1, $2) o
      where ($3::text is null or o.company_code = $3) and ($4::text is null or o.company ilike $4)
        and ($5::text is null or o.counterparty ilike $5 or o.counterparty_code = $5) and ($6::text is null or o.counterparty_code = $6) and ($7::text is null or o.purpose ilike $7)
        and ($8::text is null or o.direction = $8) and ($9::numeric is null or o.amount >= $9)
        and ($11::text is null or o.desk ilike $11) and ($12::text is null or o.person ilike $12)
        and ($14::text = 'include' or o.internal = case $14 when 'only' then 'yes' else 'no' end)$b$;
    dims := '{"desk":"desk","counterparty":"counterparty","direction":"direction","person":"person","company":"company","internal":"internal"}';
    meas := '{"income":"sum(income)","expense":"sum(expense)","net":"sum(income) - sum(expense)","count":"count(*)::numeric","avg":"round(avg(amount), 2)","max":"max(amount)"}';
    addv := '{income,expense,net,count}';
  elsif ds = 'requests' then
    base := $b$select (r.created_at at time zone 'Europe/Kyiv')::date d, r.status, coalesce(nullif(r.recipient_name,''),'—') recipient,
        coalesce(r.created_by_name,'—') person,
        coalesce(case $13 when 'uk' then e.name_uk when 'en' then e.name_en end, e.name_ru, '—') item,
        case when r.urgent then 'yes' else 'no' end urgent, r.amount
      from site_spend_requests r left join expense_items e on e.id = r.expense_item_id
      where (r.created_at at time zone 'Europe/Kyiv')::date between $1 and $2
        and ($5::text is null or r.recipient_name ilike $5 or coalesce(r.recipient_code,'') = $5) and ($7::text is null or r.purpose ilike $7)
        and ($9::numeric is null or r.amount >= $9) and ($10::text is null or r.status = $10)
        and ($12::text is null or r.created_by_name ilike $12)$b$;
    dims := '{"status":"status","recipient":"recipient","person":"person","item":"item","urgent":"urgent"}';
    meas := '{"amount":"sum(amount)","count":"count(*)::numeric","avg":"round(avg(amount), 2)","max":"max(amount)"}';
    addv := '{amount,count}';
  elsif ds = 'balances' then
    base := $b$select company, coalesce(nullif(account_name,''), account) account, balance from site_balances
      where currency = 'UAH' and ($3::text is null or company_code = $3) and ($4::text is null or company ilike $4)$b$;
    dims := '{"company":"company","account":"account"}';
    meas := '{"balance":"sum(balance)","count":"count(*)::numeric"}';
    addv := '{balance,count}';
  else
    raise exception 'bad dataset' using hint = 'dataset: ops, cash, requests, balances, kpi, waterfall, forecast';
  end if;
  if ds <> 'balances' then
    dims := dims || '{"day":"d","week":"date_trunc(''week'', d)::date","month":"date_trunc(''month'', d)::date","quarter":"date_trunc(''quarter'', d)::date","year":"date_trunc(''year'', d)::date","weekday":"extract(isodow from d)::int::text"}';
  end if;

  if jsonb_typeof(q->'measures') = 'array' then
    select coalesce(array_agg(x), '{}') into ms from (select jsonb_array_elements_text(q->'measures') x limit 3) z;
  end if;
  if cardinality(ms) = 0 then
    ms := array[case ds when 'requests' then 'amount' when 'balances' then 'balance' else 'expense' end];
  end if;
  foreach m in array ms loop
    if not meas ? m then raise exception 'bad measure %', m using hint = 'measures for ' || ds || ': ' || (select string_agg(k, ', ') from jsonb_object_keys(meas) k); end if;
    mexpr := mexpr || (meas->>m);
  end loop;

  if xk is null then
    sqltxt := format('with b as (%s) select json_build_array(%s) from b', base,
      (select string_agg(format('coalesce(%s, 0)', e), ', ') from unnest(mexpr) e));
    execute sqltxt into res using f, t, p_company, p_compname, p_cp, p_cpcode, p_q, p_dir, p_min, p_status, p_desk, p_person, lang, p_internal;
    if ds = 'cash' then
      execute format('select count(*) from (%s) b', base) into v_found using f, t, p_company, p_compname, p_cp, p_cpcode, p_q, p_dir, p_min, p_status, p_desk, p_person, lang, p_internal;
      return json_build_object('dataset',ds,'x',null,'measures',ms,'from',f,'to',t,'internal',p_internal,'found',v_found,'rows',json_build_array(json_build_object('k',null,'v',res)));
    end if;
    return json_build_object('dataset',ds,'x',null,'measures',ms,'from',f,'to',t,'rows',json_build_array(json_build_object('k',null,'v',res)));
  end if;

  if not dims ? xk then raise exception 'bad x %', xk using hint = 'x for ' || ds || ': ' || (select string_agg(k, ', ') from jsonb_object_keys(dims) k); end if;
  xexpr := dims->>xk;
  timed := xk in ('day','week','month','quarter','year');
  topn := least(greatest(coalesce(case when (q->>'top') ~ '^\d{1,4}$' then (q->>'top')::int end, case when timed then 1000 else 10 end), 1), case when timed then 1000 else 50 end);
  srt := coalesce(nullif(q->>'sort',''), case when timed or xk = 'weekday' then 'key' else 'desc' end);
  if srt not in ('key','desc','asc') then srt := 'desc'; end if;

  if timed then
    step := case xk when 'day' then '1 day' when 'week' then '1 week' when 'month' then '1 month' when 'quarter' then '3 months' else '1 year' end;
    tr := case xk when 'day' then 'day' else xk end;
    n_buckets := case xk when 'day' then t - f + 1 when 'week' then (t - f) / 7 + 2 when 'month' then (t - f) / 28 + 2 else 60 end;
    if n_buckets > 400 then raise exception 'too many points' using hint = 'use week or month for a long period'; end if;
  end if;

  if sk is not null then
    if cardinality(ms) > 1 then raise exception 'split takes one measure'; end if;
    if not dims ? sk or sk in ('day','week','month','quarter','year') or sk = xk then raise exception 'bad split %', sk; end if;
    if not ms[1] = any(addv) then raise exception 'split needs a measure that adds up'; end if;
    sexpr := dims->>sk;
    sqltxt := format($s$
      with b as (%1$s),
      g as (select %2$s k, %3$s s, %4$s v from b group by 1, 2),
      ts as (select s from g group by s order by sum(v) desc nulls last limit 6),
      g2 as (select k, case when s in (select s from ts) then s else '__other' end s, sum(v) v from g group by 1, 2),
      xs as (select k from g2 group by k order by %5$s limit %6$s)
      select json_build_object(
        'rows', (select json_agg(json_build_object('k', %7$s, 's', s, 'v', json_build_array(v)) order by k, s) from g2 where k in (select k from xs)),
        'series', (select json_agg(s) from (select s from g2 group by s order by s = '__other', sum(v) desc) z),
        'rest', (select json_build_object('n', count(distinct k)) from g2 where k not in (select k from xs) having count(*) > 0))$s$,
      base, xexpr, sexpr, mexpr[1],
      case when timed or srt = 'key' then 'k' when srt = 'asc' then 'sum(v) asc nulls last' else 'sum(v) desc nulls last' end,
      topn, case when timed then 'to_char(k, ''YYYY-MM-DD'')' else 'k' end);
  elsif timed then
    sqltxt := format($s$
      with b as (%1$s),
      g as (select %2$s k, %3$s from b group by 1),
      s as (select generate_series(date_trunc(%4$L, $1::date), $2::date, %5$L::interval)::date k)
      select json_build_object('rows', (select json_agg(json_build_object('k', to_char(s.k, 'YYYY-MM-DD'), 'v', json_build_array(%6$s)) order by s.k) from s left join g on g.k = s.k))$s$,
      base, xexpr,
      (select string_agg(format('%s m%s', e, i), ', ') from unnest(mexpr) with ordinality u(e, i)),
      tr, step,
      (select string_agg(format('coalesce(g.m%s, 0)', i), ', ') from generate_series(1, cardinality(mexpr)) i));
  else
    sqltxt := format($s$
      with b as (%1$s),
      g as (select %2$s k, %3$s from b group by 1),
      r as (select g.*, row_number() over (order by %4$s) rn from g)
      select json_build_object(
        'rows', (select json_agg(json_build_object('k', k, 'v', json_build_array(%5$s)) order by rn) from r where rn <= %6$s),
        'rest', (select json_build_object('n', count(*), 'v', json_build_array(%7$s)) from r where rn > %6$s having count(*) > 0))$s$,
      base, xexpr,
      (select string_agg(format('%s m%s', e, i), ', ') from unnest(mexpr) with ordinality u(e, i)),
      case srt when 'key' then 'k' when 'asc' then 'm1 asc nulls last' else 'm1 desc nulls last' end,
      (select string_agg(format('m%s', i), ', ') from generate_series(1, cardinality(mexpr)) i),
      topn,
      (select string_agg(case when ms[i] = any(addv) then format('sum(m%s)', i) else 'null' end, ', ') from generate_series(1, cardinality(mexpr)) i));
  end if;
  execute sqltxt into res using f, t, p_company, p_compname, p_cp, p_cpcode, p_q, p_dir, p_min, p_status, p_desk, p_person, lang, p_internal;
  if ds = 'cash' then   -- «записей нет» и «ноль» — разные ответы: found = сколько записей попало в отбор
    execute format('select count(*) from (%s) b', base) into v_found using f, t, p_company, p_compname, p_cp, p_cpcode, p_q, p_dir, p_min, p_status, p_desk, p_person, lang, p_internal;
  end if;

  if cmp and sk is null and not timed and ds <> 'balances' then
    sqltxt := format('with b as (%s) select json_object_agg(k, v) from (select %s k, %s v from b group by 1) z', base, xexpr, mexpr[1]);
    execute sqltxt into prev_json using pf, pt, p_company, p_compname, p_cp, p_cpcode, p_q, p_dir, p_min, p_status, p_desk, p_person, lang, p_internal;
    select json_object_agg(key, value) into prev_json from json_each(prev_json)
      where key in (select r->>'k' from json_array_elements(res->'rows') r);
  end if;

  if ds = 'cash' then
    return json_build_object('dataset', ds, 'x', xk, 'split', sk, 'time', timed, 'measures', ms, 'from', f, 'to', t, 'internal', p_internal, 'found', v_found,
      'rows', coalesce(res->'rows', '[]'::json), 'rest', res->'rest', 'series', res->'series',
      'prev', case when prev_json is not null then json_build_object('from', pf, 'to', pt, 'v', prev_json) end);
  end if;
  return json_build_object('dataset', ds, 'x', xk, 'split', sk, 'time', timed, 'measures', ms, 'from', f, 'to', t,
    'internal', case when ds = 'ops' then p_internal end,
    'rows', coalesce(res->'rows', '[]'::json), 'rest', res->'rest', 'series', res->'series',
    'prev', case when prev_json is not null then json_build_object('from', pf, 'to', pt, 'v', prev_json) end);
end
$function$;
revoke all on function app_private.app_chart_query__raw(q jsonb) from public, anon; grant execute on function app_private.app_chart_query__raw(q jsonb) to authenticated;
notify pgrst, 'reload schema';
