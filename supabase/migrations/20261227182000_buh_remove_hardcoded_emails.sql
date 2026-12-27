-- Remove hardcoded accountant emails and names from DB functions.
-- All accountant emails, names, person_id, and access_preset live strictly in public.buh_accountants / public.bank_companies.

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
  v_tov_email text := '';
  v_tov_name text := '';
  v_tov_uid uuid := null;
  v_fop_email text := '';
  v_fop_name text := '';
  v_fop_uid uuid := null;
  v_keys text[] := array[]::text[];
  v_cnt integer := 0;
  r record;
begin
  if v_month !~ '^\d{4}-\d{2}$' then v_month := to_char(v_today, 'YYYY-MM'); end if;
  v_mstart := (v_month || '-01')::date;
  v_mend := (v_mstart + interval '1 month' - interval '1 day')::date;
  v_year := extract(year from v_mstart)::int;
  v_is_past_20 := (v_mend < v_today) or (to_char(v_today, 'YYYY-MM') = v_month and extract(day from v_today)::int >= 20);

  -- Default ТОВ accountant from DB (active ТОВ company first, then buh_accountants); empty if none found
  select coalesce(nullif(btrim(c.accountant_email), ''), ''),
         coalesce(nullif(btrim(c.accountant_name), ''), ''),
         c.accountant_user_id
    into v_tov_email, v_tov_name, v_tov_uid
    from public.bank_companies c
   where c.active and c.tax_group is null and c.tax_id <> '00000000'
     and nullif(btrim(coalesce(c.accountant_email, '')), '') is not null
   order by c.name limit 1;

  if coalesce(v_tov_email, '') = '' then
    select coalesce(nullif(btrim(a.email), ''), ''),
           coalesce(nullif(btrim(a.full_name), ''), ''),
           a.user_id
      into v_tov_email, v_tov_name, v_tov_uid
      from public.buh_accountants a
     where a.scope_label ilike '%тов%'
     order by a.created_at, a.email limit 1;
  end if;
  v_tov_email := coalesce(v_tov_email, '');
  v_tov_name := coalesce(v_tov_name, '');

  -- Default ФОП accountant from DB (active ФОП company first, then buh_accountants); empty if none found
  select coalesce(nullif(btrim(c.accountant_email), ''), ''),
         coalesce(nullif(btrim(c.accountant_name), ''), ''),
         c.accountant_user_id
    into v_fop_email, v_fop_name, v_fop_uid
    from public.bank_companies c
   where c.active and c.tax_group is not null and c.tax_id <> '00000000'
     and nullif(btrim(coalesce(c.accountant_email, '')), '') is not null
   order by c.name limit 1;

  if coalesce(v_fop_email, '') = '' then
    select coalesce(nullif(btrim(a.email), ''), ''),
           coalesce(nullif(btrim(a.full_name), ''), ''),
           a.user_id
      into v_fop_email, v_fop_name, v_fop_uid
      from public.buh_accountants a
     where a.scope_label ilike '%фоп%'
     order by a.created_at, a.email limit 1;
  end if;
  v_fop_email := coalesce(v_fop_email, '');
  v_fop_name := coalesce(v_fop_name, '');

  v_limits := app_private.app_tax_limits__raw(v_year)::jsonb;
  v_gl := app_private.gl_seq_status();

  -- A) Per-company FOP annual limit >= 85%
  for r in
    select
      c.id, c.name, c.tax_id,
      coalesce(nullif(btrim(c.accountant_email), ''), v_fop_email) as acc_email,
      coalesce(nullif(btrim(c.accountant_name), ''), case when nullif(btrim(c.accountant_email), '') is null then v_fop_name else '' end) as acc_name,
      coalesce(c.accountant_user_id, case when nullif(btrim(c.accountant_email), '') is null then v_fop_uid else null end) as acc_uid,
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
      coalesce(r.acc_email, ''), coalesce(r.acc_name, ''), r.acc_uid, true, true, now()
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
        coalesce(nullif(btrim(c.accountant_email), ''), v_fop_email) as acc_email,
        coalesce(nullif(btrim(c.accountant_name), ''), case when nullif(btrim(c.accountant_email), '') is null then v_fop_name else '' end) as acc_name,
        coalesce(c.accountant_user_id, case when nullif(btrim(c.accountant_email), '') is null then v_fop_uid else null end) as acc_uid,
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
        coalesce(r.acc_email, ''), coalesce(r.acc_name, ''), r.acc_uid, true, true, now()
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
           coalesce(nullif(btrim(accountant_email), ''), case when tax_group is null then v_tov_email else v_fop_email end) as acc_email,
           coalesce(nullif(btrim(accountant_name), ''), case when nullif(btrim(accountant_email), '') is null then (case when tax_group is null then v_tov_name else v_fop_name end) else '' end) as acc_name,
           coalesce(accountant_user_id, case when nullif(btrim(accountant_email), '') is null then (case when tax_group is null then v_tov_uid else v_fop_uid end) else null end) as acc_uid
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
      coalesce(r.acc_email, ''), coalesce(r.acc_name, ''), r.acc_uid, true, true, now()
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
           coalesce(nullif(btrim(c.accountant_email), ''), case when c.tax_group is null then v_tov_email else v_fop_email end) as acc_email,
           coalesce(nullif(btrim(c.accountant_name), ''), case when nullif(btrim(c.accountant_email), '') is null then (case when c.tax_group is null then v_tov_name else v_fop_name end) else '' end) as acc_name,
           coalesce(c.accountant_user_id, case when nullif(btrim(c.accountant_email), '') is null then (case when c.tax_group is null then v_tov_uid else v_fop_uid end) else null end) as acc_uid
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
      coalesce(r.acc_email, ''), coalesce(r.acc_name, ''), r.acc_uid, true, true, now()
    )
    on conflict (issue_key) do update set
      month = excluded.month, title = excluded.title, detail = excluded.detail,
      assignee_email = excluded.assignee_email, assignee_name = excluded.assignee_name, assignee_user_id = excluded.assignee_user_id,
      is_active = true, last_seen_at = now();
    v_cnt := v_cnt + 1;
  end loop;

  -- E) General / ТОВ accounting contours -> ТОВ accountant from DB (empty if not configured)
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

-- Recreate buh_srv_accountant_activate without hardcoded emails; default empty access_preset to 'accountant'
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
  v_preset text;
  v_acct_areas text[] := array[
    'bank.journal','bank.recon','cash.journal','cash.book','cash.transfer',
    'spend.own','spend.all','salary.sheet','salary.bank',
    'doc.receipt','doc.receipt_ntt','doc.receipt_proc','doc.sale','doc.ret','doc.retsup','doc.retntt',
    'doc.advance','doc.invoice','doc.move','doc.writeoff','doc.gain','doc.count',
    'ref.companies','ref.cps','ref.persons','ref.desks','ref.staff','ref.goods',
    'acc.ledger','acc.rules','acc.reports','sys.tasks'
  ];
  v_edit_areas text[] := array[
    'acc.rules','bank.recon','cash.journal','cash.book','cash.transfer',
    'spend.own','spend.all','ref.cps','ref.persons','ref.desks','sys.tasks'
  ];
  v_sections text[];
  v_a text;
  v_k text;
begin
  if v_uid is null or v_email = '' then
    raise exception using errcode = '22023', message = 'bad_args';
  end if;

  select nullif(btrim(a.access_preset), '') into v_preset
    from public.buh_accountants a
   where lower(a.email) = v_email;

  if v_preset is null or v_preset not in ('accountant', 'full_view') then
    v_preset := 'accountant';
  end if;

  if v_preset = 'full_view' then
    v_sections := app_private.all_sections();
  else
    v_sections := array['bank','cash','salary','reports','requests','payments','stock','sales'];
  end if;

  insert into public.app_users (user_id, email, full_name, role, status, is_accountant, is_admin, is_director, journal_all, person_id, lang, sections, decided_at)
  values (v_uid, v_email, v_name, 'member', 'active', true, false, false, (v_preset = 'full_view'), v_person_id, 'ru', v_sections, now())
  on conflict (user_id) do update set
    email = excluded.email,
    full_name = case when excluded.full_name <> '' then excluded.full_name else public.app_users.full_name end,
    status = 'active',
    is_accountant = true,
    journal_all = (public.app_users.journal_all or excluded.journal_all),
    person_id = coalesce(public.app_users.person_id, excluded.person_id),
    sections = excluded.sections,
    decided_at = coalesce(public.app_users.decided_at, now());

  perform set_config('app.access_rpc', 'on', true);

  if v_preset = 'full_view' then
    for v_a in select code from public.access_areas loop
      insert into public.user_access (user_id, area, can_view, can_edit, granted_at)
      values (v_uid, v_a, true, (v_a = any(v_edit_areas)), now())
      on conflict (user_id, area) do update set
        can_view = true,
        can_edit = greatest(public.user_access.can_edit, excluded.can_edit);
    end loop;
  else
    foreach v_a in array v_acct_areas loop
      insert into public.user_access (user_id, area, can_view, can_edit, granted_at)
      values (v_uid, v_a, true, (v_a = any(v_edit_areas)), now())
      on conflict (user_id, area) do update set
        can_view = true,
        can_edit = greatest(public.user_access.can_edit, excluded.can_edit);
    end loop;
  end if;

  foreach v_k in array array['company', 'desk', 'warehouse'] loop
    insert into public.user_scope (user_id, kind, ref, granted_at)
    values (v_uid, v_k, '*', now())
    on conflict (user_id, kind, ref) do nothing;
  end loop;

  perform set_config('app.access_rpc', '', true);

  insert into public.buh_accountants (email, full_name, scope_label, access_preset, user_id, person_id, digest_enabled, invited_at)
  values (v_email, v_name, v_scope, v_preset, v_uid, v_person_id, true, now())
  on conflict (email) do update set
    full_name = case when excluded.full_name <> '' then excluded.full_name else public.buh_accountants.full_name end,
    scope_label = case when excluded.scope_label <> '' then excluded.scope_label else public.buh_accountants.scope_label end,
    access_preset = coalesce(nullif(btrim(public.buh_accountants.access_preset), ''), excluded.access_preset),
    user_id = v_uid,
    person_id = coalesce(public.buh_accountants.person_id, excluded.person_id),
    invited_at = now();

  update public.bank_companies set accountant_user_id = v_uid where lower(accountant_email) = v_email;
  update public.buh_audit_issues set assignee_user_id = v_uid where lower(assignee_email) = v_email;

  return jsonb_build_object('ok', true, 'user_id', v_uid, 'email', v_email, 'access_preset', v_preset);
end $$;

-- Service-role helper for buh-team Edge Function to read active digest recipients from public.buh_accountants
create or replace function public.buh_srv_digest_targets()
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(lower(btrim(email)) order by email), '[]'::jsonb)
    from public.buh_accountants
   where digest_enabled and nullif(btrim(email), '') is not null;
$$;

revoke all on function public.buh_srv_accountant_activate(jsonb) from public, anon, authenticated;
grant execute on function public.buh_srv_accountant_activate(jsonb) to service_role;
revoke all on function public.buh_srv_digest_targets() from public, anon, authenticated;
grant execute on function public.buh_srv_digest_targets() to service_role;
