-- 20261227210000: Junior Accountant Coaching & Control (self-check checklist + step hints in morning emails)

alter table public.buh_audit_issues
  add column if not exists checklist_done jsonb not null default '[]'::jsonb;

-- Return checklist_done in buh_audit_team_get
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
    'checklist_done', coalesce(i.checklist_done, '[]'::jsonb),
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

-- Save self-check checklist & gently enforce concrete solution text before marking resolved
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
  v_chk jsonb := case when jsonb_typeof(p->'checklist_done') = 'array' then p->'checklist_done' else null end;
  v_is_owner boolean := app_private.is_owner() and not app_private.is_director();
  v_my_email text;
  v_my_name text;
  v_row public.buh_audit_issues;
begin
  if app_private.is_director() then
    raise exception using errcode = '42501', message = 'read_only';
  end if;
  if v_id is null then
    raise exception using errcode = '22023', message = 'bad_id';
  end if;

  select * into v_row from public.buh_audit_issues where id = v_id;
  if v_row.id is null then
    raise exception using errcode = '22023', message = 'not_found';
  end if;

  select lower(coalesce(email, '')), coalesce(nullif(full_name, ''), email, 'Пользователь')
    into v_my_email, v_my_name
    from public.app_users where user_id = auth.uid();

  if not (v_is_owner or app_private.acc_edit('sys.users') or app_private.acc_edit('acc.rules') or lower(v_row.assignee_email) = v_my_email) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  if v_status not in ('open', 'in_progress', 'resolved', 'verified') then
    v_status := case when v_solution <> '' or v_due is not null then 'in_progress' else v_row.status end;
  end if;
  if v_status = 'verified' and not v_is_owner then
    raise exception using errcode = '42501', message = 'owner_only_verify';
  end if;

  -- Guardrail: accountant cannot mark an issue "resolved" with an empty or vague 1-word answer
  if v_status = 'resolved' and not v_is_owner then
    if length(coalesce(nullif(v_solution, ''), coalesce(v_row.solution_text, ''))) < 12 then
      raise exception using errcode = '22023', message = 'solution_too_short';
    end if;
  end if;

  update public.buh_audit_issues
     set solution_text = case when p ? 'solution_text' then v_solution else solution_text end,
         due_date = case when p ? 'due_date' then v_due else due_date end,
         checklist_done = case when v_chk is not null then v_chk else checklist_done end,
         status = v_status,
         answered_at = case when (p ? 'solution_text' or p ? 'due_date' or p ? 'checklist_done') then now() else answered_at end,
         answered_by = case when (p ? 'solution_text' or p ? 'due_date' or p ? 'checklist_done') then auth.uid() else answered_by end,
         answered_by_name = case when (p ? 'solution_text' or p ? 'due_date' or p ? 'checklist_done') then v_my_name else answered_by_name end,
         verified_at = case when v_status = 'verified' then now() else null end,
         verified_by = case when v_status = 'verified' then auth.uid() else null end,
         verified_by_name = case when v_status = 'verified' then v_my_name else '' end
   where id = v_id;

  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, new_data, note)
  values (
    auth.uid(), v_my_name, 'accounting', 'buh_audit_issues', v_id::text, 'update',
    jsonb_build_object(
      'title', v_row.title,
      'status', v_status,
      'due_date', v_due,
      'checklist_cnt', coalesce(jsonb_array_length(v_chk), jsonb_array_length(v_row.checklist_done), 0),
      'solution', left(v_solution, 200)
    ),
    'Ответ по аудиту (' || v_status || '): ' || v_row.title
  );

  return jsonb_build_object('ok', true, 'id', v_id, 'status', v_status);
end $$;

-- Include a short beginner-friendly "first step" hint right inside morning digest emails
create or replace function app_private.buh_audit_mail_build(p_email text, p_now timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_today date := (p_now at time zone 'Europe/Kyiv')::date;
  v_month text := to_char(v_today, 'YYYY-MM');
  v_acc public.buh_accountants;
  v_lines text[] := array[]::text[];
  v_cnt integer := 0;
  v_crit integer := 0;
  v_overdue integer := 0;
  v_no_ans integer := 0;
  v_hint text;
  r record;
begin
  select * into v_acc from public.buh_accountants where lower(email) = v_email;
  if v_acc.email is null then return null; end if;

  perform app_private.buh_audit_issues_sync(v_month);

  v_lines := array_append(v_lines, 'Доброе утро, ' || v_acc.full_name || '!');
  v_lines := array_append(v_lines, '');
  v_lines := array_append(v_lines, 'Утренняя сводка аудита бухгалтерии «Адонай» за ' || to_char(v_today, 'DD.MM.YYYY') || ' (' || v_acc.scope_label || ').');
  v_lines := array_append(v_lines, '');

  for r in
    select *
      from public.buh_audit_issues
     where is_active
       and status <> 'verified'
       and lower(assignee_email) = v_email
     order by
       case when due_date < v_today and status in ('open', 'in_progress') then 0 else 1 end,
       case sev when 'crit' then 0 else 1 end,
       id
  loop
    v_cnt := v_cnt + 1;
    if r.sev = 'crit' then v_crit := v_crit + 1; end if;
    if r.due_date is not null and r.due_date < v_today and r.status in ('open', 'in_progress') then v_overdue := v_overdue + 1; end if;
    if coalesce(btrim(r.solution_text), '') = '' or r.due_date is null then v_no_ans := v_no_ans + 1; end if;

    v_hint := case r.category
      when 'Лимиты ФОП' then 'Откройте отчёт ФОП → проверьте, нет ли в доходе возвратов/своих переводов; если оборот реальный — срочно переключите терминал на другой ФОП.'
      when 'Налоги ФОП' then 'Проверьте, не оплачивали ли с личной карты; если оплаты нет — сверьте бюджетный IBAN (МФО 899998) в ЕК ДПС и оплатите сегодня.'
      when 'Банк и выписки' then 'Перевыпустите токен в Приват24 для бизнеса (Автоклиент) и обновите его в разделе «Организации».'
      when 'Налоговая (ДПС)' then 'Откройте ЕК ДПС → «Стан розрахунків з бюджетом», проверьте сумму и IBAN, оплатите недоимку.'
      when 'Проводки и 1С' then 'В «Аудите бухгалтерии» нажмите «Восстановить последовательность», дождитесь зелёного статуса и сверьте ОСВ.'
      when 'Акты сверок' then 'Откройте «Акты сверок», найдите расхождение (накладная/возврат/оплата) и свяжитесь с контрагентом.'
      when 'Кадры и 4ДФ' then 'Откройте «Сотрудники», допишите ІПН всем активным (без этого не сдастся 4ДФ) и проверьте черновики ведомостей.'
      when 'Банк и Касса' then 'Разнесите статьи затрат в «Банке» и поставьте отметку проверки в «Кассе».'
      else 'Откройте карточку вопроса на сайте — внутри есть подробная пошаговая инструкция.'
    end;

    v_lines := array_append(v_lines,
      v_cnt || '. ' || (case when r.sev = 'crit' then '[СРОЧНО] ' else '[Контроль] ' end) || r.title
    );
    if coalesce(r.detail, '') <> '' then
      v_lines := array_append(v_lines, '   ' || r.detail);
    end if;
    v_lines := array_append(v_lines, '   Что сделать: ' || v_hint);
    if coalesce(btrim(r.solution_text), '') = '' then
      v_lines := array_append(v_lines, '   ⚠ Решение и срок ещё НЕ указаны — пожалуйста, напишите сегодня в Адонае (там есть пошаговая подсказка и чек-лист).');
    else
      v_lines := array_append(v_lines, '   Ваш план: ' || left(r.solution_text, 160) || ' (срок: ' || coalesce(to_char(r.due_date, 'DD.MM.YYYY'), 'не указан') || (case when r.due_date < v_today and r.status <> 'resolved' then ' — ПРОСРОЧЕНО!' else '' end) || ')');
    end if;
    v_lines := array_append(v_lines, '');
  end loop;

  if v_cnt = 0 then
    v_lines := array_append(v_lines, '✅ На сегодня открытых вопросов по вашим организациям нет — всё чисто!');
  else
    v_lines := array_append(v_lines, 'Итого: ' || v_cnt || ' вопросов (срочных: ' || v_crit || ', без ответа/срока: ' || v_no_ans || ', просрочено: ' || v_overdue || ').');
  end if;

  v_lines := array_append(v_lines, '');
  v_lines := array_append(v_lines, '👉 Открыть раздел «Аудит бухгалтерии → Бухгалтеры и решения», посмотреть подсказки и указать решение/сроки:');
  v_lines := array_append(v_lines, 'https://lyolyaola.github.io/adonai/#/buhaudit/team');
  v_lines := array_append(v_lines, '');
  v_lines := array_append(v_lines, '— Автоматический аудит бухгалтерии Адонай');

  return jsonb_build_object(
    'email', v_acc.email,
    'full_name', v_acc.full_name,
    'scope_label', v_acc.scope_label,
    'n', v_cnt,
    'crit', v_crit,
    'overdue', v_overdue,
    'no_answer', v_no_ans,
    'subject', 'Адонай · Аудит (' || to_char(v_today, 'DD.MM') || '): ' ||
               case when v_cnt = 0 then 'всё чисто'
                    else v_cnt || ' вопросов' || (case when v_crit > 0 then ', ' || v_crit || ' срочных' else '' end)
               end,
    'text', array_to_string(v_lines, E'\n')
  );
end $$;
