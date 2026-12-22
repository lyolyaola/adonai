-- Автопарк: справочник машин, водителей и маршрутов (Оля, 20–22.12.2026).
-- Всё берётся из один-эс (обмен кладёт данные в onec_raw): машины — Справочник.Автомобили, водители — Справочник.Водители,
-- прицепы — Справочник.Прицепы, маршруты — Справочник.Регионы (Оля 22.12: «маршруты, их подставляют в документы»).
-- Точки маршрута — клиенты из реализаций с этим маршрутом за 60 дней. Своя ли машина — по ТТН (автопредприятие: наша организация или контрагент).
-- Адонай хранит своё поверх один-эс: цена маршрута для наёмных, доплата за лишнюю точку, касса, топливо, сроки страховки и техосмотра,
-- вход водителя на сайт. Номера водительских удостоверений не переносим.

create table if not exists public.fleet_vehicles (
  id bigint generated always as identity primary key,
  code_1c text unique, code text, name text not null, model text, plate text, vin text, year int,
  trailer text, place text, driver_id bigint, own boolean, own_auto boolean,
  fuel text check (fuel in ('diesel','petrol','gas','petrol_gas')), tank_l numeric(7,1), norm_l100 numeric(6,2),
  insurance_until date, inspection_until date, note text,
  active boolean not null default true, removed_1c boolean not null default false,
  synced_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now());

create table if not exists public.fleet_drivers (
  id bigint generated always as identity primary key,
  code_1c text unique, code text, name text not null, vehicle_id bigint references public.fleet_vehicles(id) on delete set null,
  employee_id bigint references public.employees(id) on delete set null,
  user_id uuid unique references public.app_users(user_id) on delete set null,
  phone text, note text, active boolean not null default true, removed_1c boolean not null default false,
  synced_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
alter table public.fleet_vehicles drop constraint if exists fleet_vehicles_driver_fk;
alter table public.fleet_vehicles add constraint fleet_vehicles_driver_fk foreign key (driver_id) references public.fleet_drivers(id) on delete set null;

create table if not exists public.fleet_routes (
  id bigint generated always as identity primary key,
  code_1c text unique, code text, name text not null, grp text,
  vehicle_id bigint references public.fleet_vehicles(id) on delete set null,
  driver_id bigint references public.fleet_drivers(id) on delete set null,
  desk_id uuid references public.cash_desks(id) on delete set null,
  price numeric(12,2) check (price >= 0), extra_point numeric(12,2) check (extra_point >= 0),
  docs60 int not null default 0, last_doc date, note text,
  ttn_vehicle_id bigint references public.fleet_vehicles(id) on delete set null,
  ttn_driver_id bigint references public.fleet_drivers(id) on delete set null,
  active boolean not null default true, removed_1c boolean not null default false,
  synced_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now());

create table if not exists public.fleet_route_points (
  route_id bigint not null references public.fleet_routes(id) on delete cascade,
  counterparty_id bigint not null references public.counterparties(id) on delete cascade,
  docs60 int not null default 0, last_doc date, sort int not null default 0,
  hidden boolean not null default false, manual boolean not null default false,
  primary key (route_id, counterparty_id));
create index if not exists fleet_route_points_cp on public.fleet_route_points(counterparty_id);

-- Чтение: раздел «Автопарк». Запись — только через функции ниже.
do $$ declare t text; begin
  foreach t in array array['fleet_vehicles','fleet_drivers','fleet_routes','fleet_route_points'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists fleet_read on public.%I', t);
    execute format('create policy fleet_read on public.%I for select to authenticated using ((select app_private.has_section(''fleet'')))', t);
    execute format('drop policy if exists mfa_gate on public.%I', t);
    execute format('create policy mfa_gate on public.%I as restrictive for all to authenticated using ((select app_private.aal_ok())) with check ((select app_private.aal_ok()))', t);
    execute format('revoke insert, update, delete on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

drop trigger if exists audit_row on public.fleet_vehicles;
create trigger audit_row after insert or update or delete on public.fleet_vehicles for each row execute function app_private.audit_row('fleet', 'synced_at');
drop trigger if exists audit_row on public.fleet_drivers;
create trigger audit_row after insert or update or delete on public.fleet_drivers for each row execute function app_private.audit_row('fleet', 'synced_at');
drop trigger if exists audit_row on public.fleet_routes;
create trigger audit_row after insert or update or delete on public.fleet_routes for each row execute function app_private.audit_row('fleet', 'synced_at,docs60,last_doc,ttn_vehicle_id,ttn_driver_id');
drop trigger if exists no_delete on public.fleet_vehicles;
create trigger no_delete before delete on public.fleet_vehicles for each row execute function app_private.no_delete();
drop trigger if exists no_delete on public.fleet_drivers;
create trigger no_delete before delete on public.fleet_drivers for each row execute function app_private.no_delete();
drop trigger if exists no_delete on public.fleet_routes;
create trigger no_delete before delete on public.fleet_routes for each row execute function app_private.no_delete();

-- Правит справочник: владелец, админ, или «Автопарк» без привязки водителя и не директор.
create or replace function app_private.fleet_manage() returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.is_boss() or (app_private.has_section('fleet')
    and not exists (select 1 from public.fleet_drivers d where d.user_id = auth.uid())
    and not coalesce(app_private.is_director(), false)) $$;

-- Перенос из один-эс. Ничего не удаляет: пропавшее или помеченное на удаление в один-эс помечается removed_1c.
create or replace function app_private.fleet_sync() returns jsonb language plpgsql security definer set search_path to '' as $$
declare nv int; nd int; nr int; np int;
begin
  -- машины
  insert into public.fleet_vehicles (code_1c, code, name, model, plate, vin, year, trailer, place, removed_1c, synced_at)
  select r.id, btrim(r.data->>'Код'), btrim(coalesce(nullif(r.data->>'Наименование',''), r.data->>'Марка', '—')),
         nullif(btrim(r.data->>'Марка'),''), nullif(upper(regexp_replace(r.data->>'ГосНомер', '\s', '', 'g')),''),
         nullif(btrim(r.data->>'ВинКод'),''), nullif((r.data->>'ГодВыпуска')::numeric::int, 0),
         app_private.onec_ref_name(r.data->>'Прицеп'), nullif(btrim(r.data->>'МестоХраненияАвтомобиля'),''),
         r.removed or coalesce((r.data->>'ПометкаУдаления')::boolean, false), now()
    from public.onec_raw r where r.meta = 'Справочник.Автомобили'
  on conflict (code_1c) do update set code = excluded.code, name = excluded.name, model = excluded.model, plate = excluded.plate,
    vin = excluded.vin, year = excluded.year, trailer = excluded.trailer, place = excluded.place, removed_1c = excluded.removed_1c, synced_at = now(),
    updated_at = case when (fleet_vehicles.code, fleet_vehicles.name, fleet_vehicles.model, fleet_vehicles.plate, fleet_vehicles.vin, fleet_vehicles.year,
      fleet_vehicles.trailer, fleet_vehicles.place, fleet_vehicles.removed_1c) is distinct from (excluded.code, excluded.name, excluded.model, excluded.plate,
      excluded.vin, excluded.year, excluded.trailer, excluded.place, excluded.removed_1c) then now() else fleet_vehicles.updated_at end;
  get diagnostics nv = row_count;
  -- водители
  insert into public.fleet_drivers (code_1c, code, name, removed_1c, synced_at)
  select r.id, btrim(r.data->>'Код'), btrim(r.data->>'Наименование'), r.removed or coalesce((r.data->>'ПометкаУдаления')::boolean, false), now()
    from public.onec_raw r where r.meta = 'Справочник.Водители'
  on conflict (code_1c) do update set code = excluded.code, name = excluded.name, removed_1c = excluded.removed_1c, synced_at = now();
  get diagnostics nd = row_count;
  update public.fleet_drivers d set vehicle_id = v.id from public.onec_raw r, public.fleet_vehicles v
   where r.meta = 'Справочник.Водители' and r.id = d.code_1c and v.code_1c = split_part(r.data->>'Автомобиль', ':', 2)
     and d.vehicle_id is distinct from v.id;
  update public.fleet_vehicles v set driver_id = d.id from public.onec_raw r, public.fleet_drivers d
   where r.meta = 'Справочник.Автомобили' and r.id = v.code_1c and d.code_1c = split_part(r.data->>'Водитель', ':', 2)
     and v.driver_id is distinct from d.id;
  -- водитель ↔ сотрудник Адоная по ФИО (только если ещё не связан и совпадает один)
  update public.fleet_drivers d set employee_id = e.id from public.employees e
   where d.employee_id is null and lower(btrim(e.full_name)) = lower(btrim(d.name))
     and (select count(*) from public.employees e2 where lower(btrim(e2.full_name)) = lower(btrim(d.name))) = 1;
  -- своя или наёмная: по последней ТТН за год (автопредприятие — наша организация)
  update public.fleet_vehicles v set own_auto = x.own from (
    select distinct on (split_part(t.data->>'Автомобиль', ':', 2)) split_part(t.data->>'Автомобиль', ':', 2) car,
           split_part(t.data->>'Автопредприятие', ':', 1) = 'Справочник.Организации' own
      from public.onec_raw t where t.meta = 'Документ.ТТН' and t.kind = 'doc' and not t.removed and t.doc_at > now() - interval '365 days'
       and coalesce(t.data->>'Автомобиль', '') <> ''
     order by split_part(t.data->>'Автомобиль', ':', 2), t.doc_at desc) x
   where v.code_1c = x.car and v.own_auto is distinct from x.own;
  -- маршруты
  insert into public.fleet_routes (code_1c, code, name, grp, removed_1c, synced_at)
  select r.id, btrim(r.data->>'Код'), btrim(r.data->>'Наименование'), btrim(app_private.onec_ref_name(r.data->>'Родитель')),
         r.removed or coalesce((r.data->>'ПометкаУдаления')::boolean, false), now()
    from public.onec_raw r where r.meta = 'Справочник.Регионы'
  on conflict (code_1c) do update set code = excluded.code, name = excluded.name, grp = excluded.grp, removed_1c = excluded.removed_1c, synced_at = now();
  get diagnostics nr = row_count;
  -- реализации за 60 дней: сколько по маршруту и по каждому клиенту
  create temp table if not exists _fs (route text, cp text, n int, last date) on commit drop;
  truncate _fs;
  insert into _fs select split_part(s.data->>'PRO1C_Регион', ':', 2), split_part(s.data->>'Контрагент', ':', 2), count(*), max(s.doc_at)::date
    from public.onec_raw s where s.meta = 'Документ.РеализацияТоваровУслуг' and s.kind = 'doc' and not s.removed
     and s.doc_at > now() - interval '60 days' and coalesce(s.data->>'PRO1C_Регион', '') <> ''
   group by 1, 2;
  update public.fleet_routes fr set docs60 = coalesce(x.n, 0), last_doc = x.last from (
    select r.id, sum(f.n)::int n, max(f.last) last from public.fleet_routes r left join _fs f on f.route = r.code_1c group by r.id) x
   where fr.id = x.id and (fr.docs60, fr.last_doc) is distinct from (coalesce(x.n, 0), x.last);
  insert into public.fleet_route_points (route_id, counterparty_id, docs60, last_doc)
  select r.id, p.counterparty_id, sum(f.n), max(f.last) from _fs f join public.fleet_routes r on r.code_1c = f.route
    join public.onec_partners p on p.code_1c = f.cp and p.counterparty_id is not null group by 1, 2
  on conflict (route_id, counterparty_id) do update set docs60 = excluded.docs60, last_doc = excluded.last_doc;
  get diagnostics np = row_count;
  update public.fleet_route_points rp set docs60 = 0 where rp.docs60 > 0 and not rp.manual
     and not exists (select 1 from _fs f join public.fleet_routes r on r.code_1c = f.route join public.onec_partners p on p.code_1c = f.cp
                     where r.id = rp.route_id and p.counterparty_id = rp.counterparty_id);
  -- порядок точек: чаще возят — выше
  update public.fleet_route_points rp set sort = x.s from (
    select route_id, counterparty_id, row_number() over (partition by route_id order by docs60 desc, last_doc desc nulls last) s from public.fleet_route_points) x
   where rp.route_id = x.route_id and rp.counterparty_id = x.counterparty_id and rp.sort <> x.s and not rp.manual;
  -- подсказка: какая машина и водитель чаще всего в ТТН к реализациям этого маршрута за 60 дней (ТТН пишут не на каждый рейс)
  update public.fleet_routes fr set ttn_vehicle_id = x.v, ttn_driver_id = x.d from (
    select distinct on (rg) rg, v.id v, d.id d from (
      select split_part(s.data->>'PRO1C_Регион', ':', 2) rg, split_part(t.data->>'Автомобиль', ':', 2) car, split_part(t.data->>'Водитель', ':', 2) drv, count(*) n
        from public.onec_raw t join public.onec_raw s on s.meta = 'Документ.РеализацияТоваровУслуг' and s.id = split_part(t.data->>'ДокументОтгрузки', ':', 2)
       where t.meta = 'Документ.ТТН' and t.kind = 'doc' and not t.removed and t.doc_at > now() - interval '60 days'
       group by 1, 2, 3) c
      left join public.fleet_vehicles v on v.code_1c = c.car left join public.fleet_drivers d on d.code_1c = c.drv
     order by rg, n desc) x
   where fr.code_1c = x.rg and (fr.ttn_vehicle_id, fr.ttn_driver_id) is distinct from (x.v, x.d);
  return jsonb_build_object('vehicles', nv, 'drivers', nd, 'routes', nr, 'points', np);
end $$;
revoke all on function app_private.fleet_sync() from public, anon, authenticated;

-- Всё для раздела «Автопарк». Перенос из один-эс — если прошло больше часа.
create or replace function public.fleet_ref(p jsonb default '{}') returns jsonb
language plpgsql security definer set search_path to '' as $$
declare last timestamptz;
begin
  if not app_private.has_section('fleet') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select max(synced_at) into last from public.fleet_routes;
  if last is null or last < now() - interval '1 hour' or coalesce((p->>'sync')::boolean, false) then perform app_private.fleet_sync(); end if;
  return jsonb_build_object(
    'manage', app_private.fleet_manage(),
    'synced', (select max(synced_at) from public.fleet_routes),
    'vehicles', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'code', v.code, 'name', v.name, 'model', v.model, 'plate', v.plate, 'vin', v.vin,
        'year', v.year, 'trailer', v.trailer, 'place', v.place, 'driver_id', v.driver_id, 'driver', d.name,
        'own', coalesce(v.own, v.own_auto), 'own_set', v.own is not null, 'fuel', v.fuel, 'tank_l', v.tank_l, 'norm_l100', v.norm_l100,
        'insurance_until', v.insurance_until, 'inspection_until', v.inspection_until, 'note', v.note, 'active', v.active and not v.removed_1c,
        'routes', (select string_agg(r.name, ', ' order by r.docs60 desc) from public.fleet_routes r where r.vehicle_id = v.id and r.docs60 > 0))
        order by v.code) from public.fleet_vehicles v left join public.fleet_drivers d on d.id = v.driver_id), '[]'),
    'drivers', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'code', d.code, 'name', d.name, 'vehicle_id', d.vehicle_id,
        'vehicle', concat_ws(' ', v.name, v.plate), 'employee_id', d.employee_id, 'employee', e.full_name, 'user_id', d.user_id, 'user', u.full_name,
        'phone', d.phone, 'note', d.note, 'active', d.active and not d.removed_1c,
        'routes', (select string_agg(r.name, ', ' order by r.docs60 desc) from public.fleet_routes r where r.driver_id = d.id and r.docs60 > 0))
        order by d.code) from public.fleet_drivers d left join public.fleet_vehicles v on v.id = d.vehicle_id
        left join public.employees e on e.id = d.employee_id left join public.app_users u on u.user_id = d.user_id), '[]'),
    'routes', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'code', r.code, 'name', r.name, 'grp', r.grp,
        'vehicle_id', r.vehicle_id, 'vehicle', concat_ws(' ', v.name, v.plate), 'driver_id', r.driver_id, 'driver', d.name,
        'ttn_vehicle', (select concat_ws(' ', tv.name, tv.plate) from public.fleet_vehicles tv where tv.id = r.ttn_vehicle_id),
        'ttn_driver', (select td.name from public.fleet_drivers td where td.id = r.ttn_driver_id),
        'desk_id', r.desk_id, 'desk', k.name, 'price', r.price, 'extra_point', r.extra_point, 'docs60', r.docs60, 'last_doc', r.last_doc,
        'points', (select count(*) from public.fleet_route_points rp where rp.route_id = r.id and not rp.hidden and (rp.docs60 > 0 or rp.manual)),
        'note', r.note, 'active', r.active and not r.removed_1c) order by (r.docs60 > 0) desc, r.grp nulls first, r.code)
        from public.fleet_routes r left join public.fleet_vehicles v on v.id = r.vehicle_id left join public.fleet_drivers d on d.id = r.driver_id
        left join public.cash_desks k on k.id = r.desk_id), '[]'),
    'desks', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name) order by k.name) from public.cash_desks k where k.active), '[]'),
    'employees', case when app_private.fleet_manage() then coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.full_name, 'pos', e.position) order by e.full_name)
        from public.employees e where e.fired_on is null), '[]') end,
    'users', case when app_private.fleet_manage() then coalesce((select jsonb_agg(jsonb_build_object('id', u.user_id, 'name', coalesce(nullif(u.full_name,''), u.email)) order by u.full_name)
        from public.app_users u where u.status = 'active'), '[]') end);
end $$;
grant execute on function public.fleet_ref(jsonb) to authenticated;

-- Точки маршрута.
create or replace function public.fleet_route_points(p_route bigint) returns jsonb
language sql stable security definer set search_path to '' as $$
  select case when not app_private.has_section('fleet') then null else coalesce((select jsonb_agg(jsonb_build_object(
    'cp_id', c.id, 'name', c.name, 'code', c.no_1c, 'kind', c.kind, 'docs60', rp.docs60, 'last_doc', rp.last_doc, 'hidden', rp.hidden, 'manual', rp.manual)
    order by rp.hidden, rp.sort, c.name)
    from public.fleet_route_points rp join public.counterparties c on c.id = rp.counterparty_id
   where rp.route_id = p_route and (rp.docs60 > 0 or rp.manual)), '[]') end $$;
grant execute on function public.fleet_route_points(bigint) to authenticated;

-- Сохранение того, что Адонай ведёт сам (из один-эс приходит остальное).
create or replace function public.fleet_save(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare k text := p->>'kind'; i bigint := (p->>'id')::bigint; num numeric;
begin
  if not app_private.fleet_manage() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if k = 'vehicle' then
    update public.fleet_vehicles set
      own = case when p ? 'own' then nullif(p->>'own', '')::boolean else own end,
      fuel = case when p ? 'fuel' then nullif(p->>'fuel', '') else fuel end,
      tank_l = case when p ? 'tank_l' then nullif(p->>'tank_l', '')::numeric else tank_l end,
      norm_l100 = case when p ? 'norm_l100' then nullif(p->>'norm_l100', '')::numeric else norm_l100 end,
      insurance_until = case when p ? 'insurance_until' then nullif(p->>'insurance_until', '')::date else insurance_until end,
      inspection_until = case when p ? 'inspection_until' then nullif(p->>'inspection_until', '')::date else inspection_until end,
      note = case when p ? 'note' then nullif(btrim(p->>'note'), '') else note end,
      active = case when p ? 'active' then (p->>'active')::boolean else active end,
      updated_at = now() where id = i;
  elsif k = 'driver' then
    update public.fleet_drivers set
      employee_id = case when p ? 'employee_id' then nullif(p->>'employee_id', '')::bigint else employee_id end,
      user_id = case when p ? 'user_id' then nullif(p->>'user_id', '')::uuid else user_id end,
      phone = case when p ? 'phone' then nullif(btrim(p->>'phone'), '') else phone end,
      note = case when p ? 'note' then nullif(btrim(p->>'note'), '') else note end,
      active = case when p ? 'active' then (p->>'active')::boolean else active end,
      updated_at = now() where id = i;
  elsif k = 'route' then
    update public.fleet_routes set
      vehicle_id = case when p ? 'vehicle_id' then nullif(p->>'vehicle_id', '')::bigint else vehicle_id end,
      driver_id = case when p ? 'driver_id' then nullif(p->>'driver_id', '')::bigint else driver_id end,
      desk_id = case when p ? 'desk_id' then nullif(p->>'desk_id', '')::uuid else desk_id end,
      price = case when p ? 'price' then nullif(p->>'price', '')::numeric else price end,
      extra_point = case when p ? 'extra_point' then nullif(p->>'extra_point', '')::numeric else extra_point end,
      note = case when p ? 'note' then nullif(btrim(p->>'note'), '') else note end,
      active = case when p ? 'active' then (p->>'active')::boolean else active end,
      updated_at = now() where id = i;
  elsif k = 'point' then
    insert into public.fleet_route_points (route_id, counterparty_id, manual, hidden)
    values (i, (p->>'cp_id')::bigint, true, coalesce((p->>'hidden')::boolean, false))
    on conflict (route_id, counterparty_id) do update set hidden = coalesce((p->>'hidden')::boolean, false);
  else raise exception using message = 'bad_kind';
  end if;
  if not found then raise exception using message = 'not_found'; end if;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.fleet_save(jsonb) to authenticated;
