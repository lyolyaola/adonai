-- WORKDAY-BOARD-2: в «Кто сколько работает» добавлены работа вне сайта (её человек сам вписывает в «Итог рабочего дня») и цифры по дням за неделю и месяц.
-- Нового слежения нет: те же источники, что в «Фотографии дня». Гео-точки и маршруты сюда не попадают. Только чтение, круг людей прежний (app_private.wd_can_manage).
begin;

create or replace function public.workday_board(p jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare
  v_today date := (now() at time zone 'Europe/Kyiv')::date;
  v_kind text := coalesce(nullif(p ->> 'period', ''), 'month');
  v_day date := coalesce(nullif(p ->> 'day', '')::date, v_today);
  v_d0 date; v_d1 date;               -- [v_d0, v_d1)
  v_from timestamptz; v_to timestamptz;
  v_ts boolean;                        -- часы табеля видит тот, кому открыта «Зарплата»
  v_rows jsonb;
  v_last date;                         -- последний день линии: сегодня или конец закрытого периода
begin
  perform app_private.sec_gate();
  if not app_private.wd_can_manage() then raise exception 'not_allowed' using errcode = '42501'; end if;
  if v_kind not in ('day', 'week', 'month') then raise exception 'bad_period' using errcode = '22023'; end if;
  v_d0 := case v_kind when 'day' then v_day when 'week' then date_trunc('week', v_day)::date else date_trunc('month', v_day)::date end;
  v_d1 := case v_kind when 'day' then v_day + 1 when 'week' then v_d0 + 7 else (v_d0 + interval '1 month')::date end;
  v_from := v_d0::timestamp at time zone 'Europe/Kyiv';
  v_to := v_d1::timestamp at time zone 'Europe/Kyiv';
  v_last := least(v_d1 - 1, v_today);
  v_ts := app_private.is_owner() or app_private.has_section('salary');

  with
  -- человек сайта и его карточка сотрудника: через физлицо, иначе через привязанный логин 1С
  u_emp as materialized (
    select u.user_id, coalesce(nullif(btrim(u.full_name), ''), 'Пользователь') as user_name,
           coalesce(
             (select e.id from public.employees e where e.person_id = u.person_id and u.person_id is not null order by (e.fired_on is null) desc, e.id limit 1),
             (select min(l.employee_id) from public.employee_1c_links l where l.user_id = u.user_id)) as emp_id
    from public.app_users u where u.status = 'active'
  ),
  -- data (большое поле) читаем один раз на документ
  d1c as materialized (
    select split_part(x.resp, ':', 2) as uid, (x.at at time zone 'Europe/Kyiv')::date as d, extract(hour from x.at at time zone 'Europe/Kyiv')::int as hr, count(*)::int as n
    from (select r.data ->> 'Ответственный' as resp, r.doc_at as at from public.onec_raw r
          where r.kind = 'doc' and not r.removed and r.doc_at >= v_from and r.doc_at < v_to offset 0) x
    where x.resp <> '' group by 1, 2, 3
  ),
  logins as materialized (
    select q.uid, q.name, q.emp_id, q.user_id,
           case when q.emp_id is not null then 'e:' || q.emp_id when q.user_id is not null then 'u:' || q.user_id else '1c:' || q.uid end as pkey
    from (
      select i.uid, coalesce(l.onec_user_name, n.data ->> 'Наименование', '1С') as name, coalesce(l.employee_id, ue.emp_id) as emp_id, l.user_id
      from (select distinct uid from d1c) i
      left join public.employee_1c_links l on l.onec_user_id = i.uid
      left join u_emp ue on ue.user_id = l.user_id
      left join public.onec_raw n on n.meta = 'Справочник.Пользователи' and n.id = i.uid
    ) q
  ),
  users as materialized (select u.*, case when u.emp_id is not null then 'e:' || u.emp_id else 'u:' || u.user_id end as pkey from u_emp u),
  docs as (
    select g.pkey, sum(d.n)::int as docs, count(distinct d.d)::int as docs_days,
           count(distinct (d.d, d.hr)) filter (where d.hr between 7 and 21)::int as docs_hours, max(d.d) as last_day
    from d1c d join logins g on g.uid = d.uid group by 1
  ),
  docs_d as (select g.pkey, d.d, sum(d.n)::int as n from d1c d join logins g on g.uid = d.uid group by 1, 2),
  site_d as (select u.pkey, a.day as d, sum(a.minutes)::int as n from public.user_activity a join users u on u.user_id = a.user_id where a.day >= v_d0 and a.day < v_d1 group by 1, 2),
  site as (
    select u.pkey, sum(a.minutes)::int as mins, count(distinct a.day)::int as days, max(a.day) as last_day
    from public.user_activity a join users u on u.user_id = a.user_id where a.day >= v_d0 and a.day < v_d1 group by 1
  ),
  acts as (
    select u.pkey, count(*)::int as n from public.audit_log l join users u on u.user_id = l.user_id where l.at >= v_from and l.at < v_to group by 1
  ),
  -- отметки начала и конца дня; открытая смена считается до этой минуты, забытая (дольше 16 часов) не считается
  marks as (
    select coalesce('e:' || s.employee_id, u.pkey) as pkey, (s.started_at at time zone 'Europe/Kyiv')::date as d,
           coalesce(sum(extract(epoch from s.ended_at - s.started_at) / 60) filter (where s.ended_at is not null), 0) as closed,
           coalesce(sum(extract(epoch from now() - s.started_at) / 60) filter (where s.ended_at is null and not s.lost and s.started_at > now() - interval '16 hours'), 0) as live
    from public.office_shifts s join users u on u.user_id = s.user_id
    where s.started_at >= v_from and s.started_at < v_to group by 1, 2
  ),
  sheet as (
    select 'e:' || t.employee_id as pkey, t.day as d, (coalesce(t.hours, 0) + coalesce(t.night, 0)) * 60 as mins
    from public.timesheet t where v_ts and t.day >= v_d0 and t.day < v_d1 and coalesce(t.hours, 0) + coalesce(t.night, 0) > 0
  ),
  -- за день одна цифра: Табель (в нём уже закрытые смены и правки бухгалтера), иначе сами отметки
  hours_d as (
    select pkey, d, coalesce(s.mins, m.closed, 0) + coalesce(m.live, 0) as mins, coalesce(m.live, 0) > 0 as live, m.pkey is not null as marked
    from sheet s full join marks m using (pkey, d)
  ),
  hours as (
    select pkey, round(sum(mins))::int as mins, count(*) filter (where mins > 0)::int as days, bool_or(live) as live, max(d) filter (where marked) as last_day
    from hours_d group by 1
  ),
  -- «Итог рабочего дня»; работа вне сайта записана со слов человека и к часам не прибавляется
  rep as materialized (
    select coalesce('e:' || r.employee_id, u.pkey) as pkey, r.day as d, r.offsite_minutes as mins, r.offsite_items as items
    from public.workday_reports r join users u on u.user_id = r.user_id where r.day >= v_d0 and r.day < v_d1
  ),
  reps as (select pkey, max(d) as last_day, sum(mins)::int as off_min, count(distinct d) filter (where mins > 0)::int as off_days from rep group by 1),
  off_d as (select pkey, d, sum(mins)::int as n from rep group by 1, 2),
  off_cat as (
    select pkey, jsonb_object_agg(cat, mins) as cats from (
      select r.pkey, i ->> 'cat' as cat, sum((i ->> 'mins')::int)::int as mins
      from rep r cross join lateral jsonb_array_elements(case when jsonb_typeof(r.items) = 'array' then r.items else '[]'::jsonb end) i where i ->> 'cat' is not null group by 1, 2) c where mins > 0 group by 1
  ),
  keys as (select pkey from docs union select pkey from site union select pkey from hours union select pkey from reps),
  -- цифры по дням: от начала периода до сегодня; нет часов — пусто, а не ноль; показатель без единого дня не отдаём
  days as (
    select k.pkey, jsonb_strip_nulls(jsonb_build_object(
        'h', case when bool_or(h.mins is not null) then jsonb_agg(round(h.mins)::int order by g.d) end,
        'docs', case when bool_or(d.n > 0) then jsonb_agg(coalesce(d.n, 0) order by g.d) end,
        'site', case when bool_or(s.n > 0) then jsonb_agg(coalesce(s.n, 0) order by g.d) end,
        'off', case when bool_or(o.n > 0) then jsonb_agg(coalesce(o.n, 0) order by g.d) end)) as v
    from keys k cross join (select x::date as d from generate_series(v_d0::timestamp, v_last::timestamp, interval '1 day') x where v_kind <> 'day') g
    left join hours_d h on h.pkey = k.pkey and h.d = g.d left join docs_d d on d.pkey = k.pkey and d.d = g.d
    left join site_d s on s.pkey = k.pkey and s.d = g.d left join off_d o on o.pkey = k.pkey and o.d = g.d
    group by 1
  ),
  ppl as (
    select k.pkey, case when k.pkey like 'e:%' then substr(k.pkey, 3)::bigint end as emp_id,
           coalesce(e.full_name, u.user_name, g.name, 'Сотрудник') as name, coalesce(e.position, '') as position, coalesce(g.names, '[]'::jsonb) as logins,
           h.mins as h_min, h.days as h_days, coalesce(h.live, false) as live,
           coalesce(d.docs, 0) as docs, coalesce(d.docs_days, 0) as docs_days, coalesce(d.docs_hours, 0) as docs_hours,
           coalesce(s.mins, 0) as site_min, coalesce(s.days, 0) as site_days, coalesce(a.n, 0) as site_acts,
           coalesce(r.off_min, 0) as off_min, coalesce(r.off_days, 0) as off_days, coalesce(oc.cats, '{}'::jsonb) as off_cats, coalesce(dd.v, '{}'::jsonb) as days,
           greatest(d.last_day, s.last_day, h.last_day, r.last_day) as last_day
    from keys k
    left join public.employees e on k.pkey = 'e:' || e.id
    left join lateral (select min(x.user_name) as user_name from users x where x.pkey = k.pkey) u on true
    left join lateral (select min(x.name) as name, jsonb_agg(x.name order by x.name) as names from logins x where x.pkey = k.pkey) g on true
    left join hours h on h.pkey = k.pkey left join docs d on d.pkey = k.pkey left join site s on s.pkey = k.pkey
    left join acts a on a.pkey = k.pkey left join reps r on r.pkey = k.pkey
    left join off_cat oc on oc.pkey = k.pkey left join days dd on dd.pkey = k.pkey
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'key', pkey, 'emp_id', emp_id, 'name', name, 'position', position, 'logins', logins,
      'h_min', h_min, 'h_days', h_days, 'live', live, 'docs', docs, 'docs_days', docs_days, 'docs_hours', docs_hours,
      'site_min', site_min, 'site_days', site_days, 'site_acts', site_acts,
      'off_min', off_min, 'off_days', off_days, 'off_cats', off_cats, 'days', days, 'last_day', last_day)
    order by docs desc, site_min desc, h_min desc nulls last, name), '[]'::jsonb) into v_rows from ppl;

  return jsonb_build_object(
    'period', v_kind, 'from', v_d0, 'to', v_d1 - 1, 'today', v_today, 'now', now(), 'rows', v_rows,
    -- последняя удачная выгрузка документов из 1С: сегодняшние документы видны только до неё
    'onec_at', (select l.at from public.exchange_1c_log l where l.ok and l.note like 'Итог (doc)%' order by l.at desc limit 1),
    -- время на сайте считается не с начала года
    'site_since', (select min(a.day) from public.user_activity a)
  );
end $$;
revoke all on function public.workday_board(jsonb) from public, anon, authenticated;
grant execute on function public.workday_board(jsonb) to authenticated;

commit;
