-- Откат 20261227_report_costs_fast.sql: прежний текст функции целиком. Права (GRANT) сохраняются: create or replace их не меняет.
do $do$ begin
  if (select md5(prosrc) from pg_proc where oid = 'app_private.report_costs(jsonb)'::regprocedure) <> '7145518c7c6c82adc1b3839029f4b372' then raise exception 'report_costs: живой текст не тот, что ставила миграция'; end if;
end $do$;
create or replace function app_private.report_costs(p jsonb) returns json language plpgsql security definer set search_path to '' as $function$
declare v_from date := coalesce(nullif(p->>'from', '')::date, date_trunc('year', now() at time zone 'Europe/Kyiv')::date);
  v_to date := coalesce(nullif(p->>'to', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  v_co uuid := nullif(p->>'company', '')::uuid; v_desk uuid := nullif(p->>'desk', '')::uuid;
  v_k text := nullif(p->>'item', ''); v_mon text := nullif(p->>'month', ''); v_acc text := nullif(p->>'acc', '');
begin
  if not app_private.acc_view('acc.reports') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_to < v_from or v_to - v_from > 800 then raise exception using errcode = '22023', message = 'bad_period'; end if;
  create temp table if not exists rc_docs (src text, id text, op_id bigint, desk_id uuid, account text, d date, at timestamptz, doc text, who text,
    company text, place text, purpose text, amount numeric, item_id smallint, counterparty_id bigint) on commit drop;
  truncate pg_temp.rc_docs;
  if v_desk is null then
    insert into pg_temp.rc_docs
    select 'bank', t.id::text, null, null, t.account, x.d, (x.d + time '12:00') at time zone 'Europe/Kyiv', t.source_num_doc, t.source_aut_cntr_nam,
      co.name, null, t.source_osnd, coalesce(t.amount_uah, t.amount), coalesce(bi.item_id, (select r.item_id from public.item_rules r where r.key = app_private.tx_item_key(t.source_osnd, t.counterparty_id))), t.counterparty_id
    from public.bank_transactions t
    cross join lateral (select app_private.dmy(t.source_dat_od) d) x
    left join public.bank_connections c on c.id = t.connection_id
    left join public.bank_companies co on co.id = c.company_id
    left join public.bank_tx_items bi on bi.tx_id = t.id
    where t.direction = 'D' and x.d between v_from and v_to and app_private.bank_cash_kind(t) is null and (substring(t.source_aut_cntr_acc,16,4)='3570' and t.source_aut_cntr_crf='14360570' and t.source_osnd ~* 'ком[іi]с|погашення' and t.currency='UAH' and t.acc='both' and t.direction='D' and t.expense>0 and t.account<>t.source_aut_cntr_acc and t.bank_ref<>'' and exists (select 1 from public.bank_connections bc join public.bank_transactions y on y.connection_id=bc.id and y.account=bc.account where bc.account=t.source_aut_cntr_acc and bc.owner_tax_id=t.owner_tax_id and y.owner_tax_id=t.owner_tax_id and y.source_aut_cntr_acc=t.account and y.direction='C' and y.acc='both' and y.source_osnd=t.source_osnd and y.source_aut_cntr_crf=t.owner_tax_id and y.currency=t.currency and y.income=t.expense and y.source_dat_od=t.source_dat_od and y.bank_ref=t.bank_ref and y.source_num_doc=t.source_num_doc)) is not true and (v_acc is null or t.acc = v_acc)
      and (v_co is null or c.company_id = v_co) and ((select app_private.is_owner()) or c.company_id = any ((select app_private.my_companies())::uuid[]))
      and not exists (select 1 from public.bank_companies o where o.tax_id = t.source_aut_cntr_crf)
      and not exists (select 1 from public.counterparties k where k.id = t.counterparty_id and k.kind = 'own');
  end if;
  insert into pg_temp.rc_docs
  select 'cash', o.id::text, o.id, o.desk_id, null, (o.op_at at time zone 'Europe/Kyiv')::date, o.op_at, o.doc_no::text,
    coalesce(cp.name, o.counterparty_name), co.name, k.name, o.purpose, o.amount,
    coalesce(o.item_id, r.item_id, case when o.kind = 'salary' then 3 end), o.counterparty_id
  from public.cash_ops o join public.cash_desks k on k.id = o.desk_id
  left join public.counterparties cp on cp.id = o.counterparty_id
  left join public.bank_companies co on co.id = o.company_id
  left join public.item_rules r on r.key = 'cp:' || o.counterparty_id
  where o.direction = 'out' and o.kind in ('supplier', 'other_out', 'salary') and o.cancelled_at is null and (v_acc is null or o.acc = v_acc)
    and (o.op_at at time zone 'Europe/Kyiv')::date between v_from and v_to
    and (v_desk is null or o.desk_id = v_desk) and (v_co is null or o.company_id = v_co) and ((select app_private.is_owner()) or o.company_id = any ((select app_private.my_companies())::uuid[])) and app_private.desk_ok(o.desk_id);
  insert into pg_temp.rc_docs
  select 'adv', l.id::text, o.id, o.desk_id, null, (l.report_at at time zone 'Europe/Kyiv')::date, l.report_at, o.doc_no::text,
    coalesce(cp.name, o.counterparty_name), co.name, k.name, l.note, l.amount, l.item_id, o.counterparty_id
  from public.cash_advance_lines l join public.cash_ops o on o.id = l.op_id join public.cash_desks k on k.id = o.desk_id
  left join public.counterparties cp on cp.id = o.counterparty_id
  left join public.bank_companies co on co.id = o.company_id
  where l.cancelled_at is null and o.cancelled_at is null and (v_acc is null or o.acc = v_acc) and (l.report_at at time zone 'Europe/Kyiv')::date between v_from and v_to
    and (v_desk is null or o.desk_id = v_desk) and (v_co is null or o.company_id = v_co) and ((select app_private.is_owner()) or o.company_id = any ((select app_private.my_companies())::uuid[])) and app_private.desk_ok(o.desk_id);

  if v_k is null then
    return json_build_object('from', v_from, 'to', v_to,
      'cells', coalesce((select json_agg(json_build_object('item', item_id, 'mon', mon, 'sum', s, 'n', n))
        from (select item_id, to_char(d, 'YYYY-MM') mon, round(sum(amount), 2) s, count(*) n from pg_temp.rc_docs group by 1, 2) g), '[]'::json),
      'items', coalesce((select json_agg(json_build_object('id', i.id, 'name', i.name_ru, 'grp', i.grp, 'in_costs', i.in_costs, 'active', i.active) order by i.sort, i.id)
        from public.expense_items i), '[]'::json),
      'companies', coalesce((select json_agg(json_build_object('id', c.id, 'name', c.name) order by c.name) from public.bank_companies c where c.active and app_private.co_ok(c.id)), '[]'::json),
      'desks', coalesce((select json_agg(json_build_object('id', k.id, 'name', k.name) order by k.name) from public.cash_desks k where k.active and app_private.desk_ok(k.id)), '[]'::json));
  end if;
  return coalesce((select json_agg(row_to_json(x) order by x.at desc) from (
      select r.src, r.id, r.op_id, r.desk_id, r.account, r.at, r.doc, r.who, r.company, r.place, r.purpose, r.amount, r.item_id, r.counterparty_id
      from pg_temp.rc_docs r left join public.expense_items i on i.id = r.item_id
      where (v_mon is null or to_char(r.d, 'YYYY-MM') = v_mon)
        and case when v_k = 'all' then coalesce(i.in_costs, true)
                 when v_k = 'none' then r.item_id is null
                 when v_k = 'noncost' then i.in_costs = false
                 when v_k like 'g:%' then i.in_costs and i.grp = substr(v_k, 3)
                 when v_k ~ '^[0-9]+$' then r.item_id = v_k::smallint else false end
      order by r.at desc limit 500) x), '[]'::json);
end $function$;
