-- Деньги путевого листа (Оля Dec 22–23). Работать будем в Адонае, один-эс — на время перехода.
-- У каждой кассы режим: «ведётся в один-эс» (документы приходят из один-эс, сайт их только сверяет)
-- или «ведётся в Адонае» (кассир жмёт «Принять» на путевом листе, и сайт сам делает
-- ПКО по каждой точке с фамилией экспедитора, РКО под отчёт на его расходы с авансовым отчётом по чекам,
-- РКО наёмному за рейс). Так документы не задваиваются. Ничего не удаляет.

-- 1. Режим кассы: до какого дня касса приходит из один-эс. Пусто — всё ещё из один-эс.
alter table app_private.onec_cash_desks add column if not exists till_date date;

create or replace function app_private.desk_ledger(p_desk uuid, p_day date) returns text
language sql stable security definer set search_path to '' as $$
  select case when exists (select 1 from app_private.onec_cash_desks m where m.desk_id = p_desk
                           and (m.till_date is null or p_day < m.till_date)) then '1c' else 'adonai' end $$;

-- Обмен с один-эс больше не берёт документы кассы с того дня, как она ведётся в Адонае.
do $$
declare f text := pg_get_functiondef('app_private.onec_cash_sync(integer)'::regprocedure); g text;
begin
  if position('m.till_date' in f) > 0 then return; end if;
  g := replace(f, 'm.desk_id, m.from_date,', 'm.desk_id, m.from_date, m.till_date,');
  g := replace(g, $q$where (s.o).doc_at >= (s.from_date::timestamp at time zone 'Europe/Kyiv')$q$,
    $q$where (s.o).doc_at >= (s.from_date::timestamp at time zone 'Europe/Kyiv')
      and (s.till_date is null or (s.o).doc_at < (s.till_date::timestamp at time zone 'Europe/Kyiv'))$q$);
  if g = f or (length(g) - length(replace(g, 'm.till_date', ''))) / length('m.till_date') <> 4 or position('s.till_date is null' in g) = 0 then
    raise exception 'onec_cash_sync changed, patch by hand';
  end if;
  execute g;
end $$;

-- Список касс показывает режим.
do $$
declare f text := pg_get_functiondef('app_private.cash_desks_list()'::regprocedure); g text;
begin
  if position('''ledger''' in f) > 0 then return; end if;
  g := replace(f, $q$'kind', d.kind, 'is_main', d.is_main,$q$,
    $q$'kind', d.kind, 'is_main', d.is_main, 'ledger', app_private.desk_ledger(d.id, (now() at time zone 'Europe/Kyiv')::date),
      'in_1c', exists (select 1 from app_private.onec_cash_desks m where m.desk_id = d.id),
      'adonai_from', (select m.till_date from app_private.onec_cash_desks m where m.desk_id = d.id),$q$);
  if g = f then raise exception 'cash_desks_list changed, patch by hand'; end if;
  execute g;
end $$;

-- Переключить кассу: с какого дня ведётся в Адонае (не раньше сегодняшнего) или снова в один-эс (пока этот день не наступил).
create or replace function app_private.cash_desk_ledger_set__raw(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare v_desk uuid := nullif(p->>'desk_id', '')::uuid; v_mode text := p->>'mode';
  v_from date := nullif(p->>'from', '')::date; today date := (now() at time zone 'Europe/Kyiv')::date; m app_private.onec_cash_desks;
begin
  if not app_private.acc_edit('ref.desks') or not app_private.desk_ok(v_desk) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into m from app_private.onec_cash_desks where desk_id = v_desk for update;
  if not found then raise exception using errcode = '22023', message = 'not_in_1c'; end if;
  if v_mode = 'adonai' then
    if v_from is null or v_from < today then raise exception using errcode = '22023', message = 'bad_date'; end if;
    if m.till_date is not null and m.till_date <= today and v_from <> m.till_date then raise exception using errcode = '22023', message = 'already_adonai'; end if;
    update app_private.onec_cash_desks set till_date = v_from where desk_id = v_desk;
  elsif v_mode = '1c' then
    if m.till_date is not null and m.till_date <= today and not app_private.is_owner() then raise exception using errcode = '22023', message = 'already_adonai'; end if;
    update app_private.onec_cash_desks set till_date = null where desk_id = v_desk;
  else raise exception using errcode = '22023', message = 'bad_mode';
  end if;
  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, old_data, new_data)
  values (auth.uid(), app_private.my_name(), 'cash', 'cash_desks', v_desk::text, 'update',
    jsonb_build_object('adonai_from', m.till_date), jsonb_build_object('adonai_from', case when v_mode = 'adonai' then v_from end,
      'note', case when v_mode = 'adonai' then 'Касса ведётся в Адонае с ' || to_char(v_from, 'DD.MM.YYYY') else 'Касса снова ведётся в один-эс' end));
  return jsonb_build_object('ledger', app_private.desk_ledger(v_desk, today), 'adonai_from', case when v_mode = 'adonai' then v_from end);
end $$;
-- Как у всех функций сайта: наружу — через out_mask.
create or replace function public.cash_desk_ledger_set(p jsonb) returns jsonb language sql security definer set search_path to '' as $$
  select app_private.out_mask(app_private.cash_desk_ledger_set__raw(p)::jsonb)::jsonb $$;
revoke execute on function public.cash_desk_ledger_set(jsonb) from public, anon;
grant execute on function public.cash_desk_ledger_set(jsonb) to authenticated;

-- 2. Водитель: физлицо в один-эс (для подотчёта и авансовых отчётов) и контрагент, которому платить за рейс (наёмному).
alter table public.fleet_drivers add column if not exists fiz_1c text;
alter table public.fleet_drivers add column if not exists counterparty_id bigint references public.counterparties(id) on delete set null;

-- Путевой лист: кто и когда принял деньги, в какую кассу, какие кассовые документы сделал сайт.
alter table public.fleet_shifts add column if not exists accepted_at timestamptz;
alter table public.fleet_shifts add column if not exists accepted_by_name text;
alter table public.fleet_shifts add column if not exists counted numeric(14,2);
alter table public.fleet_shifts add column if not exists ledger text;
alter table public.fleet_shifts add column if not exists cash_ops bigint[] not null default '{}';

-- Смотрят путевые листы: кто ведёт автопарк, директор, и все с разделом «Автопарк», кто сам не водитель (кассир).
create or replace function app_private.fleet_viewer() returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.fleet_manage() or coalesce(app_private.is_director(), false)
      or (app_private.acc_view('fleet') and app_private.fleet_me() is null) $$;

-- Правит справочник автопарка: владелец, или право «меняет» на «Автопарк и путевые листы», если человек сам не водитель.
create or replace function app_private.fleet_manage() returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.is_boss() or (app_private.acc_edit('fleet')
    and not exists (select 1 from public.fleet_drivers d where d.user_id = auth.uid())) $$;

drop policy if exists fleet_read on public.fleet_shifts;
create policy fleet_read on public.fleet_shifts for select to authenticated using (
  (select app_private.fleet_viewer()) or driver_id = (select app_private.fleet_me()));
drop policy if exists "fleet photos read" on storage.objects;
create policy "fleet photos read" on storage.objects for select to authenticated using (bucket_id = 'fleet-photos'
  and ((select app_private.fleet_viewer()) or split_part(name, '/', 1) = (select app_private.fleet_me())::text));

-- Статья затрат для строки авансового отчёта.
create or replace function app_private.fleet_cost_item(k text) returns smallint language sql immutable set search_path to '' as $$
  select (case k when 'fuel' then 7 when 'parts' then 8 when 'repair' then 8 when 'wash' then 9 when 'parking' then 9 else 16 end)::smallint $$;

-- Подотчёт экспедитора: выдано под отчёт − вернул − отчитался (строки авансовых отчётов Адоная и авансовые отчёты из один-эс).
-- Считаем с 01.01.2026, как и касса из один-эс.
create or replace function app_private.fleet_balance(p_driver bigint) returns jsonb
language sql stable security definer set search_path to '' as $$
  with d as (select * from public.fleet_drivers where id = p_driver),
  ops as (
    select o.id, o.kind, o.amount from public.cash_ops o, d
     where o.cancelled_at is null and o.kind in ('accountable', 'accountable_return') and o.op_at >= timestamptz '2026-01-01 00:00+02'
       and (o.id = any (select unnest(s.cash_ops) from public.fleet_shifts s where s.driver_id = d.id)
         or (d.counterparty_id is not null and o.counterparty_id = d.counterparty_id)
         or (d.fiz_1c is not null and o.onec_id is not null and exists (select 1 from public.onec_raw r
               where r.meta in ('Документ.РасходныйКассовыйОрдер', 'Документ.ПриходныйКассовыйОрдер') and r.id = o.onec_id and r.data->>'Контрагент' = 'Справочник.ФизическиеЛица:' || d.fiz_1c)))),
  x as (
    select coalesce(sum(amount) filter (where kind = 'accountable'), 0) issued,
           coalesce(sum(amount) filter (where kind = 'accountable_return'), 0) returned,
           coalesce((select sum(l.amount) from public.cash_advance_lines l where l.op_id in (select id from ops) and l.cancelled_at is null), 0) lines,
           coalesce((select sum((r.data->>'СуммаДокумента')::numeric) from public.onec_raw r, d
             where d.fiz_1c is not null and r.meta = 'Документ.АвансовыйОтчет' and not r.removed and coalesce((r.data->>'Проведен')::boolean, true)
               and r.doc_at >= timestamptz '2026-01-01 00:00+02' and r.data->>'ФизЛицо' = 'Справочник.ФизическиеЛица:' || d.fiz_1c), 0) reports_1c
      from ops)
  select jsonb_build_object('issued', issued, 'returned', returned, 'reported', lines + reports_1c,
    'open', round(issued - returned - lines - reports_1c, 2), 'linked', (select d.fiz_1c is not null or d.counterparty_id is not null from d))
  from x $$;

-- Сопоставление водителя с физлицом один-эс: как в справочнике водителей, иначе одно точное ФИО, иначе фамилия и инициалы (одно совпадение).
create or replace function app_private.fleet_fiz_match() returns void language plpgsql security definer set search_path to '' as $$
begin
  update public.fleet_drivers d set fiz_1c = split_part(r.data->>'ФизЛицо', ':', 2)
    from public.onec_raw r where d.fiz_1c is null and r.meta = 'Справочник.Водители' and r.id = d.code_1c
     and split_part(r.data->>'ФизЛицо', ':', 1) = 'Справочник.ФизическиеЛица' and split_part(r.data->>'ФизЛицо', ':', 2) <> '';
  update public.fleet_drivers d set fiz_1c = x.fid from (
    select d2.id did, min(r.id) fid, count(*) n from public.fleet_drivers d2 join public.onec_raw r
      on r.meta = 'Справочник.ФизическиеЛица' and not r.removed and not coalesce((r.data->>'ЭтоГруппа')::boolean, false)
     and lower(regexp_replace(btrim(r.data->>'Наименование'), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(d2.name), '\s+', ' ', 'g'))
     where d2.fiz_1c is null group by d2.id) x where d.id = x.did and x.n = 1;
  update public.fleet_drivers d set fiz_1c = x.fid from (
    select dn.id did, min(r.id) fid, count(*) n
      from (select id, lower(w[1]) sur, lower(left(w[2], 1)) i1, lower(left(w[3], 1)) i2
              from (select id, array_remove(regexp_split_to_array(btrim(name), '[\s.]+'), '') w from public.fleet_drivers where fiz_1c is null) a
             where array_length(w, 1) >= 3) dn
      join public.onec_raw r on r.meta = 'Справочник.ФизическиеЛица' and not r.removed and not coalesce((r.data->>'ЭтоГруппа')::boolean, false)
      cross join lateral (select array_remove(regexp_split_to_array(btrim(r.data->>'Наименование'), '\s+'), '') v) q
     where array_length(q.v, 1) >= 3 and lower(q.v[1]) = dn.sur and lower(left(q.v[2], 1)) = dn.i1 and lower(left(q.v[3], 1)) = dn.i2
       and q.v[2] !~ '\.$'
     group by dn.id) x where d.id = x.did and x.n = 1;
end $$;

-- Перенос из один-эс теперь ещё и сопоставляет физлиц.
do $$
declare f text := pg_get_functiondef('app_private.fleet_sync()'::regprocedure); g text;
begin
  if position('fleet_fiz_match' in f) > 0 then return; end if;
  g := replace(f, '  update public.fleet_vehicles v set own_auto = x.own from (', '  perform app_private.fleet_fiz_match();
  update public.fleet_vehicles v set own_auto = x.own from (');
  if g = f then raise exception 'fleet_sync changed, patch by hand'; end if;
  execute g;
end $$;
select app_private.fleet_fiz_match();

-- 3. Итоги смены: + приём денег, кассовые документы сайта, найденные документы один-эс, подотчёт экспедитора.
create or replace function app_private.fleet_shift_json(p_id bigint) returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('id', s.id, 'no', s.no, 'day', s.day, 'status', s.status, 'own', s.own,
    'driver_id', s.driver_id, 'driver', d.name, 'route_id', s.route_id, 'route', r.name, 'route_code', r.code,
    'vehicle_id', s.vehicle_id, 'vehicle', concat_ws(' ', v.name, v.plate),
    'started_at', s.started_at, 'start_odo', s.start_odo, 'start_photo', s.start_photo,
    'ended_at', s.ended_at, 'end_odo', s.end_odo, 'end_photo', s.end_photo, 'km', s.end_odo - s.start_odo,
    'desk_id', s.desk_id, 'desk', k.name, 'note', s.note,
    'accepted_at', s.accepted_at, 'accepted_by', s.accepted_by_name, 'counted', s.counted, 'ledger', s.ledger,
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
             - coalesce(s.pay_trip, 0),
    'docs', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'doc_no', o.doc_no, 'kind', o.kind, 'direction', o.direction,
        'amount', o.amount, 'name', o.counterparty_name, 'at', o.op_at, 'cancelled', o.cancelled_at is not null) order by o.direction, o.id)
      from public.cash_ops o where o.id = any (s.cash_ops)), '[]'),
    'found_1c', case when s.status in ('closed', 'accepted') and coalesce(s.ledger, '1c') = '1c' then coalesce((select jsonb_agg(jsonb_build_object('id', o.id,
        'doc', o.onec_no, 'kind', o.kind, 'direction', o.direction, 'amount', o.amount, 'name', o.counterparty_name, 'at', o.op_at, 'desk', kk.name) order by o.op_at)
      from public.cash_ops o join public.cash_desks kk on kk.id = o.desk_id
     where o.onec_id is not null and o.cancelled_at is null
       and o.op_at >= (s.day::timestamp at time zone 'Europe/Kyiv') and o.op_at < ((s.day + 2)::timestamp at time zone 'Europe/Kyiv')
       and ((o.kind = 'buyer' and o.counterparty_id in (select x.counterparty_id from public.fleet_shift_stops x where x.shift_id = s.id and coalesce(x.amount, 0) > 0))
         or (o.kind in ('accountable', 'accountable_return') and d.fiz_1c is not null and exists (select 1 from public.onec_raw rr
               where rr.meta in ('Документ.РасходныйКассовыйОрдер', 'Документ.ПриходныйКассовыйОрдер') and rr.id = o.onec_id and rr.data->>'Контрагент' = 'Справочник.ФизическиеЛица:' || d.fiz_1c))
         or (o.kind = 'supplier' and d.counterparty_id is not null and o.counterparty_id = d.counterparty_id))), '[]') end,
    'balance', app_private.fleet_balance(s.driver_id))
  from public.fleet_shifts s join public.fleet_drivers d on d.id = s.driver_id
  left join public.fleet_routes r on r.id = s.route_id left join public.fleet_vehicles v on v.id = s.vehicle_id
  left join public.cash_desks k on k.id = s.desk_id where s.id = p_id $$;

-- Журнал путевых листов: + кассир (раздел «Автопарк» без привязки водителя). Фильтр «к приёму» — закрытые, ещё не принятые.
create or replace function app_private.fleet_shifts_list__raw(p jsonb default '{}') returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare me bigint := app_private.fleet_me(); a date := coalesce(nullif(p->>'from', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  b date := coalesce(nullif(p->>'to', '')::date, a); todo boolean := coalesce((p->>'todo')::boolean, false);
begin
  if not app_private.acc_view('fleet') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return coalesce((select jsonb_agg(app_private.fleet_shift_json(s.id) - 'stops' - 'costs' - 'found_1c' - 'balance' order by s.started_at desc)
    from public.fleet_shifts s where s.status <> 'cancelled'
     and (case when todo then s.status = 'closed' else s.day between a and b end)
     and (app_private.fleet_viewer() or s.driver_id = me)), '[]');
end $$;

create or replace function app_private.fleet_shift_get__raw(p_id bigint) returns jsonb language sql stable security definer set search_path to '' as $$
  select case when exists (select 1 from public.fleet_shifts s where s.id = p_id and app_private.acc_view('fleet')
    and (app_private.fleet_viewer() or s.driver_id = app_private.fleet_me()))
  then app_private.fleet_shift_json(p_id)
    || jsonb_build_object('can_accept', app_private.acc_edit('cash.journal'),
         'desks', case when app_private.acc_edit('cash.journal') then coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name,
             'ledger', app_private.desk_ledger(k.id, (select s.day from public.fleet_shifts s where s.id = p_id))) order by k.name)
           from public.cash_desks k where k.active and app_private.desk_ok(k.id)), '[]') end)
  end $$;

-- Экран водителя: + его подотчёт.
do $$
declare f text := pg_get_functiondef('app_private.fleet_my_day__raw()'::regprocedure); g text;
begin
  if position('fleet_balance' in f) > 0 then return; end if;
  g := replace(f, $q$'shift', case when sh is not null then app_private.fleet_shift_json(sh) end,$q$,
    $q$'shift', case when sh is not null then app_private.fleet_shift_json(sh) end,
    'balance', app_private.fleet_balance(me),$q$);
  if g = f then raise exception 'fleet_my_day changed, patch by hand'; end if;
  execute g;
end $$;

-- Кассир правит сумму на точке, пока деньги не приняты (если пересчитал иначе). Пишется в журнал изменений.
create or replace function app_private.fleet_stop_fix__raw(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare x public.fleet_shift_stops; amt numeric := round(nullif(replace(p->>'amount', ',', '.'), '')::numeric, 2);
begin
  if not (app_private.acc_edit('cash.journal') or app_private.fleet_manage()) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into x from public.fleet_shift_stops where id = (p->>'stop_id')::bigint;
  if not found then raise exception using message = 'not_found'; end if;
  if not exists (select 1 from public.fleet_shifts where id = x.shift_id and status = 'closed') then raise exception using message = 'not_closed'; end if;
  if amt is not null and (amt < 0 or amt >= 1e9) then raise exception using message = 'bad_amount'; end if;
  update public.fleet_shift_stops set amount = amt, note = case when p ? 'note' then nullif(btrim(p->>'note'), '') else note end where id = x.id;
  return app_private.fleet_shift_json(x.shift_id);
end $$;

-- 4. Принять деньги по путевому листу.
create or replace function app_private.fleet_shift_accept__raw(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare s public.fleet_shifts; d public.fleet_drivers; r public.fleet_routes; v_desk uuid := nullif(p->>'desk_id', '')::uuid;
  v_cnt numeric := round(nullif(replace(p->>'counted', ',', '.'), '')::numeric, 2); j jsonb; v_led text; ids bigint[] := '{}'; v_op bigint;
  x record; v_spent numeric; v_at timestamptz; who text; dco uuid; tag text;
begin
  if not app_private.acc_edit('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into s from public.fleet_shifts where id = (p->>'id')::bigint for update;
  if not found then raise exception using message = 'not_found'; end if;
  if s.status <> 'closed' then raise exception using message = case when s.status = 'accepted' then 'already_accepted' else 'not_closed' end; end if;
  if v_desk is null or not exists (select 1 from public.cash_desks where id = v_desk and active) then raise exception using message = 'bad_desk'; end if;
  select company_id into dco from public.cash_desks where id = v_desk;
  if not app_private.desk_ok(v_desk) or not app_private.cash_ok(v_desk, dco) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  j := app_private.fleet_shift_json(s.id);
  -- Сдать может быть меньше нуля: оплата наёмному за рейс больше собранного — тогда кассир доплачивает.
  if v_cnt is null then raise exception using message = 'bad_amount'; end if;
  if v_cnt <> round((j->>'to_hand')::numeric, 2) then raise exception using message = 'mismatch'; end if;
  select * into d from public.fleet_drivers where id = s.driver_id;
  select * into r from public.fleet_routes where id = s.route_id;
  v_led := app_private.desk_ledger(v_desk, s.day);
  v_at := coalesce(s.ended_at, now());
  who := btrim(coalesce((select f.data->>'Наименование' from public.onec_raw f where f.meta = 'Справочник.ФизическиеЛица' and f.id = d.fiz_1c limit 1), d.name));
  tag := s.no || coalesce(', маршрут ' || r.name, '');
  if v_led = 'adonai' then
    -- ПКО по каждой точке: оплата покупателя, принято от экспедитора.
    for x in select st.counterparty_id, c.name, st.amount, coalesce(st.done_at, v_at) at,
        (select o2.company_id from public.onec_raw rr join public.onec_partners pt on pt.code_1c = split_part(rr.data->>'Контрагент', ':', 2)
           join public.onec_orgs o2 on o2.code_1c = split_part(rr.data->>'Организация', ':', 2)
          where rr.meta = 'Документ.РеализацияТоваровУслуг' and rr.kind = 'doc' and not rr.removed and pt.counterparty_id = st.counterparty_id
            and rr.doc_at >= (s.day::timestamp at time zone 'Europe/Kyiv') and rr.doc_at < ((s.day + 1)::timestamp at time zone 'Europe/Kyiv')
          order by rr.doc_at desc limit 1) co
      from public.fleet_shift_stops st join public.counterparties c on c.id = st.counterparty_id
     where st.shift_id = s.id and coalesce(st.amount, 0) > 0 order by st.sort, st.id
    loop
      insert into public.cash_ops (desk_id, op_at, direction, kind, amount, counterparty_id, counterparty_name, company_id, purpose, entered_by_name)
      values (v_desk, x.at, 'in', 'buyer', x.amount, x.counterparty_id, x.name, coalesce(x.co, dco),
              left('Выручка по путевому листу ' || tag || '. Принято от экспедитора ' || who, 500), app_private.my_name())
      returning id into v_op;
      ids := ids || v_op;
    end loop;
    -- РКО под отчёт на расходы экспедитора и его авансовый отчёт по чекам.
    v_spent := (j->>'spent')::numeric;
    if v_spent > 0 then
      insert into public.cash_ops (desk_id, op_at, direction, kind, amount, counterparty_id, counterparty_name, company_id, purpose, entered_by_name)
      values (v_desk, v_at, 'out', 'accountable', v_spent, null, who, dco,
              left('Выдача под отчёт на расходы по путевому листу ' || tag, 500), app_private.my_name())
      returning id into v_op;
      ids := ids || v_op;
      insert into public.cash_advance_lines (op_id, item_id, amount, note, report_at, entered_by_name)
      select v_op, app_private.fleet_cost_item(c.kind), c.amount,
             left(concat_ws(', ', case c.kind when 'fuel' then 'Заправка' when 'parts' then 'Запчасти' when 'repair' then 'Ремонт'
                 when 'wash' then 'Мойка' when 'parking' then 'Стоянка' else 'Другой расход' end,
               case when c.liters is not null then c.liters::text || ' л' end, nullif(c.ai->>'seller', ''), nullif(c.note, ''), 'чек с фото в ' || s.no), 300),
             c.at, app_private.my_name()
        from public.fleet_shift_costs c where c.shift_id = s.id and c.cancelled_at is null order by c.at;
    end if;
    -- РКО наёмному за рейс.
    if coalesce(s.pay_trip, 0) > 0 then
      if d.counterparty_id is null then raise exception using message = 'need_payee'; end if;
      insert into public.cash_ops (desk_id, op_at, direction, kind, amount, counterparty_id, counterparty_name, company_id, purpose, entered_by_name, item_id)
      values (v_desk, v_at, 'out', 'supplier', s.pay_trip, d.counterparty_id, (select c.name from public.counterparties c where c.id = d.counterparty_id), dco,
              left('Оплата за рейс по путевому листу ' || tag, 500), app_private.my_name(), 9)
      returning id into v_op;
      ids := ids || v_op;
    end if;
  end if;
  update public.fleet_shifts set status = 'accepted', desk_id = v_desk, accepted_at = now(), accepted_by_name = app_private.my_name(),
    counted = v_cnt, ledger = v_led, cash_ops = ids, updated_at = now() where id = s.id;
  return app_private.fleet_shift_json(s.id);
end $$;

-- Отменить приём: документы сайта отменяются (не удаляются), лист снова ждёт приёма.
create or replace function app_private.fleet_shift_unaccept__raw(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare s public.fleet_shifts; i bigint; why text := nullif(left(btrim(coalesce(p->>'reason', '')), 300), '');
begin
  if not app_private.acc_edit('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into s from public.fleet_shifts where id = (p->>'id')::bigint for update;
  if not found or s.status <> 'accepted' then raise exception using message = 'not_accepted'; end if;
  foreach i in array s.cash_ops loop
    perform app_private.cash_op_cancel(i, coalesce(why, 'Отменён приём путевого листа ' || s.no));
    update public.cash_advance_lines set cancelled_at = now() where op_id = i and cancelled_at is null;
  end loop;
  update public.fleet_shifts set status = 'closed', accepted_at = null, accepted_by_name = null, counted = null, ledger = null,
    cash_ops = '{}', updated_at = now() where id = s.id;
  return app_private.fleet_shift_json(s.id);
end $$;

-- Наружу — через out_mask, как у всех функций сайта.
create or replace function public.fleet_stop_fix(p jsonb) returns jsonb language sql security definer set search_path to '' as $$
  select app_private.out_mask(app_private.fleet_stop_fix__raw(p)::jsonb)::jsonb $$;
create or replace function public.fleet_shift_accept(p jsonb) returns jsonb language sql security definer set search_path to '' as $$
  select app_private.out_mask(app_private.fleet_shift_accept__raw(p)::jsonb)::jsonb $$;
create or replace function public.fleet_shift_unaccept(p jsonb) returns jsonb language sql security definer set search_path to '' as $$
  select app_private.out_mask(app_private.fleet_shift_unaccept__raw(p)::jsonb)::jsonb $$;
do $$ declare f text; begin
  foreach f in array array['public.fleet_stop_fix(jsonb)', 'public.fleet_shift_accept(jsonb)', 'public.fleet_shift_unaccept(jsonb)'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- 5. Справочник: водителю — физлицо один-эс, контрагент для оплаты за рейс, подотчёт.
do $$
declare f text := pg_get_functiondef('app_private.fleet_ref__raw(jsonb)'::regprocedure); g text;
begin
  if position('fiz_1c' in f) > 0 then return; end if;
  g := replace(f, $q$'phone', d.phone, 'note', d.note, 'active', d.active and not d.removed_1c,$q$,
    $q$'phone', d.phone, 'note', d.note, 'active', d.active and not d.removed_1c,
        'fiz_1c', d.fiz_1c, 'fiz', (select f.data->>'Наименование' from public.onec_raw f where f.meta = 'Справочник.ФизическиеЛица' and f.id = d.fiz_1c limit 1),
        'payee_id', d.counterparty_id, 'payee', (select c.name from public.counterparties c where c.id = d.counterparty_id),
        'balance', case when app_private.fleet_viewer() then app_private.fleet_balance(d.id) end,$q$);
  g := replace(g, $q$'desks', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name) order by k.name)$q$,
    $q$'persons', case when app_private.fleet_manage() then coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'name', btrim(f.data->>'Наименование')) order by f.data->>'Наименование')
        from public.onec_raw f where f.meta = 'Справочник.ФизическиеЛица' and not f.removed and not coalesce((f.data->>'ЭтоГруппа')::boolean, false)), '[]') end,
    'desks', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name, 'ledger', app_private.desk_ledger(k.id, (now() at time zone 'Europe/Kyiv')::date)) order by k.name)$q$);
  if g = f or position('persons' in g) = 0 or position('fiz_1c' in g) = 0 then raise exception 'fleet_ref changed, patch by hand'; end if;
  execute g;
end $$;

do $$
declare f text := pg_get_functiondef('app_private.fleet_save__raw(jsonb)'::regprocedure); g text;
begin
  if position('fiz_1c' in f) > 0 then return; end if;
  g := replace(f, $q$      phone = case when p ? 'phone' then nullif(btrim(p->>'phone'), '') else phone end,$q$,
    $q$      phone = case when p ? 'phone' then nullif(btrim(p->>'phone'), '') else phone end,
      fiz_1c = case when p ? 'fiz_1c' then nullif(p->>'fiz_1c', '') else fiz_1c end,
      counterparty_id = case when p ? 'payee_id' then nullif(p->>'payee_id', '')::bigint else counterparty_id end,$q$);
  if g = f then raise exception 'fleet_save changed, patch by hand'; end if;
  execute g;
end $$;

do $$ declare f text; begin
  foreach f in array array['app_private.cash_desk_ledger_set__raw(jsonb)', 'app_private.fleet_stop_fix__raw(jsonb)', 'app_private.fleet_shift_accept__raw(jsonb)', 'app_private.fleet_shift_unaccept__raw(jsonb)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
