-- Точечные правки (сгенерировано patches.py из текстов после 20_rewrite)
set check_function_bodies = off;
CREATE OR REPLACE FUNCTION app_private.bank_acq_bind(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_tx uuid := nullif(p->>'tx', '')::uuid; v_pt uuid := nullif(p->>'point', '')::uuid;
  v_scope text := coalesce(p->>'scope', 'link'); v_term text := upper(nullif(btrim(coalesce(p->>'terminal', '')), ''));
  r record; v_tid uuid; v_key text;
begin
  if not app_private.acc_edit('bank.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not app_private.tx_ok(v_tx) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_pt is null or not exists (select 1 from public.cash_points where id = v_pt) then raise exception using errcode = '22023', message = 'bad_point'; end if;
  if v_term is not null and v_term !~ '^[A-Z0-9]{4,20}$' then raise exception using errcode = '22023', message = 'bad_terminal'; end if;
  select * into r from app_private.bank_acq_rows(array[v_tx]);
  if r.id is null then raise exception using errcode = '22023', message = 'not_acq'; end if;
  v_tid := r.terminal_id;
  if v_scope = 'one' then
    insert into public.bank_tx_points (id, point_id, set_by_name) values (v_tx, v_pt, app_private.my_name())
      on conflict (id) do update set point_id = excluded.point_id, set_at = now(), set_by_name = excluded.set_by_name;
    return app_private.bank_acq_info(jsonb_build_object('ids', jsonb_build_array(v_tx)));
  end if;
  if v_tid is null and coalesce(v_term, r.terminal) is not null then
    insert into public.pos_terminals (terminal, point_id) values (coalesce(v_term, r.terminal), v_pt)
      on conflict (terminal) do update set point_id = excluded.point_id, updated_at = now() returning id into v_tid;
  elsif v_tid is not null then
    update public.pos_terminals set point_id = v_pt, updated_at = now() where id = v_tid and point_id is distinct from v_pt;
  end if;
  v_key := app_private.acq_key(r.bank_name);
  if v_key is not null then
    insert into public.pos_bank_names (name_key, bank_name, terminal_id, point_id, set_by_name)
    values (v_key, r.bank_name, v_tid, case when v_tid is null then v_pt end, app_private.my_name())
    on conflict (name_key) do update set terminal_id = coalesce(excluded.terminal_id, public.pos_bank_names.terminal_id),
      point_id = case when coalesce(excluded.terminal_id, public.pos_bank_names.terminal_id) is null then v_pt end,
      updated_at = now(), set_by_name = excluded.set_by_name;
  end if;
  delete from public.bank_tx_points where id = v_tx;
  return app_private.bank_acq_info(jsonb_build_object('ids', jsonb_build_array(v_tx)));
end $function$;

CREATE OR REPLACE FUNCTION app_private.bank_item_rule(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_tx uuid := nullif(p->>'tx', '')::uuid; v_past boolean := coalesce((p->>'past')::boolean, false); t public.bank_transactions; bi public.bank_tx_items; v_key text;
begin
  if not app_private.acc_edit('bank.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not app_private.tx_ok(v_tx) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into t from public.bank_transactions where id = v_tx;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  select * into bi from public.bank_tx_items where tx_id = v_tx and manual;
  if bi.tx_id is null then raise exception using errcode = '22023', message = 'bad_item'; end if;
  v_key := app_private.tx_item_key(t.source_osnd, t.counterparty_id);
  if v_key is null then raise exception using errcode = '22023', message = 'no_key'; end if;
  perform app_private.item_rule_put(v_key, bi.item_id, v_past);
  return app_private.bank_tx_item(jsonb_build_object('tx', v_tx));
end $function$;

CREATE OR REPLACE FUNCTION app_private.bank_tx_item_set(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_tx uuid := nullif(p->>'tx', '')::uuid; v_item smallint := nullif(p->>'item', '')::smallint;
  t public.bank_transactions; v_key text; v_n int := 0;
begin
  if not app_private.acc_edit('bank.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not app_private.tx_ok(v_tx) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into t from public.bank_transactions where id = v_tx;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  if v_item is null then
    delete from public.bank_tx_items where tx_id = v_tx;
    return app_private.bank_tx_item(jsonb_build_object('tx', v_tx));
  end if;
  if not app_private.item_ok(v_item) then raise exception using errcode = '22023', message = 'bad_item'; end if;
  insert into public.bank_tx_items (tx_id, item_id, manual, set_by_name) values (v_tx, v_item, true, app_private.my_name())
    on conflict (tx_id) do update set item_id = excluded.item_id, manual = true, set_at = now(), set_by_name = excluded.set_by_name;
  v_key := app_private.tx_item_key(t.source_osnd, t.counterparty_id);
  if v_key is not null then
    v_n := app_private.item_key_others(v_key, v_tx, v_item);
    if v_n = 0 then perform app_private.item_rule_put(v_key, v_item, false); end if;
  end if;
  return (app_private.bank_tx_item(jsonb_build_object('tx', v_tx))::jsonb || jsonb_build_object('others', v_n))::json;
end $function$;

CREATE OR REPLACE FUNCTION app_private.bank_tx_item(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_tx uuid := nullif(p->>'tx', '')::uuid; t public.bank_transactions; v_key text; bi public.bank_tx_items; r public.item_rules;
begin
  if not (app_private.acc_view('bank.journal') or app_private.acc_view('acc.reports')) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not app_private.tx_ok(v_tx) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into t from public.bank_transactions where id = v_tx;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  v_key := app_private.tx_item_key(t.source_osnd, t.counterparty_id);
  select * into bi from public.bank_tx_items where tx_id = v_tx;
  select * into r from public.item_rules where key = v_key;
  return json_build_object('item_id', coalesce(bi.item_id, r.item_id),
    'source', case when bi.manual then 'manual' when bi.tx_id is not null then 'kept' when r.key is not null then 'rule' end,
    'set_by', case when bi.tx_id is not null then bi.set_by_name else r.set_by_name end,
    'key', v_key, 'by', case when v_key like 'acq:%' then 'acq' when v_key is not null then 'cp' end,
    'label', case when v_key like 'acq:%' then app_private.acq_bank_name(t.source_osnd) else (select name from public.counterparties where id = t.counterparty_id) end);
end $function$;

CREATE OR REPLACE FUNCTION app_private.bank_acq_info(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_ids uuid[];
begin
  if not app_private.acc_view('bank.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select array_agg(v::uuid) into v_ids from (select jsonb_array_elements_text(coalesce(p->'ids', '[]'::jsonb)) v limit 500) s;
  v_ids := app_private.tx_filter(v_ids);
  return coalesce((select json_agg(json_build_object('id', r.id, 'bank_name', r.bank_name, 'terminal_id', r.terminal_id, 'terminal', r.terminal,
    'point_id', r.point_id, 'point', r.point, 'city', r.city, 'manual', r.manual,
    'shop_cp', (select c.id from public.counterparties c where c.point_id = r.point_id), 'shop_no', (select c.shop_no from public.counterparties c where c.point_id = r.point_id)))
    from app_private.bank_acq_rows(v_ids) r), '[]'::json);
end $function$;

CREATE OR REPLACE FUNCTION app_private.bank_tx_items_of(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_ids uuid[];
begin
  if not app_private.acc_view('bank.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select array_agg(v::uuid) into v_ids from (select jsonb_array_elements_text(coalesce(p->'ids', '[]'::jsonb)) v limit 500) s;
  v_ids := app_private.tx_filter(v_ids);
  return coalesce((select json_agg(json_build_object('id', t.id, 'item_id', coalesce(bi.item_id, r.item_id), 'manual', coalesce(bi.manual, false)))
    from public.bank_transactions t
    left join public.bank_tx_items bi on bi.tx_id = t.id
    left join public.item_rules r on r.key = app_private.tx_item_key(t.source_osnd, t.counterparty_id)
    where t.id = any (v_ids) and coalesce(bi.item_id, r.item_id) is not null), '[]'::json);
end $function$;

CREATE OR REPLACE FUNCTION app_private.bank_journal(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_from date := nullif(p->>'from','')::date;
  v_to date := nullif(p->>'to','')::date;
  v_cos text[] := (select array_agg(x) from jsonb_array_elements_text(coalesce(p->'cos','[]')) x);
  v_accs text[] := (select array_agg(x) from jsonb_array_elements_text(coalesce(p->'accs','[]')) x);
  v_items bigint[] := (select array_agg(x::bigint) from jsonb_array_elements_text(coalesce(p->'items','[]')) x);
  v_dir text := nullif(p->>'dir','');
  v_acc text := nullif(p->>'acc','');
  v_q text := nullif(btrim(coalesce(p->>'q','')),'');
  v_amin numeric := nullif(p->>'amin','')::numeric;
  v_amax numeric := nullif(p->>'amax','')::numeric;
  v_cp bigint := nullif(p->>'cp','')::bigint;
  v_cpn text := nullif(p->>'cpn','');
  v_off int := greatest(coalesce((p->>'off')::int, 0), 0);
  v_lim int := least(greatest(coalesce((p->>'lim')::int, 50), 1), 1000);
  v_no bigint;
  v_page uuid[];
  v_sum json;
begin
  if not app_private.acc_view('bank.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not app_private.is_owner() then
    v_cos := case when v_cos is null then app_private.my_tax_ids() else array(select x from unnest(v_cos) x where x = any (app_private.my_tax_ids())) end;
  end if;
  if v_q is not null then v_no := app_private.doc_num(p->>'q'); v_q := replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_'); end if;

  with b as materialized (
    select t.id, app_private.dmy(t.source_dat_od) d, substr(t.source_date_time_dat_od_tim_p, 12, 8) tm, t.income, t.expense, t.currency
      from public.bank_transactions t
     where (v_from is null or app_private.dmy(t.source_dat_od) >= v_from) and (v_to is null or app_private.dmy(t.source_dat_od) <= v_to)
       and (v_cos is null or t.owner_tax_id = any (v_cos))
       and (v_accs is null or t.account = any (v_accs))
       and (v_dir is null or t.direction = v_dir)
       and (v_acc is null or t.acc = v_acc)
       and (v_amin is null or t.amount >= v_amin) and (v_amax is null or t.amount <= v_amax)
       and (v_cp is null or t.counterparty_id = v_cp)
       and (v_cpn is null or t.source_aut_cntr_nam = v_cpn)
       and (v_q is null or t.source_aut_cntr_nam ilike '%' || v_q || '%' or t.source_osnd ilike '%' || v_q || '%'
            or t.source_aut_cntr_crf ilike '%' || v_q || '%' or t.source_num_doc ilike '%' || v_q || '%'
            or t.bank_ref ilike '%' || v_q || '%' or (v_no is not null and t.doc_no = v_no))
       and (v_items is null or (t.direction = 'D' and coalesce(
             (select bi.item_id from public.bank_tx_items bi where bi.tx_id = t.id),
             (select r.item_id from public.item_rules r where r.key = app_private.tx_item_key(t.source_osnd, t.counterparty_id))) = any (v_items)))
  )
  select json_build_object('count', (select count(*) from b), 'income', (select coalesce(sum(income), 0) from b),
           'expense', (select coalesce(sum(expense), 0) from b), 'curs', (select count(distinct currency) from b)),
         (select array_agg(id) from (select id from b order by d desc nulls last, tm desc nulls last, id desc offset v_off limit v_lim) s)
    into v_sum, v_page;

  return json_build_object('count', v_sum->'count', 'income', v_sum->'income', 'expense', v_sum->'expense', 'curs', v_sum->'curs',
    'rows', coalesce((select json_agg(x order by x.op_date desc nulls last, x.op_at desc nulls last, x.id desc) from (
      select o.id, o.op_date, o.op_at, o.company, o.company_code, o.account, o.account_name, o.currency, o.direction,
             o.amount, o.income, o.expense, o.counterparty, o.counterparty_code, o.counterparty_id, o.purpose, o.doc_number, o.doc_no, o.acc
        from public.site_operations o where o.id = any (v_page)) x), '[]'::json));
end $function$;

CREATE OR REPLACE FUNCTION app_private.bank_journal_cps(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_all boolean := app_private.is_owner(); v_my text[] := app_private.my_tax_ids(); v_q text := nullif(btrim(coalesce(p->>'q','')),'');
begin
  if not app_private.acc_view('bank.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_q is not null then v_q := replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_'); end if;
  return coalesce((select json_agg(x) from (
    select t.counterparty_id as id, max(t.source_aut_cntr_nam) as name, max(t.source_aut_cntr_crf) as code, count(*) as n
      from public.bank_transactions t
     where t.source_aut_cntr_nam is not null and (v_all or t.owner_tax_id = any (v_my))
       and (v_q is null or t.source_aut_cntr_nam ilike '%' || v_q || '%' or t.source_aut_cntr_crf ilike v_q || '%')
     group by t.counterparty_id, case when t.counterparty_id is null then t.source_aut_cntr_nam end
     order by count(*) desc limit 60) x), '[]'::json);
end $function$;

CREATE OR REPLACE FUNCTION app_private.cash_advance_save(p jsonb)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_op bigint := nullif(p->>'op', '')::bigint; o public.cash_ops;
begin
  if not app_private.acc_edit('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into o from public.cash_ops where id = v_op;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  if not app_private.cash_ok(o.desk_id, o.company_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if o.cancelled_at is not null then raise exception using errcode = '22023', message = 'cancelled'; end if;
  return app_private.cash_advance_set(v_op, p->'lines', now());
end $function$;

CREATE OR REPLACE FUNCTION app_private.cash_auto_move(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o public.cash_ops; k public.cash_desks; t public.bank_transactions; v_card text;
begin
  select * into o from public.cash_ops where id = nullif(p->>'id', '')::bigint for update;
  if not found or not o.auto or o.cancelled_at is not null then raise exception using errcode = '22023', message = 'not_found'; end if;
  select * into k from public.cash_desks where id = nullif(p->>'desk', '')::uuid and active;
  if not found then raise exception using errcode = '22023', message = 'bad_desk'; end if;
  if not app_private.acc_edit('cash.journal') or not app_private.cash_ok(o.desk_id, o.company_id) or not app_private.desk_ok(k.id) then
    raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into t from public.bank_transactions where id = o.bank_tx_id;
  if coalesce(t.currency, 'UAH') <> k.currency then raise exception using errcode = '22023', message = 'other_currency'; end if;
  v_card := app_private.cash_card(t.source_osnd);
  update public.cash_ops set desk_id = k.id, checked_at = now(), checked_by_name = app_private.my_name() where id = o.id;
  if coalesce((p->>'remember')::boolean, false) then
    insert into public.cash_auto_rules (account, card, company_id, desk_id, set_by_name)
    values (t.account, v_card, o.company_id, k.id, app_private.my_name())
    on conflict (account, card) do update set desk_id = excluded.desk_id, set_at = now(), set_by_name = excluded.set_by_name;
  end if;
  return json_build_object('id', o.id, 'desk', k.id, 'card', v_card, 'account', t.account);
end $function$;

CREATE OR REPLACE FUNCTION app_private.cash_op_cancel(p_id bigint, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o public.cash_ops; v_why text := nullif(left(btrim(coalesce(p_reason, '')), 300), '');
begin
  if not app_private.acc_edit('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into o from public.cash_ops where id = p_id for update;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  if not app_private.cash_ok(o.desk_id, o.company_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if o.cancelled_at is not null then return; end if;
  if o.spend_request_id is not null then raise exception using errcode = '22023', message = 'linked'; end if;
  update public.cash_ops set cancelled_at = now(), cancelled_by_name = app_private.my_name(), cancel_reason = v_why, updated_at = now()
  where (id = p_id or (o.pair_id is not null and id = o.pair_id)) and cancelled_at is null;
end $function$;

CREATE OR REPLACE FUNCTION app_private.cash_op_check(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o public.cash_ops;
begin
  select * into o from public.cash_ops where id = nullif(p->>'id', '')::bigint;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  if not app_private.acc_edit('cash.journal') or not app_private.cash_ok(o.desk_id, o.company_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not o.auto then raise exception using errcode = '22023', message = 'not_auto'; end if;
  update public.cash_ops set checked_at = case when coalesce((p->>'undo')::boolean, false) then null else now() end,
    checked_by_name = case when coalesce((p->>'undo')::boolean, false) then null else app_private.my_name() end
  where id = o.id returning * into o;
  return json_build_object('id', o.id, 'checked_at', o.checked_at, 'checked_by_name', o.checked_by_name);
end $function$;

CREATE OR REPLACE FUNCTION app_private.cash_op_photo(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_op bigint := nullif(p->>'op', '')::bigint; v_del bigint := nullif(p->>'del', '')::bigint; v_img text := p->>'image';
  o public.cash_ops; v_id bigint; v_at timestamptz; v_n int;
begin
  if not app_private.acc_edit('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_del is not null then
    select op_id into v_op from public.cash_op_photos where id = v_del and voided_at is null;
    if v_op is null then raise exception using errcode = '22023', message = 'not_found'; end if;
  end if;
  select * into o from public.cash_ops where id = v_op;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  if not app_private.cash_ok(o.desk_id, o.company_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if o.cancelled_at is not null then raise exception using errcode = '22023', message = 'cancelled'; end if;
  if v_del is not null then
    update public.cash_op_photos set voided_at = now(), voided_by_name = app_private.my_name() where id = v_del;
    return json_build_object('deleted', v_del);
  end if;
  if v_img is null or v_img !~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$' or length(v_img) > 700000 then
    raise exception using errcode = '22023', message = 'bad_image';
  end if;
  select count(*) into v_n from public.cash_op_photos where op_id = v_op and voided_at is null;
  if v_n >= 5 then raise exception using errcode = '22023', message = 'too_many_photos'; end if;
  insert into public.cash_op_photos (op_id, image, added_by_name) values (v_op, v_img, app_private.my_name()) returning id, added_at into v_id, v_at;
  return json_build_object('id', v_id, 'at', v_at, 'by', app_private.my_name());
end $function$;

CREATE OR REPLACE FUNCTION app_private.cash_op_photos(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_ops bigint[] := coalesce((select array_agg(x::bigint) from jsonb_array_elements_text(case when jsonb_typeof(p->'ops') = 'array' then p->'ops' else '[]'::jsonb end) x), '{}');
begin
  if not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if cardinality(v_ops) > 50 then raise exception using errcode = '22023', message = 'too_many'; end if;
  return coalesce((select json_agg(json_build_object('id', f.id, 'op', f.op_id, 'image', f.image, 'at', f.added_at, 'by', f.added_by_name) order by f.op_id, f.id)
    from public.cash_op_photos f join public.cash_ops o on o.id = f.op_id
    where f.op_id = any(v_ops) and f.voided_at is null and app_private.cash_ok(o.desk_id, o.company_id)), '[]'::json);
end $function$;

CREATE OR REPLACE FUNCTION app_private.cash_op_sign(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_op bigint := nullif(p->>'op', '')::bigint; v_role text := p->>'role'; v_img text := p->>'image'; o public.cash_ops; v_id bigint; v_at timestamptz;
begin
  if not app_private.acc_edit('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into o from public.cash_ops where id = v_op;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  if not app_private.cash_ok(o.desk_id, o.company_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if o.cancelled_at is not null then raise exception using errcode = '22023', message = 'cancelled'; end if;
  if v_role not in ('party', 'cashier') then raise exception using errcode = '22023', message = 'bad_role'; end if;
  if coalesce(p->>'clear', '') = 'true' then
    update public.cash_op_signatures set voided_at = now(), void_reason = 'cleared by ' || coalesce(app_private.my_name(), '') where op_id = v_op and role = v_role and voided_at is null;
    return json_build_object('cleared', true);
  end if;
  if v_img is null or v_img !~ '^data:image/png;base64,[A-Za-z0-9+/=]+$' or length(v_img) > 300000 then raise exception using errcode = '22023', message = 'bad_image'; end if;
  update public.cash_op_signatures set voided_at = now(), void_reason = 'replaced' where op_id = v_op and role = v_role and voided_at is null;
  insert into public.cash_op_signatures (op_id, role, image, signed_by_name) values (v_op, v_role, v_img, app_private.my_name()) returning id, signed_at into v_id, v_at;
  return json_build_object('id', v_id, 'role', v_role, 'at', v_at, 'by', app_private.my_name());
end $function$;

CREATE OR REPLACE FUNCTION app_private.cash_op_signs(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_ops bigint[] := coalesce((select array_agg(x::bigint) from jsonb_array_elements_text(case when jsonb_typeof(p->'ops') = 'array' then p->'ops' else '[]'::jsonb end) x), '{}');
begin
  if not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if cardinality(v_ops) > 600 then raise exception using errcode = '22023', message = 'too_many'; end if;
  return coalesce((select json_agg(json_build_object('op', s.op_id, 'role', s.role, 'image', s.image, 'at', s.signed_at, 'by', s.signed_by_name) order by s.op_id, s.role)
    from public.cash_op_signatures s join public.cash_ops o on o.id = s.op_id
    where s.op_id = any(v_ops) and s.voided_at is null and app_private.cash_ok(o.desk_id, o.company_id)), '[]'::json);
end $function$;

CREATE OR REPLACE FUNCTION app_private.doc_acc_set(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_tx uuid := nullif(p->>'tx', '')::uuid; v_op bigint := nullif(p->>'op', '')::bigint; v_acc text := p->>'acc';
  t public.bank_transactions; o public.cash_ops; v_before jsonb; v_co uuid; v_bb numeric; v_min numeric; v_at timestamptz;
begin
  if v_acc is null or v_acc not in ('both', 'mgmt') then raise exception using errcode = '22023', message = 'bad_acc'; end if;
  if v_tx is not null then
    if not app_private.acc_edit('bank.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    select * into t from public.bank_transactions where id = v_tx for update;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
    v_co := (select id from public.bank_companies where tax_id = t.owner_tax_id limit 1);
    v_before := case when app_private.bank_cash_kind(t) is not null then app_private.gl_guard_before(array[v_co]) else '{}'::jsonb end;
    select min_bal into v_bb from app_private.gl_bank_min(t.account);
    update public.bank_transactions set acc = v_acc where id = v_tx;
    perform app_private.gl_guard_after(v_before);
    select m.min_bal, m.min_at into v_min, v_at from app_private.gl_bank_min(t.account) m;
    if v_min < -0.005 and v_min < coalesce(v_bb, 0) - 0.005 then
      raise exception using errcode = 'P0001', message = 'gl_no_bank',
        detail = json_build_object('company', (select name from public.bank_companies where id = v_co), 'account', right(t.account, 4),
          'at', to_char(v_at at time zone 'Europe/Kyiv', 'DD.MM.YYYY HH24:MI'), 'short', round(-v_min, 2))::text;
    end if;
    return app_private.doc_postings(jsonb_build_object('tx', v_tx));
  elsif v_op is not null then
    select * into o from public.cash_ops where id = v_op for update;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
    if not (app_private.acc_edit('cash.journal') and app_private.cash_ok(o.desk_id, o.company_id)) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    if o.cancelled_at is not null then raise exception using errcode = '22023', message = 'cancelled'; end if;
    if v_acc = 'both' and app_private.op_bux_block(o.desk_id, o.company_id) is not null then raise exception using errcode = '22023', message = app_private.op_bux_block(o.desk_id, o.company_id); end if;
    if v_acc = 'both' and o.company_id is null then raise exception using errcode = '22023', message = 'need_company'; end if;
    v_before := app_private.gl_guard_before(array[o.company_id]);
    update public.cash_ops set acc = v_acc, updated_at = now() where id = v_op;
    perform app_private.gl_guard_after(v_before);
    return app_private.doc_postings(jsonb_build_object('op', v_op));
  end if;
  raise exception using errcode = '22023', message = 'bad_input';
end $function$;

CREATE OR REPLACE FUNCTION app_private.doc_postings(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_tx uuid := nullif(p->>'tx', '')::uuid; v_op bigint := nullif(p->>'op', '')::bigint;
  t public.bank_transactions; o public.cash_ops; v_lines json; v_codes text[]; v_acc text; v_co text; v_fix text;
begin
  if v_tx is not null then
    if not (app_private.acc_view('bank.journal') or app_private.acc_view('acc.ledger')) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    select * into t from public.bank_transactions where id = v_tx;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
    v_acc := t.acc; v_co := (select name from public.bank_companies where tax_id = t.owner_tax_id limit 1);
    select json_agg(json_build_object('dt', l.dt, 'ct', l.ct, 'amount', l.amount, 'note', l.note)), array_agg(l.dt) || array_agg(l.ct)
      into v_lines, v_codes from app_private.gl_tx_lines(t) l;
  elsif v_op is not null then
    select * into o from public.cash_ops where id = v_op;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
    if not (app_private.acc_view('cash.journal') and app_private.cash_ok(o.desk_id, o.company_id)) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    v_acc := o.acc; v_co := (select name from public.bank_companies where id = o.company_id); v_fix := app_private.op_bux_block(o.desk_id, o.company_id);
    select json_agg(json_build_object('dt', l.dt, 'ct', l.ct, 'amount', l.amount, 'note', l.note)), array_agg(l.dt) || array_agg(l.ct)
      into v_lines, v_codes from app_private.gl_op_lines(o) l;
  else raise exception using errcode = '22023', message = 'bad_input'; end if;
  return json_build_object('acc', v_acc, 'fixed', v_fix, 'company', v_co, 'lines', coalesce(v_lines, '[]'::json), 'names', app_private.gl_names(coalesce(v_codes, '{}')));
end $function$;

CREATE OR REPLACE FUNCTION app_private.ledger_review(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare f date:=(p->>'from')::date; z date:=(p->>'to')::date; co uuid:=nullif(p->>'company','')::uuid; mode_ text:=p->>'mode';
 ac text:=nullif(p->>'account',''); dr text:=nullif(p->>'dt',''); cr text:=nullif(p->>'ct','');
 off_ int:=greatest(0,(p->>'page')::int)*100; res jsonb; op numeric:=0; see_bank boolean:=app_private.acc_view('bank.journal'); see_cash boolean:=app_private.acc_view('cash.journal');
begin
 if not coalesce(app_private.acc_view('acc.ledger'),false) then raise exception 'not_allowed' using errcode='42501';end if;
 if f is null or z is null or z<f or z-f>800 then raise exception 'bad_period';end if;
 if mode_='checks' then
 if not see_bank then raise exception 'not_allowed' using errcode='42501';end if;
 with a as (select l.*,c.name,case when k.account is not null then right(k.account,4) end tail,
 (diffs+missing+gaps+duplicates+unposted>0 or sync_issue or seq_issue) problem
 from app_private.ledger_checks l join public.bank_companies c on c.id=l.company left join public.bank_connections k on k.id=l.connection
 where l.day between f and z and (co is null or l.company=co) and ((select app_private.is_owner()) or l.company = any ((select app_private.my_companies())::uuid[]))),
 b as (select run_at,day,sum(accounts) n,sum(pending) pending,count(*) filter(where problem) errors,
 jsonb_agg(jsonb_build_object('name',name,'tail',tail,'diff',diffs,'missing',missing,'gaps',gaps,'dup',duplicates,'unp',unposted,'sync',sync_issue,'seq',seq_issue) order by name,tail) filter(where problem) issues
 from a group by run_at,day)
 select jsonb_build_object('last',(select max(run_at) from app_private.ledger_checks),'rows',coalesce(jsonb_agg(b order by run_at desc,day desc),'[]')) into res from b;
 elsif mode_='docs' then
 if ac is not null then
 select coalesce(sum((case when dt=ac or ad.parent=ac then amount else 0 end)-(case when ct=ac or ax.parent=ac then amount else 0 end)),0) into op
 from app_private.gl_lines g left join public.gl_accounts ad on ad.code=g.dt left join public.gl_accounts ax on ax.code=g.ct where g.d<f and (co is null or g.company_id=co) and ((select app_private.is_owner()) or g.company_id = any ((select app_private.my_companies())::uuid[]));end if;
 with legs as (select g.*,coalesce(g.dt=ac or ad.parent=ac,false) isd,coalesce(g.ct=ac or ax.parent=ac,false) isc
 from app_private.gl_lines g left join public.gl_accounts ad on ad.code=g.dt left join public.gl_accounts ax on ax.code=g.ct
 where g.d between f and z and (co is null or g.company_id=co) and ((select app_private.is_owner()) or g.company_id = any ((select app_private.my_companies())::uuid[])) and (dr is null or g.dt=dr) and (cr is null or g.ct=cr)),
 rows_ as (select *,case when isd then amount else 0 end debit,case when isc then amount else 0 end credit from legs where ac is null or isd or isc),
 page_ as (select *,op+sum(debit-credit) over(order by d,id) running from rows_ order by d,id limit 100 offset off_),
 docs as (select l.d,l.id::text line,l.dt,l.ct,l.amount,l.debit,l.credit,l.running,c.name company,case when l.tx_id is null then 'cash' else 'bank' end src,
 coalesce(t.doc_no::text,o.doc_no::text) num,coalesce(t.source_aut_cntr_nam,o.counterparty_name) who,coalesce(t.source_osnd,o.purpose) purpose
 from page_ l left join public.bank_companies c on c.id=l.company_id left join public.bank_transactions t on t.id=l.tx_id and see_bank
 left join public.cash_ops o on o.id=l.op_id and see_cash and app_private.cash_ok(o.desk_id, o.company_id))
 select jsonb_build_object('opening',op,'n',count(*),'sum',coalesce(sum(amount),0),'debit',coalesce(sum(debit),0),'credit',coalesce(sum(credit),0),'rows',(select coalesce(jsonb_agg(docs order by d,line::bigint),'[]') from docs)) into res from rows_;
 elsif mode_='summary' then
 with m as (select to_char(d,'YYYY-MM') mon,dt,ct,sum(amount) amt,count(*) n from app_private.gl_lines where d between f and z and (co is null or company_id=co) and ((select app_private.is_owner()) or company_id = any ((select app_private.my_companies())::uuid[])) group by 1,2,3)
 select jsonb_build_object('gl',app_private.report_gl(p),'matrix',coalesce(jsonb_agg(m order by mon,dt,ct),'[]'),
 'accounts',(select jsonb_agg(jsonb_build_object('code',code,'parent',parent,'ru',name_ru,'uk',name_uk,'en',name_en,'kind',kind) order by sort,code) from public.gl_accounts),
 'bank',see_bank,'seq',(select jsonb_build_object('broken',seq_from,'busy',pos is not null or dirty) from app_private.gl_state limit 1)) into res from m;
 else raise exception 'bad_mode';end if;
 return res;
end $function$;

CREATE OR REPLACE FUNCTION app_private.report_gl_docs(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_from date := nullif(p->>'from', '')::date; v_to date := nullif(p->>'to', '')::date;
  v_co uuid := nullif(p->>'company', '')::uuid; v_code text := p->>'code';
begin
  if not app_private.acc_view('acc.ledger') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_code is null or v_from is null or v_to is null then raise exception using errcode = '22023', message = 'bad_input'; end if;
  return coalesce((select json_agg(x order by x.d desc, x.no desc) from (
    select * from (
      select 'bank' src, t.id::text id, app_private.dmy(t.source_dat_od) d, t.doc_no no, t.source_aut_cntr_nam who, c.name company, t.source_osnd purpose, l.dt, l.ct, l.amount,
        t.account, null::uuid desk_id
      from app_private.gl_lines l join public.bank_transactions t on t.id = l.tx_id join public.bank_companies c on c.tax_id = t.owner_tax_id
      where (v_co is null or l.company_id = v_co) and ((select app_private.is_owner()) or l.company_id = any ((select app_private.my_companies())::uuid[])) and l.d between v_from and v_to
        and (l.dt = v_code or l.ct = v_code or left(l.dt, length(v_code)) = v_code and length(v_code) = 2 or left(l.ct, length(v_code)) = v_code and length(v_code) = 2)
      union all
      select 'cash', o.id::text, (o.op_at at time zone 'Europe/Kyiv')::date, o.doc_no, o.counterparty_name, c.name, o.purpose, l.dt, l.ct, l.amount,
        null, o.desk_id
      from app_private.gl_lines l join public.cash_ops o on o.id = l.op_id left join public.bank_companies c on c.id = o.company_id
      where (v_co is null or l.company_id = v_co) and ((select app_private.is_owner()) or l.company_id = any ((select app_private.my_companies())::uuid[])) and l.d between v_from and v_to
        and app_private.cash_ok(o.desk_id, o.company_id)
        and (l.dt = v_code or l.ct = v_code or left(l.dt, length(v_code)) = v_code and length(v_code) = 2 or left(l.ct, length(v_code)) = v_code and length(v_code) = 2)
    ) u order by d desc, no desc limit 500) x), '[]'::json);
end $function$;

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
begin
  if not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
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
      where ((v_desk is null and o.desk_id in (select k3.id from public.cash_desks k3 where app_private.desk_ok(k3.id))) or o.desk_id = v_desk) and app_private.cash_ok(o.desk_id, o.company_id) and (t_from is null or o.op_at >= t_from) and (t_to is null or o.op_at < t_to)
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

CREATE OR REPLACE FUNCTION app_private.cash_book(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET work_mem TO '48MB'
AS $function$
declare
  v_desk uuid := nullif(p->>'desk', '')::uuid;
  v_from date := coalesce(nullif(p->>'from', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  v_to date := coalesce(nullif(p->>'to', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  v_cos text[] := coalesce((select array_agg(x) from jsonb_array_elements_text(case when jsonb_typeof(p->'cos') = 'array' then p->'cos' else '[]'::jsonb end) x), '{}');
  v_more boolean := coalesce(nullif(btrim(p->>'cp'), ''), nullif(p->>'point', ''), nullif(p->>'head', ''), nullif(p->>'amin', ''), nullif(p->>'amax', ''),
                             nullif(p->>'dir', ''), nullif(p->>'acc', ''), nullif(btrim(p->>'q'), '')) is not null
                    or jsonb_array_length(case when jsonb_typeof(p->'kinds') = 'array' then p->'kinds' else '[]'::jsonb end) > 0
                    or jsonb_array_length(case when jsonb_typeof(p->'whos') = 'array' then p->'whos' else '[]'::jsonb end) > 0;
  v_byco boolean; d public.cash_desks; t_from timestamptz; v_open numeric; v_today date := (now() at time zone 'Europe/Kyiv')::date;
begin
  if not app_private.acc_view('cash.book') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_desk is null or not app_private.desk_ok(v_desk) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into d from public.cash_desks where id = v_desk;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  if v_to < v_from or v_to - v_from > 400 then raise exception using errcode = '22023', message = 'bad_time'; end if;
  v_byco := cardinality(v_cos) > 0;
  t_from := v_from::timestamp at time zone 'Europe/Kyiv';
  v_open := case when v_byco then coalesce((select sum(case when o.direction = 'in' then o.amount else -o.amount end) from public.cash_ops o
                where o.desk_id = v_desk and o.cancelled_at is null and o.op_at < t_from
                  and (('none' = any(v_cos) and o.company_id is null) or o.company_id::text = any(v_cos))), 0)
                 else app_private.cash_balance(v_desk, t_from) end;
  return (with a as (
      select x.id, x.doc_no, x.direction, x.kind, x.op_at, (x.op_at at time zone 'Europe/Kyiv')::date dday, x.amount, x.auto, x.purpose,
        coalesce(cp.name, x.counterparty_name, pd.name) who, co.name company, bt.source_num_doc bank_doc,
        (select json_agg(json_build_object('role', s.role, 'at', s.signed_at, 'by', s.signed_by_name) order by s.role) from public.cash_op_signatures s where s.op_id = x.id and s.voided_at is null) signs
      from public.cash_ops x
      left join public.counterparties cp on cp.id = x.counterparty_id
      left join public.bank_companies co on co.id = x.company_id
      left join public.bank_transactions bt on bt.id = x.bank_tx_id
      left join public.cash_ops po on po.id = x.pair_id left join public.cash_desks pd on pd.id = po.desk_id
      where x.desk_id = v_desk and x.cancelled_at is null and (x.company_id is null or app_private.co_ok(x.company_id)) and x.op_at >= t_from and x.op_at < (v_to + 1)::timestamp at time zone 'Europe/Kyiv'
        and (not v_byco or ('none' = any(v_cos) and x.company_id is null) or x.company_id::text = any(v_cos))
    ), o as (
      select * from a where not v_more or app_private.cash_op_match(a.id, p)
    ), days as (
      select distinct dday from o
      union select v_to where (v_from = v_to or v_to = v_today) and not v_more
    ), an as (
      select a.dday, sum(case when a.direction = 'in' then a.amount else -a.amount end) net from a group by a.dday
    ), og as (
      select o.dday, coalesce(sum(o.amount) filter (where o.direction = 'in'), 0) income, coalesce(sum(o.amount) filter (where o.direction = 'out'), 0) expense,
        json_agg(json_build_object('id', o.id, 'doc_no', o.doc_no, 'bank_doc', o.bank_doc, 'direction', o.direction, 'kind', o.kind, 'op_at', o.op_at,
              'who', o.who, 'company', o.company, 'purpose', o.purpose, 'amount', o.amount, 'auto', o.auto, 'signs', o.signs) order by o.op_at, o.id) rows
      from o group by o.dday
    ), dd as (
      select dy.dday,
        v_open + coalesce((select sum(an.net) from an where an.dday < dy.dday), 0) opening,
        coalesce(og.income, 0) income,
        coalesce(og.expense, 0) expense,
        v_open + coalesce((select sum(an.net) from an where an.dday <= dy.dday), 0) closing,
        og.rows
      from days dy left join og on og.dday = dy.dday
    )
    select json_build_object(
      'desk', json_build_object('id', d.id, 'name', d.name, 'currency', d.currency, 'company', (select name from public.bank_companies where id = d.company_id), 'is_main', d.is_main),
      'from', v_from, 'to', v_to, 'by_company', v_byco, 'filtered', v_more, 'opening', v_open,
      'closing', v_open + coalesce((select sum(case when a.direction = 'in' then a.amount else -a.amount end) from a), 0),
      'income', coalesce((select sum(o.amount) from o where o.direction = 'in'), 0),
      'expense', coalesce((select sum(o.amount) from o where o.direction = 'out'), 0),
      'days', coalesce((select json_agg(json_build_object('day', dd.dday, 'opening', dd.opening, 'income', dd.income, 'expense', dd.expense,
          'closing', dd.closing,
          'rows', coalesce(dd.rows, '[]'::json),
          'count', (select json_build_object('id', c.id, 'at', c.counted_at, 'counted', c.counted, 'book', c.book, 'bills', c.bills, 'who', c.entered_by_name, 'note', c.note)
                    from public.cash_counts c where c.desk_id = v_desk and (c.counted_at at time zone 'Europe/Kyiv')::date = dd.dday order by c.counted_at desc, c.id desc limit 1))
        order by dd.dday) from dd), '[]'::json)));
end $function$;

CREATE OR REPLACE FUNCTION app_private.cash_op_save(p jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id bigint := nullif(p->>'id', '')::bigint;
  v_desk uuid := nullif(p->>'desk_id', '')::uuid;
  v_at timestamptz := coalesce(nullif(p->>'op_at', '')::timestamptz, now());
  v_dir text := p->>'direction';
  v_kind text := nullif(p->>'kind', '');
  v_amt numeric := round(nullif(p->>'amount', '')::numeric, 2);
  v_cp bigint := nullif(p->>'counterparty_id', '')::bigint;
  v_cpn text := nullif(btrim(coalesce(p->>'counterparty_name', '')), '');
  v_co uuid := nullif(nullif(p->>'company_id', ''), 'none')::uuid;
  v_pur text := btrim(coalesce(p->>'purpose', ''));
  o public.cash_ops;
  v_bacc text := nullif(btrim(coalesce(p->>'bank_account', '')), '');
begin
  if not app_private.acc_edit('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not app_private.desk_ok(v_desk) or (v_id is not null and not app_private.desk_ok((select x.desk_id from public.cash_ops x where x.id = v_id))) then
    raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_dir is null or v_dir not in ('in', 'out') then raise exception using errcode = '22023', message = 'bad_direction'; end if;
  if v_kind is null then v_kind := case when v_dir = 'in' then 'other_in' else 'other_out' end; end if;
  if v_kind in ('from_desk', 'to_desk') then raise exception using errcode = '22023', message = 'use_transfer'; end if;
  if not ((v_dir = 'in' and v_kind in ('buyer','retail','accountable_return','supplier_return','from_bank','loan_in','loan_return','other_in'))
       or (v_dir = 'out' and v_kind in ('supplier','buyer_refund','accountable','salary','to_bank','loan_out','other_out'))) then
    raise exception using errcode = '22023', message = 'bad_kind'; end if;
  if v_amt is null or v_amt <= 0 or v_amt >= 1e12 then raise exception using errcode = '22023', message = 'bad_amount'; end if;
  if v_at > now() + interval '1 day' or v_at < '2020-01-01' then raise exception using errcode = '22023', message = 'bad_time'; end if;
  if length(v_pur) > 500 or length(coalesce(v_cpn, '')) > 200 then raise exception using errcode = '22023', message = 'too_long'; end if;
  if v_cp is not null and not exists (select 1 from public.counterparties where id = v_cp) then raise exception using errcode = '22023', message = 'bad_counterparty'; end if;
  if v_co is not null and not exists (select 1 from public.bank_companies where id = v_co) then raise exception using errcode = '22023', message = 'bad_company'; end if;
  if v_co is not null and not app_private.co_ok(v_co) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_id is not null and not exists (select 1 from public.cash_ops x where x.id = v_id and (x.company_id is null or app_private.co_ok(x.company_id))) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_cp is not null then v_cpn := (select name from public.counterparties where id = v_cp); end if;
  if v_kind in ('accountable', 'accountable_return') and v_cp is null then raise exception using errcode = '22023', message = 'need_person'; end if;
  if v_kind not in ('from_bank', 'to_bank') then v_bacc := null; end if;
  if v_bacc is not null and not exists (select 1 from public.bank_connections b where b.account = v_bacc and (v_co is null or b.company_id = v_co)) then
    raise exception using errcode = '22023', message = 'bad_account'; end if;
  if v_id is null then
    if not exists (select 1 from public.cash_desks where id = v_desk and active) then raise exception using errcode = '22023', message = 'bad_desk'; end if;
    insert into public.cash_ops (desk_id, op_at, direction, kind, amount, counterparty_id, counterparty_name, company_id, purpose, entered_by_name, bank_account)
    values (v_desk, v_at, v_dir, v_kind, v_amt, v_cp, v_cpn, v_co, v_pur, app_private.my_name(), v_bacc) returning id into v_id;
  else
    select * into o from public.cash_ops where id = v_id for update;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
    if o.cancelled_at is not null then raise exception using errcode = '22023', message = 'cancelled'; end if;
    if o.pair_id is not null then raise exception using errcode = '22023', message = 'use_transfer'; end if;
    if o.bank_tx_id is not null and o.doc_no is null then raise exception using errcode = '22023', message = 'bank_line'; end if;
    if o.spend_request_id is not null and (o.amount <> v_amt or o.direction <> v_dir) then
      raise exception using errcode = '22023', message = 'linked'; end if;
    update public.cash_ops set op_at = v_at, direction = v_dir, kind = v_kind, amount = v_amt, counterparty_id = v_cp, counterparty_name = v_cpn,
      company_id = v_co, purpose = v_pur, bank_account = v_bacc, bank_tx_id = null, updated_at = now()
    where id = v_id;
  end if;
  if v_kind = 'accountable' and p ? 'advance' then perform app_private.cash_advance_set(v_id, p->'advance', v_at);
  elsif v_kind <> 'accountable' then update public.cash_advance_lines set cancelled_at = now() where op_id = v_id and cancelled_at is null; end if;
  perform app_private.cash_item_set(v_id, v_kind, p);
  perform app_private.cash_bank_match(v_id);
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION app_private.cost_assign(p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_src text := p->>'src'; v_item smallint := nullif(p->>'item', '')::smallint; v_rem boolean := coalesce((p->>'remember')::boolean, false);
  v_op bigint; v_cp bigint; t public.bank_transactions; v_key text;
begin
  if v_item is null or not app_private.item_ok(v_item) then raise exception using errcode = '22023', message = 'bad_item'; end if;
  if v_src = 'bank' then
    if not app_private.acc_edit('bank.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    select * into t from public.bank_transactions where id = (p->>'id')::uuid;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
    insert into public.bank_tx_items (tx_id, item_id, manual, set_by_name) values (t.id, v_item, true, app_private.my_name())
      on conflict (tx_id) do update set item_id = excluded.item_id, manual = true, set_at = now(), set_by_name = excluded.set_by_name;
    v_key := app_private.tx_item_key(t.source_osnd, t.counterparty_id);
    if v_rem and v_key is not null then perform app_private.item_rule_put(v_key, v_item, true); end if;
  elsif v_src = 'cash' then
    v_op := (p->>'id')::bigint;
    if not app_private.acc_edit('cash.journal') or not app_private.cash_ok((select desk_id from public.cash_ops where id = v_op), (select company_id from public.cash_ops where id = v_op)) then
      raise exception using errcode = '42501', message = 'not_allowed'; end if;
    update public.cash_ops set item_id = v_item where id = v_op and kind in ('supplier', 'other_out', 'salary') returning counterparty_id into v_cp;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
    if v_rem and v_cp is not null then perform app_private.item_rule_put('cp:' || v_cp, v_item, true); end if;
  else raise exception using errcode = '22023', message = 'bad_item'; end if;
end $function$;

CREATE OR REPLACE FUNCTION app_private.spend_cancel(p_id bigint, p_note text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.spend_requests;
begin
  select * into r from public.spend_requests where id = p_id for update;
  if found and not app_private.co_ok(r.company_id) and r.created_by is distinct from auth.uid() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not found then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not ((app_private.acc_edit('spend.all') and r.status in ('draft','pending','approved','rejected','sent'))
       or (r.created_by = auth.uid() and app_private.acc_edit('spend.own') and r.status in ('draft','pending','rejected'))) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  update public.spend_requests set status = 'cancelled', updated_at = now() where id = p_id;
  perform app_private.spend_log(p_id, 'cancelled', p_note);
  return 'cancelled';
end $function$;

CREATE OR REPLACE FUNCTION app_private.spend_set_file(p_id bigint, p_path text, p_name text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.spend_requests;
begin
  select * into r from public.spend_requests where id = p_id for update;
  if found and not app_private.co_ok(r.company_id) and r.created_by is distinct from auth.uid() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not found or not (r.created_by = auth.uid() or app_private.acc_edit('spend.all'))
     or r.status in ('paid','cancelled') then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if p_path is not null and (p_path !~ ('^' || p_id::text || '/[0-9a-f-]{36}\.[a-z0-9]{1,5}$')) then
    raise exception using errcode = '22023', message = 'bad_path';
  end if;
  update public.spend_requests set file_path = p_path, file_name = left(nullif(btrim(coalesce(p_name, '')), ''), 160), updated_at = now()
  where id = p_id;
  perform app_private.spend_log(p_id, case when p_path is null then 'file_removed' else 'file_added' end, null);
end $function$;

CREATE OR REPLACE FUNCTION app_private.spend_mark_paid(p_id bigint, p_note text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.spend_requests; v_co uuid;
begin
  if not app_private.acc_edit('spend.all') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into r from public.spend_requests where id = p_id for update;
  if found and not app_private.co_ok(r.company_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not found or r.status not in ('approved','sent') then raise exception using errcode = '22023', message = 'wrong_status'; end if;
  update public.spend_requests set status = 'paid', paid_at = now(), paid_by = auth.uid(),
    paid_by_name = app_private.my_name(), paid_note = nullif(btrim(coalesce(p_note, '')), ''), updated_at = now()
  where id = p_id;
  if r.source_kind = 'cash' and r.cash_desk_id is not null then
    select company_id into v_co from public.cash_desks where id = r.cash_desk_id;
    insert into public.cash_ops (desk_id, op_at, direction, amount, counterparty_id, counterparty_name, company_id, purpose, spend_request_id, entered_by_name)
    values (r.cash_desk_id, now(), 'out', r.amount,
      (select c.id from public.counterparties c where r.recipient_code is not null and c.code = r.recipient_code order by c.id limit 1),
      r.recipient_name, coalesce(r.company_id, v_co), left(coalesce(r.purpose, ''), 500), r.id, app_private.my_name())
    on conflict (spend_request_id) do nothing;
  end if;
  perform app_private.spend_log(p_id, 'paid', p_note);
  return 'paid';
end $function$;

CREATE OR REPLACE FUNCTION app_private.spend_send_to_bank(p_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r public.spend_requests; conn public.bank_connections; secret_value text;
  response extensions.http_response; body jsonb; v_err text;
begin
  if not app_private.acc_edit('spend.bank') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into r from public.spend_requests where id = p_id for update;
  if found and not app_private.co_ok(r.company_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not found or r.status <> 'approved' or r.source_kind <> 'bank' or r.bank_payment_ref is not null then
    raise exception using errcode = '22023', message = 'wrong_status';
  end if;
  if r.recipient_iban is null or r.recipient_code is null or length(r.purpose) < 5 then
    raise exception using errcode = '22023', message = 'missing_details';
  end if;
  select * into conn from public.bank_connections where account = r.source_account limit 1;
  if not found then raise exception using errcode = '22023', message = 'bad_source'; end if;
  select decrypted_secret into secret_value from vault.decrypted_secrets where name = conn.token_secret_name;
  secret_value := btrim(secret_value);
  if secret_value is null or secret_value = '' then
    update public.spend_requests set bank_error = 'NO_TOKEN', bank_tried_at = now() where id = p_id;
    perform app_private.spend_log(p_id, 'bank_error', 'NO_TOKEN');
    return jsonb_build_object('ok', false, 'error', 'NO_TOKEN');
  end if;

  perform bank_private.throttle(conn.company_id, conn.id);
  perform set_config('http.curlopt_timeout_msec', '25000', true);
  perform set_config('http.curlopt_followlocation', '0', true);
  begin
    select * into response from extensions.http((
      'POST', 'https://acp.privatbank.ua/api/proxy/payment/create',
      array[
        extensions.http_header('User-Agent', 'Adonai-payments/1.0'),
        extensions.http_header('token', secret_value),
        extensions.http_header('Accept', 'application/json')
      ],
      'application/json;charset=utf8',
      app_private.spend_bank_body(r)::text
    )::extensions.http_request);
  exception when others then
    update public.spend_requests set bank_error = 'NETWORK', bank_tried_at = now() where id = p_id;
    perform app_private.spend_log(p_id, 'bank_error', 'NETWORK');
    return jsonb_build_object('ok', false, 'error', 'NETWORK');
  end;

  begin body := bank_private.response_json(response); exception when others then body := null; end;
  if response.status in (200, 201) and nullif(body->>'payment_ref', '') is not null then
    update public.spend_requests set status = 'sent', bank_document_number = app_private.spend_doc_number(r.id),
      bank_payment_ref = left(body->>'payment_ref', 100), bank_pack_ref = left(body->>'payment_pack_ref', 100),
      bank_sent_at = now(), bank_sent_by = auth.uid(), bank_error = null, bank_tried_at = now(), updated_at = now()
    where id = p_id;
    perform app_private.spend_log(p_id, 'sent', left(body->>'payment_ref', 100));
    begin v_err := app_private.spend_bank_status(p_id)->>'status'; exception when others then v_err := null; end;
    return jsonb_build_object('ok', true, 'payment_ref', left(body->>'payment_ref', 100), 'bank_status', v_err);
  end if;

  v_err := case
    when response.status = 401 then 'HTTP_401'
    when response.status = 403 then 'HTTP_403'
    else left(coalesce(nullif(regexp_replace(coalesce(body->>'serviceCode', ''), '[^A-Za-z0-9_]', '', 'g'), ''), 'HTTP_' || response.status::text), 40)
  end;
  update public.spend_requests set bank_error = v_err || coalesce(': ' || left(body->>'message', 200), ''), bank_tried_at = now()
  where id = p_id;
  perform app_private.spend_log(p_id, 'bank_error', v_err);
  return jsonb_build_object('ok', false, 'error', v_err, 'message', left(body->>'message', 200));
end $function$;

CREATE OR REPLACE FUNCTION app_private.spend_decide(p_id bigint, p_approve boolean, p_note text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.spend_requests;
begin
  if not app_private.acc_edit('spend.approve') then raise exception using errcode = '42501', message = 'owner_only'; end if;
  select * into r from public.spend_requests where id = p_id for update;
  if found and not app_private.co_ok(r.company_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not found or r.status <> 'pending' then raise exception using errcode = '22023', message = 'wrong_status'; end if;
  update public.spend_requests set status = case when p_approve then 'approved' else 'rejected' end,
    decided_by = auth.uid(), decided_by_name = app_private.my_name(), decided_at = now(),
    decision_note = nullif(btrim(coalesce(p_note, '')), ''), updated_at = now()
  where id = p_id;
  perform app_private.spend_log(p_id, case when p_approve then 'approved' else 'rejected' end, p_note);
  return case when p_approve then 'approved' else 'rejected' end;
end $function$;

CREATE OR REPLACE FUNCTION app_private.spend_bank_status(p_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.spend_requests; conn public.bank_connections; secret_value text;
  response extensions.http_response; body jsonb; v_st text;
begin
  if not app_private.acc_view('spend.all') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into r from public.spend_requests where id = p_id;
  if found and not app_private.co_ok(r.company_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not found or r.bank_payment_ref is null then raise exception using errcode = '22023', message = 'not_sent'; end if;
  select * into conn from public.bank_connections where account = r.source_account limit 1;
  if not found then raise exception using errcode = '22023', message = 'bad_source'; end if;
  select btrim(decrypted_secret) into secret_value from vault.decrypted_secrets where name = conn.token_secret_name;
  if coalesce(secret_value, '') = '' then return jsonb_build_object('ok', false, 'error', 'NO_TOKEN'); end if;
  perform bank_private.throttle(conn.company_id, conn.id);
  perform set_config('http.curlopt_timeout_msec', '20000', true);
  perform set_config('http.curlopt_followlocation', '0', true);
  begin
    select * into response from extensions.http((
      'GET', 'https://acp.privatbank.ua/api/proxy/payment/get?ref=' || extensions.urlencode(r.bank_payment_ref),
      array[extensions.http_header('User-Agent', 'Adonai-payments/1.0'), extensions.http_header('token', secret_value),
            extensions.http_header('Accept', 'application/json')], null, null)::extensions.http_request);
  exception when others then return jsonb_build_object('ok', false, 'error', 'NETWORK');
  end;
  begin body := bank_private.response_json(response); exception when others then body := null; end;
  if body ? 'payment' and jsonb_typeof(body->'payment') = 'object' then body := body->'payment'; end if;
  v_st := left(regexp_replace(coalesce(body->>'payment_status', ''), '[^a-z_]', '', 'g'), 20);
  if response.status <> 200 or v_st = '' then
    return jsonb_build_object('ok', false, 'error', 'HTTP_' || response.status::text);
  end if;
  update public.spend_requests set bank_status = v_st, bank_status_at = now() where id = p_id;
  if v_st is distinct from r.bank_status then perform app_private.spend_log(p_id, 'bank_status', v_st); end if;
  return jsonb_build_object('ok', true, 'status', v_st);
end $function$;

CREATE OR REPLACE FUNCTION app_private.spend_save(p jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  uid uuid := auth.uid();
  is_pay boolean := app_private.acc_edit('spend.all');
  can_req boolean := app_private.acc_edit('spend.own') or app_private.acc_edit('spend.all');
  v_id bigint := nullif(p->>'id', '')::bigint;
  v_submit boolean := coalesce((p->>'submit')::boolean, false);
  old public.spend_requests;
  v_kind text := p->>'source_kind';
  v_acc text; v_desk uuid; v_company uuid; v_cur text;
  v_amount numeric; v_name text; v_code text; v_iban text; v_purpose text; v_item smallint; v_pay_by date; v_note text;
  v_status text;
begin
  if uid is null or not can_req then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_id is not null then
    select * into old from public.spend_requests where id = v_id for update;
    if not found or not (old.created_by = uid or is_pay) or old.status not in ('draft','pending','rejected') then
      raise exception using errcode = '42501', message = 'not_editable';
    end if;
  end if;

  if v_kind = 'bank' then
    v_acc := upper(regexp_replace(coalesce(p->>'source_account', ''), '\s', '', 'g'));
    select c.company_id into v_company from public.bank_connections c where c.account = v_acc limit 1;
    if not found then raise exception using errcode = '22023', message = 'bad_source'; end if;
    select b.currency into v_cur from public.bank_balances b where b.account = v_acc order by b.period_end desc, b.fetched_at desc limit 1;
    v_cur := coalesce(v_cur, 'UAH');
  elsif v_kind = 'cash' then
    v_desk := nullif(p->>'cash_desk_id', '')::uuid;
    select d.company_id, d.currency into v_company, v_cur from public.cash_desks d where d.id = v_desk and d.active;
    if not found then raise exception using errcode = '22023', message = 'bad_source'; end if;
  else
    raise exception using errcode = '22023', message = 'bad_source';
  end if;

  v_amount := round((p->>'amount')::numeric, 2);
  if v_amount is null or v_amount <= 0 or v_amount > 999999999999 then raise exception using errcode = '22023', message = 'bad_amount'; end if;
  v_name := btrim(regexp_replace(coalesce(p->>'recipient_name', ''), '\s+', ' ', 'g'));
  if length(v_name) < 1 or length(v_name) > 140 then raise exception using errcode = '22023', message = 'bad_recipient'; end if;
  v_code := nullif(regexp_replace(coalesce(p->>'recipient_code', ''), '\s', '', 'g'), '');
  if v_code is not null and v_code !~ '^([0-9]{8}|[0-9]{10})$' then raise exception using errcode = '22023', message = 'bad_code'; end if;
  v_iban := nullif(upper(regexp_replace(coalesce(p->>'recipient_iban', ''), '\s', '', 'g')), '');
  if v_iban is not null and v_iban !~ '^UA[0-9]{27}$' and right(regexp_replace(v_iban, '[^0-9]', '', 'g'), 4) ~ '^[0-9]{4}$' and v_iban ~ '[^A-Z0-9]' then
    v_iban := coalesce(case when v_id is not null and right(old.recipient_iban, 4) = right(v_iban, 4) then old.recipient_iban end,
      (select a.iban from public.counterparty_accounts a join public.counterparties c on c.id = a.counterparty_id
        where c.code = v_code and right(a.iban, 4) = right(v_iban, 4) order by a.iban limit 1));
    if v_iban is null then raise exception using errcode = '22023', message = 'bad_iban'; end if;
  end if;
  if v_iban is not null and not app_private.iban_ok(v_iban) then raise exception using errcode = '22023', message = 'bad_iban'; end if;
  v_purpose := btrim(regexp_replace(coalesce(p->>'purpose', ''), '\s+', ' ', 'g'));
  if length(v_purpose) < 1 or length(v_purpose) > 420 then raise exception using errcode = '22023', message = 'bad_purpose'; end if;
  if v_kind = 'bank' then
    if v_iban is null then raise exception using errcode = '22023', message = 'bad_iban'; end if;
    if v_code is null then raise exception using errcode = '22023', message = 'bad_code'; end if;
    if length(v_purpose) < 5 then raise exception using errcode = '22023', message = 'bad_purpose'; end if;
  end if;
  v_item := nullif(p->>'expense_item_id', '')::smallint;
  if v_item is null or not exists (select 1 from public.expense_items where id = v_item and active) then
    raise exception using errcode = '22023', message = 'bad_item';
  end if;
  v_pay_by := nullif(p->>'pay_by', '')::date;
  v_note := nullif(btrim(coalesce(p->>'note', '')), '');
  if length(v_note) > 1000 then raise exception using errcode = '22023', message = 'bad_note'; end if;

  if not app_private.co_ok(v_company) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  v_status := case when v_submit then 'pending' when v_id is not null and old.status = 'pending' then 'pending' else 'draft' end;

  if v_id is null then
    insert into public.spend_requests (created_by, created_by_name, status, company_id, source_kind, source_account, cash_desk_id,
      currency, amount, recipient_name, recipient_code, recipient_iban, purpose, expense_item_id, pay_by, urgent, note)
    values (uid, app_private.my_name(), v_status, v_company, v_kind, v_acc, v_desk,
      v_cur, v_amount, v_name, v_code, v_iban, v_purpose, v_item, v_pay_by, coalesce((p->>'urgent')::boolean, false), v_note)
    returning id into v_id;
    perform app_private.spend_log(v_id, case when v_submit then 'submitted' else 'created' end, null);
  else
    update public.spend_requests set status = v_status, company_id = v_company, source_kind = v_kind,
      source_account = v_acc, cash_desk_id = v_desk, currency = v_cur, amount = v_amount,
      recipient_name = v_name, recipient_code = v_code, recipient_iban = v_iban, purpose = v_purpose,
      expense_item_id = v_item, pay_by = v_pay_by, urgent = coalesce((p->>'urgent')::boolean, false), note = v_note,
      decided_by = case when old.status = 'rejected' then null else decided_by end,
      decided_by_name = case when old.status = 'rejected' then null else decided_by_name end,
      decided_at = case when old.status = 'rejected' then null else decided_at end,
      decision_note = case when old.status = 'rejected' then null else decision_note end,
      updated_at = now()
    where id = v_id;
    perform app_private.spend_log(v_id, case when v_submit and old.status <> 'pending' then 'submitted' else 'edited' end, null);
  end if;
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION app_private.spend_overview()
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not app_private.acc_view('spend.all') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return coalesce((
    with acc as (
      select distinct on (c.account) c.account, c.name, c.company_id, b.currency,
        (nullif(b.source_balanceout, ''))::numeric balance, b.period_end balance_date, b.source_state st
      from public.bank_connections c
      left join public.bank_balances b on b.account = c.account
      order by c.account, b.period_end desc nulls last, b.fetched_at desc nulls last
    ), req as (
      select source_kind, source_account, cash_desk_id,
        sum(amount) filter (where status = 'pending') pending,
        count(*) filter (where status = 'pending') pending_n,
        sum(amount) filter (where status = 'approved' or (status = 'sent' and coalesce(bank_status, '') not in ('deleted', 'zabrakovan', 'canceled'))) approved,
        count(*) filter (where status = 'approved' or (status = 'sent' and coalesce(bank_status, '') not in ('deleted', 'zabrakovan', 'canceled'))) approved_n
      from public.spend_requests where status in ('pending','approved','sent')
      group by 1, 2, 3
    ), src as (
      select 'bank' kind, a.account id, a.name, a.company_id, coalesce(a.currency, 'UAH') currency,
        coalesce(a.balance, 0) balance, a.balance_date::timestamptz balance_at,
        coalesce(r.pending, 0) pending, coalesce(r.pending_n, 0) pending_n,
        coalesce(r.approved, 0) approved, coalesce(r.approved_n, 0) approved_n
      from acc a left join req r on r.source_kind = 'bank' and r.source_account = a.account
      where coalesce(a.st, 'a') = 'a' or r.source_account is not null
      union all
      select 'cash', d.id::text, d.name, d.company_id, d.currency,
        app_private.cash_balance(d.id),
        d.balance_at,
        coalesce(r.pending, 0), coalesce(r.pending_n, 0), coalesce(r.approved, 0), coalesce(r.approved_n, 0)
      from public.cash_desks d left join req r on r.source_kind = 'cash' and r.cash_desk_id = d.id
      where d.active or r.cash_desk_id is not null
    )
    select json_agg(json_build_object('kind', s.kind, 'id', s.id, 'name', s.name, 'company_id', s.company_id,
      'company', co.name, 'company_code', co.tax_id, 'currency', s.currency, 'balance', s.balance, 'balance_at', s.balance_at,
      'pending', s.pending, 'pending_n', s.pending_n, 'approved', s.approved, 'approved_n', s.approved_n,
      'free', s.balance - s.approved) order by co.name nulls last, s.kind, s.name)
    from src s left join public.bank_companies co on co.id = s.company_id
  ), '[]'::json);
end $function$;

CREATE OR REPLACE FUNCTION app_private.spend_sources()
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare is_pay boolean := app_private.acc_view('spend.all');
begin
  if not (is_pay or app_private.acc_view('spend.own')) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return json_build_object(
    'companies', coalesce((select json_agg(json_build_object('id', co.id, 'code', co.tax_id, 'name', co.name) order by co.name)
      from public.bank_companies co where co.active and app_private.co_ok(co.id)), '[]'::json),
    -- usable: money on it and movement in the last half year, the same rule as «Скрыть нулевые» and «Скрыть неактивные» in «Банк».
    'accounts', coalesce((select json_agg(json_build_object('account', a.account, 'name', a.name, 'company_id', a.company_id,
        'currency', a.currency, 'balance', case when is_pay then a.balance end,
        'usable', coalesce(a.balance, 0) <> 0 and a.last_op >= current_date - 180) order by a.cname, a.name)
      from (select distinct on (c.account) c.account, c.name, c.company_id, co.name cname, b.currency,
              (nullif(b.source_balanceout, ''))::numeric balance, b.source_state st,
              lo.last_op
            from public.bank_connections c
            left join public.bank_companies co on co.id = c.company_id
            left join public.bank_balances b on b.account = c.account
            left join (select o.account, max(o.op_date) last_op from public.site_operations o group by 1) lo on lo.account = c.account
            order by c.account, b.period_end desc nulls last, b.fetched_at desc nulls last) a
      where coalesce(a.st, 'a') = 'a' and app_private.co_ok(a.company_id)), '[]'::json),
    'cash', coalesce((select json_agg(json_build_object('id', d.id, 'name', d.name, 'company_id', d.company_id,
        'currency', d.currency) order by d.name) from public.cash_desks d where d.active and app_private.cash_ok(d.id, d.company_id)), '[]'::json),
    'items', coalesce((select json_agg(json_build_object('id', i.id, 'ru', i.name_ru, 'uk', i.name_uk, 'en', i.name_en) order by i.sort, i.id)
      from public.expense_items i where i.active), '[]'::json),
    'can_pay', is_pay,
    'is_owner', app_private.acc_edit('spend.approve')
  );
end $function$;

CREATE OR REPLACE FUNCTION public.receipt_journal(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m text := app_private.receipt_meta(p->>'kind'); a timestamptz; b timestamptz; q text := nullif(btrim(p->>'q'), '');
  cps text[]; cpq text[]; lim int := least(coalesce((p->>'lim')::int, 200), 1000); off int := coalesce((p->>'off')::int, 0); res jsonb; tot jsonb;
  cp_id bigint := nullif(p->>'cp', '')::bigint; op text := nullif(p->>'op', ''); org text := nullif(p->>'org', ''); unpaid boolean := coalesce((p->>'unpaid')::boolean, false);
begin
  if not app_private.acc_view(coalesce(app_private.onec_doc_area(m), '-')) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  a := coalesce(nullif(p->>'from', '')::date, '2000-01-01')::timestamp at time zone 'Europe/Kyiv';
  b := (coalesce(nullif(p->>'to', '')::date, '2100-01-01') + 1)::timestamp at time zone 'Europe/Kyiv';
  if cp_id is not null then select coalesce(array_agg(code_1c), '{-}') into cps from public.onec_partners where counterparty_id = cp_id; end if;
  if q is not null then
    select coalesce(array_agg(code_1c), '{}') into cpq from (select code_1c from public.onec_partners
      where name ilike '%' || q || '%' or code = q or edrpou = q or inn = q limit 500) x;
  end if;
  create temp table if not exists _rj (id text, doc_at timestamptz, data jsonb, samt numeric, sopen numeric) on commit drop;
  truncate _rj;
  insert into _rj
  select r.id, r.doc_at, r.data,
         (select sum(sd.amt) from app_private.settle_doc sd where sd.doc = m || ':' || r.id),
         (select sum(sd.open) from app_private.settle_doc sd where sd.doc = m || ':' || r.id)
    from public.onec_raw r
   where r.meta = m and r.kind = 'doc' and not r.removed and r.doc_at >= a and r.doc_at < b
     and (cps is null or split_part(r.data->>'Контрагент', ':', 2) = any(cps))
     and (op is null or split_part(r.data->>'ВидОперации', ':', 2) = op)
     and (org is null or split_part(r.data->>'Организация', ':', 2) = org)
     and split_part(r.data->>'Организация', ':', 2) = any (app_private.my_orgs_1c())
     and app_private.onec_wh_all_ok(r.data)
     and (q is null or r.data->>'Номер' ilike '%' || q || '%' or r.data->>'Комментарий' ilike '%' || q || '%'
          or r.data->>'НомерВходящегоДокумента' ilike '%' || q || '%' or split_part(r.data->>'Контрагент', ':', 2) = any(cpq));
  if unpaid then delete from _rj where coalesce(sopen, 0) = 0; end if;
  select jsonb_build_object('n', count(*), 'sum', coalesce(sum((data->>'СуммаДокумента')::numeric), 0), 'open', coalesce(sum(sopen), 0)) into tot from _rj;
  select coalesce(jsonb_agg(x order by ord), '[]') into res from (
    select row_number() over (order by f.doc_at desc, f.data->>'Номер' desc) ord, jsonb_build_object(
      'id', f.id, 'no', f.data->>'Номер', 'at', f.doc_at, 'u', coalesce((f.data->>'ОтражатьВУправленческомУчете')::boolean, false),
      'b', coalesce((f.data->>'ОтражатьВБухгалтерскомУчете')::boolean, false),
      'op', app_private.onec_enum_ru(f.data->>'ВидОперации'), 'vp', app_private.onec_enum_ru(f.data->>'ВидПоступления'),
      'sum', (f.data->>'СуммаДокумента')::numeric, 'cur', coalesce(app_private.onec_ref_name(f.data->>'ВалютаДокумента'), 'грн'),
      'cp', app_private.onec_cp_name(f.data->>'Контрагент'), 'cp_del', app_private.onec_cp_del(f.data->>'Контрагент'), 'cp_code', (select op2.code from public.onec_partners op2 where op2.code_1c = split_part(f.data->>'Контрагент', ':', 2)),
      'cp_id', (select op2.counterparty_id from public.onec_partners op2 where op2.code_1c = split_part(f.data->>'Контрагент', ':', 2)),
      'contract', app_private.onec_ref_name(f.data->>'ДоговорКонтрагента'),
      'wh', app_private.onec_ref_name(coalesce(f.data->>'Склад', f.data->'ТЧ.Товары'->0->>'Склад')),
      'in_no', nullif(f.data->>'НомерВходящегоДокумента', ''), 'in_at', f.data->>'ДатаВходящегоДокумента',
      'org', app_private.onec_ref_name(f.data->>'Организация'), 'dept', app_private.onec_ref_name(f.data->>'Подразделение'),
      'resp', app_private.onec_ref_name(f.data->>'Ответственный'), 'comment', nullif(f.data->>'Комментарий', ''),
      'items', (select string_agg(distinct app_private.onec_ref_name(e->>'СтатьяЗатрат'), ', ') from jsonb_array_elements(coalesce(f.data->'ТЧ.Услуги', '[]')) e),
      'settle', f.samt is not null, 'open', coalesce(f.sopen, 0)) x
    from (select * from _rj order by doc_at desc, data->>'Номер' desc offset off limit lim) f) y;
  return jsonb_build_object('total', tot, 'rows', res, 'kind', coalesce(p->>'kind', 'main'), 'has_more', (tot->>'n')::int > off + lim);
end $function$;

CREATE OR REPLACE FUNCTION public.receipt_filters(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m text := app_private.receipt_meta(p->>'kind');
begin
  if not app_private.acc_view(coalesce(app_private.onec_doc_area(m), '-')) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return jsonb_build_object(
    'ops', case when m = 'Документ.ПоступлениеТоваровУслуг' then
       '[{"id":"ПокупкаКомиссия","name":"Покупка, комиссия"},{"id":"ВПереработку","name":"В переработку"},{"id":"Оборудование","name":"Оборудование"},{"id":"ОбъектыСтроительства","name":"Объекты строительства"},{"id":"БланкиСтрогогоУчета","name":"Бланки строгого учета"}]'::jsonb
      when m = 'Документ.ПоступлениеТоваровУслугВНТТ' then '[{"id":"ОтПоставщика","name":"От поставщика"}]'::jsonb else '[]'::jsonb end,
    'orgs', (select coalesce(jsonb_agg(jsonb_build_object('id', o.code_1c, 'name', coalesce(nullif(o.our_name, ''), o.name)) order by coalesce(nullif(o.our_name, ''), o.name)), '[]')
             from public.onec_orgs o where not o.deleted and app_private.co_ok(o.company_id)));
end $function$;

CREATE OR REPLACE FUNCTION public.cp_settle(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare cps text[];
begin
  if not app_private.acc_view('ref.cps') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select coalesce(array_agg(code_1c), '{}') into cps from public.onec_partners where counterparty_id = (p->>'cp')::bigint;
  return jsonb_build_object('acts', app_private.settle_acts(cps), 'contracts', (select coalesce(jsonb_agg(jsonb_build_object('contract', c.code_1c, 'name', c.name, 'code', c.code, 'kind', c.kind,
      'org', (select coalesce(nullif(o.our_name, ''), o.name) from public.onec_orgs o where o.code_1c = c.org_1c),
      'balance', s.bal, 'opening', op.amt, 'opening_act', op.act_no, 'opening_from', op.act_from, 'last', s.last,
      'open', (select coalesce(jsonb_agg(jsonb_build_object('doc', sd.doc, 'kind', split_part(sd.doc, ':', 1), 'id', split_part(sd.doc, ':', 2),
                 'no', coalesce(r.data->>'Номер', case when sd.doc like 'Остаток:%' then 'Долг на 01.01.2026' end), 'at', sd.at, 'amt', sd.amt, 'open', sd.open,
                 'comment', nullif(r.data->>'Комментарий', '')) order by sd.at), '[]')
               from app_private.settle_doc sd left join public.onec_raw r on r.meta = split_part(sd.doc, ':', 1) and r.id = split_part(sd.doc, ':', 2)
               where sd.contract = c.code_1c and sd.open <> 0)) order by s.last desc nulls last), '[]')
    from public.onec_contracts c
    join lateral (select sum(m.amt) bal, max(m.at) last from app_private.settle_mov m where m.contract = c.code_1c) s on s.last is not null
    left join app_private.settle_opening op on op.contract = c.code_1c
    where c.partner_1c = any(cps) and app_private.co_ok_1c(c.org_1c)));
end $function$;

CREATE OR REPLACE FUNCTION app_private.report_accountable(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_from date := nullif(p->>'from', '')::date;
  v_to date := nullif(p->>'to', '')::date;
  v_person bigint := nullif(p->>'person', '')::bigint;
  t_from timestamptz; t_to timestamptz;
begin
  if not app_private.acc_view('acc.reports') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  t_from := coalesce(v_from, date '2020-01-01')::timestamp at time zone 'Europe/Kyiv';
  t_to := case when v_to is not null then (v_to + 1)::timestamp at time zone 'Europe/Kyiv' else now() + interval '1 day' end;
  return (with ev as (
      select o.counterparty_id person, o.op_at at, o.amount issued, 0::numeric reported, 0::numeric returned
        from public.cash_ops o where o.kind = 'accountable' and o.cancelled_at is null and app_private.cash_ok(o.desk_id, o.company_id) and o.counterparty_id is not null
      union all
      select o.counterparty_id, l.report_at, 0, l.amount, 0
        from public.cash_advance_lines l join public.cash_ops o on o.id = l.op_id
        where l.cancelled_at is null and o.cancelled_at is null and app_private.cash_ok(o.desk_id, o.company_id) and o.counterparty_id is not null
      union all
      select o.counterparty_id, o.op_at, 0, 0, o.amount
        from public.cash_ops o where o.kind = 'accountable_return' and o.cancelled_at is null and app_private.cash_ok(o.desk_id, o.company_id) and o.counterparty_id is not null
    ), agg as (
      select e.person,
        sum(e.issued - e.reported - e.returned) filter (where e.at < t_from) opening,
        coalesce(sum(e.issued) filter (where e.at >= t_from and e.at < t_to), 0) issued,
        coalesce(sum(e.reported) filter (where e.at >= t_from and e.at < t_to), 0) reported,
        coalesce(sum(e.returned) filter (where e.at >= t_from and e.at < t_to), 0) returned,
        sum(e.issued - e.reported - e.returned) filter (where e.at < t_to) closing
      from ev e group by e.person
    )
    select json_build_object(
      'people', coalesce((select json_agg(json_build_object('id', a.person, 'name', c.name, 'code', c.code,
            'opening', coalesce(a.opening, 0), 'issued', a.issued, 'reported', a.reported, 'returned', a.returned, 'closing', coalesce(a.closing, 0))
          order by coalesce(a.closing, 0) desc, c.name)
        from agg a join public.counterparties c on c.id = a.person
        where coalesce(a.opening, 0) <> 0 or a.issued <> 0 or a.reported <> 0 or a.returned <> 0 or coalesce(a.closing, 0) <> 0), '[]'::json),
      'docs', case when v_person is not null then coalesce((select json_agg(d order by d.at desc, d.id desc) from (
          select o.id, o.doc_no, o.op_at at, o.direction, o.kind, o.amount, k.name desk, o.purpose,
            case when o.kind = 'accountable' then coalesce((select sum(l.amount) from public.cash_advance_lines l where l.op_id = o.id and l.cancelled_at is null), 0) end advance_sum,
            case when o.kind = 'accountable' then (select json_agg(json_build_object('item_name', i.name_ru, 'amount', l.amount, 'note', l.note, 'at', l.report_at) order by l.id)
              from public.cash_advance_lines l join public.expense_items i on i.id = l.item_id where l.op_id = o.id and l.cancelled_at is null) end advance
          from public.cash_ops o join public.cash_desks k on k.id = o.desk_id
          where o.counterparty_id = v_person and o.kind in ('accountable', 'accountable_return') and o.cancelled_at is null and app_private.cash_ok(o.desk_id, o.company_id)
            and o.op_at >= t_from and o.op_at < t_to
          order by o.op_at desc limit 300) d), '[]'::json) end));
end $function$;

CREATE OR REPLACE FUNCTION app_private.report_gl(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_from date := coalesce(nullif(p->>'from', '')::date, date_trunc('month', now() at time zone 'Europe/Kyiv')::date);
  v_to date := coalesce(nullif(p->>'to', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  v_co uuid := nullif(p->>'company', '')::uuid; v_rows json;
begin
  if not app_private.acc_view('acc.ledger') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_to < v_from then raise exception using errcode = '22023', message = 'bad_period'; end if;
  with lines as (
    select g.d, g.dt, g.ct, g.amount from app_private.gl_lines g where (v_co is null or g.company_id = v_co) and ((select app_private.is_owner()) or g.company_id = any ((select app_private.my_companies())::uuid[])) and g.d <= v_to
  ), legs as (
    select d, dt code, amount dr, 0::numeric cr from lines union all select d, ct, 0, amount from lines
  ), leaf as (
    select g.code, coalesce(a.parent, g.code) top,
      sum(case when d < v_from then dr - cr else 0 end) op, sum(case when d >= v_from then dr else 0 end) td, sum(case when d >= v_from then cr else 0 end) tc
    from legs g left join public.gl_accounts a on a.code = g.code group by g.code, a.parent
  ), allr as (
    select code, top, false is_top, op, td, tc from leaf where code <> top
    union all
    select top, top, true, sum(op), sum(td), sum(tc) from leaf group by top
  )
  select json_agg(json_build_object('code', r.code, 'top', r.top, 'is_top', r.is_top, 'has_sub', exists (select 1 from leaf x where x.top = r.code and x.code <> x.top),
      'uk', a.name_uk, 'ru', a.name_ru, 'en', a.name_en,
      'od', greatest(r.op, 0), 'oc', greatest(-r.op, 0), 'td', r.td, 'tc', r.tc,
      'cd', greatest(r.op + r.td - r.tc, 0), 'cc', greatest(-(r.op + r.td - r.tc), 0))
    order by coalesce(ta.sort, 9999), r.is_top desc, coalesce(a.sort, 9999), r.code)
  into v_rows
  from allr r left join public.gl_accounts a on a.code = r.code left join public.gl_accounts ta on ta.code = r.top;
  return json_build_object('from', v_from, 'to', v_to, 'rows', coalesce(v_rows, '[]'::json),
    'companies', coalesce((select json_agg(json_build_object('id', c.id, 'name', c.name) order by c.name) from public.bank_companies c where c.active and app_private.co_ok(c.id)), '[]'::json));
end $function$;

CREATE OR REPLACE FUNCTION app_private.report_costs(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

CREATE OR REPLACE FUNCTION app_private.morning_brief()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_admin boolean;
  v_director boolean;
  v_sections text[];
  v_boss boolean;
  v_all boolean;
  v_bank boolean;
  v_cash boolean;
  v_pay boolean;
  v_reports boolean;
  v_crm boolean;
  v_shops boolean;
  v_today date := (now() at time zone 'Europe/Kyiv')::date;
  v_yesterday date := ((now() at time zone 'Europe/Kyiv')::date - 1);
  v_year int := extract(year from (now() at time zone 'Europe/Kyiv'))::int;

  v_bank_uah numeric := null;
  v_bank_accounts int := 0;
  v_bank_companies int := 0;
  v_other_cur jsonb := '[]'::jsonb;
  v_cash_uah numeric := null;
  v_cash_desks int := 0;

  v_y_in numeric := 0;
  v_y_out numeric := 0;
  v_y_ops int := 0;

  v_last_sync timestamptz := null;
  v_token_problems int := 0;
  v_ledger_at timestamptz := null;
  v_ledger_issues int := 0;

  v_spend_pending_n int := 0;
  v_spend_pending_sum numeric := 0;
  v_spend_approved_n int := 0;
  v_spend_approved_sum numeric := 0;
  v_users_pending_n int := 0;
  v_pw_resets_n int := 0;
  v_cash_unchecked_n int := 0;
  v_handovers_pending_n int := 0;
  v_recon_mismatch_n int := 0;
  v_tax_limits jsonb := '[]'::jsonb;
  v_tasks_my_n int := 0;
  v_fb_unread_n int := 0;
  v_crm_due_n int := 0;
begin
  if v_uid is null then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  select u.role, u.is_admin, u.is_director, u.sections
    into v_role, v_admin, v_director, v_sections
    from public.app_users u
   where u.user_id = v_uid and u.status = 'active';

  if v_role is null then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  v_boss := app_private.is_owner() or app_private.acc_edit('sys.users');
  v_all := app_private.is_owner();
  v_bank := app_private.acc_view('bank.journal');
  v_cash := app_private.acc_view_any(array['cash.journal','cash.book']);
  v_pay := app_private.acc_view('spend.all');
  v_reports := app_private.acc_view_any(array['acc.ledger','acc.reports']);
  v_crm := app_private.acc_view('sales.crm');
  v_shops := app_private.acc_view('sales.handover');

  if v_bank then
    with latest_bal as (
      select distinct on (c.account)
        c.company_id,
        coalesce(b.currency, 'UAH') as currency,
        coalesce((nullif(b.source_balanceout, ''))::numeric, 0) as bal,
        coalesce(b.source_state, 'a') as st
      from public.bank_connections c
      join public.bank_companies co on co.id = c.company_id and co.active
      left join public.bank_balances b on b.account = c.account
      order by c.account, b.period_end desc nulls last, b.fetched_at desc nulls last
    ),
    active_bal as (
      select * from latest_bal where st = 'a'
    )
    select
      round(coalesce(sum(bal) filter (where currency = 'UAH'), 0), 2),
      count(*)::int,
      count(distinct company_id)::int,
      coalesce(
        (select jsonb_agg(jsonb_build_object('cur', currency, 'amount', round(s, 2)) order by currency)
           from (select currency, sum(bal) as s from active_bal where currency <> 'UAH' group by currency having sum(bal) <> 0) x),
        '[]'::jsonb
      )
      into v_bank_uah, v_bank_accounts, v_bank_companies, v_other_cur
      from active_bal;

    select
      round(coalesce(sum(d.amount) filter (where d.direction = 'C' and coalesce(d.internal_kind, '') not in ('self', 'cash_own') and not d.refund), 0), 2),
      round(coalesce(sum(d.amount) filter (where d.direction = 'D' and coalesce(d.internal_kind, '') not in ('self', 'cash_own')), 0), 2),
      coalesce(sum(d.n) filter (where coalesce(d.internal_kind, '') not in ('self', 'cash_own')), 0)::int
      into v_y_in, v_y_out, v_y_ops
      from public.bank_daily d
     where d.day = v_yesterday;

    select s.last_finished_at into v_last_sync from bank_private.sync_state s where s.id = 1;

    select count(*)::int into v_token_problems
      from public.bank_companies c
     where c.active and c.token_status in ('нужен новый токен', 'нет токена');

    if v_reports then
      select max(l.run_at) into v_ledger_at from app_private.ledger_checks l;
      if v_ledger_at is not null then
        select count(*)::int into v_ledger_issues
          from app_private.ledger_checks l
         where l.run_at = v_ledger_at
           and (l.diffs > 0 or l.missing > 0 or l.gaps > 0 or l.duplicates > 0 or l.unposted > 0 or l.sync_issue or l.seq_issue);
      end if;
    end if;

    with inc as (
      select d.owner_tax_id as code, sum(d.amount) as v
        from public.bank_daily d
       where d.day between make_date(v_year, 1, 1) and v_today
         and d.direction = 'C'
         and coalesce(d.internal_kind, '') not in ('self', 'cash_own')
         and not d.refund
       group by 1
    ),
    lim as (
      select c.id, c.name, c.tax_group, l.limit_uah,
             round(coalesce(i.v, 0), 2) as ytd,
             round(100.0 * coalesce(i.v, 0) / l.limit_uah, 1) as pct,
             round(l.limit_uah - coalesce(i.v, 0), 2) as left_uah
        from public.bank_companies c
        join public.tax_limits l on l.year = v_year and l.grp = c.tax_group and l.limit_uah > 0
        left join inc i on i.code = c.tax_id
       where c.active
         and (100.0 * coalesce(i.v, 0) / l.limit_uah) >= 85.0
       order by pct desc, c.name
       limit 8
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', id, 'name', name, 'grp', tax_group, 'pct', pct, 'ytd', ytd, 'lim', limit_uah, 'left', left_uah
    )), '[]'::jsonb)
      into v_tax_limits
      from lim;

    select count(*)::int into v_recon_mismatch_n
      from public.reconciliation_acts a
     where not a.agreed and a.mismatch_count > 0;
  end if;

  if v_cash then
    select
      round(coalesce(sum(app_private.cash_balance(d.id)) filter (where coalesce(d.currency, 'UAH') = 'UAH'), 0), 2),
      count(*)::int
      into v_cash_uah, v_cash_desks
      from public.cash_desks d
     where d.active and app_private.desk_ok(d.id);

    select count(*)::int into v_cash_unchecked_n
      from public.cash_ops o
     where o.auto and o.checked_at is null and o.cancelled_at is null
       and app_private.desk_ok(o.desk_id);
  end if;

  if v_cash or v_shops then
    select count(*)::int into v_handovers_pending_n
      from public.cash_handovers h
     where h.cash_op_id is null and h.cancelled_at is null;
  end if;

  if v_pay then
    select
      count(*) filter (where status = 'pending')::int,
      round(coalesce(sum(amount) filter (where status = 'pending'), 0), 2),
      count(*) filter (where status = 'approved')::int,
      round(coalesce(sum(amount) filter (where status = 'approved'), 0), 2)
      into v_spend_pending_n, v_spend_pending_sum, v_spend_approved_n, v_spend_approved_sum
      from public.spend_requests
     where status in ('pending', 'approved');
  end if;

  if v_boss then
    select count(*)::int into v_users_pending_n from public.app_users where status = 'pending';
    select count(*)::int into v_pw_resets_n from public.password_reset_requests where status = 'pending';
  end if;

  if v_crm then
    select count(*)::int into v_crm_due_n
      from (
        select distinct on (e.cp) e.due
          from app_private.crm_events e
          join public.counterparties c on c.id = e.cp
         where c.kind in ('buyer', 'external')
         order by e.cp, e.id desc
      ) q
     where q.due <= v_today;
  end if;

  v_tasks_my_n := coalesce(app_private.task_my_open(), 0);
  v_fb_unread_n := coalesce(app_private.feedback_unread(), 0);

  return jsonb_build_object(
    'day', v_today,
    'yesterday', v_yesterday,
    'can', jsonb_build_object(
      'bank', v_bank, 'cash', v_cash, 'pay', v_pay,
      'reports', v_reports, 'boss', v_boss, 'crm', v_crm
    ),
    'liquidity', case when v_bank or v_cash then jsonb_build_object(
      'bank_uah', v_bank_uah,
      'bank_accounts', v_bank_accounts,
      'bank_companies', v_bank_companies,
      'cash_uah', v_cash_uah,
      'cash_desks', v_cash_desks,
      'total_uah', round(coalesce(v_bank_uah, 0) + coalesce(v_cash_uah, 0), 2),
      'other', v_other_cur
    ) else null end,
    'yesterday_flow', case when v_bank then jsonb_build_object(
      'in_uah', v_y_in,
      'out_uah', v_y_out,
      'ops', v_y_ops
    ) else null end,
    'health', case when v_bank then jsonb_build_object(
      'last_sync_at', v_last_sync,
      'token_problems', v_token_problems,
      'ledger_at', v_ledger_at,
      'ledger_issues', v_ledger_issues
    ) else null end,
    'attention', jsonb_build_object(
      'spend_pending_n', v_spend_pending_n,
      'spend_pending_sum', v_spend_pending_sum,
      'spend_approved_n', v_spend_approved_n,
      'spend_approved_sum', v_spend_approved_sum,
      'users_pending_n', v_users_pending_n,
      'pw_resets_n', v_pw_resets_n,
      'token_problems', v_token_problems,
      'ledger_issues', v_ledger_issues,
      'cash_unchecked_n', v_cash_unchecked_n,
      'handovers_pending_n', v_handovers_pending_n,
      'recon_mismatch_n', v_recon_mismatch_n,
      'tasks_my_n', v_tasks_my_n,
      'feedback_unread_n', v_fb_unread_n,
      'crm_due_n', v_crm_due_n,
      'tax_limits', v_tax_limits
    )
  );
end $function$;

CREATE OR REPLACE FUNCTION public.chat_ai_scope(p_room bigint, p_caller uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with r as (select * from public.chat_rooms where id = p_room),
  readers as (
    select u.* from public.app_users u, r
    where u.status = 'active' and (r.kind = 'all' or u.role = 'owner'
      or exists (select 1 from public.chat_members m where m.room_id = r.id and m.user_id = u.user_id))),
  secs as (
    select case when u.role = 'owner' then null else coalesce((select array_agg(distinct r2.section) from public.user_access x join public.access_areas r2 on r2.code = x.area
       where x.user_id = u.user_id and r2.section is not null and (x.can_view or x.can_edit)), '{}') end s from readers u)
  select json_build_object(
    'ok', exists (select 1 from r, public.app_users u where u.user_id = p_caller and u.status = 'active'
                    and (r.kind = 'all' or exists (select 1 from public.chat_members m where m.room_id = r.id and m.user_id = p_caller))),
    'kind', (select kind from r),
    'readers', (select count(*) from readers),
    'all_sections', not exists (select 1 from secs where s is not null),
    'sections', (select coalesce(json_agg(x), '[]'::json) from (
        select distinct unnest(s) x from secs where s is not null) z
        where not exists (select 1 from secs where s is not null and not (z.x = any(s)))))
$function$;

CREATE OR REPLACE FUNCTION public.app_chart_data(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  d0 date := (now() at time zone 'Europe/Kyiv')::date;
  per text := coalesce(p->>'period', '30d');
  f date; t date := d0;
  g text := p->>'group';
  src text := p->>'source';
  co text := nullif(p->>'company', '');
  dir text := coalesce(p->>'dir', 'out');
  n int := least(15, greatest(3, coalesce((p->>'top')::int, 10)));
  rows json;
begin
  if not app_private.chart_ok(p - 'id' - 'title' || jsonb_build_object('id','x00','title','x','type', coalesce(p->>'type','bar'))) then
    raise exception using errcode = '22023', message = 'bad_chart'; end if;
  if co is not null and co !~ '^\d{8,10}$' then co := null; end if;
  f := case per when 'today' then d0 when '7d' then d0 - 6 when '30d' then d0 - 29 when '90d' then d0 - 89
    when 'this_month' then date_trunc('month', d0)::date
    when 'last_month' then (date_trunc('month', d0) - interval '1 month')::date
    when 'this_year' then date_trunc('year', d0)::date
    when '12m' then (date_trunc('month', d0) - interval '11 months')::date else d0 - 29 end;
  if per = 'last_month' then t := (date_trunc('month', d0) - interval '1 day')::date; end if;
  if g is null then g := case when t - f <= 31 then 'day' when t - f <= 100 then 'week' else 'month' end; end if;

  if src = 'flow' then
    select json_agg(json_build_object('k', s.k, 'a', coalesce(x.a, 0), 'b', coalesce(x.b, 0)) order by s.k) into rows
      from (select distinct date_trunc(g, d)::date k from generate_series(f, t, interval '1 day') d) s
      left join (select date_trunc(g, o.op_date)::date k, sum(o.income) a, sum(o.expense) b
                   from public.site_daily o
                  where o.op_date between f and t and (co is null or o.company_code = co) group by 1) x on x.k = s.k;
  elsif src = 'counterparties' then
    select json_agg(json_build_object('k', k, 'a', a) order by a desc) into rows from (
      select coalesce(nullif(o.counterparty, ''), '—') k, sum(case when dir = 'in' then o.income else o.expense end) a
        from public.site_daily o
       where o.op_date between f and t and (co is null or o.company_code = co)
       group by 1 having sum(case when dir = 'in' then o.income else o.expense end) > 0
       order by 2 desc limit n) x;
  elsif src = 'companies' then
    select json_agg(json_build_object('k', k, 'a', a, 'b', b) order by a + b desc) into rows from (
      select coalesce(o.company, o.company_code, '—') k, sum(o.income) a, sum(o.expense) b
        from public.site_daily o where o.op_date between f and t group by 1) x;
  elsif src = 'balances' then
    select json_agg(json_build_object('k', k, 'a', a) order by a desc) into rows from (
      select coalesce(b.company, '—') k, sum(b.balance) a from public.site_balances b
       where b.currency = 'UAH' and (co is null or b.company_code = co) group by 1 having sum(b.balance) <> 0) x;
  elsif src = 'cash' then
    select json_agg(json_build_object('k', e->>'name', 'a', (e->>'balance')::numeric) order by (e->>'balance')::numeric desc) into rows
      from json_array_elements(coalesce(public.cash_desks_list(), '[]'::json)) e where coalesce((e->>'active')::boolean, true);
  elsif src = 'requests' then
    select json_agg(json_build_object('k', r.status, 'a', r.n, 'b', r.s) order by r.n desc) into rows from (
      select q.status, count(*)::int n, sum(q.amount) s from public.site_spend_requests q
       where q.created_at >= f::timestamp at time zone 'Europe/Kyiv' and q.created_at < (t + 1)::timestamp at time zone 'Europe/Kyiv'
       group by 1) r;
  elsif src = 'activity' then
    select json_agg(json_build_object('k', e->>'name', 'a', (e->>'minutes')::int, 'b', (e->>'changes')::int)) into rows
      from json_array_elements(public.app_activity_summary(jsonb_build_object('from', f, 'to', t))) e;
  end if;
  return json_build_object('from', f, 'to', t, 'group', g, 'rows', coalesce(rows, '[]'::json));
end $function$;

CREATE OR REPLACE FUNCTION public.app_chart_query(q jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '8s'
AS $function$
declare
  ds text := coalesce(nullif(q->>'dataset',''), 'ops');
  xk text := nullif(q->>'x','');
  sk text := nullif(q->>'split','');
  per text := coalesce(nullif(q->>'period',''), '30d');
  fl jsonb := coalesce(q->'filters', '{}'::jsonb);
  lang text := coalesce(nullif(q->>'lang',''), 'ru');
  today date := (now() at time zone 'Europe/Kyiv')::date;
  f date; t date; pf date; pt date;
  dims jsonb; meas jsonb; base text; addv text[];
  ms text[] := '{}'; m text; mexpr text[] := '{}';
  xexpr text; sexpr text; timed boolean := false; step text; tr text;
  topn int; srt text; cmp boolean := coalesce(q->>'compare','') in ('true','1','yes');
  sqltxt text; res json; rows_json json; rest_json json; series_json json; prev_json json;
  p_company text; p_compname text; p_cp text; p_cpcode text; p_q text; p_dir text; p_min numeric; p_status text; p_desk text; p_person text;
  p_internal text := coalesce(nullif(fl->>'internal',''), 'exclude');
  esc text;
  n_buckets int;
  v_bal numeric; v_week numeric; v_pend int; v_pend_sum numeric; v_avg numeric; v_start numeric; v_end numeric; v_inc numeric; v_exp numeric; v_int numeric;
begin
  if (q->>'from') ~ '^\d{4}-\d{2}-\d{2}$' and (q->>'to') ~ '^\d{4}-\d{2}-\d{2}$' then
    f := (q->>'from')::date; t := (q->>'to')::date; per := 'custom';
  else
    case per
      when 'today' then f := today; t := today;
      when 'yesterday' then f := today - 1; t := today - 1;
      when '7d' then f := today - 6; t := today;
      when '30d' then f := today - 29; t := today;
      when '90d' then f := today - 89; t := today;
      when 'this_week' then f := date_trunc('week', today)::date; t := today;
      when 'last_week' then f := date_trunc('week', today)::date - 7; t := date_trunc('week', today)::date - 1;
      when 'this_month' then f := date_trunc('month', today)::date; t := today;
      when 'last_month' then f := (date_trunc('month', today) - interval '1 month')::date; t := date_trunc('month', today)::date - 1;
      when 'this_quarter' then f := date_trunc('quarter', today)::date; t := today;
      when 'last_quarter' then f := (date_trunc('quarter', today) - interval '3 months')::date; t := date_trunc('quarter', today)::date - 1;
      when 'this_year' then f := date_trunc('year', today)::date; t := today;
      when 'last_year' then f := (date_trunc('year', today) - interval '1 year')::date; t := date_trunc('year', today)::date - 1;
      when '6m' then f := (date_trunc('month', today) - interval '5 months')::date; t := today;
      when '12m' then f := (date_trunc('month', today) - interval '11 months')::date; t := today;
      when 'all' then f := date '2020-01-01'; t := today;
      else raise exception 'bad period' using hint = 'period: today, yesterday, 7d, 30d, 90d, this_week, last_week, this_month, last_month, this_quarter, last_quarter, this_year, last_year, 6m, 12m, all, or from/to dates';
    end case;
  end if;
  if f > t or t - f > 4000 then raise exception 'bad dates'; end if;
  if per in ('this_month','last_month') then pf := (date_trunc('month', f) - interval '1 month')::date; pt := pf + (t - f);
    if pt >= f then pt := f - 1; end if;
  else pf := f - (t - f) - 1; pt := f - 1; end if;

  esc := replace(replace(replace(coalesce(fl->>'company',''), '\', '\\'), '%', '\%'), '_', '\_');
  if esc ~ '^\d{8,10}$' then p_company := esc; elsif esc <> '' then p_compname := '%' || left(esc, 80) || '%'; end if;
  esc := replace(replace(replace(coalesce(fl->>'counterparty',''), '\', '\\'), '%', '\%'), '_', '\_');
  if esc ~ '^\d{8,10}$' then p_cpcode := esc; elsif esc <> '' then p_cp := '%' || left(esc, 80) || '%'; end if;
  esc := replace(replace(replace(coalesce(fl->>'purpose',''), '\', '\\'), '%', '\%'), '_', '\_');
  if esc <> '' then p_q := '%' || left(esc, 80) || '%'; end if;
  p_dir := case fl->>'direction' when 'in' then 'in' when 'out' then 'out' end;
  if (fl->>'min_amount') ~ '^\d+(\.\d+)?$' then p_min := (fl->>'min_amount')::numeric; end if;
  p_status := case when fl->>'status' in ('draft','pending','approved','rejected','sent','paid','cancelled') then fl->>'status' end;
  esc := replace(replace(replace(coalesce(fl->>'desk',''), '\', '\\'), '%', '\%'), '_', '\_');
  if esc <> '' then p_desk := '%' || left(esc, 80) || '%'; end if;
  esc := replace(replace(replace(coalesce(fl->>'person',''), '\', '\\'), '%', '\%'), '_', '\_');
  if esc <> '' then p_person := '%' || left(esc, 80) || '%'; end if;
  if p_internal not in ('exclude','include','only') then p_internal := 'exclude'; end if;

  if ds = 'limits' then return public.app_tax_limits(null); end if;
  if ds = 'kpi' then
    select coalesce(sum(balance), 0) into v_bal from site_balances where currency = 'UAH';
    select coalesce(sum(income) - sum(expense), 0) into v_week from site_daily where op_date between today - 6 and today and currency = 'UAH' and internal_kind is null;
    select count(*), coalesce(sum(amount), 0) into v_pend, v_pend_sum from site_spend_requests where status = 'pending';
    return json_build_object('dataset','kpi','balance',v_bal,'week',v_week,'pending',v_pend,'pending_sum',v_pend_sum,'to',today,'from',today-6);
  end if;

  if ds = 'waterfall' then
    select coalesce(sum(p.opening), 0), coalesce(sum(p.closing), 0) into v_start, v_end
      from site_account_period(f, t) p join site_balances b on b.account = p.account and b.currency = 'UAH';
    with o as (
      select income, expense, internal_kind is not null as internal
      from site_daily where op_date between f and t and currency = 'UAH')
    select coalesce(sum(income) filter (where not internal), 0), coalesce(sum(expense) filter (where not internal), 0),
           coalesce(sum(income - expense) filter (where internal), 0)
      into v_inc, v_exp, v_int from o;
    with o as (
      select coalesce(nullif(counterparty,''),'—') k, expense from site_daily
      where op_date between f and t and currency = 'UAH' and expense > 0 and internal_kind is null),
    g as (select k, sum(expense) v from o group by 1 order by 2 desc limit 4)
    select json_agg(json_build_object('k', k, 'v', v) order by v desc) into rows_json from g;
    return json_build_object('dataset','waterfall','from',f,'to',t,'start',v_start,'income',v_inc,'expense',v_exp,
      'internal',v_int,'end',v_end,'top',coalesce(rows_json,'[]'::json));
  end if;

  if ds = 'forecast' then
    select coalesce(sum(balance), 0) into v_bal from site_balances where currency = 'UAH';
    select coalesce((sum(income) - sum(expense)) / 90.0, 0) into v_avg
      from site_daily where op_date between today - 90 and today - 1 and currency = 'UAH';
    with days as (select generate_series(today - 29, today, interval '1 day')::date d),
    net as (select op_date d, sum(income - expense) v from site_daily where op_date > today - 30 and currency = 'UAH' group by 1),
    past as (select d.d, v_bal - coalesce((select sum(v) from net where net.d > d.d), 0) b from days d),
    fut as (select (today + i) d, v_bal + v_avg * i b from generate_series(1, 30) i)
    select json_agg(json_build_object('k', to_char(d,'YYYY-MM-DD'), 'b', round(b, 2), 'f', d > today) order by d)
      into rows_json from (select * from past union all select * from fut) z;
    return json_build_object('dataset','forecast','balance',v_bal,'avg',round(v_avg,2),'end',round(v_bal + v_avg*30,2),'today',today,'rows',rows_json);
  end if;

  if ds = 'ops' and p_q is null and p_min is null then
    base := $b$select op_date d, company, company_code, coalesce(nullif(account_name,''), account) account,
        coalesce(nullif(counterparty,''),'—') counterparty, case direction when 'C' then 'in' else 'out' end direction,
        income, expense, amount_uah amount, n, max_amount mx,
        case when internal_kind is not null then 'yes' else 'no' end internal
      from site_daily
      where op_date between $1 and $2 and currency = 'UAH'
        and ($3::text is null or company_code = $3) and ($4::text is null or company ilike $4)
        and ($5::text is null or counterparty ilike $5 or coalesce(counterparty_code,'') = $5) and ($6::text is null or counterparty_code = $6)
        and ($7::text is null or $9::numeric is null)
        and ($8::text is null or direction = case $8 when 'in' then 'C' else 'D' end)
        and ($14::text = 'include' or (($14::text = 'only') = (internal_kind is not null)))$b$;
    dims := '{"company":"company","account":"account","counterparty":"counterparty","direction":"direction","internal":"internal"}';
    meas := '{"income":"sum(income)","expense":"sum(expense)","net":"sum(income) - sum(expense)","count":"sum(n)::numeric","avg":"round(sum(amount) / nullif(sum(n), 0), 2)","max":"max(mx)"}';
    addv := '{income,expense,net,count}';
  elsif ds = 'ops' then
    base := $b$select op_date d, company, company_code, coalesce(nullif(account_name,''), account) account,
        coalesce(nullif(counterparty,''),'—') counterparty, case direction when 'C' then 'in' else 'out' end direction,
        income, expense, amount_uah amount,
        case when internal_kind is not null then 'yes' else 'no' end internal
      from site_operations_x
      where op_date between $1 and $2 and currency = 'UAH'
        and ($3::text is null or company_code = $3) and ($4::text is null or company ilike $4)
        and ($5::text is null or counterparty ilike $5 or coalesce(counterparty_code,'') = $5) and ($6::text is null or counterparty_code = $6)
        and ($7::text is null or purpose ilike $7)
        and ($8::text is null or direction = case $8 when 'in' then 'C' else 'D' end)
        and ($9::numeric is null or amount_uah >= $9)
        and ($14::text = 'include' or (($14::text = 'only') = (internal_kind is not null)))$b$;
    dims := '{"company":"company","account":"account","counterparty":"counterparty","direction":"direction","internal":"internal"}';
    meas := '{"income":"sum(income)","expense":"sum(expense)","net":"sum(income) - sum(expense)","count":"count(*)::numeric","avg":"round(avg(amount), 2)","max":"max(amount)"}';
    addv := '{income,expense,net,count}';
  elsif ds = 'cash' then
    base := $b$select (o.op_at at time zone 'Europe/Kyiv')::date d, k.name desk, coalesce(nullif(o.counterparty_name,''),'—') counterparty,
        o.direction, coalesce(o.entered_by_name,'—') person,
        case when o.direction = 'in' then o.amount else 0 end income, case when o.direction = 'out' then o.amount else 0 end expense, o.amount
      from cash_ops o join cash_desks k on k.id = o.desk_id
      where o.cancelled_at is null and (o.op_at at time zone 'Europe/Kyiv')::date between $1 and $2
        and ($5::text is null or o.counterparty_name ilike $5) and ($7::text is null or o.purpose ilike $7)
        and ($8::text is null or o.direction = $8) and ($9::numeric is null or o.amount >= $9)
        and ($11::text is null or k.name ilike $11) and ($12::text is null or o.entered_by_name ilike $12)$b$;
    dims := '{"desk":"desk","counterparty":"counterparty","direction":"direction","person":"person"}';
    meas := '{"income":"sum(income)","expense":"sum(expense)","net":"sum(income) - sum(expense)","count":"count(*)::numeric","avg":"round(avg(amount), 2)","max":"max(amount)"}';
    addv := '{income,expense,net,count}';
  elsif ds = 'requests' then
    base := $b$select (r.created_at at time zone 'Europe/Kyiv')::date d, r.status, coalesce(nullif(r.recipient_name,''),'—') recipient,
        coalesce(r.created_by_name,'—') person,
        coalesce(case $13 when 'uk' then e.name_uk when 'en' then e.name_en end, e.name_ru, '—') item,
        case when r.urgent then 'yes' else 'no' end urgent, r.amount
      from site_spend_requests r left join expense_items e on e.id = r.expense_item_id
      where (r.created_at at time zone 'Europe/Kyiv')::date between $1 and $2
        and ($5::text is null or r.recipient_name ilike $5 or coalesce(r.recipient_code,'') = $5) and ($7::text is null or r.purpose ilike $7)
        and ($9::numeric is null or r.amount >= $9) and ($10::text is null or r.status = $10)
        and ($12::text is null or r.created_by_name ilike $12)$b$;
    dims := '{"status":"status","recipient":"recipient","person":"person","item":"item","urgent":"urgent"}';
    meas := '{"amount":"sum(amount)","count":"count(*)::numeric","avg":"round(avg(amount), 2)","max":"max(amount)"}';
    addv := '{amount,count}';
  elsif ds = 'balances' then
    base := $b$select company, coalesce(nullif(account_name,''), account) account, balance from site_balances
      where currency = 'UAH' and ($3::text is null or company_code = $3) and ($4::text is null or company ilike $4)$b$;
    dims := '{"company":"company","account":"account"}';
    meas := '{"balance":"sum(balance)","count":"count(*)::numeric"}';
    addv := '{balance,count}';
  else
    raise exception 'bad dataset' using hint = 'dataset: ops, cash, requests, balances, kpi, waterfall, forecast';
  end if;
  if ds <> 'balances' then
    dims := dims || '{"day":"d","week":"date_trunc(''week'', d)::date","month":"date_trunc(''month'', d)::date","quarter":"date_trunc(''quarter'', d)::date","year":"date_trunc(''year'', d)::date","weekday":"extract(isodow from d)::int::text"}';
  end if;

  if jsonb_typeof(q->'measures') = 'array' then
    select coalesce(array_agg(x), '{}') into ms from (select jsonb_array_elements_text(q->'measures') x limit 3) z;
  end if;
  if cardinality(ms) = 0 then
    ms := array[case ds when 'requests' then 'amount' when 'balances' then 'balance' else 'expense' end];
  end if;
  foreach m in array ms loop
    if not meas ? m then raise exception 'bad measure %', m using hint = 'measures for ' || ds || ': ' || (select string_agg(k, ', ') from jsonb_object_keys(meas) k); end if;
    mexpr := mexpr || (meas->>m);
  end loop;

  if xk is null then
    sqltxt := format('with b as (%s) select json_build_array(%s) from b', base,
      (select string_agg(format('coalesce(%s, 0)', e), ', ') from unnest(mexpr) e));
    execute sqltxt into res using f, t, p_company, p_compname, p_cp, p_cpcode, p_q, p_dir, p_min, p_status, p_desk, p_person, lang, p_internal;
    return json_build_object('dataset',ds,'x',null,'measures',ms,'from',f,'to',t,'rows',json_build_array(json_build_object('k',null,'v',res)));
  end if;

  if not dims ? xk then raise exception 'bad x %', xk using hint = 'x for ' || ds || ': ' || (select string_agg(k, ', ') from jsonb_object_keys(dims) k); end if;
  xexpr := dims->>xk;
  timed := xk in ('day','week','month','quarter','year');
  topn := least(greatest(coalesce(case when (q->>'top') ~ '^\d{1,4}$' then (q->>'top')::int end, case when timed then 1000 else 10 end), 1), case when timed then 1000 else 50 end);
  srt := coalesce(nullif(q->>'sort',''), case when timed or xk = 'weekday' then 'key' else 'desc' end);
  if srt not in ('key','desc','asc') then srt := 'desc'; end if;

  if timed then
    step := case xk when 'day' then '1 day' when 'week' then '1 week' when 'month' then '1 month' when 'quarter' then '3 months' else '1 year' end;
    tr := case xk when 'day' then 'day' else xk end;
    n_buckets := case xk when 'day' then t - f + 1 when 'week' then (t - f) / 7 + 2 when 'month' then (t - f) / 28 + 2 else 60 end;
    if n_buckets > 400 then raise exception 'too many points' using hint = 'use week or month for a long period'; end if;
  end if;

  if sk is not null then
    if cardinality(ms) > 1 then raise exception 'split takes one measure'; end if;
    if not dims ? sk or sk in ('day','week','month','quarter','year') or sk = xk then raise exception 'bad split %', sk; end if;
    if not ms[1] = any(addv) then raise exception 'split needs a measure that adds up'; end if;
    sexpr := dims->>sk;
    sqltxt := format($s$
      with b as (%1$s),
      g as (select %2$s k, %3$s s, %4$s v from b group by 1, 2),
      ts as (select s from g group by s order by sum(v) desc nulls last limit 6),
      g2 as (select k, case when s in (select s from ts) then s else '__other' end s, sum(v) v from g group by 1, 2),
      xs as (select k from g2 group by k order by %5$s limit %6$s)
      select json_build_object(
        'rows', (select json_agg(json_build_object('k', %7$s, 's', s, 'v', json_build_array(v)) order by k, s) from g2 where k in (select k from xs)),
        'series', (select json_agg(s) from (select s from g2 group by s order by s = '__other', sum(v) desc) z),
        'rest', (select json_build_object('n', count(distinct k)) from g2 where k not in (select k from xs) having count(*) > 0))$s$,
      base, xexpr, sexpr, mexpr[1],
      case when timed or srt = 'key' then 'k' when srt = 'asc' then 'sum(v) asc nulls last' else 'sum(v) desc nulls last' end,
      topn, case when timed then 'to_char(k, ''YYYY-MM-DD'')' else 'k' end);
  elsif timed then
    sqltxt := format($s$
      with b as (%1$s),
      g as (select %2$s k, %3$s from b group by 1),
      s as (select generate_series(date_trunc(%4$L, $1::date), $2::date, %5$L::interval)::date k)
      select json_build_object('rows', (select json_agg(json_build_object('k', to_char(s.k, 'YYYY-MM-DD'), 'v', json_build_array(%6$s)) order by s.k) from s left join g on g.k = s.k))$s$,
      base, xexpr,
      (select string_agg(format('%s m%s', e, i), ', ') from unnest(mexpr) with ordinality u(e, i)),
      tr, step,
      (select string_agg(format('coalesce(g.m%s, 0)', i), ', ') from generate_series(1, cardinality(mexpr)) i));
  else
    sqltxt := format($s$
      with b as (%1$s),
      g as (select %2$s k, %3$s from b group by 1),
      r as (select g.*, row_number() over (order by %4$s) rn from g)
      select json_build_object(
        'rows', (select json_agg(json_build_object('k', k, 'v', json_build_array(%5$s)) order by rn) from r where rn <= %6$s),
        'rest', (select json_build_object('n', count(*), 'v', json_build_array(%7$s)) from r where rn > %6$s having count(*) > 0))$s$,
      base, xexpr,
      (select string_agg(format('%s m%s', e, i), ', ') from unnest(mexpr) with ordinality u(e, i)),
      case srt when 'key' then 'k' when 'asc' then 'm1 asc nulls last' else 'm1 desc nulls last' end,
      (select string_agg(format('m%s', i), ', ') from generate_series(1, cardinality(mexpr)) i),
      topn,
      (select string_agg(case when ms[i] = any(addv) then format('sum(m%s)', i) else 'null' end, ', ') from generate_series(1, cardinality(mexpr)) i));
  end if;
  execute sqltxt into res using f, t, p_company, p_compname, p_cp, p_cpcode, p_q, p_dir, p_min, p_status, p_desk, p_person, lang, p_internal;

  if cmp and sk is null and not timed and ds <> 'balances' then
    sqltxt := format('with b as (%s) select json_object_agg(k, v) from (select %s k, %s v from b group by 1) z', base, xexpr, mexpr[1]);
    execute sqltxt into prev_json using pf, pt, p_company, p_compname, p_cp, p_cpcode, p_q, p_dir, p_min, p_status, p_desk, p_person, lang, p_internal;
    select json_object_agg(key, value) into prev_json from json_each(prev_json)
      where key in (select r->>'k' from json_array_elements(res->'rows') r);
  end if;

  return json_build_object('dataset', ds, 'x', xk, 'split', sk, 'time', timed, 'measures', ms, 'from', f, 'to', t,
    'internal', case when ds = 'ops' then p_internal end,
    'rows', coalesce(res->'rows', '[]'::json), 'rest', res->'rest', 'series', res->'series',
    'prev', case when prev_json is not null then json_build_object('from', pf, 'to', pt, 'v', prev_json) end);
end
$function$;

CREATE OR REPLACE FUNCTION app_private.crm_clients(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 uid uuid:=auth.uid(); cp_id bigint; last_id bigint; new_id bigint;
 action text:=coalesce(p->>'action','list');
 begin
 if uid is null or not app_private.acc_view('sales.crm') then raise exception 'not_allowed' using errcode='42501';end if;
 if action='count' then
 return (select to_jsonb(count(*)) from (select distinct on(e.cp) e.due from app_private.crm_events e join public.counterparties c on c.id=e.cp where c.kind in ('buyer','external') order by e.cp,e.id desc) q where due<=(now() at time zone 'Europe/Kyiv')::date);
 end if;
 if action='list' then
 return (with paid as (select t.counterparty_id cp,max(app_private.dmy(t.source_dat_od)) paid_on,count(*) payments,sum(t.amount_uah) received
 from public.bank_transactions t where t.direction='C' group by t.counterparty_id)
 select coalesce(jsonb_agg(to_jsonb(q) order by q.paid_on desc nulls last,q.id),'[]'::jsonb) from (
 select c.id,c.name,c.code,c.kind,b.paid_on,b.payments,b.received,e.id rev,e.contact,e.phone,e.next_step,e.due
 from public.counterparties c left join paid b on b.cp=c.id left join lateral
 (select * from app_private.crm_events z where z.cp=c.id order by id desc limit 1)e on true
 where c.kind in ('buyer','external')) q);
 end if;
 cp_id:=(p->>'id')::bigint;
 if not exists(select from public.counterparties c where c.id=cp_id and c.kind in ('buyer','external')) then raise exception 'not_found';end if;
 if action='history' then
 return (select coalesce(jsonb_agg(to_jsonb(h) order by h.id desc),'[]'::jsonb) from (select id,created_at,contact,phone,note,next_step,due from app_private.crm_events where cp=cp_id order by id desc limit 100) h);
 end if;
 if action<>'save' or not app_private.is_owner() then raise exception 'read_only' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended('adonai.crm.'||cp_id,0));
 select max(id) into last_id from app_private.crm_events where cp=cp_id;
 if last_id is distinct from (p->>'rev')::bigint then raise exception 'crm_changed';end if;
 if coalesce(btrim(p->>'note'),'')='' then raise exception 'empty_note';end if;
 insert into app_private.crm_events(cp,author,contact,phone,note,next_step,due)
 values(cp_id,uid,btrim(coalesce(p->>'contact','')),btrim(coalesce(p->>'phone','')),btrim(p->>'note'),btrim(coalesce(p->>'next_step','')),nullif(p->>'due','')::date) returning id into new_id;
 return to_jsonb(new_id);
 end $function$;

CREATE OR REPLACE FUNCTION app_private.milk_camera(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 u uuid:=auth.uid(); a text:=p->>'action'; s app_private.milk_shot; target uuid:=(p->>'id')::uuid; boss boolean:=app_private.is_owner(); viewer boolean:=boss or app_private.acc_view('milk.lab'); ts timestamptz:=clock_timestamp(); m jsonb; r bigint;
begin
 if u is null then raise exception 'not_allowed' using errcode='42501';end if;
 if a='access' then return to_jsonb(app_private.milk_can_shoot());end if;
 if a='people' and boss then
 return (select coalesce(jsonb_agg(jsonb_build_object('id',x.user_id,'name',coalesce(nullif(x.full_name,''),x.email),'enabled',coalesce(l.enabled,false))),'[]') from public.app_users x left join app_private.milk_labs l on l.uid=x.user_id where x.status='active' and x.role is distinct from 'owner' and not coalesce(x.is_director,false));end if;
 if a='grant' and boss then
 if not exists(select from public.app_users x where x.user_id=target and x.status='active' and x.role is distinct from 'owner' and not coalesce(x.is_director,false)) then raise exception 'bad_user';end if;
 insert into app_private.milk_labs(uid,enabled) values(target,(p->>'enabled')::boolean) on conflict(uid) do update set enabled=excluded.enabled,changed_at=now();return 'true';end if;
 if a='begin' and app_private.milk_can_shoot() then
 if coalesce(length(btrim(p->>'doc')),0) not between 1 and 100 or coalesce(length(btrim(p->>'who')),0) not between 1 and 180 then raise exception 'invalid_input';end if;
 perform pg_advisory_xact_lock(hashtextextended('shot.'||u,0));
 if (select count(*) from app_private.milk_shot where uid=u and started>ts-interval '10 minutes')>=20 then raise exception 'slow_down';end if;
 insert into app_private.milk_shot(uid,doc,who,fat,kg,code) values(u,btrim(p->>'doc'),btrim(p->>'who'),(p->>'fat')::numeric,(p->>'kg')::numeric,upper(left(gen_random_uuid()::text,5))) returning * into s;
 return jsonb_build_object('id',s.id,'code',s.code,'path',u::text||'/'||s.id::text||'.jpg','day',(ts at time zone 'Europe/Kyiv')::date);end if;
 if a='finish' and app_private.milk_can_shoot() then
 select * into s from app_private.milk_shot where id=target and uid=u for update;
 if not found or s.taken is not null or ts-s.started>interval '3 minutes' or (s.started at time zone 'Europe/Kyiv')::date<>(ts at time zone 'Europe/Kyiv')::date then raise exception 'expired';end if;
 select metadata into m from storage.objects where bucket_id='milk-evidence' and name=u::text||'/'||target::text||'.jpg' and created_at>=s.started;
 if not found or (m->>'mimetype') is distinct from 'image/jpeg' or coalesce((m->>'size')::int,0) not between 1024 and 650000 or coalesce(p->>'hash','') !~ '^[a-f0-9]{64}$' then raise exception 'bad_image';end if;
 if m->>'eTag' is not null and exists(select from storage.objects z join app_private.milk_shot x on z.name=x.uid::text||'/'||x.id::text||'.jpg' where z.bucket_id='milk-evidence' and x.taken is not null and z.metadata->>'eTag'=m->>'eTag') then raise exception 'repeat_photo';end if;
 update app_private.milk_shot set taken=ts,digest=p->>'hash' where id=target;
 return 'true'; end if;
 if a='review' and boss then
 update app_private.milk_shot set checked=ts,reviewer=u,verdict=(p->>'ok')::boolean where id=target and taken is not null and receipt is null and verdict is null and p->>'ok' in ('true','false');
 if not found then raise exception 'changed';end if;return 'true';end if;
 if a='list' and viewer then
 return (select coalesce(jsonb_agg(to_jsonb(q) order by q.taken desc),'[]') from (
 select x.id,x.doc,x.who,x.fat,x.kg,x.code,x.taken,(x.taken at time zone 'Europe/Kyiv')::date as day,x.verdict,x.receipt,x.uid::text||'/'||x.id::text||'.jpg' path,w.full_name author
 from app_private.milk_shot x left join public.app_users w on w.user_id=x.uid where x.taken is not null and (target is null or x.id=target) and (p->>'receipt' is null or x.receipt=(p->>'receipt')::bigint)
 order by x.taken desc limit 50 offset greatest(0,(p->>'offset')::int)) q);end if;
 if a='receive' and boss then
 select * into s from app_private.milk_shot where id=target and verdict is true for update;
 if not found then raise exception 'unverified';end if;
 if s.receipt is not null then return to_jsonb(s.receipt);end if;
 r:=app_private.milk_register(jsonb_build_object('action','save','day',(s.taken at time zone 'Europe/Kyiv')::date,'tab',0,'token',s.id,'doc',s.doc,'confirm',p->>'confirm','fields',(p->'fields')||jsonb_build_object('fat',s.fat,'kg',s.kg,'who',s.who)))::bigint;
 update app_private.milk_shot set receipt=r where id=target;return to_jsonb(r);
 end if;
 raise exception 'not_allowed' using errcode='42501';
end $function$;

CREATE OR REPLACE FUNCTION app_private.gl_rule_set(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not app_private.acc_edit('acc.rules') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from public.gl_accounts a where a.code = p->>'acc') then raise exception 'bad_acc' using errcode = 'P0001'; end if;
  update public.gl_rules set acc = p->>'acc', updated_at = now(), updated_by = app_private.my_name() where key = p->>'key';
  if not found then raise exception 'bad_key' using errcode = 'P0001'; end if;
  return app_private.gl_rules_get();
end $function$;

CREATE OR REPLACE FUNCTION app_private.gl_seq_restore(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app_private', 'pg_temp'
AS $function$
declare v_from date := nullif(p->>'from', '')::date;
begin
  if not app_private.acc_edit('acc.rules') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if (select pos from app_private.gl_state) is not null then raise exception 'seq_busy' using errcode = 'P0001'; end if;
  update app_private.gl_state set pos = '00000000-0000-0000-0000-000000000000', run_from = v_from, run_by = app_private.my_name();
  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, new_data)
  values (auth.uid(), app_private.my_name(), 'system', null, 'gl', 'seq_start', jsonb_build_object('from', to_char(v_from, 'DD.MM.YYYY')));
  return app_private.gl_seq_status();
end $function$;

CREATE OR REPLACE FUNCTION app_private.gl_seq_status()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app_private', 'pg_temp'
AS $function$
  select jsonb_build_object(
    'broken_from', s.seq_from, 'running', s.pos is not null, 'run_from', s.run_from, 'run_by', s.run_by,
    'can', app_private.acc_view('acc.rules'))
  from app_private.gl_state s;
$function$;

CREATE OR REPLACE FUNCTION app_private.sec_nightly(p_github boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare items jsonb := '[]'; x text; g jsonb; ok boolean; bad boolean := false; n int; prev jsonb;
begin
  select string_agg(c.relname, ', ' order by c.relname) into x from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity;
  items := items || jsonb_build_object('k', 'rls', 'name', 'Все таблицы защищены входом', 'ok', x is null, 'note', coalesce('без защиты: ' || x, 'без входа строки не видны'));
  select string_agg(c.relname, ', ' order by c.relname) into x from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f')
     and (has_table_privilege('anon', c.oid, 'SELECT') or has_table_privilege('anon', c.oid, 'INSERT')
       or has_table_privilege('anon', c.oid, 'UPDATE') or has_table_privilege('anon', c.oid, 'DELETE'));
  items := items || jsonb_build_object('k', 'anon_tables', 'name', 'Без входа таблицы не открываются', 'ok', x is null, 'note', coalesce('открыто без входа: ' || x, 'ни одной'));
  select string_agg(p.proname, ', ' order by p.proname) into x from pg_proc p
   where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'EXECUTE');
  items := items || jsonb_build_object('k', 'anon_fn', 'name', 'Без входа функции не запускаются', 'ok', x is null, 'note', coalesce('доступны без входа: ' || x, 'ни одной'));
  select string_agg(n2.nspname, ', ') into x from pg_namespace n2
   where n2.nspname in ('app_private', 'bank_private', 'adonai_dev', 'vault') and has_schema_privilege('anon', n2.oid, 'USAGE');
  items := items || jsonb_build_object('k', 'anon_schema', 'name', 'Закрытые части базы закрыты', 'ok', x is null, 'note', coalesce('открыто: ' || x, 'закрыты'));
  select string_agg(id, ', ') into x from storage.buckets where public;
  items := items || jsonb_build_object('k', 'buckets', 'name', 'Файлы закрыты', 'ok', x is null, 'note', coalesce('открыты всем: ' || x, (select count(*) from storage.buckets) || ' хранилищ, все закрыты'));
  select count(*) into n from public.app_users where created_at > now() - interval '1 day';
  items := items || jsonb_build_object('k', 'new_users', 'name', 'Новые пользователи за сутки', 'ok', n = 0, 'level', 'yellow',
    'note', case when n = 0 then 'нет' else n || ': ' || (select string_agg(coalesce(nullif(full_name, ''), email), ', ') from public.app_users where created_at > now() - interval '1 day') end);
  select string_agg(coalesce(nullif(full_name, ''), email) || case when role = 'owner' then ' (владелец)' else ' (админ)' end, ', ' order by role desc, full_name) into x
    from public.app_users where status = 'active' and (role = 'owner' or is_admin or exists (select 1 from public.user_access a where a.user_id = app_users.user_id and a.area = 'sys.users' and a.can_edit));
  prev := (select val from app_private.sec_state where key = 'bosses');
  ok := prev is null or prev = to_jsonb(coalesce(x, ''));
  items := items || jsonb_build_object('k', 'bosses', 'name', 'Владелец и администраторы', 'ok', ok, 'note', coalesce(x, 'нет') || case when ok then '' else ' — список изменился' end);
  insert into app_private.sec_state (key, val, at) values ('bosses', to_jsonb(coalesce(x, '')), now())
    on conflict (key) do update set val = excluded.val, at = now();
  select count(*) into n from auth.users a where not exists (select 1 from public.app_users u where u.user_id = a.id);
  items := items || jsonb_build_object('k', 'orphans', 'name', 'Нет входов без карточки пользователя', 'ok', n = 0, 'note', case when n = 0 then 'все входы в списке «Пользователи»' else n || ' входов без карточки' end);
  select string_agg(jobname, ', ') into x from cron.job where jobname like 'adonai-%' and not active;
  items := items || jsonb_build_object('k', 'jobs', 'name', 'Расписания работают', 'ok', x is null, 'level', 'yellow', 'note', coalesce('выключены: ' || x, 'все включены'));
  if p_github then
    g := app_private.sec_github_scan();
    items := items || jsonb_build_object('k', 'github', 'name', 'В коде на GitHub нет ключей и паролей', 'ok', g->'ok',
      'note', case when jsonb_typeof(g->'ok') is distinct from 'boolean' then coalesce(g->>'note', 'не проверено')
                   when (g->>'ok')::boolean then 'проверено файлов: ' || (g->>'files')
                   else 'найдено: ' || (select string_agg(v, '; ') from jsonb_array_elements_text(g->'found') v) end);
  end if;
  select bool_or(coalesce(i->>'level', 'red') = 'red' and jsonb_typeof(i->'ok') = 'boolean' and not (i->>'ok')::boolean) into bad from jsonb_array_elements(items) i;
  insert into app_private.sec_checks (ok, items) values (not coalesce(bad, false), items);
  delete from app_private.sec_checks where at < now() - interval '120 days';
  if coalesce(bad, false) then
    perform app_private.sec_alert('night_check', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD'), 'red', 'Ночная проверка нашла проблему',
      (select string_agg(i->>'name' || ': ' || (i->>'note'), '; ') from jsonb_array_elements(items) i
        where coalesce(i->>'level', 'red') = 'red' and jsonb_typeof(i->'ok') = 'boolean' and not (i->>'ok')::boolean));
  end if;
  return jsonb_build_object('ok', not coalesce(bad, false), 'items', items);
end $function$;

CREATE OR REPLACE FUNCTION app_private.cash_bank_info()
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r record;
begin
  if not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  for r in select id from public.cash_ops where bank_tx_id is null and cancelled_at is null and kind in ('from_bank', 'to_bank') and company_id is not null
             and op_at >= app_private.cash_bank_from()::timestamp at time zone 'Europe/Kyiv' loop
    perform app_private.cash_bank_match(r.id);
  end loop;
  return json_build_object(
    'accounts', coalesce((select json_agg(json_build_object('account', b.account, 'company_id', b.company_id, 'name', b.name) order by b.account)
                 from public.bank_connections b where b.company_id is not null and b.account is not null and app_private.co_ok(b.company_id)), '[]'::json),
    'pending', coalesce((select json_agg(json_build_object('id', t.id, 'at', app_private.bank_tx_at(t), 'kind', app_private.bank_cash_kind(t),
                   'company_id', c.id, 'company', c.name, 'account', t.account, 'currency', coalesce(t.currency, 'UAH'), 'amount', t.amount,
                   'doc', t.source_num_doc, 'purpose', left(t.source_osnd, 160), 'who', t.source_aut_cntr_nam) order by app_private.bank_tx_at(t) desc)
                 from public.bank_transactions t join public.bank_companies c on c.tax_id = t.owner_tax_id
                 where app_private.dmy(t.source_dat_od) >= app_private.cash_bank_from() and app_private.bank_cash_kind(t) is not null and app_private.co_ok(c.id)
                   and not exists (select 1 from public.cash_ops x where x.bank_tx_id = t.id and x.cancelled_at is null)), '[]'::json));
end $function$;

CREATE OR REPLACE FUNCTION app_private.cp_set_main(p_cp bigint, p_iban text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_iban text := app_private.cp_iban_norm(p_iban);
begin
  if not app_private.acc_edit('ref.cps') then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if v_iban is not null and v_iban !~ '^(UA[0-9]{27}|[0-9]{14,})$' then
    v_iban := (select min(a.iban) from public.counterparty_accounts a where a.counterparty_id = p_cp
                and right(a.iban, 4) = right(regexp_replace(p_iban, '[^0-9]', '', 'g'), 4) having count(*) = 1);
    if v_iban is null then raise exception using errcode = '22023', message = 'not_found'; end if;
  end if;
  if v_iban is not null and not exists (select 1 from public.counterparty_accounts where counterparty_id = p_cp and iban = v_iban) then
    raise exception using errcode = '22023', message = 'not_found';
  end if;
  update public.counterparty_accounts set main_manual = false where counterparty_id = p_cp and main_manual and iban is distinct from v_iban;
  if v_iban is not null then
    update public.counterparty_accounts set main_manual = true where counterparty_id = p_cp and iban = v_iban and not main_manual;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.staff_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not app_private.acc_view('ref.staff') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return jsonb_build_object(
    'staff', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'full_name', e.full_name, 'position', e.position, 'dept', e.dept, 'company_id', e.company_id,
        'counterparty_id', e.counterparty_id, 'hired_on', e.hired_on, 'fired_on', e.fired_on, 'note', e.note, 'esv_no_min', e.esv_no_min, 'is_fop', e.is_fop,
        'tax_id', e.tax_id, 'iban', e.iban, 'contract_no', e.contract_no, 'contract_on', e.contract_on, 'card_net', e.card_net,
        'onec', coalesce((select jsonb_agg(o.code order by o.code) from public.onec_persons o where e.person_id is not null and o.person_id = e.person_id and not o.is_group), '[]'::jsonb),
        'rate', app_private.emp_rate(e.id, current_date),
        'rates', coalesce((select jsonb_agg(jsonb_build_object('from', r.from_month, 'rate', r.rate) order by r.from_month desc)
                           from public.employee_rates r where r.employee_id = e.id), '[]'::jsonb))
      order by (e.fired_on is not null and e.fired_on < current_date), e.sort, e.full_name) from public.employees e where app_private.emp_ok(e.id)), '[]'::jsonb),
    'companies', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.name) from public.bank_companies c where c.active), '[]'::jsonb),
    'min_hour', (select r.mzp_hour from public.payroll_rules r where r.valid_from <= current_date order by r.valid_from desc limit 1));
end $function$;

CREATE OR REPLACE FUNCTION public.timesheet_month(p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m0 date := date_trunc('month', p_month)::date; m1 date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
begin
  if not app_private.acc_view('salary.sheet') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return jsonb_build_object('month', m0, 'days', extract(day from m1)::int,
    'status', coalesce((select s.status from public.payroll_sheets s where s.month = m0), 'draft'),
    'staff', coalesce((select jsonb_agg(x order by x->>'sort_key') from (
      select jsonb_build_object('id', e.id, 'full_name', e.full_name, 'position', e.position, 'company_id', e.company_id,
        'sort_key', lpad(e.sort::text, 6, '0') || e.full_name,
        'rate', app_private.emp_rate(e.id, m0),
        'cells', coalesce((select jsonb_object_agg(extract(day from t.day)::int, jsonb_build_array(t.hours, t.night))
                  from public.timesheet t where t.employee_id = e.id and t.day between m0 and m1), '{}'::jsonb),
        'hours', coalesce((select sum(t.hours) from public.timesheet t where t.employee_id = e.id and t.day between m0 and m1), 0),
        'night', coalesce((select sum(t.night) from public.timesheet t where t.employee_id = e.id and t.day between m0 and m1), 0)) x
      from public.employees e
      where app_private.emp_ok(e.id) and (e.in_timesheet and (e.hired_on is null or e.hired_on <= m1) and (e.fired_on is null or e.fired_on >= m0)
         or exists (select 1 from public.timesheet t where t.employee_id = e.id and t.day between m0 and m1))) s), '[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION public.payroll_acts(p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m0 date := date_trunc('month', p_month)::date; s public.payroll_settings; c public.bank_companies; rows jsonb; calc text;
begin
  if not app_private.acc_view('salary.sheet') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into s from public.payroll_settings where id = 1;
  if s.customer_id is not null then select * into c from public.bank_companies where id = s.customer_id; end if;
  calc := app_private.payroll_calc_of(m0);
  rows := case when calc = 'law' then app_private.payroll_rows(m0) else '[]'::jsonb end;
  return jsonb_build_object(
    'month', m0, 'calc', calc, 'act_date', (m0 + interval '1 month - 1 day')::date,
    'service', s.service, 'customer_id', s.customer_id,
    'customer', case when c.id is null then null else jsonb_build_object('id', c.id, 'name', c.name, 'tax_id', c.tax_id, 'tax_group', c.tax_group,
       'iban', (select b.account from public.bank_connections b where b.company_id = c.id and b.account ~ '^UA' order by b.created_at limit 1)) end,
    'companies', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) order by x.name) from public.bank_companies x where x.active), '[]'::jsonb),
    'night_k', (app_private.payroll_rules_of(m0)->>'night_k')::numeric,
    'acts', coalesce((select jsonb_agg(jsonb_build_object(
        'e', e.id, 'full_name', e.full_name, 'position', e.position,
        'tax_id', coalesce(e.tax_id, cp.code), 'iban', coalesce(e.iban, ca.iban),
        'contract_no', e.contract_no, 'contract_on', e.contract_on, 'split', coalesce((r->>'split')::boolean, false),
        'hours', r->'hours', 'night', r->'night', 'rate', r->'rate',
        'base', r->'base', 'night_pay', r->'night_pay', 'bonus', r->'bonus', 'vacation', r->'vacation', 'sum', r->'fop_sum')
      order by e.full_name)
      from jsonb_array_elements(rows) r
      join public.employees e on e.id = (r->>'e')::bigint and app_private.emp_ok(e.id)
      left join lateral (select x.id, x.code from public.counterparties x
          where x.id = e.counterparty_id
             or (e.counterparty_id is null and upper(x.name) like upper('%' || split_part(e.full_name, ' ', 1) || ' ' || split_part(e.full_name, ' ', 2) || '%')
                 and x.code ~ '^\d{10}$')
          order by (x.id = e.counterparty_id) desc limit 1) cp on true
      left join lateral (select a.iban from public.counterparty_accounts a where a.counterparty_id = cp.id and a.iban ~ '^UA'
          order by a.main_manual desc nulls last, a.ops desc nulls last limit 1) ca on true
      where coalesce((r->>'fop_sum')::numeric, 0) > 0), '[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION public.payroll_get(p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m0 date := date_trunc('month', p_month)::date; s public.payroll_sheets; r jsonb;
begin
  if not app_private.acc_view('salary.sheet') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into s from public.payroll_sheets where month = m0;
  r := (select coalesce(jsonb_agg(l), '[]'::jsonb) from jsonb_array_elements(app_private.payroll_rows(m0)) l where app_private.emp_ok((l->>'e')::bigint));
  return jsonb_build_object('month', m0, 'is_owner', app_private.is_owner(),
    'calc', app_private.payroll_calc_of(m0), 'rules', app_private.payroll_rules_of(m0),
    'sheet', case when s.id is null then jsonb_build_object('status', 'draft') else jsonb_build_object('id', s.id, 'number', 'ЗП' || lpad(s.id::text, 7, '0'), 'status', s.status,
      'sent_at', s.sent_at, 'sent_by', (select u.full_name from public.app_users u where u.user_id = s.sent_by),
      'approved_at', s.approved_at, 'approved_by', (select u.full_name from public.app_users u where u.user_id = s.approved_by)) end,
    'lines', r,
    'totals', (select jsonb_object_agg(k, v) from (select k, sum(coalesce((l->>k)::numeric, 0)) v from jsonb_array_elements(r) l,
       unnest(array['hours','night','base','night_pay','topup','bonus','tax','accrued','vacation','card','adv','pdfo','vs','esv','fine','withheld','paid_req','rest','cost']) k group by k) q));
end $function$;

CREATE OR REPLACE FUNCTION public.payroll_bank(p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m0 date := date_trunc('month', p_month)::date;
begin
  if not app_private.acc_view('salary.bank') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return jsonb_build_object('month', m0,
    'packets', coalesce((select jsonb_agg(jsonb_build_object(
        'ref', k.reference, 'at', k.created_at, 'done', k.finished_at, 'status', k.status, 'substatus', k.substatus,
        'name', k.name, 'count', k.record_count, 'sum', k.record_amount,
        'company_id', k.company_id, 'company', c.name,
        'rows', coalesce((select jsonb_agg(jsonb_build_object(
            'fio', r.fio, 'inn', r.inn, 'card', r.card_mask, 'comment', r.comment, 'amount', r.amount,
            'status', r.status, 'error', r.error_code, 'employee_id', r.employee_id,
            'name', coalesce(e.full_name, p.full_name)) order by r.fio)
          from public.bank_payroll_records r
          left join public.employees e on e.id = r.employee_id
          left join public.persons p on p.id = r.person_id
          where r.reference = k.reference), '[]'::jsonb))
      order by k.created_at desc)
      from public.bank_payroll_packets k
      left join public.bank_companies c on c.id = k.company_id
      where app_private.co_ok(k.company_id) and (k.created_at at time zone 'Europe/Kiev')::date >= m0
        and (k.created_at at time zone 'Europe/Kiev')::date < (m0 + interval '1 month')::date), '[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION app_private.audit_list(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare lim int := least(greatest(coalesce((p->>'limit')::int, 200), 1), 500);
  v_q text := btrim(coalesce(p->>'q', ''));
  v_n bigint := app_private.doc_num(v_q);
  v_all boolean := app_private.sees_journal();
begin
  if not v_all and not exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active') then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  return coalesce((select json_agg(x order by x.id desc) from (
    select y.* from (
      select a.id, a.at, a.user_id, coalesce(a.user_name, '') user_name, a.section, a.tbl, a.row_id, a.action, app_private.audit_entry_data(a.tbl, a.section, a.old_data) old_data, app_private.audit_entry_data(a.tbl, a.section, a.new_data) new_data, a.note,
        coalesce(case a.tbl
          when 'spend_requests' then (select r.recipient_name from public.spend_requests r where r.id::text = a.row_id)
          when 'counterparties' then (select c.name from public.counterparties c where c.id::text = a.row_id)
          when 'counterparty_accounts' then (select c.name from public.counterparties c where c.id::text = split_part(a.row_id, ':', 1))
          when 'cash_desks' then (select d.name from public.cash_desks d where d.id::text = a.row_id)
          when 'cash_ops' then (select coalesce(cp.name, o.counterparty_name) from public.cash_ops o left join public.counterparties cp on cp.id = o.counterparty_id where o.id::text = a.row_id)
          when 'app_users' then (select coalesce(nullif(u.full_name, ''), u.email) from public.app_users u where u.user_id::text = a.row_id)
          when 'expense_items' then (select e.name_ru from public.expense_items e where e.id::text = a.row_id)
          when 'bank_companies' then (select b.name from public.bank_companies b where b.id::text = a.row_id)
          when 'bank_connections' then (select b.name from public.bank_connections b where b.id::text = a.row_id)
        end, coalesce(a.new_data, a.old_data) ->> 'name', coalesce(a.new_data, a.old_data) ->> 'recipient_name',
          coalesce(a.new_data, a.old_data) ->> 'full_name', coalesce(a.new_data, a.old_data) ->> 'company', '') obj,
        case when a.tbl = 'cash_ops' then coalesce((a.new_data ->> 'doc_no'), (a.old_data ->> 'doc_no'),
          (select o.doc_no::text from public.cash_ops o where o.id::text = a.row_id)) end doc_no,
        case when a.tbl = 'cash_ops' then coalesce(a.new_data ->> 'direction', a.old_data ->> 'direction',
          (select o.direction from public.cash_ops o where o.id::text = a.row_id)) end doc_dir
      from public.audit_log a
      where (v_all or a.user_id = auth.uid()) and app_private.audit_entry_ok(a.tbl, a.section, a.user_id, a.new_data, a.old_data)
        and (p->>'before' is null or a.id < (p->>'before')::bigint)
        and (p->>'user' is null or (p->>'user' = 'auto' and a.user_id is null) or a.user_id::text = p->>'user')
        and (p->>'section' is null or a.section = p->>'section')
        and (p->>'action' is null or a.action = p->>'action')
        and (p->>'from' is null or a.at >= ((p->>'from')::date)::timestamp at time zone 'Europe/Kyiv')
        and (p->>'to' is null or a.at < ((p->>'to')::date + 1)::timestamp at time zone 'Europe/Kyiv')
    ) y
    where v_q = ''
      or (v_n is not null and (y.doc_no = v_n::text or (y.tbl in ('spend_requests', 'counterparties') and y.row_id = v_n::text)))
      or y.obj ilike '%' || v_q || '%' or y.user_name ilike '%' || v_q || '%'
      or coalesce(y.new_data::text, '') ilike '%' || v_q || '%' or coalesce(y.old_data::text, '') ilike '%' || v_q || '%'
    order by y.id desc limit lim) x), '[]'::json);
end $function$;
