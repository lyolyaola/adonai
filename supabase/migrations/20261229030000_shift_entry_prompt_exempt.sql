-- WORKDAY-004: Окно «Начать рабочий день» при входе на сайт, верхняя плашка смены и галочка «Не обязательно» в карточке.
begin;

-- 1. Галочка «Отметка начала рабочего дня не обязательна» (синхронно в профиле сотрудника и в учётке пользователя)
alter table public.employee_work_profiles
  add column if not exists shift_prompt_exempt boolean not null default false;

alter table public.app_users
  add column if not exists shift_prompt_exempt boolean not null default false;

-- 2. Лёгкий быстрый статус смены при входе на сайт (вызывается один раз после авторизации)
create or replace function public.workday_shift_status() returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare
  v_uid uuid := auth.uid();
  v_emp bigint := app_private.wd_my_employee_id();
  v_day date := (now() at time zone 'Europe/Kyiv')::date;
  v_dfrom timestamptz := (v_day::timestamp at time zone 'Europe/Kyiv');
  v_dto timestamptz := ((v_day + 1)::timestamp at time zone 'Europe/Kyiv');
  v_name text := '';
  v_u_exempt boolean := false;
  v_emp_exempt boolean := false;
  v_track_gps boolean := false;
  v_req_geo boolean := false;
  v_closed_cnt int := 0;
  v_rep_done boolean := false;
  v_act jsonb := null;
begin
  perform app_private.sec_gate();
  if v_uid is null then raise exception 'not_allowed' using errcode = '42501'; end if;

  select coalesce(nullif(btrim(full_name), ''), ''), coalesce(shift_prompt_exempt, false)
    into v_name, v_u_exempt
    from public.app_users
   where user_id = v_uid;

  if v_emp is not null then
    select coalesce(shift_prompt_exempt, false), coalesce(track_gps, false)
      into v_emp_exempt, v_track_gps
      from public.employee_work_profiles
     where employee_id = v_emp;
  end if;

  select coalesce(require_office_geo, false) into v_req_geo from public.workday_bonus_rules where id = 1;

  select jsonb_build_object(
    'id', s.id,
    'started_at', s.started_at,
    'lost', s.lost or s.started_at < now() - interval '16 hours',
    'geo_status', s.start_geo_status,
    'loc_name', s.start_loc_name,
    'dist_m', s.start_dist_m,
    'lat', s.start_lat,
    'lng', s.start_lng,
    'pings_cnt', (select count(*)::int from public.office_shift_pings sp where sp.shift_id = s.id),
    'last_ping_at', (select max(sp.at) from public.office_shift_pings sp where sp.shift_id = s.id)
  ) into v_act
  from public.office_shifts s
  where s.user_id = v_uid and s.ended_at is null and not s.lost
  order by s.started_at desc
  limit 1;

  select count(*)::int into v_closed_cnt
    from public.office_shifts s
   where s.user_id = v_uid
     and s.ended_at is not null
     and s.started_at >= v_dfrom and s.started_at < v_dto;

  select exists(
    select 1 from public.workday_reports r where r.user_id = v_uid and r.day = v_day
  ) into v_rep_done;

  return jsonb_build_object(
    'day', v_day,
    'user_name', coalesce(v_name, ''),
    'employee_id', v_emp,
    'exempt', coalesce(v_u_exempt, false) or coalesce(v_emp_exempt, false),
    'track_gps', coalesce(v_track_gps, false),
    'require_office_geo', coalesce(v_req_geo, false),
    'today_closed_cnt', coalesce(v_closed_cnt, 0),
    'today_report_done', coalesce(v_rep_done, false),
    'active_shift', v_act
  );
end $$;

-- 3. Переключение галочки «Не требовать отметку начала дня» из раздела «Пользователи»
create or replace function public.workday_user_shift_exempt_set(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  v_uid uuid := auth.uid();
  v_target uuid := nullif(p ->> 'user_id', '')::uuid;
  v_exempt boolean := coalesce((p ->> 'exempt')::boolean, false);
  v_emp bigint;
  v_who text;
  v_target_name text;
begin
  perform app_private.sec_gate();
  if v_uid is null or v_target is null or not app_private.wd_can_manage() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  update public.app_users
     set shift_prompt_exempt = v_exempt
   where user_id = v_target
   returning coalesce(nullif(btrim(full_name), ''), email, 'Пользователь') into v_target_name;

  if v_target_name is null then
    raise exception 'not_found';
  end if;

  select e.id into v_emp
    from public.app_users u
    join public.employees e on e.person_id = u.person_id
   where u.user_id = v_target and u.person_id is not null
   order by (e.fired_on is null) desc, e.id
   limit 1;

  if v_emp is not null then
    insert into public.employee_work_profiles (employee_id, shift_prompt_exempt, updated_by, updated_role, updated_at)
    values (v_emp, v_exempt, v_uid, 'manager', now())
    on conflict (employee_id) do update set
      shift_prompt_exempt = excluded.shift_prompt_exempt,
      updated_by = v_uid,
      updated_role = 'manager',
      updated_at = now();
  end if;

  select coalesce(nullif(btrim(full_name), ''), 'Руководитель') into v_who from public.app_users where user_id = v_uid;
  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
  values (v_uid, v_who, 'workday', 'app_users', v_target::text, 'shift_exempt',
          left(v_target_name || ': ' || case when v_exempt then 'не обязательно' else 'обязательно' end, 160));

  return jsonb_build_object(
    'ok', true,
    'user_id', v_target,
    'employee_id', v_emp,
    'shift_prompt_exempt', v_exempt
  );
end $$;

-- 4. Обновляем workday_profile_save: поддержка shift_prompt_exempt (только руководитель) + синхронизация с app_users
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
  v_exempt boolean;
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

  if v_can_mgr and p ? 'shift_prompt_exempt' then
    v_exempt := coalesce((p ->> 'shift_prompt_exempt')::boolean, false);
  else
    select coalesce(shift_prompt_exempt, false) into v_exempt from public.employee_work_profiles where employee_id = v_emp;
    v_exempt := coalesce(v_exempt, false);
  end if;

  insert into public.employee_work_profiles (
    employee_id, purpose, duties, work_mode, offsite_cats, route_plan, track_gps, shift_prompt_exempt, updated_by, updated_role, updated_at
  ) values (
    v_emp, v_purpose, v_duties, v_mode, v_cats, v_route, v_track, v_exempt, v_uid, v_role, now()
  )
  on conflict (employee_id) do update set
    purpose = excluded.purpose,
    duties = excluded.duties,
    work_mode = excluded.work_mode,
    offsite_cats = excluded.offsite_cats,
    route_plan = excluded.route_plan,
    track_gps = case when v_can_mgr and p ? 'track_gps' then excluded.track_gps else public.employee_work_profiles.track_gps end,
    shift_prompt_exempt = case when v_can_mgr and p ? 'shift_prompt_exempt' then excluded.shift_prompt_exempt else public.employee_work_profiles.shift_prompt_exempt end,
    updated_by = v_uid,
    updated_role = excluded.updated_role,
    updated_at = now();

  if v_can_mgr and p ? 'shift_prompt_exempt' then
    update public.app_users u
       set shift_prompt_exempt = v_exempt
      from public.employees e
     where e.id = v_emp and e.person_id is not null and u.person_id = e.person_id;
  end if;

  select coalesce(nullif(btrim(full_name), ''), 'Сотрудник') into v_who from public.app_users where user_id = v_uid;
  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
  values (v_uid, v_who, 'workday', 'employee_work_profiles', v_emp::text, 'profile', left(coalesce(nullif(v_purpose, ''), v_mode), 160));

  return jsonb_build_object(
    'ok', true,
    'profile', jsonb_build_object(
      'employee_id', v_emp, 'purpose', v_purpose, 'duties', v_duties, 'work_mode', v_mode,
      'offsite_cats', to_jsonb(v_cats), 'route_plan', v_route,
      'track_gps', v_track, 'shift_prompt_exempt', v_exempt, 'updated_role', v_role
    )
  );
end $$;

-- 5. Обновляем workday_my_day: возвращаем shift_prompt_exempt в profile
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
  v_u_exempt boolean := false;
  v_prof jsonb := null;
begin
  perform app_private.sec_gate();
  if v_uid is null then raise exception 'not_allowed' using errcode = '42501'; end if;

  select coalesce(require_office_geo, false) into v_req_geo from public.workday_bonus_rules where id = 1;
  select exists (select 1 from public.work_locations where active) into v_has_loc;
  select coalesce(shift_prompt_exempt, false) into v_u_exempt from public.app_users where user_id = v_uid;

  if v_emp is not null then
    select jsonb_build_object(
      'employee_id', wp.employee_id, 'purpose', wp.purpose, 'duties', wp.duties,
      'work_mode', wp.work_mode, 'offsite_cats', to_jsonb(wp.offsite_cats),
      'route_plan', wp.route_plan, 'track_gps', wp.track_gps,
      'shift_prompt_exempt', coalesce(wp.shift_prompt_exempt, false) or coalesce(v_u_exempt, false),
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
    'shift_prompt_exempt', coalesce(v_u_exempt, false) or coalesce((v_prof ->> 'shift_prompt_exempt')::boolean, false),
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

-- 6. Обновляем workday_employee_card: возвращаем shift_prompt_exempt в profile (с учётом app_users)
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
  v_u_exempt boolean := false;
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
  select u.user_id, coalesce(u.shift_prompt_exempt, false)
    into v_uid, v_u_exempt
    from public.employees e
    join public.app_users u on u.person_id = e.person_id
   where e.id = v_emp and e.person_id is not null
   limit 1;
  select coalesce(array_agg(onec_user_id), '{}') into v_1c_ids from public.employee_1c_links where employee_id = v_emp;
  select id, status into v_sheet_id, v_sheet_status from public.payroll_sheets where month = v_mon;
  if v_sheet_id is not null then
    select coalesce(bonus, 0) into v_pay_bonus from public.payroll_lines where sheet_id = v_sheet_id and employee_id = v_emp;
  end if;

  select jsonb_build_object(
    'employee_id', wp.employee_id, 'purpose', wp.purpose, 'duties', wp.duties,
    'work_mode', wp.work_mode, 'offsite_cats', to_jsonb(wp.offsite_cats),
    'route_plan', wp.route_plan, 'track_gps', wp.track_gps,
    'shift_prompt_exempt', coalesce(wp.shift_prompt_exempt, false) or coalesce(v_u_exempt, false),
    'updated_role', wp.updated_role, 'updated_at', wp.updated_at
  ) into v_prof
  from public.employee_work_profiles wp where wp.employee_id = v_emp;

  if v_prof is null and coalesce(v_u_exempt, false) then
    v_prof := jsonb_build_object(
      'employee_id', v_emp, 'purpose', '', 'duties', '', 'work_mode', 'office',
      'offsite_cats', '[]'::jsonb, 'route_plan', '', 'track_gps', false,
      'shift_prompt_exempt', true, 'updated_role', 'manager'
    );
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

revoke all on function public.workday_shift_status(), public.workday_user_shift_exempt_set(jsonb) from public, anon, authenticated;
grant execute on function public.workday_shift_status(), public.workday_user_shift_exempt_set(jsonb) to authenticated;

commit;
