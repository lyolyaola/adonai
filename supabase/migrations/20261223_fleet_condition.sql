-- Состояние машин (план Дота, этап 4; Оля «Да, начинай» 23.12).
-- Выпущено v141 23.12 после «да» Оли (журнал регистрации).
-- 23.12: при выпуске index.html получил конфликт слияния с работой канала «касса»; исправлено в 01480df.
-- Осмотр перед выездом: водитель своей машины отмечает шины, свет, тормоза и руль, утечки, видимые повреждения —
-- «норма», «есть замечание» или «опасно»; при замечании нужно фото. «Опасно» — машину не выпускать: смена не начинается,
-- пока ответственный (кто меняет «Автопарк») не отметит, что исправлено, с пояснением. Решает человек, не ИИ.
-- История работ машины: диагностика СТО, ТО, ремонт, шины, техконтроль (ОТК) — дата, пробег, СТО, что нашли, что советуют,
-- следующий раз по дате или пробегу. Процент износа сайт не придумывает. С СТО сайт не связывается.

create table if not exists public.fleet_checks (
  id bigint generated always as identity primary key,
  vehicle_id bigint not null references public.fleet_vehicles(id),
  driver_id bigint not null references public.fleet_drivers(id),
  shift_id bigint references public.fleet_shifts(id),
  at timestamptz not null default now(),
  items jsonb not null,
  status text not null check (status in ('ok', 'service', 'danger')),
  note text, photo text,
  resolved_at timestamptz, resolved_by_name text, resolve_note text);
create index if not exists fleet_checks_vehicle on public.fleet_checks(vehicle_id, at desc);
create index if not exists fleet_checks_shift on public.fleet_checks(shift_id);
alter table public.fleet_checks enable row level security;
revoke all on table public.fleet_checks from public, anon, authenticated;
drop trigger if exists no_delete on public.fleet_checks;
create trigger no_delete before delete on public.fleet_checks for each row execute function app_private.no_delete();
drop trigger if exists director_ro on public.fleet_checks;
create trigger director_ro before insert or delete or update or truncate on public.fleet_checks for each statement execute function app_private.director_ro();
drop trigger if exists audit_row on public.fleet_checks;
create trigger audit_row after insert or update or delete on public.fleet_checks for each row execute function app_private.audit_row('fleet', '');

create table if not exists public.fleet_service (
  id bigint generated always as identity primary key,
  vehicle_id bigint not null references public.fleet_vehicles(id),
  day date not null,
  odo int,
  kind text not null check (kind in ('diag', 'to', 'repair', 'tires', 'otk', 'other')),
  place text, doc_photo text, measures text, defects text, advice text,
  next_date date, next_km int, cost numeric, note text,
  created_at timestamptz not null default now(), created_by_name text,
  cancelled_at timestamptz, cancel_note text);
create index if not exists fleet_service_vehicle on public.fleet_service(vehicle_id, day desc);
alter table public.fleet_service enable row level security;
revoke all on table public.fleet_service from public, anon, authenticated;
drop trigger if exists no_delete on public.fleet_service;
create trigger no_delete before delete on public.fleet_service for each row execute function app_private.no_delete();
drop trigger if exists director_ro on public.fleet_service;
create trigger director_ro before insert or delete or update or truncate on public.fleet_service for each statement execute function app_private.director_ro();
drop trigger if exists audit_row on public.fleet_service;
create trigger audit_row after insert or update or delete on public.fleet_service for each row execute function app_private.audit_row('fleet', '');

-- последний пробег машины по путевым листам
create or replace function app_private.fleet_vehicle_odo(p_vehicle bigint) returns int
  language sql stable security definer set search_path to '' as $f$
  select coalesce(s.end_odo, s.start_odo) from public.fleet_shifts s where s.vehicle_id = p_vehicle and s.status <> 'cancelled'
     and coalesce(s.end_odo, s.start_odo) is not null order by s.started_at desc limit 1 $f$;
revoke all on function app_private.fleet_vehicle_odo(bigint) from public, anon, authenticated;

-- что пора делать: по каждому виду работ последняя запись со следующим сроком
create or replace function app_private.fleet_due(p_vehicle bigint) returns jsonb
  language sql stable security definer set search_path to '' as $f$
  with o as (select app_private.fleet_vehicle_odo(p_vehicle) odo, (now() at time zone 'Europe/Kyiv')::date today),
  l as (select distinct on (kind) * from public.fleet_service where vehicle_id = p_vehicle and cancelled_at is null
         and (next_date is not null or next_km is not null) order by kind, day desc, id desc)
  select coalesce(jsonb_agg(jsonb_build_object('kind', l.kind, 'id', l.id, 'next_date', l.next_date, 'next_km', l.next_km, 'odo', o.odo,
           'state', case when (l.next_date is not null and l.next_date < o.today) or (l.next_km is not null and o.odo >= l.next_km) then 'overdue'
                         when (l.next_date is not null and l.next_date <= o.today + 14) or (l.next_km is not null and o.odo >= l.next_km - 1000) then 'soon'
                         else 'ok' end) order by l.kind), '[]')
    from l, o $f$;
revoke all on function app_private.fleet_due(bigint) from public, anon, authenticated;

-- коротко для списка машин
create or replace function app_private.fleet_cond_flags(p_vehicle bigint) returns jsonb
  language sql stable security definer set search_path to '' as $f$
  select jsonb_build_object(
    'blocked', exists (select 1 from public.fleet_checks c where c.vehicle_id = p_vehicle and c.status = 'danger' and c.resolved_at is null),
    'service', exists (select 1 from public.fleet_checks c where c.vehicle_id = p_vehicle and c.status = 'service' and c.resolved_at is null),
    'overdue', exists (select 1 from jsonb_array_elements(app_private.fleet_due(p_vehicle)) x where x->>'state' = 'overdue')) $f$;
revoke all on function app_private.fleet_cond_flags(bigint) from public, anon, authenticated;

create or replace function app_private.fleet_check_json(c public.fleet_checks) returns jsonb
  language sql stable security definer set search_path to '' as $f$
  select jsonb_build_object('id', c.id, 'at', c.at, 'status', c.status, 'items', c.items, 'note', c.note, 'photo', c.photo,
    'driver', (select d.name from public.fleet_drivers d where d.id = c.driver_id), 'shift', (select s.no from public.fleet_shifts s where s.id = c.shift_id),
    'resolved_at', c.resolved_at, 'resolved_by', c.resolved_by_name, 'resolve_note', c.resolve_note) $f$;
revoke all on function app_private.fleet_check_json(public.fleet_checks) from public, anon, authenticated;

-- карточка машины: осмотры, замечания, история работ, сроки
create or replace function app_private.fleet_condition__raw(p jsonb) returns jsonb
  language sql stable security definer set search_path to '' as $f$
  select case when not app_private.fleet_viewer() then null else (
    select jsonb_build_object('vehicle_id', v.id, 'odo', app_private.fleet_vehicle_odo(v.id),
      'inspection_until', v.inspection_until, 'insurance_until', v.insurance_until, 'manage', app_private.fleet_manage(),
      'flags', app_private.fleet_cond_flags(v.id),
      'open', coalesce((select jsonb_agg(app_private.fleet_check_json(c) order by c.at desc) from public.fleet_checks c where c.vehicle_id = v.id and c.status <> 'ok' and c.resolved_at is null), '[]'),
      'checks', coalesce((select jsonb_agg(app_private.fleet_check_json(c) order by c.at desc) from (select * from public.fleet_checks c where c.vehicle_id = v.id order by c.at desc limit 30) c), '[]'),
      'service', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'day', x.day, 'odo', x.odo, 'kind', x.kind, 'place', x.place, 'doc_photo', x.doc_photo,
          'measures', x.measures, 'defects', x.defects, 'advice', x.advice, 'next_date', x.next_date, 'next_km', x.next_km, 'cost', x.cost, 'note', x.note,
          'by', x.created_by_name, 'cancelled_at', x.cancelled_at, 'cancel_note', x.cancel_note) order by x.day desc, x.id desc) from public.fleet_service x where x.vehicle_id = v.id), '[]'),
      'due', app_private.fleet_due(v.id))
    from public.fleet_vehicles v where v.id = (p->>'vehicle_id')::bigint) end $f$;
revoke all on function app_private.fleet_condition__raw(jsonb) from public, anon;
grant execute on function app_private.fleet_condition__raw(jsonb) to authenticated;
create or replace function public.fleet_condition(p jsonb) returns jsonb language sql stable security definer set search_path to '' as
$f$ select app_private.out_mask(app_private.fleet_condition__raw(p)::jsonb)::jsonb $f$;
revoke all on function public.fleet_condition(jsonb) from public, anon;
grant execute on function public.fleet_condition(jsonb) to authenticated, service_role;

-- ответственный отмечает, что замечание исправлено (с пояснением)
create or replace function app_private.fleet_check_resolve__raw(p jsonb) returns jsonb
  language plpgsql security definer set search_path to '' as $f$
declare c public.fleet_checks;
begin
  if not app_private.fleet_manage() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if coalesce(btrim(p->>'note'), '') = '' then raise exception using message = 'no_note'; end if;
  update public.fleet_checks set resolved_at = now(), resolved_by_name = app_private.my_name(), resolve_note = left(btrim(p->>'note'), 500)
   where id = (p->>'id')::bigint and resolved_at is null and status <> 'ok' returning * into c;
  if c.id is null then raise exception using message = 'not_found'; end if;
  return app_private.fleet_condition__raw(jsonb_build_object('vehicle_id', c.vehicle_id));
end $f$;
revoke all on function app_private.fleet_check_resolve__raw(jsonb) from public, anon;
grant execute on function app_private.fleet_check_resolve__raw(jsonb) to authenticated;
create or replace function public.fleet_check_resolve(p jsonb) returns jsonb language sql security definer set search_path to '' as
$f$ select app_private.out_mask(app_private.fleet_check_resolve__raw(p)::jsonb)::jsonb $f$;
revoke all on function public.fleet_check_resolve(jsonb) from public, anon;
grant execute on function public.fleet_check_resolve(jsonb) to authenticated, service_role;

-- запись о работах: добавить или отменить (с пояснением); удалить нельзя
create or replace function app_private.fleet_service_save__raw(p jsonb) returns jsonb
  language plpgsql security definer set search_path to '' as $f$
declare v_id bigint := (p->>'vehicle_id')::bigint; x public.fleet_service;
  v_cost numeric; v_odo int; v_nkm int;
begin
  if not app_private.fleet_manage() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if p ? 'cancel' then
    if coalesce(btrim(p->>'note'), '') = '' then raise exception using message = 'no_note'; end if;
    update public.fleet_service set cancelled_at = now(), cancel_note = left(btrim(p->>'note'), 500)
     where id = (p->>'cancel')::bigint and cancelled_at is null returning * into x;
    if x.id is null then raise exception using message = 'not_found'; end if;
    return app_private.fleet_condition__raw(jsonb_build_object('vehicle_id', x.vehicle_id));
  end if;
  if not exists (select 1 from public.fleet_vehicles where id = v_id) then raise exception using message = 'bad_vehicle'; end if;
  if coalesce(p->>'kind', '') not in ('diag', 'to', 'repair', 'tires', 'otk', 'other') then raise exception using message = 'bad_kind'; end if;
  if nullif(p->>'day', '') is null then raise exception using message = 'no_day'; end if;
  v_cost := nullif(replace(replace(p->>'cost', ' ', ''), ',', '.'), '')::numeric;
  v_odo := nullif(regexp_replace(coalesce(p->>'odo', ''), '\D', '', 'g'), '')::int;
  v_nkm := nullif(regexp_replace(coalesce(p->>'next_km', ''), '\D', '', 'g'), '')::int;
  if v_cost is not null and v_cost < 0 then raise exception using message = 'bad_amount'; end if;
  if nullif(p->>'next_date', '') is not null and (p->>'next_date')::date < (p->>'day')::date then raise exception using message = 'bad_next'; end if;
  if v_nkm is not null and v_odo is not null and v_nkm <= v_odo then raise exception using message = 'bad_next'; end if;
  insert into public.fleet_service (vehicle_id, day, odo, kind, place, doc_photo, measures, defects, advice, next_date, next_km, cost, note, created_by_name)
  values (v_id, (p->>'day')::date, v_odo, p->>'kind', nullif(btrim(p->>'place'), ''), nullif(p->>'doc_photo', ''), nullif(btrim(p->>'measures'), ''),
          nullif(btrim(p->>'defects'), ''), nullif(btrim(p->>'advice'), ''), nullif(p->>'next_date', '')::date, v_nkm, v_cost, nullif(btrim(p->>'note'), ''), app_private.my_name());
  -- техконтроль: срок следующего переносится в карточку машины
  if p->>'kind' = 'otk' and nullif(p->>'next_date', '') is not null then
    update public.fleet_vehicles set inspection_until = (p->>'next_date')::date, updated_at = now() where id = v_id;
  end if;
  return app_private.fleet_condition__raw(jsonb_build_object('vehicle_id', v_id));
end $f$;
revoke all on function app_private.fleet_service_save__raw(jsonb) from public, anon;
grant execute on function app_private.fleet_service_save__raw(jsonb) to authenticated;
create or replace function public.fleet_service_save(p jsonb) returns jsonb language sql security definer set search_path to '' as
$f$ select app_private.out_mask(app_private.fleet_service_save__raw(p)::jsonb)::jsonb $f$;
revoke all on function public.fleet_service_save(jsonb) from public, anon;
grant execute on function public.fleet_service_save(jsonb) to authenticated, service_role;

do $$
declare d text;
begin
  -- начало смены: осмотр своей машины обязателен; «опасно» — смену не начинаем, осмотр сохраняем
  d := pg_get_functiondef('app_private.fleet_shift_start__raw(jsonb)'::regprocedure);
  if position('fleet_checks' in d) = 0 then
    d := replace(d, '::date::timestamp at time zone ''Europe/Kyiv''; n int;', '::date::timestamp at time zone ''Europe/Kyiv''; n int; v_chk bigint; v_st text; v_it jsonb := p->''check''; k text;');
    d := replace(d, '  if own and coalesce(p->>''photo'', '''') = '''' then raise exception using message = ''no_photo''; end if;
',
'  if own and coalesce(p->>''photo'', '''') = '''' then raise exception using message = ''no_photo''; end if;
  if own and v.id is not null then
    if exists (select 1 from public.fleet_checks c where c.vehicle_id = v.id and c.status = ''danger'' and c.resolved_at is null) then
      raise exception using message = ''vehicle_blocked''; end if;
    if jsonb_typeof(v_it) <> ''object'' then raise exception using message = ''no_check''; end if;
    foreach k in array array[''tires'', ''lights'', ''brakes'', ''leaks'', ''body''] loop
      if coalesce(v_it->''items''->>k, '''') not in (''ok'', ''warn'', ''danger'') then raise exception using message = ''no_check''; end if;
    end loop;
    v_st := case when exists (select 1 from jsonb_each_text(v_it->''items'') e where e.value = ''danger'') then ''danger''
                 when exists (select 1 from jsonb_each_text(v_it->''items'') e where e.value = ''warn'') then ''service'' else ''ok'' end;
    if v_st <> ''ok'' and coalesce(v_it->>''photo'', '''') = '''' then raise exception using message = ''no_check_photo''; end if;
    insert into public.fleet_checks (vehicle_id, driver_id, items, status, note, photo)
    values (v.id, me, jsonb_build_object(''tires'', v_it->''items''->>''tires'', ''lights'', v_it->''items''->>''lights'', ''brakes'', v_it->''items''->>''brakes'',
              ''leaks'', v_it->''items''->>''leaks'', ''body'', v_it->''items''->>''body''), v_st, left(nullif(btrim(v_it->>''note''), ''''), 500), nullif(v_it->>''photo'', ''''))
    returning id into v_chk;
    if v_st = ''danger'' then
      return jsonb_build_object(''blocked'', true, ''check_id'', v_chk, ''vehicle'', concat_ws('' '', v.plate, v.name));
    end if;
  end if;
');
    d := replace(d, '  perform app_private.fleet_pay_trip(sid);', '  perform app_private.fleet_pay_trip(sid);
  if v_chk is not null then update public.fleet_checks set shift_id = sid where id = v_chk; end if;');
    if position('vehicle_blocked' in d) = 0 or position('set shift_id = sid' in d) = 0 or position('v_chk bigint' in d) = 0 then raise exception 'fleet_shift_start__raw: anchor not found'; end if;
    execute d;
  end if;
  -- путевой лист: осмотр при выезде
  d := pg_get_functiondef('app_private.fleet_shift_json(bigint)'::regprocedure);
  if position('fleet_checks' in d) = 0 then
    d := replace(d, '''balance'', app_private.fleet_balance(s.driver_id), ''load'',',
                    '''check'', (select app_private.fleet_check_json(c) from public.fleet_checks c where c.shift_id = s.id order by c.id desc limit 1), ''balance'', app_private.fleet_balance(s.driver_id), ''load'',');
    if position('fleet_checks' in d) = 0 then raise exception 'fleet_shift_json: anchor not found'; end if;
    execute d;
  end if;
  -- водителю: какие машины нельзя брать
  d := pg_get_functiondef('app_private.fleet_my_day__raw()'::regprocedure);
  if position('fleet_cond_flags' in d) = 0 then
    d := replace(d, '''vehicles'', coalesce((select jsonb_agg(jsonb_build_object(''id'', v.id, ''name'', v.name, ''plate'', v.plate,',
                    '''vehicles'', coalesce((select jsonb_agg(jsonb_build_object(''id'', v.id, ''name'', v.name, ''plate'', v.plate, ''blocked'', (app_private.fleet_cond_flags(v.id)->>''blocked'')::boolean,');
    if position('fleet_cond_flags' in d) = 0 then raise exception 'fleet_my_day__raw: anchor not found'; end if;
    execute d;
  end if;
  -- справочник: пометки у машин
  d := pg_get_functiondef('app_private.fleet_ref__raw(jsonb)'::regprocedure);
  if position('fleet_cond_flags' in d) = 0 then
    d := replace(d, '''insurance_until'', v.insurance_until, ''inspection_until'', v.inspection_until, ''note'', v.note, ''active'', v.active and not v.removed_1c,',
                    '''insurance_until'', v.insurance_until, ''inspection_until'', v.inspection_until, ''note'', v.note, ''active'', v.active and not v.removed_1c, ''cond'', app_private.fleet_cond_flags(v.id),');
    if position('fleet_cond_flags' in d) = 0 then raise exception 'fleet_ref__raw: anchor not found'; end if;
    execute d;
  end if;
end $$;
