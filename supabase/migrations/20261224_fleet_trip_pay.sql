-- Оплата наёмному за рейс — заявкой на расход (Оля 24.12): наёмные программой не пользуются, это контрагент
-- на маршруте; выручку сдают целиком, оплату за рейс получают «в кассе». Заявку делает менеджер (иногда кассир) —
-- «всегда одинаково повторяется… автоматизировать, чтобы помочь менеджеру».
-- На погрузочном листе маршрута с наёмным сайт сам готовит черновик заявки: кому (контрагент из карточки водителя
-- «Кому платить за рейс»), сколько (цена рейса из маршрута), касса маршрута, статья «Транспорт и доставка», дата рейса.
-- Человек открывает черновик, проверяет и отправляет как обычную заявку. На один маршрут и день — одна заявка.
-- Чтобы не заплатить дважды: если по этому рейсу кассир уже выдал РКО за рейс при приёме путевого листа, заявку
-- не делаем; если заявка уже есть, путевой лист наёмного с оплатой за рейс не принимается.
-- Ничего не удаляет; новые таблица и функции, одна заплатка в приёме путевого листа.

create table if not exists public.fleet_trip_pays (
  id bigint generated always as identity primary key,
  route_id bigint not null references public.fleet_routes(id),
  day date not null,
  driver_id bigint references public.fleet_drivers(id),
  amount numeric(14,2) not null,
  request_id bigint not null references public.spend_requests(id),
  created_at timestamptz not null default now(),
  created_by_name text,
  unique (route_id, day));
alter table public.fleet_trip_pays enable row level security;
revoke all on table public.fleet_trip_pays from public, anon, authenticated;
drop trigger if exists no_delete on public.fleet_trip_pays;
create trigger no_delete before delete on public.fleet_trip_pays for each row execute function app_private.no_delete();
drop trigger if exists director_ro on public.fleet_trip_pays;
create trigger director_ro before insert or delete or update or truncate on public.fleet_trip_pays for each statement execute function app_private.director_ro();
drop trigger if exists audit_row on public.fleet_trip_pays;
create trigger audit_row after insert or update or delete on public.fleet_trip_pays for each row execute function app_private.audit_row('fleet', '');

-- p: {route_id, day, create}. Без create — только что показать на погрузочном листе.
create or replace function app_private.fleet_trip_pay__raw(p jsonb) returns jsonb
  language plpgsql security definer set search_path to '' as $f$
declare
  r public.fleet_routes; d public.fleet_drivers; c public.counterparties;
  dy date := coalesce(nullif(p->>'day', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  own boolean; tp public.fleet_trip_pays; rq public.spend_requests; paid_rko boolean; v_id bigint; v_code text;
begin
  if not (app_private.fleet_viewer() and app_private.acc_view('fleet')) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into r from public.fleet_routes where id = (p->>'route_id')::bigint;
  if r.id is null then raise exception using message = 'not_found'; end if;
  select * into d from public.fleet_drivers where id = coalesce(r.driver_id, r.ttn_driver_id);
  select coalesce(v.own, v.own_auto) into own from public.fleet_vehicles v where v.id = coalesce(r.vehicle_id, r.ttn_vehicle_id);
  if d.counterparty_id is null and own is distinct from false then return jsonb_build_object('hired', false); end if;
  select * into c from public.counterparties where id = d.counterparty_id;
  select * into tp from public.fleet_trip_pays where route_id = r.id and day = dy;
  if tp.id is not null then select * into rq from public.spend_requests where id = tp.request_id; end if;
  paid_rko := exists (select 1 from public.fleet_shifts s where s.route_id = r.id and s.day = dy and s.status = 'accepted' and coalesce(s.pay_trip, 0) > 0);
  if coalesce((p->>'create')::boolean, false) and (rq.id is null or rq.status = 'cancelled') then
    if paid_rko then raise exception using message = 'trip_paid'; end if;
    if c.id is null then raise exception using message = 'need_payee'; end if;
    if coalesce(r.price, 0) <= 0 then raise exception using message = 'no_price'; end if;
    if r.desk_id is null then raise exception using message = 'need_desk'; end if;
    v_code := case when c.code ~ '^([0-9]{8}|[0-9]{10})$' then c.code end;
    v_id := app_private.spend_save(jsonb_build_object('source_kind', 'cash', 'cash_desk_id', r.desk_id, 'amount', r.price,
      'recipient_name', left(c.name, 140), 'recipient_code', v_code, 'expense_item_id', 9, 'pay_by', dy,
      'purpose', left('Оплата за рейс: ' || r.name || ', ' || to_char(dy, 'DD.MM.YYYY'), 420),
      'note', 'Черновик сделал сайт по погрузочному листу. Проверьте и отправьте.'));
    update public.spend_requests set counterparty_id = c.id where id = v_id;
    if tp.id is null then
      insert into public.fleet_trip_pays (route_id, day, driver_id, amount, request_id, created_by_name)
      values (r.id, dy, d.id, r.price, v_id, app_private.my_name()) returning * into tp;
    else
      update public.fleet_trip_pays set request_id = v_id, amount = r.price, driver_id = d.id, created_at = now(), created_by_name = app_private.my_name() where id = tp.id returning * into tp;
    end if;
    select * into rq from public.spend_requests where id = v_id;
  end if;
  return jsonb_build_object('hired', true, 'driver', d.name, 'payee', c.name, 'price', r.price, 'desk', r.desk_id is not null,
    'paid_rko', paid_rko, 'request', case when rq.id is not null then jsonb_build_object('id', rq.id, 'status', rq.status, 'amount', rq.amount) end);
end $f$;
revoke all on function app_private.fleet_trip_pay__raw(jsonb) from public, anon;
grant execute on function app_private.fleet_trip_pay__raw(jsonb) to authenticated;
create or replace function public.fleet_trip_pay(p jsonb) returns jsonb
  language sql set search_path to '' as $f$ select app_private.out_mask(app_private.fleet_trip_pay__raw(p)::jsonb)::jsonb $f$;
revoke all on function public.fleet_trip_pay(jsonb) from public, anon;
grant execute on function public.fleet_trip_pay(jsonb) to authenticated;

-- Приём путевого листа: если на рейс уже есть заявка на оплату, РКО за рейс не делаем второй раз.
do $$
declare d text;
begin
  d := pg_get_functiondef('app_private.fleet_shift_accept__raw(jsonb)'::regprocedure);
  if position('trip_requested' in d) = 0 then
    d := replace(d, E'    if coalesce(s.pay_trip, 0) > 0 then\n      if d.counterparty_id is null then raise exception using message = ''need_payee''; end if;',
      E'    if coalesce(s.pay_trip, 0) > 0 then\n      if exists (select 1 from public.fleet_trip_pays tp join public.spend_requests q on q.id = tp.request_id where tp.route_id = s.route_id and tp.day = s.day and q.status <> ''cancelled'') then raise exception using message = ''trip_requested''; end if;\n      if d.counterparty_id is null then raise exception using message = ''need_payee''; end if;');
    if position('trip_requested' in d) = 0 then raise exception 'fleet_shift_accept__raw: anchor not found'; end if;
    execute d;
  end if;
end $$;
