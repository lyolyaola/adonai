-- WORKDAY-001: «Фотография рабочего дня» сотрудников — активность на сайте + документы 1С по часам + минутный отчёт в конце дня + карточка сотрудника + расчёт и перенос премий в Зарплату.
begin;

-- Индекс по дате документов 1С для мгновенной почасовой выборки
create index if not exists onec_raw_doc_at_idx
  on public.onec_raw (doc_at)
  where kind = 'doc' and not removed;

-- 1. Связь логина 1С с сотрудником и пользователем сайта
create table if not exists public.employee_1c_links (
  onec_user_id text primary key,
  onec_user_name text not null default '',
  employee_id bigint references public.employees(id) on delete set null,
  user_id uuid references public.app_users(user_id) on delete set null,
  linked_by uuid,
  linked_at timestamptz not null default now()
);
create index if not exists employee_1c_links_emp on public.employee_1c_links (employee_id) where employee_id is not null;
create index if not exists employee_1c_links_usr on public.employee_1c_links (user_id) where user_id is not null;
alter table public.employee_1c_links enable row level security;
revoke all on public.employee_1c_links from public, anon, authenticated;

-- 2. Короткий минутный отчёт сотрудника в конце рабочего дня
create table if not exists public.workday_reports (
  id bigint generated always as identity primary key,
  day date not null,
  user_id uuid not null references public.app_users(user_id) on delete cascade,
  employee_id bigint references public.employees(id) on delete set null,
  done_text text not null check (length(btrim(done_text)) between 1 and 2000),
  next_text text not null default '' check (length(next_text) <= 1000),
  help_text text not null default '' check (length(help_text) <= 1000),
  mood text not null default 'ok' check (mood in ('great', 'ok', 'hard')),
  site_minutes int not null default 0,
  onec_docs int not null default 0,
  boss_note text not null default '' check (length(boss_note) <= 1000),
  boss_rating int check (boss_rating is null or boss_rating between 1 and 5),
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, day)
);
create index if not exists workday_reports_day on public.workday_reports (day desc);
create index if not exists workday_reports_emp on public.workday_reports (employee_id, day desc) where employee_id is not null;
alter table public.workday_reports enable row level security;
revoke all on public.workday_reports from public, anon, authenticated;

-- 3. Правила расчёта премий по показателям Фотографии дня
create table if not exists public.workday_bonus_rules (
  id int primary key default 1 check (id = 1),
  per_1c_doc numeric(10,2) not null default 0 check (per_1c_doc >= 0),
  per_report numeric(10,2) not null default 0 check (per_report >= 0),
  per_site_hour numeric(10,2) not null default 0 check (per_site_hour >= 0),
  discipline_bonus numeric(10,2) not null default 0 check (discipline_bonus >= 0),
  discipline_min_reports int not null default 15 check (discipline_min_reports between 1 and 31),
  updated_by uuid,
  updated_at timestamptz not null default now()
);
insert into public.workday_bonus_rules (id) values (1) on conflict (id) do nothing;
alter table public.workday_bonus_rules enable row level security;
revoke all on public.workday_bonus_rules from public, anon, authenticated;

-- 4. Журнал премий/начислений сотрудника (прозрачная связь с ведомостью Зарплаты)
create table if not exists public.employee_bonus_ledger (
  id bigint generated always as identity primary key,
  employee_id bigint not null references public.employees(id) on delete cascade,
  month date not null check (month = date_trunc('month', month)::date),
  kind text not null default 'workday' check (kind in ('workday', 'manual')),
  amount numeric(12,2) not null,
  basis jsonb not null default '{}'::jsonb,
  comment text not null default '' check (length(comment) <= 500),
  synced_to_payroll boolean not null default false,
  synced_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists emp_bonus_ledger_emp_mon on public.employee_bonus_ledger (employee_id, month desc, id desc);
alter table public.employee_bonus_ledger enable row level security;
revoke all on public.employee_bonus_ledger from public, anon, authenticated;

-- Автоматически переносим уже известные связки из app_private.onec_user_map и подбираем совпадения по ФИО
insert into public.employee_1c_links (onec_user_id, onec_user_name, employee_id, user_id)
select
  u.id,
  coalesce(u.data ->> 'Наименование', ''),
  coalesce(
    (select e.id from public.app_users au join public.employees e on e.person_id = au.person_id where au.user_id = m.user_id and e.fired_on is null order by e.id limit 1),
    (select e.id from public.employees e
     where e.fired_on is null
       and length(btrim(coalesce(u.data ->> 'Наименование', ''))) >= 4
       and (
         lower(translate(e.full_name, 'ёіїє', 'еиие')) = lower(translate(btrim(u.data ->> 'Наименование'), 'ёіїє', 'еиие'))
         or (
           array_length(regexp_split_to_array(btrim(u.data ->> 'Наименование'), '\s+'), 1) >= 2
           and lower(translate(e.full_name, 'ёіїє', 'еиие')) like '%' || lower(translate(split_part(btrim(u.data ->> 'Наименование'), ' ', 1), 'ёіїє', 'еиие')) || '%'
           and lower(translate(e.full_name, 'ёіїє', 'еиие')) like '%' || lower(translate(split_part(btrim(u.data ->> 'Наименование'), ' ', 2), 'ёіїє', 'еиие')) || '%'
         )
       )
     order by e.id limit 1)
  ),
  m.user_id
from public.onec_raw u
left join app_private.onec_user_map m on m.onec_user = u.id
where u.meta = 'Справочник.Пользователи'
  and coalesce(u.data ->> 'Наименование', '') <> ''
on conflict (onec_user_id) do update
  set onec_user_name = excluded.onec_user_name,
      employee_id = coalesce(public.employee_1c_links.employee_id, excluded.employee_id),
      user_id = coalesce(public.employee_1c_links.user_id, excluded.user_id);

-- Короткие русские названия видов документов 1С
create or replace function app_private.wd_doc_label(p_meta text) returns text language sql immutable set search_path to '' as $$
  select case p_meta
    when 'Документ.РеализацияТоваровУслуг' then 'Реализации'
    when 'Документ.ЗаказПокупателя' then 'Заказы'
    when 'Документ.СчетНаОплатуПокупателю' then 'Счета'
    when 'Документ.ТТН' then 'ТТН'
    when 'Документ.ВозвратТоваровОтПокупателя' then 'Возвраты'
    when 'Документ.ПриходныйКассовыйОрдер' then 'Касса (ПКО)'
    when 'Документ.РасходныйКассовыйОрдер' then 'Касса (РКО)'
    when 'Документ.ПоступлениеТоваровУслуг' then 'Поступления'
    when 'Документ.ПеремещениеТоваров' then 'Перемещения'
    when 'Документ.ЗаявкаНаРасходованиеСредств' then 'Заявки'
    when 'Документ.ПлатежноеПоручениеВходящее' then 'Банк (приход)'
    when 'Документ.ПлатежноеПоручениеИсходящее' then 'Банк (расход)'
    when 'Документ.НачислениеЗарплатыВРознице' then 'Зарплата'
    when 'Документ.АктСверкиВзаиморасчетов' then 'Сверки'
    when 'Документ.ИнвентаризацияТоваровНаСкладе' then 'Инвентаризации'
    when 'Документ.СписаниеТоваров' then 'Списания'
    else 'Прочее'
  end $$;

-- Проверка прав руководителя для Фотографии дня (владелец или доступ к разделу Зарплата)
create or replace function app_private.wd_can_manage() returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.is_owner() or app_private.is_boss() or app_private.has_section('salary') $$;

-- Разрешение текущего сотрудника по auth.uid()
create or replace function app_private.wd_my_employee_id() returns bigint language sql stable security definer set search_path to '' as $$
  select e.id
  from public.app_users u
  join public.employees e on e.person_id = u.person_id and u.person_id is not null
  where u.user_id = auth.uid()
  order by (e.fired_on is null) desc, e.id
  limit 1 $$;

-- ================== 1. ФОТОГРАФИЯ ДНЯ ЗА ДАТУ ==================
create or replace function public.workday_day(p jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare
  v_day date := coalesce(nullif(p ->> 'day', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  v_from timestamptz := (v_day::timestamp at time zone 'Europe/Kyiv');
  v_to timestamptz := ((v_day + 1)::timestamp at time zone 'Europe/Kyiv');
  v_rows jsonb;
  v_emps jsonb;
  v_unlinked jsonb;
begin
  perform app_private.sec_gate();
  if not app_private.wd_can_manage() then raise exception 'not_allowed' using errcode = '42501'; end if;

  with
  -- Пользователи сайта, сопоставленные со своими employee_id
  u_emp as (
    select u.user_id,
           coalesce(nullif(btrim(u.full_name), ''), 'Пользователь') as user_name,
           (select e.id from public.employees e where e.person_id = u.person_id and u.person_id is not null order by (e.fired_on is null) desc, e.id limit 1) as emp_id
    from public.app_users u
    where u.status = 'active'
  ),
  -- Документы 1С за этот день (Киев)
  d1c as (
    select
      split_part(d.data ->> 'Ответственный', ':', 2) as onec_uid,
      extract(hour from d.doc_at at time zone 'Europe/Kyiv')::int as hr,
      app_private.wd_doc_label(d.meta) as lbl,
      d.doc_at
    from public.onec_raw d
    where d.kind = 'doc'
      and not d.removed
      and d.doc_at >= v_from and d.doc_at < v_to
      and coalesce(d.data ->> 'Ответственный', '') <> ''
  ),
  d1c_agg as (
    select
      d.onec_uid,
      coalesce(l.onec_user_name, u1.data ->> 'Наименование', '1С') as onec_name,
      coalesce(l.employee_id, ue.emp_id) as emp_id,
      coalesce(l.user_id, (select ue2.user_id from u_emp ue2 where ue2.emp_id = l.employee_id limit 1)) as user_id,
      count(*)::int as docs_cnt,
      min(d.doc_at) as first_doc,
      max(d.doc_at) as last_doc
    from d1c d
    left join public.employee_1c_links l on l.onec_user_id = d.onec_uid
    left join u_emp ue on ue.user_id = l.user_id
    left join public.onec_raw u1 on u1.meta = 'Справочник.Пользователи' and u1.id = d.onec_uid
    group by 1, 2, 3, 4
  ),
  d1c_hrs as (
    select onec_uid, jsonb_object_agg(hr::text, cnt) as hours
    from (select onec_uid, hr, count(*)::int as cnt from d1c group by 1, 2) x
    group by 1
  ),
  d1c_types as (
    select onec_uid, jsonb_agg(jsonb_build_object('k', lbl, 'n', cnt) order by cnt desc) as types
    from (select onec_uid, lbl, count(*)::int as cnt from d1c group by 1, 2) x
    group by 1
  ),
  -- Активность на сайте за этот день
  site_act as (
    select
      ua.user_id,
      ue.emp_id,
      ue.user_name,
      ua.minutes,
      ua.first_at,
      ua.last_at,
      ua.routes
    from public.user_activity ua
    join u_emp ue on ue.user_id = ua.user_id
    where ua.day = v_day
  ),
  site_log as (
    select
      al.user_id,
      sum(cnt)::int as actions_cnt,
      jsonb_object_agg(hr::text, cnt) as site_hours
    from (
      select user_id, extract(hour from at at time zone 'Europe/Kyiv')::int as hr, count(*)::int as cnt
      from public.audit_log
      where user_id is not null and at >= v_from and at < v_to
      group by 1, 2
    ) al
    group by 1
  ),
  -- Дневные отчёты за этот день
  reps as (
    select r.*, ue.user_name, coalesce(r.employee_id, ue.emp_id) as emp_id_eff
    from public.workday_reports r
    join u_emp ue on ue.user_id = r.user_id
    where r.day = v_day
  ),
  -- Объединяем ключ персоны: 'e:' || emp_id, иначе 'u:' || user_id, иначе '1c:' || onec_uid
  keys as (
    select distinct
      case when emp_id is not null then 'e:' || emp_id
           when user_id is not null then 'u:' || user_id::text
           else '1c:' || onec_uid end as pkey,
      emp_id, user_id,
      case when emp_id is null and user_id is null then onec_uid else null end as solo_1c
    from d1c_agg
    union
    select distinct
      case when emp_id is not null then 'e:' || emp_id else 'u:' || user_id::text end,
      emp_id, user_id, null
    from site_act
    union
    select distinct
      case when emp_id_eff is not null then 'e:' || emp_id_eff else 'u:' || user_id::text end,
      emp_id_eff, user_id, null
    from reps
  ),
  merged as (
    select
      k.pkey,
      max(k.emp_id) as emp_id,
      (array_agg(k.user_id) filter (where k.user_id is not null))[1] as user_id,
      max(k.solo_1c) as solo_1c
    from keys k
    group by k.pkey
  ),
  people as (
    select
      m.pkey,
      m.emp_id,
      m.user_id,
      coalesce(e.full_name, ue.user_name, (select onec_name from d1c_agg d where d.onec_uid = m.solo_1c limit 1), 'Сотрудник') as full_name,
      coalesce(e.position, '') as position,
      coalesce((select sum(sa.minutes)::int from site_act sa where (m.emp_id is not null and sa.emp_id = m.emp_id) or (m.user_id is not null and sa.user_id = m.user_id)), 0) as site_minutes,
      (select min(sa.first_at) from site_act sa where (m.emp_id is not null and sa.emp_id = m.emp_id) or (m.user_id is not null and sa.user_id = m.user_id)) as site_first,
      (select max(sa.last_at) from site_act sa where (m.emp_id is not null and sa.emp_id = m.emp_id) or (m.user_id is not null and sa.user_id = m.user_id)) as site_last,
      coalesce((select sum(sl.actions_cnt)::int from site_log sl join u_emp ux on ux.user_id = sl.user_id where (m.emp_id is not null and ux.emp_id = m.emp_id) or (m.user_id is not null and sl.user_id = m.user_id)), 0) as site_actions,
      coalesce((select sl.site_hours from site_log sl where sl.user_id = m.user_id limit 1), '{}'::jsonb) as site_hours,
      coalesce((select sum(d.docs_cnt)::int from d1c_agg d where (m.emp_id is not null and d.emp_id = m.emp_id) or (m.user_id is not null and d.user_id = m.user_id) or (m.solo_1c is not null and d.onec_uid = m.solo_1c)), 0) as onec_docs,
      (select min(d.first_doc) from d1c_agg d where (m.emp_id is not null and d.emp_id = m.emp_id) or (m.user_id is not null and d.user_id = m.user_id) or (m.solo_1c is not null and d.onec_uid = m.solo_1c)) as onec_first,
      (select max(d.last_doc) from d1c_agg d where (m.emp_id is not null and d.emp_id = m.emp_id) or (m.user_id is not null and d.user_id = m.user_id) or (m.solo_1c is not null and d.onec_uid = m.solo_1c)) as onec_last,
      coalesce((
        select jsonb_agg(jsonb_build_object('id', d.onec_uid, 'name', d.onec_name, 'n', d.docs_cnt) order by d.docs_cnt desc)
        from d1c_agg d
        where (m.emp_id is not null and d.emp_id = m.emp_id) or (m.user_id is not null and d.user_id = m.user_id) or (m.solo_1c is not null and d.onec_uid = m.solo_1c)
      ), '[]'::jsonb) as onec_users,
      coalesce((
        select jsonb_object_agg(hr::text, cnt)
        from (
          select x.hr, count(*)::int as cnt
          from d1c x
          join d1c_agg d on d.onec_uid = x.onec_uid
          where (m.emp_id is not null and d.emp_id = m.emp_id) or (m.user_id is not null and d.user_id = m.user_id) or (m.solo_1c is not null and d.onec_uid = m.solo_1c)
          group by x.hr
        ) q
      ), '{}'::jsonb) as onec_hours,
      coalesce((
        select jsonb_agg(jsonb_build_object('k', lbl, 'n', cnt) order by cnt desc)
        from (
          select x.lbl, count(*)::int as cnt
          from d1c x
          join d1c_agg d on d.onec_uid = x.onec_uid
          where (m.emp_id is not null and d.emp_id = m.emp_id) or (m.user_id is not null and d.user_id = m.user_id) or (m.solo_1c is not null and d.onec_uid = m.solo_1c)
          group by x.lbl
        ) q
      ), '[]'::jsonb) as onec_types,
      (
        select jsonb_build_object(
          'id', r.id, 'done', r.done_text, 'next', r.next_text, 'help', r.help_text, 'mood', r.mood,
          'at', r.updated_at, 'boss_note', r.boss_note, 'boss_rating', r.boss_rating, 'reviewed_at', r.reviewed_at
        )
        from reps r
        where (m.emp_id is not null and r.emp_id_eff = m.emp_id) or (m.user_id is not null and r.user_id = m.user_id)
        order by r.updated_at desc limit 1
      ) as report
    from merged m
    left join public.employees e on e.id = m.emp_id
    left join u_emp ue on ue.user_id = m.user_id
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'key', pkey, 'emp_id', emp_id, 'user_id', user_id, 'name', full_name, 'position', position,
      'site_min', site_minutes, 'site_first', site_first, 'site_last', site_last, 'site_actions', site_actions, 'site_hours', site_hours,
      'onec_docs', onec_docs, 'onec_first', onec_first, 'onec_last', onec_last, 'onec_users', onec_users, 'onec_hours', onec_hours, 'onec_types', onec_types,
      'report', report
    ) order by (report is not null) desc, (onec_docs + site_minutes) desc, full_name
  ), '[]'::jsonb) into v_rows
  from people;

  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', full_name, 'pos', coalesce(position, '')) order by full_name), '[]'::jsonb)
    into v_emps from public.employees where fired_on is null;

  select coalesce(jsonb_agg(jsonb_build_object('id', onec_user_id, 'name', onec_user_name) order by onec_user_name), '[]'::jsonb)
    into v_unlinked from public.employee_1c_links where employee_id is null;

  return jsonb_build_object(
    'day', v_day,
    'rows', v_rows,
    'employees', v_emps,
    'unlinked_1c', v_unlinked
  );
end $$;

-- ================== 2. СВОДКА ЗА МЕСЯЦ И ПРЕМИИ В ЗАРПЛАТУ ==================
create or replace function public.workday_month(p jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare
  v_mon date := date_trunc('month', coalesce(nullif(p ->> 'month', '')::date, (now() at time zone 'Europe/Kyiv')::date))::date;
  v_from timestamptz := (v_mon::timestamp at time zone 'Europe/Kyiv');
  v_to timestamptz := ((v_mon + interval '1 month')::timestamp at time zone 'Europe/Kyiv');
  v_rules public.workday_bonus_rules;
  v_sheet record;
  v_rows jsonb;
  v_emps jsonb;
begin
  perform app_private.sec_gate();
  if not app_private.wd_can_manage() then raise exception 'not_allowed' using errcode = '42501'; end if;

  select * into v_rules from public.workday_bonus_rules where id = 1;
  select id, status into v_sheet from public.payroll_sheets where month = v_mon;

  with
  u_emp as (
    select u.user_id,
           coalesce(nullif(btrim(u.full_name), ''), 'Пользователь') as user_name,
           (select e.id from public.employees e where e.person_id = u.person_id and u.person_id is not null order by (e.fired_on is null) desc, e.id limit 1) as emp_id
    from public.app_users u where u.status = 'active'
  ),
  d1c as (
    select
      split_part(d.data ->> 'Ответственный', ':', 2) as onec_uid,
      (d.doc_at at time zone 'Europe/Kyiv')::date as dday
    from public.onec_raw d
    where d.kind = 'doc' and not d.removed
      and d.doc_at >= v_from and d.doc_at < v_to
      and coalesce(d.data ->> 'Ответственный', '') <> ''
  ),
  d1c_agg as (
    select
      d.onec_uid,
      coalesce(l.onec_user_name, u1.data ->> 'Наименование', '1С') as onec_name,
      coalesce(l.employee_id, ue.emp_id) as emp_id,
      coalesce(l.user_id, (select ue2.user_id from u_emp ue2 where ue2.emp_id = l.employee_id limit 1)) as user_id,
      count(*)::int as docs_cnt,
      count(distinct d.dday)::int as days_1c
    from d1c d
    left join public.employee_1c_links l on l.onec_user_id = d.onec_uid
    left join u_emp ue on ue.user_id = l.user_id
    left join public.onec_raw u1 on u1.meta = 'Справочник.Пользователи' and u1.id = d.onec_uid
    group by 1, 2, 3, 4
  ),
  site_agg as (
    select
      ua.user_id,
      ue.emp_id,
      ue.user_name,
      sum(ua.minutes)::int as site_min,
      count(distinct ua.day)::int as days_site
    from public.user_activity ua
    join u_emp ue on ue.user_id = ua.user_id
    where ua.day >= v_mon and ua.day < (v_mon + interval '1 month')::date
    group by 1, 2, 3
  ),
  rep_agg as (
    select
      r.user_id,
      coalesce(r.employee_id, ue.emp_id) as emp_id,
      count(*)::int as rep_cnt,
      round(avg(r.boss_rating), 1) as avg_rating
    from public.workday_reports r
    left join u_emp ue on ue.user_id = r.user_id
    where r.day >= v_mon and r.day < (v_mon + interval '1 month')::date
    group by 1, 2
  ),
  bon_by_emp as (
    select
      employee_id as emp_id,
      sum(amount)::numeric(12,2) as ledger_sum,
      jsonb_agg(jsonb_build_object('id', id, 'amount', amount, 'kind', kind, 'comment', comment, 'synced', synced_to_payroll, 'at', created_at) order by id desc) as items
    from public.employee_bonus_ledger
    where month = v_mon
    group by 1
  ),
  pay_by_emp as (
    select employee_id as emp_id, bonus
    from public.payroll_lines
    where sheet_id = v_sheet.id
  ),
  keys as (
    select distinct
      case when emp_id is not null then 'e:' || emp_id when user_id is not null then 'u:' || user_id::text else '1c:' || onec_uid end as pkey,
      emp_id, user_id, case when emp_id is null and user_id is null then onec_uid else null end as solo_1c
    from d1c_agg
    union
    select distinct case when emp_id is not null then 'e:' || emp_id else 'u:' || user_id::text end, emp_id, user_id, null from site_agg
    union
    select distinct case when emp_id is not null then 'e:' || emp_id else 'u:' || user_id::text end, emp_id, user_id, null from rep_agg
    union
    select distinct 'e:' || emp_id, emp_id, null::uuid, null from bon_by_emp
    union
    select distinct 'e:' || emp_id, emp_id, null::uuid, null from pay_by_emp where bonus > 0
  ),
  merged as (
    select pkey, max(emp_id) as emp_id, (array_agg(user_id) filter (where user_id is not null))[1] as user_id, max(solo_1c) as solo_1c
    from keys group by pkey
  ),
  base as (
    select
      m.pkey,
      m.emp_id,
      m.user_id,
      m.solo_1c,
      coalesce(e.full_name, ue.user_name, (select onec_name from d1c_agg d where d.onec_uid = m.solo_1c limit 1), 'Сотрудник') as full_name,
      coalesce(e.position, '') as position,
      coalesce((select sum(d.docs_cnt)::int from d1c_agg d where (m.emp_id is not null and d.emp_id = m.emp_id) or (m.user_id is not null and d.user_id = m.user_id) or (m.solo_1c is not null and d.onec_uid = m.solo_1c)), 0) as onec_docs,
      coalesce((select max(d.days_1c)::int from d1c_agg d where (m.emp_id is not null and d.emp_id = m.emp_id) or (m.user_id is not null and d.user_id = m.user_id) or (m.solo_1c is not null and d.onec_uid = m.solo_1c)), 0) as days_1c,
      coalesce((select array_agg(distinct d.onec_name) from d1c_agg d where (m.emp_id is not null and d.emp_id = m.emp_id) or (m.user_id is not null and d.user_id = m.user_id) or (m.solo_1c is not null and d.onec_uid = m.solo_1c)), '{}'::text[]) as onec_names,
      coalesce((select sum(s.site_min)::int from site_agg s where (m.emp_id is not null and s.emp_id = m.emp_id) or (m.user_id is not null and s.user_id = m.user_id)), 0) as site_min,
      coalesce((select max(s.days_site)::int from site_agg s where (m.emp_id is not null and s.emp_id = m.emp_id) or (m.user_id is not null and s.user_id = m.user_id)), 0) as days_site,
      coalesce((select sum(r.rep_cnt)::int from rep_agg r where (m.emp_id is not null and r.emp_id = m.emp_id) or (m.user_id is not null and r.user_id = m.user_id)), 0) as reports_cnt,
      (select round(avg(r.avg_rating), 1) from rep_agg r where (m.emp_id is not null and r.emp_id = m.emp_id) or (m.user_id is not null and r.user_id = m.user_id)) as avg_rating,
      coalesce(b.ledger_sum, 0) as ledger_bonus,
      coalesce(b.items, '[]'::jsonb) as bonus_items,
      coalesce(pl.bonus, 0) as payroll_bonus
    from merged m
    left join public.employees e on e.id = m.emp_id
    left join u_emp ue on ue.user_id = m.user_id
    left join bon_by_emp b on b.emp_id = m.emp_id
    left join pay_by_emp pl on pl.emp_id = m.emp_id
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'key', pkey, 'emp_id', emp_id, 'user_id', user_id, 'solo_1c', solo_1c, 'name', full_name, 'position', position,
      'onec_docs', onec_docs, 'days_1c', days_1c, 'onec_names', onec_names,
      'site_min', site_min, 'days_site', days_site,
      'reports_cnt', reports_cnt, 'avg_rating', avg_rating,
      'calc_bonus', round(onec_docs * v_rules.per_1c_doc + reports_cnt * v_rules.per_report + (site_min / 60.0) * v_rules.per_site_hour + case when reports_cnt >= v_rules.discipline_min_reports then v_rules.discipline_bonus else 0 end, 2),
      'ledger_bonus', ledger_bonus, 'bonus_items', bonus_items, 'payroll_bonus', payroll_bonus
    ) order by (onec_docs + site_min + reports_cnt * 10 + payroll_bonus) desc, full_name
  ), '[]'::jsonb) into v_rows
  from base;

  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', full_name, 'pos', coalesce(position, '')) order by full_name), '[]'::jsonb)
    into v_emps from public.employees where fired_on is null;

  return jsonb_build_object(
    'month', v_mon,
    'sheet', case when v_sheet.id is not null then jsonb_build_object('id', v_sheet.id, 'status', v_sheet.status) else null end,
    'rules', jsonb_build_object(
      'per_1c_doc', v_rules.per_1c_doc, 'per_report', v_rules.per_report,
      'per_site_hour', v_rules.per_site_hour, 'discipline_bonus', v_rules.discipline_bonus,
      'discipline_min_reports', v_rules.discipline_min_reports
    ),
    'rows', v_rows,
    'employees', v_emps
  );
end $$;

-- ================== 3. БЛОК ДЛЯ КАРТОЧКИ СОТРУДНИКА ==================
create or replace function public.workday_employee_card(p jsonb) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare
  v_emp bigint := (p ->> 'employee_id')::bigint;
  v_day date := coalesce(nullif(p ->> 'day', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  v_mon date := date_trunc('month', coalesce(nullif(p ->> 'month', '')::date, v_day))::date;
  v_dfrom timestamptz := (v_day::timestamp at time zone 'Europe/Kyiv');
  v_dto timestamptz := ((v_day + 1)::timestamp at time zone 'Europe/Kyiv');
  v_mfrom timestamptz := (v_mon::timestamp at time zone 'Europe/Kyiv');
  v_mto timestamptz := ((v_mon + interval '1 month')::timestamp at time zone 'Europe/Kyiv');
  v_uid uuid;
  v_1c_ids text[];
  v_sheet_id bigint;
  v_sheet_status text;
  v_pay_bonus numeric := 0;
  v_rules public.workday_bonus_rules;
  v_m_docs int := 0;
  v_m_min int := 0;
  v_m_reps int := 0;
  v_calc numeric := 0;
begin
  perform app_private.sec_gate();
  if not app_private.wd_can_manage() then raise exception 'not_allowed' using errcode = '42501'; end if;
  if v_emp is null then return null; end if;

  select * into v_rules from public.workday_bonus_rules where id = 1;
  select u.user_id into v_uid from public.employees e join public.app_users u on u.person_id = e.person_id where e.id = v_emp and e.person_id is not null limit 1;
  select coalesce(array_agg(onec_user_id), '{}') into v_1c_ids from public.employee_1c_links where employee_id = v_emp;
  select id, status into v_sheet_id, v_sheet_status from public.payroll_sheets where month = v_mon;
  if v_sheet_id is not null then
    select coalesce(bonus, 0) into v_pay_bonus from public.payroll_lines where sheet_id = v_sheet_id and employee_id = v_emp;
  end if;

  if coalesce(array_length(v_1c_ids, 1), 0) > 0 then
    select count(*)::int into v_m_docs from public.onec_raw d
     where d.kind = 'doc' and not d.removed and d.doc_at >= v_mfrom and d.doc_at < v_mto
       and split_part(d.data ->> 'Ответственный', ':', 2) = any(v_1c_ids);
  end if;
  if v_uid is not null then
    select coalesce(sum(minutes), 0)::int into v_m_min from public.user_activity
     where user_id = v_uid and day >= v_mon and day < (v_mon + interval '1 month')::date;
  end if;
  select count(*)::int into v_m_reps from public.workday_reports
   where (employee_id = v_emp or (v_uid is not null and user_id = v_uid))
     and day >= v_mon and day < (v_mon + interval '1 month')::date;

  v_calc := round(
    v_m_docs * v_rules.per_1c_doc + v_m_reps * v_rules.per_report + (v_m_min / 60.0) * v_rules.per_site_hour
    + case when v_m_reps >= v_rules.discipline_min_reports then v_rules.discipline_bonus else 0 end
  , 2);

  return jsonb_build_object(
    'employee_id', v_emp,
    'day', v_day,
    'month', v_mon,
    'has_login', v_uid is not null,
    'onec_links', coalesce((select jsonb_agg(jsonb_build_object('id', onec_user_id, 'name', onec_user_name) order by onec_user_name) from public.employee_1c_links where employee_id = v_emp), '[]'::jsonb),
    'unlinked_1c', coalesce((select jsonb_agg(jsonb_build_object('id', onec_user_id, 'name', onec_user_name) order by onec_user_name) from public.employee_1c_links where employee_id is null), '[]'::jsonb),
    'month_stats', jsonb_build_object(
      'onec_docs', v_m_docs, 'site_min', v_m_min, 'reports_cnt', v_m_reps,
      'calc_bonus', v_calc, 'payroll_bonus', coalesce(v_pay_bonus, 0), 'sheet_status', v_sheet_status
    ),
    'day_hours', coalesce((
      select jsonb_object_agg(hr::text, cnt)
      from (
        select extract(hour from d.doc_at at time zone 'Europe/Kyiv')::int as hr, count(*)::int as cnt
        from public.onec_raw d
        where d.kind = 'doc' and not d.removed and d.doc_at >= v_dfrom and d.doc_at < v_dto
          and coalesce(array_length(v_1c_ids, 1), 0) > 0
          and split_part(d.data ->> 'Ответственный', ':', 2) = any(v_1c_ids)
        group by 1
      ) x
    ), '{}'::jsonb),
    'reports', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'day', r.day, 'done', r.done_text, 'next', r.next_text, 'help', r.help_text, 'mood', r.mood, 'boss_note', r.boss_note, 'boss_rating', r.boss_rating) order by r.day desc)
      from (select * from public.workday_reports where employee_id = v_emp or (v_uid is not null and user_id = v_uid) order by day desc limit 10) r
    ), '[]'::jsonb),
    'bonuses', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'amount', amount, 'kind', kind, 'comment', comment, 'synced', synced_to_payroll, 'at', created_at) order by id desc)
      from public.employee_bonus_ledger where employee_id = v_emp and month = v_mon
    ), '[]'::jsonb)
  );
end $$;

-- ================== 4. МОЙ ДЕНЬ ДЛЯ ЛИЧНОГО КАБИНЕТА СОТРУДНИКА ==================
create or replace function public.workday_my_day(p jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare
  v_uid uuid := auth.uid();
  v_emp bigint := app_private.wd_my_employee_id();
  v_day date := coalesce(nullif(p ->> 'day', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  v_mon date := date_trunc('month', v_day)::date;
  v_dfrom timestamptz := (v_day::timestamp at time zone 'Europe/Kyiv');
  v_dto timestamptz := ((v_day + 1)::timestamp at time zone 'Europe/Kyiv');
  v_1c_ids text[];
  v_site_min int := 0;
  v_site_first timestamptz;
  v_site_last timestamptz;
  v_site_acts int := 0;
  v_onec_cnt int := 0;
  v_onec_hrs jsonb := '{}'::jsonb;
  v_pay_bonus numeric := 0;
begin
  perform app_private.sec_gate();
  if v_uid is null then raise exception 'not_allowed' using errcode = '42501'; end if;

  select coalesce(array_agg(onec_user_id), '{}') into v_1c_ids
    from public.employee_1c_links
   where user_id = v_uid or (v_emp is not null and employee_id = v_emp);

  select coalesce(minutes, 0), first_at, last_at into v_site_min, v_site_first, v_site_last
    from public.user_activity where user_id = v_uid and day = v_day;

  select count(*)::int into v_site_acts from public.audit_log
   where user_id = v_uid and at >= v_dfrom and at < v_dto;

  if coalesce(array_length(v_1c_ids, 1), 0) > 0 then
    select count(*)::int into v_onec_cnt from public.onec_raw d
     where d.kind = 'doc' and not d.removed and d.doc_at >= v_dfrom and d.doc_at < v_dto
       and split_part(d.data ->> 'Ответственный', ':', 2) = any(v_1c_ids);
    select coalesce(jsonb_object_agg(hr::text, cnt), '{}'::jsonb) into v_onec_hrs
      from (
        select extract(hour from d.doc_at at time zone 'Europe/Kyiv')::int as hr, count(*)::int as cnt
        from public.onec_raw d
        where d.kind = 'doc' and not d.removed and d.doc_at >= v_dfrom and d.doc_at < v_dto
          and split_part(d.data ->> 'Ответственный', ':', 2) = any(v_1c_ids)
        group by 1
      ) x;
  end if;

  if v_emp is not null then
    select coalesce(pl.bonus, 0) into v_pay_bonus
      from public.payroll_sheets ps
      join public.payroll_lines pl on pl.sheet_id = ps.id and pl.employee_id = v_emp
     where ps.month = v_mon;
  end if;

  return jsonb_build_object(
    'day', v_day,
    'month', v_mon,
    'employee_id', v_emp,
    'today', jsonb_build_object(
      'site_min', coalesce(v_site_min, 0), 'site_first', v_site_first, 'site_last', v_site_last,
      'site_actions', coalesce(v_site_acts, 0), 'onec_docs', coalesce(v_onec_cnt, 0), 'onec_hours', v_onec_hrs
    ),
    'report', (
      select jsonb_build_object('id', id, 'day', day, 'done', done_text, 'next', next_text, 'help', help_text, 'mood', mood, 'at', updated_at, 'boss_note', boss_note, 'boss_rating', boss_rating)
      from public.workday_reports where user_id = v_uid and day = v_day
    ),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'day', day, 'done', done_text, 'next', next_text, 'help', help_text, 'mood', mood, 'site_min', site_minutes, 'onec_docs', onec_docs, 'boss_note', boss_note, 'boss_rating', boss_rating) order by day desc)
      from (select * from public.workday_reports where user_id = v_uid order by day desc limit 14) r
    ), '[]'::jsonb),
    'payroll_bonus', coalesce(v_pay_bonus, 0),
    'bonuses', case when v_emp is null then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'amount', amount, 'kind', kind, 'comment', comment, 'synced', synced_to_payroll, 'at', created_at) order by id desc)
      from public.employee_bonus_ledger where employee_id = v_emp and month = v_mon
    ), '[]'::jsonb) end
  );
end $$;

-- Сохранение минутного отчёта сотрудника (дополняется и редактируется за свой день)
create or replace function public.workday_report_save(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  v_uid uuid := auth.uid();
  v_emp bigint := app_private.wd_my_employee_id();
  v_day date := coalesce(nullif(p ->> 'day', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  v_done text := btrim(coalesce(p ->> 'done', ''));
  v_next text := btrim(coalesce(p ->> 'next', ''));
  v_help text := btrim(coalesce(p ->> 'help', ''));
  v_mood text := coalesce(nullif(p ->> 'mood', ''), 'ok');
  v_site_min int := 0;
  v_onec_cnt int := 0;
  v_1c_ids text[];
  v_who text;
begin
  perform app_private.sec_gate();
  if v_uid is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  if length(v_done) < 2 then raise exception 'short_done'; end if;
  if v_mood not in ('great', 'ok', 'hard') then v_mood := 'ok'; end if;
  if v_day > (now() at time zone 'Europe/Kyiv')::date + 1 or v_day < (now() at time zone 'Europe/Kyiv')::date - 7 then
    raise exception 'bad_day';
  end if;

  select coalesce(minutes, 0) into v_site_min from public.user_activity where user_id = v_uid and day = v_day;
  select coalesce(array_agg(onec_user_id), '{}') into v_1c_ids from public.employee_1c_links where user_id = v_uid or (v_emp is not null and employee_id = v_emp);
  if coalesce(array_length(v_1c_ids, 1), 0) > 0 then
    select count(*)::int into v_onec_cnt from public.onec_raw d
     where d.kind = 'doc' and not d.removed
       and d.doc_at >= (v_day::timestamp at time zone 'Europe/Kyiv')
       and d.doc_at < ((v_day + 1)::timestamp at time zone 'Europe/Kyiv')
       and split_part(d.data ->> 'Ответственный', ':', 2) = any(v_1c_ids);
  end if;

  insert into public.workday_reports (day, user_id, employee_id, done_text, next_text, help_text, mood, site_minutes, onec_docs)
  values (v_day, v_uid, v_emp, left(v_done, 2000), left(v_next, 1000), left(v_help, 1000), v_mood, coalesce(v_site_min, 0), coalesce(v_onec_cnt, 0))
  on conflict (user_id, day) do update
    set employee_id = coalesce(excluded.employee_id, public.workday_reports.employee_id),
        done_text = excluded.done_text,
        next_text = excluded.next_text,
        help_text = excluded.help_text,
        mood = excluded.mood,
        site_minutes = greatest(public.workday_reports.site_minutes, excluded.site_minutes),
        onec_docs = greatest(public.workday_reports.onec_docs, excluded.onec_docs),
        updated_at = now();

  select coalesce(nullif(btrim(full_name), ''), 'Сотрудник') into v_who from public.app_users where user_id = v_uid;
  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
  values (v_uid, v_who, 'workday', 'workday_reports', v_day::text, 'report', left(v_done, 160));

  return public.workday_my_day(jsonb_build_object('day', v_day));
end $$;

-- ================== 5. УПРАВЛЕНИЕ: ПРИВЯЗКА 1С / ПОЛЬЗОВАТЕЛЯ САЙТА, ОЦЕНКА ОТЧЁТА, ПРАВИЛА И ПРЕМИИ В ЗП ==================
create or replace function public.workday_link_1c(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  v_1c text := btrim(coalesce(p ->> 'onec_user_id', ''));
  v_emp bigint := nullif(p ->> 'employee_id', '')::bigint;
  v_target_uid uuid := nullif(p ->> 'user_id', '')::uuid;
  v_uid uuid;
  v_pid bigint;
  v_name text;
begin
  perform app_private.sec_gate();
  if not app_private.wd_can_manage() then raise exception 'not_allowed' using errcode = '42501'; end if;

  -- Вариант А: привязать пользователя сайта (user_id) к сотруднику (employee_id) через person_id
  if v_target_uid is not null and v_emp is not null then
    select person_id into v_pid from public.employees where id = v_emp;
    if v_pid is null then
      insert into public.persons (full_name) select full_name from public.employees where id = v_emp returning id into v_pid;
      update public.employees set person_id = v_pid where id = v_emp;
    end if;
    update public.app_users set person_id = v_pid where user_id = v_target_uid;
    update public.workday_reports set employee_id = v_emp where user_id = v_target_uid and employee_id is null;
  end if;

  -- Вариант Б: привязать логин 1С к сотруднику
  if v_1c <> '' then
    if v_emp is not null then
      select u.user_id into v_uid from public.employees e join public.app_users u on u.person_id = e.person_id where e.id = v_emp and e.person_id is not null limit 1;
    end if;
    select coalesce(data ->> 'Наименование', '') into v_name from public.onec_raw where meta = 'Справочник.Пользователи' and id = v_1c;

    insert into public.employee_1c_links (onec_user_id, onec_user_name, employee_id, user_id, linked_by, linked_at)
    values (v_1c, coalesce(nullif(v_name, ''), v_1c), v_emp, coalesce(v_uid, v_target_uid), auth.uid(), now())
    on conflict (onec_user_id) do update
      set employee_id = excluded.employee_id,
          user_id = excluded.user_id,
          linked_by = auth.uid(),
          linked_at = now();
  end if;

  return jsonb_build_object('ok', true);
end $$;

create or replace function public.workday_report_review(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  v_id bigint := (p ->> 'id')::bigint;
  v_note text := btrim(coalesce(p ->> 'boss_note', ''));
  v_rat int := nullif(p ->> 'boss_rating', '')::int;
begin
  perform app_private.sec_gate();
  if not app_private.wd_can_manage() then raise exception 'not_allowed' using errcode = '42501'; end if;
  if v_id is null then raise exception 'bad_id'; end if;
  if v_rat is not null and (v_rat < 1 or v_rat > 5) then raise exception 'bad_rating'; end if;

  update public.workday_reports
     set boss_note = left(v_note, 1000),
         boss_rating = v_rat,
         reviewed_by = auth.uid(),
         reviewed_at = now()
   where id = v_id;

  return jsonb_build_object('ok', true);
end $$;

create or replace function public.workday_rules_save(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
begin
  perform app_private.sec_gate();
  if not app_private.wd_can_manage() then raise exception 'not_allowed' using errcode = '42501'; end if;

  update public.workday_bonus_rules
     set per_1c_doc = greatest(0, coalesce((p ->> 'per_1c_doc')::numeric, per_1c_doc)),
         per_report = greatest(0, coalesce((p ->> 'per_report')::numeric, per_report)),
         per_site_hour = greatest(0, coalesce((p ->> 'per_site_hour')::numeric, per_site_hour)),
         discipline_bonus = greatest(0, coalesce((p ->> 'discipline_bonus')::numeric, discipline_bonus)),
         discipline_min_reports = least(31, greatest(1, coalesce((p ->> 'discipline_min_reports')::int, discipline_min_reports))),
         updated_by = auth.uid(),
         updated_at = now()
   where id = 1;

  return jsonb_build_object('ok', true);
end $$;

-- Начислить премию (или перенести рассчитанную премию) прямо в ведомость Зарплаты за месяц
create or replace function public.workday_bonus_apply(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  v_emp bigint := (p ->> 'employee_id')::bigint;
  v_mon date := date_trunc('month', coalesce(nullif(p ->> 'month', '')::date, (now() at time zone 'Europe/Kyiv')::date))::date;
  v_amt numeric(12,2) := round(coalesce((p ->> 'amount')::numeric, 0), 2);
  v_mode text := coalesce(nullif(p ->> 'mode', ''), 'add'); -- 'add' (прибавить к премии в ЗП) или 'set' (установить итог премии)
  v_comment text := left(btrim(coalesce(p ->> 'comment', '')), 500);
  v_kind text := case when (p ->> 'kind') = 'manual' then 'manual' else 'workday' end;
  v_basis jsonb := coalesce(p -> 'basis', '{}'::jsonb);
  v_sheet_id bigint;
  v_sheet_st text;
  v_synced boolean := false;
  v_new_bonus numeric(12,2) := 0;
  v_who text;
begin
  perform app_private.sec_gate();
  if not app_private.wd_can_manage() then raise exception 'not_allowed' using errcode = '42501'; end if;
  if v_emp is null or not exists (select 1 from public.employees where id = v_emp) then raise exception 'bad_emp'; end if;
  if v_amt = 0 and v_mode = 'add' then raise exception 'zero_amount'; end if;

  select id, status into v_sheet_id, v_sheet_st from public.payroll_sheets where month = v_mon for update;
  if v_sheet_id is null then
    insert into public.payroll_sheets (month, status) values (v_mon, 'draft') returning id, status into v_sheet_id, v_sheet_st;
  end if;

  if v_sheet_st = 'draft' then
    if v_mode = 'set' then
      v_new_bonus := greatest(0, v_amt);
      insert into public.payroll_lines (sheet_id, employee_id, bonus)
      values (v_sheet_id, v_emp, v_new_bonus)
      on conflict (sheet_id, employee_id) do update set bonus = v_new_bonus;
    else
      insert into public.payroll_lines (sheet_id, employee_id, bonus)
      values (v_sheet_id, v_emp, greatest(0, v_amt))
      on conflict (sheet_id, employee_id) do update set bonus = greatest(0, public.payroll_lines.bonus + v_amt)
      returning bonus into v_new_bonus;
    end if;
    v_synced := true;
  end if;

  insert into public.employee_bonus_ledger (employee_id, month, kind, amount, basis, comment, synced_to_payroll, synced_at, created_by)
  values (v_emp, v_mon, v_kind, v_amt, v_basis, coalesce(nullif(v_comment, ''), 'Премия по Фотографии дня'), v_synced, case when v_synced then now() else null end, auth.uid());

  select coalesce(nullif(btrim(full_name), ''), 'Руководитель') into v_who from public.app_users where user_id = auth.uid();
  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
  values (auth.uid(), v_who, 'salary', 'payroll_lines', v_emp::text, 'bonus',
    left(to_char(v_mon, 'YYYY-MM') || ': ' || v_amt || ' ₴' || case when v_comment <> '' then ' · ' || v_comment else '' end, 200));

  return jsonb_build_object('ok', true, 'synced', v_synced, 'sheet_status', v_sheet_st, 'payroll_bonus', v_new_bonus);
end $$;

revoke all on function app_private.wd_doc_label(text), app_private.wd_can_manage(), app_private.wd_my_employee_id() from public, anon, authenticated;
revoke all on function public.workday_day(jsonb), public.workday_month(jsonb), public.workday_employee_card(jsonb), public.workday_my_day(jsonb), public.workday_report_save(jsonb), public.workday_link_1c(jsonb), public.workday_report_review(jsonb), public.workday_rules_save(jsonb), public.workday_bonus_apply(jsonb) from public, anon, authenticated;
grant execute on function public.workday_day(jsonb), public.workday_month(jsonb), public.workday_employee_card(jsonb), public.workday_my_day(jsonb), public.workday_report_save(jsonb), public.workday_link_1c(jsonb), public.workday_report_review(jsonb), public.workday_rules_save(jsonb), public.workday_bonus_apply(jsonb) to authenticated;

commit;
