-- 20261227161000: Responsible Accountants per Organization (Настя = ФОПы, Лиза = ТОВ),
-- Audit Issue Tracking (Solution & Due Date), and Daily Morning Email Digest for Accountants

-- 1. Responsible accountant columns on bank_companies
alter table public.bank_companies
  add column if not exists accountant_email text not null default '',
  add column if not exists accountant_name text not null default '',
  add column if not exists accountant_user_id uuid;

-- Pre-assign as requested by Owner:
-- ФОПы (tax_group is not null) -> Настя (zdrastia@gmail.com)
-- ТОВ (tax_group is null) -> Лиза Блискун (elizabetbliskun@gmail.com)
update public.bank_companies
   set accountant_email = 'zdrastia@gmail.com',
       accountant_name = 'Настя'
 where tax_id <> '00000000'
   and tax_group is not null
   and coalesce(btrim(accountant_email), '') = '';

update public.bank_companies
   set accountant_email = 'elizabetbliskun@gmail.com',
       accountant_name = 'Лиза Блискун'
 where tax_id <> '00000000'
   and tax_group is null
   and coalesce(btrim(accountant_email), '') = '';

-- Also add Настя & Лиза to app_private.work_contacts if missing (so they appear in «Рабочие контакты»)
insert into app_private.work_contacts (display_name, department, responsibility, work_email, personal_email, person_id, active, directory_kind)
select 'Настя', 'Бухгалтерия', 'Ответственный бухгалтер по ФОП', 'zdrastia@gmail.com', 'zdrastia@gmail.com', null, true, 'person'
where not exists (
  select 1 from app_private.work_contacts where lower(coalesce(work_email, '')) = 'zdrastia@gmail.com' or lower(coalesce(personal_email, '')) = 'zdrastia@gmail.com'
);

insert into app_private.work_contacts (display_name, department, responsibility, work_email, personal_email, person_id, active, directory_kind)
select 'Лиза Блискун', 'Бухгалтерия', 'Ответственный бухгалтер по ТОВ', 'elizabetbliskun@gmail.com', 'elizabetbliskun@gmail.com', 471, true, 'person'
where not exists (
  select 1 from app_private.work_contacts where lower(coalesce(work_email, '')) = 'elizabetbliskun@gmail.com' or lower(coalesce(personal_email, '')) = 'elizabetbliskun@gmail.com'
);

-- 2. Responsible accountants directory & morning email preferences
create table if not exists public.buh_accountants (
  email text primary key,
  full_name text not null,
  scope_label text not null default '',
  user_id uuid,
  person_id bigint,
  digest_enabled boolean not null default true,
  invited_at timestamptz,
  last_digest_at timestamptz,
  last_digest_status text not null default '',
  created_at timestamptz not null default now()
);

alter table public.buh_accountants enable row level security;
revoke all on public.buh_accountants from anon, authenticated, public;

insert into public.buh_accountants (email, full_name, scope_label, person_id, digest_enabled)
values
  ('zdrastia@gmail.com', 'Настя', 'ФОПы', null, true),
  ('elizabetbliskun@gmail.com', 'Лиза Блискун', 'ТОВ и общий учёт', 471, true)
on conflict (email) do update set
  full_name = excluded.full_name,
  scope_label = excluded.scope_label,
  person_id = coalesce(public.buh_accountants.person_id, excluded.person_id);

-- 3. Audit issues with accountant solutions & due dates
create table if not exists public.buh_audit_issues (
  id bigserial primary key,
  issue_key text unique not null,
  month text not null,
  company_id uuid references public.bank_companies(id) on delete set null,
  company_name text not null default '',
  category text not null default 'Аудит',
  sev text not null default 'warn' check (sev in ('crit', 'warn')),
  title text not null,
  detail text not null default '',
  assignee_email text not null default '',
  assignee_name text not null default '',
  assignee_user_id uuid,
  status text not null default 'open' check (status in ('open', 'in_progress', 'resolved', 'verified')),
  solution_text text not null default '',
  due_date date,
  answered_at timestamptz,
  answered_by uuid,
  answered_by_name text not null default '',
  verified_at timestamptz,
  verified_by uuid,
  verified_by_name text not null default '',
  auto_detected boolean not null default true,
  is_active boolean not null default true,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

alter table public.buh_audit_issues enable row level security;
revoke all on public.buh_audit_issues from anon, authenticated, public;

create index if not exists idx_buh_audit_issues_assignee on public.buh_audit_issues (assignee_email, is_active, status);

-- 4. Sync live accounting audit findings into per-accountant actionable issues (preserves solutions & due dates!)
create or replace function app_private.buh_audit_issues_sync(p_month text default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Europe/Kyiv')::date;
  v_month text := coalesce(nullif(btrim(p_month), ''), to_char(v_today, 'YYYY-MM'));
  v_mstart date;
  v_mend date;
  v_year integer;
  v_is_past_20 boolean;
  v_limits jsonb;
  v_gl jsonb;
  v_recon_cnt integer := 0;
  v_recon_sum numeric := 0;
  v_emp_no_inn integer := 0;
  v_payroll_draft integer := 0;
  v_cash_unchk integer := 0;
  v_bank_noitem integer := 0;
  v_tov_email text;
  v_tov_name text;
  v_tov_uid uuid;
  v_keys text[] := array[]::text[];
  v_cnt integer := 0;
  r record;
begin
  if v_month !~ '^\d{4}-\d{2}$' then v_month := to_char(v_today, 'YYYY-MM'); end if;
  v_mstart := (v_month || '-01')::date;
  v_mend := (v_mstart + interval '1 month' - interval '1 day')::date;
  v_year := extract(year from v_mstart)::int;
  v_is_past_20 := (v_mend < v_today) or (to_char(v_today, 'YYYY-MM') = v_month and extract(day from v_today)::int >= 20);

  -- Default ТОВ accountant (Лиза) for company-wide general accounting issues
  select coalesce(nullif(c.accountant_email, ''), 'elizabetbliskun@gmail.com'),
         coalesce(nullif(c.accountant_name, ''), 'Лиза Блискун'),
         c.accountant_user_id
    into v_tov_email, v_tov_name, v_tov_uid
    from public.bank_companies c
   where c.active and c.tax_group is null and c.tax_id <> '00000000'
   order by c.name limit 1;
  if v_tov_email is null then
    v_tov_email := 'elizabetbliskun@gmail.com';
    v_tov_name := 'Лиза Блискун';
  end if;

  v_limits := app_private.app_tax_limits__raw(v_year)::jsonb;
  v_gl := app_private.gl_seq_status();

  -- A) Per-company FOP annual limit >= 85%
  for r in
    select
      c.id, c.name, c.tax_id,
      coalesce(nullif(c.accountant_email, ''), 'zdrastia@gmail.com') as acc_email,
      coalesce(nullif(c.accountant_name, ''), 'Настя') as acc_name,
      c.accountant_user_id as acc_uid,
      round(coalesce((x->>'v')::numeric, 0), 2) as year_inc,
      round(coalesce((x->>'lim')::numeric, 0), 2) as lim_uah,
      round(coalesce((x->>'pct')::numeric, 0), 1) as pct
    from jsonb_array_elements(coalesce(v_limits->'rows', '[]'::jsonb)) x
    join public.bank_companies c on c.id = (x->>'id')::uuid
    where c.active and coalesce((x->>'pct')::numeric, 0) >= 85
  loop
    v_keys := array_append(v_keys, 'fop_limit:' || v_year || ':' || r.id::text);
    insert into public.buh_audit_issues (
      issue_key, month, company_id, company_name, category, sev, title, detail,
      assignee_email, assignee_name, assignee_user_id, auto_detected, is_active, last_seen_at
    ) values (
      'fop_limit:' || v_year || ':' || r.id::text, v_month, r.id, r.name, 'Лимиты ФОП',
      case when r.pct >= 100 then 'crit' else 'warn' end,
      case when r.pct >= 100 then 'Превышен годовой лимит ФОП: ' || r.name else 'Подходит к лимиту (' || r.pct || '%): ' || r.name end,
      'Оборот за ' || v_year || ' год: ' || r.year_inc || ' ₴ из ' || r.lim_uah || ' ₴ (' || r.pct || '%). Проверьте возвраты/собственные переводы и переведите терминалы на ФОП с запасом.',
      r.acc_email, r.acc_name, r.acc_uid, true, true, now()
    )
    on conflict (issue_key) do update set
      month = excluded.month,
      sev = excluded.sev,
      title = excluded.title,
      detail = excluded.detail,
      assignee_email = excluded.assignee_email,
      assignee_name = excluded.assignee_name,
      assignee_user_id = excluded.assignee_user_id,
      is_active = true,
      last_seen_at = now();
    v_cnt := v_cnt + 1;
  end loop;

  -- B) Per-FOP unpaid ЄП or ВЗ in MFO 899998 after 20th
  if v_is_past_20 then
    for r in
      with m_inc as (
        select owner_tax_id as tax_id, round(coalesce(sum(amount), 0), 2) as inc_uah
        from public.bank_daily
        where day between v_mstart and v_mend and direction = 'C' and coalesce(internal_kind, '') not in ('self', 'cash_own') and not refund
        group by owner_tax_id
      ),
      m_tax as (
        select
          owner_tax_id as tax_id,
          coalesce(sum(amount_uah) filter (where source_osnd ~* '(^|[^а-яіїєґa-z])(єп|еп|єдин[а-яіїєґ]*\s+подат|един[а-я]*\s+налог|18050400|18050300)'), 0) as ep_sum,
          coalesce(sum(amount_uah) filter (where source_osnd ~* '(^|[^а-яіїєґa-z])(вз|військов|военн|11011700|11011000)'), 0) as vz_sum
        from public.bank_transactions
        where direction = 'D' and source_aut_cntr_mfo = '899998'
          and source_dat_od ~ '^[0-9]{2}\.[0-9]{2}\.[0-9]{4}$'
          and to_date(source_dat_od, 'DD.MM.YYYY') between v_mstart and v_mend
        group by owner_tax_id
      )
      select
        c.id, c.name, c.tax_id,
        coalesce(nullif(c.accountant_email, ''), 'zdrastia@gmail.com') as acc_email,
        coalesce(nullif(c.accountant_name, ''), 'Настя') as acc_name,
        c.accountant_user_id as acc_uid,
        coalesce(mt.ep_sum, 0) as ep_sum,
        coalesce(mt.vz_sum, 0) as vz_sum
      from public.bank_companies c
      left join m_inc mi on mi.tax_id = c.tax_id
      left join m_tax mt on mt.tax_id = c.tax_id
      where c.active and c.tax_group in (1, 2) and c.tax_id <> '00000000'
        and coalesce(mi.inc_uah, 0) > 0
        and (coalesce(mt.ep_sum, 0) = 0 or coalesce(mt.vz_sum, 0) = 0)
    loop
      v_keys := array_append(v_keys, 'fop_tax:' || v_month || ':' || r.id::text);
      insert into public.buh_audit_issues (
        issue_key, month, company_id, company_name, category, sev, title, detail,
        assignee_email, assignee_name, assignee_user_id, auto_detected, is_active, last_seen_at
      ) values (
        'fop_tax:' || v_month || ':' || r.id::text, v_month, r.id, r.name, 'Налоги ФОП', 'warn',
        'Не найдена оплата ' || trim(both ' и ' from (case when r.ep_sum = 0 then 'ЄП' else '' end) || ' и ' || (case when r.vz_sum = 0 then 'ВЗ' else '' end)) || ' за ' || v_month || ': ' || r.name,
        'По выписке Казначейства (МФО 899998) за ' || v_month || ' не видна оплата налога. Проверьте, прошла ли оплата с другого счёта/карты, или оплатите срочно.',
        r.acc_email, r.acc_name, r.acc_uid, true, true, now()
      )
      on conflict (issue_key) do update set
        title = excluded.title, detail = excluded.detail,
        assignee_email = excluded.assignee_email, assignee_name = excluded.assignee_name, assignee_user_id = excluded.assignee_user_id,
        is_active = true, last_seen_at = now();
      v_cnt := v_cnt + 1;
    end loop;
  end if;

  -- C) Per-company broken bank token
  for r in
    select id, name, tax_id, token_status,
           coalesce(nullif(accountant_email, ''), case when tax_group is null then v_tov_email else 'zdrastia@gmail.com' end) as acc_email,
           coalesce(nullif(accountant_name, ''), case when tax_group is null then v_tov_name else 'Настя' end) as acc_name,
           accountant_user_id as acc_uid
    from public.bank_companies
    where active and tax_id <> '00000000' and coalesce(token_status, '') <> 'работает'
  loop
    v_keys := array_append(v_keys, 'bank_token:' || r.id::text);
    insert into public.buh_audit_issues (
      issue_key, month, company_id, company_name, category, sev, title, detail,
      assignee_email, assignee_name, assignee_user_id, auto_detected, is_active, last_seen_at
    ) values (
      'bank_token:' || r.id::text, v_month, r.id, r.name, 'Банк и выписки', 'crit',
      'Не работает загрузка выписки банка: ' || r.name,
      'Статус токена: ' || coalesce(nullif(r.token_status, ''), 'не активен') || '. Из-за этого не обновляются обороты, лимиты и оплаты налогов.',
      r.acc_email, r.acc_name, r.acc_uid, true, true, now()
    )
    on conflict (issue_key) do update set
      month = excluded.month, detail = excluded.detail,
      assignee_email = excluded.assignee_email, assignee_name = excluded.assignee_name, assignee_user_id = excluded.assignee_user_id,
      is_active = true, last_seen_at = now();
    v_cnt := v_cnt + 1;
  end loop;

  -- D) Per-company DPS tax debt > 0
  for r in
    select c.id, c.name, d.tax_debt_uah,
           coalesce(nullif(c.accountant_email, ''), case when c.tax_group is null then v_tov_email else 'zdrastia@gmail.com' end) as acc_email,
           coalesce(nullif(c.accountant_name, ''), case when c.tax_group is null then v_tov_name else 'Настя' end) as acc_name,
           c.accountant_user_id as acc_uid
    from public.tax_dps_checks d
    join public.bank_companies c on c.id = d.company_id
    where c.active and coalesce(d.tax_debt_uah, 0) > 0
  loop
    v_keys := array_append(v_keys, 'dps_debt:' || r.id::text);
    insert into public.buh_audit_issues (
      issue_key, month, company_id, company_name, category, sev, title, detail,
      assignee_email, assignee_name, assignee_user_id, auto_detected, is_active, last_seen_at
    ) values (
      'dps_debt:' || r.id::text, v_month, r.id, r.name, 'Налоговая (ДПС)', 'crit',
      'Налоговый долг в ДПС (' || r.tax_debt_uah || ' ₴): ' || r.name,
      'Зафиксирована задолженность перед бюджетом. Проверьте реквизиты бюджетного IBAN и погасите долг.',
      r.acc_email, r.acc_name, r.acc_uid, true, true, now()
    )
    on conflict (issue_key) do update set
      month = excluded.month, title = excluded.title, detail = excluded.detail,
      assignee_email = excluded.assignee_email, assignee_name = excluded.assignee_name, assignee_user_id = excluded.assignee_user_id,
      is_active = true, last_seen_at = now();
    v_cnt := v_cnt + 1;
  end loop;

  -- E) General / ТОВ accounting contours -> Лиза (ТОВ accountant)
  if coalesce(v_gl->>'broken_from', '') <> '' then
    v_keys := array_append(v_keys, 'gl_seq');
    insert into public.buh_audit_issues (
      issue_key, month, company_id, company_name, category, sev, title, detail,
      assignee_email, assignee_name, assignee_user_id, auto_detected, is_active, last_seen_at
    ) values (
      'gl_seq', v_month, null, 'Общий учёт / ТОВ', 'Проводки и 1С', 'crit',
      'Сбита последовательность проводок с ' || (v_gl->>'broken_from'),
      'Нужно запустить восстановление последовательности проводок, чтобы ОСВ и остатки сходились точно.',
      v_tov_email, v_tov_name, v_tov_uid, true, true, now()
    )
    on conflict (issue_key) do update set
      month = excluded.month, title = excluded.title,
      assignee_email = excluded.assignee_email, assignee_name = excluded.assignee_name, assignee_user_id = excluded.assignee_user_id,
      is_active = true, last_seen_at = now();
    v_cnt := v_cnt + 1;
  end if;

  select count(*)::int, round(coalesce(sum(abs(diff_kop)) / 100.0, 0), 2)
    into v_recon_cnt, v_recon_sum
    from public.reconciliation_acts
   where not agreed and abs(coalesce(diff_kop, 0)) > 100;
  if v_recon_cnt > 0 then
    v_keys := array_append(v_keys, 'recon_diff');
    insert into public.buh_audit_issues (
      issue_key, month, company_id, company_name, category, sev, title, detail,
      assignee_email, assignee_name, assignee_user_id, auto_detected, is_active, last_seen_at
    ) values (
      'recon_diff', v_month, null, 'Общий учёт / ТОВ', 'Акты сверок', 'warn',
      'Несогласованные расхождения в актах сверок (' || v_recon_cnt || ')',
      'Всего расхождений: ' || v_recon_cnt || ' актов на сумму ' || v_recon_sum || ' ₴. Разберите расхождения с контрагентами.',
      v_tov_email, v_tov_name, v_tov_uid, true, true, now()
    )
    on conflict (issue_key) do update set
      month = excluded.month, title = excluded.title, detail = excluded.detail,
      assignee_email = excluded.assignee_email, assignee_name = excluded.assignee_name, assignee_user_id = excluded.assignee_user_id,
      is_active = true, last_seen_at = now();
    v_cnt := v_cnt + 1;
  end if;

  select count(*)::int into v_emp_no_inn from public.employees where fired_on is null and coalesce(btrim(tax_id), '') = '';
  select count(*)::int into v_payroll_draft from public.payroll_sheets where status <> 'approved' and month in (v_mstart, (v_mstart - interval '1 month')::date);
  if v_emp_no_inn > 0 or v_payroll_draft > 0 then
    v_keys := array_append(v_keys, 'payroll_4df:' || v_month);
    insert into public.buh_audit_issues (
      issue_key, month, company_id, company_name, category, sev, title, detail,
      assignee_email, assignee_name, assignee_user_id, auto_detected, is_active, last_seen_at
    ) values (
      'payroll_4df:' || v_month, v_month, null, 'Кадры и 4ДФ (ТОВ)', 'Кадры и 4ДФ', 'warn',
      'Кадры и 4ДФ: без ІПН ' || v_emp_no_inn || ' · ведомостей в черновике ' || v_payroll_draft,
      'Проверьте и внесите ІПН активных сотрудников перед сдачей отчёта 4ДФ, проверьте черновики зарплатных ведомостей.',
      v_tov_email, v_tov_name, v_tov_uid, true, true, now()
    )
    on conflict (issue_key) do update set
      title = excluded.title, detail = excluded.detail,
      assignee_email = excluded.assignee_email, assignee_name = excluded.assignee_name, assignee_user_id = excluded.assignee_user_id,
      is_active = true, last_seen_at = now();
    v_cnt := v_cnt + 1;
  end if;

  select count(*)::int into v_cash_unchk from public.cash_ops where cancelled_at is null and checked_at is null and (op_at at time zone 'Europe/Kyiv')::date between v_mstart and v_mend;
  select count(*)::int into v_bank_noitem from public.bank_transactions t left join public.bank_tx_items ti on ti.tx_id = t.id where ti.tx_id is null and t.source_dat_od ~ '^[0-9]{2}\.[0-9]{2}\.[0-9]{4}$' and to_date(t.source_dat_od, 'DD.MM.YYYY') between v_mstart and v_mend;
  if v_cash_unchk > 0 or v_bank_noitem > 0 then
    v_keys := array_append(v_keys, 'bank_cash:' || v_month);
    insert into public.buh_audit_issues (
      issue_key, month, company_id, company_name, category, sev, title, detail,
      assignee_email, assignee_name, assignee_user_id, auto_detected, is_active, last_seen_at
    ) values (
      'bank_cash:' || v_month, v_month, null, 'Банк и Касса', 'Банк и Касса', 'warn',
      'Неразнесённые операции за ' || v_month || ': банк ' || v_bank_noitem || ', касса ' || v_cash_unchk,
      'Разнесите статьи по банковским выпискам и проверьте кассовые ордера.',
      v_tov_email, v_tov_name, v_tov_uid, true, true, now()
    )
    on conflict (issue_key) do update set
      title = excluded.title, detail = excluded.detail,
      assignee_email = excluded.assignee_email, assignee_name = excluded.assignee_name, assignee_user_id = excluded.assignee_user_id,
      is_active = true, last_seen_at = now();
    v_cnt := v_cnt + 1;
  end if;

  -- Auto-deactivate auto_detected issues for this month that are no longer broken
  update public.buh_audit_issues
     set is_active = false,
         status = case when status in ('open', 'in_progress') then 'resolved' else status end
   where auto_detected
     and is_active
     and month = v_month
     and not (issue_key = any(v_keys));

  return v_cnt;
end $$;

-- 5. Morning email builder per accountant (pure text + subject for digest/run.js plain() or manual send)
create or replace function app_private.buh_audit_mail_build(p_email text, p_now timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_today date := (p_now at time zone 'Europe/Kyiv')::date;
  v_acc record;
  v_lines text[] := array[]::text[];
  v_cnt integer := 0;
  v_crit integer := 0;
  v_overdue integer := 0;
  v_no_answer integer := 0;
  r record;
begin
  perform app_private.buh_audit_issues_sync(to_char(v_today, 'YYYY-MM'));

  select * into v_acc from public.buh_accountants where lower(email) = v_email;
  if v_acc.email is null then return null; end if;

  v_lines := array_append(v_lines, 'Доброе утро, ' || v_acc.full_name || '!');
  v_lines := array_append(v_lines, 'Утренняя сводка аудита бухгалтерии «Адонай» за ' || to_char(v_today, 'DD.MM.YYYY') || ' (' || v_acc.scope_label || ').');
  v_lines := array_append(v_lines, '');

  for r in
    select *
    from public.buh_audit_issues
    where lower(assignee_email) = v_email
      and is_active
      and status <> 'verified'
    order by
      case sev when 'crit' then 0 else 1 end,
      case when due_date is not null and due_date < v_today then 0 when due_date is null then 1 else 2 end,
      id
  loop
    v_cnt := v_cnt + 1;
    if r.sev = 'crit' then v_crit := v_crit + 1; end if;
    if r.due_date is not null and r.due_date < v_today and r.status <> 'resolved' then v_overdue := v_overdue + 1; end if;
    if coalesce(btrim(r.solution_text), '') = '' or r.due_date is null then v_no_answer := v_no_answer + 1; end if;

    v_lines := array_append(
      v_lines,
      (case when r.sev = 'crit' then '🔴 [СРОЧНО] ' else '🟡 [ПРОВЕРИТЬ] ' end) || r.title
    );
    if r.detail <> '' then
      v_lines := array_append(v_lines, '   Что найдено: ' || r.detail);
    end if;
    if coalesce(btrim(r.solution_text), '') <> '' then
      v_lines := array_append(v_lines, '   Ваше решение: ' || r.solution_text || coalesce(' · Срок: ' || to_char(r.due_date, 'DD.MM.YYYY'), ' · Срок не указан'));
    else
      v_lines := array_append(v_lines, '   ⚠ Ждём ваш ответ: зайдите на сайт, напишите решение и поставьте срок исправления.');
    end if;
    v_lines := array_append(v_lines, '');
  end loop;

  if v_cnt = 0 then
    v_lines := array_append(v_lines, '🟢 На сегодня открытых замечаний по вашим организациям нет — всё под контролем!');
    v_lines := array_append(v_lines, '');
  end if;

  v_lines := array_append(v_lines, '👉 Открыть раздел «Аудит бухгалтерии → Задачи и решения», написать решение и указать сроки:');
  v_lines := array_append(v_lines, 'https://lyolyaola.github.io/adonai/#/buhaudit/team');
  v_lines := array_append(v_lines, '');
  v_lines := array_append(v_lines, '— Автоматический аудит бухгалтерии Адонай');

  return jsonb_build_object(
    'to', v_acc.email,
    'name', v_acc.full_name,
    'n', v_cnt,
    'crit', v_crit,
    'overdue', v_overdue,
    'no_answer', v_no_answer,
    'subject', 'Адонай · Утренний аудит (' || v_acc.scope_label || ') ' || to_char(v_today, 'DD.MM') || ': ' || v_cnt || ' вопросов' || (case when v_crit > 0 then ' (срочных: ' || v_crit || ')' else '' end),
    'text', array_to_string(v_lines, E'\n')
  );
end $$;

-- 6. Hook accountant morning audit digest right into existing digest_prepare / digest_next (kind = 'buh_audit')
create unique index if not exists idx_digest_outbox_buh_audit
  on app_private.digest_outbox (day, addr_hash)
  where kind = 'buh_audit';

create or replace function app_private.buh_audit_digest_prepare(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  s app_private.digest_settings;
  k date := (p_now at time zone 'Europe/Kyiv')::date;
  tm time := (p_now at time zone 'Europe/Kyiv')::time;
  n integer := 0;
begin
  select * into s from app_private.digest_settings where id = 1;
  if not s.enabled or tm < s.send_from or tm >= s.send_to then return 0; end if;

  perform app_private.buh_audit_issues_sync(to_char(k, 'YYYY-MM'));

  with x as (
    insert into app_private.digest_outbox (kind, day, addr_hash, rights_hash, next_try_at)
    select 'buh_audit', k, md5(lower(btrim(a.email))), lower(btrim(a.email)), p_now
      from public.buh_accountants a
     where a.digest_enabled
       and exists (
         select 1 from public.buh_audit_issues i
         where lower(i.assignee_email) = lower(a.email) and i.is_active and i.status <> 'verified'
       )
    on conflict (day, addr_hash) where kind = 'buh_audit' do nothing
    returning id
  )
  select count(app_private.digest_ev(id, 'queued')) into n from x;
  return n;
end $$;

create or replace function app_private.buh_audit_digest_next(p_now timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s app_private.digest_settings;
  b app_private.digest_outbox;
  k date := (p_now at time zone 'Europe/Kyiv')::date;
  tm time := (p_now at time zone 'Europe/Kyiv')::time;
  m jsonb;
  v_to text;
  n integer;
begin
  select * into s from app_private.digest_settings where id = 1;
  with x as (
    update app_private.digest_outbox
       set status = case when tries > 0 then 'failed' else 'skipped' end, reason = 'too_late', updated_at = p_now
     where kind = 'buh_audit' and status = 'queued' and (day < k or tm >= s.send_to)
     returning id
  )
  select count(app_private.digest_ev(id, 'stopped', 'too_late')) into n from x;

  if not s.enabled or tm < s.send_from or tm >= s.send_to then return null; end if;
  if (select count(*) from app_private.digest_events e where e.ev = 'sending' and e.at >= k::timestamp at time zone 'Europe/Kyiv') >= s.daily_limit then
    return null;
  end if;

  select * into b
    from app_private.digest_outbox
   where kind = 'buh_audit' and status = 'queued' and next_try_at <= p_now and day = k
   order by id limit 1 for update skip locked;
  if b.id is null then return null; end if;

  v_to := b.rights_hash; -- stores normalized accountant email for kind = 'buh_audit'
  m := app_private.buh_audit_mail_build(v_to, p_now);
  if m is null or coalesce((m->>'n')::int, 0) = 0 then
    update app_private.digest_outbox set status = 'skipped', reason = 'empty', updated_at = p_now where id = b.id;
    perform app_private.digest_ev(b.id, 'skipped', 'empty');
    return null;
  end if;

  update app_private.digest_outbox
     set status = 'sending', tries = tries + 1, lease_until = p_now + interval '10 minutes',
         lang = 'ru', items = (m->>'n')::int, updated_at = p_now
   where id = b.id;
  update public.buh_accountants
     set last_digest_at = p_now, last_digest_status = 'sending'
   where lower(email) = lower(v_to);
  insert into app_private.digest_events(outbox_id, at, ev) values (b.id, p_now, 'sending');

  return jsonb_build_object(
    'id', b.id,
    'key', 'buh-audit-' || b.id,
    'to', v_to,
    'lang', 'ru',
    'mail', jsonb_build_object('subject', m->>'subject', 'text', m->>'text')
  );
end $$;

-- Patch digest_prepare & digest_next to ALSO queue & dispatch buh_audit morning digests seamlessly!
create or replace function app_private.digest_prepare(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare s app_private.digest_settings; tm time := (p_now at time zone 'Europe/Kyiv')::time; n int; n2 int;
begin
  perform app_private.milk_note_prepare(p_now);
  n2 := app_private.buh_audit_digest_prepare(p_now);
  select * into s from app_private.digest_settings where id = 1;
  if not s.enabled or tm < s.send_from or tm >= s.send_to then return coalesce(n2, 0); end if;
  with x as (insert into app_private.digest_outbox(user_id, day, addr_hash, rights_hash, next_try_at)
    select a.user_id, (p_now at time zone 'Europe/Kyiv')::date - 1, app_private.dg_addr_hash(a.user_id), app_private.dg_rights_hash(a.user_id), p_now
      from public.app_users a where a.status = 'active' and app_private.digest_block(a.user_id) is null
    on conflict (user_id, day) do nothing returning id)
  select count(app_private.digest_ev(id, 'queued')) into n from x;
  return coalesce(n, 0) + coalesce(n2, 0);
end $$;

create or replace function app_private.digest_next(p_now timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare s app_private.digest_settings; b app_private.digest_outbox; k date := (p_now at time zone 'Europe/Kyiv')::date; tm time := (p_now at time zone 'Europe/Kyiv')::time; why text; d jsonb; v_lang text; v_mail text; rh text; n int;
begin
  perform pg_advisory_xact_lock(hashtext('adonai_digest'));
  select * into s from app_private.digest_settings where id = 1;
  with x as (update app_private.digest_outbox set status = 'unknown', reason = 'no_answer', updated_at = p_now where status = 'sending' and lease_until < p_now returning id)
  select count(app_private.digest_ev(id, 'unknown', 'no_answer')) into n from x;
  if app_private.milk_note_on() then d := app_private.milk_note_next(p_now); if d is not null then return d; end if; end if;
  d := app_private.buh_audit_digest_next(p_now);
  if d is not null then return d; end if;
  if not s.enabled then return null; end if;
  with x as (update app_private.digest_outbox set status = case when tries > 0 then 'failed' else 'skipped' end, reason = 'too_late', updated_at = p_now
              where kind = 'digest' and status = 'queued' and (day < k - 1 or tm >= s.send_to) returning id)
  select count(app_private.digest_ev(id, 'stopped', 'too_late')) into n from x;
  if tm < s.send_from or tm >= s.send_to then return null; end if;
  if (select count(*) from app_private.digest_events e where e.ev = 'sending' and e.at >= k::timestamp at time zone 'Europe/Kyiv') >= s.daily_limit then return jsonb_build_object('stop', 'daily_limit'); end if;
  loop
    select * into b from app_private.digest_outbox where kind = 'digest' and status = 'queued' and next_try_at <= p_now and day = k - 1 order by next_try_at, id limit 1 for update skip locked;
    if b.id is null then return null; end if;
    why := app_private.digest_block(b.user_id);
    if why is null and app_private.dg_addr_hash(b.user_id) is distinct from b.addr_hash then why := 'address_changed'; end if;
    if why is null then
      rh := app_private.dg_rights_hash(b.user_id);
      if rh is distinct from b.rights_hash then perform app_private.digest_ev(b.id, 'rights_changed'); end if;
      d := app_private.digest_data(b.user_id, b.day, p_now);
      if d is null then why := 'not_active';
      elsif jsonb_array_length(d->'y') + jsonb_array_length(d->'a') + jsonb_array_length(d->'n') = 0 and not s.send_empty then why := 'empty'; end if;
    end if;
    if why is not null then
      update app_private.digest_outbox set status = 'skipped', reason = why, updated_at = p_now where id = b.id;
      perform app_private.digest_ev(b.id, 'skipped', why); continue;
    end if;
    select coalesce(nullif(a.lang, ''), 'ru'), btrim(a.email) into v_lang, v_mail from public.app_users a where a.user_id = b.user_id;
    if v_lang not in ('ru', 'uk', 'en') then v_lang := 'ru'; end if;
    update app_private.digest_outbox set status = 'sending', tries = tries + 1, lease_until = p_now + interval '10 minutes', rights_hash = rh, lang = v_lang,
      items = jsonb_array_length(d->'y') + jsonb_array_length(d->'a') + jsonb_array_length(d->'n'), updated_at = p_now where id = b.id;
    insert into app_private.digest_events(outbox_id, at, ev) values (b.id, p_now, 'sending');
    return jsonb_build_object('id', b.id, 'key', 'digest-' || b.id, 'to', v_mail, 'lang', v_lang, 'data', d);
  end loop;
end $$;

-- 7. Authenticated RPCs for the «Бухгалтеры и отработка» UI tab
create or replace function public.buh_audit_team_get(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Europe/Kyiv')::date;
  v_month text := coalesce(nullif(btrim(p->>'month'), ''), to_char(v_today, 'YYYY-MM'));
  v_is_owner boolean := app_private.is_owner();
  v_my_email text;
  v_can_manage boolean := (app_private.is_owner() or app_private.acc_edit('sys.users')) and not app_private.is_director();
  v_accounts jsonb;
  v_issues jsonb;
  v_companies jsonb;
  v_mail_cfg jsonb;
begin
  if not (app_private.is_owner() or app_private.acc_view_any(array['acc.ledger','acc.rules','acc.reports','bank.journal','salary.sheet'])) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  select lower(btrim(coalesce(email, ''))) into v_my_email from public.app_users where user_id = auth.uid();

  perform app_private.buh_audit_issues_sync(v_month);

  select jsonb_build_object(
    'enabled', s.enabled,
    'mail_user', s.mail_user,
    'send_from', to_char(s.send_from, 'HH24:MI'),
    'send_to', to_char(s.send_to, 'HH24:MI'),
    'last_stop', s.last_stop,
    'last_run_at', s.last_run_at
  ) into v_mail_cfg
  from app_private.digest_settings s where s.id = 1;

  select coalesce(jsonb_agg(jsonb_build_object(
    'email', a.email,
    'full_name', a.full_name,
    'scope_label', a.scope_label,
    'user_id', coalesce(a.user_id, u.user_id),
    'user_status', coalesce(u.status, 'not_invited'),
    'last_sign_in', au.last_sign_in_at,
    'invited_at', coalesce(a.invited_at, au.invited_at),
    'digest_enabled', a.digest_enabled,
    'last_digest_at', a.last_digest_at,
    'last_digest_status', a.last_digest_status,
    'companies_cnt', (select count(*)::int from public.bank_companies c where c.active and lower(c.accountant_email) = lower(a.email)),
    'open_cnt', (select count(*)::int from public.buh_audit_issues i where i.is_active and i.status <> 'verified' and lower(i.assignee_email) = lower(a.email)),
    'crit_cnt', (select count(*)::int from public.buh_audit_issues i where i.is_active and i.status <> 'verified' and i.sev = 'crit' and lower(i.assignee_email) = lower(a.email)),
    'no_answer_cnt', (select count(*)::int from public.buh_audit_issues i where i.is_active and i.status <> 'verified' and (coalesce(btrim(i.solution_text), '') = '' or i.due_date is null) and lower(i.assignee_email) = lower(a.email)),
    'overdue_cnt', (select count(*)::int from public.buh_audit_issues i where i.is_active and i.status in ('open', 'in_progress') and i.due_date < v_today and lower(i.assignee_email) = lower(a.email)),
    'resolved_cnt', (select count(*)::int from public.buh_audit_issues i where i.is_active and i.status = 'resolved' and lower(i.assignee_email) = lower(a.email))
  ) order by a.full_name), '[]'::jsonb)
  into v_accounts
  from public.buh_accountants a
  left join public.app_users u on lower(u.email) = lower(a.email)
  left join auth.users au on lower(au.email) = lower(a.email);

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', i.id,
    'issue_key', i.issue_key,
    'month', i.month,
    'company_id', i.company_id,
    'company_name', i.company_name,
    'category', i.category,
    'sev', i.sev,
    'title', i.title,
    'detail', i.detail,
    'assignee_email', i.assignee_email,
    'assignee_name', i.assignee_name,
    'status', i.status,
    'solution_text', i.solution_text,
    'due_date', i.due_date,
    'overdue', (i.due_date is not null and i.due_date < v_today and i.status in ('open', 'in_progress')),
    'answered_at', i.answered_at,
    'answered_by_name', i.answered_by_name,
    'verified_at', i.verified_at,
    'verified_by_name', i.verified_by_name
  ) order by
    case i.status when 'open' then 0 when 'in_progress' then 1 when 'resolved' then 2 else 3 end,
    case i.sev when 'crit' then 0 else 1 end,
    i.due_date asc nulls first,
    i.id
  ), '[]'::jsonb)
  into v_issues
  from public.buh_audit_issues i
  where i.is_active
    and (v_is_owner or v_can_manage or lower(i.assignee_email) = v_my_email or app_private.acc_edit('acc.rules'));

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id,
    'name', c.name,
    'tax_id', c.tax_id,
    'tax_group', c.tax_group,
    'active', c.active,
    'accountant_email', c.accountant_email,
    'accountant_name', c.accountant_name
  ) order by c.active desc, (case when c.tax_group is null then 0 else 1 end), c.name), '[]'::jsonb)
  into v_companies
  from public.bank_companies c
  where c.tax_id <> '00000000';

  return jsonb_build_object(
    'today', v_today,
    'month', v_month,
    'is_owner', v_is_owner,
    'can_manage', v_can_manage,
    'my_email', v_my_email,
    'mail_cfg', v_mail_cfg,
    'accountants', v_accounts,
    'issues', v_issues,
    'companies', v_companies
  );
end $$;

create or replace function public.buh_audit_issue_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint := (p->>'id')::bigint;
  v_status text := lower(btrim(coalesce(p->>'status', '')));
  v_solution text := left(btrim(coalesce(p->>'solution_text', '')), 2000);
  v_due date := nullif(btrim(coalesce(p->>'due_date', '')), '')::date;
  v_is_owner boolean := app_private.is_owner() and not app_private.is_director();
  v_my_email text;
  v_my_name text;
  v_row public.buh_audit_issues;
begin
  if not (app_private.is_owner() or app_private.acc_view_any(array['acc.ledger','acc.rules','acc.reports','bank.journal'])) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if app_private.is_director() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  select lower(btrim(coalesce(email, ''))), coalesce(nullif(full_name, ''), email, 'Бухгалтер')
    into v_my_email, v_my_name
    from public.app_users where user_id = auth.uid();

  select * into v_row from public.buh_audit_issues where id = v_id;
  if v_row.id is null then raise exception using errcode = '22023', message = 'not_found'; end if;

  if not v_is_owner and lower(v_row.assignee_email) <> v_my_email and not app_private.acc_edit('acc.rules') then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  if v_status = '' then v_status := case when v_solution <> '' then 'in_progress' else v_row.status end; end if;
  if v_status not in ('open', 'in_progress', 'resolved', 'verified') then
    raise exception using errcode = '22023', message = 'bad_status';
  end if;
  if v_status = 'verified' and not v_is_owner then
    raise exception using errcode = '42501', message = 'owner_only_verify';
  end if;

  update public.buh_audit_issues
     set status = v_status,
         solution_text = v_solution,
         due_date = v_due,
         answered_at = case when v_solution <> '' or v_due is not null then now() else answered_at end,
         answered_by = case when v_solution <> '' or v_due is not null then auth.uid() else answered_by end,
         answered_by_name = case when v_solution <> '' or v_due is not null then v_my_name else answered_by_name end,
         verified_at = case when v_status = 'verified' then now() else null end,
         verified_by = case when v_status = 'verified' then auth.uid() else null end,
         verified_by_name = case when v_status = 'verified' then v_my_name else '' end
   where id = v_id;

  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, new_data, note)
  values (
    auth.uid(), v_my_name, 'accounting', 'buh_audit_issues', v_id::text, 'update',
    jsonb_build_object('title', v_row.title, 'status', v_status, 'due_date', v_due, 'solution', left(v_solution, 200)),
    'Ответ по аудиту (' || v_status || '): ' || v_row.title
  );

  return jsonb_build_object('ok', true, 'id', v_id, 'status', v_status);
end $$;

create or replace function public.buh_company_accountant_set(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cid uuid := nullif(btrim(coalesce(p->>'company_id', '')), '')::uuid;
  v_email text := lower(btrim(coalesce(p->>'accountant_email', '')));
  v_name text := left(btrim(coalesce(p->>'accountant_name', '')), 120);
  v_uid uuid;
  v_cname text;
begin
  if not (app_private.is_owner() or app_private.acc_edit('sys.users')) or app_private.is_director() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if v_cid is null or v_email = '' then
    raise exception using errcode = '22023', message = 'bad_args';
  end if;

  if v_name = '' then
    select full_name into v_name from public.buh_accountants where lower(email) = v_email;
  end if;
  if coalesce(v_name, '') = '' then v_name := split_part(v_email, '@', 1); end if;

  select user_id into v_uid from public.app_users where lower(email) = v_email limit 1;

  insert into public.buh_accountants (email, full_name, user_id, digest_enabled)
  values (v_email, v_name, v_uid, true)
  on conflict (email) do update set
    full_name = case when excluded.full_name <> '' then excluded.full_name else public.buh_accountants.full_name end,
    user_id = coalesce(excluded.user_id, public.buh_accountants.user_id);

  update public.bank_companies
     set accountant_email = v_email,
         accountant_name = v_name,
         accountant_user_id = v_uid
   where id = v_cid
   returning name into v_cname;

  update public.buh_audit_issues
     set assignee_email = v_email,
         assignee_name = v_name,
         assignee_user_id = v_uid
   where company_id = v_cid and is_active and status <> 'verified';

  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
  values (auth.uid(), coalesce((select full_name from public.app_users where user_id = auth.uid()), 'Владелец'), 'accounting', 'bank_companies', v_cid::text, 'update', 'Назначен бухгалтер ' || v_name || ' (' || v_email || ') для ' || coalesce(v_cname, ''));

  return jsonb_build_object('ok', true);
end $$;

create or replace function public.buh_accountant_digest_toggle(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p->>'email', '')));
  v_on boolean := coalesce((p->>'enabled')::boolean, true);
begin
  if not (app_private.is_owner() or app_private.acc_edit('sys.users')) or app_private.is_director() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  update public.buh_accountants set digest_enabled = v_on where lower(email) = v_email;
  return jsonb_build_object('ok', true, 'enabled', v_on);
end $$;

create or replace function public.buh_audit_mail_preview(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p->>'email', '')));
begin
  if not (app_private.is_owner() or app_private.acc_view_any(array['acc.ledger','acc.rules','acc.reports'])) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  return coalesce(app_private.buh_audit_mail_build(v_email), jsonb_build_object('error', 'not_found'));
end $$;

-- Service-role helper to activate & configure accountant permissions immediately after auth invite
create or replace function public.buh_srv_accountant_activate(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (p->>'user_id')::uuid;
  v_email text := lower(btrim(coalesce(p->>'email', '')));
  v_name text := left(btrim(coalesce(p->>'full_name', '')), 120);
  v_scope text := left(btrim(coalesce(p->>'scope_label', '')), 120);
  v_person_id bigint := nullif(btrim(coalesce(p->>'person_id', '')), '')::bigint;
  v_areas text[] := array['acc.ledger','acc.reports','acc.rules','bank.journal','bank.recon','cash.journal','salary.sheet','ref.companies','ref.cps','ref.staff','sys.tasks'];
  v_edit_areas text[] := array['acc.rules','bank.recon','sys.tasks'];
  v_a text;
begin
  if v_uid is null or v_email = '' then
    raise exception using errcode = '22023', message = 'bad_args';
  end if;

  insert into public.app_users (user_id, email, full_name, role, status, is_accountant, is_admin, is_director, person_id, lang, sections, decided_at)
  values (v_uid, v_email, v_name, 'member', 'active', true, false, false, v_person_id, 'ru', array['bank','cash','salary','reports'], now())
  on conflict (user_id) do update set
    email = excluded.email,
    full_name = case when excluded.full_name <> '' then excluded.full_name else public.app_users.full_name end,
    status = 'active',
    is_accountant = true,
    person_id = coalesce(public.app_users.person_id, excluded.person_id),
    sections = array['bank','cash','salary','reports'],
    decided_at = coalesce(public.app_users.decided_at, now());

  foreach v_a in array v_areas loop
    insert into public.user_access (user_id, area, can_view, can_edit, granted_at)
    values (v_uid, v_a, true, (v_a = any(v_edit_areas)), now())
    on conflict (user_id, area) do update set
      can_view = true,
      can_edit = greatest(public.user_access.can_edit, excluded.can_edit);
  end loop;

  insert into public.buh_accountants (email, full_name, scope_label, user_id, person_id, digest_enabled, invited_at)
  values (v_email, v_name, v_scope, v_uid, v_person_id, true, now())
  on conflict (email) do update set
    full_name = case when excluded.full_name <> '' then excluded.full_name else public.buh_accountants.full_name end,
    scope_label = case when excluded.scope_label <> '' then excluded.scope_label else public.buh_accountants.scope_label end,
    user_id = v_uid,
    person_id = coalesce(public.buh_accountants.person_id, excluded.person_id),
    invited_at = now();

  update public.bank_companies set accountant_user_id = v_uid where lower(accountant_email) = v_email;
  update public.buh_audit_issues set assignee_user_id = v_uid where lower(assignee_email) = v_email;

  return jsonb_build_object('ok', true, 'user_id', v_uid, 'email', v_email);
end $$;

revoke all on function public.buh_audit_team_get(jsonb) from public, anon;
grant execute on function public.buh_audit_team_get(jsonb) to authenticated;
revoke all on function public.buh_audit_issue_save(jsonb) from public, anon;
grant execute on function public.buh_audit_issue_save(jsonb) to authenticated;
revoke all on function public.buh_company_accountant_set(jsonb) from public, anon;
grant execute on function public.buh_company_accountant_set(jsonb) to authenticated;
revoke all on function public.buh_accountant_digest_toggle(jsonb) from public, anon;
grant execute on function public.buh_accountant_digest_toggle(jsonb) to authenticated;
revoke all on function public.buh_audit_mail_preview(jsonb) from public, anon;
grant execute on function public.buh_audit_mail_preview(jsonb) to authenticated;
revoke all on function public.buh_srv_accountant_activate(jsonb) from public, anon, authenticated;
grant execute on function public.buh_srv_accountant_activate(jsonb) to service_role;
