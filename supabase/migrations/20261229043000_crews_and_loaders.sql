-- CREWS-001: Экипажи (водитель + грузчик), ежедневная ведомость грузчиков (600 ₴), выдача из кассы и табель месяца.
begin;

-- 1. Справочник экипажей (пара: водитель-экспедитор + его постоянный грузчик)
create table if not exists public.crews (
  id bigint generated always as identity primary key,
  sort_order int not null default 100,
  driver_name text not null,
  driver_role text not null default 'Экспедитор-водитель',
  driver_user_id uuid references public.app_users(user_id) on delete set null,
  fleet_driver_id bigint references public.fleet_drivers(id) on delete set null,
  default_loader_name text not null default '',
  default_loader_role text not null default 'Грузчик',
  default_route_name text not null default '',
  default_hours numeric(4,1) not null default 8,
  default_loader_rate numeric(10,2) not null default 600,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.crews enable row level security;
revoke all on public.crews from public, anon, authenticated;

-- 2. Ежедневная ведомость работы экипажа (часы водителя, грузчик, маршрут, подмена, выдача кассиром)
create table if not exists public.crew_days (
  id bigint generated always as identity primary key,
  crew_id bigint not null references public.crews(id) on delete cascade,
  day date not null,
  route_name text not null default '',
  driver_status text not null default 'work' check (driver_status in ('work', 'off')),
  driver_hours numeric(4,1) not null default 8 check (driver_hours >= 0 and driver_hours <= 24),
  loader_mode text not null default 'regular' check (loader_mode in ('regular', 'custom', 'self', 'none')),
  loader_name text not null default '',
  loader_hours numeric(4,1) not null default 8 check (loader_hours >= 0 and loader_hours <= 24),
  loader_pay numeric(10,2) not null default 600 check (loader_pay >= 0 and loader_pay <= 50000),
  receiver_type text not null default 'loader' check (receiver_type in ('loader', 'driver')),
  sub_note text not null default '',
  note text not null default '',
  paid_at timestamptz,
  paid_by uuid,
  paid_by_name text not null default '',
  paid_desk_id uuid references public.cash_desks(id) on delete set null,
  cash_op_id bigint references public.cash_ops(id) on delete set null,
  updated_by uuid,
  updated_by_name text not null default '',
  updated_at timestamptz not null default now(),
  unique (crew_id, day)
);
create index if not exists crew_days_day_idx on public.crew_days (day desc, crew_id);
alter table public.crew_days enable row level security;
revoke all on public.crew_days from public, anon, authenticated;

-- 3. Стартовые 6 экипажей по текущему табелю (только если таблица ещё пуста)
insert into public.crews (sort_order, driver_name, driver_role, fleet_driver_id, default_loader_name, default_loader_role, default_hours, default_loader_rate)
select * from (values
  (10, 'Солоха Андрей',        'Экспедитор-водитель', null::bigint, 'Радченко Олег',               'Грузчик',             8.0::numeric, 600.00::numeric),
  (20, 'Калишенко Александр',  'Экспедитор-водитель', null::bigint, '',                            'Грузчик',             8.0::numeric, 600.00::numeric),
  (30, 'Кащич Олег',           'Экспедитор-водитель', null::bigint, '',                            'Грузчик',             8.0::numeric, 600.00::numeric),
  (40, 'Мокрый Сергей',        'Водитель',            (select id from public.fleet_drivers where name ilike 'Мокрий%' limit 1), 'Шиндель Максим', 'Экспедитор-грузчик', 8.0::numeric, 600.00::numeric),
  (50, 'Вороновский Юра',      'Экспедитор-водитель', null::bigint, 'Вороновский Юра',             'Грузчик',             8.0::numeric, 600.00::numeric),
  (60, 'Нос Виктор',           'Экспедитор-водитель', null::bigint, 'Билан Александр Николаевич',  'Грузчик',             8.0::numeric, 600.00::numeric)
) as seed(sort_order, driver_name, driver_role, fleet_driver_id, default_loader_name, default_loader_role, default_hours, default_loader_rate)
where not exists (select 1 from public.crews);

-- 4. Права доступа
create or replace function app_private.crew_can_view() returns boolean
language sql stable security definer set search_path to '' as $$
  select app_private.is_owner()
      or app_private.is_boss()
      or app_private.has_section('fleet')
      or app_private.has_section('cash')
      or app_private.has_section('salary')
      or exists (select 1 from public.crews c where c.driver_user_id = auth.uid() and c.active)
$$;

create or replace function app_private.crew_can_edit() returns boolean
language sql stable security definer set search_path to '' as $$
  select app_private.is_owner()
      or app_private.is_boss()
      or (not app_private.is_director() and (
           app_private.has_section('fleet')
        or app_private.has_section('cash')
        or app_private.has_section('salary')
      ))
$$;

create or replace function app_private.crew_can_pay() returns boolean
language sql stable security definer set search_path to '' as $$
  select app_private.is_owner()
      or app_private.is_boss()
      or (not app_private.is_director() and app_private.has_section('cash'))
$$;

-- 5. Загрузка дня: все экипажи + записи за дату + маршруты + прошлые грузчики + кассы + сверка 1С
create or replace function public.crews_day_get(p jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare
  v_uid uuid := auth.uid();
  v_day date := coalesce(nullif(p ->> 'day', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  v_from timestamptz := (v_day::timestamp at time zone 'Europe/Kyiv');
  v_to timestamptz := ((v_day + 1)::timestamp at time zone 'Europe/Kyiv');
  v_can_edit boolean := app_private.crew_can_edit();
  v_can_pay boolean := app_private.crew_can_pay();
  v_onec_cnt int := 0;
  v_onec_sum numeric := 0;
begin
  perform app_private.sec_gate();
  if v_uid is null or not app_private.crew_can_view() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  -- Сколько обезличенных начислений «ЗП общая грузчик» прошло в 1С за эту дату (для сверки)
  select count(*)::int, coalesce(sum(coalesce((u ->> 'Сумма')::numeric, 0)), 0)
    into v_onec_cnt, v_onec_sum
    from public.onec_raw d,
         jsonb_array_elements(coalesce(d.data -> 'ТЧ.Услуги', '[]'::jsonb)) u
   where d.kind = 'doc' and not d.removed
     and d.meta = 'Документ.ПоступлениеТоваровУслуг'
     and d.doc_at >= v_from and d.doc_at < v_to
     and coalesce(u ->> 'Содержание', '') ilike '%грузчик%';

  return jsonb_build_object(
    'day', v_day,
    'can_edit', v_can_edit,
    'can_pay', v_can_pay,
    'is_boss', app_private.is_owner() or app_private.is_boss() or app_private.has_section('salary'),
    'onec_loaders', jsonb_build_object('count', coalesce(v_onec_cnt, 0), 'sum', coalesce(v_onec_sum, 0)),
    'desks', coalesce((
      select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name) order by d.name)
      from public.cash_desks d where d.active
    ), '[]'::jsonb),
    'routes', coalesce((
      select jsonb_agg(r.name order by r.name)
      from (
        select distinct btrim(name) as name from public.fleet_routes where nullif(btrim(name), '') is not null
        union
        select distinct btrim(route_name) from public.crew_days where nullif(btrim(route_name), '') is not null
      ) r
    ), '[]'::jsonb),
    'known_loaders', coalesce((
      select jsonb_agg(n order by n)
      from (
        select distinct btrim(default_loader_name) as n from public.crews where nullif(btrim(default_loader_name), '') is not null
        union
        select distinct btrim(loader_name) as n from public.crew_days where nullif(btrim(loader_name), '') is not null
      ) q
    ), '[]'::jsonb),
    'users', case when app_private.is_owner() or app_private.is_boss() then coalesce((
      select jsonb_agg(jsonb_build_object('id', u.user_id, 'name', coalesce(nullif(btrim(u.full_name), ''), u.email)) order by coalesce(nullif(btrim(u.full_name), ''), u.email))
      from public.app_users u where u.status = 'active'
    ), '[]'::jsonb) else '[]'::jsonb end,
    'crews', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id,
        'sort_order', c.sort_order,
        'driver_name', c.driver_name,
        'driver_role', c.driver_role,
        'driver_user_id', c.driver_user_id,
        'is_mine', c.driver_user_id = v_uid,
        'default_loader_name', c.default_loader_name,
        'default_loader_role', c.default_loader_role,
        'default_route_name', c.default_route_name,
        'default_hours', c.default_hours,
        'default_loader_rate', c.default_loader_rate,
        'active', c.active,
        'entry', case when cd.id is null then null else jsonb_build_object(
          'id', cd.id,
          'route_name', cd.route_name,
          'driver_status', cd.driver_status,
          'driver_hours', cd.driver_hours,
          'loader_mode', cd.loader_mode,
          'loader_name', cd.loader_name,
          'loader_hours', cd.loader_hours,
          'loader_pay', cd.loader_pay,
          'receiver_type', cd.receiver_type,
          'sub_note', cd.sub_note,
          'note', cd.note,
          'paid_at', cd.paid_at,
          'paid_by_name', cd.paid_by_name,
          'paid_desk_id', cd.paid_desk_id,
          'paid_desk_name', (select dk.name from public.cash_desks dk where dk.id = cd.paid_desk_id),
          'cash_op_id', cd.cash_op_id,
          'updated_by_name', cd.updated_by_name,
          'updated_at', cd.updated_at
        ) end
      ) order by (c.driver_user_id = v_uid) desc, c.sort_order, c.id)
      from public.crews c
      left join public.crew_days cd on cd.crew_id = c.id and cd.day = v_day
      where c.active or cd.id is not null
    ), '[]'::jsonb)
  );
end $$;

-- 6. Сохранение записи экипажа за день
create or replace function public.crew_day_save(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  v_uid uuid := auth.uid();
  v_crew_id bigint := nullif(p ->> 'crew_id', '')::bigint;
  v_day date := coalesce(nullif(p ->> 'day', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  v_crew public.crews;
  v_prev public.crew_days;
  v_route text := left(btrim(coalesce(p ->> 'route_name', '')), 140);
  v_drv_st text := coalesce(nullif(btrim(p ->> 'driver_status'), ''), 'work');
  v_drv_h numeric(4,1) := coalesce(nullif(p ->> 'driver_hours', '')::numeric, 8);
  v_l_mode text := coalesce(nullif(btrim(p ->> 'loader_mode'), ''), 'regular');
  v_l_name text := left(btrim(coalesce(p ->> 'loader_name', '')), 140);
  v_l_h numeric(4,1) := coalesce(nullif(p ->> 'loader_hours', '')::numeric, 8);
  v_l_pay numeric(10,2) := coalesce(nullif(p ->> 'loader_pay', '')::numeric, 600);
  v_recv text := coalesce(nullif(btrim(p ->> 'receiver_type'), ''), 'loader');
  v_sub text := left(btrim(coalesce(p ->> 'sub_note', '')), 200);
  v_note text := left(btrim(coalesce(p ->> 'note', '')), 300);
  v_who text;
  v_row public.crew_days;
begin
  perform app_private.sec_gate();
  if v_uid is null or v_crew_id is null then raise exception 'not_allowed' using errcode = '42501'; end if;

  select * into v_crew from public.crews where id = v_crew_id;
  if v_crew.id is null then raise exception 'not_found'; end if;

  if not app_private.crew_can_edit() and v_crew.driver_user_id is distinct from v_uid then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  if v_drv_st not in ('work', 'off') then v_drv_st := 'work'; end if;
  if v_drv_st = 'off' then v_drv_h := 0; else v_drv_h := greatest(0, least(24, v_drv_h)); end if;

  if v_l_mode not in ('regular', 'custom', 'self', 'none') then v_l_mode := 'regular'; end if;
  if v_l_mode = 'regular' then
    v_l_name := coalesce(nullif(v_l_name, ''), v_crew.default_loader_name);
  elsif v_l_mode = 'self' then
    v_l_name := v_crew.driver_name;
    v_recv := 'driver';
  elsif v_l_mode = 'none' then
    v_l_name := '';
    v_l_h := 0;
    v_l_pay := 0;
  end if;
  if v_l_mode <> 'none' then
    v_l_h := greatest(0, least(24, v_l_h));
    v_l_pay := greatest(0, least(50000, v_l_pay));
  end if;
  if v_recv not in ('loader', 'driver') then v_recv := 'loader'; end if;

  select * into v_prev from public.crew_days where crew_id = v_crew_id and day = v_day;
  if v_prev.id is not null and v_prev.paid_at is not null and v_prev.loader_pay is distinct from v_l_pay then
    raise exception 'already_paid';
  end if;

  select coalesce(nullif(btrim(full_name), ''), 'Сотрудник') into v_who from public.app_users where user_id = v_uid;

  insert into public.crew_days (
    crew_id, day, route_name, driver_status, driver_hours,
    loader_mode, loader_name, loader_hours, loader_pay,
    receiver_type, sub_note, note, updated_by, updated_by_name, updated_at
  ) values (
    v_crew_id, v_day, v_route, v_drv_st, v_drv_h,
    v_l_mode, v_l_name, v_l_h, v_l_pay,
    v_recv, v_sub, v_note, v_uid, v_who, now()
  )
  on conflict (crew_id, day) do update set
    route_name = excluded.route_name,
    driver_status = excluded.driver_status,
    driver_hours = excluded.driver_hours,
    loader_mode = excluded.loader_mode,
    loader_name = excluded.loader_name,
    loader_hours = excluded.loader_hours,
    loader_pay = case when public.crew_days.paid_at is not null then public.crew_days.loader_pay else excluded.loader_pay end,
    receiver_type = excluded.receiver_type,
    sub_note = excluded.sub_note,
    note = excluded.note,
    updated_by = v_uid,
    updated_by_name = v_who,
    updated_at = now()
  returning * into v_row;

  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
  values (v_uid, v_who, 'fleet', 'crew_days', v_row.id::text, 'save',
          left(v_crew.driver_name || ' · ' || coalesce(nullif(v_l_name, ''), 'без грузчика') || ' · ' || v_l_pay::text || ' ₴', 160));

  return jsonb_build_object('ok', true, 'id', v_row.id);
end $$;

-- 7. Выдача денег кассиром по ведомости экипажей (создаёт расход в public.cash_ops)
create or replace function public.crew_day_pay(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  v_uid uuid := auth.uid();
  v_desk_id uuid := nullif(p ->> 'desk_id', '')::uuid;
  v_ids bigint[];
  v_day date := coalesce(nullif(p ->> 'day', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  v_who text;
  v_rec record;
  v_op_id bigint;
  v_paid_cnt int := 0;
  v_paid_sum numeric := 0;
  v_cp_name text;
  v_purpose text;
begin
  perform app_private.sec_gate();
  if v_uid is null or not app_private.crew_can_pay() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if v_desk_id is null or not exists (select 1 from public.cash_desks where id = v_desk_id and active) then
    raise exception 'bad_desk';
  end if;

  if p ? 'entry_id' and nullif(p ->> 'entry_id', '') is not null then
    v_ids := array[(p ->> 'entry_id')::bigint];
  elsif jsonb_typeof(p -> 'entry_ids') = 'array' then
    select array_agg(x::bigint) into v_ids from jsonb_array_elements_text(p -> 'entry_ids') x;
  else
    select array_agg(cd.id) into v_ids
      from public.crew_days cd
     where cd.day = v_day and cd.paid_at is null and cd.loader_mode <> 'none' and cd.loader_pay > 0;
  end if;

  if coalesce(array_length(v_ids, 1), 0) = 0 then
    return jsonb_build_object('ok', true, 'paid_count', 0, 'paid_sum', 0);
  end if;

  select coalesce(nullif(btrim(full_name), ''), 'Кассир') into v_who from public.app_users where user_id = v_uid;

  for v_rec in
    select cd.*, c.driver_name
      from public.crew_days cd
      join public.crews c on c.id = cd.crew_id
     where cd.id = any(v_ids)
       and cd.paid_at is null
       and cd.loader_mode <> 'none'
       and cd.loader_pay > 0
     order by c.sort_order, c.id
     for update of cd
  loop
    v_cp_name := case
      when v_rec.receiver_type = 'driver' then v_rec.driver_name || case when v_rec.loader_mode <> 'self' and v_rec.loader_name <> '' then ' (за грузчика ' || v_rec.loader_name || ')' else ' (грузчик)' end
      else coalesce(nullif(v_rec.loader_name, ''), 'Грузчик (' || v_rec.driver_name || ')')
    end;
    v_purpose := 'Ведомость экипажей (' || to_char(v_rec.day, 'DD.MM.YYYY') || '): '
      || case when v_rec.loader_mode = 'self' then 'водитель за грузчика ' || v_rec.driver_name
              else 'грузчик ' || coalesce(nullif(v_rec.loader_name, ''), '—') || ' · водитель ' || v_rec.driver_name end
      || case when v_rec.route_name <> '' then ' · маршрут ' || v_rec.route_name else '' end
      || case when v_rec.sub_note <> '' then ' · ' || v_rec.sub_note else '' end;

    insert into public.cash_ops (
      desk_id, op_at, direction, kind, amount,
      counterparty_name, purpose, comment, acc,
      entered_by, entered_by_name
    ) values (
      v_desk_id, now(), 'out', 'salary', v_rec.loader_pay,
      left(v_cp_name, 180), left(v_purpose, 300),
      left('экипаж · грузчик' || case when v_rec.route_name <> '' then ' · ' || v_rec.route_name else '' end, 200),
      'mgmt', v_uid, v_who
    ) returning id into v_op_id;

    update public.crew_days
       set paid_at = now(),
           paid_by = v_uid,
           paid_by_name = v_who,
           paid_desk_id = v_desk_id,
           cash_op_id = v_op_id
     where id = v_rec.id;

    v_paid_cnt := v_paid_cnt + 1;
    v_paid_sum := v_paid_sum + v_rec.loader_pay;
  end loop;

  if v_paid_cnt > 0 then
    insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
    values (v_uid, v_who, 'cash', 'crew_days', v_day::text, 'pay',
            'Выдано по ведомости экипажей: ' || v_paid_cnt || ' шт. на ' || v_paid_sum::text || ' ₴');
  end if;

  return jsonb_build_object('ok', true, 'paid_count', v_paid_cnt, 'paid_sum', v_paid_sum);
end $$;

-- 8. Отмена ошибочной выдачи (отменяет и запись в кассе)
create or replace function public.crew_day_unpay(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  v_uid uuid := auth.uid();
  v_id bigint := nullif(p ->> 'entry_id', '')::bigint;
  v_row public.crew_days;
  v_who text;
begin
  perform app_private.sec_gate();
  if v_uid is null or v_id is null or not app_private.crew_can_pay() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  select * into v_row from public.crew_days where id = v_id for update;
  if v_row.id is null or v_row.paid_at is null then
    return jsonb_build_object('ok', false, 'error', 'not_paid');
  end if;

  select coalesce(nullif(btrim(full_name), ''), 'Кассир') into v_who from public.app_users where user_id = v_uid;

  if v_row.cash_op_id is not null then
    update public.cash_ops
       set cancelled_at = now(),
           cancelled_by_name = v_who,
           cancel_reason = 'Отмена выдачи по ведомости экипажей'
     where id = v_row.cash_op_id and cancelled_at is null;
  end if;

  update public.crew_days
     set paid_at = null, paid_by = null, paid_by_name = '', paid_desk_id = null, cash_op_id = null
   where id = v_id;

  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
  values (v_uid, v_who, 'cash', 'crew_days', v_id::text, 'unpay', 'Отмена выдачи ' || v_row.loader_pay::text || ' ₴');

  return jsonb_build_object('ok', true);
end $$;

-- 9. Табель месяца (точно как бумажный лист 1..31 + подмены + сводка по каждому грузчику)
create or replace function public.crews_month_get(p jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare
  v_uid uuid := auth.uid();
  v_mon date := date_trunc('month', coalesce(nullif(p ->> 'month', '')::date, (now() at time zone 'Europe/Kyiv')::date))::date;
  v_next date := (v_mon + interval '1 month')::date;
  v_days int := extract(day from (v_next - interval '1 day'))::int;
begin
  perform app_private.sec_gate();
  if v_uid is null or not app_private.crew_can_view() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'month', v_mon,
    'days_in_month', v_days,
    'crews', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id,
        'driver_name', c.driver_name,
        'driver_role', c.driver_role,
        'default_loader_name', c.default_loader_name,
        'default_loader_role', c.default_loader_role,
        'days', coalesce((
          select jsonb_object_agg(
            extract(day from cd.day)::int::text,
            jsonb_build_object(
              'day', cd.day,
              'route', cd.route_name,
              'drv_st', cd.driver_status,
              'drv_h', cd.driver_hours,
              'ldr_mode', cd.loader_mode,
              'ldr_name', cd.loader_name,
              'ldr_h', cd.loader_hours,
              'ldr_pay', cd.loader_pay,
              'paid', cd.paid_at is not null,
              'sub_note', cd.sub_note
            )
          )
          from public.crew_days cd
          where cd.crew_id = c.id and cd.day >= v_mon and cd.day < v_next
        ), '{}'::jsonb),
        'driver_total_hours', coalesce((select sum(driver_hours) from public.crew_days cd where cd.crew_id = c.id and cd.day >= v_mon and cd.day < v_next and cd.driver_status = 'work'), 0),
        'driver_total_days', coalesce((select count(*)::int from public.crew_days cd where cd.crew_id = c.id and cd.day >= v_mon and cd.day < v_next and cd.driver_status = 'work' and cd.driver_hours > 0), 0),
        'loader_total_hours', coalesce((select sum(loader_hours) from public.crew_days cd where cd.crew_id = c.id and cd.day >= v_mon and cd.day < v_next and cd.loader_mode <> 'none'), 0),
        'loader_total_days', coalesce((select count(*)::int from public.crew_days cd where cd.crew_id = c.id and cd.day >= v_mon and cd.day < v_next and cd.loader_mode <> 'none'), 0),
        'loader_total_pay', coalesce((select sum(loader_pay) from public.crew_days cd where cd.crew_id = c.id and cd.day >= v_mon and cd.day < v_next and cd.loader_mode <> 'none'), 0),
        'loader_paid_sum', coalesce((select sum(loader_pay) from public.crew_days cd where cd.crew_id = c.id and cd.day >= v_mon and cd.day < v_next and cd.paid_at is not null), 0)
      ) order by c.sort_order, c.id)
      from public.crews c
      where c.active or exists (select 1 from public.crew_days cd where cd.crew_id = c.id and cd.day >= v_mon and cd.day < v_next)
    ), '[]'::jsonb),
    'subs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'day', cd.day,
        'driver_name', c.driver_name,
        'route_name', cd.route_name,
        'loader_name', cd.loader_name,
        'sub_note', cd.sub_note
      ) order by cd.day, c.sort_order)
      from public.crew_days cd
      join public.crews c on c.id = cd.crew_id
      where cd.day >= v_mon and cd.day < v_next and nullif(btrim(cd.sub_note), '') is not null
    ), '[]'::jsonb),
    'loaders_summary', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', q.name,
        'days', q.days,
        'hours', q.hours,
        'total_pay', q.total_pay,
        'paid_sum', q.paid_sum
      ) order by q.total_pay desc, q.name)
      from (
        select
          coalesce(nullif(btrim(cd.loader_name), ''), 'Без ФИО (' || c.driver_name || ')') as name,
          count(*)::int as days,
          sum(cd.loader_hours) as hours,
          sum(cd.loader_pay) as total_pay,
          sum(case when cd.paid_at is not null then cd.loader_pay else 0 end) as paid_sum
        from public.crew_days cd
        join public.crews c on c.id = cd.crew_id
        where cd.day >= v_mon and cd.day < v_next and cd.loader_mode <> 'none'
        group by 1
      ) q
    ), '[]'::jsonb)
  );
end $$;

-- 10. Добавление / редактирование экипажа (руководитель / автопарк / зарплата)
create or replace function public.crew_save(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  v_uid uuid := auth.uid();
  v_id bigint := nullif(p ->> 'id', '')::bigint;
  v_drv text := left(btrim(coalesce(p ->> 'driver_name', '')), 140);
  v_drv_role text := left(btrim(coalesce(nullif(p ->> 'driver_role', ''), 'Экспедитор-водитель')), 80);
  v_drv_uid uuid := nullif(p ->> 'driver_user_id', '')::uuid;
  v_ldr text := left(btrim(coalesce(p ->> 'default_loader_name', '')), 140);
  v_ldr_role text := left(btrim(coalesce(nullif(p ->> 'default_loader_role', ''), 'Грузчик')), 80);
  v_route text := left(btrim(coalesce(p ->> 'default_route_name', '')), 140);
  v_hours numeric(4,1) := greatest(1, least(24, coalesce(nullif(p ->> 'default_hours', '')::numeric, 8)));
  v_rate numeric(10,2) := greatest(0, least(50000, coalesce(nullif(p ->> 'default_loader_rate', '')::numeric, 600)));
  v_sort int := coalesce(nullif(p ->> 'sort_order', '')::int, 100);
  v_active boolean := coalesce((p ->> 'active')::boolean, true);
  v_who text;
  v_res public.crews;
begin
  perform app_private.sec_gate();
  if v_uid is null or not app_private.crew_can_edit() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if length(v_drv) < 2 then raise exception 'bad_driver_name'; end if;

  if v_id is null then
    insert into public.crews (
      sort_order, driver_name, driver_role, driver_user_id,
      default_loader_name, default_loader_role, default_route_name,
      default_hours, default_loader_rate, active
    ) values (
      v_sort, v_drv, v_drv_role, v_drv_uid,
      v_ldr, v_ldr_role, v_route,
      v_hours, v_rate, v_active
    ) returning * into v_res;
  else
    update public.crews
       set sort_order = v_sort,
           driver_name = v_drv,
           driver_role = v_drv_role,
           driver_user_id = v_drv_uid,
           default_loader_name = v_ldr,
           default_loader_role = v_ldr_role,
           default_route_name = v_route,
           default_hours = v_hours,
           default_loader_rate = v_rate,
           active = v_active,
           updated_at = now()
     where id = v_id
     returning * into v_res;
    if v_res.id is null then raise exception 'not_found'; end if;
  end if;

  select coalesce(nullif(btrim(full_name), ''), 'Руководитель') into v_who from public.app_users where user_id = v_uid;
  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
  values (v_uid, v_who, 'fleet', 'crews', v_res.id::text, case when v_id is null then 'create' else 'update' end,
          left(v_drv || case when v_ldr <> '' then ' + ' || v_ldr else '' end, 160));

  return jsonb_build_object('ok', true, 'id', v_res.id);
end $$;

revoke all on function app_private.crew_can_view(), app_private.crew_can_edit(), app_private.crew_can_pay() from public, anon, authenticated;
revoke all on function public.crews_day_get(jsonb), public.crew_day_save(jsonb), public.crew_day_pay(jsonb), public.crew_day_unpay(jsonb), public.crews_month_get(jsonb), public.crew_save(jsonb) from public, anon, authenticated;
grant execute on function public.crews_day_get(jsonb), public.crew_day_save(jsonb), public.crew_day_pay(jsonb), public.crew_day_unpay(jsonb), public.crews_month_get(jsonb), public.crew_save(jsonb) to authenticated;

commit;
