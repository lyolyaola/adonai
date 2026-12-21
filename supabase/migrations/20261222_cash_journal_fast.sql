-- 21.12 вечером журнал кассы перестал открываться (statement timeout 57014): после переноса 60+ тыс. кассовых
-- документов из один-эс он перебирал все записи за всё время, а для каждой считал остаток, подписи, передачи,
-- договор и оплаченные накладные. Теперь:
--  * записи берутся только за период и по выбранным кассам;
--  * остаток на начало — один раз на кассу (ob materialized), по узкому индексу cash_ops_balance_idx;
--  * подписи, передачи с точек, авансовые строки, карта банка, договор и накладные — только для 500 показанных строк;
--  * доступ к кассе проверяется один раз на кассу;
--  * work_mem 48MB, чтобы сортировка за год не уходила во временные файлы.
-- Замер (Оля, 22.12): сегодня ~0,2–0,9 с, декабрь ~0,7 с, год ~2,3 с (было: таймаут 8 с).
-- Применено патчами поверх 20261221_cash_journal_onec_items.sql; итоговый текст функции — pg_get_functiondef.

create index if not exists cash_ops_desk_at on public.cash_ops (desk_id, op_at);
create index if not exists cash_ops_balance_idx on public.cash_ops (desk_id, op_at) include (direction, amount) where cancelled_at is null;

do $do$
declare s text;
begin
  s := pg_get_functiondef('app_private.cash_journal'::regproc);
  -- 1. договор и накладные — не в x
  s := replace(s, $a$        (select json_build_object('code', c1.code, 'name', c1.name) from public.onec_contracts c1 where c1.code_1c = o.contract_1c) contract,
$a$, '');
  s := regexp_replace(s, $r$        o\.onec->>'dept' onec_dept, o\.onec->>'who' onec_who,\n        \(select json_agg\(.*?\) pays,\n$r$, $b$        o.onec->>'dept' onec_dept, o.onec->>'who' onec_who, o.onec,
$b$);
  -- 2. остаток на начало — один раз на кассу
  s := replace(s, '(with x as (', '(with ob as materialized (select k2.id, case when t_from is null then k2.balance else app_private.cash_balance(k2.id, t_from) end open from public.cash_desks k2), x as (');
  s := replace(s, 'case when o.cancelled_at is null then k.balance + sum(', 'case when o.cancelled_at is null then ob.open + sum(');
  s := replace(s, $a$      join public.cash_desks k on k.id = o.desk_id
      left join public.counterparties cp$a$, $a$      join public.cash_desks k on k.id = o.desk_id
      join ob on ob.id = o.desk_id
      left join public.counterparties cp$a$);
  -- 3. период и кассы сразу в x, доступ к кассе один раз
  s := replace(s, $a$      where (v_desk is null and app_private.desk_ok(o.desk_id)) or o.desk_id = v_desk
    ), f as ($a$, $a$      where ((v_desk is null and o.desk_id in (select k3.id from public.cash_desks k3 where app_private.desk_ok(k3.id))) or o.desk_id = v_desk)
        and (t_from is null or o.op_at >= t_from) and (t_to is null or o.op_at < t_to)
        and (cardinality(v_desks) = 0 or o.desk_id = any(v_desks))
    ), f as ($a$);
  s := replace(s, $a$exists (select 1 from json_array_elements(coalesce(x.pays, '[]'::json)) e where e->>'item' = any(v_items))$a$,
    $a$exists (select 1 from jsonb_array_elements(coalesce(x.onec->'pays', '[]'::jsonb)) e where e->>'item' = any(v_items))$a$);
  -- 4. тяжёлые подробности — только для показанных строк
  s := replace(s, 'bt.source_num_doc bank_doc, app_private.cash_card(bt.source_osnd) bank_card,', 'bt.source_num_doc bank_doc, bt.source_osnd bank_osnd,');
  s := replace(s, ', (select sum(h.amount) from public.cash_handovers h where h.cash_op_id = o.id and h.cancelled_at is null) handed, (select count(*) from public.cash_handovers h where h.cash_op_id = o.id and h.cancelled_at is null) handed_n,', ',');
  s := regexp_replace(s, $r$case when o\.kind = 'accountable' then \(select json_agg\(.*?end advance_sum,\n\s*$r$, '');
  s := replace(s, $a$(select json_agg(json_build_object('role', s.role, 'at', s.signed_at, 'by', s.signed_by_name) order by s.role) from public.cash_op_signatures s where s.op_id = o.id and s.voided_at is null) signs, $a$, '');
  s := replace(s, $a$'rows', coalesce((select json_agg(r order by r.op_at desc, r.id desc) from (select * from f order by f.op_at desc, f.id desc limit 500) r), '[]'::json)$a$,
    $a$'rows', coalesce((select json_agg((to_jsonb(r) - 'onec' - 'bank_osnd') || jsonb_build_object(
          'bank_card', app_private.cash_card(r.bank_osnd),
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
        order by r.op_at desc, r.id desc) from (select * from f order by f.op_at desc, f.id desc limit 500) r), '[]'::json)$a$);
  execute s;
end $do$;

alter function app_private.cash_journal(jsonb) set work_mem = '48MB';
