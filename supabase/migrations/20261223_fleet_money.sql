-- Деньги водителя (план Дота, этап 2; Оля «Да, начинай» 23.12). Бухгалтерский порядок кассы не меняем.
-- Расход вносится один раз и привязан к машине (по умолчанию машина рейса, можно выбрать другую, один чек можно
-- разделить на несколько машин). Чем платил: из выручки (как было — уменьшает «сдать в кассу»), из подотчёта (уже выданных
-- денег — не уменьшает сдачу, при приёме ложится строкой в старый подотчёт) или картой фирмы (не деньги водителя — только
-- учёт расхода машины). «Чека нет» — отдельная пометка: такой расход в авансовый отчёт сам не попадает и остаётся под отчётом.
-- Подотчёт водителя по выдачам и датам; расходы машины в её карточке.

alter table public.fleet_shift_costs add column if not exists vehicle_id bigint references public.fleet_vehicles(id);
alter table public.fleet_shift_costs add column if not exists pay text not null default 'cash';
alter table public.fleet_shift_costs add column if not exists no_receipt boolean not null default false;
alter table public.fleet_shift_costs add column if not exists grp bigint;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'fleet_shift_costs_pay_chk') then
    alter table public.fleet_shift_costs add constraint fleet_shift_costs_pay_chk check (pay in ('cash', 'advance', 'card'));
  end if;
end $$;
update public.fleet_shift_costs c set vehicle_id = s.vehicle_id from public.fleet_shifts s where s.id = c.shift_id and c.vehicle_id is null;
create index if not exists fleet_shift_costs_vehicle on public.fleet_shift_costs(vehicle_id, at);
alter table public.fleet_shifts add column if not exists adv_lines bigint[] not null default '{}';

-- выдачи под отчёт водителя (сайт и один-эс), как в fleet_balance
create or replace function app_private.fleet_adv_ops(p_driver bigint) returns table (id bigint, op_at timestamptz, amount numeric, doc text, site boolean, lines numeric)
  language sql stable security definer set search_path to '' as $f$
  with d as (select * from public.fleet_drivers where id = p_driver)
  select o.id, o.op_at, o.amount, coalesce(o.doc_no::text, o.onec_no::text), o.onec_id is null,
         coalesce((select sum(l.amount) from public.cash_advance_lines l where l.op_id = o.id and l.cancelled_at is null), 0)
    from public.cash_ops o, d
   where o.cancelled_at is null and o.kind = 'accountable' and o.op_at >= timestamptz '2026-01-01 00:00+02'
     and (o.id = any (select unnest(s.cash_ops) from public.fleet_shifts s where s.driver_id = d.id)
       or (d.counterparty_id is not null and o.counterparty_id = d.counterparty_id)
       or (d.fiz_1c is not null and o.onec_id is not null and exists (select 1 from public.onec_raw r
             where r.meta = 'Документ.РасходныйКассовыйОрдер' and r.id = o.onec_id and r.data->>'Контрагент' = 'Справочник.ФизическиеЛица:' || d.fiz_1c)))
$f$;
revoke all on function app_private.fleet_adv_ops(bigint) from public, anon, authenticated;

-- подотчёт по выдачам: закрытое (возвраты, авансовые отчёты один-эс, строки сайта без привязки) раскладываем на самые старые выдачи
create or replace function app_private.fleet_advances_json(p_driver bigint) returns jsonb
  language plpgsql stable security definer set search_path to '' as $f$
declare b jsonb := app_private.fleet_balance(p_driver); pool numeric; x record; res jsonb := '[]'; clo numeric;
begin
  pool := coalesce((b->>'returned')::numeric, 0) + coalesce((b->>'reported')::numeric, 0)
        - coalesce((select sum(lines) from app_private.fleet_adv_ops(p_driver)), 0);
  for x in select * from app_private.fleet_adv_ops(p_driver) order by op_at, id loop
    clo := least(x.amount, x.lines + greatest(pool, 0));
    pool := pool - greatest(clo - x.lines, 0);
    res := res || jsonb_build_object('id', x.id, 'at', x.op_at, 'doc', x.doc, 'amount', x.amount, 'closed', clo, 'open', round(x.amount - clo, 2));
  end loop;
  return jsonb_build_object('total', b, 'ops', (select coalesce(jsonb_agg(e order by e->>'at' desc), '[]') from jsonb_array_elements(res) e where (e->>'open')::numeric > 0),
    'over', case when pool > 0.005 then round(pool, 2) end);
end $f$;
revoke all on function app_private.fleet_advances_json(bigint) from public, anon, authenticated;

create or replace function app_private.fleet_driver_advances__raw(p_driver bigint) returns jsonb
  language sql stable security definer set search_path to '' as $f$
  select case when app_private.fleet_viewer() or p_driver = app_private.fleet_me() then app_private.fleet_advances_json(p_driver) end $f$;
revoke all on function app_private.fleet_driver_advances__raw(bigint) from public, anon;
grant execute on function app_private.fleet_driver_advances__raw(bigint) to authenticated;
create or replace function public.fleet_driver_advances(p_driver bigint) returns jsonb language sql stable security definer set search_path to '' as
$f$ select app_private.out_mask(app_private.fleet_driver_advances__raw(p_driver)::jsonb)::jsonb $f$;
revoke all on function public.fleet_driver_advances(bigint) from public, anon;
grant execute on function public.fleet_driver_advances(bigint) to authenticated, service_role;

-- расход: машина, чем платил, «чека нет», разделение чека на машины
create or replace function app_private.fleet_cost_save__raw(p jsonb) returns jsonb
  language plpgsql security definer set search_path to '' as $f$
declare me bigint := app_private.fleet_me(); sid bigint := (p->>'shift_id')::bigint; s public.fleet_shifts;
  v_pay text := coalesce(nullif(p->>'pay', ''), 'cash'); v_nr boolean := coalesce((p->>'no_receipt')::boolean, false);
  v_amt numeric := nullif(replace(p->>'amount', ',', '.'), '')::numeric; v_veh bigint; v_main bigint; x jsonb; v_rest numeric; v_lit numeric;
begin
  if me is null and not app_private.fleet_manage() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into s from public.fleet_shifts where id = sid and status = 'open' and (driver_id = me or app_private.fleet_manage());
  if s.id is null then raise exception using message = 'shift_closed'; end if;
  if p ? 'cancel' then
    update public.fleet_shift_costs c set cancelled_at = now()
     where c.shift_id = sid and c.cancelled_at is null
       and (c.id = (p->>'cancel')::bigint or c.grp = (select g.grp from public.fleet_shift_costs g where g.id = (p->>'cancel')::bigint and g.shift_id = sid));
    return app_private.fleet_shift_json(sid);
  end if;
  if v_pay not in ('cash', 'advance', 'card') then raise exception using message = 'bad_pay'; end if;
  if coalesce(p->>'photo', '') = '' and not v_nr then raise exception using message = 'no_photo'; end if;
  if v_nr and coalesce(btrim(p->>'note'), '') = '' then raise exception using message = 'no_note'; end if;
  if coalesce(v_amt, 0) <= 0 then raise exception using message = 'bad_amount'; end if;
  if v_pay = 'advance' and coalesce((app_private.fleet_balance(s.driver_id)->>'open')::numeric, 0) <= 0 then raise exception using message = 'no_advance'; end if;
  v_veh := coalesce(nullif(p->>'vehicle_id', '')::bigint, s.vehicle_id);
  if v_veh is not null and not exists (select 1 from public.fleet_vehicles v where v.id = v_veh and v.active and not v.removed_1c) then raise exception using message = 'bad_vehicle'; end if;
  v_rest := v_amt;
  for x in select * from jsonb_array_elements(coalesce(p->'split', '[]')) loop
    if nullif(x->>'vehicle_id', '') is null or not exists (select 1 from public.fleet_vehicles v where v.id = (x->>'vehicle_id')::bigint and v.active and not v.removed_1c)
      then raise exception using message = 'bad_vehicle'; end if;
    if coalesce(nullif(replace(x->>'amount', ',', '.'), '')::numeric, 0) <= 0 then raise exception using message = 'bad_amount'; end if;
    v_rest := v_rest - replace(x->>'amount', ',', '.')::numeric;
  end loop;
  if v_rest <= 0 then raise exception using message = 'split_sum'; end if;
  v_lit := nullif(replace(p->>'liters', ',', '.'), '')::numeric;
  insert into public.fleet_shift_costs (shift_id, kind, amount, liters, odo, photo, ai, note, vehicle_id, pay, no_receipt)
  values (sid, coalesce(nullif(p->>'kind', ''), 'other'), v_rest, case when v_lit is not null then round(v_lit * v_rest / v_amt, 2) end,
          nullif(p->>'odo', '')::int, nullif(p->>'photo', ''), case when jsonb_typeof(p->'ai') = 'object' then p->'ai' end, nullif(btrim(p->>'note'), ''), v_veh, v_pay, v_nr)
  returning id into v_main;
  if jsonb_array_length(coalesce(p->'split', '[]')) > 0 then
    update public.fleet_shift_costs set grp = v_main where id = v_main;
    insert into public.fleet_shift_costs (shift_id, kind, amount, liters, photo, ai, note, vehicle_id, pay, no_receipt, grp)
    select sid, coalesce(nullif(p->>'kind', ''), 'other'), replace(e->>'amount', ',', '.')::numeric,
           case when v_lit is not null then round(v_lit * replace(e->>'amount', ',', '.')::numeric / v_amt, 2) end,
           nullif(p->>'photo', ''), null, nullif(btrim(p->>'note'), ''), (e->>'vehicle_id')::bigint, v_pay, v_nr, v_main
      from jsonb_array_elements(p->'split') e;
  end if;
  return app_private.fleet_shift_json(sid);
end $f$;

-- путевой лист: «сдать в кассу» уменьшают только расходы из выручки; остальное показываем отдельно
create or replace function app_private.fleet_shift_json(p_id bigint) returns jsonb
  language sql stable security definer set search_path to '' as $f$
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
        'photo', x.photo, 'note', x.note, 'at', x.at, 'vehicle_id', x.vehicle_id, 'vehicle', (select concat_ws(' ', vv.plate, vv.name) from public.fleet_vehicles vv where vv.id = x.vehicle_id),
        'pay', x.pay, 'no_receipt', x.no_receipt, 'grp', x.grp) order by x.at, x.id)
      from public.fleet_shift_costs x where x.shift_id = s.id and x.cancelled_at is null), '[]'),
    'collected', (select coalesce(sum(x.amount), 0) from public.fleet_shift_stops x where x.shift_id = s.id),
    'spent', (select coalesce(sum(x.amount), 0) from public.fleet_shift_costs x where x.shift_id = s.id and x.cancelled_at is null and x.pay = 'cash'),
    'spent_advance', (select coalesce(sum(x.amount), 0) from public.fleet_shift_costs x where x.shift_id = s.id and x.cancelled_at is null and x.pay = 'advance'),
    'spent_card', (select coalesce(sum(x.amount), 0) from public.fleet_shift_costs x where x.shift_id = s.id and x.cancelled_at is null and x.pay = 'card'),
    'no_receipt', (select coalesce(sum(x.amount), 0) from public.fleet_shift_costs x where x.shift_id = s.id and x.cancelled_at is null and x.no_receipt and x.pay <> 'card'),
    'extra_stops', (select count(*) from public.fleet_shift_stops x where x.shift_id = s.id and x.extra and x.done_at is not null),
    'pay_trip', s.pay_trip,
    'to_hand', (select coalesce(sum(x.amount), 0) from public.fleet_shift_stops x where x.shift_id = s.id)
             - (select coalesce(sum(x.amount), 0) from public.fleet_shift_costs x where x.shift_id = s.id and x.cancelled_at is null and x.pay = 'cash')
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
    'balance', app_private.fleet_balance(s.driver_id), 'load', app_private.fleet_shift_docs_json(s.id))
  from public.fleet_shifts s join public.fleet_drivers d on d.id = s.driver_id
  left join public.fleet_routes r on r.id = s.route_id left join public.fleet_vehicles v on v.id = s.vehicle_id
  left join public.cash_desks k on k.id = s.desk_id where s.id = p_id
$f$;

-- приём денег: в авансовый отчёт — только расходы с чеком; из подотчёта — строкой в самую старую открытую выдачу сайта
do $$
declare d text;
begin
  d := pg_get_functiondef('app_private.fleet_shift_accept__raw(jsonb)'::regprocedure);
  if position('adv_lines' in d) = 0 then
    d := replace(d, 'who text; dco uuid; tag text;', 'who text; dco uuid; tag text; advs bigint[] := ''{}''; y record; v_aop bigint; v_lid bigint;');
    d := replace(d, 'from public.fleet_shift_costs c where c.shift_id = s.id and c.cancelled_at is null order by c.at;',
                    'from public.fleet_shift_costs c where c.shift_id = s.id and c.cancelled_at is null and c.pay = ''cash'' and not c.no_receipt order by c.at;');
    d := replace(d, '    if coalesce(s.pay_trip, 0) > 0 then',
'    for y in select c.* from public.fleet_shift_costs c where c.shift_id = s.id and c.cancelled_at is null and c.pay = ''advance'' and not c.no_receipt order by c.at, c.id loop
      select a.id into v_aop from app_private.fleet_adv_ops(s.driver_id) a where a.site and a.amount - a.lines > 0 order by a.op_at, a.id limit 1;
      if v_aop is null then raise exception using message = ''no_advance''; end if;
      insert into public.cash_advance_lines (op_id, item_id, amount, note, report_at, entered_by_name)
      values (v_aop, app_private.fleet_cost_item(y.kind), y.amount,
              left(concat_ws('', '', case y.kind when ''fuel'' then ''Заправка'' when ''parts'' then ''Запчасти'' when ''repair'' then ''Ремонт''
                 when ''wash'' then ''Мойка'' when ''parking'' then ''Стоянка'' else ''Другой расход'' end,
                 case when y.liters is not null then y.liters::text || '' л'' end, nullif(y.ai->>''seller'', ''''), nullif(y.note, ''''), ''чек с фото в '' || s.no), 300),
              y.at, app_private.my_name()) returning id into v_lid;
      advs := advs || v_lid;
    end loop;
    if coalesce(s.pay_trip, 0) > 0 then');
    d := replace(d, 'cash_ops = ids, updated_at = now() where id = s.id;', 'cash_ops = ids, adv_lines = advs, updated_at = now() where id = s.id;');
    if (length(d) - length(replace(d, 'adv_lines', ''))) / length('adv_lines') < 1 or position('c.pay = ''cash'' and not c.no_receipt' in d) = 0 or position('v_aop' in d) = 0 then
      raise exception 'fleet_shift_accept__raw: anchor not found';
    end if;
    execute d;
  end if;
  d := pg_get_functiondef('app_private.fleet_shift_unaccept__raw(jsonb)'::regprocedure);
  if position('adv_lines' in d) = 0 then
    d := replace(d, '  update public.fleet_shifts set status = ''closed'', accepted_at = null,',
                    '  update public.cash_advance_lines set cancelled_at = now() where id = any (s.adv_lines) and cancelled_at is null;' || chr(10) || '  update public.fleet_shifts set status = ''closed'', accepted_at = null,');
    d := replace(d, 'cash_ops = ''{}'', updated_at = now()', 'cash_ops = ''{}'', adv_lines = ''{}'', updated_at = now()');
    if position('s.adv_lines' in d) = 0 or position('adv_lines = ''{}''' in d) = 0 then raise exception 'fleet_shift_unaccept__raw: anchor not found'; end if;
    execute d;
  end if;
  -- водителю на его странице — подотчёт по выдачам
  d := pg_get_functiondef('app_private.fleet_my_day__raw()'::regprocedure);
  if position('fleet_advances_json' in d) = 0 then
    d := replace(d, '''balance'', app_private.fleet_balance(me),', '''balance'', app_private.fleet_balance(me), ''advances'', app_private.fleet_advances_json(me),');
    if position('fleet_advances_json' in d) = 0 then raise exception 'fleet_my_day__raw: anchor not found'; end if;
    execute d;
  end if;
end $$;

-- расходы машины: по дням, по видам, чем платили; пробег по путевым листам; расход топлива — только по остаткам в баке (их пока нет)
create or replace function app_private.fleet_vehicle_costs__raw(p jsonb) returns jsonb
  language sql stable security definer set search_path to '' as $f$
  with v as (select * from public.fleet_vehicles where id = (p->>'vehicle_id')::bigint),
  per as (select coalesce(nullif(p->>'from', '')::date, (now() at time zone 'Europe/Kyiv')::date - 30) d1, coalesce(nullif(p->>'to', '')::date, (now() at time zone 'Europe/Kyiv')::date) d2),
  c as (select x.*, s.no, s.day, dr.name driver from public.fleet_shift_costs x join public.fleet_shifts s on s.id = x.shift_id join public.fleet_drivers dr on dr.id = s.driver_id, v, per
         where x.vehicle_id = v.id and x.cancelled_at is null and s.day between per.d1 and per.d2),
  k as (select coalesce(sum(s.end_odo - s.start_odo), 0) km, count(*) n from public.fleet_shifts s, v, per
         where s.vehicle_id = v.id and s.status <> 'cancelled' and s.day between per.d1 and per.d2 and s.end_odo is not null and s.start_odo is not null and s.end_odo >= s.start_odo)
  select case when not (app_private.fleet_viewer() and app_private.acc_view('fleet')) then null else jsonb_build_object(
    'from', per.d1, 'to', per.d2, 'norm_l100', v.norm_l100, 'km', k.km, 'trips', k.n,
    'liters', (select sum(liters) from c where kind = 'fuel'),
    'total', (select coalesce(sum(amount), 0) from c),
    'by_kind', (select coalesce(jsonb_object_agg(kind, s), '{}') from (select kind, sum(amount) s from c group by 1) z),
    'by_pay', (select coalesce(jsonb_object_agg(pay, s), '{}') from (select pay, sum(amount) s from c group by 1) z),
    'per_km', case when k.km > 0 then round((select coalesce(sum(amount), 0) from c) / k.km, 2) end,
    'rows', (select coalesce(jsonb_agg(jsonb_build_object('at', at, 'day', day, 'kind', kind, 'amount', amount, 'liters', liters, 'pay', pay, 'no_receipt', no_receipt,
        'driver', driver, 'no', no, 'note', note) order by at desc), '[]') from c)) end
  from v, per, k
$f$;
revoke all on function app_private.fleet_vehicle_costs__raw(jsonb) from public, anon;
grant execute on function app_private.fleet_vehicle_costs__raw(jsonb) to authenticated;
create or replace function public.fleet_vehicle_costs(p jsonb) returns jsonb language sql stable security definer set search_path to '' as
$f$ select app_private.out_mask(app_private.fleet_vehicle_costs__raw(p)::jsonb)::jsonb $f$;
revoke all on function public.fleet_vehicle_costs(jsonb) from public, anon;
grant execute on function public.fleet_vehicle_costs(jsonb) to authenticated, service_role;
