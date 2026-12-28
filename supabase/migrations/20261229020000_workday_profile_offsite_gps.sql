-- WORKDAY-003: Профиль обязанностей в карточке сотрудника, учёт работы вне сайта/1С и живые гео-точки за смену.
begin;

-- 1. Профиль обязанностей сотрудника (зачем нанят, функции, категории внесайтовой работы, маршрут, контроль локации)
create table if not exists public.employee_work_profiles (
  employee_id bigint primary key references public.employees(id) on delete cascade,
  purpose text not null default '',
  duties text not null default '',
  work_mode text not null default 'office' check (work_mode in ('office', 'field', 'hybrid')),
  offsite_cats text[] not null default '{}',
  route_plan text not null default '',
  track_gps boolean not null default false,
  updated_by uuid,
  updated_role text not null default 'manager' check (updated_role in ('manager', 'self')),
  updated_at timestamptz not null default now()
);
alter table public.employee_work_profiles enable row level security;
revoke all on public.employee_work_profiles from public, anon, authenticated;

-- 2. Работа вне сайта и 1С внутри дневного отчёта
alter table public.workday_reports
  add column if not exists offsite_items jsonb not null default '[]'::jsonb,
  add column if not exists offsite_minutes int not null default 0;

-- 3. Живые гео-точки в течение рабочей смены (авто-пинг пока открыт сайт + ручная отметка визита)
create table if not exists public.office_shift_pings (
  id bigint generated always as identity primary key,
  shift_id bigint not null references public.office_shifts(id) on delete cascade,
  user_id uuid not null references public.app_users(user_id) on delete cascade,
  at timestamptz not null default now(),
  lat double precision,
  lng double precision,
  acc int,
  loc_id bigint references public.work_locations(id) on delete set null,
  loc_name text not null default '',
  dist_m int,
  geo_status text not null default 'denied' check (geo_status in ('office', 'outside', 'low_acc', 'denied', 'no_office')),
  kind text not null default 'auto' check (kind in ('auto', 'checkin')),
  note text not null default ''
);
create index if not exists office_shift_pings_shift on public.office_shift_pings (shift_id, at asc);
alter table public.office_shift_pings enable row level security;
revoke all on public.office_shift_pings from public, anon, authenticated;

-- 4. Сохранение профиля обязанностей (руководитель — любому сотруднику; сам сотрудник — себе, без смены track_gps)
create or replace function public.workday_profile_save(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  v_uid uuid := auth.uid();
  v_can_mgr boolean := app_private.wd_can_manage();
  v_my_emp bigint := app_private.wd_my_employee_id();
  v_emp bigint := coalesce(nullif(p ->> 'employee_id', '')::bigint, v_my_emp);
  v_purpose text := left(btrim(coalesce(p ->> 'purpose', '')), 500);
  v_duties text := left(btrim(coalesce(p ->> 'duties', '')), 1500);
  v_mode text := coalesce(nullif(btrim(p ->> 'work_mode'), ''), 'office');
  v_route text := left(btrim(coalesce(p ->> 'route_plan', '')), 500);
  v_cats text[];
  v_track boolean;
  v_role text;
  v_who text;
begin
  perform app_private.sec_gate();
  if v_uid is null or v_emp is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  if not v_can_mgr and v_emp is distinct from v_my_emp then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if v_mode not in ('office', 'field', 'hybrid') then v_mode := 'office'; end if;

  select coalesce(array_agg(distinct x), '{}'::text[])
    into v_cats
    from jsonb_array_elements_text(case when jsonb_typeof(p -> 'offsite_cats') = 'array' then p -> 'offsite_cats' else '[]'::jsonb end) x
   where x in ('calls', 'meetings', 'trips', 'other_apps', 'field_work', 'paperwork');

  v_role := case when v_can_mgr and (p ->> 'as_self') is distinct from 'true' then 'manager' else 'self' end;
  if v_can_mgr and p ? 'track_gps' then
    v_track := coalesce((p ->> 'track_gps')::boolean, false);
  else
    select coalesce(track_gps, false) into v_track from public.employee_work_profiles where employee_id = v_emp;
    v_track := coalesce(v_track, false);
  end if;

  insert into public.employee_work_profiles (
    employee_id, purpose, duties, work_mode, offsite_cats, route_plan, track_gps, updated_by, updated_role, updated_at
  ) values (
    v_emp, v_purpose, v_duties, v_mode, v_cats, v_route, v_track, v_uid, v_role, now()
  )
  on conflict (employee_id) do update set
    purpose = excluded.purpose,
    duties = excluded.duties,
    work_mode = excluded.work_mode,
    offsite_cats = excluded.offsite_cats,
    route_plan = excluded.route_plan,
    track_gps = case when v_can_mgr and p ? 'track_gps' then excluded.track_gps else public.employee_work_profiles.track_gps end,
    updated_by = v_uid,
    updated_role = excluded.updated_role,
    updated_at = now();

  select coalesce(nullif(btrim(full_name), ''), 'Сотрудник') into v_who from public.app_users where user_id = v_uid;
  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
  values (v_uid, v_who, 'workday', 'employee_work_profiles', v_emp::text, 'profile', left(coalesce(nullif(v_purpose, ''), v_mode), 160));

  return jsonb_build_object(
    'ok', true,
    'profile', jsonb_build_object(
      'employee_id', v_emp, 'purpose', v_purpose, 'duties', v_duties, 'work_mode', v_mode,
      'offsite_cats', to_jsonb(v_cats), 'route_plan', v_route, 'track_gps', v_track, 'updated_role', v_role
    )
  );
end $$;

-- 5. Гео-точка во время активной смены (авто-пинг или ручная отметка визита)
create or replace function public.office_shift_ping(p jsonb default '{}') returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  v_uid uuid := auth.uid();
  v_lat double precision := nullif(p ->> 'lat', '')::double precision;
  v_lng double precision := nullif(p ->> 'lng', '')::double precision;
  v_acc int := nullif(p ->> 'acc', '')::int;
  v_kind text := case when (p ->> 'kind') = 'checkin' then 'checkin' else 'auto' end;
  v_note text := left(btrim(coalesce(p ->> 'note', '')), 200);
  v_open public.office_shifts;
  v_last timestamptz;
  v_geo record;
  v_ping public.office_shift_pings;
begin
  perform app_private.sec_gate();
  if v_uid is null then raise exception 'not_allowed' using errcode = '42501'; end if;

  select * into v_open
    from public.office_shifts
   where user_id = v_uid and ended_at is null and not lost
     and started_at >= now() - interval '16 hours'
   order by started_at desc limit 1;

  if v_open.id is null then
    return jsonb_build_object('ok', false, 'error', 'no_open_shift');
  end if;

  if v_kind = 'auto' then
    select max(at) into v_last from public.office_shift_pings where shift_id = v_open.id and kind = 'auto';
    if v_last is not null and v_last > now() - interval '4 minutes' then
      return jsonb_build_object('ok', true, 'skipped', true, 'last_at', v_last);
    end if;
  end if;

  select * into v_geo from app_private.geo_eval(v_lat, v_lng, v_acc);

  insert into public.office_shift_pings (
    shift_id, user_id, at, lat, lng, acc, loc_id, loc_name, dist_m, geo_status, kind, note
  ) values (
    v_open.id, v_uid, now(), v_lat, v_lng, v_acc,
    v_geo.loc_id, coalesce(v_geo.loc_name, ''), v_geo.dist_m, v_geo.status, v_kind, v_note
  ) returning * into v_ping;

  return jsonb_build_object(
    'ok', true,
    'ping', jsonb_build_object(
      'id', v_ping.id, 'at', v_ping.at, 'geo_status', v_ping.geo_status,
      'loc_name', v_ping.loc_name, 'dist_m', v_ping.dist_m,
      'lat', v_ping.lat, 'lng', v_ping.lng, 'kind', v_ping.kind, 'note', v_ping.note
    )
  );
end $$;

-- 6. Обновляем workday_report_save: добавляем сохранение offsite_items и offsite_minutes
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
  v_off_items jsonb := '[]'::jsonb;
  v_off_min int := 0;
  v_has_off boolean := p ? 'offsite_items';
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

  if v_has_off and jsonb_typeof(p -> 'offsite_items') = 'array' then
    with clean as (
      select
        e ->> 'cat' as cat,
        least(720, greatest(1, coalesce((e ->> 'mins')::int, 0))) as mins,
        left(btrim(coalesce(e ->> 'note', '')), 200) as note
      from jsonb_array_elements(p -> 'offsite_items') with ordinality as t(e, ord)
      where ord <= 10
        and (e ->> 'cat') in ('calls', 'meetings', 'trips', 'other_apps', 'field_work', 'paperwork')
        and coalesce((e ->> 'mins')::int, 0) > 0
    )
    select
      coalesce(jsonb_agg(jsonb_build_object('cat', cat, 'mins', mins, 'note', note)), '[]'::jsonb),
      least(1440, coalesce(sum(mins), 0)::int)
      into v_off_items, v_off_min
      from clean;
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

  insert into public.workday_reports (
    day, user_id, employee_id, done_text, next_text, help_text, mood,
    site_minutes, onec_docs, offsite_items, offsite_minutes
  )
  values (
    v_day, v_uid, v_emp, left(v_done, 2000), left(v_next, 1000), left(v_help, 1000), v_mood,
    coalesce(v_site_min, 0), coalesce(v_onec_cnt, 0), v_off_items, v_off_min
  )
  on conflict (user_id, day) do update
    set employee_id = coalesce(excluded.employee_id, public.workday_reports.employee_id),
        done_text = excluded.done_text,
        next_text = excluded.next_text,
        help_text = excluded.help_text,
        mood = excluded.mood,
        site_minutes = greatest(public.workday_reports.site_minutes, excluded.site_minutes),
        onec_docs = greatest(public.workday_reports.onec_docs, excluded.onec_docs),
        offsite_items = case when v_has_off then excluded.offsite_items else public.workday_reports.offsite_items end,
        offsite_minutes = case when v_has_off then excluded.offsite_minutes else public.workday_reports.offsite_minutes end,
        updated_at = now();

  select coalesce(nullif(btrim(full_name), ''), 'Сотрудник') into v_who from public.app_users where user_id = v_uid;
  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
  values (v_uid, v_who, 'workday', 'workday_reports', v_day::text, 'report', left(v_done, 160));

  return public.workday_my_day(jsonb_build_object('day', v_day));
end $$;

-- 7. Обновляем workday_my_day: возвращаем профиль обязанностей, внесайтовые часы и гео-точки смены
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
  v_req_geo boolean := false;
  v_has_loc boolean := false;
  v_prof jsonb := null;
begin
  perform app_private.sec_gate();
  if v_uid is null then raise exception 'not_allowed' using errcode = '42501'; end if;

  select coalesce(require_office_geo, false) into v_req_geo from public.workday_bonus_rules where id = 1;
  select exists (select 1 from public.work_locations where active) into v_has_loc;

  if v_emp is not null then
    select jsonb_build_object(
      'employee_id', wp.employee_id, 'purpose', wp.purpose, 'duties', wp.duties,
      'work_mode', wp.work_mode, 'offsite_cats', to_jsonb(wp.offsite_cats),
      'route_plan', wp.route_plan, 'track_gps', wp.track_gps,
      'updated_role', wp.updated_role, 'updated_at', wp.updated_at
    ) into v_prof
    from public.employee_work_profiles wp
    where wp.employee_id = v_emp;
  end if;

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
    'profile', v_prof,
    'require_office_geo', v_req_geo,
    'has_offices', v_has_loc,
    'active_shift', (
      select jsonb_build_object(
        'id', s.id, 'started_at', s.started_at, 'lost', s.lost or s.started_at < now() - interval '16 hours',
        'geo_status', s.start_geo_status, 'loc_name', s.start_loc_name, 'dist_m', s.start_dist_m,
        'lat', s.start_lat, 'lng', s.start_lng, 'acc', s.start_acc, 'device', s.start_device,
        'pings_cnt', (select count(*)::int from public.office_shift_pings sp where sp.shift_id = s.id),
        'last_ping_at', (select max(sp.at) from public.office_shift_pings sp where sp.shift_id = s.id),
        'pings', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', sp.id, 'at', sp.at, 'geo_status', sp.geo_status, 'loc_name', sp.loc_name,
            'dist_m', sp.dist_m, 'lat', sp.lat, 'lng', sp.lng, 'kind', sp.kind, 'note', sp.note
          ) order by sp.at)
          from public.office_shift_pings sp where sp.shift_id = s.id
        ), '[]'::jsonb)
      )
      from public.office_shifts s
      where s.user_id = v_uid and s.ended_at is null and not s.lost
      order by s.started_at desc limit 1
    ),
    'day_shifts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'started_at', s.started_at, 'ended_at', s.ended_at, 'lost', s.lost,
        'start_geo', s.start_geo_status, 'start_loc', s.start_loc_name, 'start_dist', s.start_dist_m,
        'start_lat', s.start_lat, 'start_lng', s.start_lng,
        'end_geo', s.end_geo_status, 'end_loc', s.end_loc_name, 'end_dist', s.end_dist_m,
        'end_lat', s.end_lat, 'end_lng', s.end_lng,
        'mins', case when s.ended_at is not null then round(extract(epoch from s.ended_at - s.started_at) / 60)::int else null end,
        'pings', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', sp.id, 'at', sp.at, 'geo_status', sp.geo_status, 'loc_name', sp.loc_name,
            'dist_m', sp.dist_m, 'lat', sp.lat, 'lng', sp.lng, 'kind', sp.kind, 'note', sp.note
          ) order by sp.at)
          from public.office_shift_pings sp where sp.shift_id = s.id
        ), '[]'::jsonb)
      ) order by s.started_at)
      from public.office_shifts s
      where s.user_id = v_uid and s.started_at >= v_dfrom and s.started_at < v_dto
    ), '[]'::jsonb),
    'today', jsonb_build_object(
      'site_min', coalesce(v_site_min, 0), 'site_first', v_site_first, 'site_last', v_site_last,
      'site_actions', coalesce(v_site_acts, 0), 'onec_docs', coalesce(v_onec_cnt, 0), 'onec_hours', v_onec_hrs
    ),
    'report', (
      select jsonb_build_object(
        'id', id, 'day', day, 'done', done_text, 'next', next_text, 'help', help_text, 'mood', mood,
        'offsite_items', offsite_items, 'offsite_min', offsite_minutes,
        'at', updated_at, 'boss_note', boss_note, 'boss_rating', boss_rating
      )
      from public.workday_reports where user_id = v_uid and day = v_day
    ),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id, 'day', day, 'done', done_text, 'next', next_text, 'help', help_text, 'mood', mood,
        'site_min', site_minutes, 'onec_docs', onec_docs,
        'offsite_min', offsite_minutes, 'offsite_items', offsite_items,
        'boss_note', boss_note, 'boss_rating', boss_rating
      ) order by day desc)
      from (select * from public.workday_reports where user_id = v_uid order by day desc limit 14) r
    ), '[]'::jsonb),
    'payroll_bonus', coalesce(v_pay_bonus, 0),
    'bonuses', case when v_emp is null then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'amount', amount, 'kind', kind, 'comment', comment, 'synced', synced_to_payroll, 'at', created_at) order by id desc)
      from public.employee_bonus_ledger where employee_id = v_emp and month = v_mon
    ), '[]'::jsonb) end
  );
end $$;

-- 8. Обновляем workday_day: добавляем профиль обязанностей, внесайтовые часы и маршрутные гео-точки за день
create or replace function public.workday_day(p jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare
  v_day date := coalesce(nullif(p ->> 'day', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  v_from timestamptz := (v_day::timestamp at time zone 'Europe/Kyiv');
  v_to timestamptz := ((v_day + 1)::timestamp at time zone 'Europe/Kyiv');
  v_rows jsonb;
  v_emps jsonb;
  v_unlinked jsonb;
  v_locs jsonb;
  v_req_geo boolean := false;
begin
  perform app_private.sec_gate();
  if not app_private.wd_can_manage() then raise exception 'not_allowed' using errcode = '42501'; end if;

  select coalesce(require_office_geo, false) into v_req_geo from public.workday_bonus_rules where id = 1;

  with
  u_emp as (
    select u.user_id,
           coalesce(nullif(btrim(u.full_name), ''), 'Пользователь') as user_name,
           (select e.id from public.employees e where e.person_id = u.person_id and u.person_id is not null order by (e.fired_on is null) desc, e.id limit 1) as emp_id
    from public.app_users u
    where u.status = 'active'
  ),
  d1c as (
    select
      split_part(d.data ->> 'Ответственный', ':', 2) as onec_uid,
      extract(hour from d.doc_at at time zone 'Europe/Kyiv')::int as hr,
      app_private.wd_doc_label(d.meta) as lbl,
      d.doc_at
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
      min(d.doc_at) as first_doc,
      max(d.doc_at) as last_doc
    from d1c d
    left join public.employee_1c_links l on l.onec_user_id = d.onec_uid
    left join u_emp ue on ue.user_id = l.user_id
    left join public.onec_raw u1 on u1.meta = 'Справочник.Пользователи' and u1.id = d.onec_uid
    group by 1, 2, 3, 4
  ),
  site_act as (
    select ua.user_id, ue.emp_id, ue.user_name, ua.minutes, ua.first_at, ua.last_at, ua.routes
    from public.user_activity ua
    join u_emp ue on ue.user_id = ua.user_id
    where ua.day = v_day
  ),
  site_log as (
    select al.user_id, sum(cnt)::int as actions_cnt, jsonb_object_agg(hr::text, cnt) as site_hours
    from (
      select user_id, extract(hour from at at time zone 'Europe/Kyiv')::int as hr, count(*)::int as cnt
      from public.audit_log
      where user_id is not null and at >= v_from and at < v_to
      group by 1, 2
    ) al
    group by 1
  ),
  reps as (
    select r.*, ue.user_name, coalesce(r.employee_id, ue.emp_id) as emp_id_eff
    from public.workday_reports r
    join u_emp ue on ue.user_id = r.user_id
    where r.day = v_day
  ),
  osh as (
    select s.*, ue.user_name, coalesce(s.employee_id, ue.emp_id) as emp_id_eff
    from public.office_shifts s
    join u_emp ue on ue.user_id = s.user_id
    where s.started_at >= v_from and s.started_at < v_to
  ),
  keys as (
    select distinct
      case when emp_id is not null then 'e:' || emp_id when user_id is not null then 'u:' || user_id::text else '1c:' || onec_uid end as pkey,
      emp_id, user_id, case when emp_id is null and user_id is null then onec_uid else null end as solo_1c
    from d1c_agg
    union
    select distinct case when emp_id is not null then 'e:' || emp_id else 'u:' || user_id::text end, emp_id, user_id, null from site_act
    union
    select distinct case when emp_id_eff is not null then 'e:' || emp_id_eff else 'u:' || user_id::text end, emp_id_eff, user_id, null from reps
    union
    select distinct case when emp_id_eff is not null then 'e:' || emp_id_eff else 'u:' || user_id::text end, emp_id_eff, user_id, null from osh
  ),
  merged as (
    select k.pkey, max(k.emp_id) as emp_id, (array_agg(k.user_id) filter (where k.user_id is not null))[1] as user_id, max(k.solo_1c) as solo_1c
    from keys k group by k.pkey
  ),
  people as (
    select
      m.pkey, m.emp_id, m.user_id,
      coalesce(e.full_name, ue.user_name, (select onec_name from d1c_agg d where d.onec_uid = m.solo_1c limit 1), 'Сотрудник') as full_name,
      coalesce(e.position, '') as position,
      case when wp.employee_id is not null then jsonb_build_object(
        'purpose', wp.purpose, 'duties', wp.duties, 'work_mode', wp.work_mode,
        'offsite_cats', to_jsonb(wp.offsite_cats), 'route_plan', wp.route_plan, 'track_gps', wp.track_gps
      ) else null end as profile,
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
          from d1c x join d1c_agg d on d.onec_uid = x.onec_uid
          where (m.emp_id is not null and d.emp_id = m.emp_id) or (m.user_id is not null and d.user_id = m.user_id) or (m.solo_1c is not null and d.onec_uid = m.solo_1c)
          group by x.hr
        ) q
      ), '{}'::jsonb) as onec_hours,
      coalesce((
        select jsonb_agg(jsonb_build_object('k', lbl, 'n', cnt) order by cnt desc)
        from (
          select x.lbl, count(*)::int as cnt
          from d1c x join d1c_agg d on d.onec_uid = x.onec_uid
          where (m.emp_id is not null and d.emp_id = m.emp_id) or (m.user_id is not null and d.user_id = m.user_id) or (m.solo_1c is not null and d.onec_uid = m.solo_1c)
          group by x.lbl
        ) q
      ), '[]'::jsonb) as onec_types,
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', s.id, 'started_at', s.started_at, 'ended_at', s.ended_at,
          'lost', s.lost or (s.ended_at is null and s.started_at < now() - interval '16 hours'),
          'start_geo', s.start_geo_status, 'start_loc', s.start_loc_name, 'start_dist', s.start_dist_m,
          'start_lat', s.start_lat, 'start_lng', s.start_lng, 'start_acc', s.start_acc, 'start_dev', s.start_device,
          'end_geo', s.end_geo_status, 'end_loc', s.end_loc_name, 'end_dist', s.end_dist_m,
          'end_lat', s.end_lat, 'end_lng', s.end_lng, 'end_acc', s.end_acc, 'end_dev', s.end_device,
          'mins', case when s.ended_at is not null then round(extract(epoch from s.ended_at - s.started_at) / 60)::int else null end,
          'pings', coalesce((
            select jsonb_agg(jsonb_build_object(
              'id', sp.id, 'at', sp.at, 'geo_status', sp.geo_status, 'loc_name', sp.loc_name,
              'dist_m', sp.dist_m, 'lat', sp.lat, 'lng', sp.lng, 'kind', sp.kind, 'note', sp.note
            ) order by sp.at)
            from public.office_shift_pings sp where sp.shift_id = s.id
          ), '[]'::jsonb)
        ) order by s.started_at)
        from osh s
        where (m.emp_id is not null and s.emp_id_eff = m.emp_id) or (m.user_id is not null and s.user_id = m.user_id)
      ), '[]'::jsonb) as shifts,
      (
        select jsonb_build_object(
          'id', r.id, 'done', r.done_text, 'next', r.next_text, 'help', r.help_text, 'mood', r.mood,
          'offsite_items', r.offsite_items, 'offsite_min', r.offsite_minutes,
          'at', r.updated_at, 'boss_note', r.boss_note, 'boss_rating', r.boss_rating, 'reviewed_at', r.reviewed_at
        )
        from reps r
        where (m.emp_id is not null and r.emp_id_eff = m.emp_id) or (m.user_id is not null and r.user_id = m.user_id)
        order by r.updated_at desc limit 1
      ) as report
    from merged m
    left join public.employees e on e.id = m.emp_id
    left join public.employee_work_profiles wp on wp.employee_id = m.emp_id
    left join u_emp ue on ue.user_id = m.user_id
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'key', pkey, 'emp_id', emp_id, 'user_id', user_id, 'name', full_name, 'position', position, 'profile', profile,
      'site_min', site_minutes, 'site_first', site_first, 'site_last', site_last, 'site_actions', site_actions, 'site_hours', site_hours,
      'onec_docs', onec_docs, 'onec_first', onec_first, 'onec_last', onec_last, 'onec_users', onec_users, 'onec_hours', onec_hours, 'onec_types', onec_types,
      'shifts', shifts, 'report', report
    ) order by (jsonb_array_length(shifts) > 0) desc, (report is not null) desc, (onec_docs + site_minutes) desc, full_name
  ), '[]'::jsonb) into v_rows
  from people;

  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', full_name, 'pos', coalesce(position, '')) order by full_name), '[]'::jsonb)
    into v_emps from public.employees where fired_on is null;

  select coalesce(jsonb_agg(jsonb_build_object('id', onec_user_id, 'name', onec_user_name) order by onec_user_name), '[]'::jsonb)
    into v_unlinked from public.employee_1c_links where employee_id is null;

  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'lat', lat, 'lng', lng, 'radius_m', radius_m) order by id), '[]'::jsonb)
    into v_locs from public.work_locations where active;

  return jsonb_build_object(
    'day', v_day,
    'rows', v_rows,
    'employees', v_emps,
    'unlinked_1c', v_unlinked,
    'locations', v_locs,
    'require_office_geo', v_req_geo
  );
end $$;

-- 9. Обновляем workday_month: добавляем суммарные внесайтовые часы (с разбивкой по категориям), смены и профиль должности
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
  rep_raw as (
    select r.*, coalesce(r.employee_id, ue.emp_id) as emp_id_eff
    from public.workday_reports r
    left join u_emp ue on ue.user_id = r.user_id
    where r.day >= v_mon and r.day < (v_mon + interval '1 month')::date
  ),
  rep_agg as (
    select
      user_id,
      emp_id_eff as emp_id,
      count(*)::int as rep_cnt,
      coalesce(sum(offsite_minutes), 0)::int as offsite_min,
      round(avg(boss_rating), 1) as avg_rating
    from rep_raw
    group by 1, 2
  ),
  sh_agg as (
    select
      s.user_id,
      coalesce(s.employee_id, ue.emp_id) as emp_id,
      coalesce(sum(round(extract(epoch from s.ended_at - s.started_at) / 60)), 0)::int as shift_min
    from public.office_shifts s
    left join u_emp ue on ue.user_id = s.user_id
    where s.ended_at is not null and s.started_at >= v_from and s.started_at < v_to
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
    select distinct case when emp_id is not null then 'e:' || emp_id else 'u:' || user_id::text end, emp_id, user_id, null from sh_agg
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
      case when wp.employee_id is not null then jsonb_build_object(
        'purpose', wp.purpose, 'work_mode', wp.work_mode, 'offsite_cats', to_jsonb(wp.offsite_cats), 'track_gps', wp.track_gps
      ) else null end as profile,
      coalesce((select sum(d.docs_cnt)::int from d1c_agg d where (m.emp_id is not null and d.emp_id = m.emp_id) or (m.user_id is not null and d.user_id = m.user_id) or (m.solo_1c is not null and d.onec_uid = m.solo_1c)), 0) as onec_docs,
      coalesce((select max(d.days_1c)::int from d1c_agg d where (m.emp_id is not null and d.emp_id = m.emp_id) or (m.user_id is not null and d.user_id = m.user_id) or (m.solo_1c is not null and d.onec_uid = m.solo_1c)), 0) as days_1c,
      coalesce((select array_agg(distinct d.onec_name) from d1c_agg d where (m.emp_id is not null and d.emp_id = m.emp_id) or (m.user_id is not null and d.user_id = m.user_id) or (m.solo_1c is not null and d.onec_uid = m.solo_1c)), '{}'::text[]) as onec_names,
      coalesce((select sum(s.site_min)::int from site_agg s where (m.emp_id is not null and s.emp_id = m.emp_id) or (m.user_id is not null and s.user_id = m.user_id)), 0) as site_min,
      coalesce((select max(s.days_site)::int from site_agg s where (m.emp_id is not null and s.emp_id = m.emp_id) or (m.user_id is not null and s.user_id = m.user_id)), 0) as days_site,
      coalesce((select sum(r.rep_cnt)::int from rep_agg r where (m.emp_id is not null and r.emp_id = m.emp_id) or (m.user_id is not null and r.user_id = m.user_id)), 0) as reports_cnt,
      coalesce((select sum(r.offsite_min)::int from rep_agg r where (m.emp_id is not null and r.emp_id = m.emp_id) or (m.user_id is not null and r.user_id = m.user_id)), 0) as offsite_min,
      coalesce((
        select jsonb_object_agg(cat, mins)
        from (
          select (item ->> 'cat') as cat, sum(coalesce((item ->> 'mins')::int, 0))::int as mins
          from rep_raw rr, jsonb_array_elements(rr.offsite_items) item
          where (m.emp_id is not null and rr.emp_id_eff = m.emp_id) or (m.user_id is not null and rr.user_id = m.user_id)
          group by 1
        ) oc where mins > 0
      ), '{}'::jsonb) as offsite_by_cat,
      coalesce((select sum(sh.shift_min)::int from sh_agg sh where (m.emp_id is not null and sh.emp_id = m.emp_id) or (m.user_id is not null and sh.user_id = m.user_id)), 0) as shift_min,
      (select round(avg(r.avg_rating), 1) from rep_agg r where (m.emp_id is not null and r.emp_id = m.emp_id) or (m.user_id is not null and r.user_id = m.user_id)) as avg_rating,
      coalesce(b.ledger_sum, 0) as ledger_bonus,
      coalesce(b.items, '[]'::jsonb) as bonus_items,
      coalesce(pl.bonus, 0) as payroll_bonus
    from merged m
    left join public.employees e on e.id = m.emp_id
    left join public.employee_work_profiles wp on wp.employee_id = m.emp_id
    left join u_emp ue on ue.user_id = m.user_id
    left join bon_by_emp b on b.emp_id = m.emp_id
    left join pay_by_emp pl on pl.emp_id = m.emp_id
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'key', pkey, 'emp_id', emp_id, 'user_id', user_id, 'solo_1c', solo_1c, 'name', full_name, 'position', position, 'profile', profile,
      'onec_docs', onec_docs, 'days_1c', days_1c, 'onec_names', onec_names,
      'site_min', site_min, 'days_site', days_site,
      'offsite_min', offsite_min, 'offsite_by_cat', offsite_by_cat, 'shift_min', shift_min,
      'reports_cnt', reports_cnt, 'avg_rating', avg_rating,
      'calc_bonus', round(onec_docs * v_rules.per_1c_doc + reports_cnt * v_rules.per_report + (site_min / 60.0) * v_rules.per_site_hour + case when reports_cnt >= v_rules.discipline_min_reports then v_rules.discipline_bonus else 0 end, 2),
      'ledger_bonus', ledger_bonus, 'bonus_items', bonus_items, 'payroll_bonus', payroll_bonus
    ) order by (onec_docs + site_min + offsite_min + reports_cnt * 10 + payroll_bonus) desc, full_name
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

-- 10. Обновляем workday_employee_card: профиль обязанностей, внесайтовые часы и маршрутные точки смен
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
  v_m_off int := 0;
  v_m_off_cats jsonb := '{}'::jsonb;
  v_calc numeric := 0;
  v_prof jsonb := null;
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

  select jsonb_build_object(
    'employee_id', wp.employee_id, 'purpose', wp.purpose, 'duties', wp.duties,
    'work_mode', wp.work_mode, 'offsite_cats', to_jsonb(wp.offsite_cats),
    'route_plan', wp.route_plan, 'track_gps', wp.track_gps,
    'updated_role', wp.updated_role, 'updated_at', wp.updated_at
  ) into v_prof
  from public.employee_work_profiles wp where wp.employee_id = v_emp;

  if coalesce(array_length(v_1c_ids, 1), 0) > 0 then
    select count(*)::int into v_m_docs from public.onec_raw d
     where d.kind = 'doc' and not d.removed and d.doc_at >= v_mfrom and d.doc_at < v_mto
       and split_part(d.data ->> 'Ответственный', ':', 2) = any(v_1c_ids);
  end if;
  if v_uid is not null then
    select coalesce(sum(minutes), 0)::int into v_m_min from public.user_activity
     where user_id = v_uid and day >= v_mon and day < (v_mon + interval '1 month')::date;
  end if;
  select count(*)::int, coalesce(sum(offsite_minutes), 0)::int into v_m_reps, v_m_off from public.workday_reports
   where (employee_id = v_emp or (v_uid is not null and user_id = v_uid))
     and day >= v_mon and day < (v_mon + interval '1 month')::date;

  select coalesce(jsonb_object_agg(cat, mins), '{}'::jsonb) into v_m_off_cats
  from (
    select (item ->> 'cat') as cat, sum(coalesce((item ->> 'mins')::int, 0))::int as mins
    from public.workday_reports r, jsonb_array_elements(r.offsite_items) item
    where (r.employee_id = v_emp or (v_uid is not null and r.user_id = v_uid))
      and r.day >= v_mon and r.day < (v_mon + interval '1 month')::date
    group by 1
  ) q where mins > 0;

  v_calc := round(
    v_m_docs * v_rules.per_1c_doc + v_m_reps * v_rules.per_report + (v_m_min / 60.0) * v_rules.per_site_hour
    + case when v_m_reps >= v_rules.discipline_min_reports then v_rules.discipline_bonus else 0 end
  , 2);

  return jsonb_build_object(
    'employee_id', v_emp,
    'day', v_day,
    'month', v_mon,
    'has_login', v_uid is not null,
    'profile', v_prof,
    'onec_links', coalesce((select jsonb_agg(jsonb_build_object('id', onec_user_id, 'name', onec_user_name) order by onec_user_name) from public.employee_1c_links where employee_id = v_emp), '[]'::jsonb),
    'unlinked_1c', coalesce((select jsonb_agg(jsonb_build_object('id', onec_user_id, 'name', onec_user_name) order by onec_user_name) from public.employee_1c_links where employee_id is null), '[]'::jsonb),
    'month_stats', jsonb_build_object(
      'onec_docs', v_m_docs, 'site_min', v_m_min, 'offsite_min', v_m_off, 'offsite_by_cat', v_m_off_cats,
      'reports_cnt', v_m_reps, 'calc_bonus', v_calc, 'payroll_bonus', coalesce(v_pay_bonus, 0), 'sheet_status', v_sheet_status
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
    'shifts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'started_at', s.started_at, 'ended_at', s.ended_at, 'lost', s.lost,
        'start_geo', s.start_geo_status, 'start_loc', s.start_loc_name, 'start_dist', s.start_dist_m,
        'start_lat', s.start_lat, 'start_lng', s.start_lng,
        'end_geo', s.end_geo_status, 'end_loc', s.end_loc_name, 'end_dist', s.end_dist_m,
        'end_lat', s.end_lat, 'end_lng', s.end_lng,
        'mins', case when s.ended_at is not null then round(extract(epoch from s.ended_at - s.started_at) / 60)::int else null end,
        'pings', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', sp.id, 'at', sp.at, 'geo_status', sp.geo_status, 'loc_name', sp.loc_name,
            'dist_m', sp.dist_m, 'lat', sp.lat, 'lng', sp.lng, 'kind', sp.kind, 'note', sp.note
          ) order by sp.at)
          from public.office_shift_pings sp where sp.shift_id = s.id
        ), '[]'::jsonb)
      ) order by s.started_at desc)
      from (select * from public.office_shifts where employee_id = v_emp or (v_uid is not null and user_id = v_uid) order by started_at desc limit 10) s
    ), '[]'::jsonb),
    'reports', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'day', r.day, 'done', r.done_text, 'next', r.next_text, 'help', r.help_text, 'mood', r.mood,
        'offsite_min', r.offsite_minutes, 'offsite_items', r.offsite_items,
        'boss_note', r.boss_note, 'boss_rating', r.boss_rating
      ) order by r.day desc)
      from (select * from public.workday_reports where employee_id = v_emp or (v_uid is not null and user_id = v_uid) order by day desc limit 10) r
    ), '[]'::jsonb),
    'bonuses', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'amount', amount, 'kind', kind, 'comment', comment, 'synced', synced_to_payroll, 'at', created_at) order by id desc)
      from public.employee_bonus_ledger where employee_id = v_emp and month = v_mon
    ), '[]'::jsonb)
  );
end $$;

revoke all on function public.workday_profile_save(jsonb), public.office_shift_ping(jsonb) from public, anon, authenticated;
grant execute on function public.workday_profile_save(jsonb), public.office_shift_ping(jsonb) to authenticated;

commit;
