-- Откат 20261229093000_crew_cash_safe.sql: выдача в «Экипажах» как в 20261229043000. Ведомости и ордера остаются. Повторять можно.
begin;
create or replace function app_private.crew_can_pay() returns boolean
language sql stable security definer set search_path to '' as $$
  select app_private.is_owner()
      or app_private.is_boss()
      or (not app_private.is_director() and app_private.has_section('cash'))
$$;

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
commit;
