-- 20261227124000: Private DPS E-Cabinet (Read-Only GET API via signed TIN .p7s, zero private keys stored)

-- 1. Read-only authorization tokens (signed TIN .p7s in Base64) - STRICTLY in app_private (no client access ever!)
create table if not exists app_private.dps_ecabinet_tokens (
  company_id uuid primary key references public.bank_companies(id) on delete cascade,
  tax_id text not null,
  auth_sig_b64 text not null,
  status text not null default 'ok',
  last_error text,
  connected_at timestamptz not null default now(),
  connected_by uuid,
  connected_by_name text not null default '',
  last_sync_at timestamptz
);

-- 2. Live "Стан розрахунків з бюджетом" (/ws/public_api/ta/splatp)
create table if not exists public.dps_budget_accounts (
  company_id uuid not null references public.bank_companies(id) on delete cascade,
  year integer not null,
  idpmnt text not null,
  name_plt text not null default '',
  plat1 text not null default '',
  name_sti text not null default '',
  budget_iban text not null default '',
  narah numeric not null default 0,
  splbd numeric not null default 0,
  nedoim numeric not null default 0,
  penia numeric not null default 0,
  perepl numeric not null default 0,
  debt_all numeric not null default 0,
  synced_at timestamptz not null default now(),
  primary key (company_id, year, idpmnt)
);

alter table public.dps_budget_accounts enable row level security;
revoke all on public.dps_budget_accounts from anon, authenticated, public;

-- 3. Live "Перегляд звітності та квитанцій №2" (/ws/public_api/reg_doc/list)
create table if not exists public.dps_reports (
  company_id uuid not null references public.bank_companies(id) on delete cascade,
  cod_regdoc bigint not null,
  doc_code text not null default '',
  doc_name text not null default '',
  period text not null default '',
  period_year integer,
  period_month integer,
  dget text not null default '',
  nreg text not null default '',
  flag_name text not null default '',
  synced_at timestamptz not null default now(),
  primary key (company_id, cod_regdoc)
);

alter table public.dps_reports enable row level security;
revoke all on public.dps_reports from anon, authenticated, public;

-- 4. Live "Вхідні листи та повідомлення від ДПС" (/ws/public_api/post/incoming)
create table if not exists public.dps_incoming (
  company_id uuid not null references public.bank_companies(id) on delete cascade,
  doc_id bigint not null,
  cdoc text not null default '',
  name text not null default '',
  date_in text not null default '',
  is_read integer not null default 0,
  status integer not null default 0,
  period_year integer,
  synced_at timestamptz not null default now(),
  primary key (company_id, doc_id)
);

alter table public.dps_incoming enable row level security;
revoke all on public.dps_incoming from anon, authenticated, public;

-- 5. Live "Облікові дані платника" (/ws/public_api/payer_card)
create table if not exists public.dps_payer_cards (
  company_id uuid primary key references public.bank_companies(id) on delete cascade,
  ep_text text not null default '',
  vat_text text not null default '',
  rro_text text not null default '',
  esv_text text not null default '',
  bank_accounts_cnt integer not null default 0,
  raw_blocks jsonb not null default '[]'::jsonb,
  synced_at timestamptz not null default now()
);

alter table public.dps_payer_cards enable row level security;
revoke all on public.dps_payer_cards from anon, authenticated, public;

-- 6. RPC to read synced DPS E-Cabinet details for a company (NEVER returns auth_sig_b64!)
create or replace function public.dps_ecabinet_data(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_cid uuid := nullif(btrim(coalesce(p->>'company_id', '')), '')::uuid;
  v_year integer := coalesce(nullif(btrim(coalesce(p->>'year', '')), '')::int, extract(year from (now() at time zone 'Europe/Kyiv'))::int);
  v_tok jsonb;
  v_card jsonb;
  v_budget jsonb;
  v_reports jsonb;
  v_incoming jsonb;
  v_conn_list jsonb;
begin
  if not (app_private.is_owner() or app_private.acc_view_any(array['acc.ledger','acc.rules','acc.reports','bank.journal'])) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'company_id', t.company_id,
    'tax_id', t.tax_id,
    'status', t.status,
    'last_error', t.last_error,
    'connected_at', t.connected_at,
    'connected_by', t.connected_by_name,
    'last_sync_at', t.last_sync_at
  )), '[]'::jsonb)
  into v_conn_list
  from app_private.dps_ecabinet_tokens t;

  if v_cid is null then
    return jsonb_build_object('connections', v_conn_list);
  end if;

  select jsonb_build_object(
    'connected', true,
    'status', t.status,
    'last_error', t.last_error,
    'connected_at', t.connected_at,
    'connected_by', t.connected_by_name,
    'last_sync_at', t.last_sync_at
  ) into v_tok
  from app_private.dps_ecabinet_tokens t
  where t.company_id = v_cid;

  select jsonb_build_object(
    'ep_text', c.ep_text, 'vat_text', c.vat_text, 'rro_text', c.rro_text, 'esv_text', c.esv_text,
    'bank_accounts_cnt', c.bank_accounts_cnt, 'synced_at', c.synced_at
  ) into v_card
  from public.dps_payer_cards c
  where c.company_id = v_cid;

  select coalesce(jsonb_agg(jsonb_build_object(
    'idpmnt', b.idpmnt, 'name_plt', b.name_plt, 'plat1', b.plat1, 'name_sti', b.name_sti,
    'budget_iban', b.budget_iban, 'narah', b.narah, 'splbd', b.splbd, 'nedoim', b.nedoim,
    'penia', b.penia, 'perepl', b.perepl, 'debt_all', b.debt_all, 'synced_at', b.synced_at
  ) order by (case when b.nedoim > 0 or b.penia > 0 then 0 else 1 end), b.nedoim desc, b.name_plt), '[]'::jsonb)
  into v_budget
  from public.dps_budget_accounts b
  where b.company_id = v_cid and b.year = v_year;

  select coalesce(jsonb_agg(jsonb_build_object(
    'cod_regdoc', r.cod_regdoc, 'doc_code', r.doc_code, 'doc_name', r.doc_name,
    'period', r.period, 'dget', r.dget, 'nreg', r.nreg, 'flag_name', r.flag_name
  ) order by r.dget desc, r.cod_regdoc desc), '[]'::jsonb)
  into v_reports
  from (select * from public.dps_reports where company_id = v_cid order by dget desc, cod_regdoc desc limit 30) r;

  select coalesce(jsonb_agg(jsonb_build_object(
    'doc_id', i.doc_id, 'cdoc', i.cdoc, 'name', i.name, 'date_in', i.date_in,
    'is_read', i.is_read, 'status', i.status
  ) order by i.date_in desc, i.doc_id desc), '[]'::jsonb)
  into v_incoming
  from (select * from public.dps_incoming where company_id = v_cid order by date_in desc, doc_id desc limit 25) i;

  return jsonb_build_object(
    'connection', coalesce(v_tok, jsonb_build_object('connected', false)),
    'card', v_card,
    'budget', v_budget,
    'reports', v_reports,
    'incoming', v_incoming,
    'connections', v_conn_list
  );
end $$;

revoke all on function public.dps_ecabinet_data(jsonb) from public, anon;
grant execute on function public.dps_ecabinet_data(jsonb) to authenticated;

-- 7. Enhance buh_audit_overview to surface live E-Cabinet connection status & unread DPS letters!
create or replace function public.buh_audit_overview(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Europe/Kyiv')::date;
  v_month text := coalesce(nullif(btrim(p->>'month'), ''), to_char(v_today, 'YYYY-MM'));
  v_year integer;
  v_mstart date;
  v_mend date;
  v_can_edit boolean;
  v_limits jsonb;
  v_gl jsonb;
  v_recon_cnt integer := 0;
  v_recon_sum numeric := 0;
  v_token_bad integer := 0;
  v_cash_unchk integer := 0;
  v_bank_noitem integer := 0;
  v_payroll_draft integer := 0;
  v_emp_no_inn integer := 0;
  v_fop_over100 integer := 0;
  v_fop_over85 integer := 0;
  v_fop_no_ep integer := 0;
  v_fop_no_vz integer := 0;
  v_dps_debt_cnt integer := 0;
  v_dps_debt_sum numeric := 0;
  v_dps_stale integer := 0;
  v_dps_conn_cnt integer := 0;
  v_dps_unread_cnt integer := 0;
  v_companies jsonb;
  v_checks jsonb := '[]'::jsonb;
  v_runs jsonb;
  v_crit integer := 0;
  v_warn integer := 0;
  v_ok integer := 0;
  v_score integer := 100;
  v_day_of_month integer := extract(day from v_today)::int;
  v_is_past_20 boolean;
begin
  if not (app_private.is_owner() or app_private.acc_view_any(array['acc.ledger','acc.rules','acc.reports','bank.journal','salary.sheet'])) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  if v_month !~ '^\d{4}-\d{2}$' then
    v_month := to_char(v_today, 'YYYY-MM');
  end if;
  v_mstart := (v_month || '-01')::date;
  v_mend := (v_mstart + interval '1 month' - interval '1 day')::date;
  v_year := extract(year from v_mstart)::int;
  v_is_past_20 := (v_mend < v_today) or (to_char(v_today, 'YYYY-MM') = v_month and v_day_of_month >= 20);
  v_can_edit := (app_private.is_owner() or app_private.acc_edit('acc.rules') or app_private.acc_edit('bank.journal')) and not app_private.is_director();

  v_limits := app_private.app_tax_limits__raw(v_year)::jsonb;
  v_gl := app_private.gl_seq_status();

  select count(*)::int, round(coalesce(sum(abs(diff_kop)) / 100.0, 0), 2)
    into v_recon_cnt, v_recon_sum
    from public.reconciliation_acts
    where not agreed and abs(coalesce(diff_kop, 0)) > 100;

  select count(*)::int into v_token_bad
    from public.bank_companies
    where active and coalesce(token_status, '') <> 'работает';

  select count(*)::int into v_cash_unchk
    from public.cash_ops
    where cancelled_at is null and checked_at is null
      and (op_at at time zone 'Europe/Kyiv')::date between v_mstart and v_mend;

  select count(*)::int into v_bank_noitem
    from public.bank_transactions t
    left join public.bank_tx_items ti on ti.tx_id = t.id
    where ti.tx_id is null
      and t.source_dat_od ~ '^[0-9]{2}\.[0-9]{2}\.[0-9]{4}$'
      and to_date(t.source_dat_od, 'DD.MM.YYYY') between v_mstart and v_mend;

  select count(*)::int into v_payroll_draft
    from public.payroll_sheets
    where status <> 'approved'
      and month in (v_mstart, (v_mstart - interval '1 month')::date);

  select count(*)::int into v_emp_no_inn
    from public.employees
    where fired_on is null and coalesce(btrim(tax_id), '') = '';

  with lim_rows as (
    select
      (x->>'id')::uuid as id,
      coalesce((x->>'v')::numeric, 0) as year_inc,
      (x->>'lim')::numeric as limit_uah,
      (x->>'pct')::numeric as limit_pct
    from jsonb_array_elements(coalesce(v_limits->'rows', '[]'::jsonb)) x
  ),
  m_inc as (
    select owner_tax_id as tax_id, round(coalesce(sum(amount), 0), 2) as inc_uah
    from public.bank_daily
    where day between v_mstart and v_mend
      and direction = 'C'
      and coalesce(internal_kind, '') not in ('self', 'cash_own')
      and not refund
    group by owner_tax_id
  ),
  m_tax as (
    select
      owner_tax_id as tax_id,
      round(coalesce(sum(amount_uah) filter (where source_osnd ~* '(^|[^а-яіїєґa-z])(єп|еп|єдин[а-яіїєґ]*\s+подат|един[а-я]*\s+налог|18050400|18050300)'), 0), 2) as ep_sum,
      max(to_date(source_dat_od, 'DD.MM.YYYY')) filter (where source_osnd ~* '(^|[^а-яіїєґa-z])(єп|еп|єдин[а-яіїєґ]*\s+подат|един[а-я]*\s+налог|18050400|18050300)') as ep_dt,
      round(coalesce(sum(amount_uah) filter (where source_osnd ~* '(^|[^а-яіїєґa-z])(вз|військов|военн|11011700|11011000)'), 0), 2) as vz_sum,
      max(to_date(source_dat_od, 'DD.MM.YYYY')) filter (where source_osnd ~* '(^|[^а-яіїєґa-z])(вз|військов|военн|11011700|11011000)') as vz_dt,
      round(coalesce(sum(amount_uah) filter (where source_osnd ~* '(^|[^а-яіїєґa-z])(єсв|есв|єдиний\s+соц|єдиний\s+внесок|71040000|71010000)'), 0), 2) as esv_sum,
      max(to_date(source_dat_od, 'DD.MM.YYYY')) filter (where source_osnd ~* '(^|[^а-яіїєґa-z])(єсв|есв|єдиний\s+соц|єдиний\s+внесок|71040000|71010000)') as esv_dt,
      round(coalesce(sum(amount_uah) filter (where source_osnd ~* '(^|[^а-яіїєґa-z])(пдфо|ндфл|податок\s+на\s+доход|11010100)'), 0), 2) as pdfo_sum,
      round(coalesce(sum(amount_uah) filter (where source_osnd ~* '(^|[^а-яіїєґa-z])(пдв|ндс|14060100)'), 0), 2) as pdv_sum,
      round(coalesce(sum(amount_uah), 0), 2) as total_tax,
      count(*)::int as tax_cnt
    from public.bank_transactions
    where direction = 'D'
      and source_aut_cntr_mfo = '899998'
      and source_dat_od ~ '^[0-9]{2}\.[0-9]{2}\.[0-9]{4}$'
      and to_date(source_dat_od, 'DD.MM.YYYY') between v_mstart and v_mend
    group by owner_tax_id
  ),
  inc_unread as (
    select company_id, count(*) filter (where is_read = 0)::int as unread_cnt
    from public.dps_incoming
    group by company_id
  ),
  comp as (
    select
      c.id,
      c.name,
      c.tax_id,
      c.tax_group,
      c.vat_payer,
      c.active,
      c.token_status,
      c.last_success_at,
      coalesce(l.year_inc, 0) as year_inc,
      l.limit_uah,
      l.limit_pct,
      coalesce(mi.inc_uah, 0) as month_inc,
      coalesce(mt.ep_sum, 0) as ep_sum,
      mt.ep_dt,
      coalesce(mt.vz_sum, 0) as vz_sum,
      mt.vz_dt,
      coalesce(mt.esv_sum, 0) as esv_sum,
      mt.esv_dt,
      coalesce(mt.pdfo_sum, 0) as pdfo_sum,
      coalesce(mt.pdv_sum, 0) as pdv_sum,
      coalesce(mt.total_tax, 0) as total_tax,
      coalesce(mt.tax_cnt, 0) as tax_cnt,
      d.tax_debt_uah as dps_debt,
      d.ep_status as dps_ep_status,
      d.vat_status as dps_vat_status,
      d.rro_status as dps_rro_status,
      d.note as dps_note,
      d.checked_at as dps_checked_at,
      d.checked_by_name as dps_checked_by,
      (dt.company_id is not null) as dps_connected,
      dt.status as dps_conn_status,
      dt.last_error as dps_conn_error,
      dt.last_sync_at as dps_sync_at,
      coalesce(iu.unread_cnt, 0) as dps_unread
    from public.bank_companies c
    left join lim_rows l on l.id = c.id
    left join m_inc mi on mi.tax_id = c.tax_id
    left join m_tax mt on mt.tax_id = c.tax_id
    left join public.tax_dps_checks d on d.company_id = c.id
    left join app_private.dps_ecabinet_tokens dt on dt.company_id = c.id
    left join inc_unread iu on iu.company_id = c.id
    where c.tax_id <> '00000000'
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'id', id, 'name', name, 'tax_id', tax_id, 'tax_group', tax_group, 'vat_payer', vat_payer,
      'active', active, 'token_status', token_status, 'last_success_at', last_success_at,
      'year_inc', year_inc, 'limit_uah', limit_uah, 'limit_pct', limit_pct,
      'month_inc', month_inc,
      'ep_sum', ep_sum, 'ep_dt', ep_dt,
      'vz_sum', vz_sum, 'vz_dt', vz_dt,
      'esv_sum', esv_sum, 'esv_dt', esv_dt,
      'pdfo_sum', pdfo_sum, 'pdv_sum', pdv_sum,
      'total_tax', total_tax, 'tax_cnt', tax_cnt,
      'dps_debt', dps_debt, 'dps_ep_status', dps_ep_status, 'dps_vat_status', dps_vat_status,
      'dps_rro_status', dps_rro_status, 'dps_note', dps_note,
      'dps_checked_at', dps_checked_at, 'dps_checked_by', dps_checked_by,
      'dps_connected', dps_connected, 'dps_conn_status', dps_conn_status,
      'dps_conn_error', dps_conn_error, 'dps_sync_at', dps_sync_at, 'dps_unread', dps_unread
    ) order by (case when limit_pct >= 100 then 0 when limit_pct >= 85 then 1 when dps_connected then 2 when tax_group is null then 3 else 4 end), limit_pct desc nulls last, name), '[]'::jsonb),
    count(*) filter (where limit_pct >= 100)::int,
    count(*) filter (where limit_pct >= 85 and limit_pct < 100)::int,
    count(*) filter (where active and tax_group in (1, 2) and (month_inc > 0 or year_inc > 0) and ep_sum = 0)::int,
    count(*) filter (where active and tax_group in (1, 2) and (month_inc > 0 or year_inc > 0) and vz_sum = 0)::int,
    count(*) filter (where coalesce(dps_debt, 0) > 0)::int,
    round(coalesce(sum(dps_debt) filter (where coalesce(dps_debt, 0) > 0), 0), 2),
    count(*) filter (where active and (dps_checked_at is null or dps_checked_at < now() - interval '30 days'))::int,
    count(*) filter (where dps_connected)::int,
    coalesce(sum(dps_unread), 0)::int
  into v_companies, v_fop_over100, v_fop_over85, v_fop_no_ep, v_fop_no_vz, v_dps_debt_cnt, v_dps_debt_sum, v_dps_stale, v_dps_conn_cnt, v_dps_unread_cnt
  from comp;

  if v_fop_over100 > 0 then
    v_checks := v_checks || jsonb_build_object(
      'id', 'fop_limit_100', 'sev', 'crit', 'cat', 'Налоги и лимиты',
      'title', 'Превышен годовой лимит ФОП (' || v_fop_over100 || ')',
      'detail', 'У ' || v_fop_over100 || ' ФОП оборот за ' || v_year || ' год достиг или превысил предел группы единого налога. Риск перехода на общую систему.',
      'hint', 'Срочно проверьте обороты в выписке банка (исключите возвраты и собственные переводы) и сверьтесь с бухгалтером.',
      'href', '#/buhaudit/taxes', 'count', v_fop_over100
    );
    v_crit := v_crit + 1;
  elsif v_fop_over85 > 0 then
    v_checks := v_checks || jsonb_build_object(
      'id', 'fop_limit_85', 'sev', 'warn', 'cat', 'Налоги и лимиты',
      'title', 'ФОП подходят к годовому лимиту (' || v_fop_over85 || ')',
      'detail', 'У ' || v_fop_over85 || ' ФОП выбрано более 85% годового лимита ' || v_year || ' года.',
      'hint', 'Переключите новые оплаты и терминалы на ФОПы с запасом лимита.',
      'href', '#/buhaudit/taxes', 'count', v_fop_over85
    );
    v_warn := v_warn + 1;
  else
    v_checks := v_checks || jsonb_build_object(
      'id', 'fop_limit_ok', 'sev', 'ok', 'cat', 'Налоги и лимиты',
      'title', 'Годовые лимиты всех ФОП в норме',
      'detail', 'Ни один ФОП не превысил 85% годового лимита за ' || v_year || ' год.',
      'hint', '', 'href', '#/buhaudit/taxes', 'count', 0
    );
    v_ok := v_ok + 1;
  end if;

  if v_is_past_20 and (v_fop_no_ep > 0 or v_fop_no_vz > 0) then
    v_checks := v_checks || jsonb_build_object(
      'id', 'fop_tax_unpaid', 'sev', 'warn', 'cat', 'Налоги и лимиты',
      'title', 'Не найдена оплата ЄП/ВЗ в выписке (' || greatest(v_fop_no_ep, v_fop_no_vz) || ' ФОП)',
      'detail', 'За ' || v_month || ' в платежах Казначейству (МФО 899998) не найден ЄП у ' || v_fop_no_ep || ' ФОП и ВЗ у ' || v_fop_no_vz || ' ФОП.',
      'hint', 'Проверьте вкладку «Налоги по компаниям»: возможно, оплата прошла с другого банка/карты или ещё не отправлена (срок — до 20-го числа).',
      'href', '#/buhaudit/taxes', 'count', greatest(v_fop_no_ep, v_fop_no_vz)
    );
    v_warn := v_warn + 1;
  else
    v_checks := v_checks || jsonb_build_object(
      'id', 'fop_tax_ok', 'sev', 'ok', 'cat', 'Налоги и лимиты',
      'title', 'Оплаты ЄП и ВЗ по выписке под контролем',
      'detail', 'Все активные ФОП имеют оплаты в Казначейство (МФО 899998) или срок до 20-го числа ещё не наступил.',
      'hint', '', 'href', '#/buhaudit/taxes', 'count', 0
    );
    v_ok := v_ok + 1;
  end if;

  if v_dps_debt_cnt > 0 then
    v_checks := v_checks || jsonb_build_object(
      'id', 'dps_debt', 'sev', 'crit', 'cat', 'Налоговая (ДПС)',
      'title', 'Зафиксирован налоговый долг в ДПС (' || v_dps_debt_cnt || ')',
      'detail', 'По данным Електронного кабінету ДПС числится долг на общую сумму ' || v_dps_debt_sum || ' ₴.',
      'hint', 'Откройте вкладку «Налоговая (ДПС)», посмотрите точный бюджетный IBAN и погасите задолженность.',
      'href', '#/buhaudit/dps', 'count', v_dps_debt_cnt
    );
    v_crit := v_crit + 1;
  elsif v_dps_unread_cnt > 0 then
    v_checks := v_checks || jsonb_build_object(
      'id', 'dps_unread', 'sev', 'warn', 'cat', 'Налоговая (ДПС)',
      'title', 'Непрочитанные письма и уведомления от ДПС (' || v_dps_unread_cnt || ')',
      'detail', 'В подключённых кабинетах ДПС есть ' || v_dps_unread_cnt || ' непрочитанных входящих документов.',
      'hint', 'Откройте вкладку «Налоговая (ДПС)» и проверьте входящие письма, чтобы не пропустить запрос или квитанцию.',
      'href', '#/buhaudit/dps', 'count', v_dps_unread_cnt
    );
    v_warn := v_warn + 1;
  elsif v_dps_stale > 0 then
    v_checks := v_checks || jsonb_build_object(
      'id', 'dps_stale', 'sev', 'warn', 'cat', 'Налоговая (ДПС)',
      'title', 'Подключено к ЕК ДПС: ' || v_dps_conn_cnt || ' · без сверки: ' || v_dps_stale,
      'detail', 'У ' || v_dps_stale || ' активных организаций нет свежей сверки с налоговой за последние 30 дней.',
      'hint', 'Откройте вкладку «Налоговая (ДПС)» и нажмите «Подключить ЕК ДПС» (по безопасному файлу подписи .p7s, без загрузки самого ключа КЭП).',
      'href', '#/buhaudit/dps', 'count', v_dps_stale
    );
    v_warn := v_warn + 1;
  else
    v_checks := v_checks || jsonb_build_object(
      'id', 'dps_ok', 'sev', 'ok', 'cat', 'Налоговая (ДПС)',
      'title', 'Все организации сверены с ДПС, долгов нет',
      'detail', 'Подключено к ЕК ДПС: ' || v_dps_conn_cnt || '. Задолженностей перед бюджетом и непрочитанных писем нет.',
      'hint', '', 'href', '#/buhaudit/dps', 'count', 0
    );
    v_ok := v_ok + 1;
  end if;

  if coalesce(v_gl->>'broken_from', '') <> '' then
    v_checks := v_checks || jsonb_build_object(
      'id', 'gl_seq', 'sev', 'crit', 'cat', 'Проводки и 1С',
      'title', 'Сбита последовательность проводок с ' || (v_gl->>'broken_from'),
      'detail', 'После редактирования прошлых документов нужно перепровести последовательность, чтобы ОСВ и остатки сходились точно.',
      'hint', 'Нажмите «Восстановить последовательность» — система пересчитает проводки автоматически.',
      'href', '#/ledger', 'action', 'gl_seq_restore', 'count', 1
    );
    v_crit := v_crit + 1;
  else
    v_checks := v_checks || jsonb_build_object(
      'id', 'gl_seq_ok', 'sev', 'ok', 'cat', 'Проводки и 1С',
      'title', 'Последовательность проводок целая',
      'detail', 'Все проводки перепроведены по порядку, ОСВ актуальна.',
      'hint', '', 'href', '#/ledger', 'count', 0
    );
    v_ok := v_ok + 1;
  end if;

  if v_recon_cnt > 0 then
    v_checks := v_checks || jsonb_build_object(
      'id', 'recon_diff', 'sev', 'warn', 'cat', 'Сверки и расчёты',
      'title', 'Расхождения в актах сверок (' || v_recon_cnt || ')',
      'detail', 'Несогласованных актов с расхождениями: ' || v_recon_cnt || ' на общую сумму ' || v_recon_sum || ' ₴.',
      'hint', 'Откройте «Акты сверок», разберите расхождения с контрагентом и поставьте ответственного.',
      'href', '#/reconcile', 'count', v_recon_cnt
    );
    v_warn := v_warn + 1;
  else
    v_checks := v_checks || jsonb_build_object(
      'id', 'recon_ok', 'sev', 'ok', 'cat', 'Сверки и расчёты',
      'title', 'Расхождений в актах сверок нет',
      'detail', 'Все активные акты сверок согласованы или без расхождений.',
      'hint', '', 'href', '#/reconcile', 'count', 0
    );
    v_ok := v_ok + 1;
  end if;

  if v_token_bad > 0 then
    v_checks := v_checks || jsonb_build_object(
      'id', 'bank_tokens', 'sev', 'crit', 'cat', 'Банк и Касса',
      'title', 'Не работают ключи загрузки выписок (' || v_token_bad || ')',
      'detail', 'У ' || v_token_bad || ' организаций сбился доступ к банку — выписки и налоги по ним не обновляются.',
      'hint', 'Откройте «Организации» и обновите токен банка.',
      'href', '#/companies', 'count', v_token_bad
    );
    v_crit := v_crit + 1;
  else
    v_checks := v_checks || jsonb_build_object(
      'id', 'bank_tokens_ok', 'sev', 'ok', 'cat', 'Банк и Касса',
      'title', 'Все банковские подключения работают',
      'detail', 'Выписки по всем активным ФОП и ТОВ загружаются стабильно.',
      'hint', '', 'href', '#/companies', 'count', 0
    );
    v_ok := v_ok + 1;
  end if;

  if v_cash_unchk > 0 or v_bank_noitem > 0 then
    v_checks := v_checks || jsonb_build_object(
      'id', 'bank_cash_unclassified', 'sev', 'warn', 'cat', 'Банк и Касса',
      'title', 'Неразнесённые операции за ' || v_month,
      'detail', 'Банк без статьи: ' || v_bank_noitem || ' · Касса без проверки: ' || v_cash_unchk || '.',
      'hint', 'Проверьте правила авторазнесения статей в Банке и отметьте проверенные ордера в Кассе.',
      'href', '#/cash', 'count', v_cash_unchk + v_bank_noitem
    );
    v_warn := v_warn + 1;
  else
    v_checks := v_checks || jsonb_build_object(
      'id', 'bank_cash_ok', 'sev', 'ok', 'cat', 'Банк и Касса',
      'title', 'Все операции Банка и Кассы разнесены',
      'detail', 'За ' || v_month || ' нет неразнесённых платежей и непроверенных кассовых ордеров.',
      'hint', '', 'href', '#/cash', 'count', 0
    );
    v_ok := v_ok + 1;
  end if;

  if v_emp_no_inn > 0 or v_payroll_draft > 0 then
    v_checks := v_checks || jsonb_build_object(
      'id', 'payroll_4df', 'sev', 'warn', 'cat', 'Кадры и 4ДФ',
      'title', 'Кадры и отчётность 4ДФ требуют проверки',
      'detail', 'Активных сотрудников без ІПН (РНОКПП): ' || v_emp_no_inn || ' · Неутверждённых ведомостей: ' || v_payroll_draft || '.',
      'hint', 'Заполните ІПН в «Сотрудниках» (сотрудники также могут загрузить фото ІПН через «Мой кабинет») и утвердите ведомость.',
      'href', '#/staff', 'count', v_emp_no_inn + v_payroll_draft
    );
    v_warn := v_warn + 1;
  else
    v_checks := v_checks || jsonb_build_object(
      'id', 'payroll_4df_ok', 'sev', 'ok', 'cat', 'Кадры и 4ДФ',
      'title', 'Зарплата и ІПН сотрудников в порядке',
      'detail', 'У всех активных сотрудников заполнен ІПН, ведомости утверждены.',
      'hint', '', 'href', '#/payroll', 'count', 0
    );
    v_ok := v_ok + 1;
  end if;

  v_score := greatest(15, least(100, 100 - v_crit * 18 - v_warn * 7));

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'month', month, 'score', score, 'crit', crit_cnt, 'warn', warn_cnt, 'ok', ok_cnt,
    'run_at', run_at, 'run_by', run_by_name
  ) order by id desc), '[]'::jsonb)
    into v_runs
    from (select * from public.buh_audit_runs order by id desc limit 10) r;

  return jsonb_build_object(
    'month', v_month,
    'year', v_year,
    'today', v_today,
    'can_edit', v_can_edit,
    'score', v_score,
    'dps_connected_cnt', v_dps_conn_cnt,
    'dps_unread_cnt', v_dps_unread_cnt,
    'counts', jsonb_build_object('crit', v_crit, 'warn', v_warn, 'ok', v_ok),
    'checks', v_checks,
    'companies', v_companies,
    'runs', v_runs
  );
end $$;
