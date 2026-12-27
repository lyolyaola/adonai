-- Configure accountant scopes (all organizations) and full-site view for бухгалтер по ФОП
-- Note: Personal emails are stored only in public.buh_accountants in the database
-- (superseded by 20261227182000_buh_remove_hardcoded_emails.sql).

alter table public.buh_accountants
  add column if not exists access_preset text not null default 'accountant';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'buh_accountants_access_preset_check'
  ) then
    alter table public.buh_accountants
      add constraint buh_accountants_access_preset_check
      check (access_preset in ('accountant', 'full_view'));
  end if;
end $$;

update public.buh_accountants
   set access_preset = 'full_view'
 where scope_label ilike '%фоп%';

update public.buh_accountants
   set access_preset = 'accountant'
 where scope_label ilike '%тов%';

-- Return access_preset in buh_audit_team_get so the UI clearly shows configured permissions
create or replace function public.buh_audit_team_get(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_month text := nullif(btrim(coalesce(p->>'month', '')), '');
  v_is_owner boolean := app_private.is_owner() and not app_private.is_director();
  v_can_manage boolean := v_is_owner or (app_private.acc_edit('sys.users') and not app_private.is_director());
  v_my_email text;
  v_today date := (now() at time zone 'Europe/Kyiv')::date;
  v_accounts jsonb;
  v_issues jsonb;
  v_companies jsonb;
  v_mail_cfg jsonb;
begin
  if not (app_private.is_owner() or app_private.acc_view_any(array['acc.ledger','acc.rules','acc.reports','bank.journal'])) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  if v_month is null then
    v_month := to_char(v_today, 'YYYY-MM');
  end if;

  select lower(coalesce(email, '')) into v_my_email from public.app_users where user_id = auth.uid();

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
    'access_preset', a.access_preset,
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

-- Update activation helper:
-- 1) Both бухгалтер по ФОП & бухгалтер по ТОВ see ALL organizations, cash desks, and warehouses (user_scope = '*')
-- 2) бухгалтер по ФОП ('full_view') gets full read access across the ENTIRE site + accountant edit permissions
-- 3) бухгалтер по ТОВ ('accountant') gets complete accountant access across all organizations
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

  select a.access_preset into v_preset
    from public.buh_accountants a
   where lower(a.email) = v_email;

  if v_preset is null then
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
    -- Full-site viewing (every area in public.access_areas), plus accountant editing on safe accounting areas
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

  -- Both accountants see ALL organizations, cash desks, and warehouses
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
    access_preset = coalesce(public.buh_accountants.access_preset, excluded.access_preset),
    user_id = v_uid,
    person_id = coalesce(public.buh_accountants.person_id, excluded.person_id),
    invited_at = now();

  update public.bank_companies set accountant_user_id = v_uid where lower(accountant_email) = v_email;
  update public.buh_audit_issues set assignee_user_id = v_uid where lower(assignee_email) = v_email;

  return jsonb_build_object('ok', true, 'user_id', v_uid, 'email', v_email, 'access_preset', v_preset);
end $$;

revoke all on function public.buh_srv_accountant_activate(jsonb) from public, anon, authenticated;
grant execute on function public.buh_srv_accountant_activate(jsonb) to service_role;

-- If either accountant was already invited before this migration ran, apply the updated scopes & rights immediately
do $$
declare
  r record;
begin
  for r in
    select u.user_id, a.email, a.full_name, a.scope_label, a.person_id
      from public.buh_accountants a
      join public.app_users u on lower(u.email) = lower(a.email)
  loop
    perform public.buh_srv_accountant_activate(jsonb_build_object(
      'user_id', r.user_id,
      'email', r.email,
      'full_name', r.full_name,
      'scope_label', r.scope_label,
      'person_id', r.person_id
    ));
  end loop;
end $$;
