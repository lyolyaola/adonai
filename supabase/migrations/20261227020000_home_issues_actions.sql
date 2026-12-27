-- Главная: точечные ссылки в конкретные ФОП/акты/организации/замечания/кабинеты
-- + подсказки решения («Что сделать») и быстрое действие «Восстановить последовательность» (Оля, 27.12.2026).

begin;

create or replace function app_private.home_issues() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_today date := (now() at time zone 'Europe/Kyiv')::date;
  v_year int := extract(year from (now() at time zone 'Europe/Kyiv'))::int;
  v_can_assign boolean := false;
  v_boss boolean := false;
  v_bank boolean := false;
  v_cash boolean := false;
  v_pay boolean := false;
  v_reports boolean := false;
  v_salary boolean := false;
  v_staff boolean := false;
  v_fleet boolean := false;
  v_sales boolean := false;
  v_crm boolean := false;
  v_shops boolean := false;
  v_issues jsonb := '[]'::jsonb;
  v_people jsonb := '[]'::jsonb;
  v_tasks_by_ref jsonb := '{}'::jsonb;
  v_cnt int;
  v_sum numeric;
  v_ledger_at timestamptz;
  v_seq_cnt int := 0;
  v_diff_cnt int := 0;
  v_unposted_cnt int := 0;
  v_sync_cnt int := 0;
  v_seq_from date;
  v_seq_running boolean := false;
  v_seq_run_from date;
  v_can_seq boolean := false;
  r record;
begin
  if not app_private.me_active() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  v_boss := app_private.is_owner() or app_private.acc_edit('sys.users');
  v_can_assign := app_private.task_can_give() and not coalesce(app_private.is_director(), false);
  v_bank := app_private.acc_view('bank.journal');
  v_cash := app_private.acc_view_any(array['cash.journal', 'cash.book']);
  v_pay := app_private.acc_view('spend.all');
  v_reports := app_private.acc_view_any(array['acc.ledger', 'acc.reports']);
  v_salary := app_private.acc_view('salary.sheet');
  v_staff := app_private.acc_view('ref.staff');
  v_fleet := app_private.acc_view('fleet');
  v_sales := app_private.acc_view('sales.orders');
  v_crm := app_private.acc_view('sales.crm');
  v_shops := app_private.acc_view('sales.handover');
  v_can_seq := app_private.acc_edit('acc.rules') and not coalesce(app_private.is_director(), false);

  -- Список активных сотрудников для выбора ответственного
  if v_can_assign then
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', u.user_id,
      'name', coalesce(nullif(u.full_name, ''), u.email)
    ) order by coalesce(nullif(u.full_name, ''), u.email)), '[]'::jsonb)
    into v_people
    from public.app_users u
    where u.status = 'active';
  end if;

  -- Карта открытых заданий, привязанных к вопросам (kind = 'issue')
  select coalesce(jsonb_object_agg(t.ref, jsonb_build_object(
    'id', t.id,
    'assignee', t.assignee,
    'assignee_name', coalesce(nullif(a.full_name, ''), a.email),
    'due', t.due,
    'status', t.status,
    'note', t.note,
    'overdue', (t.due is not null and t.due < v_today),
    'created_by', t.created_by
  )), '{}'::jsonb)
  into v_tasks_by_ref
  from (
    select distinct on (ref) *
    from public.tasks
    where status = 'open' and kind = 'issue' and ref is not null
    order by ref, id desc
  ) t
  join public.app_users a on a.user_id = t.assignee;

  -- 1. Банк: проблемы с токенами (по каждой организации -> прямо в карточку организации)
  if v_bank then
    for r in
      select c.id, c.name, c.token_status
      from public.bank_companies c
      where c.active and c.token_status in ('нужен новый токен', 'нет токена')
        and app_private.co_ok(c.id)
      order by c.name
    loop
      v_issues := v_issues || jsonb_build_object(
        'key', 'token:' || r.id::text,
        'sev', 'bad',
        'area', 'Банк',
        'title', 'Токен банка: ' || r.name,
        'sub', coalesce(r.token_status, 'Нужен новый токен') || ' — загрузка выписок остановлена',
        'hint', 'Выпустите новый токен в Приват24 для бизнеса и обновите его в карточке этой организации',
        'meta', 'токен',
        'href', '#/companies/' || r.id::text,
        'open_label', 'Открыть организацию'
      );
    end loop;

    -- 2. Банк: налоговые лимиты ФОП >= 85% -> прямо в конкретный ФОП (#/bank/co/<tax_id>)
    for r in
      with inc as (
        select d.owner_tax_id as code, sum(d.amount) as v
        from public.bank_daily d
        where d.day between make_date(v_year, 1, 1) and v_today
          and d.direction = 'C'
          and coalesce(d.internal_kind, '') not in ('self', 'cash_own')
          and not d.refund
        group by 1
      )
      select c.id, c.name, c.tax_id, c.tax_group, l.limit_uah,
             round(100.0 * coalesce(i.v, 0) / l.limit_uah, 1) as pct,
             round(l.limit_uah - coalesce(i.v, 0), 0) as left_uah
      from public.bank_companies c
      join public.tax_limits l on l.year = v_year and l.grp = c.tax_group and l.limit_uah > 0
      left join inc i on i.code = c.tax_id
      where c.active and app_private.co_ok(c.id)
        and (100.0 * coalesce(i.v, 0) / l.limit_uah) >= 85.0
      order by pct desc, c.name
    loop
      v_issues := v_issues || jsonb_build_object(
        'key', 'tax_limit:' || r.id::text,
        'sev', case when r.pct >= 95 then 'bad' else 'warn' end,
        'area', 'Банк · Лимит',
        'title', (case when r.name ilike 'ФОП%' then 'Лимит ' || r.name else 'Лимит ФОП ' || r.name end) || ' — ' || r.pct || '%',
        'sub', case when r.left_uah < 0
          then 'Превышен на ' || to_char(-r.left_uah, 'FM999G999G999') || ' ₴ (' || r.tax_group || ' группа)'
          else 'Осталось ' || to_char(r.left_uah, 'FM999G999G999') || ' ₴ до годового лимита (' || r.tax_group || ' группа)' end,
        'hint', case when r.left_uah < 0
          then 'Лимит превышен — срочно остановите поступления на этот ФОП и проверьте годовой отчёт'
          else 'Переключите новые оплаты на другой ФОП и проверьте годовой оборот по этому ФОП' end,
        'meta', r.pct || '%',
        'href', '#/bank/co/' || r.tax_id,
        'open_label', 'Отчёт ФОП'
      );
    end loop;

    -- 3. Акты сверок с расхождениями -> прямо в конкретный акт (#/reconcile/<id>)
    if app_private.acc_view('bank.recon') then
      for r in
        select a.id, a.counterparty_name, a.company_name, a.mismatch_count,
               round(coalesce(a.diff_kop, 0) / 100.0, 2) as diff_uah, a.currency
        from public.reconciliation_acts a
        where not a.agreed and a.mismatch_count > 0
        order by abs(coalesce(a.diff_kop, 0)) desc, a.id desc
        limit 15
      loop
        v_issues := v_issues || jsonb_build_object(
          'key', 'recon:' || r.id::text,
          'sev', 'warn',
          'area', 'Акты сверок',
          'title', 'Акт сверки: ' || coalesce(r.counterparty_name, 'Контрагент'),
          'sub', coalesce(r.company_name, '') || case when r.company_name is not null then ' · ' else '' end
                 || 'расхождений строк: ' || r.mismatch_count
                 || case when coalesce(r.diff_uah, 0) <> 0 then ' · разница ' || round(abs(r.diff_uah))::text || ' ' || coalesce(r.currency, '₴') else '' end,
          'hint', 'Откройте акт сверки, разберите выделенные строки расхождений и согласуйте с контрагентом',
          'meta', r.mismatch_count::text || ' расх.',
          'href', '#/reconcile/' || r.id::text,
          'open_label', 'Открыть акт'
        );
      end loop;
    end if;
  end if;

  -- 4. Утренняя сверка Главной книги + быстрое действие «Восстановить последовательность»
  if v_reports then
    select max(l.run_at) into v_ledger_at from app_private.ledger_checks l;
    select s.seq_from, (s.pos is not null), s.run_from
      into v_seq_from, v_seq_running, v_seq_run_from
      from app_private.gl_state s
      limit 1;

    if v_ledger_at is not null then
      select
        count(*)::int,
        count(*) filter (where l.seq_issue)::int,
        count(*) filter (where l.diffs > 0 or l.missing > 0 or l.gaps > 0 or l.duplicates > 0)::int,
        count(*) filter (where l.unposted > 0)::int,
        count(*) filter (where l.sync_issue)::int
      into v_cnt, v_seq_cnt, v_diff_cnt, v_unposted_cnt, v_sync_cnt
      from app_private.ledger_checks l
      where l.run_at = v_ledger_at
        and (l.diffs > 0 or l.missing > 0 or l.gaps > 0 or l.duplicates > 0 or l.unposted > 0 or l.sync_issue or l.seq_issue);

      if v_cnt > 0 or v_seq_from is not null then
        v_issues := v_issues || jsonb_build_object(
          'key', 'ledger_issues',
          'sev', 'bad',
          'area', 'Бухгалтерия',
          'title', case
            when (v_seq_cnt > 0 or v_seq_from is not null) and v_diff_cnt = 0 and v_unposted_cnt = 0 and v_sync_cnt = 0
              then 'Нарушена последовательность проводок Главной книги'
            else 'Расхождения по утренней сверке Главной книги' end,
          'sub', trim(both ' · ' from
            concat_ws(' · ',
              case when v_seq_from is not null then 'нарушена с ' || to_char(v_seq_from, 'DD.MM.YYYY')
                   when v_seq_cnt > 0 then 'сбой последовательности (' || v_seq_cnt || ')' end,
              case when v_diff_cnt > 0 then 'расхождений счетов: ' || v_diff_cnt end,
              case when v_unposted_cnt > 0 then 'непроведённых: ' || v_unposted_cnt end,
              case when v_sync_cnt > 0 then 'сбой обмена: ' || v_sync_cnt end
            )),
          'hint', case
            when v_seq_running then 'Восстановление последовательности уже запущено (с ' || coalesce(to_char(v_seq_run_from, 'DD.MM.YYYY'), '…') || ') — подождите завершения'
            when v_seq_cnt > 0 or v_seq_from is not null then 'Запустите восстановление последовательности — остатки и отчёты пересчитаются автоматически'
            else 'Откройте сверку Главной книги и проверьте счета с расхождениями' end,
          'meta', greatest(v_cnt, case when v_seq_from is not null then 1 else 0 end)::text,
          'href', '#/ledger',
          'open_label', 'Открыть сверку',
          'action', case when (v_seq_cnt > 0 or v_seq_from is not null) and v_can_seq then jsonb_build_object(
            'kind', 'seq_restore',
            'label', case when v_seq_running then 'Восстанавливается…' else 'Восстановить последовательность' end,
            'from', to_char(coalesce(v_seq_from, v_today - 30), 'YYYY-MM-DD'),
            'from_label', to_char(coalesce(v_seq_from, v_today - 30), 'DD.MM.YYYY'),
            'running', v_seq_running
          ) else null end
        );
      end if;
    end if;
  end if;

  -- 5. Заявки на расходы: ждут одобрения и одобрены к оплате
  if v_pay then
    select count(*)::int, round(coalesce(sum(amount), 0), 0) into v_cnt, v_sum
    from public.spend_requests where status = 'pending';
    if v_cnt > 0 then
      v_issues := v_issues || jsonb_build_object(
        'key', 'spend_pending',
        'sev', 'warn',
        'area', 'Заявки',
        'title', 'Заявки на расходы ждут согласования',
        'sub', 'Новые заявки на оплату от сотрудников',
        'hint', 'Просмотрите список заявок и нажмите «Одобрить» или «Отклонить»',
        'meta', v_cnt::text || ' · ' || to_char(v_sum, 'FM999G999G999') || ' ₴',
        'href', '#/spend',
        'open_label', 'Открыть заявки'
      );
    end if;

    select count(*)::int, round(coalesce(sum(amount), 0), 0) into v_cnt, v_sum
    from public.spend_requests where status = 'approved';
    if v_cnt > 0 then
      v_issues := v_issues || jsonb_build_object(
        'key', 'spend_approved',
        'sev', 'info',
        'area', 'Платежи',
        'title', 'Одобренные заявки ждут оплаты',
        'sub', 'Готовы к оплате через банк или кассу',
        'hint', 'Отправьте платёж в Приват24 или отметьте выдачу из кассы',
        'meta', v_cnt::text || ' · ' || to_char(v_sum, 'FM999G999G999') || ' ₴',
        'href', '#/spend',
        'open_label', 'К оплате'
      );
    end if;
  end if;

  -- 6. Касса: непроверенные автооперации и непринятые сдачи выручки
  if v_cash then
    select count(*)::int into v_cnt
    from public.cash_ops o
    where o.auto and o.checked_at is null and o.cancelled_at is null and app_private.desk_ok(o.desk_id);
    if v_cnt > 0 then
      v_issues := v_issues || jsonb_build_object(
        'key', 'cash_unchecked',
        'sev', 'warn',
        'area', 'Касса',
        'title', 'Непроверенные автооперации в кассе',
        'sub', 'Снятия и зачисления из банка ждут подтверждения кассира',
        'hint', 'Сверьте суммы с кассой и отметьте операции как проверенные',
        'meta', v_cnt::text,
        'href', '#/cash',
        'open_label', 'Открыть кассу'
      );
    end if;
  end if;

  if v_cash or v_shops then
    select count(*)::int into v_cnt
    from public.cash_handovers h where h.cash_op_id is null and h.cancelled_at is null;
    if v_cnt > 0 then
      v_issues := v_issues || jsonb_build_object(
        'key', 'handovers_pending',
        'sev', 'warn',
        'area', 'Сдача выручки',
        'title', 'Непринятые сдачи выручки с точек',
        'sub', 'Точки передали наличные — нужно принять в кассу',
        'hint', 'Сверьте сумму наличных и нажмите «Принять в кассу»',
        'meta', v_cnt::text,
        'href', '#/handover',
        'open_label', 'Принять выручку'
      );
    end if;
  end if;

  -- 7. Зарплата и сотрудники
  if v_salary then
    for r in
      select s.month, s.status
      from public.payroll_sheets s
      where s.status in ('pending', 'draft')
      order by s.month desc limit 4
    loop
      v_issues := v_issues || jsonb_build_object(
        'key', 'payroll:' || to_char(r.month, 'YYYY-MM'),
        'sev', case when r.status = 'pending' then 'bad' else 'warn' end,
        'area', 'Зарплата',
        'title', case when r.status = 'pending'
          then 'Ведомость зарплаты за ' || to_char(r.month, 'MM.YYYY') || ' ждёт утверждения'
          else 'Ведомость зарплаты за ' || to_char(r.month, 'MM.YYYY') || ' ещё в черновике' end,
        'sub', 'Предварительный расчёт по табелю и ставкам',
        'hint', case when r.status = 'pending'
          then 'Проверьте итоговые суммы и нажмите «Утвердить ведомость»'
          else 'Дозаполните табель/премии и отправьте ведомость на утверждение' end,
        'meta', case when r.status = 'pending' then 'на утверждении' else 'черновик' end,
        'href', '#/paysheet',
        'open_label', 'Открыть ведомость'
      );
    end loop;

    select count(*)::int into v_cnt
    from public.bank_payroll_records bpr
    join public.bank_payroll_packets k on k.reference = bpr.reference
    where coalesce(bpr.error_code, '') <> ''
      and k.created_at >= now() - interval '30 days'
      and app_private.co_ok(k.company_id);
    if v_cnt > 0 then
      v_issues := v_issues || jsonb_build_object(
        'key', 'bank_pay_err',
        'sev', 'bad',
        'area', 'Зарплата · Приват',
        'title', 'Не дошли выплаты по зарплатной ведомости Привата',
        'sub', 'Есть ошибки зачисления на карты сотрудников',
        'hint', 'Проверьте реквизиты карт с ошибкой и переотправьте выплату',
        'meta', v_cnt::text,
        'href', '#/privpay',
        'open_label', 'Открыть выплаты'
      );
    end if;
  end if;

  if v_staff or v_salary then
    select count(*)::int into v_cnt
    from public.employees e
    where e.fired_on is null and e.in_timesheet and app_private.emp_ok(e.id)
      and not exists (select 1 from public.employee_rates er where er.employee_id = e.id);
    if v_cnt > 0 then
      v_issues := v_issues || jsonb_build_object(
        'key', 'emp_no_rate',
        'sev', 'warn',
        'area', 'Сотрудники',
        'title', 'Сотрудники в табеле без ставки',
        'sub', 'Без часовой ставки им не посчитается зарплата в ведомости',
        'hint', 'Откройте карточки этих сотрудников и задайте ставку или оклад',
        'meta', v_cnt::text || ' чел.',
        'href', '#/staff',
        'open_label', 'Открыть сотрудников'
      );
    end if;

    select count(*)::int into v_cnt
    from public.employee_documents d
    where d.status = 'pending' and app_private.cabinet_can_view_staff_person(d.person_id);
    if v_cnt > 0 then
      v_issues := v_issues || jsonb_build_object(
        'key', 'cab_docs_pending',
        'sev', 'warn',
        'area', 'Личный кабинет',
        'title', 'Документы сотрудников ждут проверки',
        'sub', 'Сотрудники загрузили фото документов',
        'hint', 'Откройте загруженные фото и нажмите «Подтвердить» или «Отклонить»',
        'meta', v_cnt::text,
        'href', '#/cabinet',
        'open_label', 'Проверить фото'
      );
    end if;

    select count(*)::int into v_cnt
    from public.employee_documents d
    where d.expires_on is not null and d.expires_on <= v_today + 30
      and app_private.cabinet_can_view_staff_person(d.person_id);
    if v_cnt > 0 then
      v_issues := v_issues || jsonb_build_object(
        'key', 'cab_docs_expiring',
        'sev', 'warn',
        'area', 'Документы',
        'title', 'Истекает или истёк срок документов сотрудников',
        'sub', 'Медкнижки, права или справки со сроком менее 30 дней',
        'hint', 'Напомните сотрудникам загрузить свежие фото документов в Личном кабинете',
        'meta', v_cnt::text,
        'href', '#/staff',
        'open_label', 'Открыть сотрудников'
      );
    end if;

    for r in
      select q.id, q.person_id, p.full_name, q.topic, q.message, q.month
      from public.cabinet_questions q
      join public.persons p on p.id = q.person_id
      where q.status = 'open'
        and (app_private.is_owner() or app_private.cabinet_can_view_staff_person(q.person_id))
      order by q.created_at asc limit 10
    loop
      v_issues := v_issues || jsonb_build_object(
        'key', 'cab_q:' || r.id::text,
        'sev', 'warn',
        'area', 'Вопрос сотрудника',
        'title', r.full_name || ': ' || left(r.message, 90),
        'sub', 'Вопрос из Личного кабинета — ждёт ответа',
        'hint', 'Откройте кабинет этого сотрудника и ответьте на его вопрос',
        'meta', case when r.month is not null then to_char(r.month, 'MM.YYYY') else 'вопрос' end,
        'href', '#/cabinet/' || r.person_id::text,
        'open_label', 'Кабинет сотрудника'
      );
    end loop;
  end if;

  -- 8. Автопарк
  if v_fleet then
    select count(*)::int into v_cnt
    from public.fleet_drivers d where d.active and not coalesce(d.removed_1c, false) and d.employee_id is null;
    if v_cnt > 0 then
      v_issues := v_issues || jsonb_build_object(
        'key', 'drv_no_emp',
        'sev', 'warn',
        'area', 'Автопарк',
        'title', 'Водители не связаны с карточкой сотрудника',
        'sub', 'Их часы и километры из путевых листов не подтянутся в табель и зарплату',
        'hint', 'Откройте автопарк и привяжите каждого водителя к его карточке сотрудника',
        'meta', v_cnt::text || ' вод.',
        'href', '#/fleet',
        'open_label', 'Открыть автопарк'
      );
    end if;

    select count(*)::int into v_cnt
    from public.fleet_shifts s where s.status = 'open' and s.started_at < now() - interval '24 hours';
    if v_cnt > 0 then
      v_issues := v_issues || jsonb_build_object(
        'key', 'stale_shifts',
        'sev', 'warn',
        'area', 'Путевые листы',
        'title', 'Незакрытые смены водителей дольше суток',
        'sub', 'Нужно закрыть путевые листы и принять деньги/пробег',
        'hint', 'Проверьте открытые смены, примите кассу/пробег и закройте путевые листы',
        'meta', v_cnt::text,
        'href', '#/trips',
        'open_label', 'Открыть смены'
      );
    end if;
  end if;

  -- 9. Доступ: заявки новых пользователей и сброс пароля
  if v_boss then
    select count(*)::int into v_cnt from public.app_users where status = 'pending';
    if v_cnt > 0 then
      v_issues := v_issues || jsonb_build_object(
        'key', 'users_pending',
        'sev', 'warn',
        'area', 'Пользователи',
        'title', 'Новые заявки на доступ к сайту',
        'sub', 'Люди зарегистрировались и ждут одобрения и прав',
        'hint', 'Одобрите заявку и сразу отметьте нужные галочки доступа',
        'meta', v_cnt::text,
        'href', '#/users',
        'open_label', 'Открыть заявки'
      );
    end if;

    select count(*)::int into v_cnt from public.password_reset_requests where status = 'pending';
    if v_cnt > 0 then
      v_issues := v_issues || jsonb_build_object(
        'key', 'pw_resets',
        'sev', 'warn',
        'area', 'Пользователи',
        'title', 'Запросы на сброс пароля',
        'sub', 'Сотрудники ждут подтверждения смены пароля',
        'hint', 'Позвоните человеку, сверьте код и нажмите «Разрешить»',
        'meta', v_cnt::text,
        'href', '#/users',
        'open_label', 'Подтвердить код'
      );
    end if;
  end if;

  -- 10. Продажи и CRM
  if v_sales then
    select count(*)::int into v_cnt from public.sales_orders where status in ('new', 'pending');
    if v_cnt > 0 then
      v_issues := v_issues || jsonb_build_object(
        'key', 'orders_new',
        'sev', 'info',
        'area', 'Заказы',
        'title', 'Новые заказы ждут обработки',
        'sub', 'Поступили новые заказы клиентов',
        'hint', 'Проверьте состав заказов и подтвердите отгрузку',
        'meta', v_cnt::text,
        'href', '#/sales',
        'open_label', 'Открыть заказы'
      );
    end if;
  end if;

  if v_crm then
    select count(*)::int into v_cnt
    from (
      select distinct on (e.cp) e.due
      from app_private.crm_events e
      join public.counterparties c on c.id = e.cp
      where c.kind in ('buyer', 'external')
      order by e.cp, e.id desc
    ) q where q.due <= v_today;
    if v_cnt > 0 then
      v_issues := v_issues || jsonb_build_object(
        'key', 'crm_due',
        'sev', 'info',
        'area', 'CRM',
        'title', 'Клиенты CRM — пора связаться',
        'sub', 'Запланированные звонки и контакты на сегодня и ранее',
        'hint', 'Обзвоните клиентов из списка и отметьте результат разговора',
        'meta', v_cnt::text,
        'href', '#/crm/due',
        'open_label', 'Открыть CRM'
      );
    end if;
  end if;

  -- 11. Открытые замечания команды -> прямо в конкретное замечание (#/feedback/<id>)
  for r in
    select f.id, f.doc_no, f.author_name, f.text, f.status
    from public.feedback f
    where f.status in ('new', 'discuss')
    order by f.updated_at desc limit 10
  loop
    v_issues := v_issues || jsonb_build_object(
      'key', 'fb:' || r.id::text,
      'sev', case when r.status = 'new' then 'warn' else 'info' end,
      'area', 'Замечания',
      'title', 'Замечание' || case when r.doc_no is not null then ' №' || r.doc_no::text else '' end || ': ' || left(regexp_replace(coalesce(r.text, ''), '\s+', ' ', 'g'), 100),
      'sub', 'Автор: ' || coalesce(r.author_name, 'сотрудник') || ' · статус: ' || case when r.status = 'new' then 'новое' else 'в работе' end,
      'hint', 'Откройте переписку по замечанию, ответьте или переведите в «Сделано»',
      'meta', case when r.status = 'new' then 'новое' else 'в работе' end,
      'href', '#/feedback/' || r.id::text,
      'open_label', 'Открыть замечание'
    );
  end loop;

  -- Приклеить текущие открытые задания к каждому автовопросу по ключу ref
  select coalesce(jsonb_agg(
    item || jsonb_build_object('task', v_tasks_by_ref -> (item->>'key'))
  ), '[]'::jsonb)
  into v_issues
  from jsonb_array_elements(v_issues) item;

  -- 12. Отдельные открытые ручные задания
  for r in
    select t.id, t.title, t.note, t.due, t.status, t.assignee,
           coalesce(nullif(a.full_name, ''), a.email) as assignee_name,
           t.created_by,
           coalesce(nullif(c.full_name, ''), c.email) as created_by_name
    from public.tasks t
    join public.app_users a on a.user_id = t.assignee
    join public.app_users c on c.user_id = t.created_by
    where t.status = 'open'
      and (t.kind is distinct from 'issue' or t.ref is null or not exists (
        select 1 from jsonb_array_elements(v_issues) x where x->>'key' = t.ref
      ))
      and (app_private.task_can_give() or t.assignee = v_uid or t.created_by = v_uid)
    order by (t.due is not null and t.due < v_today) desc, t.due nulls last, t.id desc
    limit 30
  loop
    v_issues := v_issues || jsonb_build_object(
      'key', 'task:' || r.id::text,
      'sev', case when r.due is not null and r.due < v_today then 'bad' else 'info' end,
      'area', 'Задание',
      'title', r.title,
      'sub', coalesce(nullif(left(r.note, 140), ''), 'Дал(а): ' || r.created_by_name),
      'hint', 'Выполните задачу и нажмите «Решено» или откройте раздел «Задания»',
      'meta', case when r.due is not null then to_char(r.due, 'DD.MM') else 'в работе' end,
      'href', '#/tasks',
      'open_label', 'Открыть задания',
      'task', jsonb_build_object(
        'id', r.id,
        'assignee', r.assignee,
        'assignee_name', r.assignee_name,
        'due', r.due,
        'status', r.status,
        'note', r.note,
        'overdue', (r.due is not null and r.due < v_today),
        'created_by', r.created_by
      )
    );
  end loop;

  return jsonb_build_object(
    'day', v_today,
    'can_assign', v_can_assign,
    'people', v_people,
    'issues', v_issues
  );
end $$;

commit;
