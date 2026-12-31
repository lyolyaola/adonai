-- Сторож закрытой кассы (Оля, 31.12.2026):
-- 1) Таблица public.cash_closed_alerts фиксирует любое добавление, изменение суммы/даты или удаление
--    кассового ордера датой РАНЬШЕ последнего зафиксированного закрытия кассы (cash_counts.counted_at).
-- 2) Триггер app_private.cash_closed_guard_trg() на public.cash_ops срабатывает в реальном времени
--    (и для обмена с 1С, и для ручных правок), определяет ответственного (в т.ч. из 1С),
--    создаёт/обновляет замечание в «Аудите бухгалтерии» (buh_audit_issues, sev='crit')
--    и отправляет уведомление владельцу в личную комнату Donai («Донай: мои дела»).
-- 3) RPC public.cash_closed_alerts_list и public.cash_closed_alert_resolve отдают открытые
--    предупреждения на страницы «Касса» и «Главная» и позволяют закрыть их кнопкой «Разобрались».

create table if not exists public.cash_closed_alerts (
  id bigserial primary key,
  desk_id uuid not null references public.cash_desks(id) on delete cascade,
  count_id bigint references public.cash_counts(id) on delete set null,
  closed_at timestamptz not null,
  op_id bigint references public.cash_ops(id) on delete set null,
  event_kind text not null check (event_kind in ('insert', 'update', 'cancel')),
  doc_no text,
  doc_at timestamptz not null,
  direction text not null check (direction in ('in', 'out')),
  old_amount numeric(14,2),
  new_amount numeric(14,2),
  delta numeric(14,2) not null,
  counterparty text,
  responsible text,
  detected_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid,
  resolved_by_name text,
  resolve_note text,
  notified_chat_id bigint
);

create index if not exists idx_cash_closed_alerts_open
  on public.cash_closed_alerts (desk_id, detected_at desc)
  where resolved_at is null;

create index if not exists idx_cash_closed_alerts_recent
  on public.cash_closed_alerts (desk_id, detected_at desc);

alter table public.cash_closed_alerts enable row level security;
revoke all on public.cash_closed_alerts from public, anon, authenticated;

-- Синхронизация одного замечания в «Аудите бухгалтерии» по конкретной кассе
create or replace function app_private.cash_closed_audit_sync(p_desk uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_desk_name text;
  v_open_cnt int;
  v_sum_delta numeric;
  v_sample text;
  v_month text;
  v_key text := 'cash_closed:' || p_desk::text;
  v_owner_email text;
  v_owner_name text;
  v_owner_uid uuid;
begin
  select name into v_desk_name from public.cash_desks where id = p_desk;
  if v_desk_name is null then return; end if;

  select count(*)::int, coalesce(sum(delta), 0),
         string_agg(
           format('%s %s от %s (%s%s ₴%s)',
             case when direction = 'in' then 'ПКО' else 'РКО' end,
             coalesce(nullif(doc_no, ''), 'б/н'),
             to_char(doc_at at time zone 'Europe/Kyiv', 'DD.MM'),
             case when delta > 0 then '+' else '−' end,
             trim(to_char(abs(delta), 'FM999G999G990D00')),
             case when coalesce(responsible, '') <> '' then ', ' || responsible else '' end
           ),
           '; ' order by detected_at desc
         )
    into v_open_cnt, v_sum_delta, v_sample
    from (
      select * from public.cash_closed_alerts
      where desk_id = p_desk and resolved_at is null
      order by detected_at desc
      limit 5
    ) s;

  select count(*)::int, coalesce(sum(delta), 0)
    into v_open_cnt, v_sum_delta
    from public.cash_closed_alerts
    where desk_id = p_desk and resolved_at is null;

  if v_open_cnt = 0 then
    update public.buh_audit_issues
       set is_active = false,
           status = case when status in ('open', 'in_progress') then 'resolved' else status end,
           last_seen_at = now()
     where issue_key = v_key and is_active;
    return;
  end if;

  v_month := to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM');

  -- Ответственного по ТОВ берём из buh_accountants (или владельца, если бухгалтер не задан)
  select a.email, a.full_name, a.user_id
    into v_owner_email, v_owner_name, v_owner_uid
    from public.buh_accountants a
    where a.scope_label ilike '%ТОВ%'
    order by a.created_at limit 1;

  if v_owner_email is null then
    select u.email, u.full_name, u.user_id
      into v_owner_email, v_owner_name, v_owner_uid
      from public.app_users u
      where u.role = 'owner' and u.status = 'active'
      order by u.user_id limit 1;
  end if;

  insert into public.buh_audit_issues (
    issue_key, month, company_id, company_name, category, sev, title, detail,
    assignee_email, assignee_name, assignee_user_id, auto_detected, is_active, last_seen_at, status
  ) values (
    v_key, v_month, null, 'Касса · ' || v_desk_name, 'Банк и Касса', 'crit',
    format('Правки задним числом в закрытой кассе «%s»: %s шт. (%s%s ₴)',
      v_desk_name, v_open_cnt,
      case when v_sum_delta > 0 then '+' else '−' end,
      trim(to_char(abs(v_sum_delta), 'FM999G999G990D00'))),
    coalesce(v_sample, 'Обнаружены изменения документов раньше даты закрытия кассы.'),
    v_owner_email, v_owner_name, v_owner_uid, false, true, now(), 'open'
  )
  on conflict (issue_key) do update set
    month = excluded.month,
    sev = 'crit',
    title = excluded.title,
    detail = excluded.detail,
    is_active = true,
    status = case when public.buh_audit_issues.status in ('resolved', 'verified') then 'open' else public.buh_audit_issues.status end,
    last_seen_at = now();
exception when others then
  -- не мешаем проведению ордера при сбое аудита
  null;
end $function$;

-- Основная функция проверки одного затронутого ордера на конкретной кассе
create or replace function app_private.cash_closed_guard_check(
  p_desk uuid,
  p_op_id bigint,
  p_event text,
  p_doc_no text,
  p_doc_at timestamptz,
  p_dir text,
  p_old_amt numeric,
  p_new_amt numeric,
  p_delta numeric,
  p_cp text,
  p_onec_id text,
  p_fallback_who text
)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_lc public.cash_counts;
  v_resp text;
  v_desk_name text;
  v_cur text;
  v_alert_id bigint;
  v_owner uuid;
  v_room bigint;
  v_recent_pings int;
  v_mid bigint;
  v_action_ru text;
  v_msg text;
begin
  if p_desk is null or abs(coalesce(p_delta, 0)) < 0.005 then return; end if;

  select * into v_lc
    from public.cash_counts
    where desk_id = p_desk
    order by counted_at desc, id desc
    limit 1;

  if v_lc.id is null then return; end if;
  -- Игнорируем начальные остатки и совсем старый исторический импорт (> 400 дней до закрытия)
  if coalesce(p_doc_no, '') = 'Остаток' or p_doc_at < v_lc.counted_at - interval '400 days' then return; end if;

  -- Определяем ответственного (сначала из 1С, затем с сайта)
  if nullif(btrim(coalesce(p_onec_id, '')), '') is not null then
    select app_private.onec_ref_name(r.data->>'Ответственный')
      into v_resp
      from public.onec_raw r
      where r.id = p_onec_id
        and r.meta in ('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер', 'Документ.ВнутреннееПеремещениеНаличныхДенежныхСредств', 'Документ.ВыплатаЗарплатыВРознице')
      limit 1;
  end if;
  v_resp := coalesce(nullif(btrim(v_resp), ''), nullif(btrim(p_fallback_who), ''));

  insert into public.cash_closed_alerts (
    desk_id, count_id, closed_at, op_id, event_kind,
    doc_no, doc_at, direction, old_amount, new_amount, delta,
    counterparty, responsible
  ) values (
    p_desk, v_lc.id, v_lc.counted_at, p_op_id, p_event,
    p_doc_no, p_doc_at, p_dir, p_old_amt, p_new_amt, round(p_delta, 2),
    nullif(btrim(coalesce(p_cp, '')), ''), v_resp
  )
  returning id into v_alert_id;

  perform app_private.cash_closed_audit_sync(p_desk);

  -- Уведомление владельцу в комнату «Донай: мои дела» (защищено от спама и ошибок)
  begin
    select name, currency into v_desk_name, v_cur from public.cash_desks where id = p_desk;
    select user_id into v_owner from public.app_users where role = 'owner' and status = 'active' order by user_id limit 1;
    if v_owner is not null then
      select count(*)::int into v_recent_pings
        from public.cash_closed_alerts
        where desk_id = p_desk and notified_chat_id is not null and detected_at > now() - interval '10 minutes';

      if v_recent_pings < 5 then
        select room_id into v_room from app_private.donai_note_rooms where user_id = v_owner;
        if v_room is null then
          insert into public.chat_rooms (kind, title, created_by)
            values ('group', 'Донай: мои дела', v_owner)
            returning id into v_room;
          insert into public.chat_members (room_id, user_id) values (v_room, v_owner) on conflict do nothing;
          insert into app_private.donai_note_rooms (user_id, room_id) values (v_owner, v_room) on conflict do nothing;
        end if;

        v_action_ru := case p_event
          when 'insert' then 'проведён документ задним числом'
          when 'cancel' then 'удалён/отменён документ в закрытом периоде'
          else 'изменён документ в закрытом периоде'
        end;

        v_msg := format(
          E'🛡️ Сторож закрытой кассы · %s\nПосле закрытия (%s) %s:\n%s %s от %s — %s%s %s%s%s\n\nОткройте «Кассу» или «Аудит бухгалтерии», чтобы проверить и отметить «Разобрались».',
          coalesce(v_desk_name, 'Касса'),
          to_char(v_lc.counted_at at time zone 'Europe/Kyiv', 'DD.MM HH24:MI'),
          v_action_ru,
          case when p_dir = 'in' then 'ПКО' else 'РКО' end,
          coalesce(nullif(p_doc_no, ''), 'б/н'),
          to_char(p_doc_at at time zone 'Europe/Kyiv', 'DD.MM HH24:MI'),
          case when p_delta > 0 then '+' else '−' end,
          trim(to_char(abs(p_delta), 'FM999G999G990D00')),
          case when coalesce(v_cur, 'UAH') = 'UAH' then '₴' else v_cur end,
          case when coalesce(p_cp, '') <> '' then ' · ' || p_cp else '' end,
          case when coalesce(v_resp, '') <> '' then E'\nОтветственный: ' || v_resp else '' end
        );

        insert into public.chat_msgs (room_id, author_id, author_name, kind, text, ai)
          values (v_room, '00000000-0000-4000-8000-000000000003', 'Donai', 'text', v_msg, true)
          returning id into v_mid;
        update public.chat_rooms set last_msg_id = v_mid, last_msg_at = now() where id = v_room;
        update public.cash_closed_alerts set notified_chat_id = v_mid where id = v_alert_id;
      end if;
    end if;
  exception when others then
    null;
  end;
end $function$;

-- Триггер на public.cash_ops: срабатывает на INSERT и значимый UPDATE
create or replace function app_private.cash_closed_guard_trg()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_lc_new timestamptz;
  v_lc_old timestamptz;
  v_doc_no text;
  v_cp text;
  v_old_c numeric := 0;
  v_new_c numeric := 0;
  v_delta numeric;
  v_evt text;
begin
  if tg_op = 'INSERT' then
    if new.cancelled_at is not null then return new; end if;
    select counted_at into v_lc_new
      from public.cash_counts
      where desk_id = new.desk_id
      order by counted_at desc, id desc
      limit 1;
    if v_lc_new is null or new.op_at >= v_lc_new then return new; end if;

    v_doc_no := coalesce(nullif(new.onec_no, ''), case when new.doc_no is not null then (case when new.direction = 'in' then 'ПКО-' else 'РКО-' end) || new.doc_no::text end);
    v_cp := coalesce(nullif(new.counterparty_name, ''), (select name from public.counterparties where id = new.counterparty_id));
    v_delta := case when new.direction = 'in' then new.amount else -new.amount end;

    perform app_private.cash_closed_guard_check(
      new.desk_id, new.id, 'insert', v_doc_no, new.op_at, new.direction,
      null, new.amount, v_delta, v_cp, new.onec_id, new.entered_by_name
    );
    return new;
  end if;

  -- UPDATE: проверяем только если поменялись сумма, направление, дата, касса или отмена
  if old.amount is not distinct from new.amount
     and old.direction is not distinct from new.direction
     and old.op_at is not distinct from new.op_at
     and old.desk_id is not distinct from new.desk_id
     and (old.cancelled_at is null) = (new.cancelled_at is null) then
    return new;
  end if;

  v_doc_no := coalesce(nullif(new.onec_no, ''), nullif(old.onec_no, ''), case when new.doc_no is not null then (case when new.direction = 'in' then 'ПКО-' else 'РКО-' end) || new.doc_no::text end);
  v_cp := coalesce(nullif(new.counterparty_name, ''), nullif(old.counterparty_name, ''), (select name from public.counterparties where id = coalesce(new.counterparty_id, old.counterparty_id)));

  -- Случай 1: касса не менялась
  if old.desk_id = new.desk_id then
    select counted_at into v_lc_new
      from public.cash_counts
      where desk_id = new.desk_id
      order by counted_at desc, id desc
      limit 1;
    if v_lc_new is null then return new; end if;

    if old.cancelled_at is null and old.op_at < v_lc_new then
      v_old_c := case when old.direction = 'in' then old.amount else -old.amount end;
    end if;
    if new.cancelled_at is null and new.op_at < v_lc_new then
      v_new_c := case when new.direction = 'in' then new.amount else -new.amount end;
    end if;

    v_delta := v_new_c - v_old_c;
    if abs(v_delta) >= 0.005 then
      v_evt := case
        when old.cancelled_at is null and new.cancelled_at is not null then 'cancel'
        when old.cancelled_at is not null and new.cancelled_at is null then 'insert'
        else 'update'
      end;
      perform app_private.cash_closed_guard_check(
        new.desk_id, new.id, v_evt, v_doc_no, least(old.op_at, new.op_at), new.direction,
        old.amount, case when new.cancelled_at is null then new.amount else 0 end,
        v_delta, v_cp, coalesce(new.onec_id, old.onec_id),
        coalesce(new.cancelled_by_name, new.edited_by_name, new.entered_by_name)
      );
    end if;
    return new;
  end if;

  -- Случай 2: ордер перенесли в другую кассу — проверяем обе кассы
  select counted_at into v_lc_old from public.cash_counts where desk_id = old.desk_id order by counted_at desc, id desc limit 1;
  if v_lc_old is not null and old.cancelled_at is null and old.op_at < v_lc_old then
    v_delta := case when old.direction = 'in' then -old.amount else old.amount end;
    perform app_private.cash_closed_guard_check(
      old.desk_id, new.id, 'cancel', v_doc_no, old.op_at, old.direction,
      old.amount, 0, v_delta, v_cp, coalesce(new.onec_id, old.onec_id),
      coalesce(new.edited_by_name, new.entered_by_name)
    );
  end if;

  select counted_at into v_lc_new from public.cash_counts where desk_id = new.desk_id order by counted_at desc, id desc limit 1;
  if v_lc_new is not null and new.cancelled_at is null and new.op_at < v_lc_new then
    v_delta := case when new.direction = 'in' then new.amount else -new.amount end;
    perform app_private.cash_closed_guard_check(
      new.desk_id, new.id, 'insert', v_doc_no, new.op_at, new.direction,
      null, new.amount, v_delta, v_cp, coalesce(new.onec_id, old.onec_id),
      coalesce(new.edited_by_name, new.entered_by_name)
    );
  end if;

  return new;
end $function$;

drop trigger if exists cash_closed_guard on public.cash_ops;
create trigger cash_closed_guard
  after insert or update on public.cash_ops
  for each row
  execute function app_private.cash_closed_guard_trg();

-- RPC: список срабатываний Сторожа закрытой кассы
create or replace function app_private.cash_closed_alerts_list(p_desk uuid default null, p_include_resolved boolean default false)
returns json
language plpgsql
stable
security definer
set search_path to ''
as $function$
begin
  if not app_private.acc_view_any(array['cash.journal', 'cash.book']) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if p_desk is not null and not app_private.desk_ok(p_desk) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  return json_build_object(
    'open_count', (
      select count(*)::int
      from public.cash_closed_alerts a
      where a.resolved_at is null
        and app_private.desk_ok(a.desk_id)
        and (p_desk is null or a.desk_id = p_desk)
    ),
    'can_resolve', (app_private.acc_edit('cash.book') or app_private.my_role() in ('owner', 'admin')),
    'rows', coalesce((
      select json_agg(json_build_object(
        'id', a.id,
        'desk_id', a.desk_id,
        'desk_name', d.name,
        'currency', d.currency,
        'closed_at', a.closed_at,
        'op_id', a.op_id,
        'event_kind', a.event_kind,
        'doc_no', a.doc_no,
        'doc_at', a.doc_at,
        'direction', a.direction,
        'old_amount', a.old_amount,
        'new_amount', a.new_amount,
        'delta', a.delta,
        'counterparty', a.counterparty,
        'responsible', a.responsible,
        'detected_at', a.detected_at,
        'resolved_at', a.resolved_at,
        'resolved_by_name', a.resolved_by_name,
        'resolve_note', a.resolve_note
      ) order by (a.resolved_at is not null), a.detected_at desc, a.id desc)
      from (
        select *
        from public.cash_closed_alerts a
        where app_private.desk_ok(a.desk_id)
          and (p_desk is null or a.desk_id = p_desk)
          and (p_include_resolved or a.resolved_at is null)
        order by (a.resolved_at is not null), a.detected_at desc, a.id desc
        limit 60
      ) a
      join public.cash_desks d on d.id = a.desk_id
    ), '[]'::json)
  );
end $function$;

create or replace function app_private.cash_closed_alerts_list__raw(p_desk uuid default null, p_include_resolved boolean default false)
returns json
language sql
set search_path to ''
as $function$ select app_private.cash_closed_alerts_list(p_desk, p_include_resolved) $function$;

create or replace function public.cash_closed_alerts_list(p_desk uuid default null, p_include_resolved boolean default false)
returns json
language sql
set search_path to ''
as $function$ select app_private.out_mask(app_private.cash_closed_alerts_list__raw(p_desk, p_include_resolved)::jsonb)::json $function$;

-- RPC: отметить срабатывание(я) как проверенные («Разобрались»)
create or replace function app_private.cash_closed_alert_resolve(p jsonb)
returns json
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_id bigint := nullif(p->>'id', '')::bigint;
  v_desk uuid := nullif(p->>'desk_id', '')::uuid;
  v_all boolean := coalesce((p->>'all')::boolean, false);
  v_note text := nullif(btrim(coalesce(p->>'note', '')), '');
  v_updated int := 0;
  v_affected uuid[];
  d uuid;
begin
  if not (app_private.acc_edit('cash.book') or app_private.my_role() in ('owner', 'admin')) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if length(coalesce(v_note, '')) > 300 then
    raise exception using errcode = '22023', message = 'too_long';
  end if;

  if v_id is not null then
    select desk_id into v_desk from public.cash_closed_alerts where id = v_id;
    if v_desk is null or not app_private.desk_ok(v_desk) then
      raise exception using errcode = '42501', message = 'not_allowed';
    end if;
    update public.cash_closed_alerts
       set resolved_at = now(),
           resolved_by = auth.uid(),
           resolved_by_name = app_private.my_name(),
           resolve_note = v_note
     where id = v_id and resolved_at is null;
    get diagnostics v_updated = row_count;
    v_affected := array[v_desk];
  elsif v_all then
    if v_desk is not null and not app_private.desk_ok(v_desk) then
      raise exception using errcode = '42501', message = 'not_allowed';
    end if;
    with upd as (
      update public.cash_closed_alerts a
         set resolved_at = now(),
             resolved_by = auth.uid(),
             resolved_by_name = app_private.my_name(),
             resolve_note = v_note
       where a.resolved_at is null
         and app_private.desk_ok(a.desk_id)
         and (v_desk is null or a.desk_id = v_desk)
       returning a.desk_id
    )
    select count(*)::int, array_agg(distinct desk_id) into v_updated, v_affected from upd;
  else
    raise exception using errcode = '22023', message = 'bad_request';
  end if;

  if v_affected is not null then
    foreach d in array v_affected loop
      perform app_private.cash_closed_audit_sync(d);
    end loop;
  end if;

  return json_build_object('resolved', v_updated);
end $function$;

create or replace function app_private.cash_closed_alert_resolve__raw(p jsonb)
returns json
language sql
set search_path to ''
as $function$ select app_private.cash_closed_alert_resolve(p) $function$;

create or replace function public.cash_closed_alert_resolve(p jsonb)
returns json
language sql
set search_path to ''
as $function$ select app_private.out_mask(app_private.cash_closed_alert_resolve__raw(p)::jsonb)::json $function$;

revoke all on function app_private.cash_closed_audit_sync(uuid) from public;
revoke all on function app_private.cash_closed_guard_check(uuid, bigint, text, text, timestamptz, text, numeric, numeric, numeric, text, text, text) from public;
revoke all on function app_private.cash_closed_guard_trg() from public;

revoke all on function app_private.cash_closed_alerts_list(uuid, boolean) from public;
revoke all on function app_private.cash_closed_alerts_list__raw(uuid, boolean) from public;
revoke all on function public.cash_closed_alerts_list(uuid, boolean) from public;
grant execute on function app_private.cash_closed_alerts_list(uuid, boolean) to authenticated;
grant execute on function app_private.cash_closed_alerts_list__raw(uuid, boolean) to authenticated;
grant execute on function public.cash_closed_alerts_list(uuid, boolean) to authenticated, service_role;

revoke all on function app_private.cash_closed_alert_resolve(jsonb) from public;
revoke all on function app_private.cash_closed_alert_resolve__raw(jsonb) from public;
revoke all on function public.cash_closed_alert_resolve(jsonb) from public;
grant execute on function app_private.cash_closed_alert_resolve(jsonb) to authenticated;
grant execute on function app_private.cash_closed_alert_resolve__raw(jsonb) to authenticated;
grant execute on function public.cash_closed_alert_resolve(jsonb) to authenticated, service_role;
