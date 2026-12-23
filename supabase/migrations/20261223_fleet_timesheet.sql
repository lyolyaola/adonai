-- Зарплата водителей (план Дота, этап 3; Оля «Да, начинай» 23.12). Порядок расчёта и выплаты не меняем:
-- Выпущено v140 23.12 после «да» Оли (журнал регистрации).
-- зарплата своих водителей считается как сейчас — по табелю (часы × ставка из карточки сотрудника).
-- Путевые листы только подсказывают в табеле: когда водитель начал и закончил смену, рейсы, точки, километры.
-- Часы в табель сами не пишутся и записанное вручную не затираются: человек смотрит подсказку и сам ставит часы.
-- Смена через полночь делится по дням; ночные — с 22:00 до 06:00 (КЗпП ст. 54).
-- Наёмным платят за рейс (уже есть в приёме денег) — в табель не идут. Водитель без связи с сотрудником — предупреждение, не ноль.

create or replace function app_private.fleet_ts_month(p_month date) returns jsonb
  language sql stable security definer set search_path to '' as $f$
  with m as (select date_trunc('month', p_month)::date m0, (date_trunc('month', p_month) + interval '1 month')::date m1),
  sh as (
    select s.id, s.no, s.day, s.status, s.own, s.driver_id, dr.name driver, dr.employee_id emp,
           (s.started_at at time zone 'Europe/Kyiv') t0, (s.ended_at at time zone 'Europe/Kyiv') t1,
           case when s.end_odo >= s.start_odo then s.end_odo - s.start_odo end km,
           (select count(*) from public.fleet_shift_stops x where x.shift_id = s.id and x.done_at is not null) stops
      from public.fleet_shifts s join public.fleet_drivers dr on dr.id = s.driver_id, m
     where s.status <> 'cancelled' and s.started_at is not null
       and (s.started_at at time zone 'Europe/Kyiv')::date < m.m1
       and coalesce(s.ended_at at time zone 'Europe/Kyiv', s.started_at at time zone 'Europe/Kyiv')::date >= m.m0),
  -- кусок смены в каждом календарном дне
  part as (
    select sh.*, d::date dd, greatest(sh.t0, d) a, least(sh.t1, d + interval '1 day') b
      from sh, m, generate_series(sh.t0::date, coalesce(sh.t1, sh.t0)::date, interval '1 day') d
     where sh.t1 is not null and d::date >= m.m0 and d::date < m.m1),
  hrs as (
    select part.*, extract(epoch from (b - a)) / 3600 tot,
           (extract(epoch from greatest(interval '0', least(b, dd + interval '6 hours') - greatest(a, dd::timestamp))) +
            extract(epoch from greatest(interval '0', least(b, dd + interval '1 day') - greatest(a, dd + interval '22 hours')))) / 3600 night
      from part where b > a),
  cells as (
    select emp, extract(day from dd)::int d, jsonb_agg(jsonb_build_object('no', no, 'from', to_char(a, 'HH24:MI'), 'to', to_char(b, 'HH24:MI'),
             'cross', t0::date <> t1::date, 'h', round((tot - night)::numeric, 2), 'n', round(night::numeric, 2),
             'stops', case when dd = t0::date then stops end, 'km', case when dd = t0::date then km end, 'own', own) order by a) trips
      from hrs where emp is not null group by emp, dd),
  open_ as (
    select emp, extract(day from t0::date)::int d, jsonb_agg(jsonb_build_object('no', no, 'from', to_char(t0, 'HH24:MI'), 'open', true, 'own', own)) trips
      from sh, m where t1 is null and emp is not null and t0::date >= m.m0 group by emp, t0::date)
  select jsonb_build_object(
    'trips', coalesce((select jsonb_object_agg(emp::text, x) from (select emp, jsonb_object_agg(d::text, trips) x
        from (select emp, d, trips from cells union all select emp, d, trips from open_) z
       where app_private.emp_ok(emp) group by emp) y), '{}'),
    -- свои рейсы водителей без карточки сотрудника: часы в табель не попадут
    'unlinked', coalesce((select jsonb_agg(jsonb_build_object('driver_id', driver_id, 'driver', driver, 'trips', n) order by driver)
        from (select driver_id, driver, count(*) n from sh where own and emp is null group by 1, 2) z), '[]'),
    -- наёмные рейсы у водителя, который есть в табеле: проверить, не платим ли дважды
    'hired', coalesce((select jsonb_agg(jsonb_build_object('employee_id', emp, 'driver', driver, 'trips', n) order by driver)
        from (select emp, driver, count(*) n from sh where not own and emp is not null and app_private.emp_ok(emp) group by 1, 2) z), '[]'),
    -- связан с сотрудником, но сотрудника нет в табеле этого месяца
    'not_in_ts', coalesce((select jsonb_agg(jsonb_build_object('employee_id', e.id, 'name', e.full_name) order by e.full_name)
        from public.employees e, m where app_private.emp_ok(e.id) and e.id in (select emp from sh where own and emp is not null)
         and not (coalesce(e.in_timesheet, false) and (e.hired_on is null or e.hired_on < m.m1) and (e.fired_on is null or e.fired_on >= m.m0))), '[]'))
$f$;
revoke all on function app_private.fleet_ts_month(date) from public, anon, authenticated;

-- табель за месяц: добавить подсказки из путевых листов (кто видит табель — тот видит и их)
do $$
declare d text;
begin
  d := pg_get_functiondef('app_private.timesheet_month__raw(date)'::regprocedure);
  if position('fleet_ts_month' in d) = 0 then
    d := replace(d, 'return jsonb_build_object(''month'', m0,', 'return jsonb_build_object(''month'', m0, ''fleet'', app_private.fleet_ts_month(m0),');
    if position('fleet_ts_month' in d) = 0 then raise exception 'timesheet_month__raw: anchor not found'; end if;
    execute d;
  end if;
end $$;
