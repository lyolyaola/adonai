-- Откат прав доступа к старой схеме (сгенерировано gen_rollback.py из рабочей структуры).
-- Порядок: 1) сузить старые галочки до того, что выдано сейчас; 2) вернуть функции, виды, политики, доступы; 3) убрать новые таблицы.
-- Отозванное не возвращается: старая галочка остаётся, только если сейчас есть право на этот раздел.
begin;
set local check_function_bodies = off;

-- 1) Сузить старые галочки до того, что выдано по новой карточке (кроме владельца).
-- Старый раздел даёт и смотреть, и менять, и по всем организациям, поэтому он остаётся,
-- только если сейчас по всем строкам раздела есть «смотрит», по изменяемым — «меняет», и организации — «все», а для «Склада» и склады — «все»
-- (старая схема не умеет ограничивать организацию и склад; аудит Дота 06efaf2, п. 6). Кассы старая схема ограничивает сама (cash_desks).
-- Иначе раздел снимается (человек теряет доступ, а не получает лишний).
set local app.access_rpc = 'on';
with x as (
  select u.user_id,
    coalesce(array(select s from unnest(u.sections) s
      where not exists (select 1 from public.access_areas ar where ar.section = s
                          and not exists (select 1 from public.user_access a where a.user_id = u.user_id and a.area = ar.code
                                            and a.can_view and (a.can_edit or not ar.editable)))
        and exists (select 1 from public.access_areas ar where ar.section = s)
        and exists (select 1 from public.user_scope sc where sc.user_id = u.user_id and sc.kind = 'company' and sc.ref = '*')
        and (s <> 'stock' or exists (select 1 from public.user_scope sc where sc.user_id = u.user_id and sc.kind = 'warehouse' and sc.ref = '*'))), '{}') sections,
    not exists (select 1 from public.access_areas ar where not exists (select 1 from public.user_access a where a.user_id = u.user_id and a.area = ar.code
                  and a.can_view and (a.can_edit or not ar.editable)))
      and exists (select 1 from public.user_scope sc where sc.user_id = u.user_id and sc.kind = 'company' and sc.ref = '*')
      and exists (select 1 from public.user_scope sc where sc.user_id = u.user_id and sc.kind = 'desk' and sc.ref = '*')
      and exists (select 1 from public.user_scope sc where sc.user_id = u.user_id and sc.kind = 'warehouse' and sc.ref = '*') all_edit,
    not exists (select 1 from public.access_areas ar where not exists (select 1 from public.user_access a where a.user_id = u.user_id and a.area = ar.code and a.can_view))
      and exists (select 1 from public.user_scope sc where sc.user_id = u.user_id and sc.kind = 'company' and sc.ref = '*')
      and exists (select 1 from public.user_scope sc where sc.user_id = u.user_id and sc.kind = 'desk' and sc.ref = '*')
      and exists (select 1 from public.user_scope sc where sc.user_id = u.user_id and sc.kind = 'warehouse' and sc.ref = '*') all_view,
    exists (select 1 from public.user_access a where a.user_id = u.user_id and a.area = 'sys.journal' and a.can_view) j,
    exists (select 1 from public.user_scope sc where sc.user_id = u.user_id and sc.kind = 'company' and sc.ref = '*')
      and exists (select 1 from public.user_scope sc where sc.user_id = u.user_id and sc.kind = 'warehouse' and sc.ref = '*') co_star,
    exists (select 1 from public.user_access a where a.user_id = u.user_id and a.area = 'acc.rules' and a.can_edit) acct,
    exists (select 1 from public.user_scope sc where sc.user_id = u.user_id and sc.kind = 'desk' and sc.ref = '*') desk_all,
    array(select sc.ref::uuid from public.user_scope sc where sc.user_id = u.user_id and sc.kind = 'desk' and sc.ref <> '*') desks
  from public.app_users u where u.role <> 'owner')
update public.app_users u set
  sections = case when u.is_director then '{}' else x.sections end,
  is_admin = u.is_admin and x.all_edit,
  is_director = u.is_director and x.all_view,
  -- старый «весь журнал» показывает все строки без фильтра по правам — оставляем, только если человек и так видит всё
  journal_all = u.journal_all and x.j and x.all_view,
  is_accountant = u.is_accountant and x.acct and x.co_star,
  cash_desks = case when x.desk_all then u.cash_desks
                    when u.cash_desks is null then x.desks
                    else array(select d from unnest(u.cash_desks) d where d = any(x.desks)) end
from x where x.user_id = u.user_id;
set local app.access_rpc = '';

CREATE OR REPLACE FUNCTION public.abank_status()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not (coalesce(app_private.is_owner(), false) or coalesce(app_private.has_section('bank'), false)) then raise exception 'not_allowed'; end if;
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
revoke all on function abank_status() from public, anon, authenticated, service_role;
grant execute on function abank_status() to authenticated;
grant execute on function abank_status() to service_role;
grant execute on function abank_status() to postgres;
CREATE OR REPLACE FUNCTION public.app_activity_summary(p jsonb)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select app_private.activity_summary(p) $function$;
revoke all on function app_activity_summary(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_activity_summary(jsonb) to authenticated;
grant execute on function app_activity_summary(jsonb) to service_role;
grant execute on function app_activity_summary(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.app_audit_list(p jsonb)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select app_private.audit_list(p) $function$;
revoke all on function app_audit_list(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_audit_list(jsonb) to authenticated;
grant execute on function app_audit_list(jsonb) to service_role;
grant execute on function app_audit_list(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.app_chart_data(p jsonb)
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
      select q.status, count(*)::int n, sum(q.amount) s from public.spend_requests q
       where q.created_at >= f::timestamp at time zone 'Europe/Kyiv' and q.created_at < (t + 1)::timestamp at time zone 'Europe/Kyiv'
       group by 1) r;
  elsif src = 'activity' then
    select json_agg(json_build_object('k', e->>'name', 'a', (e->>'minutes')::int, 'b', (e->>'changes')::int)) into rows
      from json_array_elements(public.app_activity_summary(jsonb_build_object('from', f, 'to', t))) e;
  end if;
  return json_build_object('from', f, 'to', t, 'group', g, 'rows', coalesce(rows, '[]'::json));
end $function$;
revoke all on function app_chart_data(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_chart_data(jsonb) to authenticated;
grant execute on function app_chart_data(jsonb) to service_role;
grant execute on function app_chart_data(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.app_chart_query(q jsonb)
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
    select count(*), coalesce(sum(amount), 0) into v_pend, v_pend_sum from spend_requests where status = 'pending';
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
      from spend_requests r left join expense_items e on e.id = r.expense_item_id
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
revoke all on function app_chart_query(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_chart_query(jsonb) to authenticated;
grant execute on function app_chart_query(jsonb) to service_role;
grant execute on function app_chart_query(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.app_company_tax_group_set(p_company uuid, p_group integer)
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
revoke all on function app_company_tax_group_set(uuid,integer) from public, anon, authenticated, service_role;
grant execute on function app_company_tax_group_set(uuid,integer) to authenticated;
grant execute on function app_company_tax_group_set(uuid,integer) to service_role;
grant execute on function app_company_tax_group_set(uuid,integer) to postgres;
CREATE OR REPLACE FUNCTION public.app_company_vat_set(p_company uuid, p_vat boolean)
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
revoke all on function app_company_vat_set(uuid,boolean) from public, anon, authenticated, service_role;
grant execute on function app_company_vat_set(uuid,boolean) to authenticated;
grant execute on function app_company_vat_set(uuid,boolean) to service_role;
grant execute on function app_company_vat_set(uuid,boolean) to postgres;
CREATE OR REPLACE FUNCTION public.app_morning_brief()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select app_private.morning_brief();
$function$;
revoke all on function app_morning_brief() from public, anon, authenticated, service_role;
grant execute on function app_morning_brief() to authenticated;
grant execute on function app_morning_brief() to service_role;
grant execute on function app_morning_brief() to postgres;
CREATE OR REPLACE FUNCTION app_private.abank_can_read()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(app_private.is_owner(), false) or coalesce(app_private.has_section('bank'), false) or session_user = 'postgres'
      or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '') = 'service_role' $function$;
revoke all on function app_private.abank_can_read() from public, anon, authenticated, service_role;
grant execute on function app_private.abank_can_read() to postgres;
CREATE OR REPLACE FUNCTION app_private.audit_list(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare lim int := least(greatest(coalesce((p->>'limit')::int, 200), 1), 500);
  v_q text := btrim(coalesce(p->>'q', ''));
  v_n bigint := app_private.doc_num(v_q);
  v_all boolean := app_private.sees_journal();
begin
  if not v_all and not exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active') then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  return coalesce((select json_agg(x order by x.id desc) from (
    select y.* from (
      select a.id, a.at, a.user_id, coalesce(a.user_name, '') user_name, a.section, a.tbl, a.row_id, a.action, a.old_data, a.new_data, a.note,
        coalesce(case a.tbl
          when 'spend_requests' then (select r.recipient_name from public.spend_requests r where r.id::text = a.row_id)
          when 'counterparties' then (select c.name from public.counterparties c where c.id::text = a.row_id)
          when 'counterparty_accounts' then (select c.name from public.counterparties c where c.id::text = split_part(a.row_id, ':', 1))
          when 'cash_desks' then (select d.name from public.cash_desks d where d.id::text = a.row_id)
          when 'cash_ops' then (select coalesce(cp.name, o.counterparty_name) from public.cash_ops o left join public.counterparties cp on cp.id = o.counterparty_id where o.id::text = a.row_id)
          when 'app_users' then (select coalesce(nullif(u.full_name, ''), u.email) from public.app_users u where u.user_id::text = a.row_id)
          when 'expense_items' then (select e.name_ru from public.expense_items e where e.id::text = a.row_id)
          when 'bank_companies' then (select b.name from public.bank_companies b where b.id::text = a.row_id)
          when 'bank_connections' then (select b.name from public.bank_connections b where b.id::text = a.row_id)
        end, coalesce(a.new_data, a.old_data) ->> 'name', coalesce(a.new_data, a.old_data) ->> 'recipient_name',
          coalesce(a.new_data, a.old_data) ->> 'full_name', coalesce(a.new_data, a.old_data) ->> 'company', '') obj,
        case when a.tbl = 'cash_ops' then coalesce((a.new_data ->> 'doc_no'), (a.old_data ->> 'doc_no'),
          (select o.doc_no::text from public.cash_ops o where o.id::text = a.row_id)) end doc_no,
        case when a.tbl = 'cash_ops' then coalesce(a.new_data ->> 'direction', a.old_data ->> 'direction',
          (select o.direction from public.cash_ops o where o.id::text = a.row_id)) end doc_dir
      from public.audit_log a
      where (v_all or a.user_id = auth.uid())
        and (p->>'before' is null or a.id < (p->>'before')::bigint)
        and (p->>'user' is null or (p->>'user' = 'auto' and a.user_id is null) or a.user_id::text = p->>'user')
        and (p->>'section' is null or a.section = p->>'section')
        and (p->>'action' is null or a.action = p->>'action')
        and (p->>'from' is null or a.at >= ((p->>'from')::date)::timestamp at time zone 'Europe/Kyiv')
        and (p->>'to' is null or a.at < ((p->>'to')::date + 1)::timestamp at time zone 'Europe/Kyiv')
    ) y
    where v_q = ''
      or (v_n is not null and (y.doc_no = v_n::text or (y.tbl in ('spend_requests', 'counterparties') and y.row_id = v_n::text)))
      or y.obj ilike '%' || v_q || '%' or y.user_name ilike '%' || v_q || '%'
      or coalesce(y.new_data::text, '') ilike '%' || v_q || '%' or coalesce(y.old_data::text, '') ilike '%' || v_q || '%'
    order by y.id desc limit lim) x), '[]'::json);
end $function$;
revoke all on function app_private.audit_list(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.audit_list(jsonb) to authenticated;
grant execute on function app_private.audit_list(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.bank_acq_bind(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_tx uuid := nullif(p->>'tx', '')::uuid; v_pt uuid := nullif(p->>'point', '')::uuid;
  v_scope text := coalesce(p->>'scope', 'link'); v_term text := upper(nullif(btrim(coalesce(p->>'terminal', '')), ''));
  r record; v_tid uuid; v_key text;
begin
  if not app_private.has_section('bank') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_pt is null or not exists (select 1 from public.cash_points where id = v_pt) then raise exception using errcode = '22023', message = 'bad_point'; end if;
  if v_term is not null and v_term !~ '^[A-Z0-9]{4,20}$' then raise exception using errcode = '22023', message = 'bad_terminal'; end if;
  select * into r from app_private.bank_acq_rows(array[v_tx]);
  if r.id is null then raise exception using errcode = '22023', message = 'not_acq'; end if;
  v_tid := r.terminal_id;
  if v_scope = 'one' then
    insert into public.bank_tx_points (id, point_id, set_by_name) values (v_tx, v_pt, app_private.my_name())
      on conflict (id) do update set point_id = excluded.point_id, set_at = now(), set_by_name = excluded.set_by_name;
    return app_private.bank_acq_info(jsonb_build_object('ids', jsonb_build_array(v_tx)));
  end if;
  if v_tid is null and coalesce(v_term, r.terminal) is not null then
    insert into public.pos_terminals (terminal, point_id) values (coalesce(v_term, r.terminal), v_pt)
      on conflict (terminal) do update set point_id = excluded.point_id, updated_at = now() returning id into v_tid;
  elsif v_tid is not null then
    update public.pos_terminals set point_id = v_pt, updated_at = now() where id = v_tid and point_id is distinct from v_pt;
  end if;
  v_key := app_private.acq_key(r.bank_name);
  if v_key is not null then
    insert into public.pos_bank_names (name_key, bank_name, terminal_id, point_id, set_by_name)
    values (v_key, r.bank_name, v_tid, case when v_tid is null then v_pt end, app_private.my_name())
    on conflict (name_key) do update set terminal_id = coalesce(excluded.terminal_id, public.pos_bank_names.terminal_id),
      point_id = case when coalesce(excluded.terminal_id, public.pos_bank_names.terminal_id) is null then v_pt end,
      updated_at = now(), set_by_name = excluded.set_by_name;
  end if;
  delete from public.bank_tx_points where id = v_tx;
  return app_private.bank_acq_info(jsonb_build_object('ids', jsonb_build_array(v_tx)));
end $function$;
revoke all on function app_private.bank_acq_bind(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.bank_acq_bind(jsonb) to authenticated;
grant execute on function app_private.bank_acq_bind(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.bank_acq_info(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_ids uuid[];
begin
  if not app_private.has_section('bank') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select array_agg(v::uuid) into v_ids from (select jsonb_array_elements_text(coalesce(p->'ids', '[]'::jsonb)) v limit 500) s;
  return coalesce((select json_agg(json_build_object('id', r.id, 'bank_name', r.bank_name, 'terminal_id', r.terminal_id, 'terminal', r.terminal,
    'point_id', r.point_id, 'point', r.point, 'city', r.city, 'manual', r.manual,
    'shop_cp', (select c.id from public.counterparties c where c.point_id = r.point_id), 'shop_no', (select c.shop_no from public.counterparties c where c.point_id = r.point_id)))
    from app_private.bank_acq_rows(v_ids) r), '[]'::json);
end $function$;
revoke all on function app_private.bank_acq_info(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.bank_acq_info(jsonb) to authenticated;
grant execute on function app_private.bank_acq_info(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.bank_item_rule(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_tx uuid := nullif(p->>'tx', '')::uuid; v_past boolean := coalesce((p->>'past')::boolean, false); t public.bank_transactions; bi public.bank_tx_items; v_key text;
begin
  if not app_private.has_section('bank') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into t from public.bank_transactions where id = v_tx;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  select * into bi from public.bank_tx_items where tx_id = v_tx and manual;
  if bi.tx_id is null then raise exception using errcode = '22023', message = 'bad_item'; end if;
  v_key := app_private.tx_item_key(t.source_osnd, t.counterparty_id);
  if v_key is null then raise exception using errcode = '22023', message = 'no_key'; end if;
  perform app_private.item_rule_put(v_key, bi.item_id, v_past);
  return app_private.bank_tx_item(jsonb_build_object('tx', v_tx));
end $function$;
revoke all on function app_private.bank_item_rule(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.bank_item_rule(jsonb) to authenticated;
grant execute on function app_private.bank_item_rule(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.bank_journal(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_from date := nullif(p->>'from','')::date;
  v_to date := nullif(p->>'to','')::date;
  v_cos text[] := (select array_agg(x) from jsonb_array_elements_text(coalesce(p->'cos','[]')) x);
  v_accs text[] := (select array_agg(x) from jsonb_array_elements_text(coalesce(p->'accs','[]')) x);
  v_items bigint[] := (select array_agg(x::bigint) from jsonb_array_elements_text(coalesce(p->'items','[]')) x);
  v_dir text := nullif(p->>'dir','');
  v_acc text := nullif(p->>'acc','');
  v_q text := nullif(btrim(coalesce(p->>'q','')),'');
  v_amin numeric := nullif(p->>'amin','')::numeric;
  v_amax numeric := nullif(p->>'amax','')::numeric;
  v_cp bigint := nullif(p->>'cp','')::bigint;
  v_cpn text := nullif(p->>'cpn','');
  v_off int := greatest(coalesce((p->>'off')::int, 0), 0);
  v_lim int := least(greatest(coalesce((p->>'lim')::int, 50), 1), 1000);
  v_no bigint;
  v_page uuid[];
  v_sum json;
begin
  if not app_private.has_section('bank') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_q is not null then v_no := app_private.doc_num(p->>'q'); v_q := replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_'); end if;

  with b as materialized (
    select t.id, app_private.dmy(t.source_dat_od) d, substr(t.source_date_time_dat_od_tim_p, 12, 8) tm, t.income, t.expense, t.currency
      from public.bank_transactions t
     where (v_from is null or app_private.dmy(t.source_dat_od) >= v_from) and (v_to is null or app_private.dmy(t.source_dat_od) <= v_to)
       and (v_cos is null or t.owner_tax_id = any (v_cos))
       and (v_accs is null or t.account = any (v_accs))
       and (v_dir is null or t.direction = v_dir)
       and (v_acc is null or t.acc = v_acc)
       and (v_amin is null or t.amount >= v_amin) and (v_amax is null or t.amount <= v_amax)
       and (v_cp is null or t.counterparty_id = v_cp)
       and (v_cpn is null or t.source_aut_cntr_nam = v_cpn)
       and (v_q is null or t.source_aut_cntr_nam ilike '%' || v_q || '%' or t.source_osnd ilike '%' || v_q || '%'
            or t.source_aut_cntr_crf ilike '%' || v_q || '%' or t.source_num_doc ilike '%' || v_q || '%'
            or t.bank_ref ilike '%' || v_q || '%' or (v_no is not null and t.doc_no = v_no))
       and (v_items is null or (t.direction = 'D' and coalesce(
             (select bi.item_id from public.bank_tx_items bi where bi.tx_id = t.id),
             (select r.item_id from public.item_rules r where r.key = app_private.tx_item_key(t.source_osnd, t.counterparty_id))) = any (v_items)))
  )
  select json_build_object('count', (select count(*) from b), 'income', (select coalesce(sum(income), 0) from b),
           'expense', (select coalesce(sum(expense), 0) from b), 'curs', (select count(distinct currency) from b)),
         (select array_agg(id) from (select id from b order by d desc nulls last, tm desc nulls last, id desc offset v_off limit v_lim) s)
    into v_sum, v_page;

  return json_build_object('count', v_sum->'count', 'income', v_sum->'income', 'expense', v_sum->'expense', 'curs', v_sum->'curs',
    'rows', coalesce((select json_agg(x order by x.op_date desc nulls last, x.op_at desc nulls last, x.id desc) from (
      select o.id, o.op_date, o.op_at, o.company, o.company_code, o.account, o.account_name, o.currency, o.direction,
             o.amount, o.income, o.expense, o.counterparty, o.counterparty_code, o.counterparty_id, o.purpose, o.doc_number, o.doc_no, o.acc
        from public.site_operations o where o.id = any (v_page)) x), '[]'::json));
end $function$;
revoke all on function app_private.bank_journal(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.bank_journal(jsonb) to authenticated;
grant execute on function app_private.bank_journal(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.bank_journal_cps(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_q text := nullif(btrim(coalesce(p->>'q','')),'');
begin
  if not app_private.has_section('bank') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_q is not null then v_q := replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_'); end if;
  return coalesce((select json_agg(x) from (
    select t.counterparty_id as id, max(t.source_aut_cntr_nam) as name, max(t.source_aut_cntr_crf) as code, count(*) as n
      from public.bank_transactions t
     where t.source_aut_cntr_nam is not null
       and (v_q is null or t.source_aut_cntr_nam ilike '%' || v_q || '%' or t.source_aut_cntr_crf ilike v_q || '%')
     group by t.counterparty_id, case when t.counterparty_id is null then t.source_aut_cntr_nam end
     order by count(*) desc limit 60) x), '[]'::json);
end $function$;
revoke all on function app_private.bank_journal_cps(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.bank_journal_cps(jsonb) to authenticated;
grant execute on function app_private.bank_journal_cps(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.bank_refresh_now()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare st bank_private.sync_state%rowtype;
begin
  if not app_private.has_section('bank') then raise exception 'NO_ACCESS'; end if;
  select * into st from bank_private.sync_state where id = 1 for update;
  if st.refresh_requested_at is null or st.refresh_requested_at <= coalesce(st.last_started_at, '-infinity'::timestamptz) then
    update bank_private.sync_state set refresh_requested_at = now(), refresh_requested_by = auth.uid() where id = 1;
  end if;
  if not exists (select 1 from cron.job where jobname = 'adonai-bank-refresh') then
    perform cron.schedule('adonai-bank-refresh', '10 seconds', 'select bank_private.refresh_run()');
  end if;
  return app_private.bank_sync_state();
end $function$;
revoke all on function app_private.bank_refresh_now() from public, anon, authenticated, service_role;
grant execute on function app_private.bank_refresh_now() to authenticated;
grant execute on function app_private.bank_refresh_now() to postgres;
CREATE OR REPLACE FUNCTION app_private.bank_sync_state()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when app_private.has_section('bank') then
    jsonb_build_object('requested_at', s.refresh_requested_at, 'started_at', s.last_started_at, 'finished_at', s.last_finished_at,
      'pending', s.refresh_requested_at is not null and s.refresh_requested_at > coalesce(s.last_finished_at, '-infinity'::timestamptz)
                 and exists (select 1 from cron.job where jobname = 'adonai-bank-refresh'
                             union all select 1 where s.last_started_at >= s.refresh_requested_at))
  end
  from bank_private.sync_state s where s.id = 1
$function$;
revoke all on function app_private.bank_sync_state() from public, anon, authenticated, service_role;
grant execute on function app_private.bank_sync_state() to authenticated;
grant execute on function app_private.bank_sync_state() to postgres;
CREATE OR REPLACE FUNCTION app_private.bank_tx_item(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_tx uuid := nullif(p->>'tx', '')::uuid; t public.bank_transactions; v_key text; bi public.bank_tx_items; r public.item_rules;
begin
  if not (app_private.has_section('bank') or app_private.has_section('reports')) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into t from public.bank_transactions where id = v_tx;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  v_key := app_private.tx_item_key(t.source_osnd, t.counterparty_id);
  select * into bi from public.bank_tx_items where tx_id = v_tx;
  select * into r from public.item_rules where key = v_key;
  return json_build_object('item_id', coalesce(bi.item_id, r.item_id),
    'source', case when bi.manual then 'manual' when bi.tx_id is not null then 'kept' when r.key is not null then 'rule' end,
    'set_by', case when bi.tx_id is not null then bi.set_by_name else r.set_by_name end,
    'key', v_key, 'by', case when v_key like 'acq:%' then 'acq' when v_key is not null then 'cp' end,
    'label', case when v_key like 'acq:%' then app_private.acq_bank_name(t.source_osnd) else (select name from public.counterparties where id = t.counterparty_id) end);
end $function$;
revoke all on function app_private.bank_tx_item(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.bank_tx_item(jsonb) to authenticated;
grant execute on function app_private.bank_tx_item(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.bank_tx_item_set(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_tx uuid := nullif(p->>'tx', '')::uuid; v_item smallint := nullif(p->>'item', '')::smallint;
  t public.bank_transactions; v_key text; v_n int := 0;
begin
  if not app_private.has_section('bank') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into t from public.bank_transactions where id = v_tx;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  if v_item is null then
    delete from public.bank_tx_items where tx_id = v_tx;
    return app_private.bank_tx_item(jsonb_build_object('tx', v_tx));
  end if;
  if not app_private.item_ok(v_item) then raise exception using errcode = '22023', message = 'bad_item'; end if;
  insert into public.bank_tx_items (tx_id, item_id, manual, set_by_name) values (v_tx, v_item, true, app_private.my_name())
    on conflict (tx_id) do update set item_id = excluded.item_id, manual = true, set_at = now(), set_by_name = excluded.set_by_name;
  v_key := app_private.tx_item_key(t.source_osnd, t.counterparty_id);
  if v_key is not null then
    v_n := app_private.item_key_others(v_key, v_tx, v_item);
    if v_n = 0 then perform app_private.item_rule_put(v_key, v_item, false); end if;
  end if;
  return (app_private.bank_tx_item(jsonb_build_object('tx', v_tx))::jsonb || jsonb_build_object('others', v_n))::json;
end $function$;
revoke all on function app_private.bank_tx_item_set(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.bank_tx_item_set(jsonb) to authenticated;
grant execute on function app_private.bank_tx_item_set(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.bank_tx_items_of(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_ids uuid[];
begin
  if not app_private.has_section('bank') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select array_agg(v::uuid) into v_ids from (select jsonb_array_elements_text(coalesce(p->'ids', '[]'::jsonb)) v limit 500) s;
  return coalesce((select json_agg(json_build_object('id', t.id, 'item_id', coalesce(bi.item_id, r.item_id), 'manual', coalesce(bi.manual, false)))
    from public.bank_transactions t
    left join public.bank_tx_items bi on bi.tx_id = t.id
    left join public.item_rules r on r.key = app_private.tx_item_key(t.source_osnd, t.counterparty_id)
    where t.id = any (v_ids) and coalesce(bi.item_id, r.item_id) is not null), '[]'::json);
end $function$;
revoke all on function app_private.bank_tx_items_of(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.bank_tx_items_of(jsonb) to authenticated;
grant execute on function app_private.bank_tx_items_of(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.can_edit_spend_file(p_folder text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_folder ~ '^[0-9]{1,15}$' and not app_private.is_director() and exists (select 1 from public.spend_requests r where r.id = p_folder::bigint
    and r.status not in ('paid','cancelled')
    and (app_private.has_section('payments') or (r.created_by = auth.uid() and app_private.has_section('requests'))))
$function$;
revoke all on function app_private.can_edit_spend_file(text) from public, anon, authenticated, service_role;
grant execute on function app_private.can_edit_spend_file(text) to authenticated;
grant execute on function app_private.can_edit_spend_file(text) to postgres;
CREATE OR REPLACE FUNCTION app_private.can_handover(p_point uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ select app_private.has_section('cash') or (app_private.has_section('shops') and app_private.my_point() = p_point) $function$;
revoke all on function app_private.can_handover(uuid) from public, anon, authenticated, service_role;
grant execute on function app_private.can_handover(uuid) to authenticated;
grant execute on function app_private.can_handover(uuid) to postgres;
CREATE OR REPLACE FUNCTION app_private.can_see_spend(p_folder text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_folder ~ '^[0-9]{1,15}$' and exists (select 1 from public.spend_requests r where r.id = p_folder::bigint
    and (app_private.has_section('payments') or (r.created_by = auth.uid() and app_private.has_section('requests'))))
$function$;
revoke all on function app_private.can_see_spend(text) from public, anon, authenticated, service_role;
grant execute on function app_private.can_see_spend(text) to authenticated;
grant execute on function app_private.can_see_spend(text) to postgres;
CREATE OR REPLACE FUNCTION app_private.can_tax_group()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ select exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active'
  and (u.role = 'owner' or u.is_admin or u.is_accountant)) $function$;
revoke all on function app_private.can_tax_group() from public, anon, authenticated, service_role;
grant execute on function app_private.can_tax_group() to authenticated;
grant execute on function app_private.can_tax_group() to postgres;
grant execute on function app_private.can_tax_group() to public;
CREATE OR REPLACE FUNCTION app_private.cash_advance_save(p jsonb)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_op bigint := nullif(p->>'op', '')::bigint; o public.cash_ops;
begin
  if not app_private.has_section('cash') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into o from public.cash_ops where id = v_op;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  if not app_private.desk_ok(o.desk_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if o.cancelled_at is not null then raise exception using errcode = '22023', message = 'cancelled'; end if;
  return app_private.cash_advance_set(v_op, p->'lines', now());
end $function$;
revoke all on function app_private.cash_advance_save(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.cash_advance_save(jsonb) to authenticated;
grant execute on function app_private.cash_advance_save(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.cash_auto_move(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o public.cash_ops; k public.cash_desks; t public.bank_transactions; v_card text;
begin
  select * into o from public.cash_ops where id = nullif(p->>'id', '')::bigint for update;
  if not found or not o.auto or o.cancelled_at is not null then raise exception using errcode = '22023', message = 'not_found'; end if;
  select * into k from public.cash_desks where id = nullif(p->>'desk', '')::uuid and active;
  if not found then raise exception using errcode = '22023', message = 'bad_desk'; end if;
  if not app_private.has_section('cash') or not app_private.desk_ok(o.desk_id) or not app_private.desk_ok(k.id) then
    raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into t from public.bank_transactions where id = o.bank_tx_id;
  if coalesce(t.currency, 'UAH') <> k.currency then raise exception using errcode = '22023', message = 'other_currency'; end if;
  v_card := app_private.cash_card(t.source_osnd);
  update public.cash_ops set desk_id = k.id, checked_at = now(), checked_by_name = app_private.my_name() where id = o.id;
  if coalesce((p->>'remember')::boolean, false) then
    insert into public.cash_auto_rules (account, card, company_id, desk_id, set_by_name)
    values (t.account, v_card, o.company_id, k.id, app_private.my_name())
    on conflict (account, card) do update set desk_id = excluded.desk_id, set_at = now(), set_by_name = excluded.set_by_name;
  end if;
  return json_build_object('id', o.id, 'desk', k.id, 'card', v_card, 'account', t.account);
end $function$;
revoke all on function app_private.cash_auto_move(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.cash_auto_move(jsonb) to authenticated;
grant execute on function app_private.cash_auto_move(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.cash_auto_rule_drop(p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.cash_auto_rules;
begin
  select * into r from public.cash_auto_rules where id = nullif(p->>'id', '')::bigint;
  if not found then return; end if;
  if not app_private.has_section('cash') or not app_private.desk_ok(r.desk_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  delete from public.cash_auto_rules where id = r.id;
end $function$;
revoke all on function app_private.cash_auto_rule_drop(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.cash_auto_rule_drop(jsonb) to authenticated;
grant execute on function app_private.cash_auto_rule_drop(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.cash_bank_info()
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r record;
begin
  if not app_private.has_section('cash') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  for r in select id from public.cash_ops where bank_tx_id is null and cancelled_at is null and kind in ('from_bank', 'to_bank') and company_id is not null
             and op_at >= app_private.cash_bank_from()::timestamp at time zone 'Europe/Kyiv' loop
    perform app_private.cash_bank_match(r.id);
  end loop;
  return json_build_object(
    'accounts', coalesce((select json_agg(json_build_object('account', b.account, 'company_id', b.company_id, 'name', b.name) order by b.account)
                 from public.bank_connections b where b.company_id is not null and b.account is not null), '[]'::json),
    'pending', coalesce((select json_agg(json_build_object('id', t.id, 'at', app_private.bank_tx_at(t), 'kind', app_private.bank_cash_kind(t),
                   'company_id', c.id, 'company', c.name, 'account', t.account, 'currency', coalesce(t.currency, 'UAH'), 'amount', t.amount,
                   'doc', t.source_num_doc, 'purpose', left(t.source_osnd, 160), 'who', t.source_aut_cntr_nam) order by app_private.bank_tx_at(t) desc)
                 from public.bank_transactions t join public.bank_companies c on c.tax_id = t.owner_tax_id
                 where app_private.dmy(t.source_dat_od) >= app_private.cash_bank_from() and app_private.bank_cash_kind(t) is not null
                   and not exists (select 1 from public.cash_ops x where x.bank_tx_id = t.id and x.cancelled_at is null)), '[]'::json));
end $function$;
revoke all on function app_private.cash_bank_info() from public, anon, authenticated, service_role;
grant execute on function app_private.cash_bank_info() to authenticated;
grant execute on function app_private.cash_bank_info() to postgres;
CREATE OR REPLACE FUNCTION app_private.cash_bank_link(p jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_tx uuid := nullif(p->>'tx', '')::uuid; v_desk uuid := nullif(p->>'desk', '')::uuid;
  t public.bank_transactions; k public.cash_desks; v_kind text; v_id bigint;
begin
  if not app_private.has_section('cash') or not app_private.desk_ok(v_desk) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into k from public.cash_desks where id = v_desk and active;
  if not found then raise exception using errcode = '22023', message = 'bad_desk'; end if;
  select * into t from public.bank_transactions where id = v_tx for update;
  v_kind := app_private.bank_cash_kind(t);
  if not found or v_kind is null or app_private.dmy(t.source_dat_od) < app_private.cash_bank_from() then raise exception using errcode = '22023', message = 'not_found'; end if;
  if coalesce(t.currency, 'UAH') <> k.currency then raise exception using errcode = '22023', message = 'other_currency'; end if;
  if exists (select 1 from public.cash_ops x where x.bank_tx_id = t.id and x.cancelled_at is null) then raise exception using errcode = '22023', message = 'bank_taken'; end if;
  insert into public.cash_ops (desk_id, op_at, direction, kind, amount, counterparty_name, company_id, purpose, entered_by_name, bank_tx_id, bank_account)
  values (v_desk, app_private.bank_tx_at(t), case when v_kind = 'from_bank' then 'in' else 'out' end, v_kind, t.amount, t.source_aut_cntr_nam,
          (select id from public.bank_companies where tax_id = t.owner_tax_id limit 1), left(coalesce(t.source_osnd, ''), 500), app_private.my_name(), t.id, t.account)
  returning id into v_id;
  return v_id;
end $function$;
revoke all on function app_private.cash_bank_link(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.cash_bank_link(jsonb) to authenticated;
grant execute on function app_private.cash_bank_link(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.cash_book(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET work_mem TO '48MB'
AS $function$
declare
  v_desk uuid := nullif(p->>'desk', '')::uuid;
  v_from date := coalesce(nullif(p->>'from', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  v_to date := coalesce(nullif(p->>'to', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  v_cos text[] := coalesce((select array_agg(x) from jsonb_array_elements_text(case when jsonb_typeof(p->'cos') = 'array' then p->'cos' else '[]'::jsonb end) x), '{}');
  v_more boolean := coalesce(nullif(btrim(p->>'cp'), ''), nullif(p->>'point', ''), nullif(p->>'head', ''), nullif(p->>'amin', ''), nullif(p->>'amax', ''),
                             nullif(p->>'dir', ''), nullif(p->>'acc', ''), nullif(btrim(p->>'q'), '')) is not null
                    or jsonb_array_length(case when jsonb_typeof(p->'kinds') = 'array' then p->'kinds' else '[]'::jsonb end) > 0
                    or jsonb_array_length(case when jsonb_typeof(p->'whos') = 'array' then p->'whos' else '[]'::jsonb end) > 0;
  v_byco boolean; d public.cash_desks; t_from timestamptz; v_open numeric; v_today date := (now() at time zone 'Europe/Kyiv')::date;
begin
  if not app_private.has_section('cash') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_desk is null or not app_private.desk_ok(v_desk) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into d from public.cash_desks where id = v_desk;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  if v_to < v_from or v_to - v_from > 400 then raise exception using errcode = '22023', message = 'bad_time'; end if;
  v_byco := cardinality(v_cos) > 0;
  t_from := v_from::timestamp at time zone 'Europe/Kyiv';
  v_open := case when v_byco then coalesce((select sum(case when o.direction = 'in' then o.amount else -o.amount end) from public.cash_ops o
                where o.desk_id = v_desk and o.cancelled_at is null and o.op_at < t_from
                  and (('none' = any(v_cos) and o.company_id is null) or o.company_id::text = any(v_cos))), 0)
                 else app_private.cash_balance(v_desk, t_from) end;
  return (with a as (
      select x.id, x.doc_no, x.direction, x.kind, x.op_at, (x.op_at at time zone 'Europe/Kyiv')::date dday, x.amount, x.auto, x.purpose,
        coalesce(cp.name, x.counterparty_name, pd.name) who, co.name company, bt.source_num_doc bank_doc,
        (select json_agg(json_build_object('role', s.role, 'at', s.signed_at, 'by', s.signed_by_name) order by s.role) from public.cash_op_signatures s where s.op_id = x.id and s.voided_at is null) signs
      from public.cash_ops x
      left join public.counterparties cp on cp.id = x.counterparty_id
      left join public.bank_companies co on co.id = x.company_id
      left join public.bank_transactions bt on bt.id = x.bank_tx_id
      left join public.cash_ops po on po.id = x.pair_id left join public.cash_desks pd on pd.id = po.desk_id
      where x.desk_id = v_desk and x.cancelled_at is null and x.op_at >= t_from and x.op_at < (v_to + 1)::timestamp at time zone 'Europe/Kyiv'
        and (not v_byco or ('none' = any(v_cos) and x.company_id is null) or x.company_id::text = any(v_cos))
    ), o as (
      select * from a where not v_more or app_private.cash_op_match(a.id, p)
    ), days as (
      select distinct dday from o
      union select v_to where (v_from = v_to or v_to = v_today) and not v_more
    ), an as (
      select a.dday, sum(case when a.direction = 'in' then a.amount else -a.amount end) net from a group by a.dday
    ), og as (
      select o.dday, coalesce(sum(o.amount) filter (where o.direction = 'in'), 0) income, coalesce(sum(o.amount) filter (where o.direction = 'out'), 0) expense,
        json_agg(json_build_object('id', o.id, 'doc_no', o.doc_no, 'bank_doc', o.bank_doc, 'direction', o.direction, 'kind', o.kind, 'op_at', o.op_at,
              'who', o.who, 'company', o.company, 'purpose', o.purpose, 'amount', o.amount, 'auto', o.auto, 'signs', o.signs) order by o.op_at, o.id) rows
      from o group by o.dday
    ), dd as (
      select dy.dday,
        v_open + coalesce((select sum(an.net) from an where an.dday < dy.dday), 0) opening,
        coalesce(og.income, 0) income,
        coalesce(og.expense, 0) expense,
        v_open + coalesce((select sum(an.net) from an where an.dday <= dy.dday), 0) closing,
        og.rows
      from days dy left join og on og.dday = dy.dday
    )
    select json_build_object(
      'desk', json_build_object('id', d.id, 'name', d.name, 'currency', d.currency, 'company', (select name from public.bank_companies where id = d.company_id), 'is_main', d.is_main),
      'from', v_from, 'to', v_to, 'by_company', v_byco, 'filtered', v_more, 'opening', v_open,
      'closing', v_open + coalesce((select sum(case when a.direction = 'in' then a.amount else -a.amount end) from a), 0),
      'income', coalesce((select sum(o.amount) from o where o.direction = 'in'), 0),
      'expense', coalesce((select sum(o.amount) from o where o.direction = 'out'), 0),
      'days', coalesce((select json_agg(json_build_object('day', dd.dday, 'opening', dd.opening, 'income', dd.income, 'expense', dd.expense,
          'closing', dd.closing,
          'rows', coalesce(dd.rows, '[]'::json),
          'count', (select json_build_object('id', c.id, 'at', c.counted_at, 'counted', c.counted, 'book', c.book, 'bills', c.bills, 'who', c.entered_by_name, 'note', c.note)
                    from public.cash_counts c where c.desk_id = v_desk and (c.counted_at at time zone 'Europe/Kyiv')::date = dd.dday order by c.counted_at desc, c.id desc limit 1))
        order by dd.dday) from dd), '[]'::json)));
end $function$;
revoke all on function app_private.cash_book(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.cash_book(jsonb) to authenticated;
grant execute on function app_private.cash_book(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.cash_count_save(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_desk uuid := nullif(p->>'desk_id', '')::uuid; v_b jsonb := app_private.bills_clean(p->'bills');
  v_note text := nullif(btrim(coalesce(p->>'note', '')), ''); v_c numeric; v_book numeric; v_id bigint; v_at timestamptz := coalesce(nullif(p->>'at', '')::timestamptz, now());
begin
  if not app_private.has_section('cash') or not app_private.desk_ok(v_desk) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_desk is null or not exists (select 1 from public.cash_desks where id = v_desk) then raise exception using errcode = '22023', message = 'bad_desk'; end if;
  -- по купюрам (сумма считается сама) или просто одной суммой
  v_c := case when v_b is not null then app_private.bills_sum(v_b) else round(nullif(p->>'amount', '')::numeric, 2) end;
  if v_c is null or v_c < 0 or v_c >= 1e12 then raise exception using errcode = '22023', message = 'bad_amount'; end if;
  if length(coalesce(v_note, '')) > 300 then raise exception using errcode = '22023', message = 'too_long'; end if;
  if v_at > now() + interval '2 minutes' or v_at < now() - interval '400 days' then raise exception using errcode = '22023', message = 'bad_time'; end if;
  v_book := app_private.cash_balance(v_desk, v_at);
  insert into public.cash_counts (desk_id, counted_at, bills, counted, book, note, entered_by_name) values (v_desk, least(v_at, now()), v_b, v_c, v_book, v_note, app_private.my_name()) returning id into v_id;
  return json_build_object('id', v_id, 'counted', v_c, 'book', v_book, 'diff', v_c - v_book);
end $function$;
revoke all on function app_private.cash_count_save(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.cash_count_save(jsonb) to authenticated;
grant execute on function app_private.cash_count_save(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.cash_counts_list(p_desk uuid)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not app_private.has_section('cash') or not app_private.desk_ok(p_desk) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return json_build_object('book', app_private.cash_balance(p_desk, now()),
    'rows', coalesce((select json_agg(json_build_object('id', c.id, 'at', c.counted_at, 'bills', c.bills, 'counted', c.counted, 'book', c.book,
      'diff', c.counted - c.book, 'note', c.note, 'who', c.entered_by_name) order by c.counted_at desc)
     from (select * from public.cash_counts where desk_id = p_desk order by counted_at desc limit 30) c), '[]'::json));
end $function$;
revoke all on function app_private.cash_counts_list(uuid) from public, anon, authenticated, service_role;
grant execute on function app_private.cash_counts_list(uuid) to authenticated;
grant execute on function app_private.cash_counts_list(uuid) to postgres;
CREATE OR REPLACE FUNCTION app_private.cash_desk_save(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid := nullif(p->>'id', '')::uuid; v_name text := btrim(coalesce(p->>'name', ''));
  v_cur text := upper(coalesce(nullif(p->>'currency', ''), 'UAH')); v_bal numeric := round((p->>'balance')::numeric, 2);
  v_co uuid := nullif(p->>'company_id', '')::uuid; v_has_ops boolean; v_kind text := coalesce(nullif(p->>'kind', ''), 'main');
begin
  if not (app_private.has_section('payments') or app_private.has_section('cash')) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if (v_id is null and not app_private.desk_all()) or (v_id is not null and not app_private.desk_ok(v_id)) then
    raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if length(v_name) < 1 or length(v_name) > 80 then raise exception using errcode = '22023', message = 'bad_name'; end if;
  if v_cur !~ '^[A-Z]{3}$' then raise exception using errcode = '22023', message = 'bad_currency'; end if;
  if v_co is not null and not exists (select 1 from public.bank_companies where id = v_co) then
    raise exception using errcode = '22023', message = 'bad_company';
  end if;
  if v_kind not in ('main', 'collector') then raise exception using errcode = '22023', message = 'bad_kind'; end if;
  if v_id is null then
    insert into public.cash_desks (name, currency, company_id, balance, balance_at, kind)
    values (v_name, v_cur, v_co, coalesce(v_bal, 0), now(), v_kind) returning id into v_id;
  else
    v_has_ops := exists (select 1 from public.cash_ops where desk_id = v_id);
    update public.cash_desks set name = v_name, company_id = v_co, kind = coalesce(nullif(p->>'kind', ''), kind),
      currency = case when v_has_ops or exists (select 1 from public.spend_requests where cash_desk_id = v_id) then currency else v_cur end,
      balance = coalesce(v_bal, balance),
      balance_at = case when v_bal is not null and not v_has_ops then now() else balance_at end,
      active = coalesce((p->>'active')::boolean, active)
    where id = v_id;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  end if;
  if p ? 'people' then
    if exists (select 1 from jsonb_array_elements_text(p->'people') x left join public.counterparties c on c.id = x::bigint where c.id is null) then
      raise exception using errcode = '22023', message = 'bad_counterparty'; end if;
    delete from public.cash_desk_people where desk_id = v_id and counterparty_id not in (select x::bigint from jsonb_array_elements_text(p->'people') x);
    insert into public.cash_desk_people (desk_id, counterparty_id) select v_id, x::bigint from jsonb_array_elements_text(p->'people') x on conflict do nothing;
  end if;
  if coalesce((p->>'is_main')::boolean, false) then
    update public.cash_desks set is_main = false where is_main and id <> v_id;
    update public.cash_desks set is_main = true where id = v_id;
  elsif p ? 'is_main' then
    update public.cash_desks set is_main = false where id = v_id;
  end if;
  return v_id;
end $function$;
revoke all on function app_private.cash_desk_save(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.cash_desk_save(jsonb) to authenticated;
grant execute on function app_private.cash_desk_save(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.cash_desks_list()
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not (app_private.has_section('cash') or app_private.has_section('payments')) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return coalesce((select json_agg(case when app_private.desk_ok(d.id) then json_build_object('id', d.id, 'name', d.name, 'currency', d.currency, 'active', d.active, 'kind', d.kind, 'is_main', d.is_main,
      'unchecked', (select count(*) from public.cash_ops o where o.desk_id = d.id and o.auto and o.checked_at is null and o.cancelled_at is null),
      'rules', coalesce((select json_agg(json_build_object('id', r.id, 'account', r.account, 'card', r.card, 'company', co2.name) order by co2.name, r.account)
         from public.cash_auto_rules r left join public.bank_companies co2 on co2.id = r.company_id where r.desk_id = d.id), '[]'::json),
      'people', coalesce((select json_agg(json_build_object('id', c.id, 'name', c.name, 'code', c.code) order by c.name) from public.cash_desk_people dp join public.counterparties c on c.id = dp.counterparty_id where dp.desk_id = d.id), '[]'::json),
      'company_id', d.company_id, 'company', co.name, 'opening', d.balance, 'opening_at', d.balance_at,
      'balance', app_private.cash_balance(d.id),
      'ops', (select count(*) from public.cash_ops o where o.desk_id = d.id and o.cancelled_at is null),
      'last_op_at', (select max(o.op_at) from public.cash_ops o where o.desk_id = d.id and o.cancelled_at is null), 'mine', true)
      else json_build_object('id', d.id, 'name', d.name, 'currency', d.currency, 'active', d.active, 'kind', d.kind, 'mine', false) end
    order by d.active desc, d.name)
    from public.cash_desks d left join public.bank_companies co on co.id = d.company_id
    where app_private.desk_ok(d.id) or d.active), '[]'::json);
end $function$;
revoke all on function app_private.cash_desks_list() from public, anon, authenticated, service_role;
grant execute on function app_private.cash_desks_list() to authenticated;
grant execute on function app_private.cash_desks_list() to postgres;
CREATE OR REPLACE FUNCTION app_private.cash_journal(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET work_mem TO '48MB'
AS $function$
declare
  v_desk uuid := nullif(p->>'desk', '')::uuid;
  v_from date := nullif(p->>'from', '')::date;
  v_to date := nullif(p->>'to', '')::date;
  v_co text := nullif(p->>'company', '');
  v_cp text := btrim(coalesce(p->>'cp', ''));
  v_point uuid := nullif(p->>'point', '')::uuid;
  v_head bigint := nullif(p->>'head', '')::bigint;
  v_amin numeric := nullif(p->>'amin', '')::numeric;
  v_amax numeric := nullif(p->>'amax', '')::numeric;
  v_dir text := nullif(p->>'dir', '');
  v_kind text := nullif(p->>'kind', '');
  v_q text := btrim(coalesce(p->>'q', ''));
  v_n bigint := app_private.doc_num(v_q);
  t_from timestamptz; t_to timestamptz; d public.cash_desks; v_open numeric; v_close numeric;
  v_filtered boolean;
  v_desks uuid[] := coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(case when jsonb_typeof(p->'desks') = 'array' then p->'desks' else '[]'::jsonb end) x), '{}');
  v_kinds text[] := coalesce((select array_agg(x) from jsonb_array_elements_text(case when jsonb_typeof(p->'kinds') = 'array' then p->'kinds' else '[]'::jsonb end) x), '{}');
  v_cos text[] := coalesce((select array_agg(x) from jsonb_array_elements_text(case when jsonb_typeof(p->'cos') = 'array' then p->'cos' else '[]'::jsonb end) x), '{}');
  v_whos text[] := coalesce((select array_agg(x) from jsonb_array_elements_text(case when jsonb_typeof(p->'whos') = 'array' then p->'whos' else '[]'::jsonb end) x), '{}');
  v_who text := btrim(coalesce(p->>'who', ''));
  v_acc text := nullif(p->>'acc', '');
  v_items text[] := coalesce((select array_agg(x) from jsonb_array_elements_text(case when jsonb_typeof(p->'items') = 'array' then p->'items' else '[]'::jsonb end) x), '{}');
begin
  if not app_private.has_section('cash') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_desk is not null then
    if not app_private.desk_ok(v_desk) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    select * into d from public.cash_desks where id = v_desk;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  end if;
  t_from := case when v_from is not null then v_from::timestamp at time zone 'Europe/Kyiv' end;
  t_to := case when v_to is not null then (v_to + 1)::timestamp at time zone 'Europe/Kyiv' end;
  select coalesce(sum(case when t_from is null then k.balance else app_private.cash_balance(k.id, t_from) end), 0),
         coalesce(sum(app_private.cash_balance(k.id, t_to)), 0)
    into v_open, v_close
    from public.cash_desks k where ((v_desk is null and app_private.desk_ok(k.id)) or k.id = v_desk) and (cardinality(v_desks) = 0 or k.id = any(v_desks));
  v_filtered := v_who <> '' or cardinality(v_desks) > 0 or cardinality(v_kinds) > 0 or cardinality(v_cos) > 0 or cardinality(v_whos) > 0 or v_co is not null or v_cp <> '' or v_dir is not null or v_q <> '' or v_kind is not null
                or v_point is not null or v_head is not null or v_acc is not null or v_amin is not null or v_amax is not null or cardinality(v_items) > 0;
  return (with ob as materialized (select k2.id, case when t_from is null then k2.balance else app_private.cash_balance(k2.id, t_from) end open from public.cash_desks k2), x as (
      select o.id, o.doc_no, o.op_at, o.direction, o.kind, app_private.cash_kind_internal(o.kind) internal, o.amount, o.counterparty_id,
        coalesce(cp.name, o.counterparty_name) counterparty, cp.code counterparty_code, cp.parent_id counterparty_parent, o.company_id, co.name company, o.purpose, o.spend_request_id,
        o.desk_id, k.name desk_name, o.bank_tx_id, o.bank_account, o.item_id, bt.source_num_doc bank_doc, bt.source_osnd bank_osnd,
        o.pair_id, pd.id peer_desk_id, pd.name peer_desk, po.doc_no peer_doc_no,
        o.bills,         o.onec_no, o.onec_op, o.contract_1c,
        coalesce(o.onec->>'item', (select i.name_ru from public.expense_items i where i.id = o.item_id)) item_name,
        o.onec->>'dept' onec_dept, o.onec->>'who' onec_who, o.onec,
        o.acc, o.entered_at, o.entered_by, o.entered_by_name, o.auto, o.checked_at, o.checked_by_name, o.cancelled_at, o.cancelled_by_name, o.cancel_reason,
        case when o.cancelled_at is null then ob.open + sum(case when o.cancelled_at is not null then 0 when o.direction = 'in' then o.amount else -o.amount end)
          over (partition by o.desk_id order by o.op_at, o.id rows between unbounded preceding and current row) end balance_after
      from public.cash_ops o
      join public.cash_desks k on k.id = o.desk_id
      join ob on ob.id = o.desk_id
      left join public.counterparties cp on cp.id = o.counterparty_id
      left join public.bank_companies co on co.id = o.company_id
      left join public.cash_ops po on po.id = o.pair_id
      left join public.cash_desks pd on pd.id = po.desk_id
      left join public.bank_transactions bt on bt.id = o.bank_tx_id
      where ((v_desk is null and o.desk_id in (select k3.id from public.cash_desks k3 where app_private.desk_ok(k3.id))) or o.desk_id = v_desk)
        and (t_from is null or o.op_at >= t_from) and (t_to is null or o.op_at < t_to)
        and (cardinality(v_desks) = 0 or o.desk_id = any(v_desks))
    ), f as (
      select x.* from x
      where (t_from is null or x.op_at >= t_from) and (t_to is null or x.op_at < t_to)
        and (v_co is null or (v_co = 'none' and x.company_id is null) or x.company_id::text = v_co)
        and (v_cp = '' or x.counterparty_id::text = v_cp or x.counterparty ilike '%' || v_cp || '%')
        and (v_point is null or exists (select 1 from public.cash_handovers h where h.cash_op_id = x.id and h.point_id = v_point))
        and (v_head is null or x.counterparty_id = v_head or x.counterparty_parent = v_head)
        and (v_amin is null or x.amount >= v_amin) and (v_amax is null or x.amount <= v_amax)
        and (v_dir is null or x.direction = v_dir) and (v_acc is null or x.acc = v_acc)
        and (cardinality(v_desks) = 0 or x.desk_id = any(v_desks))
        and (cardinality(v_kinds) = 0 or x.kind = any(v_kinds) or ('internal' = any(v_kinds) and x.internal))
        and (cardinality(v_cos) = 0 or ('none' = any(v_cos) and x.company_id is null) or x.company_id::text = any(v_cos))
        and (cardinality(v_whos) = 0 or x.entered_by_name = any(v_whos) or exists (select 1 from public.cash_desk_people dp join public.counterparties c on c.id = dp.counterparty_id where dp.desk_id = x.desk_id and c.name = any(v_whos)))
        and (v_who = '' or x.entered_by_name = v_who or exists (select 1 from public.cash_desk_people dp join public.counterparties c on c.id = dp.counterparty_id where dp.desk_id = x.desk_id and c.name = v_who))
        and (v_kind is null or x.kind = v_kind or (v_kind = 'internal' and x.internal))
        and (cardinality(v_items) = 0 or x.item_name = any(v_items)
             or exists (select 1 from jsonb_array_elements(coalesce(x.onec->'pays', '[]'::jsonb)) e where e->>'item' = any(v_items)))
        and (v_q = '' or x.doc_no = v_n or x.spend_request_id = v_n or x.counterparty ilike '%' || v_q || '%' or x.peer_desk ilike '%' || v_q || '%'
             or x.purpose ilike '%' || v_q || '%' or x.counterparty_code ilike '%' || v_q || '%' or x.bank_doc ilike v_q or x.bank_account ilike '%' || v_q || '%' or x.onec_no ilike '%' || v_q || '%')
    )
    select json_build_object(
      'desk', case when v_desk is not null then json_build_object('id', d.id, 'name', d.name, 'currency', d.currency, 'opening', d.balance, 'opening_at', d.balance_at, 'company_id', d.company_id) end,
      'pending', (select json_build_object('n', count(*), 'sum', coalesce(sum(h.amount), 0)) from public.cash_handovers h join public.cash_points pt on pt.id = h.point_id
                   where (v_desk is null and pt.desk_id is not null and app_private.desk_ok(pt.desk_id) or pt.desk_id = v_desk) and h.cash_op_id is null and h.cancelled_at is null),
      'opening', v_open, 'closing', v_close, 'filtered', v_filtered,
      'by_desk', coalesce((select json_agg(json_build_object('id', k.id, 'name', k.name, 'currency', k.currency, 'active', k.active, 'company', co.name,
          'opening', case when t_from is null then k.balance else app_private.cash_balance(k.id, t_from) end,
          'closing', app_private.cash_balance(k.id, t_to),
          'income', coalesce((select sum(f.amount) from f where f.desk_id = k.id and f.cancelled_at is null and f.direction = 'in' and not f.internal), 0),
          'expense', coalesce((select sum(f.amount) from f where f.desk_id = k.id and f.cancelled_at is null and f.direction = 'out' and not f.internal), 0),
          'moves_in', coalesce((select sum(f.amount) from f where f.desk_id = k.id and f.cancelled_at is null and f.direction = 'in' and f.internal), 0),
          'moves_out', coalesce((select sum(f.amount) from f where f.desk_id = k.id and f.cancelled_at is null and f.direction = 'out' and f.internal), 0),
          'ops', (select count(*) from f where f.desk_id = k.id and f.cancelled_at is null),
          'last_op_at', (select max(x.op_at) from public.cash_ops x where x.desk_id = k.id and x.cancelled_at is null),
          'is_main', k.is_main,
          'unchecked', (select count(*) from public.cash_ops u where u.desk_id = k.id and u.auto and u.checked_at is null and u.cancelled_at is null),
          'pending_n', (select count(*) from public.cash_handovers h join public.cash_points pt on pt.id = h.point_id where pt.desk_id = k.id and h.cash_op_id is null and h.cancelled_at is null),
          'pending_sum', (select coalesce(sum(h.amount), 0) from public.cash_handovers h join public.cash_points pt on pt.id = h.point_id where pt.desk_id = k.id and h.cash_op_id is null and h.cancelled_at is null))
        order by k.active desc, co.name nulls last, k.name)
        from public.cash_desks k left join public.bank_companies co on co.id = k.company_id
        where ((v_desk is null and app_private.desk_ok(k.id)) or k.id = v_desk) and (cardinality(v_desks) = 0 or k.id = any(v_desks)) and (k.active or exists (select 1 from f where f.desk_id = k.id))), '[]'::json),
      'companies', coalesce((select json_agg(json_build_object('id', c.id, 'name', c.name) order by c.name) from public.bank_companies c), '[]'::json),
      'totals', (select json_build_object(
                   'income', coalesce(sum(f.amount) filter (where f.direction = 'in' and not f.internal), 0),
                   'expense', coalesce(sum(f.amount) filter (where f.direction = 'out' and not f.internal), 0),
                   'moves_in', coalesce(sum(f.amount) filter (where f.direction = 'in' and f.internal), 0),
                   'moves_out', coalesce(sum(f.amount) filter (where f.direction = 'out' and f.internal), 0),
                   'count', count(*))
                 from f where f.cancelled_at is null),
      'rows', coalesce((select json_agg((to_jsonb(r) - 'onec' - 'bank_osnd') || jsonb_build_object(
          'bank_card', app_private.cash_card(r.bank_osnd),
          'cp_del', exists (select 1 from public.cash_ops o3 join public.onec_raw r3
             on r3.meta in ('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер') and r3.id = o3.onec_id
             where o3.id = r.id and o3.onec_id is not null and app_private.onec_cp_del(r3.data->>'Контрагент')),
          'handed', (select sum(h.amount) from public.cash_handovers h where h.cash_op_id = r.id and h.cancelled_at is null),
          'handed_n', (select count(*) from public.cash_handovers h where h.cash_op_id = r.id and h.cancelled_at is null),
          'advance', case when r.kind = 'accountable' then (select jsonb_agg(jsonb_build_object('id', l.id, 'item', l.item_id, 'item_name', i.name_ru, 'amount', l.amount, 'note', l.note, 'at', l.report_at) order by l.id)
             from public.cash_advance_lines l join public.expense_items i on i.id = l.item_id where l.op_id = r.id and l.cancelled_at is null) end,
          'advance_sum', case when r.kind = 'accountable' then coalesce((select sum(l.amount) from public.cash_advance_lines l where l.op_id = r.id and l.cancelled_at is null), 0) end,
          'signs', (select jsonb_agg(jsonb_build_object('role', s.role, 'at', s.signed_at, 'by', s.signed_by_name) order by s.role) from public.cash_op_signatures s where s.op_id = r.id and s.voided_at is null),
          'contract', (select jsonb_build_object('code', c1.code, 'name', c1.name) from public.onec_contracts c1 where c1.code_1c = r.contract_1c),
          'pays', (select jsonb_agg(jsonb_build_object('kind', split_part(e->>'doc', ':', 1), 'no', r2.data->>'Номер', 'at', r2.data->>'Дата',
              'sum', (e->>'sum')::numeric, 'item', e->>'item') order by e->>'doc')
             from jsonb_array_elements(coalesce(r.onec->'pays', '[]'::jsonb)) e
             left join public.onec_raw r2 on r2.meta = split_part(e->>'doc', ':', 1) and r2.id = split_part(e->>'doc', ':', 2)))
        order by r.op_at desc, r.id desc) from (select * from f order by f.op_at desc, f.id desc limit 500) r), '[]'::json)));
end $function$;
revoke all on function app_private.cash_journal(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.cash_journal(jsonb) to authenticated;
grant execute on function app_private.cash_journal(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.cash_op_cancel(p_id bigint, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o public.cash_ops; v_why text := nullif(left(btrim(coalesce(p_reason, '')), 300), '');
begin
  if not app_private.has_section('cash') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into o from public.cash_ops where id = p_id for update;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  if not app_private.desk_ok(o.desk_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if o.cancelled_at is not null then return; end if;
  if o.spend_request_id is not null then raise exception using errcode = '22023', message = 'linked'; end if;
  update public.cash_ops set cancelled_at = now(), cancelled_by_name = app_private.my_name(), cancel_reason = v_why, updated_at = now()
  where (id = p_id or (o.pair_id is not null and id = o.pair_id)) and cancelled_at is null;
end $function$;
revoke all on function app_private.cash_op_cancel(bigint,text) from public, anon, authenticated, service_role;
grant execute on function app_private.cash_op_cancel(bigint,text) to authenticated;
grant execute on function app_private.cash_op_cancel(bigint,text) to postgres;
CREATE OR REPLACE FUNCTION app_private.cash_op_check(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o public.cash_ops;
begin
  select * into o from public.cash_ops where id = nullif(p->>'id', '')::bigint;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  if not app_private.has_section('cash') or not app_private.desk_ok(o.desk_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not o.auto then raise exception using errcode = '22023', message = 'not_auto'; end if;
  update public.cash_ops set checked_at = case when coalesce((p->>'undo')::boolean, false) then null else now() end,
    checked_by_name = case when coalesce((p->>'undo')::boolean, false) then null else app_private.my_name() end
  where id = o.id returning * into o;
  return json_build_object('id', o.id, 'checked_at', o.checked_at, 'checked_by_name', o.checked_by_name);
end $function$;
revoke all on function app_private.cash_op_check(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.cash_op_check(jsonb) to authenticated;
grant execute on function app_private.cash_op_check(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.cash_op_photo(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_op bigint := nullif(p->>'op', '')::bigint; v_del bigint := nullif(p->>'del', '')::bigint; v_img text := p->>'image';
  o public.cash_ops; v_id bigint; v_at timestamptz; v_n int;
begin
  if not app_private.has_section('cash') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_del is not null then
    select op_id into v_op from public.cash_op_photos where id = v_del and voided_at is null;
    if v_op is null then raise exception using errcode = '22023', message = 'not_found'; end if;
  end if;
  select * into o from public.cash_ops where id = v_op;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  if not app_private.desk_ok(o.desk_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if o.cancelled_at is not null then raise exception using errcode = '22023', message = 'cancelled'; end if;
  if v_del is not null then
    update public.cash_op_photos set voided_at = now(), voided_by_name = app_private.my_name() where id = v_del;
    return json_build_object('deleted', v_del);
  end if;
  if v_img is null or v_img !~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$' or length(v_img) > 700000 then
    raise exception using errcode = '22023', message = 'bad_image';
  end if;
  select count(*) into v_n from public.cash_op_photos where op_id = v_op and voided_at is null;
  if v_n >= 5 then raise exception using errcode = '22023', message = 'too_many_photos'; end if;
  insert into public.cash_op_photos (op_id, image, added_by_name) values (v_op, v_img, app_private.my_name()) returning id, added_at into v_id, v_at;
  return json_build_object('id', v_id, 'at', v_at, 'by', app_private.my_name());
end $function$;
revoke all on function app_private.cash_op_photo(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.cash_op_photo(jsonb) to authenticated;
grant execute on function app_private.cash_op_photo(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.cash_op_photos(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_ops bigint[] := coalesce((select array_agg(x::bigint) from jsonb_array_elements_text(case when jsonb_typeof(p->'ops') = 'array' then p->'ops' else '[]'::jsonb end) x), '{}');
begin
  if not app_private.has_section('cash') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if cardinality(v_ops) > 50 then raise exception using errcode = '22023', message = 'too_many'; end if;
  return coalesce((select json_agg(json_build_object('id', f.id, 'op', f.op_id, 'image', f.image, 'at', f.added_at, 'by', f.added_by_name) order by f.op_id, f.id)
    from public.cash_op_photos f join public.cash_ops o on o.id = f.op_id
    where f.op_id = any(v_ops) and f.voided_at is null and app_private.desk_ok(o.desk_id)), '[]'::json);
end $function$;
revoke all on function app_private.cash_op_photos(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.cash_op_photos(jsonb) to authenticated;
grant execute on function app_private.cash_op_photos(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.cash_op_save(p jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id bigint := nullif(p->>'id', '')::bigint;
  v_desk uuid := nullif(p->>'desk_id', '')::uuid;
  v_at timestamptz := coalesce(nullif(p->>'op_at', '')::timestamptz, now());
  v_dir text := p->>'direction';
  v_kind text := nullif(p->>'kind', '');
  v_amt numeric := round(nullif(p->>'amount', '')::numeric, 2);
  v_cp bigint := nullif(p->>'counterparty_id', '')::bigint;
  v_cpn text := nullif(btrim(coalesce(p->>'counterparty_name', '')), '');
  v_co uuid := nullif(nullif(p->>'company_id', ''), 'none')::uuid;
  v_pur text := btrim(coalesce(p->>'purpose', ''));
  o public.cash_ops;
  v_bacc text := nullif(btrim(coalesce(p->>'bank_account', '')), '');
begin
  if not app_private.has_section('cash') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not app_private.desk_ok(v_desk) or (v_id is not null and not app_private.desk_ok((select x.desk_id from public.cash_ops x where x.id = v_id))) then
    raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_dir is null or v_dir not in ('in', 'out') then raise exception using errcode = '22023', message = 'bad_direction'; end if;
  if v_kind is null then v_kind := case when v_dir = 'in' then 'other_in' else 'other_out' end; end if;
  if v_kind in ('from_desk', 'to_desk') then raise exception using errcode = '22023', message = 'use_transfer'; end if;
  if not ((v_dir = 'in' and v_kind in ('buyer','retail','accountable_return','supplier_return','from_bank','loan_in','loan_return','other_in'))
       or (v_dir = 'out' and v_kind in ('supplier','buyer_refund','accountable','salary','to_bank','loan_out','other_out'))) then
    raise exception using errcode = '22023', message = 'bad_kind'; end if;
  if v_amt is null or v_amt <= 0 or v_amt >= 1e12 then raise exception using errcode = '22023', message = 'bad_amount'; end if;
  if v_at > now() + interval '1 day' or v_at < '2020-01-01' then raise exception using errcode = '22023', message = 'bad_time'; end if;
  if length(v_pur) > 500 or length(coalesce(v_cpn, '')) > 200 then raise exception using errcode = '22023', message = 'too_long'; end if;
  if v_cp is not null and not exists (select 1 from public.counterparties where id = v_cp) then raise exception using errcode = '22023', message = 'bad_counterparty'; end if;
  if v_co is not null and not exists (select 1 from public.bank_companies where id = v_co) then raise exception using errcode = '22023', message = 'bad_company'; end if;
  if v_cp is not null then v_cpn := (select name from public.counterparties where id = v_cp); end if;
  if v_kind in ('accountable', 'accountable_return') and v_cp is null then raise exception using errcode = '22023', message = 'need_person'; end if;
  if v_kind not in ('from_bank', 'to_bank') then v_bacc := null; end if;
  if v_bacc is not null and not exists (select 1 from public.bank_connections b where b.account = v_bacc and (v_co is null or b.company_id = v_co)) then
    raise exception using errcode = '22023', message = 'bad_account'; end if;
  if v_id is null then
    if not exists (select 1 from public.cash_desks where id = v_desk and active) then raise exception using errcode = '22023', message = 'bad_desk'; end if;
    insert into public.cash_ops (desk_id, op_at, direction, kind, amount, counterparty_id, counterparty_name, company_id, purpose, entered_by_name, bank_account)
    values (v_desk, v_at, v_dir, v_kind, v_amt, v_cp, v_cpn, v_co, v_pur, app_private.my_name(), v_bacc) returning id into v_id;
  else
    select * into o from public.cash_ops where id = v_id for update;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
    if o.cancelled_at is not null then raise exception using errcode = '22023', message = 'cancelled'; end if;
    if o.pair_id is not null then raise exception using errcode = '22023', message = 'use_transfer'; end if;
    if o.bank_tx_id is not null and o.doc_no is null then raise exception using errcode = '22023', message = 'bank_line'; end if;
    if o.spend_request_id is not null and (o.amount <> v_amt or o.direction <> v_dir) then
      raise exception using errcode = '22023', message = 'linked'; end if;
    update public.cash_ops set op_at = v_at, direction = v_dir, kind = v_kind, amount = v_amt, counterparty_id = v_cp, counterparty_name = v_cpn,
      company_id = v_co, purpose = v_pur, bank_account = v_bacc, bank_tx_id = null, updated_at = now()
    where id = v_id;
  end if;
  if v_kind = 'accountable' and p ? 'advance' then perform app_private.cash_advance_set(v_id, p->'advance', v_at);
  elsif v_kind <> 'accountable' then update public.cash_advance_lines set cancelled_at = now() where op_id = v_id and cancelled_at is null; end if;
  perform app_private.cash_item_set(v_id, v_kind, p);
  perform app_private.cash_bank_match(v_id);
  return v_id;
end $function$;
revoke all on function app_private.cash_op_save(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.cash_op_save(jsonb) to authenticated;
grant execute on function app_private.cash_op_save(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.cash_op_sign(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_op bigint := nullif(p->>'op', '')::bigint; v_role text := p->>'role'; v_img text := p->>'image'; o public.cash_ops; v_id bigint; v_at timestamptz;
begin
  if not app_private.has_section('cash') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into o from public.cash_ops where id = v_op;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  if not app_private.desk_ok(o.desk_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if o.cancelled_at is not null then raise exception using errcode = '22023', message = 'cancelled'; end if;
  if v_role not in ('party', 'cashier') then raise exception using errcode = '22023', message = 'bad_role'; end if;
  if coalesce(p->>'clear', '') = 'true' then
    update public.cash_op_signatures set voided_at = now(), void_reason = 'cleared by ' || coalesce(app_private.my_name(), '') where op_id = v_op and role = v_role and voided_at is null;
    return json_build_object('cleared', true);
  end if;
  if v_img is null or v_img !~ '^data:image/png;base64,[A-Za-z0-9+/=]+$' or length(v_img) > 300000 then raise exception using errcode = '22023', message = 'bad_image'; end if;
  update public.cash_op_signatures set voided_at = now(), void_reason = 'replaced' where op_id = v_op and role = v_role and voided_at is null;
  insert into public.cash_op_signatures (op_id, role, image, signed_by_name) values (v_op, v_role, v_img, app_private.my_name()) returning id, signed_at into v_id, v_at;
  return json_build_object('id', v_id, 'role', v_role, 'at', v_at, 'by', app_private.my_name());
end $function$;
revoke all on function app_private.cash_op_sign(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.cash_op_sign(jsonb) to authenticated;
grant execute on function app_private.cash_op_sign(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.cash_op_signs(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_ops bigint[] := coalesce((select array_agg(x::bigint) from jsonb_array_elements_text(case when jsonb_typeof(p->'ops') = 'array' then p->'ops' else '[]'::jsonb end) x), '{}');
begin
  if not app_private.has_section('cash') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if cardinality(v_ops) > 600 then raise exception using errcode = '22023', message = 'too_many'; end if;
  return coalesce((select json_agg(json_build_object('op', s.op_id, 'role', s.role, 'image', s.image, 'at', s.signed_at, 'by', s.signed_by_name) order by s.op_id, s.role)
    from public.cash_op_signatures s join public.cash_ops o on o.id = s.op_id
    where s.op_id = any(v_ops) and s.voided_at is null and app_private.desk_ok(o.desk_id)), '[]'::json);
end $function$;
revoke all on function app_private.cash_op_signs(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.cash_op_signs(jsonb) to authenticated;
grant execute on function app_private.cash_op_signs(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.cash_people(q text)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v text := btrim(coalesce(q, ''));
begin
  if not (app_private.has_section('cash') or app_private.desk_all()) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return coalesce((select json_agg(json_build_object('id', c.id, 'name', c.name, 'code', c.code, 'person', c.kind = 'person') order by (c.kind = 'person') desc, c.name)
    from (select * from public.counterparties c where (c.kind = 'person' or c.code ~ '^[0-9]{10}$')
            and (v = '' or c.name ilike '%' || v || '%' or c.code like v || '%') order by (c.kind = 'person') desc, c.name limit 20) c), '[]'::json);
end $function$;
revoke all on function app_private.cash_people(text) from public, anon, authenticated, service_role;
grant execute on function app_private.cash_people(text) to authenticated;
grant execute on function app_private.cash_people(text) to postgres;
CREATE OR REPLACE FUNCTION app_private.cash_period(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_from date := nullif(p->>'from', '')::date;
  v_to date := nullif(p->>'to', '')::date;
  t_from timestamptz := case when v_from is not null then v_from::timestamp at time zone 'Europe/Kyiv' end;
  t_to timestamptz := case when v_to is not null then (v_to + 1)::timestamp at time zone 'Europe/Kyiv' end;
begin
  if not app_private.has_section('cash') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return coalesce((select json_agg(r order by r.active desc, r.company nulls last, r.name) from (
    select d.id, d.name, d.currency, d.active, d.company_id, co.name company,
      case when t_from is null then d.balance else app_private.cash_balance(d.id, t_from) end opening,
      app_private.cash_balance(d.id, t_to) closing,
      coalesce(sum(o.amount) filter (where o.direction = 'in' and not app_private.cash_kind_internal(o.kind)), 0) income,
      coalesce(sum(o.amount) filter (where o.direction = 'out' and not app_private.cash_kind_internal(o.kind)), 0) expense,
      coalesce(sum(o.amount) filter (where o.direction = 'in' and app_private.cash_kind_internal(o.kind)), 0) moves_in,
      coalesce(sum(o.amount) filter (where o.direction = 'out' and app_private.cash_kind_internal(o.kind)), 0) moves_out,
      count(o.id) ops, (select count(*) from public.cash_handovers h join public.cash_points pt on pt.id = h.point_id where pt.desk_id = d.id and h.cash_op_id is null and h.cancelled_at is null) pending_n, (select coalesce(sum(h.amount), 0) from public.cash_handovers h join public.cash_points pt on pt.id = h.point_id where pt.desk_id = d.id and h.cash_op_id is null and h.cancelled_at is null) pending_sum,
      (select max(x.op_at) from public.cash_ops x where x.desk_id = d.id and x.cancelled_at is null) last_op_at
    from public.cash_desks d
    left join public.bank_companies co on co.id = d.company_id
    left join public.cash_ops o on o.desk_id = d.id and o.cancelled_at is null
      and (t_from is null or o.op_at >= t_from) and (t_to is null or o.op_at < t_to)
    where app_private.desk_ok(d.id)
    group by d.id, co.name) r), '[]'::json);
end $function$;
revoke all on function app_private.cash_period(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.cash_period(jsonb) to authenticated;
grant execute on function app_private.cash_period(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.cash_point_save(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid := nullif(p->>'id', '')::uuid; v_name text := btrim(coalesce(p->>'name', ''));
  v_desk uuid := nullif(p->>'desk_id', '')::uuid; v_co uuid := nullif(p->>'company_id', '')::uuid; v_act boolean := coalesce((p->>'active')::boolean, true);
begin
  if not app_private.has_section('cash') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_name = '' or length(v_name) > 80 then raise exception using errcode = '22023', message = 'bad_name'; end if;
  if v_desk is not null and not exists (select 1 from public.cash_desks where id = v_desk) then raise exception using errcode = '22023', message = 'bad_desk'; end if;
  if v_co is not null and not exists (select 1 from public.bank_companies where id = v_co) then raise exception using errcode = '22023', message = 'bad_company'; end if;
  if v_id is null then
    insert into public.cash_points (name, desk_id, company_id, active) values (v_name, v_desk, v_co, v_act) returning id into v_id;
    insert into public.counterparties (name, kind, kind_locked, name_locked, point_id, shop_no) values (v_name, 'shop', true, true, v_id, nextval('public.counterparty_shop_no_seq'));
  else
    update public.cash_points set name = v_name, desk_id = v_desk, company_id = v_co, active = v_act where id = v_id;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
    update public.counterparties set name = v_name where point_id = v_id and name is distinct from v_name;
  end if;
  return v_id;
end $function$;
revoke all on function app_private.cash_point_save(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.cash_point_save(jsonb) to authenticated;
grant execute on function app_private.cash_point_save(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.cash_points_list()
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_all boolean := app_private.has_section('cash'); v_my uuid := app_private.my_point();
begin
  if not (v_all or (app_private.has_section('shops') and v_my is not null)) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return json_build_object('mine', v_my, 'all', v_all,
    'desks', coalesce((select json_agg(json_build_object('id', d.id, 'name', d.name) order by d.name) from public.cash_desks d), '[]'::json),
    'points', coalesce((select json_agg(json_build_object('id', p.id, 'name', p.name, 'desk_id', p.desk_id, 'desk', d.name,
      'company_id', p.company_id, 'company', co.name, 'active', p.active, 'terminal', p.terminal, 'city', p.city) order by p.active desc, p.city nulls last, p.name)
    from public.cash_points p left join public.cash_desks d on d.id = p.desk_id left join public.bank_companies co on co.id = p.company_id
    where v_all or p.id = v_my), '[]'::json));
end $function$;
revoke all on function app_private.cash_points_list() from public, anon, authenticated, service_role;
grant execute on function app_private.cash_points_list() to authenticated;
grant execute on function app_private.cash_points_list() to postgres;
CREATE OR REPLACE FUNCTION app_private.cash_transfer_save(p jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id bigint := nullif(p->>'id', '')::bigint;
  v_from uuid := nullif(p->>'from_desk', '')::uuid;
  v_to uuid := nullif(p->>'to_desk', '')::uuid;
  v_at timestamptz := coalesce(nullif(p->>'op_at', '')::timestamptz, now());
  v_amt numeric := round(nullif(p->>'amount', '')::numeric, 2);
  v_pur text := btrim(coalesce(p->>'purpose', ''));
  a public.cash_desks; b public.cash_desks; o public.cash_ops; v_in bigint;
begin
  if not app_private.has_section('cash') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not (app_private.desk_ok(v_from) or app_private.desk_ok(v_to))
     or (v_id is not null and not exists (select 1 from public.cash_ops x where (x.id = v_id or x.pair_id = v_id) and app_private.desk_ok(x.desk_id))) then
    raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_amt is null or v_amt <= 0 or v_amt >= 1e12 then raise exception using errcode = '22023', message = 'bad_amount'; end if;
  if v_at > now() + interval '1 day' or v_at < '2020-01-01' then raise exception using errcode = '22023', message = 'bad_time'; end if;
  if length(v_pur) > 500 then raise exception using errcode = '22023', message = 'too_long'; end if;
  if v_from is null or v_to is null or v_from = v_to then raise exception using errcode = '22023', message = 'same_desk'; end if;
  select * into a from public.cash_desks where id = v_from;
  select * into b from public.cash_desks where id = v_to;
  if a.id is null or b.id is null then raise exception using errcode = '22023', message = 'bad_desk'; end if;
  if a.currency <> b.currency then raise exception using errcode = '22023', message = 'other_currency'; end if;
  if v_id is null then
    if not (a.active and b.active) then raise exception using errcode = '22023', message = 'bad_desk'; end if;
    insert into public.cash_ops (desk_id, op_at, direction, kind, amount, purpose, entered_by_name)
      values (v_from, v_at, 'out', 'to_desk', v_amt, v_pur, app_private.my_name()) returning id into v_id;
    insert into public.cash_ops (desk_id, op_at, direction, kind, amount, purpose, entered_by_name, pair_id)
      values (v_to, v_at, 'in', 'from_desk', v_amt, v_pur, app_private.my_name(), v_id) returning id into v_in;
    update public.cash_ops set pair_id = v_in where id = v_id;
  else
    select * into o from public.cash_ops where id = v_id for update;
    if not found or o.pair_id is null then raise exception using errcode = '22023', message = 'not_found'; end if;
    if o.direction = 'in' then v_id := o.pair_id; select * into o from public.cash_ops where id = v_id for update; end if;
    if o.cancelled_at is not null then raise exception using errcode = '22023', message = 'cancelled'; end if;
    update public.cash_ops set desk_id = v_from, op_at = v_at, amount = v_amt, purpose = v_pur, updated_at = now() where id = v_id;
    update public.cash_ops set desk_id = v_to, op_at = v_at, amount = v_amt, purpose = v_pur, updated_at = now() where id = o.pair_id;
  end if;
  return v_id;
end $function$;
revoke all on function app_private.cash_transfer_save(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.cash_transfer_save(jsonb) to authenticated;
grant execute on function app_private.cash_transfer_save(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.cash_who(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v text := btrim(coalesce(p->>'q', '')); v_only text := nullif(p->>'only', ''); v_like text;
begin
  if not app_private.has_section('cash') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  v_like := '%' || replace(replace(v, '%', ''), '_', '') || '%';
  return coalesce((select json_agg(z) from (
    (select 'cp' t, c.id::text id, c.name, c.code sub from public.counterparties c
      where c.kind <> 'bank' and (v = '' or c.name ilike v_like or c.code like v_like or exists (select 1 from unnest(c.names) n where n ilike v_like))
        and (v_only is null or v_only = 'cp')
        and (v_only <> 'head' or v_only is null or true)
      order by (c.name ilike v || '%') desc, c.last_op desc nulls last limit 15)
    union all
    (select 'cp' t, c.id::text, c.name, c.code from public.counterparties c
      where v_only = 'head' and c.kind <> 'bank' and (v = '' or c.name ilike v_like or c.code like v_like)
        and (exists (select 1 from public.counterparties ch where ch.parent_id = c.id) or v <> '')
      order by (c.name ilike v || '%') desc, c.last_op desc nulls last limit 15)
    union all
    (select 'user', u.user_id::text, u.full_name, null from public.app_users u
      where v_only is null and u.status = 'approved' and coalesce(u.full_name, '') <> '' and (v = '' or u.full_name ilike v_like)
      order by u.full_name limit 10)
    union all
    (select 'point', pt.id::text, pt.name, pt.city from public.cash_points pt
      where v_only is null and pt.active and (v = '' or pt.name ilike v_like or pt.city ilike v_like or pt.terminal like v_like)
      order by pt.city, pt.name limit case when v = '' then 60 else 15 end)
    union all
    (select 'name', null, n.counterparty_name, null from (select distinct o.counterparty_name from public.cash_ops o
       where o.counterparty_id is null and coalesce(o.counterparty_name, '') <> '') n
      where v_only is null and (v = '' or n.counterparty_name ilike v_like) order by 3 limit 10)
  ) z), '[]'::json);
end $function$;
revoke all on function app_private.cash_who(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.cash_who(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.contract_writer()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select exists(select 1 from public.app_users where user_id=auth.uid() and status='active' and (role='owner' or is_accountant) and not coalesce(is_director,false))
 and app_private.has_section('bank') and app_private.has_section('reports')
$function$;
revoke all on function app_private.contract_writer() from public, anon, authenticated, service_role;
grant execute on function app_private.contract_writer() to authenticated;
grant execute on function app_private.contract_writer() to postgres;
CREATE OR REPLACE FUNCTION app_private.cost_assign(p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_src text := p->>'src'; v_item smallint := nullif(p->>'item', '')::smallint; v_rem boolean := coalesce((p->>'remember')::boolean, false);
  v_op bigint; v_cp bigint; t public.bank_transactions; v_key text;
begin
  if v_item is null or not app_private.item_ok(v_item) then raise exception using errcode = '22023', message = 'bad_item'; end if;
  if v_src = 'bank' then
    if not app_private.has_section('bank') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    select * into t from public.bank_transactions where id = (p->>'id')::uuid;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
    insert into public.bank_tx_items (tx_id, item_id, manual, set_by_name) values (t.id, v_item, true, app_private.my_name())
      on conflict (tx_id) do update set item_id = excluded.item_id, manual = true, set_at = now(), set_by_name = excluded.set_by_name;
    v_key := app_private.tx_item_key(t.source_osnd, t.counterparty_id);
    if v_rem and v_key is not null then perform app_private.item_rule_put(v_key, v_item, true); end if;
  elsif v_src = 'cash' then
    v_op := (p->>'id')::bigint;
    if not app_private.has_section('cash') or not app_private.desk_ok((select desk_id from public.cash_ops where id = v_op)) then
      raise exception using errcode = '42501', message = 'not_allowed'; end if;
    update public.cash_ops set item_id = v_item where id = v_op and kind in ('supplier', 'other_out', 'salary') returning counterparty_id into v_cp;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
    if v_rem and v_cp is not null then perform app_private.item_rule_put('cp:' || v_cp, v_item, true); end if;
  else raise exception using errcode = '22023', message = 'bad_item'; end if;
end $function$;
revoke all on function app_private.cost_assign(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.cost_assign(jsonb) to authenticated;
grant execute on function app_private.cost_assign(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.counterparty_save(p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id bigint := (p->>'id')::bigint; v_name text; v_kind text; v_note text; v_parent bigint;
begin
  if not app_private.has_section('bank') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  v_name := btrim(regexp_replace(coalesce(p->>'name', ''), '\s+', ' ', 'g'));
  if length(v_name) < 1 or length(v_name) > 200 then raise exception using errcode = '22023', message = 'bad_name'; end if;
  v_kind := coalesce(p->>'kind', 'external');
  if exists (select 1 from public.counterparties where id = v_id and kind = 'shop') then v_kind := 'shop';
  elsif v_kind not in ('external', 'supplier', 'buyer', 'own', 'bank', 'budget', 'nocode', 'person') then raise exception using errcode = '22023', message = 'bad_kind'; end if;
  v_note := nullif(btrim(coalesce(p->>'note', '')), '');
  if length(v_note) > 1000 then raise exception using errcode = '22023', message = 'bad_note'; end if;
  if p ? 'parent_id' then
    v_parent := nullif(p->>'parent_id', '')::bigint;
    if v_parent is not null then
      if v_parent = v_id or not exists (select 1 from public.counterparties where id = v_parent) then
        raise exception using errcode = '22023', message = 'bad_parent';
      end if;
      -- No loops: the new parent may not sit anywhere below this counterparty.
      if exists (with recursive up(id, depth) as (
                   select v_parent, 0
                   union all
                   select c.parent_id, up.depth + 1 from public.counterparties c join up on c.id = up.id
                   where c.parent_id is not null and up.depth < 50)
                 select 1 from up where id = v_id) then
        raise exception using errcode = '22023', message = 'parent_loop';
      end if;
    end if;
  else
    select c.parent_id into v_parent from public.counterparties c where c.id = v_id;
  end if;
  update public.counterparties set
    name_locked = name_locked or name is distinct from v_name, name = v_name,
    kind_locked = kind_locked or kind is distinct from v_kind, kind = v_kind,
    note = v_note, parent_id = v_parent,
    automated = case when v_kind = 'shop' and p ? 'automated' then coalesce((p->>'automated')::boolean, false) else automated end
  where id = v_id;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  if v_kind = 'shop' then update public.cash_points set name = v_name where id = (select point_id from public.counterparties where id = v_id) and name is distinct from v_name; end if;
end $function$;
revoke all on function app_private.counterparty_save(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.counterparty_save(jsonb) to authenticated;
grant execute on function app_private.counterparty_save(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.cp_set_main(p_cp bigint, p_iban text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_iban text := app_private.cp_iban_norm(p_iban);
begin
  if not (app_private.is_boss() or exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active' and u.is_accountant)) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if v_iban is not null and not exists (select 1 from public.counterparty_accounts where counterparty_id = p_cp and iban = v_iban) then
    raise exception using errcode = '22023', message = 'not_found';
  end if;
  update public.counterparty_accounts set main_manual = false where counterparty_id = p_cp and main_manual and iban is distinct from v_iban;
  if v_iban is not null then
    update public.counterparty_accounts set main_manual = true where counterparty_id = p_cp and iban = v_iban and not main_manual;
  end if;
end $function$;
revoke all on function app_private.cp_set_main(bigint,text) from public, anon, authenticated, service_role;
grant execute on function app_private.cp_set_main(bigint,text) to authenticated;
grant execute on function app_private.cp_set_main(bigint,text) to postgres;
CREATE OR REPLACE FUNCTION app_private.crm_clients(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 uid uuid:=auth.uid(); cp_id bigint; last_id bigint; new_id bigint;
 action text:=coalesce(p->>'action','list');
 begin
 if uid is null or not (app_private.is_owner() or app_private.is_director()) then raise exception 'not_allowed' using errcode='42501';end if;
 if action='count' then
 return (select to_jsonb(count(*)) from (select distinct on(e.cp) e.due from app_private.crm_events e join public.counterparties c on c.id=e.cp where c.kind in ('buyer','external') order by e.cp,e.id desc) q where due<=(now() at time zone 'Europe/Kyiv')::date);
 end if;
 if action='list' then
 return (with paid as (select t.counterparty_id cp,max(app_private.dmy(t.source_dat_od)) paid_on,count(*) payments,sum(t.amount_uah) received
 from public.bank_transactions t where t.direction='C' group by t.counterparty_id)
 select coalesce(jsonb_agg(to_jsonb(q) order by q.paid_on desc nulls last,q.id),'[]'::jsonb) from (
 select c.id,c.name,c.code,c.kind,b.paid_on,b.payments,b.received,e.id rev,e.contact,e.phone,e.next_step,e.due
 from public.counterparties c left join paid b on b.cp=c.id left join lateral
 (select * from app_private.crm_events z where z.cp=c.id order by id desc limit 1)e on true
 where c.kind in ('buyer','external')) q);
 end if;
 cp_id:=(p->>'id')::bigint;
 if not exists(select from public.counterparties c where c.id=cp_id and c.kind in ('buyer','external')) then raise exception 'not_found';end if;
 if action='history' then
 return (select coalesce(jsonb_agg(to_jsonb(h) order by h.id desc),'[]'::jsonb) from (select id,created_at,contact,phone,note,next_step,due from app_private.crm_events where cp=cp_id order by id desc limit 100) h);
 end if;
 if action<>'save' or not app_private.is_owner() then raise exception 'read_only' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended('adonai.crm.'||cp_id,0));
 select max(id) into last_id from app_private.crm_events where cp=cp_id;
 if last_id is distinct from (p->>'rev')::bigint then raise exception 'crm_changed';end if;
 if coalesce(btrim(p->>'note'),'')='' then raise exception 'empty_note';end if;
 insert into app_private.crm_events(cp,author,contact,phone,note,next_step,due)
 values(cp_id,uid,btrim(coalesce(p->>'contact','')),btrim(coalesce(p->>'phone','')),btrim(p->>'note'),btrim(coalesce(p->>'next_step','')),nullif(p->>'due','')::date) returning id into new_id;
 return to_jsonb(new_id);
 end $function$;
revoke all on function app_private.crm_clients(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.crm_clients(jsonb) to authenticated;
grant execute on function app_private.crm_clients(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.desk_all()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active'
    and (u.role = 'owner' or u.is_admin or u.cash_desks is null)) $function$;
revoke all on function app_private.desk_all() from public, anon, authenticated, service_role;
grant execute on function app_private.desk_all() to postgres;
CREATE OR REPLACE FUNCTION app_private.desk_ok(p_desk uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_desk is null or exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active'
    and (u.role = 'owner' or u.is_admin or u.cash_desks is null or p_desk = any(u.cash_desks))) $function$;
revoke all on function app_private.desk_ok(uuid) from public, anon, authenticated, service_role;
grant execute on function app_private.desk_ok(uuid) to postgres;
CREATE OR REPLACE FUNCTION app_private.doc_acc_set(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_tx uuid := nullif(p->>'tx', '')::uuid; v_op bigint := nullif(p->>'op', '')::bigint; v_acc text := p->>'acc';
  t public.bank_transactions; o public.cash_ops; v_before jsonb; v_co uuid; v_bb numeric; v_min numeric; v_at timestamptz;
begin
  if v_acc is null or v_acc not in ('both', 'mgmt') then raise exception using errcode = '22023', message = 'bad_acc'; end if;
  if v_tx is not null then
    if not app_private.has_section('bank') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    select * into t from public.bank_transactions where id = v_tx for update;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
    v_co := (select id from public.bank_companies where tax_id = t.owner_tax_id limit 1);
    v_before := case when app_private.bank_cash_kind(t) is not null then app_private.gl_guard_before(array[v_co]) else '{}'::jsonb end;
    select min_bal into v_bb from app_private.gl_bank_min(t.account);
    update public.bank_transactions set acc = v_acc where id = v_tx;
    perform app_private.gl_guard_after(v_before);
    select m.min_bal, m.min_at into v_min, v_at from app_private.gl_bank_min(t.account) m;
    if v_min < -0.005 and v_min < coalesce(v_bb, 0) - 0.005 then
      raise exception using errcode = 'P0001', message = 'gl_no_bank',
        detail = json_build_object('company', (select name from public.bank_companies where id = v_co), 'account', right(t.account, 4),
          'at', to_char(v_at at time zone 'Europe/Kyiv', 'DD.MM.YYYY HH24:MI'), 'short', round(-v_min, 2))::text;
    end if;
    return app_private.doc_postings(jsonb_build_object('tx', v_tx));
  elsif v_op is not null then
    select * into o from public.cash_ops where id = v_op for update;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
    if not (app_private.has_section('cash') and app_private.desk_ok(o.desk_id)) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    if o.cancelled_at is not null then raise exception using errcode = '22023', message = 'cancelled'; end if;
    if v_acc = 'both' and app_private.op_bux_block(o.desk_id, o.company_id) is not null then raise exception using errcode = '22023', message = app_private.op_bux_block(o.desk_id, o.company_id); end if;
    if v_acc = 'both' and o.company_id is null then raise exception using errcode = '22023', message = 'need_company'; end if;
    v_before := app_private.gl_guard_before(array[o.company_id]);
    update public.cash_ops set acc = v_acc, updated_at = now() where id = v_op;
    perform app_private.gl_guard_after(v_before);
    return app_private.doc_postings(jsonb_build_object('op', v_op));
  end if;
  raise exception using errcode = '22023', message = 'bad_input';
end $function$;
revoke all on function app_private.doc_acc_set(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.doc_acc_set(jsonb) to authenticated;
grant execute on function app_private.doc_acc_set(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.doc_postings(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_tx uuid := nullif(p->>'tx', '')::uuid; v_op bigint := nullif(p->>'op', '')::bigint;
  t public.bank_transactions; o public.cash_ops; v_lines json; v_codes text[]; v_acc text; v_co text; v_fix text;
begin
  if v_tx is not null then
    if not (app_private.has_section('bank') or app_private.has_section('reports')) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    select * into t from public.bank_transactions where id = v_tx;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
    v_acc := t.acc; v_co := (select name from public.bank_companies where tax_id = t.owner_tax_id limit 1);
    select json_agg(json_build_object('dt', l.dt, 'ct', l.ct, 'amount', l.amount, 'note', l.note)), array_agg(l.dt) || array_agg(l.ct)
      into v_lines, v_codes from app_private.gl_tx_lines(t) l;
  elsif v_op is not null then
    select * into o from public.cash_ops where id = v_op;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
    if not (app_private.has_section('cash') and app_private.desk_ok(o.desk_id)) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    v_acc := o.acc; v_co := (select name from public.bank_companies where id = o.company_id); v_fix := app_private.op_bux_block(o.desk_id, o.company_id);
    select json_agg(json_build_object('dt', l.dt, 'ct', l.ct, 'amount', l.amount, 'note', l.note)), array_agg(l.dt) || array_agg(l.ct)
      into v_lines, v_codes from app_private.gl_op_lines(o) l;
  else raise exception using errcode = '22023', message = 'bad_input'; end if;
  return json_build_object('acc', v_acc, 'fixed', v_fix, 'company', v_co, 'lines', coalesce(v_lines, '[]'::json), 'names', app_private.gl_names(coalesce(v_codes, '{}')));
end $function$;
revoke all on function app_private.doc_postings(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.doc_postings(jsonb) to authenticated;
grant execute on function app_private.doc_postings(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.expense_item_add(p jsonb)
 RETURNS smallint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_name text := btrim(coalesce(p->>'name', '')); v_id smallint;
begin
  if not (app_private.has_section('cash') or app_private.has_section('bank') or app_private.has_section('spend') or app_private.has_section('reports')) then
    raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_name = '' or length(v_name) > 80 then raise exception using errcode = '22023', message = 'bad_item'; end if;
  select id into v_id from public.expense_items where lower(name_ru) = lower(v_name);
  if v_id is not null then update public.expense_items set active = true where id = v_id; return v_id; end if;
  insert into public.expense_items (name_ru, name_uk, name_en, sort, active, grp, in_costs)
  values (v_name, v_name, v_name,
          (select coalesce(max(sort) filter (where sort < 990), 0) + 5 from public.expense_items), true, 'Прочие расходы', true)
  returning id into v_id;
  return v_id;
end $function$;
revoke all on function app_private.expense_item_add(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.expense_item_add(jsonb) to authenticated;
grant execute on function app_private.expense_item_add(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.fleet_manage()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select app_private.is_boss() or (app_private.has_section('fleet')
    and not exists (select 1 from public.fleet_drivers d where d.user_id = auth.uid())
    and not coalesce(app_private.is_director(), false)) $function$;
revoke all on function app_private.fleet_manage() from public, anon, authenticated, service_role;
grant execute on function app_private.fleet_manage() to postgres;
grant execute on function app_private.fleet_manage() to public;
CREATE OR REPLACE FUNCTION app_private.fleet_me()
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select d.id from public.fleet_drivers d where d.user_id = auth.uid() and d.active and app_private.has_section('fleet') $function$;
revoke all on function app_private.fleet_me() from public, anon, authenticated, service_role;
grant execute on function app_private.fleet_me() to postgres;
grant execute on function app_private.fleet_me() to public;
CREATE OR REPLACE FUNCTION app_private.gl_rule_set(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active'
      and (u.role = 'owner' or coalesce(u.is_admin, false) or coalesce(u.is_accountant, false))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from public.gl_accounts a where a.code = p->>'acc') then raise exception 'bad_acc' using errcode = 'P0001'; end if;
  update public.gl_rules set acc = p->>'acc', updated_at = now(), updated_by = app_private.my_name() where key = p->>'key';
  if not found then raise exception 'bad_key' using errcode = 'P0001'; end if;
  return app_private.gl_rules_get();
end $function$;
revoke all on function app_private.gl_rule_set(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.gl_rule_set(jsonb) to authenticated;
grant execute on function app_private.gl_rule_set(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.gl_rules_get()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not app_private.has_section('cash') and not app_private.has_section('bank') then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object(
    'rules', (select jsonb_agg(jsonb_build_object('key', r.key, 'acc', r.acc, 'ru', r.name_ru, 'uk', r.name_uk, 'by', r.updated_by, 'at', r.updated_at) order by r.sort) from public.gl_rules r),
    'accounts', (select jsonb_agg(jsonb_build_object('code', a.code, 'ru', a.name_ru, 'uk', a.name_uk, 'en', a.name_en) order by a.sort, a.code) from public.gl_accounts a));
end $function$;
revoke all on function app_private.gl_rules_get() from public, anon, authenticated, service_role;
grant execute on function app_private.gl_rules_get() to authenticated;
grant execute on function app_private.gl_rules_get() to postgres;
CREATE OR REPLACE FUNCTION app_private.gl_seq_restore(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app_private', 'pg_temp'
AS $function$
declare v_from date := nullif(p->>'from', '')::date;
begin
  if not exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active'
      and (u.role = 'owner' or coalesce(u.is_admin, false) or coalesce(u.is_accountant, false))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if (select pos from app_private.gl_state) is not null then raise exception 'seq_busy' using errcode = 'P0001'; end if;
  update app_private.gl_state set pos = '00000000-0000-0000-0000-000000000000', run_from = v_from, run_by = app_private.my_name();
  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, new_data)
  values (auth.uid(), app_private.my_name(), 'system', null, 'gl', 'seq_start', jsonb_build_object('from', to_char(v_from, 'DD.MM.YYYY')));
  return app_private.gl_seq_status();
end $function$;
revoke all on function app_private.gl_seq_restore(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.gl_seq_restore(jsonb) to postgres;
grant execute on function app_private.gl_seq_restore(jsonb) to public;
CREATE OR REPLACE FUNCTION app_private.gl_seq_status()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app_private', 'pg_temp'
AS $function$
  select jsonb_build_object(
    'broken_from', s.seq_from, 'running', s.pos is not null, 'run_from', s.run_from, 'run_by', s.run_by,
    'can', exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active'
                   and (u.role = 'owner' or coalesce(u.is_admin, false) or coalesce(u.is_accountant, false))))
  from app_private.gl_state s;
$function$;
revoke all on function app_private.gl_seq_status() from public, anon, authenticated, service_role;
grant execute on function app_private.gl_seq_status() to postgres;
grant execute on function app_private.gl_seq_status() to public;
CREATE OR REPLACE FUNCTION app_private.handover_list(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_all boolean := app_private.has_section('cash'); v_my uuid := app_private.my_point();
  v_from date := nullif(p->>'from', '')::date; v_to date := nullif(p->>'to', '')::date;
  v_point uuid := nullif(p->>'point', '')::uuid; v_desk uuid := nullif(p->>'desk', '')::uuid; v_st text := nullif(p->>'status', '');
begin
  if not (v_all or (app_private.has_section('shops') and v_my is not null)) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return coalesce((select json_agg(r order by r.day desc, r.id desc) from (
    select h.id, h.point_id, pt.name point, pt.desk_id, d.name desk, h.day, h.amount, h.note, h.entered_at, h.entered_by_name,
      h.cancelled_at, h.cancelled_by_name, h.cancel_reason, h.cash_op_id, o.doc_no op_doc_no, o.op_at op_at, o.amount op_amount,
      (select sum(x.amount) from public.cash_handovers x where x.cash_op_id = h.cash_op_id and x.cancelled_at is null) op_handed
    from public.cash_handovers h
    join public.cash_points pt on pt.id = h.point_id
    left join public.cash_desks d on d.id = pt.desk_id
    left join public.cash_ops o on o.id = h.cash_op_id
    where ((v_all and (pt.desk_id is null or app_private.desk_ok(pt.desk_id))) or h.point_id = v_my)
      and (v_from is null or h.day >= v_from) and (v_to is null or h.day <= v_to)
      and (v_point is null or h.point_id = v_point) and (v_desk is null or pt.desk_id = v_desk)
      and (v_st is null
        or (v_st = 'pending' and h.cash_op_id is null and h.cancelled_at is null)
        or (v_st = 'received' and h.cash_op_id is not null)
        or (v_st = 'diff' and h.cash_op_id is not null and o.amount <> (select sum(x.amount) from public.cash_handovers x where x.cash_op_id = h.cash_op_id and x.cancelled_at is null)))
    order by h.day desc, h.id desc limit 500) r), '[]'::json);
end $function$;
revoke all on function app_private.handover_list(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.handover_list(jsonb) to authenticated;
grant execute on function app_private.handover_list(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.has_section(p text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.app_users u
    where u.user_id = auth.uid() and u.status = 'active' and (u.role = 'owner' or u.is_admin or u.is_director or p = any(u.sections)))
    and app_private.aal_ok() $function$;
revoke all on function app_private.has_section(text) from public, anon, authenticated, service_role;
grant execute on function app_private.has_section(text) to authenticated;
grant execute on function app_private.has_section(text) to postgres;
CREATE OR REPLACE FUNCTION app_private.is_boss()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active' and (u.role = 'owner' or u.is_admin))
    and app_private.aal_ok() $function$;
revoke all on function app_private.is_boss() from public, anon, authenticated, service_role;
grant execute on function app_private.is_boss() to authenticated;
grant execute on function app_private.is_boss() to postgres;
CREATE OR REPLACE FUNCTION app_private.ledger_review(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare f date:=(p->>'from')::date; z date:=(p->>'to')::date; co uuid:=nullif(p->>'company','')::uuid; mode_ text:=p->>'mode';
 ac text:=nullif(p->>'account',''); dr text:=nullif(p->>'dt',''); cr text:=nullif(p->>'ct','');
 off_ int:=greatest(0,(p->>'page')::int)*100; res jsonb; op numeric:=0; see_bank boolean:=app_private.has_section('bank'); see_cash boolean:=app_private.has_section('cash');
begin
 if not coalesce(app_private.has_section('reports'),false) then raise exception 'not_allowed' using errcode='42501';end if;
 if f is null or z is null or z<f or z-f>800 then raise exception 'bad_period';end if;
 if mode_='checks' then
 if not see_bank then raise exception 'not_allowed' using errcode='42501';end if;
 with a as (select l.*,c.name,case when k.account is not null then right(k.account,4) end tail,
 (diffs+missing+gaps+duplicates+unposted>0 or sync_issue or seq_issue) problem
 from app_private.ledger_checks l join public.bank_companies c on c.id=l.company left join public.bank_connections k on k.id=l.connection
 where l.day between f and z and (co is null or l.company=co)),
 b as (select run_at,day,sum(accounts) n,sum(pending) pending,count(*) filter(where problem) errors,
 jsonb_agg(jsonb_build_object('name',name,'tail',tail,'diff',diffs,'missing',missing,'gaps',gaps,'dup',duplicates,'unp',unposted,'sync',sync_issue,'seq',seq_issue) order by name,tail) filter(where problem) issues
 from a group by run_at,day)
 select jsonb_build_object('last',(select max(run_at) from app_private.ledger_checks),'rows',coalesce(jsonb_agg(b order by run_at desc,day desc),'[]')) into res from b;
 elsif mode_='docs' then
 if ac is not null then
 select coalesce(sum((case when dt=ac or ad.parent=ac then amount else 0 end)-(case when ct=ac or ax.parent=ac then amount else 0 end)),0) into op
 from app_private.gl_lines g left join public.gl_accounts ad on ad.code=g.dt left join public.gl_accounts ax on ax.code=g.ct where g.d<f and (co is null or g.company_id=co);end if;
 with legs as (select g.*,coalesce(g.dt=ac or ad.parent=ac,false) isd,coalesce(g.ct=ac or ax.parent=ac,false) isc
 from app_private.gl_lines g left join public.gl_accounts ad on ad.code=g.dt left join public.gl_accounts ax on ax.code=g.ct
 where g.d between f and z and (co is null or g.company_id=co) and (dr is null or g.dt=dr) and (cr is null or g.ct=cr)),
 rows_ as (select *,case when isd then amount else 0 end debit,case when isc then amount else 0 end credit from legs where ac is null or isd or isc),
 page_ as (select *,op+sum(debit-credit) over(order by d,id) running from rows_ order by d,id limit 100 offset off_),
 docs as (select l.d,l.id::text line,l.dt,l.ct,l.amount,l.debit,l.credit,l.running,c.name company,case when l.tx_id is null then 'cash' else 'bank' end src,
 coalesce(t.doc_no::text,o.doc_no::text) num,coalesce(t.source_aut_cntr_nam,o.counterparty_name) who,coalesce(t.source_osnd,o.purpose) purpose
 from page_ l left join public.bank_companies c on c.id=l.company_id left join public.bank_transactions t on t.id=l.tx_id and see_bank
 left join public.cash_ops o on o.id=l.op_id and see_cash and app_private.desk_ok(o.desk_id))
 select jsonb_build_object('opening',op,'n',count(*),'sum',coalesce(sum(amount),0),'debit',coalesce(sum(debit),0),'credit',coalesce(sum(credit),0),'rows',(select coalesce(jsonb_agg(docs order by d,line::bigint),'[]') from docs)) into res from rows_;
 elsif mode_='summary' then
 with m as (select to_char(d,'YYYY-MM') mon,dt,ct,sum(amount) amt,count(*) n from app_private.gl_lines where d between f and z and (co is null or company_id=co) group by 1,2,3)
 select jsonb_build_object('gl',app_private.report_gl(p),'matrix',coalesce(jsonb_agg(m order by mon,dt,ct),'[]'),
 'accounts',(select jsonb_agg(jsonb_build_object('code',code,'parent',parent,'ru',name_ru,'uk',name_uk,'en',name_en,'kind',kind) order by sort,code) from public.gl_accounts),
 'bank',see_bank,'seq',(select jsonb_build_object('broken',seq_from,'busy',pos is not null or dirty) from app_private.gl_state limit 1)) into res from m;
 else raise exception 'bad_mode';end if;
 return res;
end $function$;
revoke all on function app_private.ledger_review(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.ledger_review(jsonb) to authenticated;
grant execute on function app_private.ledger_review(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.milk_camera(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 u uuid:=auth.uid(); a text:=p->>'action'; s app_private.milk_shot; target uuid:=(p->>'id')::uuid; boss boolean:=app_private.is_owner(); viewer boolean:=boss or app_private.is_director(); ts timestamptz:=clock_timestamp(); m jsonb; r bigint;
begin
 if u is null then raise exception 'not_allowed' using errcode='42501';end if;
 if a='access' then return to_jsonb(app_private.milk_can_shoot());end if;
 if a='people' and boss then
 return (select coalesce(jsonb_agg(jsonb_build_object('id',x.user_id,'name',coalesce(nullif(x.full_name,''),x.email),'enabled',coalesce(l.enabled,false))),'[]') from public.app_users x left join app_private.milk_labs l on l.uid=x.user_id where x.status='active' and x.role is distinct from 'owner' and not coalesce(x.is_director,false));end if;
 if a='grant' and boss then
 if not exists(select from public.app_users x where x.user_id=target and x.status='active' and x.role is distinct from 'owner' and not coalesce(x.is_director,false)) then raise exception 'bad_user';end if;
 insert into app_private.milk_labs(uid,enabled) values(target,(p->>'enabled')::boolean) on conflict(uid) do update set enabled=excluded.enabled,changed_at=now();return 'true';end if;
 if a='begin' and app_private.milk_can_shoot() then
 if coalesce(length(btrim(p->>'doc')),0) not between 1 and 100 or coalesce(length(btrim(p->>'who')),0) not between 1 and 180 then raise exception 'invalid_input';end if;
 perform pg_advisory_xact_lock(hashtextextended('shot.'||u,0));
 if (select count(*) from app_private.milk_shot where uid=u and started>ts-interval '10 minutes')>=20 then raise exception 'slow_down';end if;
 insert into app_private.milk_shot(uid,doc,who,fat,kg,code) values(u,btrim(p->>'doc'),btrim(p->>'who'),(p->>'fat')::numeric,(p->>'kg')::numeric,upper(left(gen_random_uuid()::text,5))) returning * into s;
 return jsonb_build_object('id',s.id,'code',s.code,'path',u::text||'/'||s.id::text||'.jpg','day',(ts at time zone 'Europe/Kyiv')::date);end if;
 if a='finish' and app_private.milk_can_shoot() then
 select * into s from app_private.milk_shot where id=target and uid=u for update;
 if not found or s.taken is not null or ts-s.started>interval '3 minutes' or (s.started at time zone 'Europe/Kyiv')::date<>(ts at time zone 'Europe/Kyiv')::date then raise exception 'expired';end if;
 select metadata into m from storage.objects where bucket_id='milk-evidence' and name=u::text||'/'||target::text||'.jpg' and created_at>=s.started;
 if not found or (m->>'mimetype') is distinct from 'image/jpeg' or coalesce((m->>'size')::int,0) not between 1024 and 650000 or coalesce(p->>'hash','') !~ '^[a-f0-9]{64}$' then raise exception 'bad_image';end if;
 if m->>'eTag' is not null and exists(select from storage.objects z join app_private.milk_shot x on z.name=x.uid::text||'/'||x.id::text||'.jpg' where z.bucket_id='milk-evidence' and x.taken is not null and z.metadata->>'eTag'=m->>'eTag') then raise exception 'repeat_photo';end if;
 update app_private.milk_shot set taken=ts,digest=p->>'hash' where id=target;
 return 'true'; end if;
 if a='review' and boss then
 update app_private.milk_shot set checked=ts,reviewer=u,verdict=(p->>'ok')::boolean where id=target and taken is not null and receipt is null and verdict is null and p->>'ok' in ('true','false');
 if not found then raise exception 'changed';end if;return 'true';end if;
 if a='list' and viewer then
 return (select coalesce(jsonb_agg(to_jsonb(q) order by q.taken desc),'[]') from (
 select x.id,x.doc,x.who,x.fat,x.kg,x.code,x.taken,(x.taken at time zone 'Europe/Kyiv')::date as day,x.verdict,x.receipt,x.uid::text||'/'||x.id::text||'.jpg' path,w.full_name author
 from app_private.milk_shot x left join public.app_users w on w.user_id=x.uid where x.taken is not null and (target is null or x.id=target) and (p->>'receipt' is null or x.receipt=(p->>'receipt')::bigint)
 order by x.taken desc limit 50 offset greatest(0,(p->>'offset')::int)) q);end if;
 if a='receive' and boss then
 select * into s from app_private.milk_shot where id=target and verdict is true for update;
 if not found then raise exception 'unverified';end if;
 if s.receipt is not null then return to_jsonb(s.receipt);end if;
 r:=app_private.milk_register(jsonb_build_object('action','save','day',(s.taken at time zone 'Europe/Kyiv')::date,'tab',0,'token',s.id,'doc',s.doc,'confirm',p->>'confirm','fields',(p->'fields')||jsonb_build_object('fat',s.fat,'kg',s.kg,'who',s.who)))::bigint;
 update app_private.milk_shot set receipt=r where id=target;return to_jsonb(r);
 end if;
 raise exception 'not_allowed' using errcode='42501';
end $function$;
revoke all on function app_private.milk_camera(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.milk_camera(jsonb) to authenticated;
grant execute on function app_private.milk_camera(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.milk_can_edit()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select app_private.is_owner() or (app_private.has_section('production') and not app_private.is_director())
$function$;
revoke all on function app_private.milk_can_edit() from public, anon, authenticated, service_role;
grant execute on function app_private.milk_can_edit() to authenticated;
grant execute on function app_private.milk_can_edit() to postgres;
grant execute on function app_private.milk_can_edit() to public;
CREATE OR REPLACE FUNCTION app_private.milk_can_shoot()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
select app_private.is_owner() or exists(select from app_private.milk_labs l join public.app_users u on l.uid=u.user_id where l.uid=auth.uid() and l.enabled and u.status='active' and not coalesce(u.is_director,false))
$function$;
revoke all on function app_private.milk_can_shoot() from public, anon, authenticated, service_role;
grant execute on function app_private.milk_can_shoot() to authenticated;
grant execute on function app_private.milk_can_shoot() to postgres;
CREATE OR REPLACE FUNCTION app_private.milk_check_fn(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app_private'
AS $function$
declare uid uuid := auth.uid(); a text := coalesce(p->>'action','list'); r app_private.milk_check; resp uuid;
begin
  if uid is null or not app_private.has_section('production') then raise exception 'forbidden'; end if;
  if a='count' then
    return jsonb_build_object('open',(select count(*) from app_private.milk_check where status='open'),
      'mine',(select count(*) from app_private.milk_check k left join app_private.recon_eff e on e.contract=k.contract_1c
              where k.status='open' and e.resp=uid));
  elsif a='list' then
    return jsonb_build_object('rows', coalesce((select jsonb_agg(jsonb_build_object(
        'key',k.key,'day',k.day,'partner',k.partner_name,'docs',k.docs,'c_kg',k.c_kg,'c_sum',k.c_sum,
        't_kg',k.t_kg,'t_sum',k.t_sum,'src',k.t_src,'kind',k.kind,'status',k.status,'verdict',k.verdict,'note',k.note,
        'resolved_at',k.resolved_at,'mine',coalesce(e.resp=uid,false),
        'resp',case when app_private.is_owner() then (select u.full_name from public.app_users u where u.user_id=e.resp) end,
        'can',(app_private.milk_can_edit() and (e.resp is null or e.resp=uid or app_private.is_owner())))
        order by (k.status='open') desc, k.day desc, k.partner_name)
      from app_private.milk_check k left join app_private.recon_eff e on e.contract=k.contract_1c
      where k.status<>'gone' and (coalesce((p->>'all')::boolean,false) or k.status='open')), '[]'::jsonb),
      'checked_at',(select max(updated_at) from app_private.milk_check));
  elsif a='resolve' then
    if not app_private.milk_can_edit() then raise exception 'forbidden'; end if;
    select * into r from app_private.milk_check where key=p->>'key' and status='open' for update;
    if not found then raise exception 'not_found'; end if;
    select e.resp into resp from app_private.recon_eff e where e.contract=r.contract_1c;
    if resp is not null and resp<>uid and not app_private.is_owner() then raise exception 'not_responsible'; end if;
    if coalesce(p->>'verdict','') not in ('Верно в один-эс','Верно в таблице','Исправлено') then raise exception 'bad_verdict'; end if;
    if length(btrim(coalesce(p->>'note','')))<3 then raise exception 'note_required'; end if;
    update app_private.milk_check set status='ok', verdict=p->>'verdict', note=btrim(p->>'note'),
      resolved_by=uid, resolved_at=now() where key=r.key;
    return jsonb_build_object('ok',true);
  end if;
  raise exception 'unknown_action';
end $function$;
revoke all on function app_private.milk_check_fn(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.milk_check_fn(jsonb) to authenticated;
grant execute on function app_private.milk_check_fn(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.milk_doc_fn(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid:=auth.uid(); act text:=p->>'action'; q text:=btrim(coalesce(p->>'q','')); d app_private.milk_doc; pr record; ct record;
  l jsonb; tar text; f jsonb; rid bigint; n int:=0; tot numeric:=0; a date; b date; tok uuid:=(p->>'token')::uuid; at timestamptz;
begin
  if uid is null or not app_private.has_section('production') then raise exception 'not_allowed' using errcode='42501'; end if;
  if act='partners' then
    return coalesce((select jsonb_agg(x) from (
      select o.code_1c, o.code, o.name,
        (select coalesce(jsonb_agg(jsonb_build_object('id',c.code_1c,'name',c.name,'kind',c.kind) order by c.kind<>'С поставщиком', c.name),'[]') from public.onec_contracts c where c.partner_1c=o.code_1c and not c.deleted) contracts,
        o.main_contract_1c main
      from public.onec_partners o
      where not o.deleted and (q='' or o.name ilike '%'||q||'%' or o.code like '%'||q||'%')
      order by (exists(select from app_private.milk_doc m where m.partner_1c=o.code_1c)) desc,
               (o.parent_1c in ('5aef12e8-698b-11e7-728a-fcaa14c6f79a','9741269e-1a54-11e8-4d93-fcaa14c6f79a')) desc, o.name
      limit 12) x),'[]');
  end if;
  if act='last' then
    return (select to_jsonb(m)-'author'-'token' || jsonb_build_object('price',(select (e.fields->>'price')::numeric from app_private.milk_entry e where e.doc_id=m.id order by e.id desc limit 1))
      from app_private.milk_doc m where m.partner_1c=p->>'partner' and m.void_at is null order by m.at desc limit 1);
  end if;
  if act='list' then
    a:=coalesce((p->>'a')::date,(now() at time zone 'Europe/Kyiv')::date - 10); b:=coalesce((p->>'b')::date,(now() at time zone 'Europe/Kyiv')::date);
    return coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'no',m.no,'at',m.at,'partner',m.partner_name,'contract',m.contract_name,'tariff',m.tariff,'total',m.total,'void',m.void_note,
        'kg',(select sum((e.fields->>'kg')::numeric) from app_private.milk_entry e where e.doc_id=m.id)) order by m.at desc)
      from app_private.milk_doc m where m.day between a and b and (q='' or m.partner_name ilike '%'||q||'%' or m.no ilike '%'||q||'%')),'[]');
  end if;
  if act='get' then
    select * into d from app_private.milk_doc where id=(p->>'id')::bigint; if not found then raise exception 'not_found'; end if;
    return to_jsonb(d)-'token'||jsonb_build_object('lines',(select coalesce(jsonb_agg(jsonb_build_object('kg',e.cells->5,'fat',e.cells->6,'protein',e.cells->7,'basis',e.cells->13,'price',e.cells->14,'sum',e.cells->15) order by e.id),'[]') from app_private.milk_entry e where e.doc_id=d.id),
      'author_name',(select coalesce(u.full_name,u.email) from public.app_users u where u.user_id=d.author));
  end if;
  if act='void' then
    if not app_private.milk_can_edit() then raise exception 'read_only' using errcode='42501'; end if;
    if coalesce(length(btrim(p->>'reason')),0) not between 1 and 500 then raise exception 'milk_invalid'; end if;
    update app_private.milk_doc set void_at=now(),void_by=uid,void_note=btrim(p->>'reason') where id=(p->>'id')::bigint and void_at is null and (author=uid or app_private.is_owner()) returning id into rid;
    if not found then raise exception 'not_found'; end if;
    update app_private.milk_entry set void_at=now(),void_by=uid,void_note=btrim(p->>'reason') where doc_id=rid and void_at is null;
    return to_jsonb(rid);
  end if;
  if act='save' then
    if not app_private.milk_can_edit() then raise exception 'read_only' using errcode='42501'; end if;
    if tok is null then raise exception 'milk_invalid'; end if;
    select id into rid from app_private.milk_doc where token=tok; if found then return (select jsonb_build_object('id',id,'no',no) from app_private.milk_doc where id=rid); end if;
    at:=(p->>'at')::timestamptz;
    if at is null or at>now()+interval '10 minutes' or at<'2023-01-01' then raise exception 'milk_invalid'; end if;
    select * into pr from public.onec_partners where code_1c=p->>'partner' and not deleted; if not found then raise exception 'milk_partner'; end if;
    select * into ct from public.onec_contracts where code_1c=p->>'contract' and partner_1c=pr.code_1c and not deleted;
    tar:=case p->>'tariff' when 'ЗаБасис' then 'По жиру' when 'ЗаНатуру' then 'За натуру' when 'ЗаЖирБелок' then 'По ж\б' end;
    if tar is null or coalesce(p->>'grade','') not in ('Населення','I сорт','II сорт','Вищий сорт','Екстра') or coalesce(p->>'form','') not in ('Первая','Вторая')
       or jsonb_typeof(p->'lines')<>'array' or jsonb_array_length(p->'lines') not between 1 and 30 or length(coalesce(p->>'comment',''))>500 then raise exception 'milk_invalid'; end if;
    perform pg_advisory_xact_lock(hashtextextended('milk_doc_no',0));
    insert into app_private.milk_doc(no,at,day,partner_1c,partner_name,contract_1c,contract_name,warehouse,tariff,grade,form,comment,author,token)
    values('ПМ-'||lpad(((select count(*) from app_private.milk_doc)+1)::text,6,'0'),at,(at at time zone 'Europe/Kyiv')::date,pr.code_1c,pr.name,ct.code_1c,coalesce(ct.name,''),
      left(coalesce(nullif(btrim(p->>'warehouse'),''),'Білики'),100),p->>'tariff',p->>'grade',p->>'form',btrim(coalesce(p->>'comment','')),uid,tok) returning * into d;
    for l in select * from jsonb_array_elements(p->'lines') loop
      f:=jsonb_build_object('who',pr.name,'grade',d.grade,'form',d.form,'kg',l->>'kg','fat',l->>'fat','protein',l->>'protein','price',l->>'price','tariff',tar,'note',d.comment);
      insert into app_private.milk_entry(tab,day,author,fields,cells,doc,token,doc_id)
      values(0,d.day,uid,f,app_private.milk_calc(0,f),d.no||case when n>0 then '/'||(n+1) else '' end,gen_random_uuid(),d.id);
      n:=n+1;
    end loop;
    update app_private.milk_doc set total=(select round(sum((cells->>15)::numeric),2) from app_private.milk_entry where doc_id=d.id) where id=d.id returning total into tot;
    return jsonb_build_object('id',d.id,'no',d.no,'total',tot);
  end if;
  raise exception 'unknown_action';
end $function$;
revoke all on function app_private.milk_doc_fn(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.milk_doc_fn(jsonb) to authenticated;
grant execute on function app_private.milk_doc_fn(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.milk_register(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid:=auth.uid();act text:=p->>'action'; t int:=(p->>'tab')::int; d date:=(p->>'day')::date; j jsonb; rid bigint; payload jsonb:=p->'fields'; ref text:=btrim(p->>'doc'); tok uuid:=(p->>'token')::uuid; a date; b date; offs int:=greatest(coalesce((p->>'offset')::int,0),0);
begin
 if uid is null or not app_private.has_section('production') then raise exception 'not_allowed' using errcode='42501';end if;
 if act='init' then
 return jsonb_build_object('last',(select max(day) from app_private.milk_source where tab=0),'tabs',(select jsonb_agg(jsonb_build_object('name',title,'id',tab,'n',expected,'gid',source_gid,'ready',verified,'headers',(select jsonb_agg(cells order by rn) from app_private.milk_source s where s.tab=m.tab and rn<=case m.tab when 3 then 2 when 4 then 2 when 6 then 3 else 1 end)) order by tab) from app_private.milk_sheet m),
 'names',(select jsonb_object_agg(x.tab,x.names) from (select tab,jsonb_agg(distinct cells->>(case tab when 1 then 3 when 3 then 9 else 2 end)) names from app_private.milk_source where day is not null and tab<4 group by tab)x));
 end if;
 if act='save' then
 if not app_private.milk_can_edit() then raise exception 'read_only' using errcode='42501';end if;
 if t is null or t not between 0 and 5 or d is null or d> (now() at time zone 'Europe/Kyiv')::date or d<date '2023-01-01' or tok is null or coalesce(ref,'')='' or length(ref)>100 or length(payload::text)>5000 or jsonb_typeof(payload)<>'object' then raise exception 'milk_invalid';end if;
 perform pg_advisory_xact_lock(hashtextextended('milk.'||t||'.'||d,0));
 select id into rid from app_private.milk_entry where token=tok and author=uid and fields=payload and day=d and tab=t and doc=ref;
 if found then return to_jsonb(rid);end if;
 j:=app_private.milk_calc(t,payload);
 if exists(select from app_private.milk_entry where day=d and tab=t and void_at is null and (t>=4 or (lower(doc)=lower(ref) and lower(fields->>'who')=lower(payload->>'who'))))
 or (t>=4 and exists(select from app_private.milk_source where day=d and tab=t and cells->>2 is not null and not (fx?'2'))) then raise exception 'milk_duplicate';end if;
 if coalesce(p->>'confirm','')<>'yes' and (exists(select from app_private.milk_source where day=d and tab=t and (t>=4 or (lower(cells->>(case t when 1 then 3 when 3 then 9 else 2 end))=lower(j->>(case t when 1 then 3 when 3 then 9 else 2 end)) and cells->(case t when 2 then 6 when 3 then 8 else 5 end)=j->(case t when 2 then 6 when 3 then 8 else 5 end)))) or exists(select from app_private.milk_entry where tab=t and day=d and void_at is null and cells=j)) then raise exception 'milk_similar';end if;
 insert into app_private.milk_entry(tab,day,author,fields,cells,doc,token) values(t,d,uid,payload,j,ref,tok) returning id into rid;
 return to_jsonb(rid);
 end if;
 if act='void' then
 if not app_private.milk_can_edit() then raise exception 'read_only' using errcode='42501';end if;
 if coalesce(length(btrim(p->>'reason')),0) not between 1 and 500 then raise exception 'milk_invalid';end if;
 update app_private.milk_entry set void_at=now(),void_by=uid,void_note=btrim(p->>'reason') where id=(p->>'id')::bigint and (author=uid or app_private.is_owner()) and void_at is null returning id into rid;
 if not found then raise exception 'not_found';end if;return to_jsonb(rid);end if;
 if act='page' and t between 0 and 9 then
 a:=(p->>'a')::date;b:=(p->>'b')::date;
 return (with z as (
 select rn as id,day,false as fresh from app_private.milk_source s where tab=t and (a is null or day>=a) and (b is null or day<=b)
 and (coalesce(p->>'flags','')<>'yes' or exists(select from app_private.milk_flags fl where fl.tab=t and fl.rn=s.rn))
 and (coalesce(p->>'q','')='' or strpos(lower(cells::text),lower(p->>'q'))>0)
 union all select id,day,true from app_private.milk_entry where tab=t and (a is null or day>=a) and (b is null or day<=b) and coalesce(p->>'flags','')<>'yes' and (coalesce(p->>'q','')='' or strpos(lower(doc||' '||cells::text),lower(p->>'q'))>0)
 ),pg as (select * from z order by day desc nulls last,fresh desc,id desc limit 50 offset offs)
 select jsonb_build_object('total',(select count(*) from z),'rows',coalesce(jsonb_agg(jsonb_build_object('id',pg.id,'day',pg.day,'fresh',pg.fresh,'doc',e.doc,'void',e.void_note,'note',e.fields->>'note','cells',coalesce(e.cells,s.cells),
 'fx',(select jsonb_object_agg(x.key,m.formulas->(x.value::int)) from jsonb_each_text(s.fx)x),
 'flags',(select jsonb_agg(jsonb_build_array(col,reason,calc)) from app_private.milk_flags fl where fl.tab=t and fl.rn=s.rn)) order by pg.day desc nulls last,pg.fresh desc,pg.id desc),'[]'::jsonb))
 from pg join app_private.milk_sheet m on m.tab=t left join app_private.milk_source s on not pg.fresh and s.rn=pg.id and s.tab=t left join app_private.milk_entry e on pg.fresh and e.id=pg.id);
 end if;
 if act='day' and d is not null then
 return (select coalesce(jsonb_agg(jsonb_build_object('tab',tab,'cells',cells,'day',day,'derived',derived,'fresh',fresh,'nflags',nflags)),'[]'::jsonb) from (
 select tab,cells,day,fx?'2' derived,false fresh,(select count(*) from app_private.milk_flags fl where fl.tab=s.tab and fl.rn=s.rn) nflags from app_private.milk_source s where (day=d and tab<=5) or(day=d+1 and tab in(4,5))
 union all select tab,cells,day,false,true,0 from app_private.milk_entry where void_at is null and (day=d or(day=d+1 and tab in(4,5))))v);
 end if;
 raise exception 'unknown_action';end $function$;
revoke all on function app_private.milk_register(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.milk_register(jsonb) to authenticated;
grant execute on function app_private.milk_register(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.milk_report_fn(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare n jsonb;
begin
  if auth.uid() is null or not app_private.has_section('production') then raise exception 'not_allowed' using errcode='42501'; end if;
  with src as (
    select tab, day, cells from app_private.milk_source where day is not null and day <= (now() at time zone 'Europe/Kyiv')::date and tab in (0,2,3,4)
    union all select tab, day, cells from app_private.milk_entry where void_at is null and tab in (0,2,3)
  ), num as (
    select tab, day, cells,
      case when jsonb_typeof(cells->5)='number' then (cells->>5)::numeric end c5, case when jsonb_typeof(cells->6)='number' then (cells->>6)::numeric end c6,
      case when jsonb_typeof(cells->3)='number' then (cells->>3)::numeric end c3, case when jsonb_typeof(cells->8)='number' then (cells->>8)::numeric end c8,
      case when jsonb_typeof(cells->9)='number' then (cells->>9)::numeric end c9, case when jsonb_typeof(cells->11)='number' then (cells->>11)::numeric end c11,
      case when jsonb_typeof(cells->15)='number' then (cells->>15)::numeric end c15, case when jsonb_typeof(cells->14)='number' then (cells->>14)::numeric end c14,
      case when jsonb_typeof(cells->16)='number' then (cells->>16)::numeric end c16, case when jsonb_typeof(cells->2)='number' then (cells->>2)::numeric end c2
    from src
  ), m as (
    select date_trunc('month',day)::date mo,
      sum(c5) filter (where tab=0) in_kg, sum(c15) filter (where tab=0) in_sum, sum(c9) filter (where tab=0) in_units,
      sum(c6) filter (where tab=2) sold_kg, sum(c14) filter (where tab=2) sold_sum,
      sum(c3) filter (where tab=3) used_kg, sum(c8) filter (where tab=3) out_kg,
      sum(c11) filter (where tab=4) prod_fat, sum(c16) filter (where tab=4) pack_fat,
      count(*) filter (where tab=4) days, count(*) filter (where tab=4 and c2>0) measured
    from num group by 1
  ), pr as (
    select extract(year from day)::int y, btrim(cells->>9) product, sum(c8) kg from num where tab=3 and coalesce(btrim(cells->>9),'')<>'' group by 1,2
  ), sup as (
    select extract(year from day)::int y, btrim(cells->>2) who, sum(c5) kg, sum(c15) money from num where tab=0 and coalesce(btrim(cells->>2),'')<>'' group by 1,2
  )
  select jsonb_build_object(
    'months',(select jsonb_agg(jsonb_build_object('m',mo,'in_kg',round(in_kg),'in_sum',round(in_sum),'fat',round(in_units/nullif(in_kg,0),2),'sold_kg',round(sold_kg),'sold_sum',round(sold_sum),
       'used_kg',round(used_kg),'out_kg',round(out_kg),'loss',round((prod_fat-pack_fat)/nullif(prod_fat,0)*100,2),'loss_units',round(prod_fat-pack_fat),'days',days,'measured',measured) order by mo) from m),
    'products',(select jsonb_agg(jsonb_build_object('y',y,'p',product,'kg',round(kg)) order by y, kg desc) from pr where kg>0),
    'suppliers',(select jsonb_agg(jsonb_build_object('y',y,'w',who,'kg',round(kg),'sum',round(money)) order by y, kg desc) from sup where kg>0),
    'archive_to',(select max(day) from app_private.milk_source where tab=0))
  into n;
  return n;
end $function$;
revoke all on function app_private.milk_report_fn(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.milk_report_fn(jsonb) to authenticated;
grant execute on function app_private.milk_report_fn(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.morning_brief()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_admin boolean;
  v_director boolean;
  v_sections text[];
  v_boss boolean;
  v_all boolean;
  v_bank boolean;
  v_cash boolean;
  v_pay boolean;
  v_reports boolean;
  v_crm boolean;
  v_shops boolean;
  v_today date := (now() at time zone 'Europe/Kyiv')::date;
  v_yesterday date := ((now() at time zone 'Europe/Kyiv')::date - 1);
  v_year int := extract(year from (now() at time zone 'Europe/Kyiv'))::int;

  v_bank_uah numeric := null;
  v_bank_accounts int := 0;
  v_bank_companies int := 0;
  v_other_cur jsonb := '[]'::jsonb;
  v_cash_uah numeric := null;
  v_cash_desks int := 0;

  v_y_in numeric := 0;
  v_y_out numeric := 0;
  v_y_ops int := 0;

  v_last_sync timestamptz := null;
  v_token_problems int := 0;
  v_ledger_at timestamptz := null;
  v_ledger_issues int := 0;

  v_spend_pending_n int := 0;
  v_spend_pending_sum numeric := 0;
  v_spend_approved_n int := 0;
  v_spend_approved_sum numeric := 0;
  v_users_pending_n int := 0;
  v_pw_resets_n int := 0;
  v_cash_unchecked_n int := 0;
  v_handovers_pending_n int := 0;
  v_recon_mismatch_n int := 0;
  v_tax_limits jsonb := '[]'::jsonb;
  v_tasks_my_n int := 0;
  v_fb_unread_n int := 0;
  v_crm_due_n int := 0;
begin
  if v_uid is null then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  select u.role, u.is_admin, u.is_director, u.sections
    into v_role, v_admin, v_director, v_sections
    from public.app_users u
   where u.user_id = v_uid and u.status = 'active';

  if v_role is null then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  v_boss := (v_role = 'owner' or coalesce(v_admin, false));
  v_all := (v_boss or coalesce(v_director, false));
  v_bank := v_all or ('bank' = any(coalesce(v_sections, '{}')));
  v_cash := v_all or ('cash' = any(coalesce(v_sections, '{}')));
  v_pay := v_all or ('payments' = any(coalesce(v_sections, '{}')));
  v_reports := v_all or ('reports' = any(coalesce(v_sections, '{}')));
  v_crm := (v_role = 'owner' or coalesce(v_director, false));
  v_shops := v_all or ('shops' = any(coalesce(v_sections, '{}')));

  if v_bank then
    with latest_bal as (
      select distinct on (c.account)
        c.company_id,
        coalesce(b.currency, 'UAH') as currency,
        coalesce((nullif(b.source_balanceout, ''))::numeric, 0) as bal,
        coalesce(b.source_state, 'a') as st
      from public.bank_connections c
      join public.bank_companies co on co.id = c.company_id and co.active
      left join public.bank_balances b on b.account = c.account
      order by c.account, b.period_end desc nulls last, b.fetched_at desc nulls last
    ),
    active_bal as (
      select * from latest_bal where st = 'a'
    )
    select
      round(coalesce(sum(bal) filter (where currency = 'UAH'), 0), 2),
      count(*)::int,
      count(distinct company_id)::int,
      coalesce(
        (select jsonb_agg(jsonb_build_object('cur', currency, 'amount', round(s, 2)) order by currency)
           from (select currency, sum(bal) as s from active_bal where currency <> 'UAH' group by currency having sum(bal) <> 0) x),
        '[]'::jsonb
      )
      into v_bank_uah, v_bank_accounts, v_bank_companies, v_other_cur
      from active_bal;

    select
      round(coalesce(sum(d.amount) filter (where d.direction = 'C' and coalesce(d.internal_kind, '') not in ('self', 'cash_own') and not d.refund), 0), 2),
      round(coalesce(sum(d.amount) filter (where d.direction = 'D' and coalesce(d.internal_kind, '') not in ('self', 'cash_own')), 0), 2),
      coalesce(sum(d.n) filter (where coalesce(d.internal_kind, '') not in ('self', 'cash_own')), 0)::int
      into v_y_in, v_y_out, v_y_ops
      from public.bank_daily d
     where d.day = v_yesterday;

    select s.last_finished_at into v_last_sync from bank_private.sync_state s where s.id = 1;

    select count(*)::int into v_token_problems
      from public.bank_companies c
     where c.active and c.token_status in ('нужен новый токен', 'нет токена');

    if v_reports then
      select max(l.run_at) into v_ledger_at from app_private.ledger_checks l;
      if v_ledger_at is not null then
        select count(*)::int into v_ledger_issues
          from app_private.ledger_checks l
         where l.run_at = v_ledger_at
           and (l.diffs > 0 or l.missing > 0 or l.gaps > 0 or l.duplicates > 0 or l.unposted > 0 or l.sync_issue or l.seq_issue);
      end if;
    end if;

    with inc as (
      select d.owner_tax_id as code, sum(d.amount) as v
        from public.bank_daily d
       where d.day between make_date(v_year, 1, 1) and v_today
         and d.direction = 'C'
         and coalesce(d.internal_kind, '') not in ('self', 'cash_own')
         and not d.refund
       group by 1
    ),
    lim as (
      select c.id, c.name, c.tax_group, l.limit_uah,
             round(coalesce(i.v, 0), 2) as ytd,
             round(100.0 * coalesce(i.v, 0) / l.limit_uah, 1) as pct,
             round(l.limit_uah - coalesce(i.v, 0), 2) as left_uah
        from public.bank_companies c
        join public.tax_limits l on l.year = v_year and l.grp = c.tax_group and l.limit_uah > 0
        left join inc i on i.code = c.tax_id
       where c.active
         and (100.0 * coalesce(i.v, 0) / l.limit_uah) >= 85.0
       order by pct desc, c.name
       limit 8
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', id, 'name', name, 'grp', tax_group, 'pct', pct, 'ytd', ytd, 'lim', limit_uah, 'left', left_uah
    )), '[]'::jsonb)
      into v_tax_limits
      from lim;

    select count(*)::int into v_recon_mismatch_n
      from public.reconciliation_acts a
     where not a.agreed and a.mismatch_count > 0;
  end if;

  if v_cash then
    select
      round(coalesce(sum(app_private.cash_balance(d.id)) filter (where coalesce(d.currency, 'UAH') = 'UAH'), 0), 2),
      count(*)::int
      into v_cash_uah, v_cash_desks
      from public.cash_desks d
     where d.active and app_private.desk_ok(d.id);

    select count(*)::int into v_cash_unchecked_n
      from public.cash_ops o
     where o.auto and o.checked_at is null and o.cancelled_at is null
       and app_private.desk_ok(o.desk_id);
  end if;

  if v_cash or v_shops then
    select count(*)::int into v_handovers_pending_n
      from public.cash_handovers h
     where h.cash_op_id is null and h.cancelled_at is null;
  end if;

  if v_pay then
    select
      count(*) filter (where status = 'pending')::int,
      round(coalesce(sum(amount) filter (where status = 'pending'), 0), 2),
      count(*) filter (where status = 'approved')::int,
      round(coalesce(sum(amount) filter (where status = 'approved'), 0), 2)
      into v_spend_pending_n, v_spend_pending_sum, v_spend_approved_n, v_spend_approved_sum
      from public.spend_requests
     where status in ('pending', 'approved');
  end if;

  if v_boss then
    select count(*)::int into v_users_pending_n from public.app_users where status = 'pending';
    select count(*)::int into v_pw_resets_n from public.password_reset_requests where status = 'pending';
  end if;

  if v_crm then
    select count(*)::int into v_crm_due_n
      from (
        select distinct on (e.cp) e.due
          from app_private.crm_events e
          join public.counterparties c on c.id = e.cp
         where c.kind in ('buyer', 'external')
         order by e.cp, e.id desc
      ) q
     where q.due <= v_today;
  end if;

  v_tasks_my_n := coalesce(app_private.task_my_open(), 0);
  v_fb_unread_n := coalesce(app_private.feedback_unread(), 0);

  return jsonb_build_object(
    'day', v_today,
    'yesterday', v_yesterday,
    'can', jsonb_build_object(
      'bank', v_bank, 'cash', v_cash, 'pay', v_pay,
      'reports', v_reports, 'boss', v_boss, 'crm', v_crm
    ),
    'liquidity', case when v_bank or v_cash then jsonb_build_object(
      'bank_uah', v_bank_uah,
      'bank_accounts', v_bank_accounts,
      'bank_companies', v_bank_companies,
      'cash_uah', v_cash_uah,
      'cash_desks', v_cash_desks,
      'total_uah', round(coalesce(v_bank_uah, 0) + coalesce(v_cash_uah, 0), 2),
      'other', v_other_cur
    ) else null end,
    'yesterday_flow', case when v_bank then jsonb_build_object(
      'in_uah', v_y_in,
      'out_uah', v_y_out,
      'ops', v_y_ops
    ) else null end,
    'health', case when v_bank then jsonb_build_object(
      'last_sync_at', v_last_sync,
      'token_problems', v_token_problems,
      'ledger_at', v_ledger_at,
      'ledger_issues', v_ledger_issues
    ) else null end,
    'attention', jsonb_build_object(
      'spend_pending_n', v_spend_pending_n,
      'spend_pending_sum', v_spend_pending_sum,
      'spend_approved_n', v_spend_approved_n,
      'spend_approved_sum', v_spend_approved_sum,
      'users_pending_n', v_users_pending_n,
      'pw_resets_n', v_pw_resets_n,
      'token_problems', v_token_problems,
      'ledger_issues', v_ledger_issues,
      'cash_unchecked_n', v_cash_unchecked_n,
      'handovers_pending_n', v_handovers_pending_n,
      'recon_mismatch_n', v_recon_mismatch_n,
      'tasks_my_n', v_tasks_my_n,
      'feedback_unread_n', v_fb_unread_n,
      'crm_due_n', v_crm_due_n,
      'tax_limits', v_tax_limits
    )
  );
end $function$;
revoke all on function app_private.morning_brief() from public, anon, authenticated, service_role;
grant execute on function app_private.morning_brief() to authenticated;
grant execute on function app_private.morning_brief() to postgres;
CREATE OR REPLACE FUNCTION app_private.my_access()
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when u.status = 'active' and app_private.aal_ok() then json_build_object('role', u.role, 'admin', u.is_admin,
    'accountant', u.is_accountant,
    'director', (u.is_director and u.role is distinct from 'owner'),
    'journal', (u.role = 'owner' or u.is_admin or u.journal_all or u.is_director),
    'sections', s.secs,
    'title', u.site_title,
    'home', h.blocks,
    'charts', coalesce(h.charts, app_private.home_default_charts(s.secs, u.role = 'owner' or u.is_admin or u.is_accountant or u.is_director)),
    'charts_default', h.charts is null,
    'agent', app_private.my_agent()) end
  from public.app_users u
  cross join lateral (select case when u.role = 'owner' or u.is_admin or u.is_director then app_private.all_sections() else u.sections end secs) s
  left join public.user_home h on h.user_id = u.user_id
  where u.user_id = auth.uid() $function$;
revoke all on function app_private.my_access() from public, anon, authenticated, service_role;
grant execute on function app_private.my_access() to authenticated;
grant execute on function app_private.my_access() to postgres;
CREATE OR REPLACE FUNCTION app_private.person_can_edit()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select app_private.is_boss() or app_private.has_section('bank')
    or exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active' and u.is_accountant) $function$;
revoke all on function app_private.person_can_edit() from public, anon, authenticated, service_role;
grant execute on function app_private.person_can_edit() to postgres;
grant execute on function app_private.person_can_edit() to public;
CREATE OR REPLACE FUNCTION app_private.pos_name_set(p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id bigint := (p->>'id')::bigint; v_pt uuid := nullif(p->>'point', '')::uuid; v_term text := upper(nullif(btrim(coalesce(p->>'terminal', '')), '')); v_tid uuid;
begin
  if not (app_private.has_section('cash') or app_private.has_section('bank')) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_pt is not null and not exists (select 1 from public.cash_points where id = v_pt) then raise exception using errcode = '22023', message = 'bad_point'; end if;
  if v_term is not null then
    if v_term !~ '^[A-Z0-9]{4,20}$' then raise exception using errcode = '22023', message = 'bad_terminal'; end if;
    select id into v_tid from public.pos_terminals where terminal = v_term;
    if v_tid is null then insert into public.pos_terminals (terminal, point_id) values (v_term, v_pt) returning id into v_tid;
    elsif v_pt is not null then update public.pos_terminals set point_id = v_pt, updated_at = now() where id = v_tid; end if;
  end if;
  update public.pos_bank_names set terminal_id = coalesce(v_tid, terminal_id), point_id = case when coalesce(v_tid, terminal_id) is null then v_pt end,
    updated_at = now(), set_by_name = app_private.my_name() where id = v_id;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  if v_tid is null and v_pt is not null then
    update public.pos_terminals set point_id = v_pt, updated_at = now() where id = (select terminal_id from public.pos_bank_names where id = v_id);
  end if;
end $function$;
revoke all on function app_private.pos_name_set(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.pos_name_set(jsonb) to authenticated;
grant execute on function app_private.pos_name_set(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.pos_terminal_save(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid := nullif(p->>'id', '')::uuid; v_term text := upper(btrim(coalesce(p->>'terminal', '')));
  v_pt uuid := nullif(p->>'point', '')::uuid; v_note text := nullif(btrim(coalesce(p->>'note', '')), '');
  v_act boolean := coalesce((p->>'active')::boolean, true);
begin
  if not app_private.has_section('cash') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_term !~ '^[A-Z0-9]{4,20}$' then raise exception using errcode = '22023', message = 'bad_terminal'; end if;
  if v_pt is not null and not exists (select 1 from public.cash_points where id = v_pt) then raise exception using errcode = '22023', message = 'bad_point'; end if;
  if length(v_note) > 200 then raise exception using errcode = '22023', message = 'too_long'; end if;
  if exists (select 1 from public.pos_terminals where terminal = v_term and id is distinct from v_id) then raise exception using errcode = '22023', message = 'terminal_exists'; end if;
  if v_id is null then
    insert into public.pos_terminals (terminal, point_id, note, active) values (v_term, v_pt, v_note, v_act) returning id into v_id;
  else
    update public.pos_terminals set terminal = v_term, point_id = v_pt, note = v_note, active = v_act, updated_at = now() where id = v_id;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  end if;
  return v_id;
end $function$;
revoke all on function app_private.pos_terminal_save(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.pos_terminal_save(jsonb) to authenticated;
grant execute on function app_private.pos_terminal_save(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.pos_terminals_list()
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not (app_private.has_section('cash') or app_private.has_section('bank')) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return json_build_object(
    'terminals', coalesce((select json_agg(json_build_object('id', t.id, 'terminal', t.terminal, 'point_id', t.point_id, 'point', p.name, 'city', p.city,
        'note', t.note, 'active', t.active,
        'names', coalesce((select json_agg(n.bank_name order by n.bank_name) from public.pos_bank_names n where n.terminal_id = t.id), '[]'::json))
      order by t.active desc, p.city nulls last, p.name nulls last, t.terminal)
      from public.pos_terminals t left join public.cash_points p on p.id = t.point_id), '[]'::json),
    'names', coalesce((select json_agg(json_build_object('id', n.id, 'bank_name', n.bank_name, 'point_id', n.point_id, 'point', p.name) order by n.bank_name)
      from public.pos_bank_names n left join public.cash_points p on p.id = n.point_id where n.terminal_id is null), '[]'::json));
end $function$;
revoke all on function app_private.pos_terminals_list() from public, anon, authenticated, service_role;
grant execute on function app_private.pos_terminals_list() to authenticated;
grant execute on function app_private.pos_terminals_list() to postgres;
CREATE OR REPLACE FUNCTION app_private.receipts_ok()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select app_private.has_section('stock') or app_private.has_section('cash') or app_private.has_section('bank')
      or app_private.has_section('payments') or app_private.has_section('reports') or app_private.has_section('production')
$function$;
revoke all on function app_private.receipts_ok() from public, anon, authenticated, service_role;
grant execute on function app_private.receipts_ok() to postgres;
grant execute on function app_private.receipts_ok() to public;
CREATE OR REPLACE FUNCTION app_private.report_accountable(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_from date := nullif(p->>'from', '')::date;
  v_to date := nullif(p->>'to', '')::date;
  v_person bigint := nullif(p->>'person', '')::bigint;
  t_from timestamptz; t_to timestamptz;
begin
  if not app_private.has_section('reports') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  t_from := coalesce(v_from, date '2020-01-01')::timestamp at time zone 'Europe/Kyiv';
  t_to := case when v_to is not null then (v_to + 1)::timestamp at time zone 'Europe/Kyiv' else now() + interval '1 day' end;
  return (with ev as (
      select o.counterparty_id person, o.op_at at, o.amount issued, 0::numeric reported, 0::numeric returned
        from public.cash_ops o where o.kind = 'accountable' and o.cancelled_at is null and o.counterparty_id is not null
      union all
      select o.counterparty_id, l.report_at, 0, l.amount, 0
        from public.cash_advance_lines l join public.cash_ops o on o.id = l.op_id
        where l.cancelled_at is null and o.cancelled_at is null and o.counterparty_id is not null
      union all
      select o.counterparty_id, o.op_at, 0, 0, o.amount
        from public.cash_ops o where o.kind = 'accountable_return' and o.cancelled_at is null and o.counterparty_id is not null
    ), agg as (
      select e.person,
        sum(e.issued - e.reported - e.returned) filter (where e.at < t_from) opening,
        coalesce(sum(e.issued) filter (where e.at >= t_from and e.at < t_to), 0) issued,
        coalesce(sum(e.reported) filter (where e.at >= t_from and e.at < t_to), 0) reported,
        coalesce(sum(e.returned) filter (where e.at >= t_from and e.at < t_to), 0) returned,
        sum(e.issued - e.reported - e.returned) filter (where e.at < t_to) closing
      from ev e group by e.person
    )
    select json_build_object(
      'people', coalesce((select json_agg(json_build_object('id', a.person, 'name', c.name, 'code', c.code,
            'opening', coalesce(a.opening, 0), 'issued', a.issued, 'reported', a.reported, 'returned', a.returned, 'closing', coalesce(a.closing, 0))
          order by coalesce(a.closing, 0) desc, c.name)
        from agg a join public.counterparties c on c.id = a.person
        where coalesce(a.opening, 0) <> 0 or a.issued <> 0 or a.reported <> 0 or a.returned <> 0 or coalesce(a.closing, 0) <> 0), '[]'::json),
      'docs', case when v_person is not null then coalesce((select json_agg(d order by d.at desc, d.id desc) from (
          select o.id, o.doc_no, o.op_at at, o.direction, o.kind, o.amount, k.name desk, o.purpose,
            case when o.kind = 'accountable' then coalesce((select sum(l.amount) from public.cash_advance_lines l where l.op_id = o.id and l.cancelled_at is null), 0) end advance_sum,
            case when o.kind = 'accountable' then (select json_agg(json_build_object('item_name', i.name_ru, 'amount', l.amount, 'note', l.note, 'at', l.report_at) order by l.id)
              from public.cash_advance_lines l join public.expense_items i on i.id = l.item_id where l.op_id = o.id and l.cancelled_at is null) end advance
          from public.cash_ops o join public.cash_desks k on k.id = o.desk_id
          where o.counterparty_id = v_person and o.kind in ('accountable', 'accountable_return') and o.cancelled_at is null
            and o.op_at >= t_from and o.op_at < t_to
          order by o.op_at desc limit 300) d), '[]'::json) end));
end $function$;
revoke all on function app_private.report_accountable(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.report_accountable(jsonb) to authenticated;
grant execute on function app_private.report_accountable(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.report_costs(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_from date := coalesce(nullif(p->>'from', '')::date, date_trunc('year', now() at time zone 'Europe/Kyiv')::date);
  v_to date := coalesce(nullif(p->>'to', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  v_co uuid := nullif(p->>'company', '')::uuid; v_desk uuid := nullif(p->>'desk', '')::uuid;
  v_k text := nullif(p->>'item', ''); v_mon text := nullif(p->>'month', ''); v_acc text := nullif(p->>'acc', '');
begin
  if not app_private.has_section('reports') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_to < v_from or v_to - v_from > 800 then raise exception using errcode = '22023', message = 'bad_period'; end if;
  create temp table if not exists rc_docs (src text, id text, op_id bigint, desk_id uuid, account text, d date, at timestamptz, doc text, who text,
    company text, place text, purpose text, amount numeric, item_id smallint, counterparty_id bigint) on commit drop;
  truncate pg_temp.rc_docs;
  if v_desk is null then
    insert into pg_temp.rc_docs
    select 'bank', t.id::text, null, null, t.account, x.d, (x.d + time '12:00') at time zone 'Europe/Kyiv', t.source_num_doc, t.source_aut_cntr_nam,
      co.name, null, t.source_osnd, coalesce(t.amount_uah, t.amount), coalesce(bi.item_id, (select r.item_id from public.item_rules r where r.key = app_private.tx_item_key(t.source_osnd, t.counterparty_id))), t.counterparty_id
    from public.bank_transactions t
    cross join lateral (select app_private.dmy(t.source_dat_od) d) x
    left join public.bank_connections c on c.id = t.connection_id
    left join public.bank_companies co on co.id = c.company_id
    left join public.bank_tx_items bi on bi.tx_id = t.id
    where t.direction = 'D' and x.d between v_from and v_to and app_private.bank_cash_kind(t) is null and (substring(t.source_aut_cntr_acc,16,4)='3570' and t.source_aut_cntr_crf='14360570' and t.source_osnd ~* 'ком[іi]с|погашення' and t.currency='UAH' and t.acc='both' and t.direction='D' and t.expense>0 and t.account<>t.source_aut_cntr_acc and t.bank_ref<>'' and exists (select 1 from public.bank_connections bc join public.bank_transactions y on y.connection_id=bc.id and y.account=bc.account where bc.account=t.source_aut_cntr_acc and bc.owner_tax_id=t.owner_tax_id and y.owner_tax_id=t.owner_tax_id and y.source_aut_cntr_acc=t.account and y.direction='C' and y.acc='both' and y.source_osnd=t.source_osnd and y.source_aut_cntr_crf=t.owner_tax_id and y.currency=t.currency and y.income=t.expense and y.source_dat_od=t.source_dat_od and y.bank_ref=t.bank_ref and y.source_num_doc=t.source_num_doc)) is not true and (v_acc is null or t.acc = v_acc)
      and (v_co is null or c.company_id = v_co)
      and not exists (select 1 from public.bank_companies o where o.tax_id = t.source_aut_cntr_crf)
      and not exists (select 1 from public.counterparties k where k.id = t.counterparty_id and k.kind = 'own');
  end if;
  insert into pg_temp.rc_docs
  select 'cash', o.id::text, o.id, o.desk_id, null, (o.op_at at time zone 'Europe/Kyiv')::date, o.op_at, o.doc_no::text,
    coalesce(cp.name, o.counterparty_name), co.name, k.name, o.purpose, o.amount,
    coalesce(o.item_id, r.item_id, case when o.kind = 'salary' then 3 end), o.counterparty_id
  from public.cash_ops o join public.cash_desks k on k.id = o.desk_id
  left join public.counterparties cp on cp.id = o.counterparty_id
  left join public.bank_companies co on co.id = o.company_id
  left join public.item_rules r on r.key = 'cp:' || o.counterparty_id
  where o.direction = 'out' and o.kind in ('supplier', 'other_out', 'salary') and o.cancelled_at is null and (v_acc is null or o.acc = v_acc)
    and (o.op_at at time zone 'Europe/Kyiv')::date between v_from and v_to
    and (v_desk is null or o.desk_id = v_desk) and (v_co is null or o.company_id = v_co) and app_private.desk_ok(o.desk_id);
  insert into pg_temp.rc_docs
  select 'adv', l.id::text, o.id, o.desk_id, null, (l.report_at at time zone 'Europe/Kyiv')::date, l.report_at, o.doc_no::text,
    coalesce(cp.name, o.counterparty_name), co.name, k.name, l.note, l.amount, l.item_id, o.counterparty_id
  from public.cash_advance_lines l join public.cash_ops o on o.id = l.op_id join public.cash_desks k on k.id = o.desk_id
  left join public.counterparties cp on cp.id = o.counterparty_id
  left join public.bank_companies co on co.id = o.company_id
  where l.cancelled_at is null and o.cancelled_at is null and (v_acc is null or o.acc = v_acc) and (l.report_at at time zone 'Europe/Kyiv')::date between v_from and v_to
    and (v_desk is null or o.desk_id = v_desk) and (v_co is null or o.company_id = v_co) and app_private.desk_ok(o.desk_id);

  if v_k is null then
    return json_build_object('from', v_from, 'to', v_to,
      'cells', coalesce((select json_agg(json_build_object('item', item_id, 'mon', mon, 'sum', s, 'n', n))
        from (select item_id, to_char(d, 'YYYY-MM') mon, round(sum(amount), 2) s, count(*) n from pg_temp.rc_docs group by 1, 2) g), '[]'::json),
      'items', coalesce((select json_agg(json_build_object('id', i.id, 'name', i.name_ru, 'grp', i.grp, 'in_costs', i.in_costs, 'active', i.active) order by i.sort, i.id)
        from public.expense_items i), '[]'::json),
      'companies', coalesce((select json_agg(json_build_object('id', c.id, 'name', c.name) order by c.name) from public.bank_companies c where c.active), '[]'::json),
      'desks', coalesce((select json_agg(json_build_object('id', k.id, 'name', k.name) order by k.name) from public.cash_desks k where k.active and app_private.desk_ok(k.id)), '[]'::json));
  end if;
  return coalesce((select json_agg(row_to_json(x) order by x.at desc) from (
      select r.src, r.id, r.op_id, r.desk_id, r.account, r.at, r.doc, r.who, r.company, r.place, r.purpose, r.amount, r.item_id, r.counterparty_id
      from pg_temp.rc_docs r left join public.expense_items i on i.id = r.item_id
      where (v_mon is null or to_char(r.d, 'YYYY-MM') = v_mon)
        and case when v_k = 'all' then coalesce(i.in_costs, true)
                 when v_k = 'none' then r.item_id is null
                 when v_k = 'noncost' then i.in_costs = false
                 when v_k like 'g:%' then i.in_costs and i.grp = substr(v_k, 3)
                 when v_k ~ '^[0-9]+$' then r.item_id = v_k::smallint else false end
      order by r.at desc limit 500) x), '[]'::json);
end $function$;
revoke all on function app_private.report_costs(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.report_costs(jsonb) to authenticated;
grant execute on function app_private.report_costs(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.report_gl(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_from date := coalesce(nullif(p->>'from', '')::date, date_trunc('month', now() at time zone 'Europe/Kyiv')::date);
  v_to date := coalesce(nullif(p->>'to', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  v_co uuid := nullif(p->>'company', '')::uuid; v_rows json;
begin
  if not app_private.has_section('reports') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_to < v_from then raise exception using errcode = '22023', message = 'bad_period'; end if;
  with lines as (
    select g.d, g.dt, g.ct, g.amount from app_private.gl_lines g where (v_co is null or g.company_id = v_co) and g.d <= v_to
  ), legs as (
    select d, dt code, amount dr, 0::numeric cr from lines union all select d, ct, 0, amount from lines
  ), leaf as (
    select g.code, coalesce(a.parent, g.code) top,
      sum(case when d < v_from then dr - cr else 0 end) op, sum(case when d >= v_from then dr else 0 end) td, sum(case when d >= v_from then cr else 0 end) tc
    from legs g left join public.gl_accounts a on a.code = g.code group by g.code, a.parent
  ), allr as (
    select code, top, false is_top, op, td, tc from leaf where code <> top
    union all
    select top, top, true, sum(op), sum(td), sum(tc) from leaf group by top
  )
  select json_agg(json_build_object('code', r.code, 'top', r.top, 'is_top', r.is_top, 'has_sub', exists (select 1 from leaf x where x.top = r.code and x.code <> x.top),
      'uk', a.name_uk, 'ru', a.name_ru, 'en', a.name_en,
      'od', greatest(r.op, 0), 'oc', greatest(-r.op, 0), 'td', r.td, 'tc', r.tc,
      'cd', greatest(r.op + r.td - r.tc, 0), 'cc', greatest(-(r.op + r.td - r.tc), 0))
    order by coalesce(ta.sort, 9999), r.is_top desc, coalesce(a.sort, 9999), r.code)
  into v_rows
  from allr r left join public.gl_accounts a on a.code = r.code left join public.gl_accounts ta on ta.code = r.top;
  return json_build_object('from', v_from, 'to', v_to, 'rows', coalesce(v_rows, '[]'::json),
    'companies', coalesce((select json_agg(json_build_object('id', c.id, 'name', c.name) order by c.name) from public.bank_companies c where c.active), '[]'::json));
end $function$;
revoke all on function app_private.report_gl(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.report_gl(jsonb) to authenticated;
grant execute on function app_private.report_gl(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.report_gl_docs(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_from date := nullif(p->>'from', '')::date; v_to date := nullif(p->>'to', '')::date;
  v_co uuid := nullif(p->>'company', '')::uuid; v_code text := p->>'code';
begin
  if not app_private.has_section('reports') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_code is null or v_from is null or v_to is null then raise exception using errcode = '22023', message = 'bad_input'; end if;
  return coalesce((select json_agg(x order by x.d desc, x.no desc) from (
    select * from (
      select 'bank' src, t.id::text id, app_private.dmy(t.source_dat_od) d, t.doc_no no, t.source_aut_cntr_nam who, c.name company, t.source_osnd purpose, l.dt, l.ct, l.amount,
        t.account, null::uuid desk_id
      from app_private.gl_lines l join public.bank_transactions t on t.id = l.tx_id join public.bank_companies c on c.tax_id = t.owner_tax_id
      where (v_co is null or l.company_id = v_co) and l.d between v_from and v_to
        and (l.dt = v_code or l.ct = v_code or left(l.dt, length(v_code)) = v_code and length(v_code) = 2 or left(l.ct, length(v_code)) = v_code and length(v_code) = 2)
      union all
      select 'cash', o.id::text, (o.op_at at time zone 'Europe/Kyiv')::date, o.doc_no, o.counterparty_name, c.name, o.purpose, l.dt, l.ct, l.amount,
        null, o.desk_id
      from app_private.gl_lines l join public.cash_ops o on o.id = l.op_id left join public.bank_companies c on c.id = o.company_id
      where (v_co is null or l.company_id = v_co) and l.d between v_from and v_to
        and app_private.desk_ok(o.desk_id)
        and (l.dt = v_code or l.ct = v_code or left(l.dt, length(v_code)) = v_code and length(v_code) = 2 or left(l.ct, length(v_code)) = v_code and length(v_code) = 2)
    ) u order by d desc, no desc limit 500) x), '[]'::json);
end $function$;
revoke all on function app_private.report_gl_docs(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.report_gl_docs(jsonb) to authenticated;
grant execute on function app_private.report_gl_docs(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.sales_all()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select app_private.has_section('sales') and app_private.my_agent() is null $function$;
revoke all on function app_private.sales_all() from public, anon, authenticated, service_role;
grant execute on function app_private.sales_all() to postgres;
grant execute on function app_private.sales_all() to public;
CREATE OR REPLACE FUNCTION app_private.sales_manage()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select app_private.is_boss() or (app_private.has_section('sales') and app_private.my_agent() is null
    and not exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.is_director)) $function$;
revoke all on function app_private.sales_manage() from public, anon, authenticated, service_role;
grant execute on function app_private.sales_manage() to postgres;
grant execute on function app_private.sales_manage() to public;
CREATE OR REPLACE FUNCTION app_private.sec_nightly(p_github boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare items jsonb := '[]'; x text; g jsonb; ok boolean; bad boolean := false; n int; prev jsonb;
begin
  select string_agg(c.relname, ', ' order by c.relname) into x from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity;
  items := items || jsonb_build_object('k', 'rls', 'name', 'Все таблицы защищены входом', 'ok', x is null, 'note', coalesce('без защиты: ' || x, 'без входа строки не видны'));
  select string_agg(c.relname, ', ' order by c.relname) into x from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f')
     and (has_table_privilege('anon', c.oid, 'SELECT') or has_table_privilege('anon', c.oid, 'INSERT')
       or has_table_privilege('anon', c.oid, 'UPDATE') or has_table_privilege('anon', c.oid, 'DELETE'));
  items := items || jsonb_build_object('k', 'anon_tables', 'name', 'Без входа таблицы не открываются', 'ok', x is null, 'note', coalesce('открыто без входа: ' || x, 'ни одной'));
  select string_agg(p.proname, ', ' order by p.proname) into x from pg_proc p
   where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'EXECUTE');
  items := items || jsonb_build_object('k', 'anon_fn', 'name', 'Без входа функции не запускаются', 'ok', x is null, 'note', coalesce('доступны без входа: ' || x, 'ни одной'));
  select string_agg(n2.nspname, ', ') into x from pg_namespace n2
   where n2.nspname in ('app_private', 'bank_private', 'adonai_dev', 'vault') and has_schema_privilege('anon', n2.oid, 'USAGE');
  items := items || jsonb_build_object('k', 'anon_schema', 'name', 'Закрытые части базы закрыты', 'ok', x is null, 'note', coalesce('открыто: ' || x, 'закрыты'));
  select string_agg(id, ', ') into x from storage.buckets where public;
  items := items || jsonb_build_object('k', 'buckets', 'name', 'Файлы закрыты', 'ok', x is null, 'note', coalesce('открыты всем: ' || x, (select count(*) from storage.buckets) || ' хранилищ, все закрыты'));
  select count(*) into n from public.app_users where created_at > now() - interval '1 day';
  items := items || jsonb_build_object('k', 'new_users', 'name', 'Новые пользователи за сутки', 'ok', n = 0, 'level', 'yellow',
    'note', case when n = 0 then 'нет' else n || ': ' || (select string_agg(coalesce(nullif(full_name, ''), email), ', ') from public.app_users where created_at > now() - interval '1 day') end);
  select string_agg(coalesce(nullif(full_name, ''), email) || case when role = 'owner' then ' (владелец)' else ' (админ)' end, ', ' order by role desc, full_name) into x
    from public.app_users where status = 'active' and (role = 'owner' or is_admin);
  prev := (select val from app_private.sec_state where key = 'bosses');
  ok := prev is null or prev = to_jsonb(coalesce(x, ''));
  items := items || jsonb_build_object('k', 'bosses', 'name', 'Владелец и администраторы', 'ok', ok, 'note', coalesce(x, 'нет') || case when ok then '' else ' — список изменился' end);
  insert into app_private.sec_state (key, val, at) values ('bosses', to_jsonb(coalesce(x, '')), now())
    on conflict (key) do update set val = excluded.val, at = now();
  select count(*) into n from auth.users a where not exists (select 1 from public.app_users u where u.user_id = a.id);
  items := items || jsonb_build_object('k', 'orphans', 'name', 'Нет входов без карточки пользователя', 'ok', n = 0, 'note', case when n = 0 then 'все входы в списке «Пользователи»' else n || ' входов без карточки' end);
  select string_agg(jobname, ', ') into x from cron.job where jobname like 'adonai-%' and not active;
  items := items || jsonb_build_object('k', 'jobs', 'name', 'Расписания работают', 'ok', x is null, 'level', 'yellow', 'note', coalesce('выключены: ' || x, 'все включены'));
  if p_github then
    g := app_private.sec_github_scan();
    items := items || jsonb_build_object('k', 'github', 'name', 'В коде на GitHub нет ключей и паролей', 'ok', g->'ok',
      'note', case when jsonb_typeof(g->'ok') is distinct from 'boolean' then coalesce(g->>'note', 'не проверено')
                   when (g->>'ok')::boolean then 'проверено файлов: ' || (g->>'files')
                   else 'найдено: ' || (select string_agg(v, '; ') from jsonb_array_elements_text(g->'found') v) end);
  end if;
  select bool_or(coalesce(i->>'level', 'red') = 'red' and jsonb_typeof(i->'ok') = 'boolean' and not (i->>'ok')::boolean) into bad from jsonb_array_elements(items) i;
  insert into app_private.sec_checks (ok, items) values (not coalesce(bad, false), items);
  delete from app_private.sec_checks where at < now() - interval '120 days';
  if coalesce(bad, false) then
    perform app_private.sec_alert('night_check', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD'), 'red', 'Ночная проверка нашла проблему',
      (select string_agg(i->>'name' || ': ' || (i->>'note'), '; ') from jsonb_array_elements(items) i
        where coalesce(i->>'level', 'red') = 'red' and jsonb_typeof(i->'ok') = 'boolean' and not (i->>'ok')::boolean));
  end if;
  return jsonb_build_object('ok', not coalesce(bad, false), 'items', items);
end $function$;
revoke all on function app_private.sec_nightly(boolean) from public, anon, authenticated, service_role;
grant execute on function app_private.sec_nightly(boolean) to postgres;
CREATE OR REPLACE FUNCTION app_private.sees_journal()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active'
                 and (u.role = 'owner' or u.is_admin or u.journal_all or u.is_director)) $function$;
revoke all on function app_private.sees_journal() from public, anon, authenticated, service_role;
grant execute on function app_private.sees_journal() to authenticated;
grant execute on function app_private.sees_journal() to postgres;
CREATE OR REPLACE FUNCTION app_private.spend_bank_status(p_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.spend_requests; conn public.bank_connections; secret_value text;
  response extensions.http_response; body jsonb; v_st text;
begin
  if not app_private.has_section('payments') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into r from public.spend_requests where id = p_id;
  if not found or r.bank_payment_ref is null then raise exception using errcode = '22023', message = 'not_sent'; end if;
  select * into conn from public.bank_connections where account = r.source_account limit 1;
  if not found then raise exception using errcode = '22023', message = 'bad_source'; end if;
  select btrim(decrypted_secret) into secret_value from vault.decrypted_secrets where name = conn.token_secret_name;
  if coalesce(secret_value, '') = '' then return jsonb_build_object('ok', false, 'error', 'NO_TOKEN'); end if;
  perform bank_private.throttle(conn.company_id, conn.id);
  perform set_config('http.curlopt_timeout_msec', '20000', true);
  perform set_config('http.curlopt_followlocation', '0', true);
  begin
    select * into response from extensions.http((
      'GET', 'https://acp.privatbank.ua/api/proxy/payment/get?ref=' || extensions.urlencode(r.bank_payment_ref),
      array[extensions.http_header('User-Agent', 'Adonai-payments/1.0'), extensions.http_header('token', secret_value),
            extensions.http_header('Accept', 'application/json')], null, null)::extensions.http_request);
  exception when others then return jsonb_build_object('ok', false, 'error', 'NETWORK');
  end;
  begin body := bank_private.response_json(response); exception when others then body := null; end;
  if body ? 'payment' and jsonb_typeof(body->'payment') = 'object' then body := body->'payment'; end if;
  v_st := left(regexp_replace(coalesce(body->>'payment_status', ''), '[^a-z_]', '', 'g'), 20);
  if response.status <> 200 or v_st = '' then
    return jsonb_build_object('ok', false, 'error', 'HTTP_' || response.status::text);
  end if;
  update public.spend_requests set bank_status = v_st, bank_status_at = now() where id = p_id;
  if v_st is distinct from r.bank_status then perform app_private.spend_log(p_id, 'bank_status', v_st); end if;
  return jsonb_build_object('ok', true, 'status', v_st);
end $function$;
revoke all on function app_private.spend_bank_status(bigint) from public, anon, authenticated, service_role;
grant execute on function app_private.spend_bank_status(bigint) to authenticated;
grant execute on function app_private.spend_bank_status(bigint) to postgres;
CREATE OR REPLACE FUNCTION app_private.spend_cancel(p_id bigint, p_note text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.spend_requests;
begin
  select * into r from public.spend_requests where id = p_id for update;
  if not found then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not ((app_private.has_section('payments') and r.status in ('draft','pending','approved','rejected','sent'))
       or (r.created_by = auth.uid() and app_private.has_section('requests') and r.status in ('draft','pending','rejected'))) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  update public.spend_requests set status = 'cancelled', updated_at = now() where id = p_id;
  perform app_private.spend_log(p_id, 'cancelled', p_note);
  return 'cancelled';
end $function$;
revoke all on function app_private.spend_cancel(bigint,text) from public, anon, authenticated, service_role;
grant execute on function app_private.spend_cancel(bigint,text) to authenticated;
grant execute on function app_private.spend_cancel(bigint,text) to postgres;
CREATE OR REPLACE FUNCTION app_private.spend_decide(p_id bigint, p_approve boolean, p_note text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.spend_requests;
begin
  if not app_private.is_boss() then raise exception using errcode = '42501', message = 'owner_only'; end if;
  select * into r from public.spend_requests where id = p_id for update;
  if not found or r.status <> 'pending' then raise exception using errcode = '22023', message = 'wrong_status'; end if;
  update public.spend_requests set status = case when p_approve then 'approved' else 'rejected' end,
    decided_by = auth.uid(), decided_by_name = app_private.my_name(), decided_at = now(),
    decision_note = nullif(btrim(coalesce(p_note, '')), ''), updated_at = now()
  where id = p_id;
  perform app_private.spend_log(p_id, case when p_approve then 'approved' else 'rejected' end, p_note);
  return case when p_approve then 'approved' else 'rejected' end;
end $function$;
revoke all on function app_private.spend_decide(bigint,boolean,text) from public, anon, authenticated, service_role;
grant execute on function app_private.spend_decide(bigint,boolean,text) to authenticated;
grant execute on function app_private.spend_decide(bigint,boolean,text) to postgres;
CREATE OR REPLACE FUNCTION app_private.spend_mark_paid(p_id bigint, p_note text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.spend_requests; v_co uuid;
begin
  if not app_private.has_section('payments') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into r from public.spend_requests where id = p_id for update;
  if not found or r.status not in ('approved','sent') then raise exception using errcode = '22023', message = 'wrong_status'; end if;
  update public.spend_requests set status = 'paid', paid_at = now(), paid_by = auth.uid(),
    paid_by_name = app_private.my_name(), paid_note = nullif(btrim(coalesce(p_note, '')), ''), updated_at = now()
  where id = p_id;
  if r.source_kind = 'cash' and r.cash_desk_id is not null then
    select company_id into v_co from public.cash_desks where id = r.cash_desk_id;
    insert into public.cash_ops (desk_id, op_at, direction, amount, counterparty_id, counterparty_name, company_id, purpose, spend_request_id, entered_by_name)
    values (r.cash_desk_id, now(), 'out', r.amount,
      (select c.id from public.counterparties c where r.recipient_code is not null and c.code = r.recipient_code order by c.id limit 1),
      r.recipient_name, coalesce(r.company_id, v_co), left(coalesce(r.purpose, ''), 500), r.id, app_private.my_name())
    on conflict (spend_request_id) do nothing;
  end if;
  perform app_private.spend_log(p_id, 'paid', p_note);
  return 'paid';
end $function$;
revoke all on function app_private.spend_mark_paid(bigint,text) from public, anon, authenticated, service_role;
grant execute on function app_private.spend_mark_paid(bigint,text) to authenticated;
grant execute on function app_private.spend_mark_paid(bigint,text) to postgres;
CREATE OR REPLACE FUNCTION app_private.spend_overview()
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not app_private.has_section('payments') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return coalesce((
    with acc as (
      select distinct on (c.account) c.account, c.name, c.company_id, b.currency,
        (nullif(b.source_balanceout, ''))::numeric balance, b.period_end balance_date, b.source_state st
      from public.bank_connections c
      left join public.bank_balances b on b.account = c.account
      order by c.account, b.period_end desc nulls last, b.fetched_at desc nulls last
    ), req as (
      select source_kind, source_account, cash_desk_id,
        sum(amount) filter (where status = 'pending') pending,
        count(*) filter (where status = 'pending') pending_n,
        sum(amount) filter (where status = 'approved' or (status = 'sent' and coalesce(bank_status, '') not in ('deleted', 'zabrakovan', 'canceled'))) approved,
        count(*) filter (where status = 'approved' or (status = 'sent' and coalesce(bank_status, '') not in ('deleted', 'zabrakovan', 'canceled'))) approved_n
      from public.spend_requests where status in ('pending','approved','sent')
      group by 1, 2, 3
    ), src as (
      select 'bank' kind, a.account id, a.name, a.company_id, coalesce(a.currency, 'UAH') currency,
        coalesce(a.balance, 0) balance, a.balance_date::timestamptz balance_at,
        coalesce(r.pending, 0) pending, coalesce(r.pending_n, 0) pending_n,
        coalesce(r.approved, 0) approved, coalesce(r.approved_n, 0) approved_n
      from acc a left join req r on r.source_kind = 'bank' and r.source_account = a.account
      where coalesce(a.st, 'a') = 'a' or r.source_account is not null
      union all
      select 'cash', d.id::text, d.name, d.company_id, d.currency,
        app_private.cash_balance(d.id),
        d.balance_at,
        coalesce(r.pending, 0), coalesce(r.pending_n, 0), coalesce(r.approved, 0), coalesce(r.approved_n, 0)
      from public.cash_desks d left join req r on r.source_kind = 'cash' and r.cash_desk_id = d.id
      where d.active or r.cash_desk_id is not null
    )
    select json_agg(json_build_object('kind', s.kind, 'id', s.id, 'name', s.name, 'company_id', s.company_id,
      'company', co.name, 'company_code', co.tax_id, 'currency', s.currency, 'balance', s.balance, 'balance_at', s.balance_at,
      'pending', s.pending, 'pending_n', s.pending_n, 'approved', s.approved, 'approved_n', s.approved_n,
      'free', s.balance - s.approved) order by co.name nulls last, s.kind, s.name)
    from src s left join public.bank_companies co on co.id = s.company_id
  ), '[]'::json);
end $function$;
revoke all on function app_private.spend_overview() from public, anon, authenticated, service_role;
grant execute on function app_private.spend_overview() to authenticated;
grant execute on function app_private.spend_overview() to postgres;
CREATE OR REPLACE FUNCTION app_private.spend_recipients(q text)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v text := btrim(coalesce(q, '')); v_low text; v_digits text;
begin
  if not (app_private.has_section('requests') or app_private.has_section('payments') or app_private.has_section('cash')) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  v_low := lower(v);
  v_digits := upper(regexp_replace(v, '\s', '', 'g'));
  -- Empty query: the whole list, newest first. One letter: names starting with it.
  -- Two or more: any field of the card (name, other names, code, IBAN: 4-5 digits match its end, 6+ anywhere,
  -- note, main counterparty); "hit" says which field matched, for the drop-down.
  return coalesce((
    select json_agg(x order by x.rank, x.last_op desc nulls last) from (
      select c.id, c.name, c.code, c.kind, c.last_op, m.hit,
             case when v = '' then 2 when c.code = v_digits then 0 when lower(c.name) like v_low || '%' then 1 else 2 end as rank,
             coalesce((select json_agg(json_build_object('iban', a.iban, 'bank', a.bank_name, 'last', a.last_op, 'ops', a.ops, 'main', a.rn = 1, 'manual', a.main_manual) order by a.rn)
                       from (select a.*, row_number() over (order by a.main_manual desc, a.last_op desc nulls last, a.ops desc, a.iban) rn
                               from public.counterparty_accounts a where a.counterparty_id = c.id) a), '[]'::json) as accounts
      from public.counterparties c
      left join public.counterparties p on p.id = c.parent_id
      cross join lateral (
        select case
          when v = '' or length(v) = 1 then null
          when lower(c.name) like '%' || v_low || '%' then 'name'
          when c.code is not null and length(v_digits) >= 3 and c.code like '%' || v_digits || '%' then 'code:' || c.code
          when length(v_digits) >= 4 and v_digits ~ '^[0-9A-Z]+$' then
            (select 'iban:' || a.iban from public.counterparty_accounts a
              where a.counterparty_id = c.id
                and (case when length(v_digits) < 6 then a.iban like '%' || v_digits else a.iban like '%' || v_digits || '%' end)
              order by a.last_op desc nulls last limit 1)
          else null end as h1,
        (select 'alias:' || n from unnest(c.names) n where length(v) >= 2 and lower(n) like '%' || v_low || '%' limit 1) as h2,
        case when length(v) >= 2 and lower(coalesce(c.note, '')) like '%' || v_low || '%' then 'note:' || left(c.note, 80) end as h3,
        case when length(v) >= 2 and p.id is not null and lower(p.name) like '%' || v_low || '%' then 'parent:' || p.name end as h4
      ) hh
      cross join lateral (select coalesce(hh.h1, hh.h2, hh.h3, hh.h4) as hit) m
      where c.kind <> 'bank'
        and (v = ''
             or (length(v) = 1 and lower(c.name) like v_low || '%')
             or (length(v) >= 2 and m.hit is not null))
      order by rank, c.last_op desc nulls last
      limit case when v = '' then 200 else 30 end
    ) x), '[]'::json);
end $function$;
revoke all on function app_private.spend_recipients(text) from public, anon, authenticated, service_role;
grant execute on function app_private.spend_recipients(text) to authenticated;
grant execute on function app_private.spend_recipients(text) to postgres;
CREATE OR REPLACE FUNCTION app_private.spend_save(p jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  uid uuid := auth.uid();
  is_pay boolean := app_private.has_section('payments');
  can_req boolean := app_private.has_section('requests') or app_private.has_section('payments');
  v_id bigint := nullif(p->>'id', '')::bigint;
  v_submit boolean := coalesce((p->>'submit')::boolean, false);
  old public.spend_requests;
  v_kind text := p->>'source_kind';
  v_acc text; v_desk uuid; v_company uuid; v_cur text;
  v_amount numeric; v_name text; v_code text; v_iban text; v_purpose text; v_item smallint; v_pay_by date; v_note text;
  v_status text;
begin
  if uid is null or not can_req then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_id is not null then
    select * into old from public.spend_requests where id = v_id for update;
    if not found or not (old.created_by = uid or is_pay) or old.status not in ('draft','pending','rejected') then
      raise exception using errcode = '42501', message = 'not_editable';
    end if;
  end if;

  if v_kind = 'bank' then
    v_acc := upper(regexp_replace(coalesce(p->>'source_account', ''), '\s', '', 'g'));
    select c.company_id into v_company from public.bank_connections c where c.account = v_acc limit 1;
    if not found then raise exception using errcode = '22023', message = 'bad_source'; end if;
    select b.currency into v_cur from public.bank_balances b where b.account = v_acc order by b.period_end desc, b.fetched_at desc limit 1;
    v_cur := coalesce(v_cur, 'UAH');
  elsif v_kind = 'cash' then
    v_desk := nullif(p->>'cash_desk_id', '')::uuid;
    select d.company_id, d.currency into v_company, v_cur from public.cash_desks d where d.id = v_desk and d.active;
    if not found then raise exception using errcode = '22023', message = 'bad_source'; end if;
  else
    raise exception using errcode = '22023', message = 'bad_source';
  end if;

  v_amount := round((p->>'amount')::numeric, 2);
  if v_amount is null or v_amount <= 0 or v_amount > 999999999999 then raise exception using errcode = '22023', message = 'bad_amount'; end if;
  v_name := btrim(regexp_replace(coalesce(p->>'recipient_name', ''), '\s+', ' ', 'g'));
  if length(v_name) < 1 or length(v_name) > 140 then raise exception using errcode = '22023', message = 'bad_recipient'; end if;
  v_code := nullif(regexp_replace(coalesce(p->>'recipient_code', ''), '\s', '', 'g'), '');
  if v_code is not null and v_code !~ '^([0-9]{8}|[0-9]{10})$' then raise exception using errcode = '22023', message = 'bad_code'; end if;
  v_iban := nullif(upper(regexp_replace(coalesce(p->>'recipient_iban', ''), '\s', '', 'g')), '');
  if v_iban is not null and not app_private.iban_ok(v_iban) then raise exception using errcode = '22023', message = 'bad_iban'; end if;
  v_purpose := btrim(regexp_replace(coalesce(p->>'purpose', ''), '\s+', ' ', 'g'));
  if length(v_purpose) < 1 or length(v_purpose) > 420 then raise exception using errcode = '22023', message = 'bad_purpose'; end if;
  if v_kind = 'bank' then
    if v_iban is null then raise exception using errcode = '22023', message = 'bad_iban'; end if;
    if v_code is null then raise exception using errcode = '22023', message = 'bad_code'; end if;
    if length(v_purpose) < 5 then raise exception using errcode = '22023', message = 'bad_purpose'; end if;
  end if;
  v_item := nullif(p->>'expense_item_id', '')::smallint;
  if v_item is null or not exists (select 1 from public.expense_items where id = v_item and active) then
    raise exception using errcode = '22023', message = 'bad_item';
  end if;
  v_pay_by := nullif(p->>'pay_by', '')::date;
  v_note := nullif(btrim(coalesce(p->>'note', '')), '');
  if length(v_note) > 1000 then raise exception using errcode = '22023', message = 'bad_note'; end if;

  v_status := case when v_submit then 'pending' when v_id is not null and old.status = 'pending' then 'pending' else 'draft' end;

  if v_id is null then
    insert into public.spend_requests (created_by, created_by_name, status, company_id, source_kind, source_account, cash_desk_id,
      currency, amount, recipient_name, recipient_code, recipient_iban, purpose, expense_item_id, pay_by, urgent, note)
    values (uid, app_private.my_name(), v_status, v_company, v_kind, v_acc, v_desk,
      v_cur, v_amount, v_name, v_code, v_iban, v_purpose, v_item, v_pay_by, coalesce((p->>'urgent')::boolean, false), v_note)
    returning id into v_id;
    perform app_private.spend_log(v_id, case when v_submit then 'submitted' else 'created' end, null);
  else
    update public.spend_requests set status = v_status, company_id = v_company, source_kind = v_kind,
      source_account = v_acc, cash_desk_id = v_desk, currency = v_cur, amount = v_amount,
      recipient_name = v_name, recipient_code = v_code, recipient_iban = v_iban, purpose = v_purpose,
      expense_item_id = v_item, pay_by = v_pay_by, urgent = coalesce((p->>'urgent')::boolean, false), note = v_note,
      decided_by = case when old.status = 'rejected' then null else decided_by end,
      decided_by_name = case when old.status = 'rejected' then null else decided_by_name end,
      decided_at = case when old.status = 'rejected' then null else decided_at end,
      decision_note = case when old.status = 'rejected' then null else decision_note end,
      updated_at = now()
    where id = v_id;
    perform app_private.spend_log(v_id, case when v_submit and old.status <> 'pending' then 'submitted' else 'edited' end, null);
  end if;
  return v_id;
end $function$;
revoke all on function app_private.spend_save(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.spend_save(jsonb) to authenticated;
grant execute on function app_private.spend_save(jsonb) to postgres;
CREATE OR REPLACE FUNCTION app_private.spend_send_to_bank(p_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r public.spend_requests; conn public.bank_connections; secret_value text;
  response extensions.http_response; body jsonb; v_err text;
begin
  if not app_private.has_section('payments') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into r from public.spend_requests where id = p_id for update;
  if not found or r.status <> 'approved' or r.source_kind <> 'bank' or r.bank_payment_ref is not null then
    raise exception using errcode = '22023', message = 'wrong_status';
  end if;
  if r.recipient_iban is null or r.recipient_code is null or length(r.purpose) < 5 then
    raise exception using errcode = '22023', message = 'missing_details';
  end if;
  select * into conn from public.bank_connections where account = r.source_account limit 1;
  if not found then raise exception using errcode = '22023', message = 'bad_source'; end if;
  select decrypted_secret into secret_value from vault.decrypted_secrets where name = conn.token_secret_name;
  secret_value := btrim(secret_value);
  if secret_value is null or secret_value = '' then
    update public.spend_requests set bank_error = 'NO_TOKEN', bank_tried_at = now() where id = p_id;
    perform app_private.spend_log(p_id, 'bank_error', 'NO_TOKEN');
    return jsonb_build_object('ok', false, 'error', 'NO_TOKEN');
  end if;

  perform bank_private.throttle(conn.company_id, conn.id);
  perform set_config('http.curlopt_timeout_msec', '25000', true);
  perform set_config('http.curlopt_followlocation', '0', true);
  begin
    select * into response from extensions.http((
      'POST', 'https://acp.privatbank.ua/api/proxy/payment/create',
      array[
        extensions.http_header('User-Agent', 'Adonai-payments/1.0'),
        extensions.http_header('token', secret_value),
        extensions.http_header('Accept', 'application/json')
      ],
      'application/json;charset=utf8',
      app_private.spend_bank_body(r)::text
    )::extensions.http_request);
  exception when others then
    update public.spend_requests set bank_error = 'NETWORK', bank_tried_at = now() where id = p_id;
    perform app_private.spend_log(p_id, 'bank_error', 'NETWORK');
    return jsonb_build_object('ok', false, 'error', 'NETWORK');
  end;

  begin body := bank_private.response_json(response); exception when others then body := null; end;
  if response.status in (200, 201) and nullif(body->>'payment_ref', '') is not null then
    update public.spend_requests set status = 'sent', bank_document_number = app_private.spend_doc_number(r.id),
      bank_payment_ref = left(body->>'payment_ref', 100), bank_pack_ref = left(body->>'payment_pack_ref', 100),
      bank_sent_at = now(), bank_sent_by = auth.uid(), bank_error = null, bank_tried_at = now(), updated_at = now()
    where id = p_id;
    perform app_private.spend_log(p_id, 'sent', left(body->>'payment_ref', 100));
    begin v_err := app_private.spend_bank_status(p_id)->>'status'; exception when others then v_err := null; end;
    return jsonb_build_object('ok', true, 'payment_ref', left(body->>'payment_ref', 100), 'bank_status', v_err);
  end if;

  v_err := case
    when response.status = 401 then 'HTTP_401'
    when response.status = 403 then 'HTTP_403'
    else left(coalesce(nullif(regexp_replace(coalesce(body->>'serviceCode', ''), '[^A-Za-z0-9_]', '', 'g'), ''), 'HTTP_' || response.status::text), 40)
  end;
  update public.spend_requests set bank_error = v_err || coalesce(': ' || left(body->>'message', 200), ''), bank_tried_at = now()
  where id = p_id;
  perform app_private.spend_log(p_id, 'bank_error', v_err);
  return jsonb_build_object('ok', false, 'error', v_err, 'message', left(body->>'message', 200));
end $function$;
revoke all on function app_private.spend_send_to_bank(bigint) from public, anon, authenticated, service_role;
grant execute on function app_private.spend_send_to_bank(bigint) to authenticated;
grant execute on function app_private.spend_send_to_bank(bigint) to postgres;
CREATE OR REPLACE FUNCTION app_private.spend_set_file(p_id bigint, p_path text, p_name text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.spend_requests;
begin
  select * into r from public.spend_requests where id = p_id for update;
  if not found or not (r.created_by = auth.uid() or app_private.has_section('payments'))
     or r.status in ('paid','cancelled') then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if p_path is not null and (p_path !~ ('^' || p_id::text || '/[0-9a-f-]{36}\.[a-z0-9]{1,5}$')) then
    raise exception using errcode = '22023', message = 'bad_path';
  end if;
  update public.spend_requests set file_path = p_path, file_name = left(nullif(btrim(coalesce(p_name, '')), ''), 160), updated_at = now()
  where id = p_id;
  perform app_private.spend_log(p_id, case when p_path is null then 'file_removed' else 'file_added' end, null);
end $function$;
revoke all on function app_private.spend_set_file(bigint,text,text) from public, anon, authenticated, service_role;
grant execute on function app_private.spend_set_file(bigint,text,text) to authenticated;
grant execute on function app_private.spend_set_file(bigint,text,text) to postgres;
CREATE OR REPLACE FUNCTION app_private.spend_sources()
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare is_pay boolean := app_private.has_section('payments');
begin
  if not (is_pay or app_private.has_section('requests')) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return json_build_object(
    'companies', coalesce((select json_agg(json_build_object('id', co.id, 'code', co.tax_id, 'name', co.name) order by co.name)
      from public.bank_companies co where co.active), '[]'::json),
    -- usable: money on it and movement in the last half year, the same rule as «Скрыть нулевые» and «Скрыть неактивные» in «Банк».
    'accounts', coalesce((select json_agg(json_build_object('account', a.account, 'name', a.name, 'company_id', a.company_id,
        'currency', a.currency, 'balance', case when is_pay then a.balance end,
        'usable', coalesce(a.balance, 0) <> 0 and a.last_op >= current_date - 180) order by a.cname, a.name)
      from (select distinct on (c.account) c.account, c.name, c.company_id, co.name cname, b.currency,
              (nullif(b.source_balanceout, ''))::numeric balance, b.source_state st,
              lo.last_op
            from public.bank_connections c
            left join public.bank_companies co on co.id = c.company_id
            left join public.bank_balances b on b.account = c.account
            left join (select o.account, max(o.op_date) last_op from public.site_operations o group by 1) lo on lo.account = c.account
            order by c.account, b.period_end desc nulls last, b.fetched_at desc nulls last) a
      where coalesce(a.st, 'a') = 'a'), '[]'::json),
    'cash', coalesce((select json_agg(json_build_object('id', d.id, 'name', d.name, 'company_id', d.company_id,
        'currency', d.currency) order by d.name) from public.cash_desks d where d.active), '[]'::json),
    'items', coalesce((select json_agg(json_build_object('id', i.id, 'ru', i.name_ru, 'uk', i.name_uk, 'en', i.name_en) order by i.sort, i.id)
      from public.expense_items i where i.active), '[]'::json),
    'can_pay', is_pay,
    'is_owner', app_private.is_boss()
  );
end $function$;
revoke all on function app_private.spend_sources() from public, anon, authenticated, service_role;
grant execute on function app_private.spend_sources() to authenticated;
grant execute on function app_private.spend_sources() to postgres;
CREATE OR REPLACE FUNCTION app_private.task_can_give()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ select app_private.is_boss() or app_private.is_director() $function$;
revoke all on function app_private.task_can_give() from public, anon, authenticated, service_role;
grant execute on function app_private.task_can_give() to authenticated;
grant execute on function app_private.task_can_give() to postgres;
CREATE OR REPLACE FUNCTION app_private.users_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me uuid := auth.uid();
begin
  if me is null then return new; end if; -- server-side work
  if new.role is distinct from old.role and (new.role = 'owner' or old.role = 'owner') then
    raise exception using errcode = '42501', message = 'owner_locked'; end if;
  if new.user_id is distinct from old.user_id or new.email is distinct from old.email then
    raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not app_private.is_owner() then
    if old.role = 'owner' or old.is_admin then raise exception using errcode = '42501', message = 'owner_only'; end if;
    if new.is_admin is distinct from old.is_admin then raise exception using errcode = '42501', message = 'owner_only'; end if;
    if new.is_director is distinct from old.is_director then raise exception using errcode = '42501', message = 'owner_only'; end if;
  end if;
  if new.role = 'owner' then new.is_director := false; end if;
  if new.is_director and not old.is_director then new.is_admin := false; new.is_accountant := false; new.cash_desks := null; end if;
  if new.is_director and (new.is_admin or new.is_accountant) then new.is_director := false; end if;
  if new.status <> 'active' then new.is_admin := false; new.journal_all := false; new.is_accountant := false; new.is_director := false; end if;
  return new;
end $function$;
revoke all on function app_private.users_guard() from public, anon, authenticated, service_role;
grant execute on function app_private.users_guard() to postgres;
CREATE OR REPLACE FUNCTION public.app_tax_limits(p_year integer DEFAULT NULL::integer)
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
revoke all on function app_tax_limits(integer) from public, anon, authenticated, service_role;
grant execute on function app_tax_limits(integer) to authenticated;
grant execute on function app_tax_limits(integer) to service_role;
grant execute on function app_tax_limits(integer) to postgres;
CREATE OR REPLACE FUNCTION public.bank_acq_bind(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.bank_acq_bind(p) $function$;
revoke all on function bank_acq_bind(jsonb) from public, anon, authenticated, service_role;
grant execute on function bank_acq_bind(jsonb) to authenticated;
grant execute on function bank_acq_bind(jsonb) to service_role;
grant execute on function bank_acq_bind(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.bank_acq_info(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.bank_acq_info(p) $function$;
revoke all on function bank_acq_info(jsonb) from public, anon, authenticated, service_role;
grant execute on function bank_acq_info(jsonb) to authenticated;
grant execute on function bank_acq_info(jsonb) to service_role;
grant execute on function bank_acq_info(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.bank_item_rule(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.bank_item_rule(p) $function$;
revoke all on function bank_item_rule(jsonb) from public, anon, authenticated, service_role;
grant execute on function bank_item_rule(jsonb) to authenticated;
grant execute on function bank_item_rule(jsonb) to service_role;
grant execute on function bank_item_rule(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.bank_journal(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.bank_journal(p) $function$;
revoke all on function bank_journal(jsonb) from public, anon, authenticated, service_role;
grant execute on function bank_journal(jsonb) to authenticated;
grant execute on function bank_journal(jsonb) to service_role;
grant execute on function bank_journal(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.bank_journal_cps(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.bank_journal_cps(p) $function$;
revoke all on function bank_journal_cps(jsonb) from public, anon, authenticated, service_role;
grant execute on function bank_journal_cps(jsonb) to authenticated;
grant execute on function bank_journal_cps(jsonb) to service_role;
grant execute on function bank_journal_cps(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.bank_refresh_now()
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.bank_refresh_now() $function$;
revoke all on function bank_refresh_now() from public, anon, authenticated, service_role;
grant execute on function bank_refresh_now() to authenticated;
grant execute on function bank_refresh_now() to service_role;
grant execute on function bank_refresh_now() to postgres;
CREATE OR REPLACE FUNCTION public.bank_sync_state()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select app_private.bank_sync_state() $function$;
revoke all on function bank_sync_state() from public, anon, authenticated, service_role;
grant execute on function bank_sync_state() to authenticated;
grant execute on function bank_sync_state() to service_role;
grant execute on function bank_sync_state() to postgres;
CREATE OR REPLACE FUNCTION public.bank_tx_item(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.bank_tx_item(p) $function$;
revoke all on function bank_tx_item(jsonb) from public, anon, authenticated, service_role;
grant execute on function bank_tx_item(jsonb) to authenticated;
grant execute on function bank_tx_item(jsonb) to service_role;
grant execute on function bank_tx_item(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.bank_tx_item_set(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.bank_tx_item_set(p) $function$;
revoke all on function bank_tx_item_set(jsonb) from public, anon, authenticated, service_role;
grant execute on function bank_tx_item_set(jsonb) to authenticated;
grant execute on function bank_tx_item_set(jsonb) to service_role;
grant execute on function bank_tx_item_set(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.bank_tx_items_of(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.bank_tx_items_of(p) $function$;
revoke all on function bank_tx_items_of(jsonb) from public, anon, authenticated, service_role;
grant execute on function bank_tx_items_of(jsonb) to authenticated;
grant execute on function bank_tx_items_of(jsonb) to service_role;
grant execute on function bank_tx_items_of(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.cash_auto_move(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.cash_auto_move(p) $function$;
revoke all on function cash_auto_move(jsonb) from public, anon, authenticated, service_role;
grant execute on function cash_auto_move(jsonb) to authenticated;
grant execute on function cash_auto_move(jsonb) to service_role;
grant execute on function cash_auto_move(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.cash_bank_info()
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.cash_bank_info() $function$;
revoke all on function cash_bank_info() from public, anon, authenticated, service_role;
grant execute on function cash_bank_info() to authenticated;
grant execute on function cash_bank_info() to service_role;
grant execute on function cash_bank_info() to postgres;
CREATE OR REPLACE FUNCTION public.cash_book(p jsonb)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select app_private.cash_book(p) $function$;
revoke all on function cash_book(jsonb) from public, anon, authenticated, service_role;
grant execute on function cash_book(jsonb) to authenticated;
grant execute on function cash_book(jsonb) to service_role;
grant execute on function cash_book(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.cash_count_save(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.cash_count_save(p) $function$;
revoke all on function cash_count_save(jsonb) from public, anon, authenticated, service_role;
grant execute on function cash_count_save(jsonb) to authenticated;
grant execute on function cash_count_save(jsonb) to service_role;
grant execute on function cash_count_save(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.cash_counts_list(p_desk uuid)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.cash_counts_list(p_desk) $function$;
revoke all on function cash_counts_list(uuid) from public, anon, authenticated, service_role;
grant execute on function cash_counts_list(uuid) to authenticated;
grant execute on function cash_counts_list(uuid) to service_role;
grant execute on function cash_counts_list(uuid) to postgres;
CREATE OR REPLACE FUNCTION public.cash_desks_list()
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.cash_desks_list() $function$;
revoke all on function cash_desks_list() from public, anon, authenticated, service_role;
grant execute on function cash_desks_list() to authenticated;
grant execute on function cash_desks_list() to service_role;
grant execute on function cash_desks_list() to postgres;
CREATE OR REPLACE FUNCTION public.cash_item_names(p jsonb DEFAULT '{}'::jsonb)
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
      and app_private.has_section('cash')
    limit 200) b
$function$;
revoke all on function cash_item_names(jsonb) from public, anon, authenticated, service_role;
grant execute on function cash_item_names(jsonb) to authenticated;
grant execute on function cash_item_names(jsonb) to service_role;
grant execute on function cash_item_names(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.cash_journal(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.cash_journal(p) $function$;
revoke all on function cash_journal(jsonb) from public, anon, authenticated, service_role;
grant execute on function cash_journal(jsonb) to authenticated;
grant execute on function cash_journal(jsonb) to service_role;
grant execute on function cash_journal(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.cash_op_check(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.cash_op_check(p) $function$;
revoke all on function cash_op_check(jsonb) from public, anon, authenticated, service_role;
grant execute on function cash_op_check(jsonb) to authenticated;
grant execute on function cash_op_check(jsonb) to service_role;
grant execute on function cash_op_check(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.cash_op_photo(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.cash_op_photo(p) $function$;
revoke all on function cash_op_photo(jsonb) from public, anon, authenticated, service_role;
grant execute on function cash_op_photo(jsonb) to authenticated;
grant execute on function cash_op_photo(jsonb) to service_role;
grant execute on function cash_op_photo(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.cash_op_photos(p jsonb)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select app_private.cash_op_photos(p) $function$;
revoke all on function cash_op_photos(jsonb) from public, anon, authenticated, service_role;
grant execute on function cash_op_photos(jsonb) to authenticated;
grant execute on function cash_op_photos(jsonb) to service_role;
grant execute on function cash_op_photos(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.cash_op_sign(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.cash_op_sign(p) $function$;
revoke all on function cash_op_sign(jsonb) from public, anon, authenticated, service_role;
grant execute on function cash_op_sign(jsonb) to authenticated;
grant execute on function cash_op_sign(jsonb) to service_role;
grant execute on function cash_op_sign(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.cash_op_signs(p jsonb)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select app_private.cash_op_signs(p) $function$;
revoke all on function cash_op_signs(jsonb) from public, anon, authenticated, service_role;
grant execute on function cash_op_signs(jsonb) to authenticated;
grant execute on function cash_op_signs(jsonb) to service_role;
grant execute on function cash_op_signs(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.cash_people(q text)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select app_private.cash_people(q) $function$;
revoke all on function cash_people(text) from public, anon, authenticated, service_role;
grant execute on function cash_people(text) to authenticated;
grant execute on function cash_people(text) to service_role;
grant execute on function cash_people(text) to postgres;
CREATE OR REPLACE FUNCTION public.cash_period(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.cash_period(p) $function$;
revoke all on function cash_period(jsonb) from public, anon, authenticated, service_role;
grant execute on function cash_period(jsonb) to authenticated;
grant execute on function cash_period(jsonb) to service_role;
grant execute on function cash_period(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.cash_points_list()
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.cash_points_list() $function$;
revoke all on function cash_points_list() from public, anon, authenticated, service_role;
grant execute on function cash_points_list() to authenticated;
grant execute on function cash_points_list() to service_role;
grant execute on function cash_points_list() to postgres;
CREATE OR REPLACE FUNCTION public.cash_who(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.cash_who(p) $function$;
revoke all on function cash_who(jsonb) from public, anon, authenticated, service_role;
grant execute on function cash_who(jsonb) to authenticated;
grant execute on function cash_who(jsonb) to service_role;
grant execute on function cash_who(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.chat_ai_scope(p_room bigint, p_caller uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with r as (select * from public.chat_rooms where id = p_room),
  readers as (
    select u.* from public.app_users u, r
    where u.status = 'active' and (r.kind = 'all' or u.role = 'owner'
      or exists (select 1 from public.chat_members m where m.room_id = r.id and m.user_id = u.user_id))),
  secs as (
    select case when u.role = 'owner' or u.is_admin or u.is_director then null else coalesce(u.sections, '{}') end s from readers u)
  select json_build_object(
    'ok', exists (select 1 from r, public.app_users u where u.user_id = p_caller and u.status = 'active'
                    and (r.kind = 'all' or exists (select 1 from public.chat_members m where m.room_id = r.id and m.user_id = p_caller))),
    'kind', (select kind from r),
    'readers', (select count(*) from readers),
    'all_sections', not exists (select 1 from secs where s is not null),
    'sections', (select coalesce(json_agg(x), '[]'::json) from (
        select distinct unnest(s) x from secs where s is not null) z
        where not exists (select 1 from secs where s is not null and not (z.x = any(s)))))
$function$;
revoke all on function chat_ai_scope(bigint,uuid) from public, anon, authenticated, service_role;
grant execute on function chat_ai_scope(bigint,uuid) to service_role;
grant execute on function chat_ai_scope(bigint,uuid) to postgres;
CREATE OR REPLACE FUNCTION public.cp_settle(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare cps text[];
begin
  if not app_private.receipts_ok() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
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
    where c.partner_1c = any(cps)));
end $function$;
revoke all on function cp_settle(jsonb) from public, anon, authenticated, service_role;
grant execute on function cp_settle(jsonb) to authenticated;
grant execute on function cp_settle(jsonb) to service_role;
grant execute on function cp_settle(jsonb) to postgres;
grant execute on function cp_settle(jsonb) to public;
CREATE OR REPLACE FUNCTION public.crm_clients(p jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$select app_private.crm_clients(p)$function$;
revoke all on function crm_clients(jsonb) from public, anon, authenticated, service_role;
grant execute on function crm_clients(jsonb) to authenticated;
grant execute on function crm_clients(jsonb) to service_role;
grant execute on function crm_clients(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.doc_acc_set(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.doc_acc_set(p) $function$;
revoke all on function doc_acc_set(jsonb) from public, anon, authenticated, service_role;
grant execute on function doc_acc_set(jsonb) to authenticated;
grant execute on function doc_acc_set(jsonb) to service_role;
grant execute on function doc_acc_set(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.doc_postings(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.doc_postings(p) $function$;
revoke all on function doc_postings(jsonb) from public, anon, authenticated, service_role;
grant execute on function doc_postings(jsonb) to authenticated;
grant execute on function doc_postings(jsonb) to service_role;
grant execute on function doc_postings(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.exchange_1c_match()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when not app_private.is_boss() then null else jsonb_build_object(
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
revoke all on function exchange_1c_match() from public, anon, authenticated, service_role;
grant execute on function exchange_1c_match() to authenticated;
grant execute on function exchange_1c_match() to service_role;
grant execute on function exchange_1c_match() to postgres;
CREATE OR REPLACE FUNCTION public.exchange_1c_set(p jsonb)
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
revoke all on function exchange_1c_set(jsonb) from public, anon, authenticated, service_role;
grant execute on function exchange_1c_set(jsonb) to authenticated;
grant execute on function exchange_1c_set(jsonb) to service_role;
grant execute on function exchange_1c_set(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.exchange_1c_status()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when not app_private.is_boss() then null else jsonb_build_object(
    'login', s.login, 'has_password', s.pass_hash is not null, 'price_type_id', s.price_type_id,
    'owner', exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.role = 'owner'),
    'price_types', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name,
       'n', (select count(*) from public.goods_prices gp where gp.price_type_id = t.id)) order by t.id) from public.price_types t), '[]'),
    'goods', (select count(*) from public.goods where code_1c is not null),
    'last', coalesce((select jsonb_agg(x order by (x->>'at') desc) from (select jsonb_build_object('at', l.at, 'kind', l.kind, 'mode', l.mode,
       'file', l.filename, 'ok', l.ok, 'note', l.note) x from public.exchange_1c_log l order by l.at desc limit 12) z), '[]')) end
  from app_private.exchange_1c_settings s where s.id = 1 $function$;
revoke all on function exchange_1c_status() from public, anon, authenticated, service_role;
grant execute on function exchange_1c_status() to authenticated;
grant execute on function exchange_1c_status() to service_role;
grant execute on function exchange_1c_status() to postgres;
CREATE OR REPLACE FUNCTION public.fleet_cost_save(p jsonb)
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
revoke all on function fleet_cost_save(jsonb) from public, anon, authenticated, service_role;
grant execute on function fleet_cost_save(jsonb) to authenticated;
grant execute on function fleet_cost_save(jsonb) to service_role;
grant execute on function fleet_cost_save(jsonb) to postgres;
grant execute on function fleet_cost_save(jsonb) to public;
CREATE OR REPLACE FUNCTION public.fleet_my_day()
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
revoke all on function fleet_my_day() from public, anon, authenticated, service_role;
grant execute on function fleet_my_day() to authenticated;
grant execute on function fleet_my_day() to service_role;
grant execute on function fleet_my_day() to postgres;
grant execute on function fleet_my_day() to public;
CREATE OR REPLACE FUNCTION public.fleet_ref(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare last timestamptz;
begin
  if not app_private.has_section('fleet') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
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
revoke all on function fleet_ref(jsonb) from public, anon, authenticated, service_role;
grant execute on function fleet_ref(jsonb) to authenticated;
grant execute on function fleet_ref(jsonb) to service_role;
grant execute on function fleet_ref(jsonb) to postgres;
grant execute on function fleet_ref(jsonb) to public;
CREATE OR REPLACE FUNCTION public.fleet_route_points(p_route bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when not app_private.has_section('fleet') then null else coalesce((select jsonb_agg(jsonb_build_object(
    'cp_id', c.id, 'name', c.name, 'code', c.no_1c, 'kind', c.kind, 'docs60', rp.docs60, 'last_doc', rp.last_doc, 'hidden', rp.hidden, 'manual', rp.manual)
    order by rp.hidden, rp.sort, c.name)
    from public.fleet_route_points rp join public.counterparties c on c.id = rp.counterparty_id
   where rp.route_id = p_route and (rp.docs60 > 0 or rp.manual)), '[]') end $function$;
revoke all on function fleet_route_points(bigint) from public, anon, authenticated, service_role;
grant execute on function fleet_route_points(bigint) to authenticated;
grant execute on function fleet_route_points(bigint) to service_role;
grant execute on function fleet_route_points(bigint) to postgres;
grant execute on function fleet_route_points(bigint) to public;
CREATE OR REPLACE FUNCTION public.fleet_save(p jsonb)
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
revoke all on function fleet_save(jsonb) from public, anon, authenticated, service_role;
grant execute on function fleet_save(jsonb) to authenticated;
grant execute on function fleet_save(jsonb) to service_role;
grant execute on function fleet_save(jsonb) to postgres;
grant execute on function fleet_save(jsonb) to public;
CREATE OR REPLACE FUNCTION public.fleet_shift_end(p jsonb)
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
revoke all on function fleet_shift_end(jsonb) from public, anon, authenticated, service_role;
grant execute on function fleet_shift_end(jsonb) to authenticated;
grant execute on function fleet_shift_end(jsonb) to service_role;
grant execute on function fleet_shift_end(jsonb) to postgres;
grant execute on function fleet_shift_end(jsonb) to public;
CREATE OR REPLACE FUNCTION public.fleet_shift_get(p_id bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when exists (select 1 from public.fleet_shifts s where s.id = p_id and app_private.has_section('fleet')
    and (app_private.fleet_manage() or app_private.is_director() or s.driver_id = app_private.fleet_me()))
  then app_private.fleet_shift_json(p_id) end $function$;
revoke all on function fleet_shift_get(bigint) from public, anon, authenticated, service_role;
grant execute on function fleet_shift_get(bigint) to authenticated;
grant execute on function fleet_shift_get(bigint) to service_role;
grant execute on function fleet_shift_get(bigint) to postgres;
grant execute on function fleet_shift_get(bigint) to public;
CREATE OR REPLACE FUNCTION public.fleet_shift_start(p jsonb)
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
revoke all on function fleet_shift_start(jsonb) from public, anon, authenticated, service_role;
grant execute on function fleet_shift_start(jsonb) to authenticated;
grant execute on function fleet_shift_start(jsonb) to service_role;
grant execute on function fleet_shift_start(jsonb) to postgres;
grant execute on function fleet_shift_start(jsonb) to public;
CREATE OR REPLACE FUNCTION public.fleet_shifts_list(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me bigint := app_private.fleet_me(); a date := coalesce(nullif(p->>'from', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  b date := coalesce(nullif(p->>'to', '')::date, a);
begin
  if not app_private.has_section('fleet') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return coalesce((select jsonb_agg(app_private.fleet_shift_json(s.id) - 'stops' - 'costs' order by s.started_at desc)
    from public.fleet_shifts s where s.day between a and b and s.status <> 'cancelled'
     and (app_private.fleet_manage() or app_private.is_director() or s.driver_id = me)), '[]');
end $function$;
revoke all on function fleet_shifts_list(jsonb) from public, anon, authenticated, service_role;
grant execute on function fleet_shifts_list(jsonb) to authenticated;
grant execute on function fleet_shifts_list(jsonb) to service_role;
grant execute on function fleet_shifts_list(jsonb) to postgres;
grant execute on function fleet_shifts_list(jsonb) to public;
CREATE OR REPLACE FUNCTION public.fleet_stop_save(p jsonb)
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
revoke all on function fleet_stop_save(jsonb) from public, anon, authenticated, service_role;
grant execute on function fleet_stop_save(jsonb) to authenticated;
grant execute on function fleet_stop_save(jsonb) to service_role;
grant execute on function fleet_stop_save(jsonb) to postgres;
grant execute on function fleet_stop_save(jsonb) to public;
CREATE OR REPLACE FUNCTION public.gl_rule_set(p jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.gl_rule_set(p) $function$;
revoke all on function gl_rule_set(jsonb) from public, anon, authenticated, service_role;
grant execute on function gl_rule_set(jsonb) to authenticated;
grant execute on function gl_rule_set(jsonb) to service_role;
grant execute on function gl_rule_set(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.gl_rules_get()
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.gl_rules_get() $function$;
revoke all on function gl_rules_get() from public, anon, authenticated, service_role;
grant execute on function gl_rules_get() to authenticated;
grant execute on function gl_rules_get() to service_role;
grant execute on function gl_rules_get() to postgres;
CREATE OR REPLACE FUNCTION public.gl_seq_restore(p jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$ select app_private.gl_seq_restore(p) $function$;
revoke all on function gl_seq_restore(jsonb) from public, anon, authenticated, service_role;
grant execute on function gl_seq_restore(jsonb) to authenticated;
grant execute on function gl_seq_restore(jsonb) to service_role;
grant execute on function gl_seq_restore(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.gl_seq_status()
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$ select app_private.gl_seq_status() $function$;
revoke all on function gl_seq_status() from public, anon, authenticated, service_role;
grant execute on function gl_seq_status() to authenticated;
grant execute on function gl_seq_status() to service_role;
grant execute on function gl_seq_status() to postgres;
CREATE OR REPLACE FUNCTION public.goods_card(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare g public.goods; d jsonb; v_grp text; v_units jsonb; v_prices jsonb; v_stock text; v_rep text;
begin
  if not app_private.has_section('sales') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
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
revoke all on function goods_card(jsonb) from public, anon, authenticated, service_role;
grant execute on function goods_card(jsonb) to authenticated;
grant execute on function goods_card(jsonb) to service_role;
grant execute on function goods_card(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.handover_list(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.handover_list(p) $function$;
revoke all on function handover_list(jsonb) from public, anon, authenticated, service_role;
grant execute on function handover_list(jsonb) to authenticated;
grant execute on function handover_list(jsonb) to service_role;
grant execute on function handover_list(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.ledger_review(p jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$select app_private.ledger_review(p)$function$;
revoke all on function ledger_review(jsonb) from public, anon, authenticated, service_role;
grant execute on function ledger_review(jsonb) to authenticated;
grant execute on function ledger_review(jsonb) to service_role;
grant execute on function ledger_review(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.milk_check(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'public'
AS $function$ select app_private.milk_check_fn(p) $function$;
revoke all on function milk_check(jsonb) from public, anon, authenticated, service_role;
grant execute on function milk_check(jsonb) to authenticated;
grant execute on function milk_check(jsonb) to service_role;
grant execute on function milk_check(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.milk_doc(p jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$select app_private.milk_doc_fn(p)$function$;
revoke all on function milk_doc(jsonb) from public, anon, authenticated, service_role;
grant execute on function milk_doc(jsonb) to authenticated;
grant execute on function milk_doc(jsonb) to service_role;
grant execute on function milk_doc(jsonb) to postgres;
grant execute on function milk_doc(jsonb) to public;
CREATE OR REPLACE FUNCTION public.milk_register(p jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$select app_private.milk_register(p)$function$;
revoke all on function milk_register(jsonb) from public, anon, authenticated, service_role;
grant execute on function milk_register(jsonb) to authenticated;
grant execute on function milk_register(jsonb) to service_role;
grant execute on function milk_register(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.milk_report(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$select app_private.milk_report_fn(p)$function$;
revoke all on function milk_report(jsonb) from public, anon, authenticated, service_role;
grant execute on function milk_report(jsonb) to authenticated;
grant execute on function milk_report(jsonb) to service_role;
grant execute on function milk_report(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.payroll_acts(p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m0 date := date_trunc('month', p_month)::date; s public.payroll_settings; c public.bank_companies; rows jsonb; calc text;
begin
  if not app_private.has_section('salary') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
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
      join public.employees e on e.id = (r->>'e')::bigint
      left join lateral (select x.id, x.code from public.counterparties x
          where x.id = e.counterparty_id
             or (e.counterparty_id is null and upper(x.name) like upper('%' || split_part(e.full_name, ' ', 1) || ' ' || split_part(e.full_name, ' ', 2) || '%')
                 and x.code ~ '^\d{10}$')
          order by (x.id = e.counterparty_id) desc limit 1) cp on true
      left join lateral (select a.iban from public.counterparty_accounts a where a.counterparty_id = cp.id and a.iban ~ '^UA'
          order by a.main_manual desc nulls last, a.ops desc nulls last limit 1) ca on true
      where coalesce((r->>'fop_sum')::numeric, 0) > 0), '[]'::jsonb));
end $function$;
revoke all on function payroll_acts(date) from public, anon, authenticated, service_role;
grant execute on function payroll_acts(date) to authenticated;
grant execute on function payroll_acts(date) to service_role;
grant execute on function payroll_acts(date) to postgres;
CREATE OR REPLACE FUNCTION public.payroll_acts_setup(p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not app_private.has_section('salary') or not app_private.is_owner() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  update public.payroll_settings set
    customer_id = case when p ? 'customer_id' then nullif(p->>'customer_id', '')::uuid else customer_id end,
    service = case when p ? 'service' then nullif(btrim(p->>'service'), '') else service end,
    updated_at = now()
  where id = 1;
end $function$;
revoke all on function payroll_acts_setup(jsonb) from public, anon, authenticated, service_role;
grant execute on function payroll_acts_setup(jsonb) to authenticated;
grant execute on function payroll_acts_setup(jsonb) to service_role;
grant execute on function payroll_acts_setup(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.payroll_bank(p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m0 date := date_trunc('month', p_month)::date;
begin
  if not app_private.has_section('salary') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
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
      where (k.created_at at time zone 'Europe/Kiev')::date >= m0
        and (k.created_at at time zone 'Europe/Kiev')::date < (m0 + interval '1 month')::date), '[]'::jsonb));
end $function$;
revoke all on function payroll_bank(date) from public, anon, authenticated, service_role;
grant execute on function payroll_bank(date) to authenticated;
grant execute on function payroll_bank(date) to service_role;
grant execute on function payroll_bank(date) to postgres;
CREATE OR REPLACE FUNCTION public.payroll_get(p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m0 date := date_trunc('month', p_month)::date; s public.payroll_sheets; r jsonb;
begin
  if not app_private.has_section('salary') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into s from public.payroll_sheets where month = m0;
  r := app_private.payroll_rows(m0);
  return jsonb_build_object('month', m0, 'is_owner', app_private.is_owner(),
    'calc', app_private.payroll_calc_of(m0), 'rules', app_private.payroll_rules_of(m0),
    'sheet', case when s.id is null then jsonb_build_object('status', 'draft') else jsonb_build_object('id', s.id, 'number', 'ЗП' || lpad(s.id::text, 7, '0'), 'status', s.status,
      'sent_at', s.sent_at, 'sent_by', (select u.full_name from public.app_users u where u.user_id = s.sent_by),
      'approved_at', s.approved_at, 'approved_by', (select u.full_name from public.app_users u where u.user_id = s.approved_by)) end,
    'lines', r,
    'totals', (select jsonb_object_agg(k, v) from (select k, sum(coalesce((l->>k)::numeric, 0)) v from jsonb_array_elements(r) l,
       unnest(array['hours','night','base','night_pay','topup','bonus','tax','accrued','vacation','card','adv','pdfo','vs','esv','fine','withheld','paid_req','rest','cost']) k group by k) q));
end $function$;
revoke all on function payroll_get(date) from public, anon, authenticated, service_role;
grant execute on function payroll_get(date) to authenticated;
grant execute on function payroll_get(date) to service_role;
grant execute on function payroll_get(date) to postgres;
CREATE OR REPLACE FUNCTION public.payroll_set(p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m0 date := date_trunc('month', (p->>'month')::date)::date; v_f text := p->>'f'; v numeric; v_sid bigint; v_st text;
begin
  if not app_private.has_section('salary') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_f not in ('bonus', 'vacation', 'card', 'adv', 'fine', 'paid_req') then raise exception using errcode = '22023', message = 'bad_field'; end if;
  v := coalesce(nullif(p->>'v', '')::numeric, 0);
  if v < 0 or v > 10000000 then raise exception using errcode = '22023', message = 'bad_amount'; end if;
  select id, status into v_sid, v_st from public.payroll_sheets where month = m0;
  if v_st is not null and v_st <> 'draft' then raise exception using errcode = '22023', message = 'locked'; end if;
  if v_sid is null then insert into public.payroll_sheets(month) values (m0) returning id into v_sid; end if;
  insert into public.payroll_lines(sheet_id, employee_id) values (v_sid, (p->>'e')::bigint) on conflict do nothing;
  execute format('update public.payroll_lines set %I = $1 where sheet_id = $2 and employee_id = $3 and %I is distinct from $1', v_f, v_f)
    using round(v, 2), v_sid, (p->>'e')::bigint;
  update public.payroll_sheets set updated_at = now() where id = v_sid;
end $function$;
revoke all on function payroll_set(jsonb) from public, anon, authenticated, service_role;
grant execute on function payroll_set(jsonb) to authenticated;
grant execute on function payroll_set(jsonb) to service_role;
grant execute on function payroll_set(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.payroll_set_calc(p jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m0 date := date_trunc('month', (p->>'month')::date)::date; v text := p->>'calc'; s public.payroll_sheets;
begin
  if not app_private.has_section('salary') or not app_private.is_owner() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v not in ('law', 'file') then raise exception using errcode = '22023', message = 'bad_status'; end if;
  select * into s from public.payroll_sheets where month = m0;
  if s.id is null then insert into public.payroll_sheets(month, calc) values (m0, v); return v; end if;
  if s.status <> 'draft' then raise exception using errcode = '22023', message = 'locked'; end if;
  update public.payroll_sheets set calc = v, updated_at = now() where id = s.id and calc is distinct from v;
  return v;
end $function$;
revoke all on function payroll_set_calc(jsonb) from public, anon, authenticated, service_role;
grant execute on function payroll_set_calc(jsonb) to authenticated;
grant execute on function payroll_set_calc(jsonb) to service_role;
grant execute on function payroll_set_calc(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.payroll_status(p jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m0 date := date_trunc('month', (p->>'month')::date)::date; v_to text := p->>'to'; s public.payroll_sheets; r jsonb;
begin
  if not app_private.has_section('salary') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into s from public.payroll_sheets where month = m0;
  if s.id is null then insert into public.payroll_sheets(month, calc) values (m0, app_private.payroll_calc_of(m0)) returning * into s; end if;
  if v_to = 'pending' then
    if s.status <> 'draft' then raise exception using errcode = '22023', message = 'bad_status'; end if;
    if s.calc = 'law' and app_private.payroll_rules_of(m0) is null then raise exception using errcode = '22023', message = 'no_rules'; end if;
    r := app_private.payroll_rows(m0);
    if exists (select 1 from jsonb_array_elements(r) l where (l->>'hours')::numeric + (l->>'night')::numeric > 0 and l->>'rate' is null) then
      raise exception using errcode = '22023', message = 'no_rate'; end if;
    insert into public.payroll_lines(sheet_id, employee_id, fz_hours, fz_night, fz_rate, fz_adv, fz_card)
    select s.id, (l->>'e')::bigint, (l->>'hours')::numeric, (l->>'night')::numeric, nullif(l->>'rate', '')::numeric, nullif(l->>'adv_auto', '')::numeric,
           nullif(l->>'card_set', '')::numeric from jsonb_array_elements(r) l
    on conflict (sheet_id, employee_id) do update set fz_hours = excluded.fz_hours, fz_night = excluded.fz_night, fz_rate = excluded.fz_rate,
      fz_adv = excluded.fz_adv, fz_card = excluded.fz_card;
    update public.payroll_sheets set status = 'pending', sent_by = auth.uid(), sent_at = now(), updated_at = now(),
      rules = case when s.calc = 'law' then app_private.payroll_rules_of(m0) end where id = s.id;
  elsif v_to = 'approved' then
    if not app_private.is_owner() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    if s.status <> 'pending' then raise exception using errcode = '22023', message = 'bad_status'; end if;
    update public.payroll_sheets set status = 'approved', approved_by = auth.uid(), approved_at = now(), updated_at = now() where id = s.id;
  elsif v_to = 'draft' then
    if s.status = 'draft' then return 'draft'; end if;
    if s.status = 'approved' and not app_private.is_owner() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    update public.payroll_lines set fz_hours = null, fz_night = null, fz_rate = null, fz_adv = null, fz_card = null where sheet_id = s.id;
    update public.payroll_sheets set status = 'draft', approved_by = null, approved_at = null, rules = null, updated_at = now() where id = s.id;
  else raise exception using errcode = '22023', message = 'bad_status';
  end if;
  return v_to;
end $function$;
revoke all on function payroll_status(jsonb) from public, anon, authenticated, service_role;
grant execute on function payroll_status(jsonb) to authenticated;
grant execute on function payroll_status(jsonb) to service_role;
grant execute on function payroll_status(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.person_card(p_cp bigint DEFAULT NULL::bigint, p_id bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_tax text; v_name text; v_pid bigint; v_link bigint;
begin
  if not ((select app_private.has_section('bank')) or (select app_private.has_section('payments')) or (select app_private.has_section('salary'))) then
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
revoke all on function person_card(bigint,bigint) from public, anon, authenticated, service_role;
grant execute on function person_card(bigint,bigint) to authenticated;
grant execute on function person_card(bigint,bigint) to service_role;
grant execute on function person_card(bigint,bigint) to postgres;
CREATE OR REPLACE FUNCTION public.person_find(p_q text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare q text := btrim(coalesce(p_q, '')); d text := regexp_replace(coalesce(p_q, ''), '\D', '', 'g');
begin
  if not app_private.is_boss() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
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
revoke all on function person_find(text) from public, anon, authenticated, service_role;
grant execute on function person_find(text) to authenticated;
grant execute on function person_find(text) to service_role;
grant execute on function person_find(text) to postgres;
CREATE OR REPLACE FUNCTION public.person_link(p_person bigint, p_user uuid DEFAULT NULL::uuid, p_employee bigint DEFAULT NULL::bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not app_private.is_boss() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if p_user is not null then update public.app_users set person_id = p_person where user_id = p_user; end if;
  if p_employee is not null then update public.employees set person_id = p_person where id = p_employee; end if;
end $function$;
revoke all on function person_link(bigint,uuid,bigint) from public, anon, authenticated, service_role;
grant execute on function person_link(bigint,uuid,bigint) to authenticated;
grant execute on function person_link(bigint,uuid,bigint) to service_role;
grant execute on function person_link(bigint,uuid,bigint) to postgres;
CREATE OR REPLACE FUNCTION public.person_link_cp(p_person bigint, p_cp bigint, p_on boolean DEFAULT true)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not app_private.is_boss() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if p_on then update public.counterparties set person_id = p_person where id = p_cp;
  else update public.counterparties set person_id = null where id = p_cp and person_id = p_person; end if;
end $function$;
revoke all on function person_link_cp(bigint,bigint,boolean) from public, anon, authenticated, service_role;
grant execute on function person_link_cp(bigint,bigint,boolean) to authenticated;
grant execute on function person_link_cp(bigint,bigint,boolean) to service_role;
grant execute on function person_link_cp(bigint,bigint,boolean) to postgres;
CREATE OR REPLACE FUNCTION public.person_link_emp(p_person bigint, p_emp bigint, p_on boolean DEFAULT true)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not app_private.is_boss() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if p_on then update public.employees set person_id = p_person where id = p_emp;
  else update public.employees set person_id = null where id = p_emp and person_id = p_person; end if;
end $function$;
revoke all on function person_link_emp(bigint,bigint,boolean) from public, anon, authenticated, service_role;
grant execute on function person_link_emp(bigint,bigint,boolean) to authenticated;
grant execute on function person_link_emp(bigint,bigint,boolean) to service_role;
grant execute on function person_link_emp(bigint,bigint,boolean) to postgres;
CREATE OR REPLACE FUNCTION public.person_link_user(p_user uuid, p_person bigint DEFAULT NULL::bigint, p_tax text DEFAULT NULL::text, p_name text DEFAULT NULL::text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id bigint := p_person; v_tax text := nullif(regexp_replace(coalesce(p_tax, ''), '\D', '', 'g'), '');
begin
  if not app_private.is_boss() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_id is null and v_tax is not null then
    if v_tax !~ '^\d{10}$' then raise exception using errcode = '22023', message = 'bad_tax_id'; end if;
    select id into v_id from public.persons where tax_id = v_tax;
    if v_id is null then
      if length(btrim(coalesce(p_name, ''))) < 2 then raise exception using errcode = '22023', message = 'bad_name'; end if;
      insert into public.persons(full_name, tax_id) values (btrim(p_name), v_tax) returning id into v_id;
    end if;
  end if;
  update public.app_users set person_id = v_id where user_id = p_user;
  return v_id;
end $function$;
revoke all on function person_link_user(uuid,bigint,text,text) from public, anon, authenticated, service_role;
grant execute on function person_link_user(uuid,bigint,text,text) to authenticated;
grant execute on function person_link_user(uuid,bigint,text,text) to service_role;
grant execute on function person_link_user(uuid,bigint,text,text) to postgres;
CREATE OR REPLACE FUNCTION public.person_skip(p_subject text, p_target text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not app_private.is_boss() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if p_subject !~ '^(p|u|cp):[0-9a-f-]+$' or p_target !~ '^(cp|emp|p|tax):[0-9a-f-]+$' then raise exception using errcode = '22023', message = 'bad_value'; end if;
  insert into public.person_link_skips(subject, target) values (p_subject, p_target) on conflict do nothing;
end $function$;
revoke all on function person_skip(text,text) from public, anon, authenticated, service_role;
grant execute on function person_skip(text,text) to authenticated;
grant execute on function person_skip(text,text) to service_role;
grant execute on function person_skip(text,text) to postgres;
CREATE OR REPLACE FUNCTION public.person_suggest_cp(p_cp bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_pid bigint; v_code text; v_name text;
begin
  if not app_private.is_boss() then return null; end if;
  select person_id, code, name into v_pid, v_code, v_name from public.counterparties where id = p_cp;
  if v_pid is null and v_code ~ '^\d{10}$' then select id into v_pid from public.persons where tax_id = v_code; end if;
  if v_pid is not null then return jsonb_build_object('person_id', v_pid, 'similar', app_private.person_similar(v_pid)); end if;
  if v_code ~ '^\d{10}$' then return jsonb_build_object('person_id', null, 'people', '[]'::jsonb); end if;
  return jsonb_build_object('person_id', null, 'people', app_private.persons_like(v_name, 'cp:' || p_cp));
end $function$;
revoke all on function person_suggest_cp(bigint) from public, anon, authenticated, service_role;
grant execute on function person_suggest_cp(bigint) to authenticated;
grant execute on function person_suggest_cp(bigint) to service_role;
grant execute on function person_suggest_cp(bigint) to postgres;
CREATE OR REPLACE FUNCTION public.person_suggest_users()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when not app_private.is_boss() then '{}'::jsonb else coalesce((select jsonb_object_agg(u.user_id::text, s) from (
    select u.user_id, case when u.person_id is not null then app_private.person_similar(u.person_id)
      else app_private.persons_like(u.full_name, 'u:' || u.user_id) end s
    from public.app_users u where u.status in ('active', 'pending')) u where jsonb_array_length(u.s) > 0), '{}'::jsonb) end $function$;
revoke all on function person_suggest_users() from public, anon, authenticated, service_role;
grant execute on function person_suggest_users() to authenticated;
grant execute on function person_suggest_users() to service_role;
grant execute on function person_suggest_users() to postgres;
CREATE OR REPLACE FUNCTION public.person_users()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when not app_private.is_boss() then '{}'::jsonb else coalesce(
    (select jsonb_object_agg(u.user_id::text, app_private.person_links(u.person_id)) from public.app_users u where u.person_id is not null), '{}'::jsonb) end $function$;
revoke all on function person_users() from public, anon, authenticated, service_role;
grant execute on function person_users() to authenticated;
grant execute on function person_users() to service_role;
grant execute on function person_users() to postgres;
CREATE OR REPLACE FUNCTION public.pos_terminals_list()
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.pos_terminals_list() $function$;
revoke all on function pos_terminals_list() from public, anon, authenticated, service_role;
grant execute on function pos_terminals_list() to authenticated;
grant execute on function pos_terminals_list() to service_role;
grant execute on function pos_terminals_list() to postgres;
CREATE OR REPLACE FUNCTION public.receipt_doc(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare m text := app_private.receipt_meta(p->>'kind'); r public.onec_raw; d jsonb; goods jsonb; tabs jsonb := '{}'; k text; doc text; con text; bal numeric; op record;
  day date := nullif(left(p->>'at', 10), '')::date;
begin
  if not app_private.receipts_ok() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if p->>'id' is not null then
    select * into r from public.onec_raw where meta = m and id = p->>'id';
  elsif day is not null then
    -- номер и дата из ордера: ищем только среди документов тех дней (быстро)
    select * into r from public.onec_raw where meta = m and kind = 'doc'
       and doc_at >= (day - 1)::timestamp at time zone 'Europe/Kyiv' and doc_at < (day + 2)::timestamp at time zone 'Europe/Kyiv'
       and data->>'Номер' = p->>'no' order by doc_at desc limit 1;
  end if;
  if r.id is null and p->>'id' is null then
    select * into r from public.onec_raw where meta = m and data->>'Номер' = p->>'no' order by doc_at desc limit 1;
  end if;
  if r.id is null then return null; end if;
  d := r.data; doc := m || ':' || r.id; con := split_part(d->>'ДоговорКонтрагента', ':', 2);
  -- Товары: артикул и код из номенклатуры, единица мест и обычная единица
  select coalesce(jsonb_agg(jsonb_build_object('n', (e->>'НомерСтроки')::int,
      'article', coalesce(nullif(g.article, ''), nullif(gr.data->>'Артикул', '')), 'code', coalesce(g.no_1c, gr.data->>'Код'), 'goods_id', g.id,
      'name', coalesce(gr.data->>'Наименование', g.name), 'supplier_name', nullif(e->>'НаименованиеПоставщика', ''),
      'unit_pl', app_private.onec_ref_name(e->>'ЕдиницаИзмеренияМест'), 'places', nullif((e->>'КоличествоМест')::numeric, 0),
      'qty', (e->>'Количество')::numeric, 'unit', app_private.onec_ref_name(e->>'ЕдиницаИзмерения'), 'coef', (e->>'Коэффициент')::numeric,
      'price', (e->>'Цена')::numeric, 'retail', nullif((e->>'ЦенаВРознице')::numeric, 0), 'sum', (e->>'Сумма')::numeric,
      'disc', nullif((e->>'ПроцентСкидкиНаценки')::numeric, 0),
      'vat_rate', app_private.onec_enum_ru(e->>'СтавкаНДС'), 'vat', nullif((e->>'СуммаНДС')::numeric, 0),
      'wh', app_private.onec_ref_name(e->>'Склад'), 'series', app_private.onec_ref_name(e->>'СерияНоменклатуры'),
      'char', app_private.onec_ref_name(e->>'ХарактеристикаНоменклатуры')) order by (e->>'НомерСтроки')::int), '[]')
    into goods
    from jsonb_array_elements(coalesce(d->'ТЧ.Товары', '[]')) e
    left join public.onec_raw gr on gr.meta = 'Справочник.Номенклатура' and gr.id = split_part(e->>'Номенклатура', ':', 2)
    left join public.goods g on g.code_1c = split_part(e->>'Номенклатура', ':', 2);
  for k in select key from jsonb_each(d) where key like 'ТЧ.%' and key not in ('ТЧ.Товары') loop
    tabs := tabs || jsonb_build_object(substr(k, 4), (select coalesce(jsonb_agg(app_private.onec_row(e) order by (e->>'НомерСтроки')::int), '[]') from jsonb_array_elements(d->k) e));
  end loop;
  select coalesce(sum(amt), 0) into bal from app_private.settle_mov where contract = con;
  select * into op from app_private.settle_opening where contract = con;
  return jsonb_build_object('id', r.id, 'kind', coalesce(p->>'kind', 'main'), 'no', d->>'Номер', 'at', r.doc_at, 'posted', coalesce((d->>'Проведен')::boolean, false),
    'u', coalesce((d->>'ОтражатьВУправленческомУчете')::boolean, false), 'b', coalesce((d->>'ОтражатьВБухгалтерскомУчете')::boolean, false),
    'op', app_private.onec_enum_ru(d->>'ВидОперации'), 'vp', app_private.onec_enum_ru(d->>'ВидПоступления'),
    'org', app_private.onec_ref_name(d->>'Организация'), 'org_id', (select o.company_id from public.onec_orgs o where o.code_1c = split_part(d->>'Организация', ':', 2)),
    'cp', app_private.onec_cp_name(d->>'Контрагент'), 'cp_del', app_private.onec_cp_del(d->>'Контрагент'), 'cp_id', (select o.counterparty_id from public.onec_partners o where o.code_1c = split_part(d->>'Контрагент', ':', 2)),
    'cp_code', (select o.code from public.onec_partners o where o.code_1c = split_part(d->>'Контрагент', ':', 2)),
    'contract', app_private.onec_ref_name(d->>'ДоговорКонтрагента'), 'contract_code', (select c.code from public.onec_contracts c where c.code_1c = con), 'contract_1c', con,
    'wh', app_private.onec_ref_name(coalesce(d->>'Склад', d->'ТЧ.Товары'->0->>'Склад')),
    'order', (select x.data->>'Номер' from public.onec_raw x where x.meta = split_part(d->>'Сделка', ':', 1) and x.id = split_part(d->>'Сделка', ':', 2)),
    'sum', (d->>'СуммаДокумента')::numeric, 'cur', coalesce(app_private.onec_ref_name(d->>'ВалютаДокумента'), 'грн'),
    'vat_on', coalesce((d->>'УчитыватьНДС')::boolean, false), 'vat_in', coalesce((d->>'СуммаВключаетНДС')::boolean, false),
    'vat', (select sum((e->>'СуммаНДС')::numeric) from jsonb_each(d) t(k, v), jsonb_array_elements(case when t.k like 'ТЧ.%' and jsonb_typeof(t.v) = 'array' then t.v else '[]' end) e),
    'price_type', app_private.onec_ref_name(coalesce(d->>'ТипЦен', d->>'ТипЦенЗаМолоко')),
    'in_no', nullif(d->>'НомерВходящегоДокумента', ''), 'in_at', d->>'ДатаВходящегоДокумента',
    'dept', app_private.onec_ref_name(d->>'Подразделение'), 'resp', app_private.onec_ref_name(d->>'Ответственный'),
    'shipper', app_private.onec_ref_name(d->>'Грузоотправитель'), 'consignee', app_private.onec_ref_name(d->>'Грузополучатель'),
    'got', nullif(d->>'Получил', ''), 'addr', nullif(d->>'АдресДоставки', ''), 'agent', app_private.onec_ref_name(d->>'PRO1C_Агент'),
    'comment', nullif(d->>'Комментарий', ''),
    'goods', goods, 'tabs', tabs,
    'settle', jsonb_build_object('doc', (select jsonb_build_object('amt', sum(sd.amt), 'open', sum(sd.open)) from app_private.settle_doc sd where sd.doc = doc),
      'links', app_private.settle_doc_info(doc), 'balance', bal, 'opening', op.amt, 'opening_act', op.act_no, 'opening_from', op.act_from));
end $function$;
revoke all on function receipt_doc(jsonb) from public, anon, authenticated, service_role;
grant execute on function receipt_doc(jsonb) to authenticated;
grant execute on function receipt_doc(jsonb) to service_role;
grant execute on function receipt_doc(jsonb) to postgres;
grant execute on function receipt_doc(jsonb) to public;
CREATE OR REPLACE FUNCTION public.receipt_filters(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m text := app_private.receipt_meta(p->>'kind');
begin
  if not app_private.receipts_ok() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return jsonb_build_object(
    'ops', case when m = 'Документ.ПоступлениеТоваровУслуг' then
       '[{"id":"ПокупкаКомиссия","name":"Покупка, комиссия"},{"id":"ВПереработку","name":"В переработку"},{"id":"Оборудование","name":"Оборудование"},{"id":"ОбъектыСтроительства","name":"Объекты строительства"},{"id":"БланкиСтрогогоУчета","name":"Бланки строгого учета"}]'::jsonb
      when m = 'Документ.ПоступлениеТоваровУслугВНТТ' then '[{"id":"ОтПоставщика","name":"От поставщика"}]'::jsonb else '[]'::jsonb end,
    'orgs', (select coalesce(jsonb_agg(jsonb_build_object('id', o.code_1c, 'name', coalesce(nullif(o.our_name, ''), o.name)) order by coalesce(nullif(o.our_name, ''), o.name)), '[]')
             from public.onec_orgs o where not o.deleted));
end $function$;
revoke all on function receipt_filters(jsonb) from public, anon, authenticated, service_role;
grant execute on function receipt_filters(jsonb) to authenticated;
grant execute on function receipt_filters(jsonb) to service_role;
grant execute on function receipt_filters(jsonb) to postgres;
grant execute on function receipt_filters(jsonb) to public;
CREATE OR REPLACE FUNCTION public.receipt_journal(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m text := app_private.receipt_meta(p->>'kind'); a timestamptz; b timestamptz; q text := nullif(btrim(p->>'q'), '');
  cps text[]; cpq text[]; lim int := least(coalesce((p->>'lim')::int, 200), 1000); off int := coalesce((p->>'off')::int, 0); res jsonb; tot jsonb;
  cp_id bigint := nullif(p->>'cp', '')::bigint; op text := nullif(p->>'op', ''); org text := nullif(p->>'org', ''); unpaid boolean := coalesce((p->>'unpaid')::boolean, false);
begin
  if not app_private.receipts_ok() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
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
revoke all on function receipt_journal(jsonb) from public, anon, authenticated, service_role;
grant execute on function receipt_journal(jsonb) to authenticated;
grant execute on function receipt_journal(jsonb) to service_role;
grant execute on function receipt_journal(jsonb) to postgres;
grant execute on function receipt_journal(jsonb) to public;
CREATE OR REPLACE FUNCTION public.report_accountable(p jsonb)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select app_private.report_accountable(p) $function$;
revoke all on function report_accountable(jsonb) from public, anon, authenticated, service_role;
grant execute on function report_accountable(jsonb) to authenticated;
grant execute on function report_accountable(jsonb) to service_role;
grant execute on function report_accountable(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.report_costs(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.report_costs(p) $function$;
revoke all on function report_costs(jsonb) from public, anon, authenticated, service_role;
grant execute on function report_costs(jsonb) to authenticated;
grant execute on function report_costs(jsonb) to service_role;
grant execute on function report_costs(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.report_gl(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.report_gl(p) $function$;
revoke all on function report_gl(jsonb) from public, anon, authenticated, service_role;
grant execute on function report_gl(jsonb) to authenticated;
grant execute on function report_gl(jsonb) to service_role;
grant execute on function report_gl(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.report_gl_docs(p jsonb)
 RETURNS json
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.report_gl_docs(p) $function$;
revoke all on function report_gl_docs(jsonb) from public, anon, authenticated, service_role;
grant execute on function report_gl_docs(jsonb) to authenticated;
grant execute on function report_gl_docs(jsonb) to service_role;
grant execute on function report_gl_docs(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.sales_catalog(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with t as (select app_private.client_price_type(nullif(p->>'client','')::bigint) pt)
  select case when not app_private.has_section('sales') then null else coalesce((select jsonb_agg(jsonb_build_object(
    'id', g.id, 'no', g.no_1c, 'name', g.name, 'article', g.article, 'unit', g.unit,
    'price', coalesce((select gp.price from public.goods_prices gp, t where gp.goods_id = g.id and gp.price_type_id = t.pt), g.price),
    'group', gg.name, 'gno', gg.no_1c, 'gid', gg.id, 'active', g.active, 'stock_1c', g.stock_1c)
    order by gg.sort, gg.name nulls last, g.sort, g.name)
  from public.goods g left join public.goods_groups gg on gg.id = g.group_id
  where g.active or coalesce((p->>'all')::boolean, false)), '[]') end $function$;
revoke all on function sales_catalog(jsonb) from public, anon, authenticated, service_role;
grant execute on function sales_catalog(jsonb) to authenticated;
grant execute on function sales_catalog(jsonb) to service_role;
grant execute on function sales_catalog(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.sales_clients(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_ag bigint := app_private.my_agent(); v_q text := lower(btrim(coalesce(p->>'q','')));
begin
  if not app_private.has_section('sales') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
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
revoke all on function sales_clients(jsonb) from public, anon, authenticated, service_role;
grant execute on function sales_clients(jsonb) to authenticated;
grant execute on function sales_clients(jsonb) to service_role;
grant execute on function sales_clients(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.sales_order_get(p_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_ag bigint := app_private.my_agent(); r jsonb;
begin
  if not app_private.has_section('sales') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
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
revoke all on function sales_order_get(bigint) from public, anon, authenticated, service_role;
grant execute on function sales_order_get(bigint) to authenticated;
grant execute on function sales_order_get(bigint) to service_role;
grant execute on function sales_order_get(bigint) to postgres;
CREATE OR REPLACE FUNCTION public.sales_order_save(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_ag bigint := app_private.my_agent(); v_mgr boolean := app_private.sales_manage();
  v_id bigint := nullif(p->>'id','')::bigint; v_cp bigint := nullif(p->>'counterparty_id','')::bigint;
  v_route bigint; v_agent bigint; o record; l jsonb; v_g record; n int := 0; v_qty numeric; v_pt bigint; v_price numeric;
begin
  if not app_private.has_section('sales') or coalesce(app_private.is_director(), false) then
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
revoke all on function sales_order_save(jsonb) from public, anon, authenticated, service_role;
grant execute on function sales_order_save(jsonb) to authenticated;
grant execute on function sales_order_save(jsonb) to service_role;
grant execute on function sales_order_save(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.sales_order_status(p_id bigint, p_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_ag bigint := app_private.my_agent(); o record;
begin
  if not app_private.has_section('sales') or coalesce(app_private.is_director(), false) then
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
revoke all on function sales_order_status(bigint,text) from public, anon, authenticated, service_role;
grant execute on function sales_order_status(bigint,text) to authenticated;
grant execute on function sales_order_status(bigint,text) to service_role;
grant execute on function sales_order_status(bigint,text) to postgres;
CREATE OR REPLACE FUNCTION public.sales_orders_list(p jsonb DEFAULT '{}'::jsonb)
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
  if not app_private.has_section('sales') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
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
revoke all on function sales_orders_list(jsonb) from public, anon, authenticated, service_role;
grant execute on function sales_orders_list(jsonb) to authenticated;
grant execute on function sales_orders_list(jsonb) to service_role;
grant execute on function sales_orders_list(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.sales_setup(p jsonb DEFAULT '{}'::jsonb)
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
revoke all on function sales_setup(jsonb) from public, anon, authenticated, service_role;
grant execute on function sales_setup(jsonb) to authenticated;
grant execute on function sales_setup(jsonb) to service_role;
grant execute on function sales_setup(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.site_operations_summary(p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date, p_company text DEFAULT NULL::text, p_account text DEFAULT NULL::text, p_direction text DEFAULT NULL::text, p_q text DEFAULT NULL::text, p_acc text DEFAULT NULL::text)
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
revoke all on function site_operations_summary(date,date,text,text,text,text,text) from public, anon, authenticated, service_role;
grant execute on function site_operations_summary(date,date,text,text,text,text,text) to authenticated;
grant execute on function site_operations_summary(date,date,text,text,text,text,text) to service_role;
grant execute on function site_operations_summary(date,date,text,text,text,text,text) to postgres;
CREATE OR REPLACE FUNCTION public.spend_bank_status(p_id bigint)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.spend_bank_status(p_id) $function$;
revoke all on function spend_bank_status(bigint) from public, anon, authenticated, service_role;
grant execute on function spend_bank_status(bigint) to authenticated;
grant execute on function spend_bank_status(bigint) to service_role;
grant execute on function spend_bank_status(bigint) to postgres;
CREATE OR REPLACE FUNCTION public.spend_overview()
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select app_private.spend_overview() $function$;
revoke all on function spend_overview() from public, anon, authenticated, service_role;
grant execute on function spend_overview() to authenticated;
grant execute on function spend_overview() to service_role;
grant execute on function spend_overview() to postgres;
CREATE OR REPLACE FUNCTION public.spend_recipients(q text)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select app_private.spend_recipients(q) $function$;
revoke all on function spend_recipients(text) from public, anon, authenticated, service_role;
grant execute on function spend_recipients(text) to authenticated;
grant execute on function spend_recipients(text) to service_role;
grant execute on function spend_recipients(text) to postgres;
CREATE OR REPLACE FUNCTION public.spend_send_to_bank(p_id bigint)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.spend_send_to_bank(p_id) $function$;
revoke all on function spend_send_to_bank(bigint) from public, anon, authenticated, service_role;
grant execute on function spend_send_to_bank(bigint) to authenticated;
grant execute on function spend_send_to_bank(bigint) to service_role;
grant execute on function spend_send_to_bank(bigint) to postgres;
CREATE OR REPLACE FUNCTION public.spend_sources()
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select app_private.spend_sources() $function$;
revoke all on function spend_sources() from public, anon, authenticated, service_role;
grant execute on function spend_sources() to authenticated;
grant execute on function spend_sources() to service_role;
grant execute on function spend_sources() to postgres;
CREATE OR REPLACE FUNCTION public.staff_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not app_private.has_section('salary') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return jsonb_build_object(
    'staff', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'full_name', e.full_name, 'position', e.position, 'dept', e.dept, 'company_id', e.company_id,
        'counterparty_id', e.counterparty_id, 'hired_on', e.hired_on, 'fired_on', e.fired_on, 'note', e.note, 'esv_no_min', e.esv_no_min, 'is_fop', e.is_fop,
        'tax_id', e.tax_id, 'iban', e.iban, 'contract_no', e.contract_no, 'contract_on', e.contract_on, 'card_net', e.card_net,
        'onec', coalesce((select jsonb_agg(o.code order by o.code) from public.onec_persons o where e.person_id is not null and o.person_id = e.person_id and not o.is_group), '[]'::jsonb),
        'rate', app_private.emp_rate(e.id, current_date),
        'rates', coalesce((select jsonb_agg(jsonb_build_object('from', r.from_month, 'rate', r.rate) order by r.from_month desc)
                           from public.employee_rates r where r.employee_id = e.id), '[]'::jsonb))
      order by (e.fired_on is not null and e.fired_on < current_date), e.sort, e.full_name) from public.employees e), '[]'::jsonb),
    'companies', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.name) from public.bank_companies c where c.active), '[]'::jsonb),
    'min_hour', (select r.mzp_hour from public.payroll_rules r where r.valid_from <= current_date order by r.valid_from desc limit 1));
end $function$;
revoke all on function staff_list() from public, anon, authenticated, service_role;
grant execute on function staff_list() to authenticated;
grant execute on function staff_list() to service_role;
grant execute on function staff_list() to postgres;
CREATE OR REPLACE FUNCTION public.staff_save(p jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id bigint := nullif(p->>'id', '')::bigint; r jsonb; v_from date;
  v_tax text := nullif(regexp_replace(coalesce(p->>'tax_id', ''), '\s', '', 'g'), '');
  v_iban text := nullif(upper(regexp_replace(coalesce(p->>'iban', ''), '\s', '', 'g')), '');
begin
  if not app_private.has_section('salary') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if char_length(btrim(coalesce(p->>'full_name', ''))) < 2 then raise exception using errcode = '22023', message = 'bad_name'; end if;
  if v_tax is not null and v_tax !~ '^\d{10}$' then raise exception using errcode = '22023', message = 'bad_tax_id'; end if;
  if v_iban is not null and v_iban !~ '^UA\d{27}$' then raise exception using errcode = '22023', message = 'bad_iban'; end if;
  if v_id is null then
    insert into public.employees(full_name, position, dept, company_id, hired_on, fired_on, note, sort, esv_no_min, is_fop, tax_id, iban, contract_no, contract_on)
    values (btrim(p->>'full_name'), nullif(btrim(p->>'position'), ''), coalesce(nullif(btrim(p->>'dept'), ''), 'Производство'),
            nullif(p->>'company_id', '')::uuid, nullif(p->>'hired_on', '')::date, nullif(p->>'fired_on', '')::date, nullif(btrim(p->>'note'), ''),
            (select coalesce(max(sort), 0) + 1 from public.employees), coalesce((p->>'esv_no_min')::boolean, false), coalesce((p->>'is_fop')::boolean, false),
            v_tax, v_iban, nullif(btrim(p->>'contract_no'), ''), nullif(p->>'contract_on', '')::date)
    returning id into v_id;
  else
    update public.employees set full_name = btrim(p->>'full_name'), position = nullif(btrim(p->>'position'), ''),
      dept = coalesce(nullif(btrim(p->>'dept'), ''), 'Производство'), company_id = nullif(p->>'company_id', '')::uuid,
      hired_on = nullif(p->>'hired_on', '')::date, fired_on = nullif(p->>'fired_on', '')::date, note = nullif(btrim(p->>'note'), ''),
      esv_no_min = case when p ? 'esv_no_min' then coalesce((p->>'esv_no_min')::boolean, false) else esv_no_min end,
      is_fop = case when p ? 'is_fop' then coalesce((p->>'is_fop')::boolean, false) else is_fop end,
      tax_id = case when p ? 'tax_id' then v_tax else tax_id end,
      iban = case when p ? 'iban' then v_iban else iban end,
      contract_no = case when p ? 'contract_no' then nullif(btrim(p->>'contract_no'), '') else contract_no end,
      contract_on = case when p ? 'contract_on' then nullif(p->>'contract_on', '')::date else contract_on end,
      updated_at = now()
    where id = v_id;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  end if;
  if p ? 'rates' then
    delete from public.employee_rates where employee_id = v_id
      and from_month not in (select date_trunc('month', (x->>'from')::date)::date from jsonb_array_elements(p->'rates') x);
    for r in select * from jsonb_array_elements(p->'rates') loop
      if (r->>'rate')::numeric < 0 then raise exception using errcode = '22023', message = 'bad_rate'; end if;
      v_from := date_trunc('month', (r->>'from')::date)::date;
      insert into public.employee_rates(employee_id, from_month, rate) values (v_id, v_from, (r->>'rate')::numeric)
      on conflict (employee_id, from_month) do update set rate = excluded.rate where public.employee_rates.rate is distinct from excluded.rate;
    end loop;
  end if;
  perform app_private.staff_save_card(v_id, p);
  return v_id;
end $function$;
revoke all on function staff_save(jsonb) from public, anon, authenticated, service_role;
grant execute on function staff_save(jsonb) to authenticated;
grant execute on function staff_save(jsonb) to service_role;
grant execute on function staff_save(jsonb) to postgres;
CREATE OR REPLACE FUNCTION public.timesheet_month(p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m0 date := date_trunc('month', p_month)::date; m1 date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
begin
  if not app_private.has_section('salary') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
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
      where e.in_timesheet and (e.hired_on is null or e.hired_on <= m1) and (e.fired_on is null or e.fired_on >= m0)
         or exists (select 1 from public.timesheet t where t.employee_id = e.id and t.day between m0 and m1)) s), '[]'::jsonb));
end $function$;
revoke all on function timesheet_month(date) from public, anon, authenticated, service_role;
grant execute on function timesheet_month(date) to authenticated;
grant execute on function timesheet_month(date) to service_role;
grant execute on function timesheet_month(date) to postgres;
CREATE OR REPLACE FUNCTION public.timesheet_set(p jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c jsonb; v_n int := 0; v_h numeric; v_ni numeric;
begin
  if not app_private.has_section('salary') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if jsonb_array_length(coalesce(p->'cells', '[]'::jsonb)) > 3000 then raise exception using errcode = '22023', message = 'too_many'; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p->'cells', '[]'::jsonb)) x join public.payroll_sheets s
             on s.month = date_trunc('month', (x->>'d')::date)::date and s.status <> 'draft') then
    raise exception using errcode = '22023', message = 'locked'; end if;
  for c in select * from jsonb_array_elements(coalesce(p->'cells', '[]'::jsonb)) loop
    v_h := coalesce(nullif(c->>'h', '')::numeric, 0); v_ni := coalesce(nullif(c->>'n', '')::numeric, 0);
    if v_h < 0 or v_ni < 0 or v_h + v_ni > 24 then raise exception using errcode = '22023', message = 'bad_hours'; end if;
    if v_h = 0 and v_ni = 0 then
      delete from public.timesheet where employee_id = (c->>'e')::bigint and day = (c->>'d')::date;
    else
      insert into public.timesheet(employee_id, day, hours, night, updated_by, updated_at)
      values ((c->>'e')::bigint, (c->>'d')::date, v_h, v_ni, auth.uid(), now())
      on conflict (employee_id, day) do update set hours = excluded.hours, night = excluded.night, updated_by = excluded.updated_by, updated_at = now();
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $function$;
revoke all on function timesheet_set(jsonb) from public, anon, authenticated, service_role;
grant execute on function timesheet_set(jsonb) to authenticated;
grant execute on function timesheet_set(jsonb) to service_role;
grant execute on function timesheet_set(jsonb) to postgres;

create or replace view site_account_stats as  SELECT account,
    max(op_at) AS last_op_at,
    max(op_date) AS last_op_date,
    count(*) AS operations
   FROM site_operations
  GROUP BY account;
alter view site_account_stats reset (security_invoker, security_barrier);
alter view site_account_stats set (security_invoker=true);
create or replace view site_counterparties as  SELECT c.id,
    c.code,
    c.name,
    c.kind,
    c.company_id,
    c.note,
    c.names,
    c.first_op,
    c.last_op,
    ( SELECT count(*) AS count
           FROM counterparty_accounts a
          WHERE (a.counterparty_id = c.id)) AS accounts,
    COALESCE(s.ops, (0)::bigint) AS ops,
    COALESCE(s.income, (0)::numeric) AS income,
    COALESCE(s.expense, (0)::numeric) AS expense,
    s.companies,
    c.parent_id,
    pc.name AS parent_name,
    ( SELECT count(*) AS count
           FROM counterparties ch
          WHERE (ch.parent_id = c.id)) AS children,
    c.shop_no,
    c.automated,
    c.point_id,
    cp.city AS point_city,
    c.no_1c
   FROM (((counterparties c
     LEFT JOIN counterparties pc ON ((pc.id = c.parent_id)))
     LEFT JOIN cash_points cp ON ((cp.id = c.point_id)))
     LEFT JOIN LATERAL ( SELECT count(*) AS ops,
            sum(
                CASE
                    WHEN (t.direction = 'C'::text) THEN t.amount_uah
                    ELSE (0)::numeric
                END) AS income,
            sum(
                CASE
                    WHEN (t.direction = 'D'::text) THEN t.amount_uah
                    ELSE (0)::numeric
                END) AS expense,
            array_agg(DISTINCT t.owner_tax_id) AS companies
           FROM bank_transactions t
          WHERE (t.counterparty_id = c.id)) s ON (true))
  WHERE (( SELECT app_private.has_section('bank'::text) AS has_section) OR ( SELECT app_private.has_section('payments'::text) AS has_section) OR ( SELECT app_private.has_section('cash'::text) AS has_section) OR ( SELECT app_private.has_section('requests'::text) AS has_section));
alter view site_counterparties reset (security_invoker, security_barrier);
create or replace view site_monthly as  SELECT (date_trunc('month'::text, (to_date(source_dat_od, 'DD.MM.YYYY'::text))::timestamp with time zone))::date AS month,
    owner_tax_id AS company_code,
    currency,
    sum(income) AS income,
    sum(expense) AS expense,
    count(*) AS operations
   FROM bank_transactions t
  GROUP BY ((date_trunc('month'::text, (to_date(source_dat_od, 'DD.MM.YYYY'::text))::timestamp with time zone))::date), owner_tax_id, currency;
alter view site_monthly reset (security_invoker, security_barrier);
alter view site_monthly set (security_invoker=true);
create or replace view site_monthly_accounts as  SELECT (date_trunc('month'::text, (op_date)::timestamp with time zone))::date AS month,
    account,
    company_code,
    currency,
    sum(income) AS income,
    sum(expense) AS expense,
    count(*) AS operations
   FROM site_operations
  GROUP BY ((date_trunc('month'::text, (op_date)::timestamp with time zone))::date), account, company_code, currency;
alter view site_monthly_accounts reset (security_invoker, security_barrier);
alter view site_monthly_accounts set (security_invoker=true);
create or replace view site_operations as  SELECT t.id,
    app_private.dmy(t.source_dat_od) AS op_date,
        CASE
            WHEN (t.source_date_time_dat_od_tim_p ~ '^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}'::text) THEN ((to_date(substr(t.source_date_time_dat_od_tim_p, 1, 10), 'DD.MM.YYYY'::text) + (substr(t.source_date_time_dat_od_tim_p, 12, 5))::time without time zone) AT TIME ZONE 'Europe/Kyiv'::text)
            ELSE NULL::timestamp with time zone
        END AS op_at,
    COALESCE(co.name, c.name) AS company,
    t.owner_tax_id AS company_code,
    t.account,
    c.name AS account_name,
    t.currency,
    t.direction,
    t.amount,
    t.income,
    t.expense,
    t.amount_uah,
    t.source_aut_cntr_nam AS counterparty,
    t.source_aut_cntr_crf AS counterparty_code,
    t.source_aut_cntr_acc AS counterparty_account,
    t.source_aut_cntr_mfo_name AS counterparty_bank,
    t.source_osnd AS purpose,
    t.source_num_doc AS doc_number,
    t.source_pr_pr AS status,
    t.counterparty_id,
    t.doc_no,
    t.bank_ref,
    t.acc
   FROM ((bank_transactions t
     LEFT JOIN bank_connections c ON ((c.id = t.connection_id)))
     LEFT JOIN bank_companies co ON ((co.id = c.company_id)));
alter view site_operations reset (security_invoker, security_barrier);
alter view site_operations set (security_invoker=true);
create or replace view site_operations_x as  SELECT id,
    op_date,
    op_at,
    company,
    company_code,
    account,
    account_name,
    currency,
    direction,
    amount,
    income,
    expense,
    amount_uah,
    counterparty,
    counterparty_code,
    counterparty_account,
    counterparty_bank,
    purpose,
    doc_number,
    status,
    counterparty_id,
    doc_no,
    bank_ref,
        CASE
            WHEN ((counterparty_code IS NOT NULL) AND (counterparty_code IN ( SELECT site_companies.code
               FROM site_companies))) THEN 'own'::text
            WHEN (purpose ~* 'готівкові надходження власних коштів'::text) THEN 'cash'::text
            WHEN ((purpose ~* 'зняття (готівки|виручки)'::text) AND (purpose !~* 'коміс'::text)) THEN 'cash'::text
            WHEN (counterparty ~* '^каса приватбанку'::text) THEN 'cash'::text
            ELSE NULL::text
        END AS internal_kind
   FROM site_operations o;
alter view site_operations_x reset (security_invoker, security_barrier);
alter view site_operations_x set (security_invoker=true);
drop policy if exists "own row" on public.app_users;
drop policy if exists "audit_log_owner_reads" on public.audit_log;
drop policy if exists "bank section read" on public.bank_balances;
drop policy if exists "bank section read" on public.bank_companies;
drop policy if exists "bank section read" on public.bank_connections;
drop policy if exists "bank_daily_read" on public.bank_daily;
drop policy if exists "bpp_read" on public.bank_payroll_packets;
drop policy if exists "bpr_read" on public.bank_payroll_records;
drop policy if exists "bank section read" on public.bank_transactions;
drop policy if exists "payments or cash read desks" on public.cash_desks;
drop policy if exists "cash reads journal" on public.cash_ops;
drop policy if exists "counterparties read" on public.counterparties;
drop policy if exists "counterparty accounts read" on public.counterparty_accounts;
drop policy if exists "salary read rates" on public.employee_rates;
drop policy if exists "salary read employees" on public.employees;
drop policy if exists "exchange log read" on public.exchange_1c_log;
drop policy if exists "fleet_read" on public.fleet_drivers;
drop policy if exists "fleet_read" on public.fleet_route_points;
drop policy if exists "fleet_read" on public.fleet_routes;
drop policy if exists "fleet_read" on public.fleet_vehicles;
drop policy if exists "goods read" on public.goods;
drop policy if exists "goods groups read" on public.goods_groups;
drop policy if exists "goods prices read" on public.goods_prices;
drop policy if exists "onec_bank_accounts_read" on public.onec_bank_accounts;
drop policy if exists "onec_contracts_read" on public.onec_contracts;
drop policy if exists "onec_doc_lines_read" on public.onec_doc_lines;
drop policy if exists "onec_doc_stats_read" on public.onec_doc_stats;
drop policy if exists "onec_docs_read" on public.onec_docs;
drop policy if exists "onec_files_read" on public.onec_files;
drop policy if exists "onec_orgs_read" on public.onec_orgs;
drop policy if exists "onec_partners_read" on public.onec_partners;
drop policy if exists "onec_persons_read" on public.onec_persons;
drop policy if exists "onec_raw_read" on public.onec_raw;
drop policy if exists "onec_raw_buh_read" on public.onec_raw_buh;
drop policy if exists "onec_staff_read" on public.onec_staff;
drop policy if exists "onec_warehouses_read" on public.onec_warehouses;
drop policy if exists "contracts_add" on public.partner_contracts;
drop policy if exists "contracts_read" on public.partner_contracts;
drop policy if exists "bosses read reset requests" on public.password_reset_requests;
drop policy if exists "salary read lines" on public.payroll_lines;
drop policy if exists "salary read sheets" on public.payroll_sheets;
drop policy if exists "person contacts read" on public.person_contacts;
drop policy if exists "persons read" on public.persons;
drop policy if exists "price types read" on public.price_types;
drop policy if exists "reconciliation_acts_delete" on public.reconciliation_acts;
drop policy if exists "reconciliation_acts_insert" on public.reconciliation_acts;
drop policy if exists "reconciliation_acts_read" on public.reconciliation_acts;
drop policy if exists "reconciliation_acts_update" on public.reconciliation_acts;
drop policy if exists "history of visible requests" on public.spend_request_events;
drop policy if exists "own or payments read requests" on public.spend_requests;
drop policy if exists "salary read timesheet" on public.timesheet;
drop policy if exists "fleet photos read" on storage.objects;
drop policy if exists "milk_camera_view" on storage.objects;
drop policy if exists "reconcile files add" on storage.objects;
drop policy if exists "reconcile files read" on storage.objects;
drop policy if exists "reconcile files remove" on storage.objects;
create policy "own row" on public.app_users as PERMISSIVE for SELECT to authenticated using (((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT app_private.is_boss() AS is_boss)));
create policy audit_log_owner_reads on public.audit_log as PERMISSIVE for SELECT to authenticated using (( SELECT app_private.is_boss() AS is_boss));
create policy "bank section read" on public.bank_balances as PERMISSIVE for SELECT to authenticated using (( SELECT app_private.has_section('bank'::text) AS has_section));
create policy "bank section read" on public.bank_companies as PERMISSIVE for SELECT to authenticated using (( SELECT app_private.has_section('bank'::text) AS has_section));
create policy "bank section read" on public.bank_connections as PERMISSIVE for SELECT to authenticated using (( SELECT app_private.has_section('bank'::text) AS has_section));
create policy bank_daily_read on public.bank_daily as PERMISSIVE for SELECT to authenticated using (( SELECT app_private.has_section('bank'::text) AS has_section));
create policy bpp_read on public.bank_payroll_packets as PERMISSIVE for SELECT to authenticated using (app_private.has_section('salary'::text));
create policy bpr_read on public.bank_payroll_records as PERMISSIVE for SELECT to authenticated using (app_private.has_section('salary'::text));
create policy "bank section read" on public.bank_transactions as PERMISSIVE for SELECT to authenticated using (( SELECT app_private.has_section('bank'::text) AS has_section));
create policy "payments or cash read desks" on public.cash_desks as PERMISSIVE for SELECT to authenticated using ((( SELECT app_private.has_section('payments'::text) AS has_section) OR ( SELECT app_private.has_section('cash'::text) AS has_section)));
create policy "cash reads journal" on public.cash_ops as PERMISSIVE for SELECT to authenticated using (( SELECT app_private.has_section('cash'::text) AS has_section));
create policy "counterparties read" on public.counterparties as PERMISSIVE for SELECT to authenticated using ((( SELECT app_private.has_section('bank'::text) AS has_section) OR ( SELECT app_private.has_section('payments'::text) AS has_section)));
create policy "counterparty accounts read" on public.counterparty_accounts as PERMISSIVE for SELECT to authenticated using ((( SELECT app_private.has_section('bank'::text) AS has_section) OR ( SELECT app_private.has_section('payments'::text) AS has_section)));
create policy "salary read rates" on public.employee_rates as PERMISSIVE for SELECT to public using (( SELECT app_private.has_section('salary'::text) AS has_section));
create policy "salary read employees" on public.employees as PERMISSIVE for SELECT to public using (( SELECT app_private.has_section('salary'::text) AS has_section));
create policy "exchange log read" on public.exchange_1c_log as PERMISSIVE for SELECT to authenticated using (( SELECT app_private.is_boss() AS is_boss));
create policy fleet_read on public.fleet_drivers as PERMISSIVE for SELECT to authenticated using (( SELECT app_private.has_section('fleet'::text) AS has_section));
create policy fleet_read on public.fleet_route_points as PERMISSIVE for SELECT to authenticated using (( SELECT app_private.has_section('fleet'::text) AS has_section));
create policy fleet_read on public.fleet_routes as PERMISSIVE for SELECT to authenticated using (( SELECT app_private.has_section('fleet'::text) AS has_section));
create policy fleet_read on public.fleet_vehicles as PERMISSIVE for SELECT to authenticated using (( SELECT app_private.has_section('fleet'::text) AS has_section));
create policy "goods read" on public.goods as PERMISSIVE for SELECT to authenticated using ((( SELECT app_private.has_section('sales'::text) AS has_section) OR ( SELECT app_private.has_section('stock'::text) AS has_section) OR ( SELECT app_private.has_section('production'::text) AS has_section)));
create policy "goods groups read" on public.goods_groups as PERMISSIVE for SELECT to authenticated using ((( SELECT app_private.has_section('sales'::text) AS has_section) OR ( SELECT app_private.has_section('stock'::text) AS has_section) OR ( SELECT app_private.has_section('production'::text) AS has_section)));
create policy "goods prices read" on public.goods_prices as PERMISSIVE for SELECT to authenticated using ((( SELECT app_private.has_section('sales'::text) AS has_section) OR ( SELECT app_private.has_section('stock'::text) AS has_section)));
create policy onec_bank_accounts_read on public.onec_bank_accounts as PERMISSIVE for SELECT to authenticated using (app_private.is_boss());
create policy onec_contracts_read on public.onec_contracts as PERMISSIVE for SELECT to authenticated using (app_private.is_boss());
create policy onec_doc_lines_read on public.onec_doc_lines as PERMISSIVE for SELECT to authenticated using (app_private.is_boss());
create policy onec_doc_stats_read on public.onec_doc_stats as PERMISSIVE for SELECT to authenticated using (app_private.is_boss());
create policy onec_docs_read on public.onec_docs as PERMISSIVE for SELECT to authenticated using (app_private.is_boss());
create policy onec_files_read on public.onec_files as PERMISSIVE for SELECT to authenticated using (app_private.is_boss());
create policy onec_orgs_read on public.onec_orgs as PERMISSIVE for SELECT to authenticated using (app_private.is_boss());
create policy onec_partners_read on public.onec_partners as PERMISSIVE for SELECT to authenticated using (app_private.is_boss());
create policy onec_persons_read on public.onec_persons as PERMISSIVE for SELECT to authenticated using (app_private.is_boss());
create policy onec_raw_read on public.onec_raw as PERMISSIVE for SELECT to authenticated using (app_private.is_boss());
create policy onec_raw_buh_read on public.onec_raw_buh as PERMISSIVE for SELECT to authenticated using (app_private.is_boss());
create policy onec_staff_read on public.onec_staff as PERMISSIVE for SELECT to authenticated using (app_private.is_boss());
create policy onec_warehouses_read on public.onec_warehouses as PERMISSIVE for SELECT to authenticated using (app_private.is_boss());
create policy contracts_add on public.partner_contracts as PERMISSIVE for INSERT to authenticated with check ((( SELECT app_private.contract_writer() AS contract_writer) AND (created_by = auth.uid()) AND (EXISTS ( SELECT 1
   FROM counterparties c
  WHERE ((c.id = partner_contracts.counterparty_id) AND (c.kind <> 'shop'::text)))) AND (EXISTS ( SELECT 1
   FROM bank_companies b
  WHERE (b.id = partner_contracts.company_id)))));
create policy contracts_read on public.partner_contracts as PERMISSIVE for SELECT to authenticated using (( SELECT (app_private.has_section('bank'::text) AND app_private.has_section('reports'::text))));
create policy "bosses read reset requests" on public.password_reset_requests as PERMISSIVE for SELECT to authenticated using (( SELECT app_private.is_boss() AS is_boss));
create policy "salary read lines" on public.payroll_lines as PERMISSIVE for SELECT to authenticated using (( SELECT app_private.has_section('salary'::text) AS has_section));
create policy "salary read sheets" on public.payroll_sheets as PERMISSIVE for SELECT to authenticated using (( SELECT app_private.has_section('salary'::text) AS has_section));
create policy "person contacts read" on public.person_contacts as PERMISSIVE for SELECT to authenticated using ((( SELECT app_private.has_section('bank'::text) AS has_section) OR ( SELECT app_private.has_section('payments'::text) AS has_section) OR ( SELECT app_private.has_section('salary'::text) AS has_section)));
create policy "persons read" on public.persons as PERMISSIVE for SELECT to authenticated using ((( SELECT app_private.has_section('bank'::text) AS has_section) OR ( SELECT app_private.has_section('payments'::text) AS has_section) OR ( SELECT app_private.has_section('salary'::text) AS has_section)));
create policy "price types read" on public.price_types as PERMISSIVE for SELECT to authenticated using ((( SELECT app_private.has_section('sales'::text) AS has_section) OR ( SELECT app_private.has_section('stock'::text) AS has_section)));
create policy reconciliation_acts_delete on public.reconciliation_acts as PERMISSIVE for DELETE to authenticated using ((( SELECT (app_private.has_section('bank'::text) AND (NOT app_private.is_director()))) AND (agreed = false)));
create policy reconciliation_acts_insert on public.reconciliation_acts as PERMISSIVE for INSERT to authenticated with check (( SELECT (app_private.has_section('bank'::text) AND (NOT app_private.is_director()))));
create policy reconciliation_acts_read on public.reconciliation_acts as PERMISSIVE for SELECT to authenticated using (( SELECT app_private.has_section('bank'::text) AS has_section));
create policy reconciliation_acts_update on public.reconciliation_acts as PERMISSIVE for UPDATE to authenticated using (( SELECT (app_private.has_section('bank'::text) AND (NOT app_private.is_director())))) with check (( SELECT (app_private.has_section('bank'::text) AND (NOT app_private.is_director()))));
create policy "history of visible requests" on public.spend_request_events as PERMISSIVE for SELECT to authenticated using ((EXISTS ( SELECT 1
   FROM spend_requests r
  WHERE (r.id = spend_request_events.request_id))));
create policy "own or payments read requests" on public.spend_requests as PERMISSIVE for SELECT to authenticated using ((( SELECT app_private.has_section('payments'::text) AS has_section) OR ((created_by = ( SELECT auth.uid() AS uid)) AND ( SELECT app_private.has_section('requests'::text) AS has_section))));
create policy "salary read timesheet" on public.timesheet as PERMISSIVE for SELECT to public using (( SELECT app_private.has_section('salary'::text) AS has_section));
create policy "fleet photos read" on storage.objects as PERMISSIVE for SELECT to authenticated using (((bucket_id = 'fleet-photos'::text) AND (( SELECT app_private.fleet_manage() AS fleet_manage) OR ( SELECT app_private.is_director() AS is_director) OR (split_part(name, '/'::text, 1) = (( SELECT app_private.fleet_me() AS fleet_me))::text))));
create policy milk_camera_view on storage.objects as PERMISSIVE for SELECT to authenticated using (((bucket_id = 'milk-evidence'::text) AND (app_private.is_owner() OR app_private.is_director())));
create policy "reconcile files add" on storage.objects as PERMISSIVE for INSERT to authenticated with check (((bucket_id = 'reconcile-files'::text) AND ( SELECT (app_private.has_section('bank'::text) AND (NOT app_private.is_director())))));
create policy "reconcile files read" on storage.objects as PERMISSIVE for SELECT to authenticated using (((bucket_id = 'reconcile-files'::text) AND ( SELECT app_private.has_section('bank'::text) AS has_section)));
create policy "reconcile files remove" on storage.objects as PERMISSIVE for DELETE to authenticated using (((bucket_id = 'reconcile-files'::text) AND ( SELECT (app_private.has_section('bank'::text) AND (NOT app_private.is_director())))));
revoke all on bank_payroll_packets from anon, authenticated;
grant select, truncate, references, trigger on bank_payroll_packets to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on bank_payroll_packets to authenticated'; end if; end $m$;
revoke all on bank_payroll_records from anon, authenticated;
grant select, truncate, references, trigger on bank_payroll_records to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on bank_payroll_records to authenticated'; end if; end $m$;
revoke all on bank_transactions from anon, authenticated;
grant select on bank_transactions to authenticated;
revoke all on cash_counts from anon, authenticated;
grant insert, select, update, delete, truncate, references, trigger on cash_counts to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on cash_counts to authenticated'; end if; end $m$;
revoke all on cash_desks from anon, authenticated;
grant select on cash_desks to authenticated;
revoke all on cash_handovers from anon, authenticated;
grant insert, select, update, delete, truncate, references, trigger on cash_handovers to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on cash_handovers to authenticated'; end if; end $m$;
revoke all on cash_ops from anon, authenticated;
grant select, references, trigger on cash_ops to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on cash_ops to authenticated'; end if; end $m$;
revoke all on cash_points from anon, authenticated;
grant insert, select, update, delete, truncate, references, trigger on cash_points to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on cash_points to authenticated'; end if; end $m$;
revoke all on counterparties from anon, authenticated;
grant select on counterparties to authenticated;
revoke all on counterparty_accounts from anon, authenticated;
grant select on counterparty_accounts to authenticated;
revoke all on employee_rates from anon, authenticated;
grant insert, select, update, delete, truncate, references, trigger on employee_rates to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on employee_rates to authenticated'; end if; end $m$;
revoke all on employees from anon, authenticated;
grant insert, select, update, delete, truncate, references, trigger on employees to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on employees to authenticated'; end if; end $m$;
revoke all on exchange_1c_log from anon, authenticated;
grant insert, select, update, delete, truncate, references, trigger on exchange_1c_log to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on exchange_1c_log to authenticated'; end if; end $m$;
revoke all on fleet_drivers from anon, authenticated;
grant select, truncate, references, trigger on fleet_drivers to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on fleet_drivers to authenticated'; end if; end $m$;
revoke all on fleet_route_points from anon, authenticated;
grant select, truncate, references, trigger on fleet_route_points to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on fleet_route_points to authenticated'; end if; end $m$;
revoke all on fleet_routes from anon, authenticated;
grant select, truncate, references, trigger on fleet_routes to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on fleet_routes to authenticated'; end if; end $m$;
revoke all on fleet_shift_costs from anon, authenticated;
grant select, truncate, references, trigger on fleet_shift_costs to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on fleet_shift_costs to authenticated'; end if; end $m$;
revoke all on fleet_shift_stops from anon, authenticated;
grant select, truncate, references, trigger on fleet_shift_stops to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on fleet_shift_stops to authenticated'; end if; end $m$;
revoke all on fleet_shifts from anon, authenticated;
grant select, truncate, references, trigger on fleet_shifts to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on fleet_shifts to authenticated'; end if; end $m$;
revoke all on fleet_vehicles from anon, authenticated;
grant select, truncate, references, trigger on fleet_vehicles to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on fleet_vehicles to authenticated'; end if; end $m$;
revoke all on goods from anon, authenticated;
grant insert, select, update, delete, truncate, references, trigger on goods to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on goods to authenticated'; end if; end $m$;
revoke all on goods_groups from anon, authenticated;
grant insert, select, update, delete, truncate, references, trigger on goods_groups to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on goods_groups to authenticated'; end if; end $m$;
revoke all on goods_prices from anon, authenticated;
grant insert, select, update, delete, truncate, references, trigger on goods_prices to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on goods_prices to authenticated'; end if; end $m$;
revoke all on onec_bank_accounts from anon, authenticated;
grant select, truncate, references, trigger on onec_bank_accounts to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on onec_bank_accounts to authenticated'; end if; end $m$;
revoke all on onec_contracts from anon, authenticated;
grant select, truncate, references, trigger on onec_contracts to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on onec_contracts to authenticated'; end if; end $m$;
revoke all on onec_doc_lines from anon, authenticated;
grant select, truncate, references, trigger on onec_doc_lines to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on onec_doc_lines to authenticated'; end if; end $m$;
revoke all on onec_doc_stats from anon, authenticated;
grant select, truncate, references, trigger on onec_doc_stats to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on onec_doc_stats to authenticated'; end if; end $m$;
revoke all on onec_docs from anon, authenticated;
grant select, truncate, references, trigger on onec_docs to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on onec_docs to authenticated'; end if; end $m$;
revoke all on onec_files from anon, authenticated;
grant select, truncate, references, trigger on onec_files to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on onec_files to authenticated'; end if; end $m$;
revoke all on onec_orgs from anon, authenticated;
grant select, truncate, references, trigger on onec_orgs to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on onec_orgs to authenticated'; end if; end $m$;
revoke all on onec_partners from anon, authenticated;
grant select, truncate, references, trigger on onec_partners to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on onec_partners to authenticated'; end if; end $m$;
revoke all on onec_persons from anon, authenticated;
grant select, truncate, references, trigger on onec_persons to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on onec_persons to authenticated'; end if; end $m$;
revoke all on onec_raw from anon, authenticated;
grant select, truncate, references, trigger on onec_raw to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on onec_raw to authenticated'; end if; end $m$;
revoke all on onec_raw_buh from anon, authenticated;
grant select, truncate, references, trigger on onec_raw_buh to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on onec_raw_buh to authenticated'; end if; end $m$;
revoke all on onec_staff from anon, authenticated;
grant select, truncate, references, trigger on onec_staff to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on onec_staff to authenticated'; end if; end $m$;
revoke all on onec_warehouses from anon, authenticated;
grant select, truncate, references, trigger on onec_warehouses to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on onec_warehouses to authenticated'; end if; end $m$;
revoke all on payroll_lines from anon, authenticated;
grant insert, select, update, delete, truncate, references, trigger on payroll_lines to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on payroll_lines to authenticated'; end if; end $m$;
revoke all on payroll_rules from anon, authenticated;
grant insert, select, update, delete, truncate, references, trigger on payroll_rules to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on payroll_rules to authenticated'; end if; end $m$;
revoke all on payroll_sheets from anon, authenticated;
grant insert, select, update, delete, truncate, references, trigger on payroll_sheets to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on payroll_sheets to authenticated'; end if; end $m$;
revoke all on person_contacts from anon, authenticated;
grant insert, select, update, delete, truncate, references, trigger on person_contacts to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on person_contacts to authenticated'; end if; end $m$;
revoke all on person_link_skips from anon, authenticated;
grant insert, select, update, delete, truncate, references, trigger on person_link_skips to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on person_link_skips to authenticated'; end if; end $m$;
revoke all on persons from anon, authenticated;
grant insert, select, update, delete, truncate, references, trigger on persons to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on persons to authenticated'; end if; end $m$;
revoke all on price_types from anon, authenticated;
grant insert, select, update, delete, truncate, references, trigger on price_types to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on price_types to authenticated'; end if; end $m$;
revoke all on recon_contract from anon, authenticated;
grant insert, select, update, delete, truncate, references, trigger on recon_contract to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on recon_contract to authenticated'; end if; end $m$;
revoke all on recon_items from anon, authenticated;
grant insert, select, update, delete, truncate, references, trigger on recon_items to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on recon_items to authenticated'; end if; end $m$;
revoke all on route_clients from anon, authenticated;
grant insert, select, update, delete, truncate, references, trigger on route_clients to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on route_clients to authenticated'; end if; end $m$;
revoke all on sales_agents from anon, authenticated;
grant insert, select, update, delete, truncate, references, trigger on sales_agents to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on sales_agents to authenticated'; end if; end $m$;
revoke all on sales_order_lines from anon, authenticated;
grant insert, select, update, delete, truncate, references, trigger on sales_order_lines to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on sales_order_lines to authenticated'; end if; end $m$;
revoke all on sales_orders from anon, authenticated;
grant insert, select, update, delete, truncate, references, trigger on sales_orders to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on sales_orders to authenticated'; end if; end $m$;
revoke all on sales_routes from anon, authenticated;
grant insert, select, update, delete, truncate, references, trigger on sales_routes to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on sales_routes to authenticated'; end if; end $m$;
revoke all on site_account_stats from anon, authenticated;
grant select, references, trigger on site_account_stats to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on site_account_stats to authenticated'; end if; end $m$;
revoke all on site_counterparties from anon, authenticated;
grant select, references, trigger on site_counterparties to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on site_counterparties to authenticated'; end if; end $m$;
revoke all on site_monthly_accounts from anon, authenticated;
grant select, references, trigger on site_monthly_accounts to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on site_monthly_accounts to authenticated'; end if; end $m$;
revoke all on site_operations_x from anon, authenticated;
grant insert, select, update, delete, truncate, references, trigger on site_operations_x to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on site_operations_x to authenticated'; end if; end $m$;
revoke all on spend_request_events from anon, authenticated;
grant select on spend_request_events to authenticated;
revoke all on spend_requests from anon, authenticated;
grant select on spend_requests to authenticated;
revoke all on tasks from anon, authenticated;
grant select on tasks to authenticated;
revoke all on timesheet from anon, authenticated;
grant insert, select, update, delete, truncate, references, trigger on timesheet to authenticated;
do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on timesheet to authenticated'; end if; end $m$;
drop view if exists site_cp_accounts;
drop view if exists site_spend_events;
drop view if exists site_spend_requests;
drop table if exists public.user_scope, public.user_access, public.access_areas;
drop function if exists access_catalog();
drop function if exists access_get(jsonb);
drop function if exists access_set(jsonb);
drop function if exists app_private.abank_status__raw();
drop function if exists app_private.acc_edit(text);
drop function if exists app_private.acc_free(text);
drop function if exists app_private.acc_num(text);
drop function if exists app_private.acc_text(text);
drop function if exists app_private.acc_view(text);
drop function if exists app_private.acc_view_any(text[]);
drop function if exists app_private.access_can_manage(uuid);
drop function if exists app_private.access_final_check(uuid,uuid,jsonb);
drop function if exists app_private.access_guard();
drop function if exists app_private.access_state(uuid);
drop function if exists app_private.app_activity_summary__raw(jsonb);
drop function if exists app_private.app_audit_list__raw(jsonb);
drop function if exists app_private.app_chart_data__raw(jsonb);
drop function if exists app_private.app_chart_query__raw(jsonb);
drop function if exists app_private.app_company_tax_group_set__raw(uuid,integer);
drop function if exists app_private.app_company_vat_set__raw(uuid,boolean);
drop function if exists app_private.app_morning_brief__raw();
drop function if exists app_private.app_tax_limits__raw(integer);
drop function if exists app_private.audit_entry_data(text,text,jsonb);
drop function if exists app_private.audit_entry_ok(text,text,uuid,jsonb,jsonb);
drop function if exists app_private.audit_ids_ok(jsonb,boolean);
drop function if exists app_private.audit_row_ok(text,jsonb);
drop function if exists app_private.bank_acq_bind__raw(jsonb);
drop function if exists app_private.bank_acq_info__raw(jsonb);
drop function if exists app_private.bank_item_rule__raw(jsonb);
drop function if exists app_private.bank_journal__raw(jsonb);
drop function if exists app_private.bank_journal_cps__raw(jsonb);
drop function if exists app_private.bank_refresh_now__raw();
drop function if exists app_private.bank_sync_state__raw();
drop function if exists app_private.bank_tx_item__raw(jsonb);
drop function if exists app_private.bank_tx_item_set__raw(jsonb);
drop function if exists app_private.bank_tx_items_of__raw(jsonb);
drop function if exists app_private.cash_auto_move__raw(jsonb);
drop function if exists app_private.cash_bank_info__raw();
drop function if exists app_private.cash_book__raw(jsonb);
drop function if exists app_private.cash_count_save__raw(jsonb);
drop function if exists app_private.cash_counts_list__raw(uuid);
drop function if exists app_private.cash_desks_list__raw();
drop function if exists app_private.cash_item_names__raw(jsonb);
drop function if exists app_private.cash_journal__raw(jsonb);
drop function if exists app_private.cash_ok(uuid,uuid);
drop function if exists app_private.cash_op_check__raw(jsonb);
drop function if exists app_private.cash_op_photo__raw(jsonb);
drop function if exists app_private.cash_op_photos__raw(jsonb);
drop function if exists app_private.cash_op_sign__raw(jsonb);
drop function if exists app_private.cash_op_signs__raw(jsonb);
drop function if exists app_private.cash_people__raw(text);
drop function if exists app_private.cash_period__raw(jsonb);
drop function if exists app_private.cash_points_list__raw();
drop function if exists app_private.cash_who__raw(jsonb);
drop function if exists app_private.co_all();
drop function if exists app_private.co_ok(uuid);
drop function if exists app_private.co_ok_1c(text);
drop function if exists app_private.co_ok_tax(text);
drop function if exists app_private.cp_settle__raw(jsonb);
drop function if exists app_private.crm_clients__raw(jsonb);
drop function if exists app_private.doc_acc_set__raw(jsonb);
drop function if exists app_private.doc_postings__raw(jsonb);
drop function if exists app_private.doc_row_ok(uuid);
drop function if exists app_private.emp_ok(bigint);
drop function if exists app_private.exchange_1c_match__raw();
drop function if exists app_private.exchange_1c_set__raw(jsonb);
drop function if exists app_private.exchange_1c_status__raw();
drop function if exists app_private.fleet_cost_save__raw(jsonb);
drop function if exists app_private.fleet_my_day__raw();
drop function if exists app_private.fleet_ref__raw(jsonb);
drop function if exists app_private.fleet_route_points__raw(bigint);
drop function if exists app_private.fleet_save__raw(jsonb);
drop function if exists app_private.fleet_shift_end__raw(jsonb);
drop function if exists app_private.fleet_shift_get__raw(bigint);
drop function if exists app_private.fleet_shift_start__raw(jsonb);
drop function if exists app_private.fleet_shifts_list__raw(jsonb);
drop function if exists app_private.fleet_stop_save__raw(jsonb);
drop function if exists app_private.gl_rule_set__raw(jsonb);
drop function if exists app_private.gl_rules_get__raw();
drop function if exists app_private.gl_seq_restore__raw(jsonb);
drop function if exists app_private.gl_seq_status__raw();
drop function if exists app_private.goods_card__raw(jsonb);
drop function if exists app_private.handover_list__raw(jsonb);
drop function if exists app_private.ledger_review__raw(jsonb);
drop function if exists app_private.mask_acc_json(jsonb);
drop function if exists app_private.mask_acc_label(text);
drop function if exists app_private.mask_acc_text(text);
drop function if exists app_private.me_active();
drop function if exists app_private.milk_check__raw(jsonb);
drop function if exists app_private.milk_doc__raw(jsonb);
drop function if exists app_private.milk_register__raw(jsonb);
drop function if exists app_private.milk_report__raw(jsonb);
drop function if exists app_private.my_companies();
drop function if exists app_private.my_orgs_1c();
drop function if exists app_private.my_tax_ids();
drop function if exists app_private.onec_doc_area(text);
drop function if exists app_private.onec_doc_ok(text,uuid,text);
drop function if exists app_private.onec_raw_access(text,jsonb);
drop function if exists app_private.onec_wh_all_ok(jsonb);
drop function if exists app_private.out_mask(jsonb);
drop function if exists app_private.out_mask_keys(text);
drop function if exists app_private.out_mask_walk(jsonb,boolean,boolean);
drop function if exists app_private.payroll_acts__raw(date);
drop function if exists app_private.payroll_bank__raw(date);
drop function if exists app_private.payroll_get__raw(date);
drop function if exists app_private.person_card__raw(bigint,bigint);
drop function if exists app_private.person_find__raw(text);
drop function if exists app_private.person_suggest_cp__raw(bigint);
drop function if exists app_private.person_suggest_users__raw();
drop function if exists app_private.person_users__raw();
drop function if exists app_private.pos_terminals_list__raw();
drop function if exists app_private.receipt_filters__raw(jsonb);
drop function if exists app_private.receipt_journal__raw(jsonb);
drop function if exists app_private.recon_file_ok(text,boolean);
drop function if exists app_private.report_accountable__raw(jsonb);
drop function if exists app_private.report_costs__raw(jsonb);
drop function if exists app_private.report_gl__raw(jsonb);
drop function if exists app_private.report_gl_docs__raw(jsonb);
drop function if exists app_private.sales_catalog__raw(jsonb);
drop function if exists app_private.sales_clients__raw(jsonb);
drop function if exists app_private.sales_order_get__raw(bigint);
drop function if exists app_private.sales_order_save__raw(jsonb);
drop function if exists app_private.sales_order_status__raw(bigint,text);
drop function if exists app_private.sales_orders_list__raw(jsonb);
drop function if exists app_private.sales_setup__raw(jsonb);
drop function if exists app_private.see_cost();
drop function if exists app_private.see_iban();
drop function if exists app_private.site_operations_summary__raw(date,date,text,text,text,text,text);
drop function if exists app_private.spend_bank_status__raw(bigint);
drop function if exists app_private.spend_overview__raw();
drop function if exists app_private.spend_recipients__raw(text);
drop function if exists app_private.spend_send_to_bank__raw(bigint);
drop function if exists app_private.spend_sources__raw();
drop function if exists app_private.staff_list__raw();
drop function if exists app_private.timesheet_month__raw(date);
drop function if exists app_private.tx_filter(uuid[]);
drop function if exists app_private.tx_ok(uuid);
drop function if exists app_private.wh_ok(text);
insert into public.audit_log (section, action, note) values ('site', 'access_rollback', 'Права доступа возвращены к старой схеме; отозванное не возвращалось');
commit;
