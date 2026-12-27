-- Личный кабинет сотрудника (Оля, 26.12.2026):
-- каждый активный пользователь видит только свои данные: начисления (включая черновик с пометкой),
-- полную раскладку налогов и ЕСВ, табель и путевые листы, выплаты Привата и кассы, подотчёт,
-- акты ФОП, личные документы (с возможностью загружать фото с телефона на проверку) и вопросы по расчёту.
-- Безопасность: личность всегда берётся из auth.uid() -> app_users.person_id;
-- чужой p_as_person разрешён только владельцу (режим предпросмотра). Прямого доступа к таблицам нет.

begin;

-- 1. Хранилище личных документов сотрудников (закрытое)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'employee-docs',
  'employee-docs',
  false,
  15728640,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- 2. Таблица личных документов сотрудника
create table if not exists public.employee_documents (
  id bigserial primary key,
  person_id bigint not null references public.persons(id) on delete cascade,
  kind text not null check (kind in (
    'passport', 'inn', 'contract', 'fop_reg', 'medbook',
    'driver_license', 'order', 'certificate', 'other'
  )),
  title text not null check (length(btrim(title)) between 1 and 160),
  doc_number text check (doc_number is null or length(doc_number) <= 80),
  issued_on date,
  expires_on date,
  note text check (note is null or length(note) <= 500),
  file_path text not null,
  file_name text not null check (length(btrim(file_name)) between 1 and 200),
  file_size integer check (file_size is null or (file_size >= 0 and file_size <= 15728640)),
  file_mime text check (file_mime is null or length(file_mime) <= 120),
  status text not null default 'pending' check (status in ('pending', 'verified', 'rejected')),
  status_note text check (status_note is null or length(status_note) <= 300),
  uploaded_by uuid not null,
  uploaded_by_name text,
  verified_by uuid,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists employee_documents_person_idx
  on public.employee_documents (person_id, created_at desc);
create index if not exists employee_documents_expires_idx
  on public.employee_documents (expires_on) where expires_on is not null;
create unique index if not exists employee_documents_path_uidx
  on public.employee_documents (file_path);

alter table public.employee_documents enable row level security;
drop policy if exists aal on public.employee_documents;
create policy aal on public.employee_documents as restrictive for all to authenticated
  using ((select app_private.aal_ok())) with check ((select app_private.aal_ok()));
revoke all on public.employee_documents from public, anon, authenticated;

-- 3. Вопросы сотрудника по расчёту / табелю / документам
create table if not exists public.cabinet_questions (
  id bigserial primary key,
  person_id bigint not null references public.persons(id) on delete cascade,
  user_id uuid not null,
  month date,
  topic text not null default 'salary' check (topic in ('salary', 'timesheet', 'documents', 'advance', 'other')),
  message text not null check (length(btrim(message)) between 2 and 1000),
  status text not null default 'open' check (status in ('open', 'answered', 'closed')),
  reply text check (reply is null or length(reply) <= 1000),
  replied_by uuid,
  replied_by_name text,
  replied_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists cabinet_questions_person_idx
  on public.cabinet_questions (person_id, created_at desc);
create index if not exists cabinet_questions_open_idx
  on public.cabinet_questions (status, created_at desc) where status = 'open';

alter table public.cabinet_questions enable row level security;
drop policy if exists aal on public.cabinet_questions;
create policy aal on public.cabinet_questions as restrictive for all to authenticated
  using ((select app_private.aal_ok())) with check ((select app_private.aal_ok()));
revoke all on public.cabinet_questions from public, anon, authenticated;

-- 4. Внутренние проверки доступа и определение физлица
create or replace function app_private.cabinet_my_person_id() returns bigint
language sql stable security definer set search_path = '' as $$
  select case when app_private.me_active() then
    (select u.person_id from public.app_users u where u.user_id = auth.uid() and u.status = 'active')
  end
$$;

create or replace function app_private.cabinet_resolve_person(p_as_person bigint default null) returns bigint
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app_private.me_active() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if p_as_person is not null then
    if not app_private.is_owner() then
      raise exception using errcode = '42501', message = 'not_allowed';
    end if;
    if not exists (select 1 from public.persons p where p.id = p_as_person) then
      raise exception using errcode = '22023', message = 'not_found';
    end if;
    return p_as_person;
  end if;
  return app_private.cabinet_my_person_id();
end $$;

create or replace function app_private.cabinet_person_emp_ids(p_person bigint) returns bigint[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct e.id), '{}'::bigint[])
  from public.employees e
  left join public.persons p on p.id = p_person
  where p_person is not null and (
    e.person_id = p_person
    or (p.tax_id is not null and e.tax_id = p.tax_id)
  )
$$;

create or replace function app_private.cabinet_person_cp_ids(p_person bigint) returns bigint[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct cid), '{}'::bigint[])
  from (
    select c.id as cid
    from public.counterparties c
    left join public.persons p on p.id = p_person
    where p_person is not null and (
      c.person_id = p_person
      or (p.tax_id is not null and c.code = p.tax_id)
    )
    union
    select e.counterparty_id as cid
    from public.employees e
    where e.id = any(app_private.cabinet_person_emp_ids(p_person))
      and e.counterparty_id is not null
  ) s
$$;

create or replace function app_private.cabinet_can_manage_person(p_person bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select app_private.me_active()
    and not coalesce(app_private.is_director(), false)
    and (
      app_private.is_owner()
      or (
        app_private.acc_edit('ref.staff')
        and exists (
          select 1 from unnest(app_private.cabinet_person_emp_ids(p_person)) eid
          where app_private.emp_ok(eid)
        )
      )
    )
$$;

create or replace function app_private.cabinet_can_view_staff_person(p_person bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select app_private.me_active() and (
    app_private.is_owner()
    or (
      app_private.acc_view('ref.staff')
      and exists (
        select 1 from unnest(app_private.cabinet_person_emp_ids(p_person)) eid
        where app_private.emp_ok(eid)
      )
    )
  )
$$;

create or replace function app_private.cabinet_doc_can_read(p_person bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select app_private.me_active() and p_person is not null and (
    p_person = app_private.cabinet_my_person_id()
    or app_private.cabinet_can_view_staff_person(p_person)
  )
$$;

create or replace function app_private.cabinet_doc_can_upload(p_person bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select app_private.me_active()
    and not coalesce(app_private.is_director(), false)
    and p_person is not null
    and (
      p_person = app_private.cabinet_my_person_id()
      or app_private.cabinet_can_manage_person(p_person)
    )
$$;

create or replace function app_private.cabinet_doc_can_delete(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select app_private.me_active()
    and not coalesce(app_private.is_director(), false)
    and p_path is not null
    and (
      exists (
        select 1 from public.employee_documents d
        where d.file_path = p_path and (
          app_private.cabinet_can_manage_person(d.person_id)
          or (d.person_id = app_private.cabinet_my_person_id() and d.status in ('pending', 'rejected'))
        )
      )
      -- позволить удалить только что загруженный файл, если запись в БД ещё не создана или уже удалена
      or (
        not exists (select 1 from public.employee_documents d where d.file_path = p_path)
        and split_part(p_path, '/', 1) ~ '^[0-9]{1,12}$'
        and app_private.cabinet_doc_can_upload(split_part(p_path, '/', 1)::bigint)
      )
    )
$$;

-- Политики на storage.objects для бакета employee-docs
drop policy if exists "employee docs read" on storage.objects;
create policy "employee docs read" on storage.objects for select to authenticated
  using (
    bucket_id = 'employee-docs'
    and (select app_private.aal_ok())
    and (storage.foldername(name))[1] ~ '^[0-9]{1,12}$'
    and (select app_private.cabinet_doc_can_read(((storage.foldername(name))[1])::bigint))
  );

drop policy if exists "employee docs add" on storage.objects;
create policy "employee docs add" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'employee-docs'
    and (select app_private.aal_ok())
    and (storage.foldername(name))[1] ~ '^[0-9]{1,12}$'
    and (select app_private.cabinet_doc_can_upload(((storage.foldername(name))[1])::bigint))
  );

drop policy if exists "employee docs remove" on storage.objects;
create policy "employee docs remove" on storage.objects for delete to authenticated
  using (
    bucket_id = 'employee-docs'
    and (select app_private.aal_ok())
    and (select app_private.cabinet_doc_can_delete(name))
  );

-- 5. Вспомогательная раскладка по одному месяцу для конкретного физлица
create or replace function app_private.cabinet_month_data(p_person bigint, p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  m0 date := date_trunc('month', coalesce(p_month, current_date))::date;
  m1 date := (date_trunc('month', coalesce(p_month, current_date)) + interval '1 month - 1 day')::date;
  m_next date := (date_trunc('month', coalesce(p_month, current_date)) + interval '1 month')::date;
  v_tax text;
  v_emps bigint[];
  v_cps bigint[];
  v_sh public.payroll_sheets;
  v_calc text;
  v_rules jsonb;
  v_all_rows jsonb := '[]'::jsonb;
  v_my_rows jsonb := '[]'::jsonb;
  v_ts jsonb := '[]'::jsonb;
  v_fleet_trips jsonb := '{}'::jsonb;
  v_km jsonb := '{}'::jsonb;
  v_bank jsonb := '[]'::jsonb;
  v_cash jsonb := '[]'::jsonb;
  v_acts jsonb := '[]'::jsonb;
  v_set public.payroll_settings;
  v_cust public.bank_companies;
begin
  select p.tax_id into v_tax from public.persons p where p.id = p_person;
  v_emps := app_private.cabinet_person_emp_ids(p_person);
  v_cps := app_private.cabinet_person_cp_ids(p_person);

  select * into v_sh from public.payroll_sheets where month = m0;
  v_calc := app_private.payroll_calc_of(m0);
  v_rules := app_private.payroll_rules_of(m0);

  -- Строки ведомости только для этого сотрудника
  if coalesce(array_length(v_emps, 1), 0) > 0 then
    v_all_rows := coalesce(app_private.payroll_rows(m0), '[]'::jsonb);
    select coalesce(jsonb_agg(l), '[]'::jsonb) into v_my_rows
    from jsonb_array_elements(v_all_rows) l
    where (l->>'e')::bigint = any(v_emps);

    -- Табель по дням
    select coalesce(jsonb_agg(jsonb_build_object(
      'employee_id', e.id,
      'full_name', e.full_name,
      'position', e.position,
      'company_name', co.name,
      'in_timesheet', e.in_timesheet,
      'rate', app_private.emp_rate(e.id, m0),
      'hours', coalesce((select sum(t.hours) from public.timesheet t where t.employee_id = e.id and t.day between m0 and m1), 0),
      'night', coalesce((select sum(t.night) from public.timesheet t where t.employee_id = e.id and t.day between m0 and m1), 0),
      'cells', coalesce((select jsonb_object_agg(extract(day from t.day)::int, jsonb_build_array(t.hours, t.night))
                         from public.timesheet t where t.employee_id = e.id and t.day between m0 and m1), '{}'::jsonb)
    ) order by e.id), '[]'::jsonb) into v_ts
    from public.employees e
    left join public.bank_companies co on co.id = e.company_id
    where e.id = any(v_emps);

    -- Путевые листы водителя за месяц (только свои рейсы)
    with sh as (
      select s.id, s.no, s.day, s.status, s.own, s.driver_id, dr.employee_id emp,
             (s.started_at at time zone 'Europe/Kyiv') t0,
             (s.ended_at at time zone 'Europe/Kyiv') t1,
             case when s.start_odo is not null and s.end_odo is not null and s.end_odo >= s.start_odo
                  then s.end_odo - s.start_odo end km,
             (select count(*) from public.fleet_shift_stops x where x.shift_id = s.id and x.done_at is not null) stops
      from public.fleet_shifts s
      join public.fleet_drivers dr on dr.id = s.driver_id
      where dr.employee_id = any(v_emps)
        and s.status <> 'cancelled'
        and s.started_at is not null
        and (s.started_at at time zone 'Europe/Kyiv')::date < m_next
        and coalesce(s.ended_at at time zone 'Europe/Kyiv', s.started_at at time zone 'Europe/Kyiv')::date >= m0
    ),
    part as (
      select sh.*, d::date dd, greatest(sh.t0, d) a, least(sh.t1, d + interval '1 day') b
      from sh, generate_series(sh.t0::date, coalesce(sh.t1, sh.t0)::date, interval '1 day') d
      where sh.t1 is not null and d::date >= m0 and d::date < m_next
    ),
    hrs as (
      select part.*, extract(epoch from (b - a)) / 3600 tot,
             (extract(epoch from greatest(interval '0', least(b, dd + interval '6 hours') - greatest(a, dd::timestamp))) +
              extract(epoch from greatest(interval '0', least(b, dd + interval '1 day') - greatest(a, dd + interval '22 hours')))) / 3600 night
      from part where b > a
    ),
    cells as (
      select extract(day from dd)::int d,
             jsonb_agg(jsonb_build_object(
               'no', no, 'from', to_char(a, 'HH24:MI'), 'to', to_char(b, 'HH24:MI'),
               'cross', t0::date <> t1::date,
               'h', round((tot - night)::numeric, 2), 'n', round(night::numeric, 2),
               'stops', case when dd = t0::date then stops end,
               'km', case when dd = t0::date then km end,
               'own', own, 'status', status
             ) order by a) trips
      from hrs group by dd
    ),
    open_ as (
      select extract(day from t0::date)::int d,
             jsonb_agg(jsonb_build_object('no', no, 'from', to_char(t0, 'HH24:MI'), 'open', true, 'own', own, 'status', status)) trips
      from sh where t1 is null and t0::date >= m0 group by t0::date
    )
    select coalesce(jsonb_object_agg(d::text, trips), '{}'::jsonb) into v_fleet_trips
    from (select d, trips from cells union all select d, trips from open_) z;

    -- Доплата за километры водителя (без emp_ok, только для v_emps)
    with k as (
      select d.employee_id emp, d.id drv, d.km_rate rate, count(*) trips, sum(s.end_odo - s.start_odo) km
      from public.fleet_shifts s
      join public.fleet_drivers d on d.id = s.driver_id
      where d.employee_id = any(v_emps)
        and s.own and s.status in ('closed', 'accepted')
        and s.day >= m0 and s.day < m_next
        and d.km_rate is not null and d.km_rate > 0
        and s.start_odo is not null and s.end_odo is not null and s.end_odo >= s.start_odo
      group by 1, 2, 3
    )
    select coalesce(jsonb_object_agg(emp::text, x), '{}'::jsonb) into v_km
    from (
      select emp, jsonb_build_object(
        'km', sum(km), 'trips', sum(trips), 'sum', round(sum(km * rate), 2),
        'rates', jsonb_agg(jsonb_build_object('km', km, 'rate', rate) order by drv)
      ) x
      from k group by emp
    ) z;

    -- Акты наданих послуг ФОП (если есть fop_sum > 0)
    if v_calc = 'law' then
      select * into v_set from public.payroll_settings where id = 1;
      if v_set.customer_id is not null then
        select * into v_cust from public.bank_companies where id = v_set.customer_id;
      end if;
      select coalesce(jsonb_agg(jsonb_build_object(
        'e', e.id, 'full_name', e.full_name, 'position', e.position,
        'tax_id', coalesce(e.tax_id, v_tax, cp.code),
        'iban', coalesce(e.iban, ca.iban),
        'contract_no', e.contract_no, 'contract_on', e.contract_on,
        'split', coalesce((r->>'split')::boolean, false),
        'hours', r->'hours', 'night', r->'night', 'rate', r->'rate',
        'base', r->'base', 'night_pay', r->'night_pay', 'bonus', r->'bonus',
        'vacation', r->'vacation', 'sum', r->'fop_sum',
        'act_date', m1,
        'month', m0,
        'service', v_set.service,
        'night_k', coalesce((v_rules->>'night_k')::numeric, 1.2),
        'customer', case when v_cust.id is null then null else jsonb_build_object(
          'name', v_cust.name, 'tax_id', v_cust.tax_id,
          'iban', (select b.account from public.bank_connections b where b.company_id = v_cust.id and b.account ~ '^UA' order by b.created_at limit 1)
        ) end
      ) order by e.id), '[]'::jsonb) into v_acts
      from jsonb_array_elements(v_my_rows) r
      join public.employees e on e.id = (r->>'e')::bigint
      left join lateral (
        select x.id, x.code from public.counterparties x
        where x.id = e.counterparty_id
           or (x.person_id = p_person and x.code ~ '^\d{10}$')
        order by (x.id = e.counterparty_id) desc limit 1
      ) cp on true
      left join lateral (
        select a.iban from public.counterparty_accounts a
        where a.counterparty_id = cp.id and a.iban ~ '^UA'
        order by a.main_manual desc nulls last, a.ops desc nulls last limit 1
      ) ca on true
      where coalesce((r->>'fop_sum')::numeric, 0) > 0;
    end if;
  end if;

  -- Выплаты через зарплатный проект Привата за этот месяц
  select coalesce(jsonb_agg(jsonb_build_object(
    'ref', k.reference,
    'at', k.created_at,
    'done', k.finished_at,
    'status', k.status,
    'name', k.name,
    'company', c.name,
    'card', r.card_mask,
    'comment', r.comment,
    'amount', r.amount,
    'row_status', r.status,
    'error', r.error_code
  ) order by k.created_at desc), '[]'::jsonb) into v_bank
  from public.bank_payroll_records r
  join public.bank_payroll_packets k on k.reference = r.reference
  left join public.bank_companies c on c.id = k.company_id
  where (
      r.person_id = p_person
      or (v_tax is not null and r.inn = v_tax)
      or (coalesce(array_length(v_emps, 1), 0) > 0 and r.employee_id = any(v_emps))
    )
    and (k.created_at at time zone 'Europe/Kyiv')::date >= m0
    and (k.created_at at time zone 'Europe/Kyiv')::date < m_next;

  -- Кассовые операции по этому человеку (авансы / зарплата / подотчёт) за месяц
  if coalesce(array_length(v_cps, 1), 0) > 0 then
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', o.id,
      'at', o.op_at,
      'doc_no', coalesce(o.doc_no::text, o.onec_no::text),
      'direction', o.direction,
      'kind', o.kind,
      'amount', o.amount,
      'desk', d.name,
      'purpose', o.purpose
    ) order by o.op_at desc), '[]'::jsonb) into v_cash
    from public.cash_ops o
    left join public.cash_desks d on d.id = o.desk_id
    where o.cancelled_at is null
      and o.counterparty_id = any(v_cps)
      and o.kind in ('salary', 'accountable', 'accountable_return', 'loan_out', 'loan_return')
      and (o.op_at at time zone 'Europe/Kyiv')::date >= m0
      and (o.op_at at time zone 'Europe/Kyiv')::date < m_next;
  end if;

  return jsonb_build_object(
    'month', m0,
    'days', extract(day from m1)::int,
    'calc', v_calc,
    'rules', v_rules,
    'sheet', case when v_sh.id is null
      then jsonb_build_object('status', 'draft', 'number', null, 'sent_at', null, 'approved_at', null)
      else jsonb_build_object(
        'id', v_sh.id,
        'number', 'ЗП' || lpad(v_sh.id::text, 7, '0'),
        'status', v_sh.status,
        'sent_at', v_sh.sent_at,
        'approved_at', v_sh.approved_at
      ) end,
    'payroll', v_my_rows,
    'timesheet', v_ts,
    'fleet_trips', v_fleet_trips,
    'km', v_km,
    'bank_payouts', v_bank,
    'cash_payouts', v_cash,
    'acts', v_acts
  );
end $$;

-- 6. Публичные RPC кабинета

-- Обзор кабинета: профиль, привязанные сотрудники, история 6 месяцев, сводка документов и подотчёта
create or replace function app_private.cabinet_overview(p_as_person bigint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_pid bigint := app_private.cabinet_resolve_person(p_as_person);
  v_me record;
  v_person jsonb;
  v_emps bigint[];
  v_tax text;
  v_emp_list jsonb := '[]'::jsonb;
  v_months jsonb := '[]'::jsonb;
  v_docs jsonb;
  v_open_q int := 0;
  v_has_fleet boolean := false;
  v_adv_open numeric := 0;
  v_spend_open int := 0;
  m_cur date;
  v_sh_status text;
  v_calc text;
  v_row jsonb;
  v_bank_sum numeric;
  v_bank_cnt int;
  v_accrued numeric;
  v_rest numeric;
  v_net numeric;
  v_hrs numeric;
  v_night numeric;
  i int;
begin
  select u.user_id, u.full_name, u.email, u.phone, u.role
    into v_me
  from public.app_users u
  where u.user_id = auth.uid();

  if v_pid is null then
    return jsonb_build_object(
      'linked', false,
      'preview', false,
      'is_owner', app_private.is_owner(),
      'is_director', coalesce(app_private.is_director(), false),
      'can_verify_docs', false,
      'user', jsonb_build_object('id', v_me.user_id, 'full_name', v_me.full_name, 'email', v_me.email, 'phone', v_me.phone, 'role', v_me.role),
      'person', null,
      'employees', '[]'::jsonb,
      'months', '[]'::jsonb,
      'doc_counts', jsonb_build_object('total', 0, 'pending', 0, 'verified', 0, 'rejected', 0, 'expiring_soon', 0, 'expired', 0),
      'open_questions', 0,
      'has_fleet', false,
      'advance_open', 0,
      'spend_open', 0
    );
  end if;

  select jsonb_build_object(
    'id', p.id,
    'full_name', p.full_name,
    'tax_id', p.tax_id,
    'contacts', coalesce((
      select jsonb_agg(jsonb_build_object('kind', c.kind, 'value', c.value) order by c.kind, c.created_at)
      from public.person_contacts c where c.person_id = p.id
    ), '[]'::jsonb)
  ), p.tax_id into v_person, v_tax
  from public.persons p where p.id = v_pid;

  v_emps := app_private.cabinet_person_emp_ids(v_pid);

  if coalesce(array_length(v_emps, 1), 0) > 0 then
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', e.id,
      'full_name', e.full_name,
      'position', e.position,
      'company_id', e.company_id,
      'company_name', co.name,
      'hired_on', e.hired_on,
      'fired_on', e.fired_on,
      'is_fop', e.is_fop,
      'card_net', e.card_net,
      'in_timesheet', e.in_timesheet,
      'esv_no_min', e.esv_no_min,
      'tax_id', coalesce(e.tax_id, v_tax),
      'iban', e.iban,
      'contract_no', e.contract_no,
      'contract_on', e.contract_on,
      'rate', app_private.emp_rate(e.id, current_date),
      'rates', coalesce((
        select jsonb_agg(jsonb_build_object('from', r.from_month, 'rate', r.rate) order by r.from_month desc)
        from public.employee_rates r where r.employee_id = e.id
      ), '[]'::jsonb),
      'km_rate', (select max(d.km_rate) from public.fleet_drivers d where d.employee_id = e.id and d.km_rate is not null)
    ) order by (e.fired_on is not null and e.fired_on < current_date), e.id), '[]'::jsonb)
    into v_emp_list
    from public.employees e
    left join public.bank_companies co on co.id = e.company_id
    where e.id = any(v_emps);

    select exists (select 1 from public.fleet_drivers d where d.employee_id = any(v_emps))
      into v_has_fleet;

    if v_has_fleet then
      select coalesce(sum(coalesce((app_private.fleet_balance(d.id)->>'open')::numeric, 0)), 0)
        into v_adv_open
      from public.fleet_drivers d where d.employee_id = any(v_emps);
    end if;
  end if;

  -- Последние 6 месяцев: сводка для графика и быстрого выбора
  for i in 0..5 loop
    m_cur := (date_trunc('month', current_date) - (i || ' months')::interval)::date;
    select coalesce(s.status, 'draft') into v_sh_status from public.payroll_sheets s where s.month = m_cur;
    v_sh_status := coalesce(v_sh_status, 'draft');
    v_calc := app_private.payroll_calc_of(m_cur);

    v_accrued := 0; v_rest := 0; v_net := 0; v_hrs := 0; v_night := 0;
    if coalesce(array_length(v_emps, 1), 0) > 0 and (
      exists (select 1 from public.employees e where e.id = any(v_emps) and e.in_timesheet)
      or exists (select 1 from public.timesheet t where t.employee_id = any(v_emps) and t.day >= m_cur and t.day < (m_cur + interval '1 month')::date)
    ) then
      for v_row in
        select l from jsonb_array_elements(coalesce(app_private.payroll_rows(m_cur), '[]'::jsonb)) l
        where (l->>'e')::bigint = any(v_emps)
      loop
        v_accrued := v_accrued + coalesce((v_row->>'accrued')::numeric, 0);
        v_rest := v_rest + coalesce((v_row->>'rest')::numeric, 0);
        v_net := v_net + (coalesce((v_row->>'accrued')::numeric, 0) - coalesce((v_row->>'pdfo')::numeric, 0) - coalesce((v_row->>'vs')::numeric, 0));
        v_hrs := v_hrs + coalesce((v_row->>'hours')::numeric, 0);
        v_night := v_night + coalesce((v_row->>'night')::numeric, 0);
      end loop;
    end if;

    select coalesce(sum(r.amount), 0), count(*)::int
      into v_bank_sum, v_bank_cnt
    from public.bank_payroll_records r
    join public.bank_payroll_packets k on k.reference = r.reference
    where (
        r.person_id = v_pid
        or (v_tax is not null and r.inn = v_tax)
        or (coalesce(array_length(v_emps, 1), 0) > 0 and r.employee_id = any(v_emps))
      )
      and (k.created_at at time zone 'Europe/Kyiv')::date >= m_cur
      and (k.created_at at time zone 'Europe/Kyiv')::date < (m_cur + interval '1 month')::date
      and coalesce(r.error_code, '') = '';

    v_months := v_months || jsonb_build_object(
      'month', m_cur,
      'status', v_sh_status,
      'calc', v_calc,
      'accrued', round(v_accrued, 2),
      'net', round(v_net, 2),
      'rest', round(v_rest, 2),
      'hours', round(v_hrs, 2),
      'night', round(v_night, 2),
      'bank_paid', round(v_bank_sum, 2),
      'bank_count', v_bank_cnt
    );
  end loop;

  -- Сводка документов
  select jsonb_build_object(
    'total', count(*)::int,
    'pending', count(*) filter (where status = 'pending')::int,
    'verified', count(*) filter (where status = 'verified')::int,
    'rejected', count(*) filter (where status = 'rejected')::int,
    'expired', count(*) filter (where expires_on is not null and expires_on < current_date)::int,
    'expiring_soon', count(*) filter (where expires_on is not null and expires_on >= current_date and expires_on <= current_date + 30)::int
  ) into v_docs
  from public.employee_documents where person_id = v_pid;

  select count(*)::int into v_open_q
  from public.cabinet_questions where person_id = v_pid and status = 'open';

  if p_as_person is null then
    select count(*)::int into v_spend_open
    from public.spend_requests
    where created_by = auth.uid() and status in ('draft', 'pending', 'approved', 'sent');
  else
    select count(*)::int into v_spend_open
    from public.spend_requests r
    join public.app_users u on u.user_id = r.created_by
    where u.person_id = v_pid and r.status in ('draft', 'pending', 'approved', 'sent');
  end if;

  return jsonb_build_object(
    'linked', true,
    'preview', p_as_person is not null,
    'is_owner', app_private.is_owner(),
    'is_director', coalesce(app_private.is_director(), false),
    'can_verify_docs', app_private.cabinet_can_manage_person(v_pid),
    'user', jsonb_build_object('id', v_me.user_id, 'full_name', v_me.full_name, 'email', v_me.email, 'phone', v_me.phone, 'role', v_me.role),
    'person', v_person,
    'employees', v_emp_list,
    'months', v_months,
    'doc_counts', v_docs,
    'open_questions', v_open_q,
    'has_fleet', v_has_fleet,
    'advance_open', round(coalesce(v_adv_open, 0), 2),
    'spend_open', v_spend_open
  );
end $$;

create or replace function app_private.cabinet_month(p_month date, p_as_person bigint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_pid bigint := app_private.cabinet_resolve_person(p_as_person);
begin
  if v_pid is null then
    return jsonb_build_object('linked', false, 'month', date_trunc('month', coalesce(p_month, current_date))::date);
  end if;
  return jsonb_build_object('linked', true) || app_private.cabinet_month_data(v_pid, p_month);
end $$;

-- Личные документы сотрудника
create or replace function app_private.cabinet_docs(p_as_person bigint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_pid bigint := app_private.cabinet_resolve_person(p_as_person);
  v_docs jsonb := '[]'::jsonb;
begin
  if v_pid is null then
    return jsonb_build_object('linked', false, 'docs', '[]'::jsonb, 'can_upload', false, 'can_verify', false);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', d.id,
    'person_id', d.person_id,
    'kind', d.kind,
    'title', d.title,
    'doc_number', d.doc_number,
    'issued_on', d.issued_on,
    'expires_on', d.expires_on,
    'expiry_state', case
      when d.expires_on is null then null
      when d.expires_on < current_date then 'expired'
      when d.expires_on <= current_date + 30 then 'soon'
      else 'ok'
    end,
    'note', d.note,
    'file_path', d.file_path,
    'file_name', d.file_name,
    'file_size', d.file_size,
    'file_mime', d.file_mime,
    'status', d.status,
    'status_note', d.status_note,
    'uploaded_by_name', d.uploaded_by_name,
    'verified_at', d.verified_at,
    'created_at', d.created_at,
    'can_delete', (
      not coalesce(app_private.is_director(), false)
      and (
        app_private.cabinet_can_manage_person(d.person_id)
        or (d.person_id = app_private.cabinet_my_person_id() and d.status in ('pending', 'rejected'))
      )
    )
  ) order by d.created_at desc, d.id desc), '[]'::jsonb)
  into v_docs
  from public.employee_documents d
  where d.person_id = v_pid;

  return jsonb_build_object(
    'linked', true,
    'person_id', v_pid,
    'docs', v_docs,
    'can_upload', app_private.cabinet_doc_can_upload(v_pid),
    'can_verify', app_private.cabinet_can_manage_person(v_pid)
  );
end $$;

-- Документы сотрудника для карточки в разделе «Сотрудники» (для владельца и HR)
create or replace function app_private.cabinet_staff_docs(p_employee bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_emp public.employees;
  v_pid bigint;
  v_docs jsonb := '[]'::jsonb;
begin
  if not app_private.me_active() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not (app_private.is_owner() or (app_private.acc_view('ref.staff') and app_private.emp_ok(p_employee))) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  select * into v_emp from public.employees where id = p_employee;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  v_pid := v_emp.person_id;
  if v_pid is null and v_emp.tax_id is not null then
    select id into v_pid from public.persons where tax_id = v_emp.tax_id;
  end if;
  if v_pid is null then
    return jsonb_build_object('person_id', null, 'docs', '[]'::jsonb, 'can_upload', false, 'can_verify', false, 'can_preview', false);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', d.id, 'person_id', d.person_id, 'kind', d.kind, 'title', d.title,
    'doc_number', d.doc_number, 'issued_on', d.issued_on, 'expires_on', d.expires_on,
    'expiry_state', case
      when d.expires_on is null then null
      when d.expires_on < current_date then 'expired'
      when d.expires_on <= current_date + 30 then 'soon'
      else 'ok'
    end,
    'note', d.note, 'file_path', d.file_path, 'file_name', d.file_name,
    'file_size', d.file_size, 'file_mime', d.file_mime,
    'status', d.status, 'status_note', d.status_note,
    'uploaded_by_name', d.uploaded_by_name, 'verified_at', d.verified_at, 'created_at', d.created_at,
    'can_delete', app_private.cabinet_can_manage_person(d.person_id)
  ) order by (d.status = 'pending') desc, d.created_at desc), '[]'::jsonb)
  into v_docs
  from public.employee_documents d where d.person_id = v_pid;

  return jsonb_build_object(
    'person_id', v_pid,
    'docs', v_docs,
    'can_upload', app_private.cabinet_can_manage_person(v_pid),
    'can_verify', app_private.cabinet_can_manage_person(v_pid),
    'can_preview', app_private.is_owner()
  );
end $$;

-- Сохранить загруженный документ (сотрудник для себя -> pending; владелец/HR -> verified)
create or replace function app_private.cabinet_doc_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_target_pid bigint := nullif(p->>'person_id', '')::bigint;
  v_my_pid bigint;
  v_pid bigint;
  v_kind text := coalesce(nullif(btrim(p->>'kind'), ''), 'other');
  v_title text := btrim(coalesce(p->>'title', ''));
  v_num text := nullif(btrim(coalesce(p->>'doc_number', '')), '');
  v_issued date := nullif(p->>'issued_on', '')::date;
  v_expires date := nullif(p->>'expires_on', '')::date;
  v_note text := nullif(btrim(coalesce(p->>'note', '')), '');
  v_path text := btrim(coalesce(p->>'file_path', ''));
  v_fname text := left(btrim(coalesce(p->>'file_name', 'document')), 200);
  v_fsize int := nullif(p->>'file_size', '')::int;
  v_fmime text := nullif(left(btrim(coalesce(p->>'file_mime', '')), 120), '');
  v_manage boolean;
  v_status text;
  v_uploader text;
  v_id bigint;
begin
  if not app_private.me_active() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if coalesce(app_private.is_director(), false) then
    raise exception using errcode = '42501', message = 'read_only';
  end if;

  v_my_pid := app_private.cabinet_my_person_id();
  if v_target_pid is null then
    v_pid := v_my_pid;
  else
    if v_target_pid = v_my_pid or app_private.cabinet_can_manage_person(v_target_pid) then
      v_pid := v_target_pid;
    else
      raise exception using errcode = '42501', message = 'not_allowed';
    end if;
  end if;

  if v_pid is null then
    raise exception using errcode = '22023', message = 'no_person';
  end if;
  if v_kind not in ('passport', 'inn', 'contract', 'fop_reg', 'medbook', 'driver_license', 'order', 'certificate', 'other') then
    raise exception using errcode = '22023', message = 'bad_kind';
  end if;
  if length(v_title) < 1 or length(v_title) > 160 then
    raise exception using errcode = '22023', message = 'bad_title';
  end if;
  if v_path = '' or split_part(v_path, '/', 1) <> v_pid::text or position('..' in v_path) > 0 then
    raise exception using errcode = '22023', message = 'bad_path';
  end if;
  if v_issued is not null and v_expires is not null and v_expires < v_issued then
    raise exception using errcode = '22023', message = 'bad_dates';
  end if;

  v_manage := app_private.cabinet_can_manage_person(v_pid);
  v_status := case when v_manage then 'verified' else 'pending' end;
  select coalesce(nullif(u.full_name, ''), u.email) into v_uploader
  from public.app_users u where u.user_id = auth.uid();

  insert into public.employee_documents (
    person_id, kind, title, doc_number, issued_on, expires_on, note,
    file_path, file_name, file_size, file_mime,
    status, uploaded_by, uploaded_by_name,
    verified_by, verified_at
  ) values (
    v_pid, v_kind, v_title, v_num, v_issued, v_expires, v_note,
    v_path, v_fname, v_fsize, v_fmime,
    v_status, auth.uid(), v_uploader,
    case when v_manage then auth.uid() end,
    case when v_manage then now() end
  ) returning id into v_id;

  return jsonb_build_object('id', v_id, 'status', v_status);
end $$;

-- Проверить (подтвердить / отклонить) документ сотрудника
create or replace function app_private.cabinet_doc_verify(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id bigint := nullif(p->>'id', '')::bigint;
  v_st text := coalesce(p->>'status', '');
  v_note text := nullif(left(btrim(coalesce(p->>'status_note', '')), 300), '');
  v_doc public.employee_documents;
begin
  if not app_private.me_active() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if coalesce(app_private.is_director(), false) then raise exception using errcode = '42501', message = 'read_only'; end if;
  if v_st not in ('verified', 'rejected', 'pending') then raise exception using errcode = '22023', message = 'bad_status'; end if;

  select * into v_doc from public.employee_documents where id = v_id for update;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  if not app_private.cabinet_can_manage_person(v_doc.person_id) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  update public.employee_documents
     set status = v_st,
         status_note = v_note,
         verified_by = case when v_st = 'pending' then null else auth.uid() end,
         verified_at = case when v_st = 'pending' then null else now() end,
         updated_at = now()
   where id = v_id;

  return jsonb_build_object('id', v_id, 'status', v_st);
end $$;

-- Удалить документ (сотрудник — только свой pending/rejected; владелец/HR — любой)
create or replace function app_private.cabinet_doc_delete(p_id bigint) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_doc public.employee_documents;
begin
  if not app_private.me_active() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if coalesce(app_private.is_director(), false) then raise exception using errcode = '42501', message = 'read_only'; end if;

  select * into v_doc from public.employee_documents where id = p_id for update;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;

  if not (
    app_private.cabinet_can_manage_person(v_doc.person_id)
    or (v_doc.person_id = app_private.cabinet_my_person_id() and v_doc.status in ('pending', 'rejected'))
  ) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  delete from public.employee_documents where id = p_id;
  return v_doc.file_path;
end $$;

-- Подотчёт и личные заявки на расходы
create or replace function app_private.cabinet_advances(p_as_person bigint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_pid bigint := app_private.cabinet_resolve_person(p_as_person);
  v_emps bigint[];
  v_cps bigint[];
  v_fleet jsonb := '[]'::jsonb;
  v_cash jsonb := '[]'::jsonb;
  v_spend jsonb := '[]'::jsonb;
begin
  if v_pid is null then
    return jsonb_build_object('linked', false, 'fleet', '[]'::jsonb, 'cash', '[]'::jsonb, 'spend', '[]'::jsonb);
  end if;
  v_emps := app_private.cabinet_person_emp_ids(v_pid);
  v_cps := app_private.cabinet_person_cp_ids(v_pid);

  if coalesce(array_length(v_emps, 1), 0) > 0 then
    select coalesce(jsonb_agg(jsonb_build_object(
      'driver_id', d.id,
      'driver', d.name,
      'data', app_private.fleet_advances_json(d.id)
    ) order by d.id), '[]'::jsonb)
    into v_fleet
    from public.fleet_drivers d
    where d.employee_id = any(v_emps);
  end if;

  if coalesce(array_length(v_cps, 1), 0) > 0 then
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', o.id,
      'at', o.op_at,
      'doc_no', coalesce(o.doc_no::text, o.onec_no::text),
      'direction', o.direction,
      'kind', o.kind,
      'amount', o.amount,
      'desk', d.name,
      'purpose', o.purpose
    ) order by o.op_at desc), '[]'::jsonb)
    into v_cash
    from (
      select o.* from public.cash_ops o
      where o.cancelled_at is null
        and o.counterparty_id = any(v_cps)
        and o.kind in ('accountable', 'accountable_return')
      order by o.op_at desc limit 50
    ) o
    left join public.cash_desks d on d.id = o.desk_id;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id,
    'created_at', r.created_at,
    'pay_by', r.pay_by,
    'kind', r.source_kind,
    'amount', r.amount,
    'currency', r.currency,
    'recipient_name', r.recipient_name,
    'purpose', r.purpose,
    'status', r.status
  ) order by r.created_at desc), '[]'::jsonb)
  into v_spend
  from (
    select r.* from public.spend_requests r
    where (p_as_person is null and r.created_by = auth.uid())
       or (p_as_person is not null and exists (select 1 from public.app_users u where u.user_id = r.created_by and u.person_id = v_pid))
    order by r.created_at desc limit 20
  ) r;

  return jsonb_build_object(
    'linked', true,
    'fleet', v_fleet,
    'cash', v_cash,
    'spend', v_spend
  );
end $$;

-- Вопросы сотрудника по расчёту / документам
create or replace function app_private.cabinet_questions(p_as_person bigint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_pid bigint := app_private.cabinet_resolve_person(p_as_person);
begin
  if v_pid is null then
    return jsonb_build_object('linked', false, 'items', '[]'::jsonb, 'can_reply', false);
  end if;
  return jsonb_build_object(
    'linked', true,
    'can_reply', (app_private.is_owner() or app_private.acc_edit('salary.sheet') or app_private.acc_edit('ref.staff')) and not coalesce(app_private.is_director(), false),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', q.id, 'month', q.month, 'topic', q.topic, 'message', q.message,
        'status', q.status, 'reply', q.reply, 'replied_by_name', q.replied_by_name,
        'replied_at', q.replied_at, 'created_at', q.created_at
      ) order by q.created_at desc, q.id desc)
      from public.cabinet_questions q
      where q.person_id = v_pid
    ), '[]'::jsonb)
  );
end $$;

create or replace function app_private.cabinet_question_add(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_pid bigint := app_private.cabinet_my_person_id();
  v_topic text := coalesce(nullif(btrim(p->>'topic'), ''), 'salary');
  v_msg text := btrim(coalesce(p->>'message', ''));
  v_month date := case when nullif(p->>'month', '') is not null then date_trunc('month', (p->>'month')::date)::date end;
  v_id bigint;
begin
  if not app_private.me_active() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if coalesce(app_private.is_director(), false) then raise exception using errcode = '42501', message = 'read_only'; end if;
  if v_pid is null then raise exception using errcode = '22023', message = 'no_person'; end if;
  if v_topic not in ('salary', 'timesheet', 'documents', 'advance', 'other') then
    raise exception using errcode = '22023', message = 'bad_topic';
  end if;
  if length(v_msg) < 2 or length(v_msg) > 1000 then
    raise exception using errcode = '22023', message = 'bad_message';
  end if;

  insert into public.cabinet_questions (person_id, user_id, month, topic, message)
  values (v_pid, auth.uid(), v_month, v_topic, v_msg)
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'status', 'open');
end $$;

create or replace function app_private.cabinet_question_reply(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id bigint := nullif(p->>'id', '')::bigint;
  v_reply text := btrim(coalesce(p->>'reply', ''));
  v_st text := coalesce(nullif(p->>'status', ''), 'answered');
  v_q public.cabinet_questions;
  v_who text;
begin
  if not app_private.me_active() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if coalesce(app_private.is_director(), false) then raise exception using errcode = '42501', message = 'read_only'; end if;
  if not (app_private.is_owner() or app_private.acc_edit('salary.sheet') or app_private.acc_edit('ref.staff')) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if v_st not in ('answered', 'closed') then raise exception using errcode = '22023', message = 'bad_status'; end if;
  if length(v_reply) < 1 or length(v_reply) > 1000 then raise exception using errcode = '22023', message = 'bad_message'; end if;

  select * into v_q from public.cabinet_questions where id = v_id for update;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;

  select coalesce(nullif(u.full_name, ''), u.email) into v_who
  from public.app_users u where u.user_id = auth.uid();

  update public.cabinet_questions
     set reply = v_reply, status = v_st, replied_by = auth.uid(), replied_by_name = v_who, replied_at = now()
   where id = v_id;

  return jsonb_build_object('id', v_id, 'status', v_st);
end $$;

-- Список всех открытых вопросов и документов на проверке (только владелец / HR)
create or replace function app_private.cabinet_inbox() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app_private.me_active() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not (app_private.is_owner() or app_private.acc_view('ref.staff') or app_private.acc_view('salary.sheet')) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  return jsonb_build_object(
    'pending_docs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id, 'person_id', d.person_id, 'person_name', p.full_name,
        'kind', d.kind, 'title', d.title, 'file_path', d.file_path, 'file_name', d.file_name,
        'file_mime', d.file_mime, 'expires_on', d.expires_on, 'created_at', d.created_at
      ) order by d.created_at asc)
      from public.employee_documents d
      join public.persons p on p.id = d.person_id
      where d.status = 'pending' and app_private.cabinet_can_view_staff_person(d.person_id)
    ), '[]'::jsonb),
    'open_questions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', q.id, 'person_id', q.person_id, 'person_name', p.full_name,
        'month', q.month, 'topic', q.topic, 'message', q.message, 'created_at', q.created_at
      ) order by q.created_at asc)
      from public.cabinet_questions q
      join public.persons p on p.id = q.person_id
      where q.status = 'open'
        and (app_private.is_owner() or app_private.cabinet_can_view_staff_person(q.person_id))
    ), '[]'::jsonb)
  );
end $$;

-- Публичные обёртки в схеме public
create or replace function public.cabinet_overview(p_as_person bigint default null) returns jsonb
language sql stable set search_path = '' as $$ select app_private.cabinet_overview(p_as_person) $$;

create or replace function public.cabinet_month(p_month date, p_as_person bigint default null) returns jsonb
language sql stable set search_path = '' as $$ select app_private.cabinet_month(p_month, p_as_person) $$;

create or replace function public.cabinet_docs(p_as_person bigint default null) returns jsonb
language sql stable set search_path = '' as $$ select app_private.cabinet_docs(p_as_person) $$;

create or replace function public.cabinet_staff_docs(p_employee bigint) returns jsonb
language sql stable set search_path = '' as $$ select app_private.cabinet_staff_docs(p_employee) $$;

create or replace function public.cabinet_doc_save(p jsonb) returns jsonb
language sql set search_path = '' as $$ select app_private.cabinet_doc_save(p) $$;

create or replace function public.cabinet_doc_verify(p jsonb) returns jsonb
language sql set search_path = '' as $$ select app_private.cabinet_doc_verify(p) $$;

create or replace function public.cabinet_doc_delete(p_id bigint) returns text
language sql set search_path = '' as $$ select app_private.cabinet_doc_delete(p_id) $$;

create or replace function public.cabinet_advances(p_as_person bigint default null) returns jsonb
language sql stable set search_path = '' as $$ select app_private.cabinet_advances(p_as_person) $$;

create or replace function public.cabinet_questions(p_as_person bigint default null) returns jsonb
language sql stable set search_path = '' as $$ select app_private.cabinet_questions(p_as_person) $$;

create or replace function public.cabinet_question_add(p jsonb) returns jsonb
language sql set search_path = '' as $$ select app_private.cabinet_question_add(p) $$;

create or replace function public.cabinet_question_reply(p jsonb) returns jsonb
language sql set search_path = '' as $$ select app_private.cabinet_question_reply(p) $$;

create or replace function public.cabinet_inbox() returns jsonb
language sql stable set search_path = '' as $$ select app_private.cabinet_inbox() $$;

-- Права выполнения: только authenticated; внутренние помощники закрыты
revoke all on function
  app_private.cabinet_my_person_id(),
  app_private.cabinet_resolve_person(bigint),
  app_private.cabinet_person_emp_ids(bigint),
  app_private.cabinet_person_cp_ids(bigint),
  app_private.cabinet_can_manage_person(bigint),
  app_private.cabinet_can_view_staff_person(bigint),
  app_private.cabinet_doc_can_read(bigint),
  app_private.cabinet_doc_can_upload(bigint),
  app_private.cabinet_doc_can_delete(text),
  app_private.cabinet_month_data(bigint, date),
  app_private.cabinet_overview(bigint),
  app_private.cabinet_month(date, bigint),
  app_private.cabinet_docs(bigint),
  app_private.cabinet_staff_docs(bigint),
  app_private.cabinet_doc_save(jsonb),
  app_private.cabinet_doc_verify(jsonb),
  app_private.cabinet_doc_delete(bigint),
  app_private.cabinet_advances(bigint),
  app_private.cabinet_questions(bigint),
  app_private.cabinet_question_add(jsonb),
  app_private.cabinet_question_reply(jsonb),
  app_private.cabinet_inbox()
from public, anon, authenticated;

grant execute on function
  app_private.cabinet_doc_can_read(bigint),
  app_private.cabinet_doc_can_upload(bigint),
  app_private.cabinet_doc_can_delete(text),
  app_private.cabinet_overview(bigint),
  app_private.cabinet_month(date, bigint),
  app_private.cabinet_docs(bigint),
  app_private.cabinet_staff_docs(bigint),
  app_private.cabinet_doc_save(jsonb),
  app_private.cabinet_doc_verify(jsonb),
  app_private.cabinet_doc_delete(bigint),
  app_private.cabinet_advances(bigint),
  app_private.cabinet_questions(bigint),
  app_private.cabinet_question_add(jsonb),
  app_private.cabinet_question_reply(jsonb),
  app_private.cabinet_inbox()
to authenticated;

revoke all on function
  public.cabinet_overview(bigint),
  public.cabinet_month(date, bigint),
  public.cabinet_docs(bigint),
  public.cabinet_staff_docs(bigint),
  public.cabinet_doc_save(jsonb),
  public.cabinet_doc_verify(jsonb),
  public.cabinet_doc_delete(bigint),
  public.cabinet_advances(bigint),
  public.cabinet_questions(bigint),
  public.cabinet_question_add(jsonb),
  public.cabinet_question_reply(jsonb),
  public.cabinet_inbox()
from public, anon;

grant execute on function
  public.cabinet_overview(bigint),
  public.cabinet_month(date, bigint),
  public.cabinet_docs(bigint),
  public.cabinet_staff_docs(bigint),
  public.cabinet_doc_save(jsonb),
  public.cabinet_doc_verify(jsonb),
  public.cabinet_doc_delete(bigint),
  public.cabinet_advances(bigint),
  public.cabinet_questions(bigint),
  public.cabinet_question_add(jsonb),
  public.cabinet_question_reply(jsonb),
  public.cabinet_inbox()
to authenticated;

commit;
