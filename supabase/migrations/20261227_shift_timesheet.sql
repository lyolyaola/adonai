-- Табель сам по сменам (агент табеля; Оля 24.12.2026: «Часы пускай ставятся сами»).
-- План показан на копии с вымышленными данными 23.12, Оля: «Да».
--
-- Что меняется:
-- 1) Продавец (у пользователя отмечена «Точка продавца») сам жмёт «Начать смену» и «Закончить смену» на странице «Сдача выручки».
--    Если у продавца нет карточки в «Сотрудниках», она создаётся сама (по физлицу пользователя).
-- 2) Когда смена продавца или свой рейс водителя (путевой лист) закрыты, часы сами встают в табель:
--    днём и ночью (ночь 22:00–06:00, КЗпП ст. 54), смена через полночь делится по дням, несколько смен за день складываются.
-- 3) Что человек записал в табель вручную, не затирается (timesheet.src пусто). Сами поставленные клетки помечены src = 'auto';
--    если бухгалтер их поправит, клетка становится ручной.
-- 4) Месяц, ведомость которого на утверждении или утверждена, не трогается.
-- 5) Незакрытая смена продавца видна в табеле; бухгалтер ставит ей время конца (shop_shift_fix).
--    Смену старше 16 часов продавец сам не закрывает (иначе в табель уйдут лишние сутки): она остаётся «забытой» (lost),
--    продавец может начать новую, а время конца забытой ставит бухгалтер.
-- Наёмные рейсы в табель не идут (как и раньше). Всё лёгкое: пересчёт только дней одной смены одного человека.

alter table public.timesheet add column if not exists src text;
comment on column public.timesheet.src is 'auto — часы поставлены сами по сменам продавца или путевым листам; пусто — записано человеком';

-- ручная запись в табеле делает клетку ручной
do $$
declare d text;
begin
  d := pg_get_functiondef('public.timesheet_set(jsonb)'::regprocedure);
  if position('src = null' in d) = 0 then
    d := replace(d, 'updated_by = excluded.updated_by, updated_at = now();', 'updated_by = excluded.updated_by, updated_at = now(), src = null;');
    if position('src = null' in d) = 0 then raise exception 'timesheet_set: anchor not found'; end if;
    execute d;
  end if;
end $$;

create table if not exists public.shop_shifts (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.app_users(user_id),
  employee_id bigint not null references public.employees(id),
  point_id uuid not null references public.cash_points(id),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  ended_by text check (ended_by in ('self', 'fix')),
  fixed_by uuid,
  lost boolean not null default false,
  created_at timestamptz not null default now(),
  check (ended_at is null or ended_at > started_at)
);
comment on table public.shop_shifts is 'Смены продавцов: начало и конец с телефона. Часы сами идут в табель (app_private.ts_auto).';
create unique index if not exists shop_shifts_one_open on public.shop_shifts(user_id) where ended_at is null and not lost;
create index if not exists shop_shifts_emp on public.shop_shifts(employee_id, started_at);
alter table public.shop_shifts enable row level security;
revoke all on public.shop_shifts from public, anon, authenticated;
drop trigger if exists audit_row on public.shop_shifts;
create trigger audit_row after insert or delete or update on public.shop_shifts for each row execute function app_private.audit_row('salary', '');
drop trigger if exists director_ro on public.shop_shifts;
create trigger director_ro before insert or delete or update or truncate on public.shop_shifts for each statement execute function app_private.director_ro();

-- часы одного сотрудника за дни [p_d0, p_d1] по закрытым сменам продавца и своим рейсам водителя
create or replace function app_private.ts_auto(p_emp bigint, p_d0 date, p_d1 date) returns void
  language plpgsql security definer set search_path to '' as $f$
declare d date; v_t numeric; v_n numeric; v_h numeric; v_src text; v_has boolean;
begin
  if p_emp is null or p_d0 is null then return; end if;
  if p_d1 is null or p_d1 < p_d0 then p_d1 := p_d0; end if;
  if p_d1 > p_d0 + 3 then p_d1 := p_d0 + 3; end if;   -- смена не длиннее суток, с запасом
  for d in select g::date from generate_series(p_d0, p_d1, interval '1 day') g loop
    if exists (select 1 from public.payroll_sheets s where s.month = date_trunc('month', d)::date and s.status <> 'draft') then continue; end if;
    select t.src, true into v_src, v_has from public.timesheet t where t.employee_id = p_emp and t.day = d;
    if coalesce(v_has, false) and v_src is distinct from 'auto' then v_has := null; continue; end if;   -- записано вручную
    with sh as (
      select (s.started_at at time zone 'Europe/Kyiv') t0, (s.ended_at at time zone 'Europe/Kyiv') t1
        from public.fleet_shifts s join public.fleet_drivers dr on dr.id = s.driver_id
       where dr.employee_id = p_emp and s.own and s.status <> 'cancelled' and s.started_at is not null and s.ended_at is not null
      union all
      select (x.started_at at time zone 'Europe/Kyiv'), (x.ended_at at time zone 'Europe/Kyiv')
        from public.shop_shifts x where x.employee_id = p_emp and x.ended_at is not null),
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
revoke all on function app_private.ts_auto(bigint, date, date) from public, anon, authenticated;

-- app_private.kyiv_day(timestamptz) обычно уже есть (миграция 20261224_cash_to_1c.sql); если нет — та же самая
do $$ begin
  if to_regprocedure('app_private.kyiv_day(timestamptz)') is null then
    execute $q$create function app_private.kyiv_day(t timestamptz) returns date language sql immutable set search_path to '' as $f$ select (t at time zone 'Europe/Kyiv')::date $f$ $q$;
  end if;
end $$;

create or replace function app_private.fleet_ts_auto_trg() returns trigger
  language plpgsql security definer set search_path to '' as $f$
declare e bigint;
begin
  if tg_op = 'UPDATE' and new.started_at is not distinct from old.started_at and new.ended_at is not distinct from old.ended_at
     and new.status is not distinct from old.status and new.own is not distinct from old.own and new.driver_id is not distinct from old.driver_id then
    return null;
  end if;
  if tg_op in ('UPDATE', 'DELETE') and old.started_at is not null then
    select dr.employee_id into e from public.fleet_drivers dr where dr.id = old.driver_id;
    perform app_private.ts_auto(e, app_private.kyiv_day(old.started_at), app_private.kyiv_day(coalesce(old.ended_at, old.started_at)));
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.started_at is not null then
    e := null;
    select dr.employee_id into e from public.fleet_drivers dr where dr.id = new.driver_id;
    perform app_private.ts_auto(e, app_private.kyiv_day(new.started_at), app_private.kyiv_day(coalesce(new.ended_at, new.started_at)));
  end if;
  return null;
end $f$;
revoke all on function app_private.fleet_ts_auto_trg() from public, anon, authenticated;
drop trigger if exists ts_auto on public.fleet_shifts;
create trigger ts_auto after insert or update or delete on public.fleet_shifts for each row execute function app_private.fleet_ts_auto_trg();

-- водителя связали с сотрудником (или перевязали): его рейсы за 2 последних месяца сами встают в табель
create or replace function app_private.fleet_driver_ts_trg() returns trigger
  language plpgsql security definer set search_path to '' as $f$
declare r record;
begin
  if new.employee_id is not distinct from old.employee_id then return null; end if;
  for r in select s.started_at, s.ended_at from public.fleet_shifts s
            where s.driver_id = new.id and s.started_at is not null and s.started_at > now() - interval '62 days' loop
    perform app_private.ts_auto(old.employee_id, app_private.kyiv_day(r.started_at), app_private.kyiv_day(coalesce(r.ended_at, r.started_at)));
    perform app_private.ts_auto(new.employee_id, app_private.kyiv_day(r.started_at), app_private.kyiv_day(coalesce(r.ended_at, r.started_at)));
  end loop;
  return null;
end $f$;
revoke all on function app_private.fleet_driver_ts_trg() from public, anon, authenticated;
drop trigger if exists ts_auto on public.fleet_drivers;
create trigger ts_auto after update of employee_id on public.fleet_drivers for each row execute function app_private.fleet_driver_ts_trg();

create or replace function app_private.shop_ts_auto_trg() returns trigger
  language plpgsql security definer set search_path to '' as $f$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    perform app_private.ts_auto(old.employee_id, app_private.kyiv_day(old.started_at), app_private.kyiv_day(coalesce(old.ended_at, old.started_at)));
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.ended_at is not null then
    perform app_private.ts_auto(new.employee_id, app_private.kyiv_day(new.started_at), app_private.kyiv_day(new.ended_at));
  end if;
  return null;
end $f$;
revoke all on function app_private.shop_ts_auto_trg() from public, anon, authenticated;
drop trigger if exists ts_auto on public.shop_shifts;
create trigger ts_auto after insert or update or delete on public.shop_shifts for each row execute function app_private.shop_ts_auto_trg();

-- что видит продавец: его точка и открытая смена
create or replace function public.shop_shift_state() returns jsonb
  language sql stable security definer set search_path to '' as $f$
  select case when app_private.me_active() then (
    select jsonb_build_object(
      'point', (select jsonb_build_object('id', p.id, 'name', p.name, 'city', p.city) from public.cash_points p where p.id = u.point_id and p.active),
      'open', (select jsonb_build_object('id', s.id, 'started_at', s.started_at, 'point', p.name)
                 from public.shop_shifts s join public.cash_points p on p.id = s.point_id where s.user_id = u.user_id and s.ended_at is null and not s.lost),
      'lost', (select jsonb_build_object('id', s.id, 'started_at', s.started_at)
                 from public.shop_shifts s where s.user_id = u.user_id and s.ended_at is null and s.lost order by s.started_at desc limit 1),
      'last', (select jsonb_build_object('started_at', s.started_at, 'ended_at', s.ended_at)
                 from public.shop_shifts s where s.user_id = u.user_id and s.ended_at is not null order by s.ended_at desc limit 1))
      from public.app_users u where u.user_id = auth.uid()) end $f$;
revoke all on function public.shop_shift_state() from public, anon;
grant execute on function public.shop_shift_state() to authenticated;

create or replace function public.shop_shift_start() returns jsonb
  language plpgsql security definer set search_path to '' as $f$
declare u record; v_pt uuid; v_person bigint; v_emp bigint; v_name text;
begin
  if not app_private.me_active() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if coalesce(app_private.is_director(), false) then raise exception using errcode = '42501', message = 'read_only'; end if;
  select * into u from public.app_users where user_id = auth.uid();
  select p.id into v_pt from public.cash_points p where p.id = u.point_id and p.active;
  if v_pt is null then raise exception using errcode = '22023', message = 'no_point'; end if;
  -- смену, открытую больше 16 часов назад, продавец забыл: она ждёт бухгалтера, а новая начинается
  update public.shop_shifts set lost = true where user_id = u.user_id and ended_at is null and not lost and started_at < now() - interval '16 hours';
  if exists (select 1 from public.shop_shifts s where s.user_id = u.user_id and s.ended_at is null and not s.lost) then
    raise exception using errcode = '22023', message = 'shift_open'; end if;
  v_person := u.person_id;
  if v_person is null then
    insert into public.persons(full_name, note) values (left(coalesce(nullif(btrim(u.full_name), ''), u.email, 'Продавец'), 200), 'Продавец, создано при первой смене')
      returning id into v_person;
    update public.app_users set person_id = v_person where user_id = u.user_id;
  end if;
  select e.id into v_emp from public.employees e
   where e.person_id = v_person and (e.fired_on is null or e.fired_on >= app_private.kyiv_day(now()))
   order by e.in_timesheet desc, e.id limit 1;
  if v_emp is null then
    select coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(u.full_name), ''), u.email) into v_name from public.persons p where p.id = v_person;
    insert into public.employees(full_name, position, dept, person_id, hired_on, sort, in_timesheet, note)
    values (left(coalesce(v_name, 'Продавец'), 200), 'Продавець', 'Магазины', v_person, app_private.kyiv_day(now()),
            (select coalesce(max(sort), 0) + 1 from public.employees), true, 'Карточка создана сама при первой смене продавца')
    returning id into v_emp;
  end if;
  insert into public.shop_shifts(user_id, employee_id, point_id) values (u.user_id, v_emp, v_pt);
  return public.shop_shift_state();
end $f$;
revoke all on function public.shop_shift_start() from public, anon;
grant execute on function public.shop_shift_start() to authenticated;

create or replace function public.shop_shift_end() returns jsonb
  language plpgsql security definer set search_path to '' as $f$
declare v_id bigint; v_t0 timestamptz;
begin
  if not app_private.me_active() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select s.id, s.started_at into v_id, v_t0 from public.shop_shifts s where s.user_id = auth.uid() and s.ended_at is null and not s.lost;
  if v_id is null then raise exception using errcode = '22023', message = 'no_shift'; end if;
  if v_t0 < now() - interval '16 hours' then
    update public.shop_shifts set lost = true where id = v_id;
    return public.shop_shift_state();   -- время конца поставит бухгалтер
  end if;
  update public.shop_shifts set ended_at = greatest(now(), started_at + interval '1 second'), ended_by = 'self' where id = v_id;
  return public.shop_shift_state();
end $f$;
revoke all on function public.shop_shift_end() from public, anon;
grant execute on function public.shop_shift_end() to authenticated;

-- бухгалтер ставит конец смене, которую продавец забыл закрыть
create or replace function public.shop_shift_fix(p_id bigint, p_end timestamptz) returns integer
  language plpgsql security definer set search_path to '' as $f$
declare s record;
begin
  if not app_private.acc_edit('salary.sheet') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into s from public.shop_shifts x where x.id = p_id;
  if s.id is null or not app_private.emp_ok(s.employee_id) then raise exception using errcode = '22023', message = 'no_shift'; end if;
  if s.ended_at is not null then raise exception using errcode = '22023', message = 'shift_closed'; end if;
  if p_end is null or p_end <= s.started_at or p_end > now() or p_end - s.started_at > interval '24 hours' then
    raise exception using errcode = '22023', message = 'bad_end'; end if;
  if exists (select 1 from public.payroll_sheets m where m.month = date_trunc('month', app_private.kyiv_day(s.started_at))::date and m.status <> 'draft') then
    raise exception using errcode = '22023', message = 'locked'; end if;
  update public.shop_shifts set ended_at = p_end, ended_by = 'fix', fixed_by = auth.uid(), lost = false where id = p_id;
  return 1;
end $f$;
revoke all on function public.shop_shift_fix(bigint, timestamptz) from public, anon;
grant execute on function public.shop_shift_fix(bigint, timestamptz) to authenticated;

-- табель: открытые смены продавцов и какие клетки поставлены сами
create or replace function app_private.shop_ts_month(p_month date) returns jsonb
  language sql stable security definer set search_path to '' as $f$
  with m as (select date_trunc('month', p_month)::date m0, (date_trunc('month', p_month) + interval '1 month')::date m1)
  select coalesce(jsonb_object_agg(emp::text, x), '{}') from (
    select s.employee_id emp, jsonb_object_agg(extract(day from app_private.kyiv_day(s.started_at))::int::text,
             jsonb_build_object('id', s.id, 'from', to_char(s.started_at at time zone 'Europe/Kyiv', 'HH24:MI'), 'point', p.name,
                                'hours', round((extract(epoch from now() - s.started_at) / 3600)::numeric, 1))) x
      from public.shop_shifts s join public.cash_points p on p.id = s.point_id, m
     where s.ended_at is null and app_private.kyiv_day(s.started_at) >= m.m0 and app_private.kyiv_day(s.started_at) < m.m1
       and app_private.emp_ok(s.employee_id)
     group by s.employee_id) z
$f$;
revoke all on function app_private.shop_ts_month(date) from public, anon, authenticated;

do $$
declare d text;
begin
  d := pg_get_functiondef('app_private.timesheet_month__raw(date)'::regprocedure);
  if position('shop_ts_month' in d) = 0 then
    d := replace(d, '''fleet'', app_private.fleet_ts_month(m0),', '''fleet'', app_private.fleet_ts_month(m0), ''shops'', app_private.shop_ts_month(m0),');
    d := replace(d, '''cells'', coalesce((select jsonb_object_agg(',
      '''auto'', coalesce((select jsonb_agg(extract(day from t.day)::int) from public.timesheet t where t.employee_id = e.id and t.day between m0 and m1 and t.src = ''auto''), ''[]''::jsonb),
        ''cells'', coalesce((select jsonb_object_agg(');
    if position('shop_ts_month' in d) = 0 or position('''auto''' in d) = 0 then raise exception 'timesheet_month__raw: anchor not found'; end if;
    execute d;
  end if;
end $$;
