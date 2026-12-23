-- Журнал кассы (Оля, 23.12.2026): «Минулий місяць» падал с «Не вийшло» — функция не успевала за 8 секунд.
-- Причина: для каждой строки (месяц — около 5000 строк) вызывались проверки прав desk_ok / co_ok (cash_ok).
-- Теперь кассы и организации, которые человек видит, считаются один раз; права те же, ответ тот же (проверено
-- на рабочей базе через временную копию функции: 15 наборов отборов, 3 человека, ответ совпал байт в байт;
-- месяц 7,6 → 0,4 сек).
-- Отбор «Контрагент» в журнале кассы: у app_private.cash_who не было права на запуск для вошедших
-- (у остальных функций с обёрткой __raw оно есть), поиск отвечал 403 даже владельцу. Функция сама проверяет право «cash.journal».
-- Откат: supabase/ops/cash_journal_fast/rollback.sql
CREATE OR REPLACE FUNCTION app_private.cash_journal(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET work_mem TO '48MB'
AS $function$
declare
  v_desk uuid := nullif(p->>'desk', '')::uuid;
  v_from date := nullif(p->>'from', '')::date;
  v_to date := nullif(p->>'to', '')::date;
  v_co text := nullif(p->>'company', '');
  v_cp text := btrim(coalesce(p->>'cp', ''));
  v_point uuid := nullif(p->>'point', '')::uuid;
  v_head bigint := nullif(p->>'head', '')::bigint;
  v_amin numeric := nullif(p->>'amin', '')::numeric;
  v_amax numeric := nullif(p->>'amax', '')::numeric;
  v_dir text := nullif(p->>'dir', '');
  v_kind text := nullif(p->>'kind', '');
  v_q text := btrim(coalesce(p->>'q', ''));
  v_n bigint := app_private.doc_num(v_q);
  t_from timestamptz; t_to timestamptz; d public.cash_desks; v_open numeric; v_close numeric;
  v_filtered boolean;
  v_desks uuid[] := coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(case when jsonb_typeof(p->'desks') = 'array' then p->'desks' else '[]'::jsonb end) x), '{}');
  v_kinds text[] := coalesce((select array_agg(x) from jsonb_array_elements_text(case when jsonb_typeof(p->'kinds') = 'array' then p->'kinds' else '[]'::jsonb end) x), '{}');
  v_cos text[] := coalesce((select array_agg(x) from jsonb_array_elements_text(case when jsonb_typeof(p->'cos') = 'array' then p->'cos' else '[]'::jsonb end) x), '{}');
  v_whos text[] := coalesce((select array_agg(x) from jsonb_array_elements_text(case when jsonb_typeof(p->'whos') = 'array' then p->'whos' else '[]'::jsonb end) x), '{}');
  v_who text := btrim(coalesce(p->>'who', ''));
  v_acc text := nullif(p->>'acc', '');
  v_items text[] := coalesce((select array_agg(x) from jsonb_array_elements_text(case when jsonb_typeof(p->'items') = 'array' then p->'items' else '[]'::jsonb end) x), '{}');
  -- кассы и организации, которые человек видит: считаем один раз, а не для каждой строки (месяц — тысячи строк)
  v_dk uuid[]; v_ck uuid[];
begin
  if not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  v_dk := array(select k0.id from public.cash_desks k0 where app_private.desk_ok(k0.id));
  v_ck := array(select c0.id from public.bank_companies c0 where app_private.co_ok(c0.id));
  if v_desk is not null then
    if not app_private.desk_ok(v_desk) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    select * into d from public.cash_desks where id = v_desk;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  end if;
  t_from := case when v_from is not null then v_from::timestamp at time zone 'Europe/Kyiv' end;
  t_to := case when v_to is not null then (v_to + 1)::timestamp at time zone 'Europe/Kyiv' end;
  select coalesce(sum(case when t_from is null then k.balance else app_private.cash_balance(k.id, t_from) end), 0),
         coalesce(sum(app_private.cash_balance(k.id, t_to)), 0)
    into v_open, v_close
    from public.cash_desks k where ((v_desk is null and app_private.desk_ok(k.id)) or k.id = v_desk) and (cardinality(v_desks) = 0 or k.id = any(v_desks));
  v_filtered := v_who <> '' or cardinality(v_desks) > 0 or cardinality(v_kinds) > 0 or cardinality(v_cos) > 0 or cardinality(v_whos) > 0 or v_co is not null or v_cp <> '' or v_dir is not null or v_q <> '' or v_kind is not null
                or v_point is not null or v_head is not null or v_acc is not null or v_amin is not null or v_amax is not null or cardinality(v_items) > 0;
  return (with ob as materialized (select k2.id, case when t_from is null then k2.balance else app_private.cash_balance(k2.id, t_from) end open from public.cash_desks k2), x as (
      select o.id, o.doc_no, o.op_at, o.direction, o.kind, app_private.cash_kind_internal(o.kind) internal, o.amount, o.counterparty_id,
        coalesce(cp.name, o.counterparty_name) counterparty, cp.code counterparty_code, cp.parent_id counterparty_parent, o.company_id, co.name company, o.purpose, o.spend_request_id,
        o.desk_id, k.name desk_name, o.bank_tx_id, o.bank_account, o.item_id, bt.source_num_doc bank_doc, bt.source_osnd bank_osnd,
        o.pair_id, pd.id peer_desk_id, pd.name peer_desk, po.doc_no peer_doc_no,
        o.bills,         o.onec_no, o.onec_op, o.contract_1c,
        coalesce(o.onec->>'item', (select i.name_ru from public.expense_items i where i.id = o.item_id)) item_name,
        o.onec->>'dept' onec_dept, o.onec->>'who' onec_who, o.onec,
        o.acc, o.entered_at, o.entered_by, o.entered_by_name, o.auto, o.checked_at, o.checked_by_name, o.cancelled_at, o.cancelled_by_name, o.cancel_reason,
        case when o.cancelled_at is null then ob.open + sum(case when o.cancelled_at is not null then 0 when o.direction = 'in' then o.amount else -o.amount end)
          over (partition by o.desk_id order by o.op_at, o.id rows between unbounded preceding and current row) end balance_after
      from public.cash_ops o
      join public.cash_desks k on k.id = o.desk_id
      join ob on ob.id = o.desk_id
      left join public.counterparties cp on cp.id = o.counterparty_id
      left join public.bank_companies co on co.id = o.company_id
      left join public.cash_ops po on po.id = o.pair_id
      left join public.cash_desks pd on pd.id = po.desk_id
      left join public.bank_transactions bt on bt.id = o.bank_tx_id
      where (v_desk is null or o.desk_id = v_desk) and o.desk_id = any(v_dk) and (o.company_id is null or o.company_id = any(v_ck)) and (t_from is null or o.op_at >= t_from) and (t_to is null or o.op_at < t_to)
        and (cardinality(v_desks) = 0 or o.desk_id = any(v_desks))
    ), f as (
      select x.* from x
      where (t_from is null or x.op_at >= t_from) and (t_to is null or x.op_at < t_to)
        and (v_co is null or (v_co = 'none' and x.company_id is null) or x.company_id::text = v_co)
        and (v_cp = '' or x.counterparty_id::text = v_cp or x.counterparty ilike '%' || v_cp || '%')
        and (v_point is null or exists (select 1 from public.cash_handovers h where h.cash_op_id = x.id and h.point_id = v_point))
        and (v_head is null or x.counterparty_id = v_head or x.counterparty_parent = v_head)
        and (v_amin is null or x.amount >= v_amin) and (v_amax is null or x.amount <= v_amax)
        and (v_dir is null or x.direction = v_dir) and (v_acc is null or x.acc = v_acc)
        and (cardinality(v_desks) = 0 or x.desk_id = any(v_desks))
        and (cardinality(v_kinds) = 0 or x.kind = any(v_kinds) or ('internal' = any(v_kinds) and x.internal))
        and (cardinality(v_cos) = 0 or ('none' = any(v_cos) and x.company_id is null) or x.company_id::text = any(v_cos))
        and (cardinality(v_whos) = 0 or x.entered_by_name = any(v_whos) or exists (select 1 from public.cash_desk_people dp join public.counterparties c on c.id = dp.counterparty_id where dp.desk_id = x.desk_id and c.name = any(v_whos)))
        and (v_who = '' or x.entered_by_name = v_who or exists (select 1 from public.cash_desk_people dp join public.counterparties c on c.id = dp.counterparty_id where dp.desk_id = x.desk_id and c.name = v_who))
        and (v_kind is null or x.kind = v_kind or (v_kind = 'internal' and x.internal))
        and (cardinality(v_items) = 0 or x.item_name = any(v_items)
             or exists (select 1 from jsonb_array_elements(coalesce(x.onec->'pays', '[]'::jsonb)) e where e->>'item' = any(v_items)))
        and (v_q = '' or x.doc_no = v_n or x.spend_request_id = v_n or x.counterparty ilike '%' || v_q || '%' or x.peer_desk ilike '%' || v_q || '%'
             or x.purpose ilike '%' || v_q || '%' or x.counterparty_code ilike '%' || v_q || '%' or x.bank_doc ilike v_q or x.bank_account ilike '%' || v_q || '%' or x.onec_no ilike '%' || v_q || '%')
    )
    select json_build_object(
      'desk', case when v_desk is not null then json_build_object('id', d.id, 'name', d.name, 'currency', d.currency, 'opening', d.balance, 'opening_at', d.balance_at, 'company_id', d.company_id) end,
      'pending', (select json_build_object('n', count(*), 'sum', coalesce(sum(h.amount), 0)) from public.cash_handovers h join public.cash_points pt on pt.id = h.point_id
                   where (v_desk is null and pt.desk_id is not null and app_private.desk_ok(pt.desk_id) or pt.desk_id = v_desk) and h.cash_op_id is null and h.cancelled_at is null),
      'opening', v_open, 'closing', v_close, 'filtered', v_filtered,
      'by_desk', coalesce((select json_agg(json_build_object('id', k.id, 'name', k.name, 'currency', k.currency, 'active', k.active, 'company', co.name,
          'opening', case when t_from is null then k.balance else app_private.cash_balance(k.id, t_from) end,
          'closing', app_private.cash_balance(k.id, t_to),
          'income', coalesce((select sum(f.amount) from f where f.desk_id = k.id and f.cancelled_at is null and f.direction = 'in' and not f.internal), 0),
          'expense', coalesce((select sum(f.amount) from f where f.desk_id = k.id and f.cancelled_at is null and f.direction = 'out' and not f.internal), 0),
          'moves_in', coalesce((select sum(f.amount) from f where f.desk_id = k.id and f.cancelled_at is null and f.direction = 'in' and f.internal), 0),
          'moves_out', coalesce((select sum(f.amount) from f where f.desk_id = k.id and f.cancelled_at is null and f.direction = 'out' and f.internal), 0),
          'ops', (select count(*) from f where f.desk_id = k.id and f.cancelled_at is null),
          'last_op_at', (select max(x.op_at) from public.cash_ops x where x.desk_id = k.id and x.cancelled_at is null),
          'is_main', k.is_main,
          'unchecked', (select count(*) from public.cash_ops u where u.desk_id = k.id and u.auto and u.checked_at is null and u.cancelled_at is null),
          'pending_n', (select count(*) from public.cash_handovers h join public.cash_points pt on pt.id = h.point_id where pt.desk_id = k.id and h.cash_op_id is null and h.cancelled_at is null),
          'pending_sum', (select coalesce(sum(h.amount), 0) from public.cash_handovers h join public.cash_points pt on pt.id = h.point_id where pt.desk_id = k.id and h.cash_op_id is null and h.cancelled_at is null))
        order by k.active desc, co.name nulls last, k.name)
        from public.cash_desks k left join public.bank_companies co on co.id = k.company_id
        where ((v_desk is null and app_private.desk_ok(k.id)) or k.id = v_desk) and (cardinality(v_desks) = 0 or k.id = any(v_desks)) and (k.active or exists (select 1 from f where f.desk_id = k.id))), '[]'::json),
      'companies', coalesce((select json_agg(json_build_object('id', c.id, 'name', c.name) order by c.name) from public.bank_companies c where app_private.co_ok(c.id)), '[]'::json),
      'totals', (select json_build_object(
                   'income', coalesce(sum(f.amount) filter (where f.direction = 'in' and not f.internal), 0),
                   'expense', coalesce(sum(f.amount) filter (where f.direction = 'out' and not f.internal), 0),
                   'moves_in', coalesce(sum(f.amount) filter (where f.direction = 'in' and f.internal), 0),
                   'moves_out', coalesce(sum(f.amount) filter (where f.direction = 'out' and f.internal), 0),
                   'count', count(*))
                 from f where f.cancelled_at is null),
      'rows', coalesce((select json_agg((to_jsonb(r) - 'onec' - 'bank_osnd') || jsonb_build_object(
          'bank_card', app_private.cash_card(r.bank_osnd),
          'cp_del', exists (select 1 from public.cash_ops o3 join public.onec_raw r3
             on r3.meta in ('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер') and r3.id = o3.onec_id
             where o3.id = r.id and o3.onec_id is not null and app_private.onec_cp_del(r3.data->>'Контрагент')),
          'handed', (select sum(h.amount) from public.cash_handovers h where h.cash_op_id = r.id and h.cancelled_at is null),
          'handed_n', (select count(*) from public.cash_handovers h where h.cash_op_id = r.id and h.cancelled_at is null),
          'advance', case when r.kind = 'accountable' then (select jsonb_agg(jsonb_build_object('id', l.id, 'item', l.item_id, 'item_name', i.name_ru, 'amount', l.amount, 'note', l.note, 'at', l.report_at) order by l.id)
             from public.cash_advance_lines l join public.expense_items i on i.id = l.item_id where l.op_id = r.id and l.cancelled_at is null) end,
          'advance_sum', case when r.kind = 'accountable' then coalesce((select sum(l.amount) from public.cash_advance_lines l where l.op_id = r.id and l.cancelled_at is null), 0) end,
          'signs', (select jsonb_agg(jsonb_build_object('role', s.role, 'at', s.signed_at, 'by', s.signed_by_name) order by s.role) from public.cash_op_signatures s where s.op_id = r.id and s.voided_at is null),
          'contract', (select jsonb_build_object('code', c1.code, 'name', c1.name) from public.onec_contracts c1 where c1.code_1c = r.contract_1c),
          'pays', (select jsonb_agg(jsonb_build_object('kind', split_part(e->>'doc', ':', 1), 'no', r2.data->>'Номер', 'at', r2.data->>'Дата',
              'sum', (e->>'sum')::numeric, 'item', e->>'item') order by e->>'doc')
             from jsonb_array_elements(coalesce(r.onec->'pays', '[]'::jsonb)) e
             left join public.onec_raw r2 on r2.meta = split_part(e->>'doc', ':', 1) and r2.id = split_part(e->>'doc', ':', 2)))
        order by r.op_at desc, r.id desc) from (select * from f order by f.op_at desc, f.id desc limit 500) r), '[]'::json)));
end $function$;

grant execute on function app_private.cash_who(jsonb) to authenticated;
