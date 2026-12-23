-- Доплата водителю за километры (Оля 23.12: «Да, делай так»). Ставку за 1 км задаёт директор в карточке водителя,
-- Выпущено v140 23.12 после «да» Оли (журнал регистрации).
-- сайт её не придумывает. Пусто — доплаты нет. Километры — из закрытых и принятых путевых листов своих рейсов за месяц.
-- В ведомости сайт показывает «за N км × ставка» и ставит сумму в «Премию» по кнопке; вписанную руками премию не трогает.
-- Ставку видит и меняет только тот, у кого есть права на ведомость зарплаты.

alter table public.fleet_drivers add column if not exists km_rate numeric;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'fleet_drivers_km_rate_chk') then
    alter table public.fleet_drivers add constraint fleet_drivers_km_rate_chk check (km_rate is null or (km_rate >= 0 and km_rate <= 1000));
  end if;
end $$;

-- доплата за км по сотрудникам за месяц
create or replace function app_private.fleet_km_pay(p_month date) returns jsonb
  language sql stable security definer set search_path to '' as $f$
  with m as (select date_trunc('month', p_month)::date m0, (date_trunc('month', p_month) + interval '1 month')::date m1),
  k as (select d.employee_id emp, d.id drv, d.km_rate rate, count(*) trips, sum(s.end_odo - s.start_odo) km
          from public.fleet_shifts s join public.fleet_drivers d on d.id = s.driver_id, m
         where s.own and s.status in ('closed', 'accepted') and s.day >= m.m0 and s.day < m.m1
           and d.employee_id is not null and d.km_rate is not null and d.km_rate > 0
           and s.start_odo is not null and s.end_odo is not null and s.end_odo >= s.start_odo
         group by 1, 2, 3)
  select coalesce(jsonb_object_agg(emp::text, x), '{}') from (
    select emp, jsonb_build_object('km', sum(km), 'trips', sum(trips), 'sum', round(sum(km * rate), 2),
           'rates', jsonb_agg(jsonb_build_object('km', km, 'rate', rate) order by drv)) x
      from k where app_private.emp_ok(emp) group by emp) z
$f$;
revoke all on function app_private.fleet_km_pay(date) from public, anon, authenticated;

do $$
declare d text;
begin
  -- ведомость: доплата за км рядом со строками
  d := pg_get_functiondef('app_private.payroll_get__raw(date)'::regprocedure);
  if position('fleet_km_pay' in d) = 0 then
    d := replace(d, '''lines'', r,', '''lines'', r, ''km'', app_private.fleet_km_pay(m0),');
    if position('fleet_km_pay' in d) = 0 then raise exception 'payroll_get__raw: anchor not found'; end if;
    execute d;
  end if;
  -- справочник автопарка: ставка за км — только тем, кто видит ведомость
  d := pg_get_functiondef('app_private.fleet_ref__raw(jsonb)'::regprocedure);
  if position('km_rate' in d) = 0 then
    d := replace(d, '''phone'', d.phone, ''note'', d.note, ''active'', d.active and not d.removed_1c,',
                    '''phone'', d.phone, ''note'', d.note, ''active'', d.active and not d.removed_1c, ''km_rate'', case when app_private.acc_view(''salary.sheet'') then d.km_rate end,');
    d := replace(d, '''drivers'', coalesce((select jsonb_agg(', '''salary'', app_private.acc_view(''salary.sheet''), ''salary_edit'', app_private.acc_edit(''salary.sheet''), ''drivers'', coalesce((select jsonb_agg(');
    if position('km_rate' in d) = 0 or position('salary_edit' in d) = 0 then raise exception 'fleet_ref__raw: anchor not found'; end if;
    execute d;
  end if;
  -- сохранение карточки водителя: ставку меняет только тот, кто меняет ведомость
  d := pg_get_functiondef('app_private.fleet_save__raw(jsonb)'::regprocedure);
  if position('km_rate' in d) = 0 then
    d := replace(d, '  elsif k = ''driver'' then
    update public.fleet_drivers set',
'  elsif k = ''driver'' then
    if p ? ''km_rate'' and not app_private.acc_edit(''salary.sheet'') then raise exception using errcode = ''42501'', message = ''not_allowed''; end if;
    if p ? ''km_rate'' and coalesce(nullif(replace(p->>''km_rate'', '','', ''.''), '''')::numeric, 0) not between 0 and 1000 then raise exception using message = ''bad_amount''; end if;
    update public.fleet_drivers set
      km_rate = case when p ? ''km_rate'' then nullif(nullif(replace(p->>''km_rate'', '','', ''.''), '''')::numeric, 0) else km_rate end,');
    if position('km_rate' in d) = 0 then raise exception 'fleet_save__raw: anchor not found'; end if;
    execute d;
  end if;
end $$;
