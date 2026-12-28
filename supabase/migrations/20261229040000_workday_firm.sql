-- WORKDAY-FIRM: «Кто сколько работает» → «Подразделения»: все люди фирмы, а не только пользователи сайта. Сколько людей, сколько отработано, чем заняты и где.
-- Источники, ничего нового ни за кем не записывается:
--   завод — Табель сайта (public.timesheet, день и ночь); офис, розница, сбыт, транспорт — таблица табеля, перенесённая в app_private.staff_sheet;
--   продавцы точек — документы 1С «Начисление зарплаты в рознице»: дни на точке. Суммы из них не читаются и не отдаются.
-- Часы, смены и дни — разные единицы и друг в друга не пересчитываются. Видит тот, кому открыты и «Фотография дня», и «Зарплата».
begin;

create table if not exists app_private.staff_sheet (
  month date not null check (month = date_trunc('month', month)::date),
  line int not null,
  place text not null default '',
  dept text not null default 'other' check (dept in ('admin', 'accounting', 'retail', 'sales', 'transport', 'other')),
  full_name text not null,
  position text not null default '',
  unit text not null check (unit in ('h', 'shift', 'none')),      -- часы, смены или «ставка» без отметок
  marks numeric[] not null default '{}',                            -- по дням месяца, пусто = отметки нет
  employee_id bigint references public.employees(id) on delete set null,
  read_at timestamptz not null default now(),
  primary key (month, line)
);
alter table app_private.staff_sheet enable row level security;
revoke all on app_private.staff_sheet from public, anon, authenticated;

create or replace function app_private.firm_name_key(s text) returns text language sql immutable set search_path to '' as $$
  select app_private.name_key(translate(s, '`’‘ʼ', '''''''''')) $$;

-- Перенос одного месяца таблицы целиком: {month, read_at, rows: [[место, отдел, ФИО, должность, единица, отметки, id карточки?], …]}.
-- Отметки строкой, один знак на день: «.» нет, 0–9, A = 10 … Z = 35, «½» = 0,5.
create or replace function app_private.staff_sheet_put(p jsonb) returns int language plpgsql set search_path to '' as $$
declare v_month date := (p ->> 'month')::date; n int;
begin
  delete from app_private.staff_sheet where month = v_month;
  insert into app_private.staff_sheet(month, line, place, dept, full_name, position, unit, marks, employee_id, read_at)
  select v_month, t.ord::int, btrim(t.r ->> 0), t.r ->> 1, btrim(t.r ->> 2), btrim(t.r ->> 3), t.r ->> 4,
         case when t.r ->> 4 = 'none' then '{}'::numeric[] else (
           select array_agg(case when c = '.' then null when c = '½' then 0.5 when c ~ '[0-9]' then c::numeric else ascii(c) - 55 end order by i)
           from regexp_split_to_table(t.r ->> 5, '') with ordinality x(c, i)) end,
         coalesce((t.r ->> 6)::bigint, (select min(e.id) from public.employees e where app_private.firm_name_key(e.full_name) = app_private.firm_name_key(t.r ->> 2) having count(*) = 1)),
         coalesce((p ->> 'read_at')::timestamptz, now())
  from jsonb_array_elements(p -> 'rows') with ordinality t(r, ord);
  get diagnostics n = row_count; return n;
end $$;

-- Кто, где и сколько по дням за [p_from, p_to). d пусто — человек стоит в таблице месяца: none = отметок у него не ведут («ставка»), wait = ведут, цифры в других строках
create or replace function app_private.firm_facts(p_from date, p_to date)
returns table(dept text, pkey text, emp_id bigint, name text, job text, place text, area text, unit text, d date, v numeric)
language sql stable set search_path to '' as $$
  with sh as (
    select s.*, coalesce('e:' || s.employee_id, 'n:' || app_private.firm_name_key(s.full_name)) as pkey, coalesce(e.full_name, s.full_name) as nm
    from app_private.staff_sheet s left join public.employees e on e.id = s.employee_id
    where s.month >= date_trunc('month', p_from)::date and s.month < p_to
  ),
  -- ключ имени считается один раз на карточку и один раз на продавца, а не на каждую пару
  ek as materialized (select app_private.firm_name_key(e.full_name) as key, min(e.id) as id, min(e.full_name) as full_name from public.employees e group by 1 having count(*) = 1),
  k as materialized (
    select split_part(r.data ->> 'Сотрудник', ':', 2) as who, split_part(r.data ->> 'Склад', ':', 2) as wh, (r.data ->> 'ДатаНачала')::timestamp::date as d0, (r.data ->> 'ДатаОкончания')::timestamp::date as d1
    from public.onec_raw r
    where r.meta = 'Документ.НачислениеЗарплатыВРознице' and r.kind = 'doc' and not r.removed and r.data ->> 'Проведен' = 'true'
      and r.doc_at >= p_from - 7 and r.doc_at < p_to + 45 and coalesce(r.data ->> 'Склад', '') <> ''),
  kf as materialized (select f.id, f.data ->> 'Наименование' as name, app_private.firm_name_key(f.data ->> 'Наименование') as key from public.onec_raw f
    where f.meta = 'Справочник.ФизическиеЛица' and f.id in (select x.who from k x))
  select case when e.in_timesheet then 'plant' else coalesce((select min(s.dept) from sh s where s.employee_id = e.id), 'other') end,
         'e:' || e.id, e.id, e.full_name, coalesce(e.position, ''), '', '', 'h', t.day, coalesce(t.hours, 0) + coalesce(t.night, 0)
  from public.timesheet t join public.employees e on e.id = t.employee_id
  where t.day >= p_from and t.day < p_to and coalesce(t.hours, 0) + coalesce(t.night, 0) > 0
  union all
  select s.dept, s.pkey, s.employee_id, s.nm, s.position, s.place, '', s.unit, s.month + i - 1, s.marks[i]
  from sh s cross join lateral generate_subscripts(s.marks, 1) i
  where s.unit <> 'none' and s.marks[i] > 0 and s.month + i - 1 >= p_from and s.month + i - 1 < p_to
  union all
  select s.dept, s.pkey, s.employee_id, s.nm, s.position, s.place, '', case s.unit when 'none' then 'none' else 'wait' end, null, null from sh s
  union all
  select 'shops', coalesce('e:' || e.id, 'n:' || f.key), e.id, coalesce(e.full_name, f.name, '—'), 'Продавец',
         coalesce(w.data ->> 'Наименование', ''), coalesce(a.data ->> 'Наименование', ''), 'day', g::date, 1
  from k join kf f on f.id = k.who
  left join public.onec_raw w on w.meta = 'Справочник.Склады' and w.id = k.wh
  left join public.onec_raw a on a.meta = 'Справочник.Склады' and a.id = split_part(w.data ->> 'Родитель', ':', 2)
  left join ek e on e.key = f.key
  cross join lateral generate_series(greatest(k.d0, p_from)::timestamp, least(k.d1, p_to - 1)::timestamp, interval '1 day') g
  where k.d1 >= k.d0 and k.d1 - k.d0 <= 45 and k.d1 >= p_from and k.d0 < p_to
$$;
revoke all on function app_private.firm_name_key(text), app_private.staff_sheet_put(jsonb), app_private.firm_facts(date, date) from public, anon, authenticated;

create or replace function public.workday_firm(p jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare
  v_today date := (now() at time zone 'Europe/Kyiv')::date;
  v_kind text := coalesce(nullif(p ->> 'period', ''), 'month');
  v_day date := coalesce(nullif(p ->> 'day', '')::date, v_today);
  v_d0 date; v_d1 date;               -- [v_d0, v_d1)
  v_depts jsonb; v_total int; v_prev jsonb := '[]';
begin
  perform app_private.sec_gate();
  if not app_private.wd_can_manage() or not (app_private.is_owner() or app_private.has_section('salary')) then raise exception 'not_allowed' using errcode = '42501'; end if;
  if v_kind not in ('day', 'week', 'month') then raise exception 'bad_period' using errcode = '22023'; end if;
  v_d0 := case v_kind when 'day' then v_day when 'week' then date_trunc('week', v_day)::date else date_trunc('month', v_day)::date end;
  v_d1 := case v_kind when 'day' then v_day + 1 when 'week' then v_d0 + 7 else (v_d0 + interval '1 month')::date end;

  with f as materialized (select * from app_private.firm_facts(v_d0, v_d1)),
  -- две должности или две точки в один день у одного человека — один день, берём большее, а не сумму
  pd as (select x.dept, x.pkey, x.unit, x.d, max(x.v) as v from f x where x.d is not null group by 1, 2, 3, 4),
  pw as (select x.dept, x.pkey, sum(x.v) filter (where x.unit = 'h') as h, sum(x.v) filter (where x.unit in ('shift', 'day')) as sh, count(distinct x.d)::int as days, max(x.d) as last_d from pd x group by 1, 2),
  ppl as (
    select x.dept, x.pkey, max(x.emp_id) as emp_id, min(x.name) as name,
           coalesce(string_agg(distinct nullif(upper(left(x.job, 1)) || substr(x.job, 2), ''), ', '), '') as job, coalesce(string_agg(distinct nullif(x.place, ''), ', '), '') as place, bool_or(x.unit = 'wait') as wait
    from f x group by 1, 2
  ),
  r as (select q.*, w.h, w.sh, coalesce(w.days, 0) as days, w.last_d from ppl q left join pw w using (dept, pkey)),
  jobs as (select j.dept, jsonb_agg(jsonb_build_object('n', j.job, 'c', j.c) order by j.c desc, j.job) as v from (
      select x.dept, upper(left(x.job, 1)) || substr(x.job, 2) as job, count(distinct x.pkey)::int as c from f x group by 1, 2) j group by 1),
  places as (select j.dept, jsonb_agg(jsonb_build_object('n', j.n, 'c', j.c, 'pts', j.pts) order by j.c desc, j.n) as v from (
      select x.dept, coalesce(nullif(x.area, ''), x.place) as n, count(distinct x.pkey)::int as c, case when min(x.area) <> '' then count(distinct x.place)::int end as pts
      from f x where coalesce(nullif(x.area, ''), x.place) <> '' group by 1, 2) j group by 1)
  select coalesce(jsonb_agg(jsonb_build_object('id', d.dept, 'people', d.n, 'h', d.h, 'sh', d.sh, 'unit', d.unit, 'nomark', d.nomark, 'wait', d.wait, 'filled_to', d.last_d,
             'jobs', coalesce(j.v, '[]'::jsonb), 'places', coalesce(l.v, '[]'::jsonb), 'rows', d.rows) order by d.n desc, d.dept), '[]'::jsonb),
         (select count(distinct x.pkey)::int from f x)
    into v_depts, v_total
  from (
    select x.dept, count(*)::int as n, sum(x.h) as h, sum(x.sh) as sh, count(*) filter (where x.h is null and x.sh is null and not x.wait)::int as nomark, count(*) filter (where x.h is null and x.sh is null and x.wait)::int as wait, max(x.last_d) as last_d,
           (select min(y.unit) from f y where y.dept = x.dept and y.unit in ('shift', 'day')) as unit,
           jsonb_agg(jsonb_build_object('key', x.pkey, 'emp_id', x.emp_id, 'name', x.name, 'job', x.job, 'place', x.place, 'h', x.h, 'sh', x.sh, 'days', x.days, 'wait', x.wait)
             order by x.h desc nulls last, x.sh desc nulls last, x.name) as rows
    from r x group by 1) d
  left join jobs j on j.dept = d.dept left join places l on l.dept = d.dept;

  -- за месяц пусто: показываем последний месяц с данными, а не ноль
  if v_kind = 'month' then
    with f as materialized (select x.*, date_trunc('month', x.d)::date as m from app_private.firm_facts((v_d0 - interval '2 months')::date, v_d0) x
                            where x.d is not null and not exists (select 1 from jsonb_array_elements(v_depts) q where q ->> 'id' = x.dept)),
    lm as (select x.dept, max(x.m) as m from f x group by 1),
    pd as (select x.dept, x.m, x.pkey, x.unit, x.d, max(x.v) as v from f x join lm on lm.dept = x.dept and lm.m = x.m group by 1, 2, 3, 4, 5)
    select coalesce(jsonb_agg(jsonb_build_object('id', q.dept, 'month', q.m, 'people', q.n, 'h', q.h, 'sh', q.sh, 'unit', q.unit) order by q.n desc), '[]'::jsonb) into v_prev
    from (select x.dept, x.m, count(distinct x.pkey)::int as n, sum(x.v) filter (where x.unit = 'h') as h, sum(x.v) filter (where x.unit in ('shift', 'day')) as sh, min(x.unit) filter (where x.unit in ('shift', 'day')) as unit from pd x group by 1, 2) q;
  end if;

  return jsonb_build_object('period', v_kind, 'from', v_d0, 'to', v_d1 - 1, 'today', v_today, 'people', coalesce(v_total, 0), 'depts', v_depts, 'prev', v_prev,
    'sheet_from', (select min(s.month) from app_private.staff_sheet s), 'sheet_read_at', (select max(s.read_at) from app_private.staff_sheet s));
end $$;
revoke all on function public.workday_firm(jsonb) from public, anon, authenticated;
grant execute on function public.workday_firm(jsonb) to authenticated;

commit;
