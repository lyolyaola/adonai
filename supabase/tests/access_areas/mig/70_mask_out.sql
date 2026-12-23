-- Маска в ответах сервера (сгенерировано mask_gen.py). Оригиналы — app_private.<имя>__raw, без изменений.
set check_function_bodies = off;
CREATE OR REPLACE FUNCTION app_private.abank_status__raw()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not (coalesce(app_private.is_owner(), false) or coalesce(app_private.acc_view('bank.journal'), false)) then raise exception 'not_allowed'; end if;
  return jsonb_build_object(
    'stage', (select stage from bank_private.abank_switch where id = 1),
    'companies', coalesce((select jsonb_agg(jsonb_build_object('tax_id', a.tax_id, 'name', coalesce(c.name, a.note),
        'status', case when not a.enabled or (select stage from bank_private.abank_switch where id = 1) < 1 or t.disabled then 'выключено'
                       when t.tax_id is null then 'нет токена' else t.status end,
        'enabled', a.enabled and (select stage from bank_private.abank_switch where id = 1) >= 1,
        'last_ok_at', t.last_ok_at, 'last_error', t.last_error,
        'new_token_waiting', t.new_secret_name is not null,
        'pilot_tail', right(t.pilot_iban, 4), 'load_from', t.load_from, 'load_to', t.load_to,
        'accounts', (select count(*) from public.bank_connections bc where bc.owner_tax_id = a.tax_id and bc.provider = 'abank'),
        'rejects', (select count(*) from bank_private.abank_rejects r where r.tax_id = a.tax_id and r.resolved_at is null),
        'last_payments_at', (select max(r.at) from bank_private.abank_runs r where r.tax_id = a.tax_id and r.kind = 'payments' and r.ok))
      order by a.tax_id)
      from bank_private.abank_allowed a left join public.bank_companies c on c.tax_id = a.tax_id left join bank_private.abank_tokens t on t.tax_id = a.tax_id), '[]'::jsonb));
end $function$;
revoke all on function app_private.abank_status__raw() from public, anon; grant execute on function app_private.abank_status__raw() to authenticated;
CREATE OR REPLACE FUNCTION public.abank_status() RETURNS jsonb LANGUAGE sql stable SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.abank_status__raw()::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.app_activity_summary__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select app_private.activity_summary(p) $function$;
revoke all on function app_private.app_activity_summary__raw(p jsonb) from public, anon; grant execute on function app_private.app_activity_summary__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.app_activity_summary(p jsonb) RETURNS json LANGUAGE sql stable SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.app_activity_summary__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.app_audit_list__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select app_private.audit_list(p) $function$;
revoke all on function app_private.app_audit_list__raw(p jsonb) from public, anon; grant execute on function app_private.app_audit_list__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.app_audit_list(p jsonb) RETURNS json LANGUAGE sql stable SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.app_audit_list__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.app_chart_data__raw(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  d0 date := (now() at time zone 'Europe/Kyiv')::date;
  per text := coalesce(p->>'period', '30d');
  f date; t date := d0;
  g text := p->>'group';
  src text := p->>'source';
  co text := nullif(p->>'company', '');
  dir text := coalesce(p->>'dir', 'out');
  n int := least(15, greatest(3, coalesce((p->>'top')::int, 10)));
  rows json;
begin
  if not app_private.chart_ok(p - 'id' - 'title' || jsonb_build_object('id','x00','title','x','type', coalesce(p->>'type','bar'))) then
    raise exception using errcode = '22023', message = 'bad_chart'; end if;
  if co is not null and co !~ '^\d{8,10}$' then co := null; end if;
  f := case per when 'today' then d0 when '7d' then d0 - 6 when '30d' then d0 - 29 when '90d' then d0 - 89
    when 'this_month' then date_trunc('month', d0)::date
    when 'last_month' then (date_trunc('month', d0) - interval '1 month')::date
    when 'this_year' then date_trunc('year', d0)::date
    when '12m' then (date_trunc('month', d0) - interval '11 months')::date else d0 - 29 end;
  if per = 'last_month' then t := (date_trunc('month', d0) - interval '1 day')::date; end if;
  if g is null then g := case when t - f <= 31 then 'day' when t - f <= 100 then 'week' else 'month' end; end if;

  if src = 'flow' then
    select json_agg(json_build_object('k', s.k, 'a', coalesce(x.a, 0), 'b', coalesce(x.b, 0)) order by s.k) into rows
      from (select distinct date_trunc(g, d)::date k from generate_series(f, t, interval '1 day') d) s
      left join (select date_trunc(g, o.op_date)::date k, sum(o.income) a, sum(o.expense) b
                   from public.site_daily o
                  where o.op_date between f and t and (co is null or o.company_code = co) group by 1) x on x.k = s.k;
  elsif src = 'counterparties' then
    select json_agg(json_build_object('k', k, 'a', a) order by a desc) into rows from (
      select coalesce(nullif(o.counterparty, ''), '—') k, sum(case when dir = 'in' then o.income else o.expense end) a
        from public.site_daily o
       where o.op_date between f and t and (co is null or o.company_code = co)
       group by 1 having sum(case when dir = 'in' then o.income else o.expense end) > 0
       order by 2 desc limit n) x;
  elsif src = 'companies' then
    select json_agg(json_build_object('k', k, 'a', a, 'b', b) order by a + b desc) into rows from (
      select coalesce(o.company, o.company_code, '—') k, sum(o.income) a, sum(o.expense) b
        from public.site_daily o where o.op_date between f and t group by 1) x;
  elsif src = 'balances' then
    select json_agg(json_build_object('k', k, 'a', a) order by a desc) into rows from (
      select coalesce(b.company, '—') k, sum(b.balance) a from public.site_balances b
       where b.currency = 'UAH' and (co is null or b.company_code = co) group by 1 having sum(b.balance) <> 0) x;
  elsif src = 'cash' then
    select json_agg(json_build_object('k', e->>'name', 'a', (e->>'balance')::numeric) order by (e->>'balance')::numeric desc) into rows
      from json_array_elements(coalesce(public.cash_desks_list(), '[]'::json)) e where coalesce((e->>'active')::boolean, true);
  elsif src = 'requests' then
    select json_agg(json_build_object('k', r.status, 'a', r.n, 'b', r.s) order by r.n desc) into rows from (
      select q.status, count(*)::int n, sum(q.amount) s from public.site_spend_requests q
       where q.created_at >= f::timestamp at time zone 'Europe/Kyiv' and q.created_at < (t + 1)::timestamp at time zone 'Europe/Kyiv'
       group by 1) r;
  elsif src = 'activity' then
    select json_agg(json_build_object('k', e->>'name', 'a', (e->>'minutes')::int, 'b', (e->>'changes')::int)) into rows
      from json_array_elements(public.app_activity_summary(jsonb_build_object('from', f, 'to', t))) e;
  end if;
  return json_build_object('from', f, 'to', t, 'group', g, 'rows', coalesce(rows, '[]'::json));
end $function$;
revoke all on function app_private.app_chart_data__raw(p jsonb) from public, anon; grant execute on function app_private.app_chart_data__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.app_chart_data(p jsonb) RETURNS json LANGUAGE sql stable SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.app_chart_data__raw(p)::jsonb)::json $function$;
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
  v_bal numeric; v_week numeric; v_pend int; v_pend_sum numeric; v_avg numeric; v_start numeric; v_end numeric; v_inc numeric; v_exp numeric; v_int numeric;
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
    base := $b$select (o.op_at at time zone 'Europe/Kyiv')::date d, k.name desk, coalesce(nullif(o.counterparty_name,''),'—') counterparty,
        o.direction, coalesce(o.entered_by_name,'—') person,
        case when o.direction = 'in' then o.amount else 0 end income, case when o.direction = 'out' then o.amount else 0 end expense, o.amount
      from cash_ops o join cash_desks k on k.id = o.desk_id
      where o.cancelled_at is null and (o.op_at at time zone 'Europe/Kyiv')::date between $1 and $2
        and ($5::text is null or o.counterparty_name ilike $5) and ($7::text is null or o.purpose ilike $7)
        and ($8::text is null or o.direction = $8) and ($9::numeric is null or o.amount >= $9)
        and ($11::text is null or k.name ilike $11) and ($12::text is null or o.entered_by_name ilike $12)$b$;
    dims := '{"desk":"desk","counterparty":"counterparty","direction":"direction","person":"person"}';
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

  if cmp and sk is null and not timed and ds <> 'balances' then
    sqltxt := format('with b as (%s) select json_object_agg(k, v) from (select %s k, %s v from b group by 1) z', base, xexpr, mexpr[1]);
    execute sqltxt into prev_json using pf, pt, p_company, p_compname, p_cp, p_cpcode, p_q, p_dir, p_min, p_status, p_desk, p_person, lang, p_internal;
    select json_object_agg(key, value) into prev_json from json_each(prev_json)
      where key in (select r->>'k' from json_array_elements(res->'rows') r);
  end if;

  return json_build_object('dataset', ds, 'x', xk, 'split', sk, 'time', timed, 'measures', ms, 'from', f, 'to', t,
    'internal', case when ds = 'ops' then p_internal end,
    'rows', coalesce(res->'rows', '[]'::json), 'rest', res->'rest', 'series', res->'series',
    'prev', case when prev_json is not null then json_build_object('from', pf, 'to', pt, 'v', prev_json) end);
end
$function$;
revoke all on function app_private.app_chart_query__raw(q jsonb) from public, anon; grant execute on function app_private.app_chart_query__raw(q jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.app_chart_query(q jsonb) RETURNS json LANGUAGE sql stable SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.app_chart_query__raw(q)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.app_company_tax_group_set__raw(p_company uuid, p_group integer)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not app_private.can_tax_group() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if p_group is not null and p_group not in (0, 1, 2, 3) then raise exception using errcode = '22023', message = 'bad_group'; end if;
  update public.bank_companies set tax_group = nullif(p_group, 0), tax_group_confirmed = true where id = p_company;
  if not found then raise exception using errcode = '22023', message = 'no_company'; end if;
  return json_build_object('ok', true);
end $function$;
revoke all on function app_private.app_company_tax_group_set__raw(p_company uuid, p_group integer) from public, anon; grant execute on function app_private.app_company_tax_group_set__raw(p_company uuid, p_group integer) to authenticated;
CREATE OR REPLACE FUNCTION public.app_company_tax_group_set(p_company uuid, p_group integer) RETURNS json LANGUAGE sql volatile SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.app_company_tax_group_set__raw(p_company, p_group)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.app_company_vat_set__raw(p_company uuid, p_vat boolean)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not app_private.can_tax_group() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  update public.bank_companies set vat_payer = p_vat where id = p_company;
  if not found then raise exception using errcode = '22023', message = 'no_company'; end if;
  return json_build_object('ok', true);
end $function$;
revoke all on function app_private.app_company_vat_set__raw(p_company uuid, p_vat boolean) from public, anon; grant execute on function app_private.app_company_vat_set__raw(p_company uuid, p_vat boolean) to authenticated;
CREATE OR REPLACE FUNCTION public.app_company_vat_set(p_company uuid, p_vat boolean) RETURNS json LANGUAGE sql volatile SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.app_company_vat_set__raw(p_company, p_vat)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.app_morning_brief__raw()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select app_private.morning_brief();
$function$;
revoke all on function app_private.app_morning_brief__raw() from public, anon; grant execute on function app_private.app_morning_brief__raw() to authenticated;
CREATE OR REPLACE FUNCTION public.app_morning_brief() RETURNS jsonb LANGUAGE sql stable SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.app_morning_brief__raw()::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.app_tax_limits__raw(p_year integer DEFAULT NULL::integer)
 RETURNS json
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  today date := (now() at time zone 'Europe/Kyiv')::date;
  y int := coalesce(p_year, extract(year from (now() at time zone 'Europe/Kyiv'))::int);
  f date := make_date(y, 1, 1);
  t date := least(make_date(y, 12, 31), today);
  r json;
begin
  if y < 2020 or y > 2100 then raise exception using errcode = '22023', message = 'bad_year'; end if;
  with inc as (
    select d.owner_tax_id code, sum(d.amount) v from public.bank_daily d
     where d.day between f and t and d.direction = 'C' and coalesce(d.internal_kind, '') not in ('self', 'cash_own') and not d.refund
     group by 1),
  co as (
    select c.id, c.name, c.tax_id, c.tax_group, c.tax_group_confirmed, l.limit_uah, coalesce(i.v, 0) v
      from public.bank_companies c
      left join public.tax_limits l on l.year = y and l.grp = c.tax_group
      left join inc i on i.code = c.tax_id)
  select json_agg(json_build_object('id', id, 'k', name, 'code', tax_id, 'g', tax_group, 'ok', tax_group_confirmed,
      'lim', limit_uah, 'v', round(v, 2), 'pct', case when limit_uah > 0 then round(100 * v / limit_uah, 1) end)
    order by (case when limit_uah > 0 then v / limit_uah end) desc nulls last, v desc) into r from co;
  return json_build_object('dataset', 'limits', 'year', y, 'from', f, 'to', t, 'edit', app_private.can_tax_group(),
    'source', (select min(source) from public.tax_limits where year = y),
    'limits', (select json_object_agg(grp, limit_uah) from public.tax_limits where year = y),
    'rows', coalesce(r, '[]'::json));
end $function$;
revoke all on function app_private.app_tax_limits__raw(p_year integer) from public, anon; grant execute on function app_private.app_tax_limits__raw(p_year integer) to authenticated;
CREATE OR REPLACE FUNCTION public.app_tax_limits(p_year integer DEFAULT NULL::integer) RETURNS json LANGUAGE sql stable SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.app_tax_limits__raw(p_year)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.bank_acq_bind__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.bank_acq_bind(p) $function$;
revoke all on function app_private.bank_acq_bind__raw(p jsonb) from public, anon; grant execute on function app_private.bank_acq_bind__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.bank_acq_bind(p jsonb) RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.bank_acq_bind__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.bank_acq_info__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.bank_acq_info(p) $function$;
revoke all on function app_private.bank_acq_info__raw(p jsonb) from public, anon; grant execute on function app_private.bank_acq_info__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.bank_acq_info(p jsonb) RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.bank_acq_info__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.bank_item_rule__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.bank_item_rule(p) $function$;
revoke all on function app_private.bank_item_rule__raw(p jsonb) from public, anon; grant execute on function app_private.bank_item_rule__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.bank_item_rule(p jsonb) RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.bank_item_rule__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.bank_journal__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.bank_journal(p) $function$;
revoke all on function app_private.bank_journal__raw(p jsonb) from public, anon; grant execute on function app_private.bank_journal__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.bank_journal(p jsonb) RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.bank_journal__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.bank_journal_cps__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.bank_journal_cps(p) $function$;
revoke all on function app_private.bank_journal_cps__raw(p jsonb) from public, anon; grant execute on function app_private.bank_journal_cps__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.bank_journal_cps(p jsonb) RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.bank_journal_cps__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.bank_refresh_now__raw()
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.bank_refresh_now() $function$;
revoke all on function app_private.bank_refresh_now__raw() from public, anon; grant execute on function app_private.bank_refresh_now__raw() to authenticated;
CREATE OR REPLACE FUNCTION public.bank_refresh_now() RETURNS jsonb LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.bank_refresh_now__raw()::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.bank_sync_state__raw()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select app_private.bank_sync_state() $function$;
revoke all on function app_private.bank_sync_state__raw() from public, anon; grant execute on function app_private.bank_sync_state__raw() to authenticated;
CREATE OR REPLACE FUNCTION public.bank_sync_state() RETURNS jsonb LANGUAGE sql stable SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.bank_sync_state__raw()::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.bank_tx_item__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.bank_tx_item(p) $function$;
revoke all on function app_private.bank_tx_item__raw(p jsonb) from public, anon; grant execute on function app_private.bank_tx_item__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.bank_tx_item(p jsonb) RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.bank_tx_item__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.bank_tx_item_set__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.bank_tx_item_set(p) $function$;
revoke all on function app_private.bank_tx_item_set__raw(p jsonb) from public, anon; grant execute on function app_private.bank_tx_item_set__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.bank_tx_item_set(p jsonb) RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.bank_tx_item_set__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.bank_tx_items_of__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.bank_tx_items_of(p) $function$;
revoke all on function app_private.bank_tx_items_of__raw(p jsonb) from public, anon; grant execute on function app_private.bank_tx_items_of__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.bank_tx_items_of(p jsonb) RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.bank_tx_items_of__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.cash_auto_move__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.cash_auto_move(p) $function$;
revoke all on function app_private.cash_auto_move__raw(p jsonb) from public, anon; grant execute on function app_private.cash_auto_move__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.cash_auto_move(p jsonb) RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.cash_auto_move__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.cash_bank_info__raw()
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.cash_bank_info() $function$;
revoke all on function app_private.cash_bank_info__raw() from public, anon; grant execute on function app_private.cash_bank_info__raw() to authenticated;
CREATE OR REPLACE FUNCTION public.cash_bank_info() RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.cash_bank_info__raw()::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.cash_book__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select app_private.cash_book(p) $function$;
revoke all on function app_private.cash_book__raw(p jsonb) from public, anon; grant execute on function app_private.cash_book__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.cash_book(p jsonb) RETURNS json LANGUAGE sql stable SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.cash_book__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.cash_count_save__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.cash_count_save(p) $function$;
revoke all on function app_private.cash_count_save__raw(p jsonb) from public, anon; grant execute on function app_private.cash_count_save__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.cash_count_save(p jsonb) RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.cash_count_save__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.cash_counts_list__raw(p_desk uuid)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.cash_counts_list(p_desk) $function$;
revoke all on function app_private.cash_counts_list__raw(p_desk uuid) from public, anon; grant execute on function app_private.cash_counts_list__raw(p_desk uuid) to authenticated;
CREATE OR REPLACE FUNCTION public.cash_counts_list(p_desk uuid) RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.cash_counts_list__raw(p_desk)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.cash_desks_list__raw()
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.cash_desks_list() $function$;
revoke all on function app_private.cash_desks_list__raw() from public, anon; grant execute on function app_private.cash_desks_list__raw() to authenticated;
CREATE OR REPLACE FUNCTION public.cash_desks_list() RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.cash_desks_list__raw()::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.cash_item_names__raw(p jsonb DEFAULT '{}'::jsonb)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(json_agg(n order by n), '[]'::json) from (
    select distinct n from (
      select i.name_ru n from public.expense_items i where i.active
      union all select o.onec->>'item' from public.cash_ops o where o.onec ? 'item'
      union all select e->>'item' from public.cash_ops o, jsonb_array_elements(coalesce(o.onec->'pays', '[]'::jsonb)) e where o.onec ? 'pays'
    ) a where n is not null and n <> '' and (coalesce(p->>'q', '') = '' or n ilike '%' || (p->>'q') || '%')
      and app_private.acc_view('cash.journal')
    limit 200) b
$function$;
revoke all on function app_private.cash_item_names__raw(p jsonb) from public, anon; grant execute on function app_private.cash_item_names__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.cash_item_names(p jsonb DEFAULT '{}'::jsonb) RETURNS json LANGUAGE sql stable SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.cash_item_names__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.cash_journal__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.cash_journal(p) $function$;
revoke all on function app_private.cash_journal__raw(p jsonb) from public, anon; grant execute on function app_private.cash_journal__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.cash_journal(p jsonb) RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.cash_journal__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.cash_op_check__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.cash_op_check(p) $function$;
revoke all on function app_private.cash_op_check__raw(p jsonb) from public, anon; grant execute on function app_private.cash_op_check__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.cash_op_check(p jsonb) RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.cash_op_check__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.cash_op_photo__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.cash_op_photo(p) $function$;
revoke all on function app_private.cash_op_photo__raw(p jsonb) from public, anon; grant execute on function app_private.cash_op_photo__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.cash_op_photo(p jsonb) RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.cash_op_photo__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.cash_op_photos__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select app_private.cash_op_photos(p) $function$;
revoke all on function app_private.cash_op_photos__raw(p jsonb) from public, anon; grant execute on function app_private.cash_op_photos__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.cash_op_photos(p jsonb) RETURNS json LANGUAGE sql stable SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.cash_op_photos__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.cash_op_sign__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.cash_op_sign(p) $function$;
revoke all on function app_private.cash_op_sign__raw(p jsonb) from public, anon; grant execute on function app_private.cash_op_sign__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.cash_op_sign(p jsonb) RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.cash_op_sign__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.cash_op_signs__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select app_private.cash_op_signs(p) $function$;
revoke all on function app_private.cash_op_signs__raw(p jsonb) from public, anon; grant execute on function app_private.cash_op_signs__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.cash_op_signs(p jsonb) RETURNS json LANGUAGE sql stable SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.cash_op_signs__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.cash_people__raw(q text)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select app_private.cash_people(q) $function$;
revoke all on function app_private.cash_people__raw(q text) from public, anon; grant execute on function app_private.cash_people__raw(q text) to authenticated;
CREATE OR REPLACE FUNCTION public.cash_people(q text) RETURNS json LANGUAGE sql stable SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.cash_people__raw(q)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.cash_period__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.cash_period(p) $function$;
revoke all on function app_private.cash_period__raw(p jsonb) from public, anon; grant execute on function app_private.cash_period__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.cash_period(p jsonb) RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.cash_period__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.cash_points_list__raw()
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.cash_points_list() $function$;
revoke all on function app_private.cash_points_list__raw() from public, anon; grant execute on function app_private.cash_points_list__raw() to authenticated;
CREATE OR REPLACE FUNCTION public.cash_points_list() RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.cash_points_list__raw()::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.cash_who__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.cash_who(p) $function$;
revoke all on function app_private.cash_who__raw(p jsonb) from public, anon; grant execute on function app_private.cash_who__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.cash_who(p jsonb) RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.cash_who__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.cp_settle__raw(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare cps text[];
begin
  if not app_private.acc_view('ref.cps') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select coalesce(array_agg(code_1c), '{}') into cps from public.onec_partners where counterparty_id = (p->>'cp')::bigint;
  return jsonb_build_object('acts', app_private.settle_acts(cps), 'contracts', (select coalesce(jsonb_agg(jsonb_build_object('contract', c.code_1c, 'name', c.name, 'code', c.code, 'kind', c.kind,
      'org', (select coalesce(nullif(o.our_name, ''), o.name) from public.onec_orgs o where o.code_1c = c.org_1c),
      'balance', s.bal, 'opening', op.amt, 'opening_act', op.act_no, 'opening_from', op.act_from, 'last', s.last,
      'open', (select coalesce(jsonb_agg(jsonb_build_object('doc', sd.doc, 'kind', split_part(sd.doc, ':', 1), 'id', split_part(sd.doc, ':', 2),
                 'no', coalesce(r.data->>'Номер', case when sd.doc like 'Остаток:%' then 'Долг на 01.01.2026' end), 'at', sd.at, 'amt', sd.amt, 'open', sd.open,
                 'comment', nullif(r.data->>'Комментарий', '')) order by sd.at), '[]')
               from app_private.settle_doc sd left join public.onec_raw r on r.meta = split_part(sd.doc, ':', 1) and r.id = split_part(sd.doc, ':', 2)
               where sd.contract = c.code_1c and sd.open <> 0)) order by s.last desc nulls last), '[]')
    from public.onec_contracts c
    join lateral (select sum(m.amt) bal, max(m.at) last from app_private.settle_mov m where m.contract = c.code_1c) s on s.last is not null
    left join app_private.settle_opening op on op.contract = c.code_1c
    where c.partner_1c = any(cps) and app_private.co_ok_1c(c.org_1c)));
end $function$;
revoke all on function app_private.cp_settle__raw(p jsonb) from public, anon; grant execute on function app_private.cp_settle__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.cp_settle(p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb LANGUAGE sql stable SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.cp_settle__raw(p)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.crm_clients__raw(p jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$select app_private.crm_clients(p)$function$;
revoke all on function app_private.crm_clients__raw(p jsonb) from public, anon; grant execute on function app_private.crm_clients__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.crm_clients(p jsonb) RETURNS jsonb LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.crm_clients__raw(p)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.doc_acc_set__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.doc_acc_set(p) $function$;
revoke all on function app_private.doc_acc_set__raw(p jsonb) from public, anon; grant execute on function app_private.doc_acc_set__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.doc_acc_set(p jsonb) RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.doc_acc_set__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.doc_postings__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.doc_postings(p) $function$;
revoke all on function app_private.doc_postings__raw(p jsonb) from public, anon; grant execute on function app_private.doc_postings__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.doc_postings(p jsonb) RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.doc_postings__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.exchange_1c_match__raw()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when not app_private.acc_view('sys.exchange') then null else jsonb_build_object(
    'orgs', (select count(*) from public.onec_orgs where not deleted),
    'orgs_matched', (select count(*) from public.onec_orgs where not deleted and company_id is not null),
    'orgs_missing', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'code', tax_key) order by name) from public.onec_orgs where not deleted and company_id is null), '[]'),
    'ours_missing', coalesce((select jsonb_agg(jsonb_build_object('name', b.name, 'code', b.tax_id) order by b.name) from public.bank_companies b
       where not exists (select 1 from public.onec_orgs o where o.company_id = b.id and not o.deleted)), '[]'),
    'partners', (select count(*) from public.onec_partners where not deleted),
    'partners_matched', (select count(*) from public.onec_partners where not deleted and counterparty_id is not null),
    'partners_no_code', (select count(*) from public.onec_partners where not deleted and tax_key is null),
    'contracts', (select count(*) from public.onec_contracts where not deleted),
    'contracts_priced', (select count(*) from public.onec_contracts where not deleted and price_type_id is not null)) end $function$;
revoke all on function app_private.exchange_1c_match__raw() from public, anon; grant execute on function app_private.exchange_1c_match__raw() to authenticated;
CREATE OR REPLACE FUNCTION public.exchange_1c_match() RETURNS jsonb LANGUAGE sql stable SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.exchange_1c_match__raw()::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.exchange_1c_set__raw(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active' and u.role = 'owner') then
    raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if p ? 'password' then
    if length(coalesce(p->>'password','')) < 10 or p->>'password' !~ '[A-Za-z]' or p->>'password' !~ '\d' then
      raise exception using errcode = '22023', message = 'weak_password'; end if;
    update app_private.exchange_1c_settings set pass_hash = extensions.crypt(p->>'password', extensions.gen_salt('bf')), updated_at = now() where id = 1;
    -- Старые входы один-эс больше не действуют (WHERE обязателен: запросы сайта не дают удалять без него).
    delete from app_private.exchange_1c_sessions where true;
    insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
      select w.uid, w.uname, 'sales', 'exchange_1c', '1', 'update', 'Пароль обмена с один-эс изменён' from app_private.audit_who() w;
  end if;
  if p ? 'price_type_id' then
    update app_private.exchange_1c_settings set price_type_id = nullif(p->>'price_type_id','')::bigint, updated_at = now() where id = 1;
    update public.goods g set price = gp.price, updated_at = now() from public.goods_prices gp
      where gp.goods_id = g.id and gp.price_type_id = nullif(p->>'price_type_id','')::bigint and g.price is distinct from gp.price;
  end if;
  return public.exchange_1c_status();
end $function$;
revoke all on function app_private.exchange_1c_set__raw(p jsonb) from public, anon; grant execute on function app_private.exchange_1c_set__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.exchange_1c_set(p jsonb) RETURNS jsonb LANGUAGE sql volatile SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.exchange_1c_set__raw(p)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.exchange_1c_status__raw()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when not app_private.acc_view('sys.exchange') then null else jsonb_build_object(
    'login', s.login, 'has_password', s.pass_hash is not null, 'price_type_id', s.price_type_id,
    'owner', exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.role = 'owner'),
    'price_types', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name,
       'n', (select count(*) from public.goods_prices gp where gp.price_type_id = t.id)) order by t.id) from public.price_types t), '[]'),
    'goods', (select count(*) from public.goods where code_1c is not null),
    'last', coalesce((select jsonb_agg(x order by (x->>'at') desc) from (select jsonb_build_object('at', l.at, 'kind', l.kind, 'mode', l.mode,
       'file', l.filename, 'ok', l.ok, 'note', l.note) x from public.exchange_1c_log l order by l.at desc limit 12) z), '[]')) end
  from app_private.exchange_1c_settings s where s.id = 1 $function$;
revoke all on function app_private.exchange_1c_status__raw() from public, anon; grant execute on function app_private.exchange_1c_status__raw() to authenticated;
CREATE OR REPLACE FUNCTION public.exchange_1c_status() RETURNS jsonb LANGUAGE sql stable SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.exchange_1c_status__raw()::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.fleet_cost_save__raw(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me bigint := app_private.fleet_me(); sid bigint := (p->>'shift_id')::bigint;
begin
  if me is null and not app_private.fleet_manage() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not exists (select 1 from public.fleet_shifts where id = sid and status = 'open' and (driver_id = me or app_private.fleet_manage())) then
    raise exception using message = 'shift_closed'; end if;
  if p ? 'cancel' then
    update public.fleet_shift_costs set cancelled_at = now() where id = (p->>'cancel')::bigint and shift_id = sid and cancelled_at is null;
  else
    if coalesce(p->>'photo', '') = '' then raise exception using message = 'no_photo'; end if;
    if coalesce(nullif(p->>'amount', '')::numeric, 0) <= 0 then raise exception using message = 'bad_amount'; end if;
    insert into public.fleet_shift_costs (shift_id, kind, amount, liters, odo, photo, ai, note)
    values (sid, coalesce(nullif(p->>'kind', ''), 'other'), (p->>'amount')::numeric, nullif(p->>'liters', '')::numeric,
            nullif(p->>'odo', '')::int, p->>'photo', case when jsonb_typeof(p->'ai') = 'object' then p->'ai' end, nullif(btrim(p->>'note'), ''));
  end if;
  return app_private.fleet_shift_json(sid);
end $function$;
revoke all on function app_private.fleet_cost_save__raw(p jsonb) from public, anon; grant execute on function app_private.fleet_cost_save__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.fleet_cost_save(p jsonb) RETURNS jsonb LANGUAGE sql volatile SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.fleet_cost_save__raw(p)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.fleet_my_day__raw()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me bigint := app_private.fleet_me(); sh bigint;
begin
  if me is null then return jsonb_build_object('driver', null, 'manage', app_private.fleet_manage()); end if;
  select id into sh from public.fleet_shifts where driver_id = me and status = 'open';
  return jsonb_build_object(
    'driver', (select jsonb_build_object('id', d.id, 'name', d.name, 'vehicle_id', d.vehicle_id) from public.fleet_drivers d where d.id = me),
    'shift', case when sh is not null then app_private.fleet_shift_json(sh) end,
    'last', (select jsonb_build_object('route_id', s.route_id, 'vehicle_id', s.vehicle_id) from public.fleet_shifts s where s.driver_id = me and s.status <> 'cancelled' order by s.started_at desc limit 1),
    'routes', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'code', r.code, 'name', r.name,
        'today', (select count(distinct split_part(o.data->>'Контрагент', ':', 2)) from public.onec_raw o where o.meta = 'Документ.РеализацияТоваровУслуг' and o.kind = 'doc'
                  and not o.removed and o.doc_at >= (now() at time zone 'Europe/Kyiv')::date::timestamp at time zone 'Europe/Kyiv' and split_part(o.data->>'PRO1C_Регион', ':', 2) = r.code_1c))
        order by r.name) from public.fleet_routes r where r.active and not r.removed_1c and r.docs60 > 0), '[]'),
    'vehicles', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'plate', v.plate, 'own', coalesce(v.own, v.own_auto, true),
        'odo', (select coalesce(s.end_odo, s.start_odo) from public.fleet_shifts s where s.vehicle_id = v.id and s.status <> 'cancelled' and coalesce(s.end_odo, s.start_odo) is not null order by s.started_at desc limit 1))
        order by v.plate) from public.fleet_vehicles v where v.active and not v.removed_1c), '[]'));
end $function$;
revoke all on function app_private.fleet_my_day__raw() from public, anon; grant execute on function app_private.fleet_my_day__raw() to authenticated;
CREATE OR REPLACE FUNCTION public.fleet_my_day() RETURNS jsonb LANGUAGE sql volatile SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.fleet_my_day__raw()::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.fleet_ref__raw(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare last timestamptz;
begin
  if not app_private.acc_view('fleet') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select max(synced_at) into last from public.fleet_routes;
  if last is null or last < now() - interval '1 hour' or coalesce((p->>'sync')::boolean, false) then perform app_private.fleet_sync(); end if;
  return jsonb_build_object(
    'manage', app_private.fleet_manage(),
    'synced', (select max(synced_at) from public.fleet_routes),
    'vehicles', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'code', v.code, 'name', v.name, 'model', v.model, 'plate', v.plate, 'vin', v.vin,
        'year', v.year, 'trailer', v.trailer, 'place', v.place, 'driver_id', v.driver_id, 'driver', d.name,
        'own', coalesce(v.own, v.own_auto), 'own_set', v.own is not null, 'fuel', v.fuel, 'tank_l', v.tank_l, 'norm_l100', v.norm_l100,
        'insurance_until', v.insurance_until, 'inspection_until', v.inspection_until, 'note', v.note, 'active', v.active and not v.removed_1c,
        'routes', (select string_agg(r.name, ', ' order by r.docs60 desc) from public.fleet_routes r where r.vehicle_id = v.id and r.docs60 > 0))
        order by v.code) from public.fleet_vehicles v left join public.fleet_drivers d on d.id = v.driver_id), '[]'),
    'drivers', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'code', d.code, 'name', d.name, 'vehicle_id', d.vehicle_id,
        'vehicle', concat_ws(' ', v.name, v.plate), 'employee_id', d.employee_id, 'employee', e.full_name, 'user_id', d.user_id, 'user', u.full_name,
        'phone', d.phone, 'note', d.note, 'active', d.active and not d.removed_1c,
        'routes', (select string_agg(r.name, ', ' order by r.docs60 desc) from public.fleet_routes r where r.driver_id = d.id and r.docs60 > 0))
        order by d.code) from public.fleet_drivers d left join public.fleet_vehicles v on v.id = d.vehicle_id
        left join public.employees e on e.id = d.employee_id left join public.app_users u on u.user_id = d.user_id), '[]'),
    'routes', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'code', r.code, 'name', r.name, 'grp', r.grp,
        'vehicle_id', r.vehicle_id, 'vehicle', concat_ws(' ', v.name, v.plate), 'driver_id', r.driver_id, 'driver', d.name,
        'ttn_vehicle', (select concat_ws(' ', tv.name, tv.plate) from public.fleet_vehicles tv where tv.id = r.ttn_vehicle_id),
        'ttn_driver', (select td.name from public.fleet_drivers td where td.id = r.ttn_driver_id),
        'desk_id', r.desk_id, 'desk', k.name, 'price', r.price, 'extra_point', r.extra_point, 'docs60', r.docs60, 'last_doc', r.last_doc,
        'points', (select count(*) from public.fleet_route_points rp where rp.route_id = r.id and not rp.hidden and (rp.docs60 > 0 or rp.manual)),
        'note', r.note, 'active', r.active and not r.removed_1c) order by (r.docs60 > 0) desc, r.grp nulls first, r.code)
        from public.fleet_routes r left join public.fleet_vehicles v on v.id = r.vehicle_id left join public.fleet_drivers d on d.id = r.driver_id
        left join public.cash_desks k on k.id = r.desk_id), '[]'),
    'desks', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name) order by k.name) from public.cash_desks k where k.active), '[]'),
    'employees', case when app_private.fleet_manage() then coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.full_name, 'pos', e.position) order by e.full_name)
        from public.employees e where e.fired_on is null), '[]') end,
    'users', case when app_private.fleet_manage() then coalesce((select jsonb_agg(jsonb_build_object('id', u.user_id, 'name', coalesce(nullif(u.full_name,''), u.email)) order by u.full_name)
        from public.app_users u where u.status = 'active'), '[]') end);
end $function$;
revoke all on function app_private.fleet_ref__raw(p jsonb) from public, anon; grant execute on function app_private.fleet_ref__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.fleet_ref(p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb LANGUAGE sql volatile SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.fleet_ref__raw(p)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.fleet_route_points__raw(p_route bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when not app_private.acc_view('fleet') then null else coalesce((select jsonb_agg(jsonb_build_object(
    'cp_id', c.id, 'name', c.name, 'code', c.no_1c, 'kind', c.kind, 'docs60', rp.docs60, 'last_doc', rp.last_doc, 'hidden', rp.hidden, 'manual', rp.manual)
    order by rp.hidden, rp.sort, c.name)
    from public.fleet_route_points rp join public.counterparties c on c.id = rp.counterparty_id
   where rp.route_id = p_route and (rp.docs60 > 0 or rp.manual)), '[]') end $function$;
revoke all on function app_private.fleet_route_points__raw(p_route bigint) from public, anon; grant execute on function app_private.fleet_route_points__raw(p_route bigint) to authenticated;
CREATE OR REPLACE FUNCTION public.fleet_route_points(p_route bigint) RETURNS jsonb LANGUAGE sql stable SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.fleet_route_points__raw(p_route)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.fleet_save__raw(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare k text := p->>'kind'; i bigint := (p->>'id')::bigint;
begin
  if not app_private.fleet_manage() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if k = 'vehicle' then
    update public.fleet_vehicles set
      own = case when p ? 'own' then nullif(p->>'own', '')::boolean else own end,
      fuel = case when p ? 'fuel' then nullif(p->>'fuel', '') else fuel end,
      tank_l = case when p ? 'tank_l' then nullif(p->>'tank_l', '')::numeric else tank_l end,
      norm_l100 = case when p ? 'norm_l100' then nullif(p->>'norm_l100', '')::numeric else norm_l100 end,
      insurance_until = case when p ? 'insurance_until' then nullif(p->>'insurance_until', '')::date else insurance_until end,
      inspection_until = case when p ? 'inspection_until' then nullif(p->>'inspection_until', '')::date else inspection_until end,
      note = case when p ? 'note' then nullif(btrim(p->>'note'), '') else note end,
      active = case when p ? 'active' then (p->>'active')::boolean else active end,
      updated_at = now() where id = i;
  elsif k = 'driver' then
    update public.fleet_drivers set
      employee_id = case when p ? 'employee_id' then nullif(p->>'employee_id', '')::bigint else employee_id end,
      user_id = case when p ? 'user_id' then nullif(p->>'user_id', '')::uuid else user_id end,
      phone = case when p ? 'phone' then nullif(btrim(p->>'phone'), '') else phone end,
      note = case when p ? 'note' then nullif(btrim(p->>'note'), '') else note end,
      active = case when p ? 'active' then (p->>'active')::boolean else active end,
      updated_at = now() where id = i;
  elsif k = 'route' then
    update public.fleet_routes set
      vehicle_id = case when p ? 'vehicle_id' then nullif(p->>'vehicle_id', '')::bigint else vehicle_id end,
      driver_id = case when p ? 'driver_id' then nullif(p->>'driver_id', '')::bigint else driver_id end,
      desk_id = case when p ? 'desk_id' then nullif(p->>'desk_id', '')::uuid else desk_id end,
      price = case when p ? 'price' then nullif(p->>'price', '')::numeric else price end,
      extra_point = case when p ? 'extra_point' then nullif(p->>'extra_point', '')::numeric else extra_point end,
      note = case when p ? 'note' then nullif(btrim(p->>'note'), '') else note end,
      active = case when p ? 'active' then (p->>'active')::boolean else active end,
      updated_at = now() where id = i;
  elsif k = 'point' then
    insert into public.fleet_route_points (route_id, counterparty_id, manual, hidden)
    values (i, (p->>'cp_id')::bigint, true, coalesce((p->>'hidden')::boolean, false))
    on conflict (route_id, counterparty_id) do update set hidden = coalesce((p->>'hidden')::boolean, false);
  else raise exception using message = 'bad_kind';
  end if;
  if not found then raise exception using message = 'not_found'; end if;
  return jsonb_build_object('ok', true);
end $function$;
revoke all on function app_private.fleet_save__raw(p jsonb) from public, anon; grant execute on function app_private.fleet_save__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.fleet_save(p jsonb) RETURNS jsonb LANGUAGE sql volatile SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.fleet_save__raw(p)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.fleet_shift_end__raw(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me bigint := app_private.fleet_me(); s public.fleet_shifts; odo int := nullif(p->>'odo', '')::int;
begin
  select * into s from public.fleet_shifts where id = (p->>'shift_id')::bigint and status = 'open' and (driver_id = me or app_private.fleet_manage());
  if s.id is null then raise exception using message = 'shift_closed'; end if;
  if s.own and odo is null then raise exception using message = 'no_odo'; end if;
  if s.own and coalesce(p->>'photo', '') = '' then raise exception using message = 'no_photo'; end if;
  if s.own and odo < s.start_odo then raise exception using message = 'odo_less'; end if;
  perform app_private.fleet_pay_trip(s.id);
  update public.fleet_shifts set status = 'closed', ended_at = now(), end_odo = case when s.own then odo end, end_photo = nullif(p->>'photo', ''),
    note = coalesce(nullif(btrim(p->>'note'), ''), note), updated_at = now() where id = s.id;
  return app_private.fleet_shift_json(s.id);
end $function$;
revoke all on function app_private.fleet_shift_end__raw(p jsonb) from public, anon; grant execute on function app_private.fleet_shift_end__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.fleet_shift_end(p jsonb) RETURNS jsonb LANGUAGE sql volatile SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.fleet_shift_end__raw(p)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.fleet_shift_get__raw(p_id bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when exists (select 1 from public.fleet_shifts s where s.id = p_id and app_private.acc_view('fleet')
    and (app_private.fleet_manage() or app_private.is_director() or s.driver_id = app_private.fleet_me()))
  then app_private.fleet_shift_json(p_id) end $function$;
revoke all on function app_private.fleet_shift_get__raw(p_id bigint) from public, anon; grant execute on function app_private.fleet_shift_get__raw(p_id bigint) to authenticated;
CREATE OR REPLACE FUNCTION public.fleet_shift_get(p_id bigint) RETURNS jsonb LANGUAGE sql stable SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.fleet_shift_get__raw(p_id)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.fleet_shift_start__raw(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me bigint := app_private.fleet_me(); r public.fleet_routes; v public.fleet_vehicles; sid bigint; own boolean; odo int := nullif(p->>'odo', '')::int;
  d0 timestamptz := (now() at time zone 'Europe/Kyiv')::date::timestamp at time zone 'Europe/Kyiv'; n int;
begin
  if me is null then raise exception using errcode = '42501', message = 'not_driver'; end if;
  if exists (select 1 from public.fleet_shifts where driver_id = me and status = 'open') then raise exception using message = 'shift_open'; end if;
  select * into r from public.fleet_routes where id = (p->>'route_id')::bigint and active;
  if r.id is null then raise exception using message = 'no_route'; end if;
  select * into v from public.fleet_vehicles where id = nullif(p->>'vehicle_id', '')::bigint and active;
  own := coalesce(v.own, v.own_auto, v.id is not null);
  if own and odo is null then raise exception using message = 'no_odo'; end if;
  if own and coalesce(p->>'photo', '') = '' then raise exception using message = 'no_photo'; end if;
  insert into public.fleet_shifts (driver_id, route_id, vehicle_id, own, start_odo, start_photo, desk_id)
  values (me, r.id, v.id, own, case when own then odo end, nullif(p->>'photo', ''), r.desk_id) returning id into sid;
  insert into public.fleet_shift_stops (shift_id, counterparty_id, sort, planned)
  select sid, pt.counterparty_id, row_number() over (order by min(o.doc_at)), sum((o.data->>'СуммаДокумента')::numeric)
    from public.onec_raw o join public.onec_partners pt on pt.code_1c = split_part(o.data->>'Контрагент', ':', 2) and pt.counterparty_id is not null
   where o.meta = 'Документ.РеализацияТоваровУслуг' and o.kind = 'doc' and not o.removed and o.doc_at >= d0
     and split_part(o.data->>'PRO1C_Регион', ':', 2) = r.code_1c
   group by pt.counterparty_id;
  get diagnostics n = row_count;
  if n = 0 then
    insert into public.fleet_shift_stops (shift_id, counterparty_id, sort)
    select sid, rp.counterparty_id, rp.sort from public.fleet_route_points rp
     where rp.route_id = r.id and not rp.hidden and (rp.docs60 > 0 or rp.manual) order by rp.sort limit 80;
  end if;
  perform app_private.fleet_pay_trip(sid);
  return app_private.fleet_shift_json(sid);
end $function$;
revoke all on function app_private.fleet_shift_start__raw(p jsonb) from public, anon; grant execute on function app_private.fleet_shift_start__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.fleet_shift_start(p jsonb) RETURNS jsonb LANGUAGE sql volatile SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.fleet_shift_start__raw(p)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.fleet_shifts_list__raw(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me bigint := app_private.fleet_me(); a date := coalesce(nullif(p->>'from', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  b date := coalesce(nullif(p->>'to', '')::date, a);
begin
  if not app_private.acc_view('fleet') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return coalesce((select jsonb_agg(app_private.fleet_shift_json(s.id) - 'stops' - 'costs' order by s.started_at desc)
    from public.fleet_shifts s where s.day between a and b and s.status <> 'cancelled'
     and (app_private.fleet_manage() or app_private.is_director() or s.driver_id = me)), '[]');
end $function$;
revoke all on function app_private.fleet_shifts_list__raw(p jsonb) from public, anon; grant execute on function app_private.fleet_shifts_list__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.fleet_shifts_list(p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb LANGUAGE sql stable SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.fleet_shifts_list__raw(p)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.fleet_stop_save__raw(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me bigint := app_private.fleet_me(); sid bigint := (p->>'shift_id')::bigint; x bigint := nullif(p->>'stop_id', '')::bigint;
begin
  if me is null and not app_private.fleet_manage() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not exists (select 1 from public.fleet_shifts where id = sid and status = 'open' and (driver_id = me or app_private.fleet_manage())) then
    raise exception using message = 'shift_closed'; end if;
  if x is null then
    insert into public.fleet_shift_stops (shift_id, counterparty_id, sort, extra)
    values (sid, (p->>'cp_id')::bigint, 1000, not exists (select 1 from public.fleet_route_points rp join public.fleet_shifts s on s.route_id = rp.route_id
                                                       where s.id = sid and rp.counterparty_id = (p->>'cp_id')::bigint and not rp.hidden))
    on conflict (shift_id, counterparty_id) do nothing;
  else
    update public.fleet_shift_stops set
      done_at = case when coalesce((p->>'done')::boolean, true) then coalesce(done_at, now()) end,
      amount = case when p ? 'amount' then nullif(p->>'amount', '')::numeric else amount end,
      note = case when p ? 'note' then nullif(btrim(p->>'note'), '') else note end
     where id = x and shift_id = sid;
    if not found then raise exception using message = 'not_found'; end if;
  end if;
  perform app_private.fleet_pay_trip(sid);
  return app_private.fleet_shift_json(sid);
end $function$;
revoke all on function app_private.fleet_stop_save__raw(p jsonb) from public, anon; grant execute on function app_private.fleet_stop_save__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.fleet_stop_save(p jsonb) RETURNS jsonb LANGUAGE sql volatile SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.fleet_stop_save__raw(p)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.gl_rule_set__raw(p jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.gl_rule_set(p) $function$;
revoke all on function app_private.gl_rule_set__raw(p jsonb) from public, anon; grant execute on function app_private.gl_rule_set__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.gl_rule_set(p jsonb) RETURNS jsonb LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.gl_rule_set__raw(p)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.gl_rules_get__raw()
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.gl_rules_get() $function$;
revoke all on function app_private.gl_rules_get__raw() from public, anon; grant execute on function app_private.gl_rules_get__raw() to authenticated;
CREATE OR REPLACE FUNCTION public.gl_rules_get() RETURNS jsonb LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.gl_rules_get__raw()::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.gl_seq_restore__raw(p jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$ select app_private.gl_seq_restore(p) $function$;
revoke all on function app_private.gl_seq_restore__raw(p jsonb) from public, anon; grant execute on function app_private.gl_seq_restore__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.gl_seq_restore(p jsonb) RETURNS jsonb LANGUAGE sql volatile SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.gl_seq_restore__raw(p)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.gl_seq_status__raw()
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$ select app_private.gl_seq_status() $function$;
revoke all on function app_private.gl_seq_status__raw() from public, anon; grant execute on function app_private.gl_seq_status__raw() to authenticated;
CREATE OR REPLACE FUNCTION public.gl_seq_status() RETURNS jsonb LANGUAGE sql volatile SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.gl_seq_status__raw()::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.goods_card__raw(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare g public.goods; d jsonb; v_grp text; v_units jsonb; v_prices jsonb; v_stock text; v_rep text;
begin
  if not app_private.acc_view_any(array['ref.goods','sales.orders']) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into g from public.goods where id = (p->>'id')::bigint;
  if g.id is null then return null; end if;
  select r.data into d from public.onec_raw r where r.meta = 'Справочник.Номенклатура' and r.id = g.code_1c;
  with recursive up as (select gg.id, gg.parent_id, gg.name, 1 n from public.goods_groups gg where gg.id = g.group_id
    union all select gg.id, gg.parent_id, gg.name, up.n + 1 from public.goods_groups gg join up on gg.id = up.parent_id where up.n < 10)
  select string_agg(name, ' / ' order by n desc) into v_grp from up;
  v_stock := split_part(coalesce(d->>'ЕдиницаХраненияОстатков', ''), ':', 2);
  v_rep := split_part(coalesce(d->>'ЕдиницаДляОтчетов', ''), ':', 2);
  select coalesce(jsonb_agg(jsonb_build_object('name', u.data->>'Наименование', 'code', u.data->>'Код',
      'coef', (u.data->>'Коэффициент')::numeric, 'weight', nullif((u.data->>'Вес')::numeric, 0), 'volume', nullif((u.data->>'Объем')::numeric, 0),
      'stock', u.id = v_stock, 'report', u.id = v_rep)
      order by (u.data->>'Коэффициент')::numeric, u.data->>'Наименование'), '[]')
    into v_units
    from public.onec_raw u
    where g.code_1c is not null and u.meta = 'Справочник.ЕдиницыИзмерения'
      and u.data->>'Владелец' = 'Справочник.Номенклатура:' || g.code_1c
      and not coalesce((u.data->>'ПометкаУдаления')::boolean, false);
  select coalesce(jsonb_agg(jsonb_build_object('type', pt.name, 'price', gp.price, 'at', gp.updated_at) order by pt.name), '[]') into v_prices
    from public.goods_prices gp join public.price_types pt on pt.id = gp.price_type_id where gp.goods_id = g.id;
  return jsonb_build_object('id', g.id, 'from_1c', g.code_1c is not null, 'in_1c', d is not null,
    'no', g.no_1c, 'name', g.name, 'full_name', nullif(btrim(d->>'НаименованиеПолное'), ''), 'article', g.article,
    'group', v_grp, 'active', g.active,
    'kind', app_private.onec_ref_name(d->>'ВидНоменклатуры'),
    'nom_group', app_private.onec_ref_name(d->>'НоменклатурнаяГруппа'),
    'category', app_private.onec_ref_name(d->>'КатегорияНоменклатуры'),
    'vat', nullif(split_part(coalesce(d->>'СтавкаНДС', ''), ':', 2), ''),
    'service', coalesce((d->>'Услуга')::boolean, false), 'weighed', coalesce((d->>'Весовой')::boolean, false),
    'base_unit', coalesce(app_private.onec_ref_name(d->>'БазоваяЕдиницаИзмерения'), g.unit),
    'comment', nullif(btrim(d->>'Комментарий'), ''),
    'units', v_units, 'prices', v_prices);
end $function$;
revoke all on function app_private.goods_card__raw(p jsonb) from public, anon; grant execute on function app_private.goods_card__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.goods_card(p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb LANGUAGE sql stable SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.goods_card__raw(p)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.handover_list__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.handover_list(p) $function$;
revoke all on function app_private.handover_list__raw(p jsonb) from public, anon; grant execute on function app_private.handover_list__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.handover_list(p jsonb) RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.handover_list__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.ledger_review__raw(p jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$select app_private.ledger_review(p)$function$;
revoke all on function app_private.ledger_review__raw(p jsonb) from public, anon; grant execute on function app_private.ledger_review__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.ledger_review(p jsonb) RETURNS jsonb LANGUAGE sql stable SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.ledger_review__raw(p)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.milk_check__raw(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'public'
AS $function$ select app_private.milk_check_fn(p) $function$;
revoke all on function app_private.milk_check__raw(p jsonb) from public, anon; grant execute on function app_private.milk_check__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.milk_check(p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.milk_check__raw(p)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.milk_doc__raw(p jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$select app_private.milk_doc_fn(p)$function$;
revoke all on function app_private.milk_doc__raw(p jsonb) from public, anon; grant execute on function app_private.milk_doc__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.milk_doc(p jsonb) RETURNS jsonb LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.milk_doc__raw(p)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.milk_register__raw(p jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$select app_private.milk_register(p)$function$;
revoke all on function app_private.milk_register__raw(p jsonb) from public, anon; grant execute on function app_private.milk_register__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.milk_register(p jsonb) RETURNS jsonb LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.milk_register__raw(p)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.milk_report__raw(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$select app_private.milk_report_fn(p)$function$;
revoke all on function app_private.milk_report__raw(p jsonb) from public, anon; grant execute on function app_private.milk_report__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.milk_report(p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb LANGUAGE sql stable SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.milk_report__raw(p)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.payroll_acts__raw(p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m0 date := date_trunc('month', p_month)::date; s public.payroll_settings; c public.bank_companies; rows jsonb; calc text;
begin
  if not app_private.acc_view('salary.sheet') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into s from public.payroll_settings where id = 1;
  if s.customer_id is not null then select * into c from public.bank_companies where id = s.customer_id; end if;
  calc := app_private.payroll_calc_of(m0);
  rows := case when calc = 'law' then app_private.payroll_rows(m0) else '[]'::jsonb end;
  return jsonb_build_object(
    'month', m0, 'calc', calc, 'act_date', (m0 + interval '1 month - 1 day')::date,
    'service', s.service, 'customer_id', s.customer_id,
    'customer', case when c.id is null then null else jsonb_build_object('id', c.id, 'name', c.name, 'tax_id', c.tax_id, 'tax_group', c.tax_group,
       'iban', (select b.account from public.bank_connections b where b.company_id = c.id and b.account ~ '^UA' order by b.created_at limit 1)) end,
    'companies', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) order by x.name) from public.bank_companies x where x.active), '[]'::jsonb),
    'night_k', (app_private.payroll_rules_of(m0)->>'night_k')::numeric,
    'acts', coalesce((select jsonb_agg(jsonb_build_object(
        'e', e.id, 'full_name', e.full_name, 'position', e.position,
        'tax_id', coalesce(e.tax_id, cp.code), 'iban', coalesce(e.iban, ca.iban),
        'contract_no', e.contract_no, 'contract_on', e.contract_on, 'split', coalesce((r->>'split')::boolean, false),
        'hours', r->'hours', 'night', r->'night', 'rate', r->'rate',
        'base', r->'base', 'night_pay', r->'night_pay', 'bonus', r->'bonus', 'vacation', r->'vacation', 'sum', r->'fop_sum')
      order by e.full_name)
      from jsonb_array_elements(rows) r
      join public.employees e on e.id = (r->>'e')::bigint and app_private.emp_ok(e.id)
      left join lateral (select x.id, x.code from public.counterparties x
          where x.id = e.counterparty_id
             or (e.counterparty_id is null and upper(x.name) like upper('%' || split_part(e.full_name, ' ', 1) || ' ' || split_part(e.full_name, ' ', 2) || '%')
                 and x.code ~ '^\d{10}$')
          order by (x.id = e.counterparty_id) desc limit 1) cp on true
      left join lateral (select a.iban from public.counterparty_accounts a where a.counterparty_id = cp.id and a.iban ~ '^UA'
          order by a.main_manual desc nulls last, a.ops desc nulls last limit 1) ca on true
      where coalesce((r->>'fop_sum')::numeric, 0) > 0), '[]'::jsonb));
end $function$;
revoke all on function app_private.payroll_acts__raw(p_month date) from public, anon; grant execute on function app_private.payroll_acts__raw(p_month date) to authenticated;
CREATE OR REPLACE FUNCTION public.payroll_acts(p_month date) RETURNS jsonb LANGUAGE sql stable SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.payroll_acts__raw(p_month)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.payroll_bank__raw(p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m0 date := date_trunc('month', p_month)::date;
begin
  if not app_private.acc_view('salary.bank') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return jsonb_build_object('month', m0,
    'packets', coalesce((select jsonb_agg(jsonb_build_object(
        'ref', k.reference, 'at', k.created_at, 'done', k.finished_at, 'status', k.status, 'substatus', k.substatus,
        'name', k.name, 'count', k.record_count, 'sum', k.record_amount,
        'company_id', k.company_id, 'company', c.name,
        'rows', coalesce((select jsonb_agg(jsonb_build_object(
            'fio', r.fio, 'inn', r.inn, 'card', r.card_mask, 'comment', r.comment, 'amount', r.amount,
            'status', r.status, 'error', r.error_code, 'employee_id', r.employee_id,
            'name', coalesce(e.full_name, p.full_name)) order by r.fio)
          from public.bank_payroll_records r
          left join public.employees e on e.id = r.employee_id
          left join public.persons p on p.id = r.person_id
          where r.reference = k.reference), '[]'::jsonb))
      order by k.created_at desc)
      from public.bank_payroll_packets k
      left join public.bank_companies c on c.id = k.company_id
      where app_private.co_ok(k.company_id) and (k.created_at at time zone 'Europe/Kiev')::date >= m0
        and (k.created_at at time zone 'Europe/Kiev')::date < (m0 + interval '1 month')::date), '[]'::jsonb));
end $function$;
revoke all on function app_private.payroll_bank__raw(p_month date) from public, anon; grant execute on function app_private.payroll_bank__raw(p_month date) to authenticated;
CREATE OR REPLACE FUNCTION public.payroll_bank(p_month date) RETURNS jsonb LANGUAGE sql stable SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.payroll_bank__raw(p_month)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.payroll_get__raw(p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m0 date := date_trunc('month', p_month)::date; s public.payroll_sheets; r jsonb;
begin
  if not app_private.acc_view('salary.sheet') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into s from public.payroll_sheets where month = m0;
  r := (select coalesce(jsonb_agg(l), '[]'::jsonb) from jsonb_array_elements(app_private.payroll_rows(m0)) l where app_private.emp_ok((l->>'e')::bigint));
  return jsonb_build_object('month', m0, 'is_owner', app_private.is_owner(),
    'calc', app_private.payroll_calc_of(m0), 'rules', app_private.payroll_rules_of(m0),
    'sheet', case when s.id is null then jsonb_build_object('status', 'draft') else jsonb_build_object('id', s.id, 'number', 'ЗП' || lpad(s.id::text, 7, '0'), 'status', s.status,
      'sent_at', s.sent_at, 'sent_by', (select u.full_name from public.app_users u where u.user_id = s.sent_by),
      'approved_at', s.approved_at, 'approved_by', (select u.full_name from public.app_users u where u.user_id = s.approved_by)) end,
    'lines', r,
    'totals', (select jsonb_object_agg(k, v) from (select k, sum(coalesce((l->>k)::numeric, 0)) v from jsonb_array_elements(r) l,
       unnest(array['hours','night','base','night_pay','topup','bonus','tax','accrued','vacation','card','adv','pdfo','vs','esv','fine','withheld','paid_req','rest','cost']) k group by k) q));
end $function$;
revoke all on function app_private.payroll_get__raw(p_month date) from public, anon; grant execute on function app_private.payroll_get__raw(p_month date) to authenticated;
CREATE OR REPLACE FUNCTION public.payroll_get(p_month date) RETURNS jsonb LANGUAGE sql stable SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.payroll_get__raw(p_month)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.person_card__raw(p_cp bigint DEFAULT NULL::bigint, p_id bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_tax text; v_name text; v_pid bigint; v_link bigint;
begin
  if not ((select app_private.acc_view('ref.persons')) or (select app_private.acc_view('ref.persons')) or (select app_private.acc_view('ref.staff'))) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if p_cp is not null then
    select c.code, c.name, c.person_id into v_tax, v_name, v_link from public.counterparties c where c.id = p_cp;
    v_pid := v_link;
    if v_pid is null then
      if v_tax is null or v_tax !~ '^\d{10}$' then return null; end if;
      select id into v_pid from public.persons where tax_id = v_tax;
    end if;
  else v_pid := p_id; end if;
  if v_pid is null then
    return jsonb_build_object('person', null, 'tax_id', v_tax, 'suggest_name', v_name, 'can_edit', app_private.person_can_edit());
  end if;
  return (select jsonb_build_object(
    'person', to_jsonb(p) - 'created_at' - 'updated_at',
    'can_edit', app_private.person_can_edit(),
    'contacts', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'value', x.value, 'source', x.source, 'at', x.created_at) order by x.kind, x.created_at)
       from public.person_contacts x where x.person_id = p.id), '[]'),
    'users', coalesce((select jsonb_agg(jsonb_build_object('name', u.full_name, 'email', u.email, 'phone', u.phone, 'status', u.status))
       from public.app_users u where u.person_id = p.id), '[]'),
    'staff', l->'staff', 'cps', l->'cps', 'fops', l->'fops', 'onec', l->'onec')
    from public.persons p, lateral (select app_private.person_links(p.id) l) x where p.id = v_pid);
end $function$;
revoke all on function app_private.person_card__raw(p_cp bigint, p_id bigint) from public, anon; grant execute on function app_private.person_card__raw(p_cp bigint, p_id bigint) to authenticated;
CREATE OR REPLACE FUNCTION public.person_card(p_cp bigint DEFAULT NULL::bigint, p_id bigint DEFAULT NULL::bigint) RETURNS jsonb LANGUAGE sql stable SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.person_card__raw(p_cp, p_id)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.person_find__raw(p_q text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare q text := btrim(coalesce(p_q, '')); d text := regexp_replace(coalesce(p_q, ''), '\D', '', 'g');
begin
  if not app_private.acc_view('ref.persons') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if length(q) < 2 then return '[]'; end if;
  return coalesce((select jsonb_agg(r) from (
    select distinct on (coalesce(x.tax_id, 'p' || x.person_id::text)) x.* from (
      select p.id person_id, p.full_name name, p.tax_id, 1 ord from public.persons p
        where p.full_name ilike '%' || q || '%' or (length(d) >= 3 and p.tax_id like d || '%')
      union all
      select p.id, p.full_name, p.tax_id, 1 from public.onec_persons o join public.persons p on p.id = o.person_id
        where length(d) >= 3 and o.code like '%' || d
      union all
      select (select id from public.persons where tax_id = b.tax_id), regexp_replace(b.name, '^\s*ФОП\s+', '', 'i'), b.tax_id, 2 from public.bank_companies b
        where b.tax_id ~ '^\d{10}$' and (b.name ilike '%' || q || '%' or (length(d) >= 3 and b.tax_id like d || '%'))
      union all
      select coalesce(c.person_id, (select id from public.persons where tax_id = c.code)), regexp_replace(c.name, '^\s*ФОП\s+', '', 'i'), case when c.code ~ '^\d{10}$' then c.code end, 3
        from public.counterparties c
        where (c.code ~ '^\d{10}$' or c.person_id is not null)
          and (c.name ilike '%' || q || '%' or (length(d) >= 3 and (c.code like d || '%' or c.no_1c like '%' || d)))
    ) x where x.tax_id is not null or x.person_id is not null
    order by coalesce(x.tax_id, 'p' || x.person_id::text), x.ord limit 20) r), '[]');
end $function$;
revoke all on function app_private.person_find__raw(p_q text) from public, anon; grant execute on function app_private.person_find__raw(p_q text) to authenticated;
CREATE OR REPLACE FUNCTION public.person_find(p_q text) RETURNS jsonb LANGUAGE sql stable SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.person_find__raw(p_q)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.person_suggest_cp__raw(p_cp bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_pid bigint; v_code text; v_name text;
begin
  if not app_private.acc_view('ref.persons') then return null; end if;
  select person_id, code, name into v_pid, v_code, v_name from public.counterparties where id = p_cp;
  if v_pid is null and v_code ~ '^\d{10}$' then select id into v_pid from public.persons where tax_id = v_code; end if;
  if v_pid is not null then return jsonb_build_object('person_id', v_pid, 'similar', app_private.person_similar(v_pid)); end if;
  if v_code ~ '^\d{10}$' then return jsonb_build_object('person_id', null, 'people', '[]'::jsonb); end if;
  return jsonb_build_object('person_id', null, 'people', app_private.persons_like(v_name, 'cp:' || p_cp));
end $function$;
revoke all on function app_private.person_suggest_cp__raw(p_cp bigint) from public, anon; grant execute on function app_private.person_suggest_cp__raw(p_cp bigint) to authenticated;
CREATE OR REPLACE FUNCTION public.person_suggest_cp(p_cp bigint) RETURNS jsonb LANGUAGE sql stable SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.person_suggest_cp__raw(p_cp)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.person_suggest_users__raw()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when not app_private.acc_view('sys.users') then '{}'::jsonb else coalesce((select jsonb_object_agg(u.user_id::text, s) from (
    select u.user_id, case when u.person_id is not null then app_private.person_similar(u.person_id)
      else app_private.persons_like(u.full_name, 'u:' || u.user_id) end s
    from public.app_users u where u.status in ('active', 'pending')) u where jsonb_array_length(u.s) > 0), '{}'::jsonb) end $function$;
revoke all on function app_private.person_suggest_users__raw() from public, anon; grant execute on function app_private.person_suggest_users__raw() to authenticated;
CREATE OR REPLACE FUNCTION public.person_suggest_users() RETURNS jsonb LANGUAGE sql stable SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.person_suggest_users__raw()::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.person_users__raw()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when not app_private.acc_view('sys.users') then '{}'::jsonb else coalesce(
    (select jsonb_object_agg(u.user_id::text, app_private.person_links(u.person_id)) from public.app_users u where u.person_id is not null), '{}'::jsonb) end $function$;
revoke all on function app_private.person_users__raw() from public, anon; grant execute on function app_private.person_users__raw() to authenticated;
CREATE OR REPLACE FUNCTION public.person_users() RETURNS jsonb LANGUAGE sql stable SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.person_users__raw()::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.pos_terminals_list__raw()
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.pos_terminals_list() $function$;
revoke all on function app_private.pos_terminals_list__raw() from public, anon; grant execute on function app_private.pos_terminals_list__raw() to authenticated;
CREATE OR REPLACE FUNCTION public.pos_terminals_list() RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.pos_terminals_list__raw()::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.receipt_filters__raw(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m text := app_private.receipt_meta(p->>'kind');
begin
  if not app_private.acc_view(coalesce(app_private.onec_doc_area(m), '-')) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return jsonb_build_object(
    'ops', case when m = 'Документ.ПоступлениеТоваровУслуг' then
       '[{"id":"ПокупкаКомиссия","name":"Покупка, комиссия"},{"id":"ВПереработку","name":"В переработку"},{"id":"Оборудование","name":"Оборудование"},{"id":"ОбъектыСтроительства","name":"Объекты строительства"},{"id":"БланкиСтрогогоУчета","name":"Бланки строгого учета"}]'::jsonb
      when m = 'Документ.ПоступлениеТоваровУслугВНТТ' then '[{"id":"ОтПоставщика","name":"От поставщика"}]'::jsonb else '[]'::jsonb end,
    'orgs', (select coalesce(jsonb_agg(jsonb_build_object('id', o.code_1c, 'name', coalesce(nullif(o.our_name, ''), o.name)) order by coalesce(nullif(o.our_name, ''), o.name)), '[]')
             from public.onec_orgs o where not o.deleted and app_private.co_ok(o.company_id)));
end $function$;
revoke all on function app_private.receipt_filters__raw(p jsonb) from public, anon; grant execute on function app_private.receipt_filters__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.receipt_filters(p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb LANGUAGE sql stable SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.receipt_filters__raw(p)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.receipt_journal__raw(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m text := app_private.receipt_meta(p->>'kind'); a timestamptz; b timestamptz; q text := nullif(btrim(p->>'q'), '');
  cps text[]; cpq text[]; lim int := least(coalesce((p->>'lim')::int, 200), 1000); off int := coalesce((p->>'off')::int, 0); res jsonb; tot jsonb;
  cp_id bigint := nullif(p->>'cp', '')::bigint; op text := nullif(p->>'op', ''); org text := nullif(p->>'org', ''); unpaid boolean := coalesce((p->>'unpaid')::boolean, false);
begin
  if not app_private.acc_view(coalesce(app_private.onec_doc_area(m), '-')) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  a := coalesce(nullif(p->>'from', '')::date, '2000-01-01')::timestamp at time zone 'Europe/Kyiv';
  b := (coalesce(nullif(p->>'to', '')::date, '2100-01-01') + 1)::timestamp at time zone 'Europe/Kyiv';
  if cp_id is not null then select coalesce(array_agg(code_1c), '{-}') into cps from public.onec_partners where counterparty_id = cp_id; end if;
  if q is not null then
    select coalesce(array_agg(code_1c), '{}') into cpq from (select code_1c from public.onec_partners
      where name ilike '%' || q || '%' or code = q or edrpou = q or inn = q limit 500) x;
  end if;
  create temp table if not exists _rj (id text, doc_at timestamptz, data jsonb, samt numeric, sopen numeric) on commit drop;
  truncate _rj;
  insert into _rj
  select r.id, r.doc_at, r.data,
         (select sum(sd.amt) from app_private.settle_doc sd where sd.doc = m || ':' || r.id),
         (select sum(sd.open) from app_private.settle_doc sd where sd.doc = m || ':' || r.id)
    from public.onec_raw r
   where r.meta = m and r.kind = 'doc' and not r.removed and r.doc_at >= a and r.doc_at < b
     and (cps is null or split_part(r.data->>'Контрагент', ':', 2) = any(cps))
     and (op is null or split_part(r.data->>'ВидОперации', ':', 2) = op)
     and (org is null or split_part(r.data->>'Организация', ':', 2) = org)
     and split_part(r.data->>'Организация', ':', 2) = any (app_private.my_orgs_1c())
     and app_private.onec_wh_all_ok(r.data)
     and (q is null or r.data->>'Номер' ilike '%' || q || '%' or r.data->>'Комментарий' ilike '%' || q || '%'
          or r.data->>'НомерВходящегоДокумента' ilike '%' || q || '%' or split_part(r.data->>'Контрагент', ':', 2) = any(cpq));
  if unpaid then delete from _rj where coalesce(sopen, 0) = 0; end if;
  select jsonb_build_object('n', count(*), 'sum', coalesce(sum((data->>'СуммаДокумента')::numeric), 0), 'open', coalesce(sum(sopen), 0)) into tot from _rj;
  select coalesce(jsonb_agg(x order by ord), '[]') into res from (
    select row_number() over (order by f.doc_at desc, f.data->>'Номер' desc) ord, jsonb_build_object(
      'id', f.id, 'no', f.data->>'Номер', 'at', f.doc_at, 'u', coalesce((f.data->>'ОтражатьВУправленческомУчете')::boolean, false),
      'b', coalesce((f.data->>'ОтражатьВБухгалтерскомУчете')::boolean, false),
      'op', app_private.onec_enum_ru(f.data->>'ВидОперации'), 'vp', app_private.onec_enum_ru(f.data->>'ВидПоступления'),
      'sum', (f.data->>'СуммаДокумента')::numeric, 'cur', coalesce(app_private.onec_ref_name(f.data->>'ВалютаДокумента'), 'грн'),
      'cp', app_private.onec_cp_name(f.data->>'Контрагент'), 'cp_del', app_private.onec_cp_del(f.data->>'Контрагент'), 'cp_code', (select op2.code from public.onec_partners op2 where op2.code_1c = split_part(f.data->>'Контрагент', ':', 2)),
      'cp_id', (select op2.counterparty_id from public.onec_partners op2 where op2.code_1c = split_part(f.data->>'Контрагент', ':', 2)),
      'contract', app_private.onec_ref_name(f.data->>'ДоговорКонтрагента'),
      'wh', app_private.onec_ref_name(coalesce(f.data->>'Склад', f.data->'ТЧ.Товары'->0->>'Склад')),
      'in_no', nullif(f.data->>'НомерВходящегоДокумента', ''), 'in_at', f.data->>'ДатаВходящегоДокумента',
      'org', app_private.onec_ref_name(f.data->>'Организация'), 'dept', app_private.onec_ref_name(f.data->>'Подразделение'),
      'resp', app_private.onec_ref_name(f.data->>'Ответственный'), 'comment', nullif(f.data->>'Комментарий', ''),
      'items', (select string_agg(distinct app_private.onec_ref_name(e->>'СтатьяЗатрат'), ', ') from jsonb_array_elements(coalesce(f.data->'ТЧ.Услуги', '[]')) e),
      'settle', f.samt is not null, 'open', coalesce(f.sopen, 0)) x
    from (select * from _rj order by doc_at desc, data->>'Номер' desc offset off limit lim) f) y;
  return jsonb_build_object('total', tot, 'rows', res, 'kind', coalesce(p->>'kind', 'main'), 'has_more', (tot->>'n')::int > off + lim);
end $function$;
revoke all on function app_private.receipt_journal__raw(p jsonb) from public, anon; grant execute on function app_private.receipt_journal__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.receipt_journal(p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb LANGUAGE sql volatile SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.receipt_journal__raw(p)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.report_accountable__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select app_private.report_accountable(p) $function$;
revoke all on function app_private.report_accountable__raw(p jsonb) from public, anon; grant execute on function app_private.report_accountable__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.report_accountable(p jsonb) RETURNS json LANGUAGE sql stable SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.report_accountable__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.report_costs__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.report_costs(p) $function$;
revoke all on function app_private.report_costs__raw(p jsonb) from public, anon; grant execute on function app_private.report_costs__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.report_costs(p jsonb) RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.report_costs__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.report_gl__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.report_gl(p) $function$;
revoke all on function app_private.report_gl__raw(p jsonb) from public, anon; grant execute on function app_private.report_gl__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.report_gl(p jsonb) RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.report_gl__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.report_gl_docs__raw(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.report_gl_docs(p) $function$;
revoke all on function app_private.report_gl_docs__raw(p jsonb) from public, anon; grant execute on function app_private.report_gl_docs__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.report_gl_docs(p jsonb) RETURNS json LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.report_gl_docs__raw(p)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.sales_catalog__raw(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with t as (select app_private.client_price_type(nullif(p->>'client','')::bigint) pt)
  select case when not app_private.acc_view('sales.orders') then null else coalesce((select jsonb_agg(jsonb_build_object(
    'id', g.id, 'no', g.no_1c, 'name', g.name, 'article', g.article, 'unit', g.unit,
    'price', coalesce((select gp.price from public.goods_prices gp, t where gp.goods_id = g.id and gp.price_type_id = t.pt), g.price),
    'group', gg.name, 'gno', gg.no_1c, 'gid', gg.id, 'active', g.active, 'stock_1c', g.stock_1c)
    order by gg.sort, gg.name nulls last, g.sort, g.name)
  from public.goods g left join public.goods_groups gg on gg.id = g.group_id
  where g.active or coalesce((p->>'all')::boolean, false)), '[]') end $function$;
revoke all on function app_private.sales_catalog__raw(p jsonb) from public, anon; grant execute on function app_private.sales_catalog__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.sales_catalog(p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb LANGUAGE sql stable SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.sales_catalog__raw(p)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.sales_clients__raw(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_ag bigint := app_private.my_agent(); v_q text := lower(btrim(coalesce(p->>'q','')));
begin
  if not app_private.acc_view('sales.orders') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return coalesce((select jsonb_agg(x order by x->>'route' nulls last, (x->>'sort')::int, x->>'name') from (
    select jsonb_build_object('id', c.id, 'name', c.name, 'code', c.code, 'kind', c.kind,
      'route_id', rc.route_id, 'route', r.name, 'sort', coalesce(rc.sort, 0)) x
    from public.counterparties c
    left join lateral (select rc.route_id, rc.sort from public.route_clients rc join public.sales_routes r2 on r2.id = rc.route_id
      where rc.counterparty_id = c.id and (v_ag is null or r2.agent_id = v_ag) order by rc.sort limit 1) rc on true
    left join public.sales_routes r on r.id = rc.route_id
    where (rc.route_id is not null or (v_ag is null and c.kind in ('buyer','external','shop')))
      and (v_q = '' or lower(c.name) like '%' || v_q || '%' or c.code like v_q || '%')
    limit 2000) s), '[]');
end $function$;
revoke all on function app_private.sales_clients__raw(p jsonb) from public, anon; grant execute on function app_private.sales_clients__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.sales_clients(p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb LANGUAGE sql stable SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.sales_clients__raw(p)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.sales_order_get__raw(p_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_ag bigint := app_private.my_agent(); r jsonb;
begin
  if not app_private.acc_view('sales.orders') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select jsonb_build_object('id', o.id, 'no', o.no, 'date', o.order_date, 'ship', o.ship_date, 'status', o.status, 'total', o.total,
    'cp_id', o.counterparty_id, 'cp', c.name, 'agent_id', o.agent_id, 'agent', a.name, 'route_id', o.route_id, 'route', r.name,
    'comment', o.comment, 'created_at', o.created_at,
    'can_edit', (o.status = 'new' and (v_ag is null or o.agent_id = v_ag) and not coalesce(app_private.is_director(), false))
      or (o.status = 'accepted' and app_private.sales_manage()),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('goods_id', l.goods_id, 'name', g.name, 'unit', g.unit,
       'qty', l.qty, 'price', l.price, 'sum', l.sum) order by l.sort, l.id)
       from public.sales_order_lines l join public.goods g on g.id = l.goods_id where l.order_id = o.id), '[]')) into r
  from public.sales_orders o join public.counterparties c on c.id = o.counterparty_id
  left join public.sales_agents a on a.id = o.agent_id left join public.sales_routes r on r.id = o.route_id
  where o.id = p_id and (v_ag is null or o.agent_id = v_ag);
  return r;
end $function$;
revoke all on function app_private.sales_order_get__raw(p_id bigint) from public, anon; grant execute on function app_private.sales_order_get__raw(p_id bigint) to authenticated;
CREATE OR REPLACE FUNCTION public.sales_order_get(p_id bigint) RETURNS jsonb LANGUAGE sql stable SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.sales_order_get__raw(p_id)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.sales_order_save__raw(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_ag bigint := app_private.my_agent(); v_mgr boolean := app_private.sales_manage();
  v_id bigint := nullif(p->>'id','')::bigint; v_cp bigint := nullif(p->>'counterparty_id','')::bigint;
  v_route bigint; v_agent bigint; o record; l jsonb; v_g record; n int := 0; v_qty numeric; v_pt bigint; v_price numeric;
begin
  if not app_private.acc_edit('sales.orders') or coalesce(app_private.is_director(), false) then
    raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_cp is null then raise exception using errcode = '22023', message = 'no_client'; end if;
  if jsonb_typeof(p->'lines') <> 'array' or jsonb_array_length(p->'lines') = 0 then
    raise exception using errcode = '22023', message = 'no_lines'; end if;
  if v_ag is not null then
    select rc.route_id into v_route from public.route_clients rc join public.sales_routes r on r.id = rc.route_id
      where rc.counterparty_id = v_cp and r.agent_id = v_ag and (nullif(p->>'route_id','') is null or rc.route_id = (p->>'route_id')::bigint)
      order by rc.sort limit 1;
    if v_route is null then raise exception using errcode = '42501', message = 'not_your_client'; end if;
    v_agent := v_ag;
  else
    v_route := nullif(p->>'route_id','')::bigint;
    v_agent := coalesce(nullif(p->>'agent_id','')::bigint, (select r.agent_id from public.sales_routes r where r.id = v_route));
  end if;
  if v_id is null then
    insert into public.sales_orders (counterparty_id, route_id, agent_id, ship_date, comment)
    values (v_cp, v_route, v_agent, nullif(p->>'ship','')::date, nullif(btrim(coalesce(p->>'comment','')), ''))
    returning id into v_id;
  else
    select * into o from public.sales_orders where id = v_id for update;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
    if not ((o.status = 'new' and (v_ag is null or o.agent_id = v_ag)) or (o.status = 'accepted' and v_mgr)) then
      raise exception using errcode = '42501', message = 'locked'; end if;
    update public.sales_orders set counterparty_id = v_cp, route_id = v_route, agent_id = v_agent,
      ship_date = nullif(p->>'ship','')::date, comment = nullif(btrim(coalesce(p->>'comment','')), ''), updated_at = now()
    where id = v_id;
    delete from public.sales_order_lines where order_id = v_id;
  end if;
  v_pt := app_private.client_price_type(v_cp);
  for l in select * from jsonb_array_elements(p->'lines') loop
    v_qty := nullif(l->>'qty','')::numeric;
    if v_qty is null or v_qty <= 0 then continue; end if;
    select id, price, active into v_g from public.goods where id = (l->>'goods_id')::bigint;
    if not found or not v_g.active then raise exception using errcode = '22023', message = 'bad_goods'; end if;
    v_price := coalesce((select gp.price from public.goods_prices gp where gp.goods_id = v_g.id and gp.price_type_id = v_pt), v_g.price);
    n := n + 1;
    insert into public.sales_order_lines (order_id, goods_id, qty, price, sort) values (v_id, v_g.id, v_qty, v_price, n);
  end loop;
  if n = 0 then raise exception using errcode = '22023', message = 'no_lines'; end if;
  update public.sales_orders set total = (select coalesce(sum(sum), 0) from public.sales_order_lines where order_id = v_id) where id = v_id;
  return public.sales_order_get(v_id);
end $function$;
revoke all on function app_private.sales_order_save__raw(p jsonb) from public, anon; grant execute on function app_private.sales_order_save__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.sales_order_save(p jsonb) RETURNS jsonb LANGUAGE sql volatile SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.sales_order_save__raw(p)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.sales_order_status__raw(p_id bigint, p_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_ag bigint := app_private.my_agent(); o record;
begin
  if not app_private.acc_edit('sales.orders') or coalesce(app_private.is_director(), false) then
    raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into o from public.sales_orders where id = p_id for update;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  if p_status not in ('new','accepted','shipped','cancelled') then raise exception using errcode = '22023', message = 'bad_status'; end if;
  if v_ag is not null then
    if not (o.agent_id = v_ag and o.status = 'new' and p_status = 'cancelled') then
      raise exception using errcode = '42501', message = 'not_allowed'; end if;
  elsif not app_private.sales_manage() then raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  update public.sales_orders set status = p_status, updated_at = now() where id = p_id;
  return public.sales_order_get(p_id);
end $function$;
revoke all on function app_private.sales_order_status__raw(p_id bigint, p_status text) from public, anon; grant execute on function app_private.sales_order_status__raw(p_id bigint, p_status text) to authenticated;
CREATE OR REPLACE FUNCTION public.sales_order_status(p_id bigint, p_status text) RETURNS jsonb LANGUAGE sql volatile SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.sales_order_status__raw(p_id, p_status)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.sales_orders_list__raw(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_ag bigint := app_private.my_agent();
  v_from date := coalesce(nullif(p->>'from','')::date, (now() at time zone 'Europe/Kyiv')::date);
  v_to date := coalesce(nullif(p->>'to','')::date, v_from);
  v_q text := lower(btrim(coalesce(p->>'q',''))); v_st text := nullif(p->>'status','');
  v_agent bigint := nullif(p->>'agent','')::bigint;
begin
  if not app_private.acc_view('sales.orders') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return jsonb_build_object('me_agent', v_ag, 'manage', app_private.sales_manage(), 'rows', coalesce((select jsonb_agg(jsonb_build_object(
    'id', o.id, 'no', o.no, 'date', o.order_date, 'ship', o.ship_date, 'status', o.status, 'total', o.total,
    'cp_id', o.counterparty_id, 'cp', c.name, 'agent', a.name, 'route', r.name, 'comment', o.comment,
    'lines', (select count(*) from public.sales_order_lines l where l.order_id = o.id)) order by o.order_date desc, o.id desc)
    from public.sales_orders o join public.counterparties c on c.id = o.counterparty_id
    left join public.sales_agents a on a.id = o.agent_id left join public.sales_routes r on r.id = o.route_id
    where o.order_date between v_from and v_to
      and (v_ag is null or o.agent_id = v_ag)
      and (v_agent is null or o.agent_id = v_agent)
      and (v_st is null or o.status = v_st)
      and (v_q = '' or lower(c.name) like '%' || v_q || '%' or lower(o.no) like '%' || v_q || '%')), '[]'));
end $function$;
revoke all on function app_private.sales_orders_list__raw(p jsonb) from public, anon; grant execute on function app_private.sales_orders_list__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.sales_orders_list(p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb LANGUAGE sql stable SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.sales_orders_list__raw(p)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.sales_setup__raw(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_a text := coalesce(p->>'action','list'); v_id bigint;
begin
  if v_a = 'list' then
    if not app_private.sales_all() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    return jsonb_build_object('manage', app_private.sales_manage(),
      'agents', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'phone', a.phone, 'active', a.active,
         'user_id', a.user_id, 'user', u.full_name, 'code_1c', a.code_1c,
         'routes', (select count(*) from public.sales_routes r where r.agent_id = a.id)) order by a.active desc, a.name)
         from public.sales_agents a left join public.app_users u on u.user_id = a.user_id), '[]'),
      'routes', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'agent_id', r.agent_id, 'active', r.active,
         'clients', (select count(*) from public.route_clients rc where rc.route_id = r.id)) order by r.sort, r.name)
         from public.sales_routes r), '[]'),
      'users', coalesce((select jsonb_agg(jsonb_build_object('id', u.user_id, 'name', coalesce(u.full_name, u.email)) order by u.full_name)
         from public.app_users u where u.status = 'active' and u.role <> 'owner' and not u.is_admin and not u.is_director
           and app_private.sales_manage()), '[]'));
  end if;
  if not app_private.sales_manage() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_a = 'agent' then
    v_id := nullif(p->>'id','')::bigint;
    if length(btrim(coalesce(p->>'name',''))) < 2 then raise exception using errcode = '22023', message = 'bad_name'; end if;
    if v_id is null then
      insert into public.sales_agents (name, phone, user_id, active) values (btrim(p->>'name'), nullif(btrim(coalesce(p->>'phone','')),''),
        nullif(p->>'user_id','')::uuid, coalesce((p->>'active')::boolean, true)) returning id into v_id;
    else
      update public.sales_agents set name = btrim(p->>'name'), phone = nullif(btrim(coalesce(p->>'phone','')),''),
        user_id = nullif(p->>'user_id','')::uuid, active = coalesce((p->>'active')::boolean, true), updated_at = now() where id = v_id;
    end if;
    update public.app_users set sections = array_append(coalesce(sections, '{}'), 'sales')
      where user_id = nullif(p->>'user_id','')::uuid and not ('sales' = any(coalesce(sections, '{}')));
    return jsonb_build_object('id', v_id);
  elsif v_a = 'route' then
    v_id := nullif(p->>'id','')::bigint;
    if length(btrim(coalesce(p->>'name',''))) < 2 then raise exception using errcode = '22023', message = 'bad_name'; end if;
    if v_id is null then
      insert into public.sales_routes (name, agent_id, active) values (btrim(p->>'name'), nullif(p->>'agent_id','')::bigint,
        coalesce((p->>'active')::boolean, true)) returning id into v_id;
    else
      update public.sales_routes set name = btrim(p->>'name'), agent_id = nullif(p->>'agent_id','')::bigint,
        active = coalesce((p->>'active')::boolean, true), updated_at = now() where id = v_id;
    end if;
    return jsonb_build_object('id', v_id);
  elsif v_a = 'route_clients' then
    v_id := (p->>'id')::bigint;
    delete from public.route_clients where route_id = v_id;
    insert into public.route_clients (route_id, counterparty_id, sort)
      select v_id, (x.v)::bigint, x.n from jsonb_array_elements_text(coalesce(p->'clients','[]')) with ordinality x(v, n)
      on conflict do nothing;
    return jsonb_build_object('id', v_id);
  elsif v_a = 'route_get' then
    return (select jsonb_build_object('id', r.id, 'name', r.name, 'agent_id', r.agent_id, 'active', r.active,
      'clients', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'code', c.code) order by rc.sort)
        from public.route_clients rc join public.counterparties c on c.id = rc.counterparty_id where rc.route_id = r.id), '[]'))
      from public.sales_routes r where r.id = (p->>'id')::bigint);
  elsif v_a = 'goods' then
    v_id := nullif(p->>'id','')::bigint;
    if length(btrim(coalesce(p->>'name',''))) < 2 then raise exception using errcode = '22023', message = 'bad_name'; end if;
    -- Товар из один-эс меняется только в один-эс: обмен всё равно перепишет его.
    if v_id is not null and exists (select 1 from public.goods where id = v_id and code_1c is not null) then
      raise exception using errcode = '42501', message = 'from_1c'; end if;
    if v_id is null then
      insert into public.goods (name, unit, article, group_id, active) values (btrim(p->>'name'), coalesce(nullif(btrim(p->>'unit'),''),'шт'),
        nullif(btrim(coalesce(p->>'article','')),''), nullif(p->>'group_id','')::bigint, coalesce((p->>'active')::boolean, true)) returning id into v_id;
    else
      update public.goods set name = btrim(p->>'name'), unit = coalesce(nullif(btrim(p->>'unit'),''),'шт'),
        article = nullif(btrim(coalesce(p->>'article','')),''), group_id = nullif(p->>'group_id','')::bigint,
        active = coalesce((p->>'active')::boolean, true), updated_at = now() where id = v_id;
    end if;
    return jsonb_build_object('id', v_id);
  end if;
  raise exception using errcode = '22023', message = 'bad_action';
end $function$;
revoke all on function app_private.sales_setup__raw(p jsonb) from public, anon; grant execute on function app_private.sales_setup__raw(p jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.sales_setup(p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb LANGUAGE sql volatile SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.sales_setup__raw(p)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.site_operations_summary__raw(p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date, p_company text DEFAULT NULL::text, p_account text DEFAULT NULL::text, p_direction text DEFAULT NULL::text, p_q text DEFAULT NULL::text, p_acc text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select case when coalesce(p_q, '') = '' and p_acc is null then
    (select json_build_object('count', coalesce(sum(o.n), 0), 'income', coalesce(sum(o.income), 0), 'expense', coalesce(sum(o.expense), 0))
       from public.bank_daily o
      where (p_from is null or o.day >= p_from) and (p_to is null or o.day <= p_to)
        and (p_company is null or o.owner_tax_id = p_company) and (p_account is null or o.account = p_account)
        and (p_direction is null or o.direction = p_direction))
  else
    (select json_build_object('count', count(*), 'income', coalesce(sum(o.income), 0), 'expense', coalesce(sum(o.expense), 0))
       from public.site_operations o
      where (p_from is null or o.op_date >= p_from) and (p_to is null or o.op_date <= p_to)
        and (p_company is null or o.company_code = p_company) and (p_account is null or o.account = p_account)
        and (p_direction is null or o.direction = p_direction)
        and (p_acc is null or o.acc = p_acc)
        and (coalesce(p_q, '') = '' or o.counterparty ilike '%' || p_q || '%' or o.purpose ilike '%' || p_q || '%'
             or o.counterparty_code ilike '%' || p_q || '%' or o.doc_number ilike '%' || p_q || '%'
             or o.bank_ref ilike '%' || p_q || '%' or o.doc_no = app_private.doc_num(p_q)))
  end
$function$;
revoke all on function app_private.site_operations_summary__raw(p_from date, p_to date, p_company text, p_account text, p_direction text, p_q text, p_acc text) from public, anon; grant execute on function app_private.site_operations_summary__raw(p_from date, p_to date, p_company text, p_account text, p_direction text, p_q text, p_acc text) to authenticated;
CREATE OR REPLACE FUNCTION public.site_operations_summary(p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date, p_company text DEFAULT NULL::text, p_account text DEFAULT NULL::text, p_direction text DEFAULT NULL::text, p_q text DEFAULT NULL::text, p_acc text DEFAULT NULL::text) RETURNS json LANGUAGE sql stable SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.site_operations_summary__raw(p_from, p_to, p_company, p_account, p_direction, p_q, p_acc)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.spend_bank_status__raw(p_id bigint)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.spend_bank_status(p_id) $function$;
revoke all on function app_private.spend_bank_status__raw(p_id bigint) from public, anon; grant execute on function app_private.spend_bank_status__raw(p_id bigint) to authenticated;
CREATE OR REPLACE FUNCTION public.spend_bank_status(p_id bigint) RETURNS jsonb LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.spend_bank_status__raw(p_id)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.spend_overview__raw()
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select app_private.spend_overview() $function$;
revoke all on function app_private.spend_overview__raw() from public, anon; grant execute on function app_private.spend_overview__raw() to authenticated;
CREATE OR REPLACE FUNCTION public.spend_overview() RETURNS json LANGUAGE sql stable SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.spend_overview__raw()::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.spend_recipients__raw(q text)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select app_private.spend_recipients(q) $function$;
revoke all on function app_private.spend_recipients__raw(q text) from public, anon; grant execute on function app_private.spend_recipients__raw(q text) to authenticated;
CREATE OR REPLACE FUNCTION public.spend_recipients(q text) RETURNS json LANGUAGE sql stable SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.spend_recipients__raw(q)::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.spend_send_to_bank__raw(p_id bigint)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.spend_send_to_bank(p_id) $function$;
revoke all on function app_private.spend_send_to_bank__raw(p_id bigint) from public, anon; grant execute on function app_private.spend_send_to_bank__raw(p_id bigint) to authenticated;
CREATE OR REPLACE FUNCTION public.spend_send_to_bank(p_id bigint) RETURNS jsonb LANGUAGE sql volatile SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.spend_send_to_bank__raw(p_id)::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.spend_sources__raw()
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select app_private.spend_sources() $function$;
revoke all on function app_private.spend_sources__raw() from public, anon; grant execute on function app_private.spend_sources__raw() to authenticated;
CREATE OR REPLACE FUNCTION public.spend_sources() RETURNS json LANGUAGE sql stable SECURITY INVOKER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.spend_sources__raw()::jsonb)::json $function$;
CREATE OR REPLACE FUNCTION app_private.staff_list__raw()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not app_private.acc_view('ref.staff') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return jsonb_build_object(
    'staff', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'full_name', e.full_name, 'position', e.position, 'dept', e.dept, 'company_id', e.company_id,
        'counterparty_id', e.counterparty_id, 'hired_on', e.hired_on, 'fired_on', e.fired_on, 'note', e.note, 'esv_no_min', e.esv_no_min, 'is_fop', e.is_fop,
        'tax_id', e.tax_id, 'iban', e.iban, 'contract_no', e.contract_no, 'contract_on', e.contract_on, 'card_net', e.card_net,
        'onec', coalesce((select jsonb_agg(o.code order by o.code) from public.onec_persons o where e.person_id is not null and o.person_id = e.person_id and not o.is_group), '[]'::jsonb),
        'rate', app_private.emp_rate(e.id, current_date),
        'rates', coalesce((select jsonb_agg(jsonb_build_object('from', r.from_month, 'rate', r.rate) order by r.from_month desc)
                           from public.employee_rates r where r.employee_id = e.id), '[]'::jsonb))
      order by (e.fired_on is not null and e.fired_on < current_date), e.sort, e.full_name) from public.employees e where app_private.emp_ok(e.id)), '[]'::jsonb),
    'companies', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.name) from public.bank_companies c where c.active), '[]'::jsonb),
    'min_hour', (select r.mzp_hour from public.payroll_rules r where r.valid_from <= current_date order by r.valid_from desc limit 1));
end $function$;
revoke all on function app_private.staff_list__raw() from public, anon; grant execute on function app_private.staff_list__raw() to authenticated;
CREATE OR REPLACE FUNCTION public.staff_list() RETURNS jsonb LANGUAGE sql stable SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.staff_list__raw()::jsonb)::jsonb $function$;
CREATE OR REPLACE FUNCTION app_private.timesheet_month__raw(p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m0 date := date_trunc('month', p_month)::date; m1 date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
begin
  if not app_private.acc_view('salary.sheet') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return jsonb_build_object('month', m0, 'days', extract(day from m1)::int,
    'status', coalesce((select s.status from public.payroll_sheets s where s.month = m0), 'draft'),
    'staff', coalesce((select jsonb_agg(x order by x->>'sort_key') from (
      select jsonb_build_object('id', e.id, 'full_name', e.full_name, 'position', e.position, 'company_id', e.company_id,
        'sort_key', lpad(e.sort::text, 6, '0') || e.full_name,
        'rate', app_private.emp_rate(e.id, m0),
        'cells', coalesce((select jsonb_object_agg(extract(day from t.day)::int, jsonb_build_array(t.hours, t.night))
                  from public.timesheet t where t.employee_id = e.id and t.day between m0 and m1), '{}'::jsonb),
        'hours', coalesce((select sum(t.hours) from public.timesheet t where t.employee_id = e.id and t.day between m0 and m1), 0),
        'night', coalesce((select sum(t.night) from public.timesheet t where t.employee_id = e.id and t.day between m0 and m1), 0)) x
      from public.employees e
      where app_private.emp_ok(e.id) and (e.in_timesheet and (e.hired_on is null or e.hired_on <= m1) and (e.fired_on is null or e.fired_on >= m0)
         or exists (select 1 from public.timesheet t where t.employee_id = e.id and t.day between m0 and m1))) s), '[]'::jsonb));
end $function$;
revoke all on function app_private.timesheet_month__raw(p_month date) from public, anon; grant execute on function app_private.timesheet_month__raw(p_month date) to authenticated;
CREATE OR REPLACE FUNCTION public.timesheet_month(p_month date) RETURNS jsonb LANGUAGE sql stable SECURITY DEFINER SET search_path TO ''
AS $function$ select app_private.out_mask(app_private.timesheet_month__raw(p_month
)::jsonb)::jsonb $function$;
