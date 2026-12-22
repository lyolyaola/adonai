-- Отчёт водителя (путевой лист) с телефона (Оля, 15–22.12.2026).
-- Утром: маршрут, машина, фото спидометра (только своя машина). Точки на сегодня — клиенты из сегодняшних реализаций
-- этого маршрута в один-эс, а если их нет — постоянные точки маршрута. На точке: «Был» и сколько денег взял.
-- В пути: расходы из собранных денег (заправка, запчасти и др.) с фото чека. Вечером: фото спидометра.
-- Сайт сам считает: собрано, потрачено, оплата наёмному за рейс, сколько сдать в кассу.
-- Экспедитор сам пересчитывает деньги, поэтому суммы он видит (Оля 20.12). Время первого и последнего фото — для табеля.

create sequence if not exists public.fleet_shift_no;
create table if not exists public.fleet_shifts (
  id bigint generated always as identity primary key,
  no text not null unique default ('ПЛ-' || lpad(nextval('public.fleet_shift_no')::text, 6, '0')),
  day date not null default (now() at time zone 'Europe/Kyiv')::date,
  driver_id bigint not null references public.fleet_drivers(id),
  route_id bigint references public.fleet_routes(id),
  vehicle_id bigint references public.fleet_vehicles(id),
  own boolean not null default true,
  started_at timestamptz not null default now(), start_odo int check (start_odo >= 0), start_photo text,
  ended_at timestamptz, end_odo int check (end_odo >= 0), end_photo text,
  status text not null default 'open' check (status in ('open','closed','accepted','cancelled')),
  pay_trip numeric(12,2) check (pay_trip >= 0), desk_id uuid references public.cash_desks(id),
  note text, created_by uuid default auth.uid(), updated_at timestamptz not null default now());
create index if not exists fleet_shifts_day on public.fleet_shifts(day desc);
create index if not exists fleet_shifts_driver on public.fleet_shifts(driver_id, day desc);
create unique index if not exists fleet_shifts_one_open on public.fleet_shifts(driver_id) where status = 'open';

create table if not exists public.fleet_shift_stops (
  id bigint generated always as identity primary key,
  shift_id bigint not null references public.fleet_shifts(id) on delete cascade,
  counterparty_id bigint not null references public.counterparties(id),
  sort int not null default 0, planned numeric(14,2), extra boolean not null default false,
  done_at timestamptz, amount numeric(14,2) check (amount >= 0), note text,
  unique (shift_id, counterparty_id));
create index if not exists fleet_shift_stops_shift on public.fleet_shift_stops(shift_id);

create table if not exists public.fleet_shift_costs (
  id bigint generated always as identity primary key,
  shift_id bigint not null references public.fleet_shifts(id) on delete cascade,
  kind text not null check (kind in ('fuel','parts','repair','wash','parking','other')),
  amount numeric(12,2) not null check (amount > 0), liters numeric(8,2) check (liters > 0), odo int,
  photo text, ai jsonb, note text, at timestamptz not null default now(), cancelled_at timestamptz);
create index if not exists fleet_shift_costs_shift on public.fleet_shift_costs(shift_id);

-- Водитель — тот, чей вход связан с карточкой водителя.
create or replace function app_private.fleet_me() returns bigint language sql stable security definer set search_path to '' as $$
  select d.id from public.fleet_drivers d where d.user_id = auth.uid() and d.active and app_private.has_section('fleet') $$;

do $$ declare t text; begin
  foreach t in array array['fleet_shifts','fleet_shift_stops','fleet_shift_costs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists mfa_gate on public.%I', t);
    execute format('create policy mfa_gate on public.%I as restrictive for all to authenticated using ((select app_private.aal_ok())) with check ((select app_private.aal_ok()))', t);
    execute format('revoke insert, update, delete on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
drop policy if exists fleet_read on public.fleet_shifts;
create policy fleet_read on public.fleet_shifts for select to authenticated using (
  (select app_private.fleet_manage()) or (select app_private.is_director()) or driver_id = (select app_private.fleet_me()));
drop policy if exists fleet_read on public.fleet_shift_stops;
create policy fleet_read on public.fleet_shift_stops for select to authenticated using (shift_id in (select s.id from public.fleet_shifts s));
drop policy if exists fleet_read on public.fleet_shift_costs;
create policy fleet_read on public.fleet_shift_costs for select to authenticated using (shift_id in (select s.id from public.fleet_shifts s));

drop trigger if exists audit_row on public.fleet_shifts;
create trigger audit_row after insert or update or delete on public.fleet_shifts for each row execute function app_private.audit_row('fleet', '');
drop trigger if exists audit_row on public.fleet_shift_stops;
create trigger audit_row after insert or update or delete on public.fleet_shift_stops for each row execute function app_private.audit_row('fleet', 'sort');
drop trigger if exists audit_row on public.fleet_shift_costs;
create trigger audit_row after insert or update or delete on public.fleet_shift_costs for each row execute function app_private.audit_row('fleet', 'ai');
drop trigger if exists no_delete on public.fleet_shifts;
create trigger no_delete before delete on public.fleet_shifts for each row execute function app_private.no_delete();
drop trigger if exists no_delete on public.fleet_shift_costs;
create trigger no_delete before delete on public.fleet_shift_costs for each row execute function app_private.no_delete();

-- Фото спидометров и чеков: водитель кладёт в папку своей смены, видят он и те, кто ведёт автопарк.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fleet-photos', 'fleet-photos', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;
drop policy if exists "fleet photos read" on storage.objects;
create policy "fleet photos read" on storage.objects for select to authenticated using (bucket_id = 'fleet-photos'
  and ((select app_private.fleet_manage()) or (select app_private.is_director())
       or split_part(name, '/', 1) = (select app_private.fleet_me())::text));
drop policy if exists "fleet photos add" on storage.objects;
create policy "fleet photos add" on storage.objects for insert to authenticated with check (bucket_id = 'fleet-photos'
  and ((select app_private.fleet_manage()) or split_part(name, '/', 1) = (select app_private.fleet_me())::text));

-- Итоги смены.
create or replace function app_private.fleet_shift_json(p_id bigint) returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('id', s.id, 'no', s.no, 'day', s.day, 'status', s.status, 'own', s.own,
    'driver_id', s.driver_id, 'driver', d.name, 'route_id', s.route_id, 'route', r.name, 'route_code', r.code,
    'vehicle_id', s.vehicle_id, 'vehicle', concat_ws(' ', v.name, v.plate),
    'started_at', s.started_at, 'start_odo', s.start_odo, 'start_photo', s.start_photo,
    'ended_at', s.ended_at, 'end_odo', s.end_odo, 'end_photo', s.end_photo, 'km', s.end_odo - s.start_odo,
    'desk', k.name, 'note', s.note,
    'stops', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'cp_id', x.counterparty_id, 'name', c.name, 'code', c.no_1c,
        'planned', x.planned, 'extra', x.extra, 'done_at', x.done_at, 'amount', x.amount, 'note', x.note) order by x.sort, x.id)
      from public.fleet_shift_stops x join public.counterparties c on c.id = x.counterparty_id where x.shift_id = s.id), '[]'),
    'costs', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'amount', x.amount, 'liters', x.liters, 'odo', x.odo,
        'photo', x.photo, 'note', x.note, 'at', x.at) order by x.at)
      from public.fleet_shift_costs x where x.shift_id = s.id and x.cancelled_at is null), '[]'),
    'collected', (select coalesce(sum(x.amount), 0) from public.fleet_shift_stops x where x.shift_id = s.id),
    'spent', (select coalesce(sum(x.amount), 0) from public.fleet_shift_costs x where x.shift_id = s.id and x.cancelled_at is null),
    'extra_stops', (select count(*) from public.fleet_shift_stops x where x.shift_id = s.id and x.extra and x.done_at is not null),
    'pay_trip', s.pay_trip,
    'to_hand', (select coalesce(sum(x.amount), 0) from public.fleet_shift_stops x where x.shift_id = s.id)
             - (select coalesce(sum(x.amount), 0) from public.fleet_shift_costs x where x.shift_id = s.id and x.cancelled_at is null)
             - coalesce(s.pay_trip, 0))
  from public.fleet_shifts s join public.fleet_drivers d on d.id = s.driver_id
  left join public.fleet_routes r on r.id = s.route_id left join public.fleet_vehicles v on v.id = s.vehicle_id
  left join public.cash_desks k on k.id = s.desk_id where s.id = p_id $$;

-- Оплата наёмному за рейс: цена маршрута + доплата за каждую лишнюю точку (точку не из списка маршрута).
create or replace function app_private.fleet_pay_trip(p_id bigint) returns void language sql security definer set search_path to '' as $$
  update public.fleet_shifts s set pay_trip = case when s.own then null else
      r.price + coalesce(r.extra_point, 0) * (select count(*) from public.fleet_shift_stops x where x.shift_id = s.id and x.extra and x.done_at is not null) end
    from public.fleet_routes r where s.id = p_id and r.id = s.route_id and s.status = 'open' $$;

-- Экран водителя: его открытая смена, маршруты и машины для начала, последний пробег машин.
create or replace function public.fleet_my_day() returns jsonb language plpgsql security definer set search_path to '' as $$
declare me bigint := app_private.fleet_me(); sh bigint;
begin
  if me is null then return jsonb_build_object('driver', null, 'manage', app_private.fleet_manage()); end if;
  select id into sh from public.fleet_shifts where driver_id = me and status = 'open';
  return jsonb_build_object(
    'driver', (select jsonb_build_object('id', d.id, 'name', d.name, 'vehicle_id', d.vehicle_id) from public.fleet_drivers d where d.id = me),
    'shift', case when sh is not null then app_private.fleet_shift_json(sh) end,
    'last', (select jsonb_build_object('route_id', s.route_id, 'vehicle_id', s.vehicle_id) from public.fleet_shifts s where s.driver_id = me and s.status <> 'cancelled' order by s.started_at desc limit 1),
    'routes', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'code', r.code, 'name', r.name,
        'today', (select count(distinct split_part(o.data->>'Контрагент', ':', 2)) from public.onec_raw o where o.meta = 'Документ.РеализацияТоваровУслуг' and o.kind = 'doc'
                  and not o.removed and o.doc_at >= (now() at time zone 'Europe/Kyiv')::date::timestamp at time zone 'Europe/Kyiv' and split_part(o.data->>'PRO1C_Регион', ':', 2) = r.code_1c))
        order by r.name) from public.fleet_routes r where r.active and not r.removed_1c and r.docs60 > 0), '[]'),
    'vehicles', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'plate', v.plate, 'own', coalesce(v.own, v.own_auto, true),
        'odo', (select coalesce(s.end_odo, s.start_odo) from public.fleet_shifts s where s.vehicle_id = v.id and s.status <> 'cancelled' and coalesce(s.end_odo, s.start_odo) is not null order by s.started_at desc limit 1))
        order by v.plate) from public.fleet_vehicles v where v.active and not v.removed_1c), '[]'));
end $$;
grant execute on function public.fleet_my_day() to authenticated;

-- Начать смену. Точки: сегодняшние реализации маршрута в один-эс (с суммой), иначе постоянные точки маршрута.
create or replace function public.fleet_shift_start(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare me bigint := app_private.fleet_me(); r public.fleet_routes; v public.fleet_vehicles; sid bigint; own boolean; odo int := nullif(p->>'odo', '')::int;
  d0 timestamptz := (now() at time zone 'Europe/Kyiv')::date::timestamp at time zone 'Europe/Kyiv'; n int;
begin
  if me is null then raise exception using errcode = '42501', message = 'not_driver'; end if;
  if exists (select 1 from public.fleet_shifts where driver_id = me and status = 'open') then raise exception using message = 'shift_open'; end if;
  select * into r from public.fleet_routes where id = (p->>'route_id')::bigint and active;
  if r.id is null then raise exception using message = 'no_route'; end if;
  select * into v from public.fleet_vehicles where id = nullif(p->>'vehicle_id', '')::bigint and active;
  own := coalesce(v.own, v.own_auto, v.id is not null);
  if own and odo is null then raise exception using message = 'no_odo'; end if;
  if own and coalesce(p->>'photo', '') = '' then raise exception using message = 'no_photo'; end if;
  insert into public.fleet_shifts (driver_id, route_id, vehicle_id, own, start_odo, start_photo, desk_id)
  values (me, r.id, v.id, own, case when own then odo end, nullif(p->>'photo', ''), r.desk_id) returning id into sid;
  insert into public.fleet_shift_stops (shift_id, counterparty_id, sort, planned)
  select sid, pt.counterparty_id, row_number() over (order by min(o.doc_at)), sum((o.data->>'СуммаДокумента')::numeric)
    from public.onec_raw o join public.onec_partners pt on pt.code_1c = split_part(o.data->>'Контрагент', ':', 2) and pt.counterparty_id is not null
   where o.meta = 'Документ.РеализацияТоваровУслуг' and o.kind = 'doc' and not o.removed and o.doc_at >= d0
     and split_part(o.data->>'PRO1C_Регион', ':', 2) = r.code_1c
   group by pt.counterparty_id;
  get diagnostics n = row_count;
  if n = 0 then
    insert into public.fleet_shift_stops (shift_id, counterparty_id, sort)
    select sid, rp.counterparty_id, rp.sort from public.fleet_route_points rp
     where rp.route_id = r.id and not rp.hidden and (rp.docs60 > 0 or rp.manual) order by rp.sort limit 80;
  end if;
  perform app_private.fleet_pay_trip(sid);
  return app_private.fleet_shift_json(sid);
end $$;
grant execute on function public.fleet_shift_start(jsonb) to authenticated;

-- Точка: был, сколько взял денег. Точку не из списка можно добавить — это «лишняя точка».
create or replace function public.fleet_stop_save(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare me bigint := app_private.fleet_me(); sid bigint := (p->>'shift_id')::bigint; x bigint := nullif(p->>'stop_id', '')::bigint;
begin
  if me is null and not app_private.fleet_manage() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not exists (select 1 from public.fleet_shifts where id = sid and status = 'open' and (driver_id = me or app_private.fleet_manage())) then
    raise exception using message = 'shift_closed'; end if;
  if x is null then
    insert into public.fleet_shift_stops (shift_id, counterparty_id, sort, extra)
    values (sid, (p->>'cp_id')::bigint, 1000, not exists (select 1 from public.fleet_route_points rp join public.fleet_shifts s on s.route_id = rp.route_id
                                                       where s.id = sid and rp.counterparty_id = (p->>'cp_id')::bigint and not rp.hidden))
    on conflict (shift_id, counterparty_id) do nothing;
  else
    update public.fleet_shift_stops set
      done_at = case when coalesce((p->>'done')::boolean, true) then coalesce(done_at, now()) end,
      amount = case when p ? 'amount' then nullif(p->>'amount', '')::numeric else amount end,
      note = case when p ? 'note' then nullif(btrim(p->>'note'), '') else note end
     where id = x and shift_id = sid;
    if not found then raise exception using message = 'not_found'; end if;
  end if;
  perform app_private.fleet_pay_trip(sid);
  return app_private.fleet_shift_json(sid);
end $$;
grant execute on function public.fleet_stop_save(jsonb) to authenticated;

-- Расход из собранных денег (заправка, запчасти…), с фото чека. Отменить можно, удалить — нет.
create or replace function public.fleet_cost_save(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare me bigint := app_private.fleet_me(); sid bigint := (p->>'shift_id')::bigint;
begin
  if me is null and not app_private.fleet_manage() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not exists (select 1 from public.fleet_shifts where id = sid and status = 'open' and (driver_id = me or app_private.fleet_manage())) then
    raise exception using message = 'shift_closed'; end if;
  if p ? 'cancel' then
    update public.fleet_shift_costs set cancelled_at = now() where id = (p->>'cancel')::bigint and shift_id = sid and cancelled_at is null;
  else
    if coalesce(p->>'photo', '') = '' then raise exception using message = 'no_photo'; end if;
    if coalesce(nullif(p->>'amount', '')::numeric, 0) <= 0 then raise exception using message = 'bad_amount'; end if;
    insert into public.fleet_shift_costs (shift_id, kind, amount, liters, odo, photo, ai, note)
    values (sid, coalesce(nullif(p->>'kind', ''), 'other'), (p->>'amount')::numeric, nullif(p->>'liters', '')::numeric,
            nullif(p->>'odo', '')::int, p->>'photo', case when jsonb_typeof(p->'ai') = 'object' then p->'ai' end, nullif(btrim(p->>'note'), ''));
  end if;
  return app_private.fleet_shift_json(sid);
end $$;
grant execute on function public.fleet_cost_save(jsonb) to authenticated;

-- Закончить смену: фото спидометра (своя машина). Пробег не меньше утреннего.
create or replace function public.fleet_shift_end(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare me bigint := app_private.fleet_me(); s public.fleet_shifts; odo int := nullif(p->>'odo', '')::int;
begin
  select * into s from public.fleet_shifts where id = (p->>'shift_id')::bigint and status = 'open' and (driver_id = me or app_private.fleet_manage());
  if s.id is null then raise exception using message = 'shift_closed'; end if;
  if s.own and odo is null then raise exception using message = 'no_odo'; end if;
  if s.own and coalesce(p->>'photo', '') = '' then raise exception using message = 'no_photo'; end if;
  if s.own and odo < s.start_odo then raise exception using message = 'odo_less'; end if;
  perform app_private.fleet_pay_trip(s.id);
  update public.fleet_shifts set status = 'closed', ended_at = now(), end_odo = case when s.own then odo end, end_photo = nullif(p->>'photo', ''),
    note = coalesce(nullif(btrim(p->>'note'), ''), note), updated_at = now() where id = s.id;
  return app_private.fleet_shift_json(s.id);
end $$;
grant execute on function public.fleet_shift_end(jsonb) to authenticated;

-- Журнал путевых листов для тех, кто ведёт автопарк; водитель видит свои.
create or replace function public.fleet_shifts_list(p jsonb default '{}') returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare me bigint := app_private.fleet_me(); a date := coalesce(nullif(p->>'from', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  b date := coalesce(nullif(p->>'to', '')::date, a);
begin
  if not app_private.has_section('fleet') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return coalesce((select jsonb_agg(app_private.fleet_shift_json(s.id) - 'stops' - 'costs' order by s.started_at desc)
    from public.fleet_shifts s where s.day between a and b and s.status <> 'cancelled'
     and (app_private.fleet_manage() or app_private.is_director() or s.driver_id = me)), '[]');
end $$;
grant execute on function public.fleet_shifts_list(jsonb) to authenticated;

create or replace function public.fleet_shift_get(p_id bigint) returns jsonb language sql stable security definer set search_path to '' as $$
  select case when exists (select 1 from public.fleet_shifts s where s.id = p_id and app_private.has_section('fleet')
    and (app_private.fleet_manage() or app_private.is_director() or s.driver_id = app_private.fleet_me()))
  then app_private.fleet_shift_json(p_id) end $$;
grant execute on function public.fleet_shift_get(bigint) to authenticated;
