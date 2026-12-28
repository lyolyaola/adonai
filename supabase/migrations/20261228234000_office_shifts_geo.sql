-- WORKDAY-002: «Начал / Закончил рабочий день» для офисных сотрудников с проверкой геолокации (офисы/точки) и автозаполнением Табеля.
begin;

-- 1. Разрешённые офисы / рабочие площадки (координаты и радиус)
create table if not exists public.work_locations (
  id bigint generated always as identity primary key,
  name text not null check (length(btrim(name)) between 2 and 120),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  radius_m int not null default 200 check (radius_m between 30 and 5000),
  active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now()
);
alter table public.work_locations enable row level security;
revoke all on public.work_locations from public, anon, authenticated;

-- Переключатель строгого режима геолокации (по умолчанию мягкий: координаты пишутся и подсвечиваются, не блокируя)
alter table public.workday_bonus_rules
  add column if not exists require_office_geo boolean not null default false;

-- 2. Смены офисных сотрудников (время ставит сервер, геолокация проверяется при старте и завершении)
create table if not exists public.office_shifts (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.app_users(user_id) on delete cascade,
  employee_id bigint references public.employees(id) on delete set null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  ended_by text check (ended_by in ('self', 'fix')),
  fixed_by uuid,
  lost boolean not null default false,
  start_lat double precision,
  start_lng double precision,
  start_acc int,
  start_loc_id bigint references public.work_locations(id) on delete set null,
  start_loc_name text not null default '',
  start_dist_m int,
  start_geo_status text not null default 'denied' check (start_geo_status in ('office', 'outside', 'low_acc', 'denied', 'no_office')),
  start_device text not null default 'desktop',
  end_lat double precision,
  end_lng double precision,
  end_acc int,
  end_loc_id bigint references public.work_locations(id) on delete set null,
  end_loc_name text not null default '',
  end_dist_m int,
  end_geo_status text check (end_geo_status in ('office', 'outside', 'low_acc', 'denied', 'no_office')),
  end_device text,
  note text not null default '',
  created_at timestamptz not null default now(),
  check (ended_at is null or ended_at > started_at)
);
create unique index if not exists office_shifts_one_open on public.office_shifts (user_id) where ended_at is null and not lost;
create index if not exists office_shifts_day on public.office_shifts (started_at desc);
create index if not exists office_shifts_emp on public.office_shifts (employee_id, started_at desc) where employee_id is not null;
alter table public.office_shifts enable row level security;
revoke all on public.office_shifts from public, anon, authenticated;

-- 3. Расстояние между двумя точками в метрах (формула Хаверсина)
create or replace function app_private.geo_dist_m(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
returns int language sql immutable set search_path to '' as $$
  select round(
    6371000.0 * 2.0 * asin(least(1.0, sqrt(
      power(sin(radians((lat2 - lat1) / 2.0)), 2) +
      cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians((lng2 - lng1) / 2.0)), 2)
    )))
  )::int $$;

-- Проверка координат относительно всех активных офисов
create or replace function app_private.geo_eval(p_lat double precision, p_lng double precision, p_acc int)
returns table(loc_id bigint, loc_name text, dist_m int, status text)
language plpgsql stable set search_path to '' as $$
declare
  v_has_loc boolean;
  v_loc record;
begin
  if p_lat is null or p_lng is null or p_lat < -90 or p_lat > 90 or p_lng < -180 or p_lng > 180 then
    return query select null::bigint, ''::text, null::int, 'denied'::text;
    return;
  end if;

  select exists (select 1 from public.work_locations where active) into v_has_loc;
  if not v_has_loc then
    return query select null::bigint, ''::text, null::int, 'no_office'::text;
    return;
  end if;

  select l.id, l.name, l.radius_m, app_private.geo_dist_m(p_lat, p_lng, l.lat, l.lng) as d
    into v_loc
    from public.work_locations l
   where l.active
   order by app_private.geo_dist_m(p_lat, p_lng, l.lat, l.lng) asc
   limit 1;

  if v_loc.d <= v_loc.radius_m then
    return query select v_loc.id, v_loc.name, v_loc.d, 'office'::text;
  elsif p_acc is not null and p_acc > 1000 then
    return query select v_loc.id, v_loc.name, v_loc.d, 'low_acc'::text;
  else
    return query select v_loc.id, v_loc.name, v_loc.d, 'outside'::text;
  end if;
end $$;

-- 4. Обновляем автозаполнение Табеля app_private.ts_auto: добавляем закрытые офисные смены (office_shifts)
create or replace function app_private.ts_auto(p_emp bigint, p_d0 date, p_d1 date) returns void
  language plpgsql security definer set search_path to '' as $f$
declare d date; v_t numeric; v_n numeric; v_h numeric; v_src text; v_has boolean;
begin
  if p_emp is null or p_d0 is null then return; end if;
  if p_d1 is null or p_d1 < p_d0 then p_d1 := p_d0; end if;
  if p_d1 > p_d0 + 3 then p_d1 := p_d0 + 3; end if;
  for d in select g::date from generate_series(p_d0, p_d1, interval '1 day') g loop
    if exists (select 1 from public.payroll_sheets s where s.month = date_trunc('month', d)::date and s.status <> 'draft') then continue; end if;
    select t.src, true into v_src, v_has from public.timesheet t where t.employee_id = p_emp and t.day = d;
    if coalesce(v_has, false) and v_src is distinct from 'auto' then v_has := null; continue; end if;
    with sh as (
      select (s.started_at at time zone 'Europe/Kyiv') t0, (s.ended_at at time zone 'Europe/Kyiv') t1
        from public.fleet_shifts s join public.fleet_drivers dr on dr.id = s.driver_id
       where dr.employee_id = p_emp and s.own and s.status <> 'cancelled' and s.started_at is not null and s.ended_at is not null
      union all
      select (x.started_at at time zone 'Europe/Kyiv'), (x.ended_at at time zone 'Europe/Kyiv')
        from public.shop_shifts x where x.employee_id = p_emp and x.ended_at is not null
      union all
      select (o.started_at at time zone 'Europe/Kyiv'), (o.ended_at at time zone 'Europe/Kyiv')
        from public.office_shifts o where o.employee_id = p_emp and o.ended_at is not null
    ),
    pt as (select greatest(t0, d::timestamp) a, least(t1, d::timestamp + interval '1 day') b from sh
            where t0 < d::timestamp + interval '1 day' and t1 > d::timestamp)
    select coalesce(sum(extract(epoch from b - a)), 0) / 3600,
           coalesce(sum(extract(epoch from greatest(interval '0', least(b, d::timestamp + interval '6 hours') - greatest(a, d::timestamp)))
                      + extract(epoch from greatest(interval '0', least(b, d::timestamp + interval '1 day') - greatest(a, d::timestamp + interval '22 hours')))), 0) / 3600
      into v_t, v_n from pt where b > a;
    v_n := round(least(v_n, 24), 2); v_h := round(least(greatest(v_t - v_n, 0), 24 - v_n), 2);
    if v_h = 0 and v_n = 0 then
      delete from public.timesheet t where t.employee_id = p_emp and t.day = d and t.src = 'auto';
    else
      insert into public.timesheet(employee_id, day, hours, night, updated_by, updated_at, src)
      values (p_emp, d, v_h, v_n, null, now(), 'auto')
      on conflict (employee_id, day) do update set hours = excluded.hours, night = excluded.night, updated_by = null, updated_at = now(), src = 'auto'
        where public.timesheet.src = 'auto';
    end if;
    v_has := null; v_src := null;
  end loop;
end $f$;

-- 5. Сотрудник: «Начать рабочий день» с геолокацией
create or replace function public.office_shift_start(p jsonb default '{}') returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  v_uid uuid := auth.uid();
  v_emp bigint := app_private.wd_my_employee_id();
  v_lat double precision := nullif(p ->> 'lat', '')::double precision;
  v_lng double precision := nullif(p ->> 'lng', '')::double precision;
  v_acc int := nullif(p ->> 'acc', '')::int;
  v_dev text := case when (p ->> 'device') = 'mobile' then 'mobile' else 'desktop' end;
  v_geo record;
  v_req boolean := false;
  v_open public.office_shifts;
  v_who text;
begin
  perform app_private.sec_gate();
  if v_uid is null then raise exception 'not_allowed' using errcode = '42501'; end if;

  -- Старые незакрытые смены старше 16 часов переводим в lost, чтобы можно было начать новый день
  update public.office_shifts
     set lost = true
   where user_id = v_uid and ended_at is null and not lost
     and started_at < now() - interval '16 hours';

  select * into v_open from public.office_shifts where user_id = v_uid and ended_at is null and not lost limit 1;
  if v_open.id is not null then
    return jsonb_build_object('ok', false, 'error', 'already_open', 'my', public.workday_my_day('{}'::jsonb));
  end if;

  select * into v_geo from app_private.geo_eval(v_lat, v_lng, v_acc);
  select coalesce(require_office_geo, false) into v_req from public.workday_bonus_rules where id = 1;

  if v_req and v_geo.status in ('denied', 'outside') then
    return jsonb_build_object(
      'ok', false,
      'error', case when v_geo.status = 'denied' then 'geo_required' else 'outside_office' end,
      'dist_m', v_geo.dist_m,
      'loc_name', v_geo.loc_name
    );
  end if;

  insert into public.office_shifts (
    user_id, employee_id, started_at, start_lat, start_lng, start_acc,
    start_loc_id, start_loc_name, start_dist_m, start_geo_status, start_device
  )
  values (
    v_uid, v_emp, now(), v_lat, v_lng, v_acc,
    v_geo.loc_id, coalesce(v_geo.loc_name, ''), v_geo.dist_m, v_geo.status, v_dev
  );

  select coalesce(nullif(btrim(full_name), ''), 'Сотрудник') into v_who from public.app_users where user_id = v_uid;
  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
  values (v_uid, v_who, 'workday', 'office_shifts', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD'), 'shift_start',
    left(v_geo.status || case when v_geo.loc_name <> '' then ' · ' || v_geo.loc_name else '' end || case when v_geo.dist_m is not null then ' (' || v_geo.dist_m || ' м)' else '' end, 180));

  return jsonb_build_object('ok', true, 'geo_status', v_geo.status, 'dist_m', v_geo.dist_m, 'loc_name', v_geo.loc_name, 'my', public.workday_my_day('{}'::jsonb));
end $$;

-- 6. Сотрудник: «Закончить рабочий день» с геолокацией (часы сразу идут в Табель)
create or replace function public.office_shift_end(p jsonb default '{}') returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  v_uid uuid := auth.uid();
  v_emp bigint := app_private.wd_my_employee_id();
  v_lat double precision := nullif(p ->> 'lat', '')::double precision;
  v_lng double precision := nullif(p ->> 'lng', '')::double precision;
  v_acc int := nullif(p ->> 'acc', '')::int;
  v_dev text := case when (p ->> 'device') = 'mobile' then 'mobile' else 'desktop' end;
  v_geo record;
  v_open public.office_shifts;
  v_who text;
  v_d0 date; v_d1 date;
begin
  perform app_private.sec_gate();
  if v_uid is null then raise exception 'not_allowed' using errcode = '42501'; end if;

  select * into v_open from public.office_shifts where user_id = v_uid and ended_at is null and not lost order by started_at desc limit 1 for update;
  if v_open.id is null then
    return jsonb_build_object('ok', false, 'error', 'no_open_shift', 'my', public.workday_my_day('{}'::jsonb));
  end if;

  if v_open.started_at < now() - interval '16 hours' then
    update public.office_shifts set lost = true where id = v_open.id;
    return jsonb_build_object('ok', false, 'error', 'shift_too_old', 'my', public.workday_my_day('{}'::jsonb));
  end if;

  select * into v_geo from app_private.geo_eval(v_lat, v_lng, v_acc);
  update public.office_shifts
     set ended_at = greatest(clock_timestamp(), v_open.started_at + interval '1 second'),
         ended_by = 'self',
         employee_id = coalesce(employee_id, v_emp),
         end_lat = v_lat, end_lng = v_lng, end_acc = v_acc,
         end_loc_id = v_geo.loc_id, end_loc_name = coalesce(v_geo.loc_name, ''),
         end_dist_m = v_geo.dist_m, end_geo_status = v_geo.status, end_device = v_dev
   where id = v_open.id
   returning * into v_open;

  v_d0 := (v_open.started_at at time zone 'Europe/Kyiv')::date;
  v_d1 := (v_open.ended_at at time zone 'Europe/Kyiv')::date;
  if v_open.employee_id is not null then
    perform app_private.ts_auto(v_open.employee_id, v_d0, v_d1);
  end if;

  select coalesce(nullif(btrim(full_name), ''), 'Сотрудник') into v_who from public.app_users where user_id = v_uid;
  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
  values (v_uid, v_who, 'workday', 'office_shifts', v_open.id::text, 'shift_end',
    left(v_geo.status || case when v_geo.dist_m is not null then ' (' || v_geo.dist_m || ' м)' else '' end, 180));

  return jsonb_build_object('ok', true, 'geo_status', v_geo.status, 'dist_m', v_geo.dist_m, 'my', public.workday_my_day('{}'::jsonb));
end $$;

-- 7. Руководитель: закрыть «забытую» офисную смену (указать реальное время конца)
create or replace function public.office_shift_fix(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  v_id bigint := (p ->> 'id')::bigint;
  v_end_hm text := btrim(coalesce(p ->> 'end_time', ''));
  v_sh public.office_shifts;
  v_day date;
  v_end_ts timestamptz;
begin
  perform app_private.sec_gate();
  if not app_private.wd_can_manage() then raise exception 'not_allowed' using errcode = '42501'; end if;
  if v_id is null or v_end_hm !~ '^\d{2}:\d{2}$' then raise exception 'bad_time'; end if;

  select * into v_sh from public.office_shifts where id = v_id for update;
  if v_sh.id is null then raise exception 'not_found'; end if;

  v_day := (v_sh.started_at at time zone 'Europe/Kyiv')::date;
  v_end_ts := ((v_day::text || ' ' || v_end_hm || ':00')::timestamp at time zone 'Europe/Kyiv');
  if v_end_ts <= v_sh.started_at then v_end_ts := v_end_ts + interval '1 day'; end if;
  if v_end_ts > v_sh.started_at + interval '24 hours' then raise exception 'too_long'; end if;

  update public.office_shifts
     set ended_at = v_end_ts, ended_by = 'fix', fixed_by = auth.uid(), lost = false
   where id = v_id
   returning * into v_sh;

  if v_sh.employee_id is not null then
    perform app_private.ts_auto(v_sh.employee_id, (v_sh.started_at at time zone 'Europe/Kyiv')::date, (v_sh.ended_at at time zone 'Europe/Kyiv')::date);
  end if;

  return jsonb_build_object('ok', true);
end $$;

-- 8. Управление рабочими точками (офисами) и строгим режимом геолокации
create or replace function public.work_location_save(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  v_id bigint := nullif(p ->> 'id', '')::bigint;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_lat double precision := (p ->> 'lat')::double precision;
  v_lng double precision := (p ->> 'lng')::double precision;
  v_rad int := least(5000, greatest(30, coalesce((p ->> 'radius_m')::int, 200)));
begin
  perform app_private.sec_gate();
  if not app_private.wd_can_manage() then raise exception 'not_allowed' using errcode = '42501'; end if;
  if length(v_name) < 2 or v_lat is null or v_lng is null or v_lat < -90 or v_lat > 90 or v_lng < -180 or v_lng > 180 then
    raise exception 'bad_location';
  end if;

  if v_id is not null then
    update public.work_locations set name = left(v_name, 120), lat = v_lat, lng = v_lng, radius_m = v_rad, active = true where id = v_id;
  else
    insert into public.work_locations (name, lat, lng, radius_m, created_by)
    values (left(v_name, 120), v_lat, v_lng, v_rad, auth.uid()) returning id into v_id;
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

create or replace function public.work_location_delete(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
begin
  perform app_private.sec_gate();
  if not app_private.wd_can_manage() then raise exception 'not_allowed' using errcode = '42501'; end if;
  update public.work_locations set active = false where id = (p ->> 'id')::bigint;
  return jsonb_build_object('ok', true);
end $$;

-- Обновляем workday_rules_save чтобы поддерживать require_office_geo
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
         require_office_geo = coalesce((p ->> 'require_office_geo')::boolean, require_office_geo),
         updated_by = auth.uid(),
         updated_at = now()
   where id = 1;

  return jsonb_build_object('ok', true);
end $$;

-- 9. Расширяем workday_my_day: добавляем текущую смену, смены за выбранный день и флаг строгости гео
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
begin
  perform app_private.sec_gate();
  if v_uid is null then raise exception 'not_allowed' using errcode = '42501'; end if;

  select coalesce(require_office_geo, false) into v_req_geo from public.workday_bonus_rules where id = 1;
  select exists (select 1 from public.work_locations where active) into v_has_loc;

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
    'require_office_geo', v_req_geo,
    'has_offices', v_has_loc,
    'active_shift', (
      select jsonb_build_object(
        'id', s.id, 'started_at', s.started_at, 'lost', s.lost or s.started_at < now() - interval '16 hours',
        'geo_status', s.start_geo_status, 'loc_name', s.start_loc_name, 'dist_m', s.start_dist_m,
        'lat', s.start_lat, 'lng', s.start_lng, 'acc', s.start_acc, 'device', s.start_device
      )
      from public.office_shifts s
      where s.user_id = v_uid and s.ended_at is null and not s.lost
      order by s.started_at desc limit 1
    ),
    'day_shifts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'started_at', s.started_at, 'ended_at', s.ended_at, 'lost', s.lost,
        'start_geo', s.start_geo_status, 'start_loc', s.start_loc_name, 'start_dist', s.start_dist_m,
        'end_geo', s.end_geo_status, 'end_loc', s.end_loc_name, 'end_dist', s.end_dist_m,
        'mins', case when s.ended_at is not null then round(extract(epoch from s.ended_at - s.started_at) / 60)::int else null end
      ) order by s.started_at)
      from public.office_shifts s
      where s.user_id = v_uid and s.started_at >= v_dfrom and s.started_at < v_dto
    ), '[]'::jsonb),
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

-- 10. Расширяем workday_day: добавляем офисные смены с геолокацией и список офисов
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
          'mins', case when s.ended_at is not null then round(extract(epoch from s.ended_at - s.started_at) / 60)::int else null end
        ) order by s.started_at)
        from osh s
        where (m.emp_id is not null and s.emp_id_eff = m.emp_id) or (m.user_id is not null and s.user_id = m.user_id)
      ), '[]'::jsonb) as shifts,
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

-- 11. В workday_employee_card тоже возвращаем последние 10 офисных смен с геолокацией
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
    'shifts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'started_at', s.started_at, 'ended_at', s.ended_at, 'lost', s.lost,
        'start_geo', s.start_geo_status, 'start_loc', s.start_loc_name, 'start_dist', s.start_dist_m,
        'start_lat', s.start_lat, 'start_lng', s.start_lng,
        'end_geo', s.end_geo_status, 'end_loc', s.end_loc_name, 'end_dist', s.end_dist_m,
        'end_lat', s.end_lat, 'end_lng', s.end_lng,
        'mins', case when s.ended_at is not null then round(extract(epoch from s.ended_at - s.started_at) / 60)::int else null end
      ) order by s.started_at desc)
      from (select * from public.office_shifts where employee_id = v_emp or (v_uid is not null and user_id = v_uid) order by started_at desc limit 10) s
    ), '[]'::jsonb),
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

revoke all on function app_private.geo_dist_m(double precision, double precision, double precision, double precision), app_private.geo_eval(double precision, double precision, int) from public, anon, authenticated;
revoke all on function public.office_shift_start(jsonb), public.office_shift_end(jsonb), public.office_shift_fix(jsonb), public.work_location_save(jsonb), public.work_location_delete(jsonb) from public, anon, authenticated;
grant execute on function public.office_shift_start(jsonb), public.office_shift_end(jsonb), public.office_shift_fix(jsonb), public.work_location_save(jsonb), public.work_location_delete(jsonb) to authenticated;

commit;
