-- Обязательное закрытие кассы покупюрно + фиксированный факт и расчёт недостачи/излишка (Оля, 30.12.2026)
-- 1) cash_count_save: поддерживает require_bills (обязательный ввод по купюрам или явная отметка «Касса пуста — 0»)
--    и разрешён тем, кто ведёт журнал кассы (cash.journal) или кассовую книгу (cash.book).
-- 2) cash_counts_list: отдаёт историю закрытий/пересчётов с текущим расхождением (live_diff) и киевской датой.
-- 3) cash_desks_list: добавляет last_count по каждой доступной кассе (фиксированный факт, live_diff, closed_today)
--    — и Касса, и Главная видят расхождение сразу без лишних запросов.
-- 4) cash_closing_status(p_day): факт и недостача/излишек по доступным кассам за выбранный день (для Главной).

create or replace function app_private.cash_count_save(p jsonb)
returns json
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_desk uuid := nullif(p->>'desk_id', '')::uuid;
  v_b jsonb := app_private.bills_clean(p->'bills');
  v_note text := nullif(btrim(coalesce(p->>'note', '')), '');
  v_req_bills boolean := coalesce((p->>'require_bills')::boolean, false);
  v_empty boolean := coalesce((p->>'empty_desk')::boolean, false);
  v_c numeric;
  v_book numeric;
  v_id bigint;
  v_at timestamptz := coalesce(nullif(p->>'at', '')::timestamptz, now());
  v_saved_at timestamptz;
begin
  if not (app_private.acc_edit('cash.book') or app_private.acc_edit('cash.journal')) or not app_private.desk_ok(v_desk) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if v_desk is null or not exists (select 1 from public.cash_desks where id = v_desk) then
    raise exception using errcode = '22023', message = 'bad_desk';
  end if;

  if v_req_bills then
    if v_b is not null then
      v_c := app_private.bills_sum(v_b);
    elsif v_empty then
      v_c := 0;
      v_b := '{"coins": 0}'::jsonb;
    else
      raise exception using errcode = '22023', message = 'need_bills';
    end if;
  else
    -- обратная совместимость: по купюрам (сумма считается сама) или одной суммой
    v_c := case when v_b is not null then app_private.bills_sum(v_b) else round(nullif(p->>'amount', '')::numeric, 2) end;
  end if;

  if v_c is null or v_c < 0 or v_c >= 1e12 then
    raise exception using errcode = '22023', message = 'bad_amount';
  end if;
  if length(coalesce(v_note, '')) > 300 then
    raise exception using errcode = '22023', message = 'too_long';
  end if;
  if v_at > now() + interval '2 minutes' or v_at < now() - interval '400 days' then
    raise exception using errcode = '22023', message = 'bad_time';
  end if;

  v_saved_at := least(v_at, now());
  v_book := app_private.cash_balance(v_desk, v_saved_at);
  insert into public.cash_counts (desk_id, counted_at, bills, counted, book, note, entered_by_name)
  values (v_desk, v_saved_at, v_b, v_c, v_book, v_note, app_private.my_name())
  returning id into v_id;

  return json_build_object(
    'id', v_id,
    'at', v_saved_at,
    'day', (v_saved_at at time zone 'Europe/Kyiv')::date,
    'counted', v_c,
    'book', v_book,
    'diff', v_c - v_book,
    'bills', v_b
  );
end $function$;

create or replace function app_private.cash_counts_list(p_desk uuid)
returns json
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_live numeric;
  v_today date := (now() at time zone 'Europe/Kyiv')::date;
begin
  if not (app_private.acc_view('cash.book') or app_private.acc_view('cash.journal')) or not app_private.desk_ok(p_desk) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  v_live := app_private.cash_balance(p_desk, now());
  return json_build_object(
    'book', v_live,
    'today', v_today,
    'rows', coalesce((
      select json_agg(json_build_object(
        'id', c.id,
        'at', c.counted_at,
        'day', (c.counted_at at time zone 'Europe/Kyiv')::date,
        'bills', c.bills,
        'has_bills', (c.bills is not null),
        'counted', c.counted,
        'book', c.book,
        'diff', c.counted - c.book,
        'live_diff', c.counted - v_live,
        'note', c.note,
        'who', c.entered_by_name
      ) order by c.counted_at desc, c.id desc)
      from (
        select *
        from public.cash_counts
        where desk_id = p_desk
        order by counted_at desc, id desc
        limit 30
      ) c
    ), '[]'::json)
  );
end $function$;

create or replace function app_private.cash_desks_list()
returns json
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_today date := (now() at time zone 'Europe/Kyiv')::date;
begin
  if not (app_private.acc_view_any(array['cash.journal','cash.book','cash.transfer','ref.desks','sales.handover']) or app_private.acc_view_any(array['spend.all','spend.own'])) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  return coalesce((
    select json_agg(
      case when app_private.desk_ok(d.id) then
        json_build_object(
          'id', d.id,
          'name', d.name,
          'currency', d.currency,
          'active', d.active,
          'kind', d.kind,
          'is_main', d.is_main,
          'ledger', app_private.desk_ledger(d.id, v_today),
          'in_1c', exists (select 1 from app_private.onec_cash_desks m where m.desk_id = d.id),
          'adonai_from', (select m.till_date from app_private.onec_cash_desks m where m.desk_id = d.id),
          'unchecked', (select count(*) from public.cash_ops o where o.desk_id = d.id and o.auto and o.checked_at is null and o.cancelled_at is null),
          'rules', coalesce((select json_agg(json_build_object('id', r.id, 'account', r.account, 'card', r.card, 'company', co2.name) order by co2.name, r.account)
             from public.cash_auto_rules r left join public.bank_companies co2 on co2.id = r.company_id where r.desk_id = d.id), '[]'::json),
          'people', coalesce((select json_agg(json_build_object('id', c.id, 'name', c.name, 'code', c.code) order by c.name) from public.cash_desk_people dp join public.counterparties c on c.id = dp.counterparty_id where dp.desk_id = d.id), '[]'::json),
          'company_id', d.company_id,
          'company', co.name,
          'opening', d.balance,
          'opening_at', d.balance_at,
          'balance', bal.val,
          'ops', (select count(*) from public.cash_ops o where o.desk_id = d.id and o.cancelled_at is null),
          'last_op_at', (select max(o.op_at) from public.cash_ops o where o.desk_id = d.id and o.cancelled_at is null),
          'last_count', (
            select json_build_object(
              'id', lc.id,
              'at', lc.counted_at,
              'day', (lc.counted_at at time zone 'Europe/Kyiv')::date,
              'counted', lc.counted,
              'book', lc.book,
              'diff', lc.counted - lc.book,
              'live_diff', lc.counted - bal.val,
              'bills', lc.bills,
              'has_bills', (lc.bills is not null),
              'who', lc.entered_by_name,
              'note', lc.note,
              'closed_today', ((lc.counted_at at time zone 'Europe/Kyiv')::date = v_today)
            )
            from public.cash_counts lc
            where lc.desk_id = d.id
            order by lc.counted_at desc, lc.id desc
            limit 1
          ),
          'mine', true
        )
      else
        json_build_object('id', d.id, 'name', d.name, 'currency', d.currency, 'active', d.active, 'kind', d.kind, 'mine', false)
      end
      order by d.active desc, d.name
    )
    from public.cash_desks d
    left join public.bank_companies co on co.id = d.company_id
    left join lateral (select case when app_private.desk_ok(d.id) then app_private.cash_balance(d.id) end as val) bal on true
    where app_private.desk_ok(d.id) or d.active
  ), '[]'::json);
end $function$;

create or replace function app_private.cash_closing_status(p_day date default null)
returns json
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_today date := (now() at time zone 'Europe/Kyiv')::date;
  v_day date := coalesce(p_day, v_today);
  v_is_today boolean := (v_day = v_today);
  v_end_ts timestamptz := case when v_is_today then now() else (v_day + 1)::timestamp at time zone 'Europe/Kyiv' end;
begin
  if not app_private.acc_view_any(array['cash.journal','cash.book']) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  return json_build_object(
    'day', v_day,
    'today', v_today,
    'desks', coalesce((
      select json_agg(json_build_object(
        'desk_id', d.id,
        'name', d.name,
        'currency', d.currency,
        'book', bal.val,
        'closed', (dc.id is not null),
        'day_count', case when dc.id is not null then json_build_object(
          'id', dc.id,
          'at', dc.counted_at,
          'day', (dc.counted_at at time zone 'Europe/Kyiv')::date,
          'counted', dc.counted,
          'book', dc.book,
          'diff', dc.counted - dc.book,
          'live_diff', dc.counted - bal.val,
          'bills', dc.bills,
          'has_bills', (dc.bills is not null),
          'who', dc.entered_by_name,
          'note', dc.note
        ) end,
        'last_count', case when lc.id is not null then json_build_object(
          'id', lc.id,
          'at', lc.counted_at,
          'day', (lc.counted_at at time zone 'Europe/Kyiv')::date,
          'counted', lc.counted,
          'book', lc.book,
          'diff', lc.counted - lc.book,
          'live_diff', lc.counted - bal.val,
          'bills', lc.bills,
          'has_bills', (lc.bills is not null),
          'who', lc.entered_by_name,
          'note', lc.note
        ) end
      ) order by d.is_main desc, d.name)
      from public.cash_desks d
      cross join lateral (select app_private.cash_balance(d.id, v_end_ts) as val) bal
      left join lateral (
        select * from public.cash_counts c
        where c.desk_id = d.id and (c.counted_at at time zone 'Europe/Kyiv')::date = v_day
        order by c.counted_at desc, c.id desc
        limit 1
      ) dc on true
      left join lateral (
        select * from public.cash_counts c
        where c.desk_id = d.id
        order by c.counted_at desc, c.id desc
        limit 1
      ) lc on true
      where d.active and app_private.desk_ok(d.id)
    ), '[]'::json)
  );
end $function$;

create or replace function app_private.cash_closing_status__raw(p_day date default null)
returns json
language sql
set search_path to ''
as $function$ select app_private.cash_closing_status(p_day) $function$;

create or replace function public.cash_closing_status(p_day date default null)
returns json
language sql
set search_path to ''
as $function$ select app_private.out_mask(app_private.cash_closing_status__raw(p_day)::jsonb)::json $function$;

revoke all on function app_private.cash_closing_status(date) from public;
revoke all on function app_private.cash_closing_status__raw(date) from public;
revoke all on function public.cash_closing_status(date) from public;
grant execute on function app_private.cash_closing_status(date) to authenticated;
grant execute on function app_private.cash_closing_status__raw(date) to authenticated;
grant execute on function public.cash_closing_status(date) to authenticated, service_role;
