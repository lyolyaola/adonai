-- Проверки разделов заменены на проверки строк карточки (сгенерировано rewrite.py из текстов рабочей базы)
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
  return coalesce((select json_agg(json_build_object('id', r.id, 'bank_name', r.bank_name, 'terminal_id', r.terminal_id, 'terminal', r.terminal,
    'point_id', r.point_id, 'point', r.point, 'city', r.city, 'manual', r.manual,
    'shop_cp', (select c.id from public.counterparties c where c.point_id = r.point_id), 'shop_no', (select c.shop_no from public.counterparties c where c.point_id = r.point_id)))
    from app_private.bank_acq_rows(v_ids) r), '[]'::json);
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
  select * into t from public.bank_transactions where id = v_tx;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  select * into bi from public.bank_tx_items where tx_id = v_tx and manual;
  if bi.tx_id is null then raise exception using errcode = '22023', message = 'bad_item'; end if;
  v_key := app_private.tx_item_key(t.source_osnd, t.counterparty_id);
  if v_key is null then raise exception using errcode = '22023', message = 'no_key'; end if;
  perform app_private.item_rule_put(v_key, bi.item_id, v_past);
  return app_private.bank_tx_item(jsonb_build_object('tx', v_tx));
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
declare v_q text := nullif(btrim(coalesce(p->>'q','')),'');
begin
  if not app_private.acc_view('bank.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_q is not null then v_q := replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_'); end if;
  return coalesce((select json_agg(x) from (
    select t.counterparty_id as id, max(t.source_aut_cntr_nam) as name, max(t.source_aut_cntr_crf) as code, count(*) as n
      from public.bank_transactions t
     where t.source_aut_cntr_nam is not null
       and (v_q is null or t.source_aut_cntr_nam ilike '%' || v_q || '%' or t.source_aut_cntr_crf ilike v_q || '%')
     group by t.counterparty_id, case when t.counterparty_id is null then t.source_aut_cntr_nam end
     order by count(*) desc limit 60) x), '[]'::json);
end $function$;

CREATE OR REPLACE FUNCTION app_private.bank_refresh_now()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare st bank_private.sync_state%rowtype;
begin
  if not app_private.acc_edit('bank.journal') then raise exception 'NO_ACCESS'; end if;
  select * into st from bank_private.sync_state where id = 1 for update;
  if st.refresh_requested_at is null or st.refresh_requested_at <= coalesce(st.last_started_at, '-infinity'::timestamptz) then
    update bank_private.sync_state set refresh_requested_at = now(), refresh_requested_by = auth.uid() where id = 1;
  end if;
  if not exists (select 1 from cron.job where jobname = 'adonai-bank-refresh') then
    perform cron.schedule('adonai-bank-refresh', '10 seconds', 'select bank_private.refresh_run()');
  end if;
  return app_private.bank_sync_state();
end $function$;

CREATE OR REPLACE FUNCTION app_private.bank_sync_state()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when app_private.acc_view('bank.journal') then
    jsonb_build_object('requested_at', s.refresh_requested_at, 'started_at', s.last_started_at, 'finished_at', s.last_finished_at,
      'pending', s.refresh_requested_at is not null and s.refresh_requested_at > coalesce(s.last_finished_at, '-infinity'::timestamptz)
                 and exists (select 1 from cron.job where jobname = 'adonai-bank-refresh'
                             union all select 1 where s.last_started_at >= s.refresh_requested_at))
  end
  from bank_private.sync_state s where s.id = 1
$function$;

CREATE OR REPLACE FUNCTION app_private.bank_tx_item(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_tx uuid := nullif(p->>'tx', '')::uuid; t public.bank_transactions; v_key text; bi public.bank_tx_items; r public.item_rules;
begin
  if not (app_private.acc_view('bank.journal') or app_private.acc_view('acc.reports')) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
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
  return coalesce((select json_agg(json_build_object('id', t.id, 'item_id', coalesce(bi.item_id, r.item_id), 'manual', coalesce(bi.manual, false)))
    from public.bank_transactions t
    left join public.bank_tx_items bi on bi.tx_id = t.id
    left join public.item_rules r on r.key = app_private.tx_item_key(t.source_osnd, t.counterparty_id)
    where t.id = any (v_ids) and coalesce(bi.item_id, r.item_id) is not null), '[]'::json);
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
  if not app_private.desk_ok(o.desk_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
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
  if not app_private.acc_edit('cash.journal') or not app_private.desk_ok(o.desk_id) or not app_private.desk_ok(k.id) then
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

CREATE OR REPLACE FUNCTION app_private.cash_auto_rule_drop(p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.cash_auto_rules;
begin
  select * into r from public.cash_auto_rules where id = nullif(p->>'id', '')::bigint;
  if not found then return; end if;
  if not app_private.acc_edit('cash.journal') or not app_private.desk_ok(r.desk_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  delete from public.cash_auto_rules where id = r.id;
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
                 from public.bank_connections b where b.company_id is not null and b.account is not null), '[]'::json),
    'pending', coalesce((select json_agg(json_build_object('id', t.id, 'at', app_private.bank_tx_at(t), 'kind', app_private.bank_cash_kind(t),
                   'company_id', c.id, 'company', c.name, 'account', t.account, 'currency', coalesce(t.currency, 'UAH'), 'amount', t.amount,
                   'doc', t.source_num_doc, 'purpose', left(t.source_osnd, 160), 'who', t.source_aut_cntr_nam) order by app_private.bank_tx_at(t) desc)
                 from public.bank_transactions t join public.bank_companies c on c.tax_id = t.owner_tax_id
                 where app_private.dmy(t.source_dat_od) >= app_private.cash_bank_from() and app_private.bank_cash_kind(t) is not null
                   and not exists (select 1 from public.cash_ops x where x.bank_tx_id = t.id and x.cancelled_at is null)), '[]'::json));
end $function$;

CREATE OR REPLACE FUNCTION app_private.cash_bank_link(p jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_tx uuid := nullif(p->>'tx', '')::uuid; v_desk uuid := nullif(p->>'desk', '')::uuid;
  t public.bank_transactions; k public.cash_desks; v_kind text; v_id bigint;
begin
  if not app_private.acc_edit('cash.journal') or not app_private.desk_ok(v_desk) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into k from public.cash_desks where id = v_desk and active;
  if not found then raise exception using errcode = '22023', message = 'bad_desk'; end if;
  select * into t from public.bank_transactions where id = v_tx for update;
  v_kind := app_private.bank_cash_kind(t);
  if not found or v_kind is null or app_private.dmy(t.source_dat_od) < app_private.cash_bank_from() then raise exception using errcode = '22023', message = 'not_found'; end if;
  if coalesce(t.currency, 'UAH') <> k.currency then raise exception using errcode = '22023', message = 'other_currency'; end if;
  if exists (select 1 from public.cash_ops x where x.bank_tx_id = t.id and x.cancelled_at is null) then raise exception using errcode = '22023', message = 'bank_taken'; end if;
  insert into public.cash_ops (desk_id, op_at, direction, kind, amount, counterparty_name, company_id, purpose, entered_by_name, bank_tx_id, bank_account)
  values (v_desk, app_private.bank_tx_at(t), case when v_kind = 'from_bank' then 'in' else 'out' end, v_kind, t.amount, t.source_aut_cntr_nam,
          (select id from public.bank_companies where tax_id = t.owner_tax_id limit 1), left(coalesce(t.source_osnd, ''), 500), app_private.my_name(), t.id, t.account)
  returning id into v_id;
  return v_id;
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
      where x.desk_id = v_desk and x.cancelled_at is null and x.op_at >= t_from and x.op_at < (v_to + 1)::timestamp at time zone 'Europe/Kyiv'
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

CREATE OR REPLACE FUNCTION app_private.cash_count_save(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_desk uuid := nullif(p->>'desk_id', '')::uuid; v_b jsonb := app_private.bills_clean(p->'bills');
  v_note text := nullif(btrim(coalesce(p->>'note', '')), ''); v_c numeric; v_book numeric; v_id bigint; v_at timestamptz := coalesce(nullif(p->>'at', '')::timestamptz, now());
begin
  if not app_private.acc_edit('cash.book') or not app_private.desk_ok(v_desk) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_desk is null or not exists (select 1 from public.cash_desks where id = v_desk) then raise exception using errcode = '22023', message = 'bad_desk'; end if;
  -- по купюрам (сумма считается сама) или просто одной суммой
  v_c := case when v_b is not null then app_private.bills_sum(v_b) else round(nullif(p->>'amount', '')::numeric, 2) end;
  if v_c is null or v_c < 0 or v_c >= 1e12 then raise exception using errcode = '22023', message = 'bad_amount'; end if;
  if length(coalesce(v_note, '')) > 300 then raise exception using errcode = '22023', message = 'too_long'; end if;
  if v_at > now() + interval '2 minutes' or v_at < now() - interval '400 days' then raise exception using errcode = '22023', message = 'bad_time'; end if;
  v_book := app_private.cash_balance(v_desk, v_at);
  insert into public.cash_counts (desk_id, counted_at, bills, counted, book, note, entered_by_name) values (v_desk, least(v_at, now()), v_b, v_c, v_book, v_note, app_private.my_name()) returning id into v_id;
  return json_build_object('id', v_id, 'counted', v_c, 'book', v_book, 'diff', v_c - v_book);
end $function$;

CREATE OR REPLACE FUNCTION app_private.cash_counts_list(p_desk uuid)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not app_private.acc_view('cash.book') or not app_private.desk_ok(p_desk) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return json_build_object('book', app_private.cash_balance(p_desk, now()),
    'rows', coalesce((select json_agg(json_build_object('id', c.id, 'at', c.counted_at, 'bills', c.bills, 'counted', c.counted, 'book', c.book,
      'diff', c.counted - c.book, 'note', c.note, 'who', c.entered_by_name) order by c.counted_at desc)
     from (select * from public.cash_counts where desk_id = p_desk order by counted_at desc limit 30) c), '[]'::json));
end $function$;

CREATE OR REPLACE FUNCTION app_private.cash_desk_save(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid := nullif(p->>'id', '')::uuid; v_name text := btrim(coalesce(p->>'name', ''));
  v_cur text := upper(coalesce(nullif(p->>'currency', ''), 'UAH')); v_bal numeric := round((p->>'balance')::numeric, 2);
  v_co uuid := nullif(p->>'company_id', '')::uuid; v_has_ops boolean; v_kind text := coalesce(nullif(p->>'kind', ''), 'main');
begin
  if not (app_private.acc_edit('ref.desks') or app_private.acc_edit('ref.desks')) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if (v_id is null and not app_private.desk_all()) or (v_id is not null and not app_private.desk_ok(v_id)) then
    raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if length(v_name) < 1 or length(v_name) > 80 then raise exception using errcode = '22023', message = 'bad_name'; end if;
  if v_cur !~ '^[A-Z]{3}$' then raise exception using errcode = '22023', message = 'bad_currency'; end if;
  if v_co is not null and not exists (select 1 from public.bank_companies where id = v_co) then
    raise exception using errcode = '22023', message = 'bad_company';
  end if;
  if v_kind not in ('main', 'collector') then raise exception using errcode = '22023', message = 'bad_kind'; end if;
  if v_id is null then
    insert into public.cash_desks (name, currency, company_id, balance, balance_at, kind)
    values (v_name, v_cur, v_co, coalesce(v_bal, 0), now(), v_kind) returning id into v_id;
  else
    v_has_ops := exists (select 1 from public.cash_ops where desk_id = v_id);
    update public.cash_desks set name = v_name, company_id = v_co, kind = coalesce(nullif(p->>'kind', ''), kind),
      currency = case when v_has_ops or exists (select 1 from public.spend_requests where cash_desk_id = v_id) then currency else v_cur end,
      balance = coalesce(v_bal, balance),
      balance_at = case when v_bal is not null and not v_has_ops then now() else balance_at end,
      active = coalesce((p->>'active')::boolean, active)
    where id = v_id;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  end if;
  if p ? 'people' then
    if exists (select 1 from jsonb_array_elements_text(p->'people') x left join public.counterparties c on c.id = x::bigint where c.id is null) then
      raise exception using errcode = '22023', message = 'bad_counterparty'; end if;
    delete from public.cash_desk_people where desk_id = v_id and counterparty_id not in (select x::bigint from jsonb_array_elements_text(p->'people') x);
    insert into public.cash_desk_people (desk_id, counterparty_id) select v_id, x::bigint from jsonb_array_elements_text(p->'people') x on conflict do nothing;
  end if;
  if coalesce((p->>'is_main')::boolean, false) then
    update public.cash_desks set is_main = false where is_main and id <> v_id;
    update public.cash_desks set is_main = true where id = v_id;
  elsif p ? 'is_main' then
    update public.cash_desks set is_main = false where id = v_id;
  end if;
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION app_private.cash_desks_list()
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not (app_private.acc_view_any(array['cash.journal','cash.book','cash.transfer','ref.desks','sales.handover']) or app_private.acc_view_any(array['spend.all','spend.own'])) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return coalesce((select json_agg(case when app_private.desk_ok(d.id) then json_build_object('id', d.id, 'name', d.name, 'currency', d.currency, 'active', d.active, 'kind', d.kind, 'is_main', d.is_main,
      'unchecked', (select count(*) from public.cash_ops o where o.desk_id = d.id and o.auto and o.checked_at is null and o.cancelled_at is null),
      'rules', coalesce((select json_agg(json_build_object('id', r.id, 'account', r.account, 'card', r.card, 'company', co2.name) order by co2.name, r.account)
         from public.cash_auto_rules r left join public.bank_companies co2 on co2.id = r.company_id where r.desk_id = d.id), '[]'::json),
      'people', coalesce((select json_agg(json_build_object('id', c.id, 'name', c.name, 'code', c.code) order by c.name) from public.cash_desk_people dp join public.counterparties c on c.id = dp.counterparty_id where dp.desk_id = d.id), '[]'::json),
      'company_id', d.company_id, 'company', co.name, 'opening', d.balance, 'opening_at', d.balance_at,
      'balance', app_private.cash_balance(d.id),
      'ops', (select count(*) from public.cash_ops o where o.desk_id = d.id and o.cancelled_at is null),
      'last_op_at', (select max(o.op_at) from public.cash_ops o where o.desk_id = d.id and o.cancelled_at is null), 'mine', true)
      else json_build_object('id', d.id, 'name', d.name, 'currency', d.currency, 'active', d.active, 'kind', d.kind, 'mine', false) end
    order by d.active desc, d.name)
    from public.cash_desks d left join public.bank_companies co on co.id = d.company_id
    where app_private.desk_ok(d.id) or d.active), '[]'::json);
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
      where ((v_desk is null and o.desk_id in (select k3.id from public.cash_desks k3 where app_private.desk_ok(k3.id))) or o.desk_id = v_desk)
        and (t_from is null or o.op_at >= t_from) and (t_to is null or o.op_at < t_to)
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
      'companies', coalesce((select json_agg(json_build_object('id', c.id, 'name', c.name) order by c.name) from public.bank_companies c), '[]'::json),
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
  if not app_private.desk_ok(o.desk_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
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
  if not app_private.acc_edit('cash.journal') or not app_private.desk_ok(o.desk_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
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
  if not app_private.desk_ok(o.desk_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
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
    where f.op_id = any(v_ops) and f.voided_at is null and app_private.desk_ok(o.desk_id)), '[]'::json);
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
  if not app_private.desk_ok(o.desk_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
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
    where s.op_id = any(v_ops) and s.voided_at is null and app_private.desk_ok(o.desk_id)), '[]'::json);
end $function$;

CREATE OR REPLACE FUNCTION app_private.cash_people(q text)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v text := btrim(coalesce(q, ''));
begin
  if not (app_private.acc_view('cash.journal') or app_private.desk_all()) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return coalesce((select json_agg(json_build_object('id', c.id, 'name', c.name, 'code', c.code, 'person', c.kind = 'person') order by (c.kind = 'person') desc, c.name)
    from (select * from public.counterparties c where (c.kind = 'person' or c.code ~ '^[0-9]{10}$')
            and (v = '' or c.name ilike '%' || v || '%' or c.code like v || '%') order by (c.kind = 'person') desc, c.name limit 20) c), '[]'::json);
end $function$;

CREATE OR REPLACE FUNCTION app_private.cash_period(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_from date := nullif(p->>'from', '')::date;
  v_to date := nullif(p->>'to', '')::date;
  t_from timestamptz := case when v_from is not null then v_from::timestamp at time zone 'Europe/Kyiv' end;
  t_to timestamptz := case when v_to is not null then (v_to + 1)::timestamp at time zone 'Europe/Kyiv' end;
begin
  if not app_private.acc_view('cash.book') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return coalesce((select json_agg(r order by r.active desc, r.company nulls last, r.name) from (
    select d.id, d.name, d.currency, d.active, d.company_id, co.name company,
      case when t_from is null then d.balance else app_private.cash_balance(d.id, t_from) end opening,
      app_private.cash_balance(d.id, t_to) closing,
      coalesce(sum(o.amount) filter (where o.direction = 'in' and not app_private.cash_kind_internal(o.kind)), 0) income,
      coalesce(sum(o.amount) filter (where o.direction = 'out' and not app_private.cash_kind_internal(o.kind)), 0) expense,
      coalesce(sum(o.amount) filter (where o.direction = 'in' and app_private.cash_kind_internal(o.kind)), 0) moves_in,
      coalesce(sum(o.amount) filter (where o.direction = 'out' and app_private.cash_kind_internal(o.kind)), 0) moves_out,
      count(o.id) ops, (select count(*) from public.cash_handovers h join public.cash_points pt on pt.id = h.point_id where pt.desk_id = d.id and h.cash_op_id is null and h.cancelled_at is null) pending_n, (select coalesce(sum(h.amount), 0) from public.cash_handovers h join public.cash_points pt on pt.id = h.point_id where pt.desk_id = d.id and h.cash_op_id is null and h.cancelled_at is null) pending_sum,
      (select max(x.op_at) from public.cash_ops x where x.desk_id = d.id and x.cancelled_at is null) last_op_at
    from public.cash_desks d
    left join public.bank_companies co on co.id = d.company_id
    left join public.cash_ops o on o.desk_id = d.id and o.cancelled_at is null
      and (t_from is null or o.op_at >= t_from) and (t_to is null or o.op_at < t_to)
    where app_private.desk_ok(d.id)
    group by d.id, co.name) r), '[]'::json);
end $function$;

CREATE OR REPLACE FUNCTION app_private.cash_point_save(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid := nullif(p->>'id', '')::uuid; v_name text := btrim(coalesce(p->>'name', ''));
  v_desk uuid := nullif(p->>'desk_id', '')::uuid; v_co uuid := nullif(p->>'company_id', '')::uuid; v_act boolean := coalesce((p->>'active')::boolean, true);
begin
  if not app_private.acc_edit('ref.desks') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_name = '' or length(v_name) > 80 then raise exception using errcode = '22023', message = 'bad_name'; end if;
  if v_desk is not null and not exists (select 1 from public.cash_desks where id = v_desk) then raise exception using errcode = '22023', message = 'bad_desk'; end if;
  if v_co is not null and not exists (select 1 from public.bank_companies where id = v_co) then raise exception using errcode = '22023', message = 'bad_company'; end if;
  if v_id is null then
    insert into public.cash_points (name, desk_id, company_id, active) values (v_name, v_desk, v_co, v_act) returning id into v_id;
    insert into public.counterparties (name, kind, kind_locked, name_locked, point_id, shop_no) values (v_name, 'shop', true, true, v_id, nextval('public.counterparty_shop_no_seq'));
  else
    update public.cash_points set name = v_name, desk_id = v_desk, company_id = v_co, active = v_act where id = v_id;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
    update public.counterparties set name = v_name where point_id = v_id and name is distinct from v_name;
  end if;
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION app_private.cash_points_list()
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_all boolean := app_private.acc_view_any(array['ref.desks','cash.journal','sales.handover']); v_my uuid := app_private.my_point();
begin
  if not (v_all or (app_private.acc_view('sales.handover') and v_my is not null)) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return json_build_object('mine', v_my, 'all', v_all,
    'desks', coalesce((select json_agg(json_build_object('id', d.id, 'name', d.name) order by d.name) from public.cash_desks d), '[]'::json),
    'points', coalesce((select json_agg(json_build_object('id', p.id, 'name', p.name, 'desk_id', p.desk_id, 'desk', d.name,
      'company_id', p.company_id, 'company', co.name, 'active', p.active, 'terminal', p.terminal, 'city', p.city) order by p.active desc, p.city nulls last, p.name)
    from public.cash_points p left join public.cash_desks d on d.id = p.desk_id left join public.bank_companies co on co.id = p.company_id
    where v_all or p.id = v_my), '[]'::json));
end $function$;

CREATE OR REPLACE FUNCTION app_private.cash_transfer_save(p jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id bigint := nullif(p->>'id', '')::bigint;
  v_from uuid := nullif(p->>'from_desk', '')::uuid;
  v_to uuid := nullif(p->>'to_desk', '')::uuid;
  v_at timestamptz := coalesce(nullif(p->>'op_at', '')::timestamptz, now());
  v_amt numeric := round(nullif(p->>'amount', '')::numeric, 2);
  v_pur text := btrim(coalesce(p->>'purpose', ''));
  a public.cash_desks; b public.cash_desks; o public.cash_ops; v_in bigint;
begin
  if not app_private.acc_edit('cash.transfer') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not (app_private.desk_ok(v_from) or app_private.desk_ok(v_to))
     or (v_id is not null and not exists (select 1 from public.cash_ops x where (x.id = v_id or x.pair_id = v_id) and app_private.desk_ok(x.desk_id))) then
    raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_amt is null or v_amt <= 0 or v_amt >= 1e12 then raise exception using errcode = '22023', message = 'bad_amount'; end if;
  if v_at > now() + interval '1 day' or v_at < '2020-01-01' then raise exception using errcode = '22023', message = 'bad_time'; end if;
  if length(v_pur) > 500 then raise exception using errcode = '22023', message = 'too_long'; end if;
  if v_from is null or v_to is null or v_from = v_to then raise exception using errcode = '22023', message = 'same_desk'; end if;
  select * into a from public.cash_desks where id = v_from;
  select * into b from public.cash_desks where id = v_to;
  if a.id is null or b.id is null then raise exception using errcode = '22023', message = 'bad_desk'; end if;
  if a.currency <> b.currency then raise exception using errcode = '22023', message = 'other_currency'; end if;
  if v_id is null then
    if not (a.active and b.active) then raise exception using errcode = '22023', message = 'bad_desk'; end if;
    insert into public.cash_ops (desk_id, op_at, direction, kind, amount, purpose, entered_by_name)
      values (v_from, v_at, 'out', 'to_desk', v_amt, v_pur, app_private.my_name()) returning id into v_id;
    insert into public.cash_ops (desk_id, op_at, direction, kind, amount, purpose, entered_by_name, pair_id)
      values (v_to, v_at, 'in', 'from_desk', v_amt, v_pur, app_private.my_name(), v_id) returning id into v_in;
    update public.cash_ops set pair_id = v_in where id = v_id;
  else
    select * into o from public.cash_ops where id = v_id for update;
    if not found or o.pair_id is null then raise exception using errcode = '22023', message = 'not_found'; end if;
    if o.direction = 'in' then v_id := o.pair_id; select * into o from public.cash_ops where id = v_id for update; end if;
    if o.cancelled_at is not null then raise exception using errcode = '22023', message = 'cancelled'; end if;
    update public.cash_ops set desk_id = v_from, op_at = v_at, amount = v_amt, purpose = v_pur, updated_at = now() where id = v_id;
    update public.cash_ops set desk_id = v_to, op_at = v_at, amount = v_amt, purpose = v_pur, updated_at = now() where id = o.pair_id;
  end if;
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION app_private.cash_who(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v text := btrim(coalesce(p->>'q', '')); v_only text := nullif(p->>'only', ''); v_like text;
begin
  if not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  v_like := '%' || replace(replace(v, '%', ''), '_', '') || '%';
  return coalesce((select json_agg(z) from (
    (select 'cp' t, c.id::text id, c.name, c.code sub from public.counterparties c
      where c.kind <> 'bank' and (v = '' or c.name ilike v_like or c.code like v_like or exists (select 1 from unnest(c.names) n where n ilike v_like))
        and (v_only is null or v_only = 'cp')
        and (v_only <> 'head' or v_only is null or true)
      order by (c.name ilike v || '%') desc, c.last_op desc nulls last limit 15)
    union all
    (select 'cp' t, c.id::text, c.name, c.code from public.counterparties c
      where v_only = 'head' and c.kind <> 'bank' and (v = '' or c.name ilike v_like or c.code like v_like)
        and (exists (select 1 from public.counterparties ch where ch.parent_id = c.id) or v <> '')
      order by (c.name ilike v || '%') desc, c.last_op desc nulls last limit 15)
    union all
    (select 'user', u.user_id::text, u.full_name, null from public.app_users u
      where v_only is null and u.status = 'approved' and coalesce(u.full_name, '') <> '' and (v = '' or u.full_name ilike v_like)
      order by u.full_name limit 10)
    union all
    (select 'point', pt.id::text, pt.name, pt.city from public.cash_points pt
      where v_only is null and pt.active and (v = '' or pt.name ilike v_like or pt.city ilike v_like or pt.terminal like v_like)
      order by pt.city, pt.name limit case when v = '' then 60 else 15 end)
    union all
    (select 'name', null, n.counterparty_name, null from (select distinct o.counterparty_name from public.cash_ops o
       where o.counterparty_id is null and coalesce(o.counterparty_name, '') <> '') n
      where v_only is null and (v = '' or n.counterparty_name ilike v_like) order by 3 limit 10)
  ) z), '[]'::json);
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
    if not app_private.acc_edit('cash.journal') or not app_private.desk_ok((select desk_id from public.cash_ops where id = v_op)) then
      raise exception using errcode = '42501', message = 'not_allowed'; end if;
    update public.cash_ops set item_id = v_item where id = v_op and kind in ('supplier', 'other_out', 'salary') returning counterparty_id into v_cp;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
    if v_rem and v_cp is not null then perform app_private.item_rule_put('cp:' || v_cp, v_item, true); end if;
  else raise exception using errcode = '22023', message = 'bad_item'; end if;
end $function$;

CREATE OR REPLACE FUNCTION app_private.counterparty_save(p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id bigint := (p->>'id')::bigint; v_name text; v_kind text; v_note text; v_parent bigint;
begin
  if not app_private.acc_edit('ref.cps') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  v_name := btrim(regexp_replace(coalesce(p->>'name', ''), '\s+', ' ', 'g'));
  if length(v_name) < 1 or length(v_name) > 200 then raise exception using errcode = '22023', message = 'bad_name'; end if;
  v_kind := coalesce(p->>'kind', 'external');
  if exists (select 1 from public.counterparties where id = v_id and kind = 'shop') then v_kind := 'shop';
  elsif v_kind not in ('external', 'supplier', 'buyer', 'own', 'bank', 'budget', 'nocode', 'person') then raise exception using errcode = '22023', message = 'bad_kind'; end if;
  v_note := nullif(btrim(coalesce(p->>'note', '')), '');
  if length(v_note) > 1000 then raise exception using errcode = '22023', message = 'bad_note'; end if;
  if p ? 'parent_id' then
    v_parent := nullif(p->>'parent_id', '')::bigint;
    if v_parent is not null then
      if v_parent = v_id or not exists (select 1 from public.counterparties where id = v_parent) then
        raise exception using errcode = '22023', message = 'bad_parent';
      end if;
      -- No loops: the new parent may not sit anywhere below this counterparty.
      if exists (with recursive up(id, depth) as (
                   select v_parent, 0
                   union all
                   select c.parent_id, up.depth + 1 from public.counterparties c join up on c.id = up.id
                   where c.parent_id is not null and up.depth < 50)
                 select 1 from up where id = v_id) then
        raise exception using errcode = '22023', message = 'parent_loop';
      end if;
    end if;
  else
    select c.parent_id into v_parent from public.counterparties c where c.id = v_id;
  end if;
  update public.counterparties set
    name_locked = name_locked or name is distinct from v_name, name = v_name,
    kind_locked = kind_locked or kind is distinct from v_kind, kind = v_kind,
    note = v_note, parent_id = v_parent,
    automated = case when v_kind = 'shop' and p ? 'automated' then coalesce((p->>'automated')::boolean, false) else automated end
  where id = v_id;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  if v_kind = 'shop' then update public.cash_points set name = v_name where id = (select point_id from public.counterparties where id = v_id) and name is distinct from v_name; end if;
end $function$;

CREATE OR REPLACE FUNCTION app_private.cp_set_main(p_cp bigint, p_iban text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_iban text := app_private.cp_iban_norm(p_iban);
begin
  if not (app_private.acc_edit('ref.cps') or exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active' and u.is_accountant)) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if v_iban is not null and not exists (select 1 from public.counterparty_accounts where counterparty_id = p_cp and iban = v_iban) then
    raise exception using errcode = '22023', message = 'not_found';
  end if;
  update public.counterparty_accounts set main_manual = false where counterparty_id = p_cp and main_manual and iban is distinct from v_iban;
  if v_iban is not null then
    update public.counterparty_accounts set main_manual = true where counterparty_id = p_cp and iban = v_iban and not main_manual;
  end if;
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
    if not (app_private.acc_edit('cash.journal') and app_private.desk_ok(o.desk_id)) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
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
    if not (app_private.acc_view('cash.journal') and app_private.desk_ok(o.desk_id)) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    v_acc := o.acc; v_co := (select name from public.bank_companies where id = o.company_id); v_fix := app_private.op_bux_block(o.desk_id, o.company_id);
    select json_agg(json_build_object('dt', l.dt, 'ct', l.ct, 'amount', l.amount, 'note', l.note)), array_agg(l.dt) || array_agg(l.ct)
      into v_lines, v_codes from app_private.gl_op_lines(o) l;
  else raise exception using errcode = '22023', message = 'bad_input'; end if;
  return json_build_object('acc', v_acc, 'fixed', v_fix, 'company', v_co, 'lines', coalesce(v_lines, '[]'::json), 'names', app_private.gl_names(coalesce(v_codes, '{}')));
end $function$;

CREATE OR REPLACE FUNCTION app_private.expense_item_add(p jsonb)
 RETURNS smallint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_name text := btrim(coalesce(p->>'name', '')); v_id smallint;
begin
  if not (app_private.acc_edit('cash.journal') or app_private.acc_edit('bank.journal') or app_private.acc_edit('spend.own') or app_private.acc_edit('acc.reports')) then
    raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_name = '' or length(v_name) > 80 then raise exception using errcode = '22023', message = 'bad_item'; end if;
  select id into v_id from public.expense_items where lower(name_ru) = lower(v_name);
  if v_id is not null then update public.expense_items set active = true where id = v_id; return v_id; end if;
  insert into public.expense_items (name_ru, name_uk, name_en, sort, active, grp, in_costs)
  values (v_name, v_name, v_name,
          (select coalesce(max(sort) filter (where sort < 990), 0) + 5 from public.expense_items), true, 'Прочие расходы', true)
  returning id into v_id;
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION app_private.fleet_me()
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select d.id from public.fleet_drivers d where d.user_id = auth.uid() and d.active and app_private.acc_view('fleet') $function$;

CREATE OR REPLACE FUNCTION app_private.gl_rules_get()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not app_private.acc_view('cash.journal') and not app_private.acc_view('bank.journal') then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object(
    'rules', (select jsonb_agg(jsonb_build_object('key', r.key, 'acc', r.acc, 'ru', r.name_ru, 'uk', r.name_uk, 'by', r.updated_by, 'at', r.updated_at) order by r.sort) from public.gl_rules r),
    'accounts', (select jsonb_agg(jsonb_build_object('code', a.code, 'ru', a.name_ru, 'uk', a.name_uk, 'en', a.name_en) order by a.sort, a.code) from public.gl_accounts a));
end $function$;

CREATE OR REPLACE FUNCTION app_private.handover_list(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_all boolean := app_private.acc_view('cash.journal'); v_my uuid := app_private.my_point();
  v_from date := nullif(p->>'from', '')::date; v_to date := nullif(p->>'to', '')::date;
  v_point uuid := nullif(p->>'point', '')::uuid; v_desk uuid := nullif(p->>'desk', '')::uuid; v_st text := nullif(p->>'status', '');
begin
  if not (v_all or (app_private.acc_view('sales.handover') and v_my is not null)) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return coalesce((select json_agg(r order by r.day desc, r.id desc) from (
    select h.id, h.point_id, pt.name point, pt.desk_id, d.name desk, h.day, h.amount, h.note, h.entered_at, h.entered_by_name,
      h.cancelled_at, h.cancelled_by_name, h.cancel_reason, h.cash_op_id, o.doc_no op_doc_no, o.op_at op_at, o.amount op_amount,
      (select sum(x.amount) from public.cash_handovers x where x.cash_op_id = h.cash_op_id and x.cancelled_at is null) op_handed
    from public.cash_handovers h
    join public.cash_points pt on pt.id = h.point_id
    left join public.cash_desks d on d.id = pt.desk_id
    left join public.cash_ops o on o.id = h.cash_op_id
    where ((v_all and (pt.desk_id is null or app_private.desk_ok(pt.desk_id))) or h.point_id = v_my)
      and (v_from is null or h.day >= v_from) and (v_to is null or h.day <= v_to)
      and (v_point is null or h.point_id = v_point) and (v_desk is null or pt.desk_id = v_desk)
      and (v_st is null
        or (v_st = 'pending' and h.cash_op_id is null and h.cancelled_at is null)
        or (v_st = 'received' and h.cash_op_id is not null)
        or (v_st = 'diff' and h.cash_op_id is not null and o.amount <> (select sum(x.amount) from public.cash_handovers x where x.cash_op_id = h.cash_op_id and x.cancelled_at is null)))
    order by h.day desc, h.id desc limit 500) r), '[]'::json);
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
 where l.day between f and z and (co is null or l.company=co)),
 b as (select run_at,day,sum(accounts) n,sum(pending) pending,count(*) filter(where problem) errors,
 jsonb_agg(jsonb_build_object('name',name,'tail',tail,'diff',diffs,'missing',missing,'gaps',gaps,'dup',duplicates,'unp',unposted,'sync',sync_issue,'seq',seq_issue) order by name,tail) filter(where problem) issues
 from a group by run_at,day)
 select jsonb_build_object('last',(select max(run_at) from app_private.ledger_checks),'rows',coalesce(jsonb_agg(b order by run_at desc,day desc),'[]')) into res from b;
 elsif mode_='docs' then
 if ac is not null then
 select coalesce(sum((case when dt=ac or ad.parent=ac then amount else 0 end)-(case when ct=ac or ax.parent=ac then amount else 0 end)),0) into op
 from app_private.gl_lines g left join public.gl_accounts ad on ad.code=g.dt left join public.gl_accounts ax on ax.code=g.ct where g.d<f and (co is null or g.company_id=co);end if;
 with legs as (select g.*,coalesce(g.dt=ac or ad.parent=ac,false) isd,coalesce(g.ct=ac or ax.parent=ac,false) isc
 from app_private.gl_lines g left join public.gl_accounts ad on ad.code=g.dt left join public.gl_accounts ax on ax.code=g.ct
 where g.d between f and z and (co is null or g.company_id=co) and (dr is null or g.dt=dr) and (cr is null or g.ct=cr)),
 rows_ as (select *,case when isd then amount else 0 end debit,case when isc then amount else 0 end credit from legs where ac is null or isd or isc),
 page_ as (select *,op+sum(debit-credit) over(order by d,id) running from rows_ order by d,id limit 100 offset off_),
 docs as (select l.d,l.id::text line,l.dt,l.ct,l.amount,l.debit,l.credit,l.running,c.name company,case when l.tx_id is null then 'cash' else 'bank' end src,
 coalesce(t.doc_no::text,o.doc_no::text) num,coalesce(t.source_aut_cntr_nam,o.counterparty_name) who,coalesce(t.source_osnd,o.purpose) purpose
 from page_ l left join public.bank_companies c on c.id=l.company_id left join public.bank_transactions t on t.id=l.tx_id and see_bank
 left join public.cash_ops o on o.id=l.op_id and see_cash and app_private.desk_ok(o.desk_id))
 select jsonb_build_object('opening',op,'n',count(*),'sum',coalesce(sum(amount),0),'debit',coalesce(sum(debit),0),'credit',coalesce(sum(credit),0),'rows',(select coalesce(jsonb_agg(docs order by d,line::bigint),'[]') from docs)) into res from rows_;
 elsif mode_='summary' then
 with m as (select to_char(d,'YYYY-MM') mon,dt,ct,sum(amount) amt,count(*) n from app_private.gl_lines where d between f and z and (co is null or company_id=co) group by 1,2,3)
 select jsonb_build_object('gl',app_private.report_gl(p),'matrix',coalesce(jsonb_agg(m order by mon,dt,ct),'[]'),
 'accounts',(select jsonb_agg(jsonb_build_object('code',code,'parent',parent,'ru',name_ru,'uk',name_uk,'en',name_en,'kind',kind) order by sort,code) from public.gl_accounts),
 'bank',see_bank,'seq',(select jsonb_build_object('broken',seq_from,'busy',pos is not null or dirty) from app_private.gl_state limit 1)) into res from m;
 else raise exception 'bad_mode';end if;
 return res;
end $function$;

CREATE OR REPLACE FUNCTION app_private.milk_check_fn(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app_private'
AS $function$
declare uid uuid := auth.uid(); a text := coalesce(p->>'action','list'); r app_private.milk_check; resp uuid;
begin
  if uid is null or not app_private.acc_view('milk.check') then raise exception 'forbidden'; end if;
  if a='count' then
    return jsonb_build_object('open',(select count(*) from app_private.milk_check where status='open'),
      'mine',(select count(*) from app_private.milk_check k left join app_private.recon_eff e on e.contract=k.contract_1c
              where k.status='open' and e.resp=uid));
  elsif a='list' then
    return jsonb_build_object('rows', coalesce((select jsonb_agg(jsonb_build_object(
        'key',k.key,'day',k.day,'partner',k.partner_name,'docs',k.docs,'c_kg',k.c_kg,'c_sum',k.c_sum,
        't_kg',k.t_kg,'t_sum',k.t_sum,'src',k.t_src,'kind',k.kind,'status',k.status,'verdict',k.verdict,'note',k.note,
        'resolved_at',k.resolved_at,'mine',coalesce(e.resp=uid,false),
        'resp',case when app_private.is_owner() then (select u.full_name from public.app_users u where u.user_id=e.resp) end,
        'can',(app_private.milk_can_edit() and (e.resp is null or e.resp=uid or app_private.is_owner())))
        order by (k.status='open') desc, k.day desc, k.partner_name)
      from app_private.milk_check k left join app_private.recon_eff e on e.contract=k.contract_1c
      where k.status<>'gone' and (coalesce((p->>'all')::boolean,false) or k.status='open')), '[]'::jsonb),
      'checked_at',(select max(updated_at) from app_private.milk_check));
  elsif a='resolve' then
    if not app_private.milk_can_edit() then raise exception 'forbidden'; end if;
    select * into r from app_private.milk_check where key=p->>'key' and status='open' for update;
    if not found then raise exception 'not_found'; end if;
    select e.resp into resp from app_private.recon_eff e where e.contract=r.contract_1c;
    if resp is not null and resp<>uid and not app_private.is_owner() then raise exception 'not_responsible'; end if;
    if coalesce(p->>'verdict','') not in ('Верно в один-эс','Верно в таблице','Исправлено') then raise exception 'bad_verdict'; end if;
    if length(btrim(coalesce(p->>'note','')))<3 then raise exception 'note_required'; end if;
    update app_private.milk_check set status='ok', verdict=p->>'verdict', note=btrim(p->>'note'),
      resolved_by=uid, resolved_at=now() where key=r.key;
    return jsonb_build_object('ok',true);
  end if;
  raise exception 'unknown_action';
end $function$;

CREATE OR REPLACE FUNCTION app_private.milk_doc_fn(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid:=auth.uid(); act text:=p->>'action'; q text:=btrim(coalesce(p->>'q','')); d app_private.milk_doc; pr record; ct record;
  l jsonb; tar text; f jsonb; rid bigint; n int:=0; tot numeric:=0; a date; b date; tok uuid:=(p->>'token')::uuid; at timestamptz;
begin
  if uid is null or not app_private.acc_view('milk.docs') then raise exception 'not_allowed' using errcode='42501'; end if;
  if act='partners' then
    return coalesce((select jsonb_agg(x) from (
      select o.code_1c, o.code, o.name,
        (select coalesce(jsonb_agg(jsonb_build_object('id',c.code_1c,'name',c.name,'kind',c.kind) order by c.kind<>'С поставщиком', c.name),'[]') from public.onec_contracts c where c.partner_1c=o.code_1c and not c.deleted) contracts,
        o.main_contract_1c main
      from public.onec_partners o
      where not o.deleted and (q='' or o.name ilike '%'||q||'%' or o.code like '%'||q||'%')
      order by (exists(select from app_private.milk_doc m where m.partner_1c=o.code_1c)) desc,
               (o.parent_1c in ('5aef12e8-698b-11e7-728a-fcaa14c6f79a','9741269e-1a54-11e8-4d93-fcaa14c6f79a')) desc, o.name
      limit 12) x),'[]');
  end if;
  if act='last' then
    return (select to_jsonb(m)-'author'-'token' || jsonb_build_object('price',(select (e.fields->>'price')::numeric from app_private.milk_entry e where e.doc_id=m.id order by e.id desc limit 1))
      from app_private.milk_doc m where m.partner_1c=p->>'partner' and m.void_at is null order by m.at desc limit 1);
  end if;
  if act='list' then
    a:=coalesce((p->>'a')::date,(now() at time zone 'Europe/Kyiv')::date - 10); b:=coalesce((p->>'b')::date,(now() at time zone 'Europe/Kyiv')::date);
    return coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'no',m.no,'at',m.at,'partner',m.partner_name,'contract',m.contract_name,'tariff',m.tariff,'total',m.total,'void',m.void_note,
        'kg',(select sum((e.fields->>'kg')::numeric) from app_private.milk_entry e where e.doc_id=m.id)) order by m.at desc)
      from app_private.milk_doc m where m.day between a and b and (q='' or m.partner_name ilike '%'||q||'%' or m.no ilike '%'||q||'%')),'[]');
  end if;
  if act='get' then
    select * into d from app_private.milk_doc where id=(p->>'id')::bigint; if not found then raise exception 'not_found'; end if;
    return to_jsonb(d)-'token'||jsonb_build_object('lines',(select coalesce(jsonb_agg(jsonb_build_object('kg',e.cells->5,'fat',e.cells->6,'protein',e.cells->7,'basis',e.cells->13,'price',e.cells->14,'sum',e.cells->15) order by e.id),'[]') from app_private.milk_entry e where e.doc_id=d.id),
      'author_name',(select coalesce(u.full_name,u.email) from public.app_users u where u.user_id=d.author));
  end if;
  if act='void' then
    if not app_private.milk_can_edit() then raise exception 'read_only' using errcode='42501'; end if;
    if coalesce(length(btrim(p->>'reason')),0) not between 1 and 500 then raise exception 'milk_invalid'; end if;
    update app_private.milk_doc set void_at=now(),void_by=uid,void_note=btrim(p->>'reason') where id=(p->>'id')::bigint and void_at is null and (author=uid or app_private.is_owner()) returning id into rid;
    if not found then raise exception 'not_found'; end if;
    update app_private.milk_entry set void_at=now(),void_by=uid,void_note=btrim(p->>'reason') where doc_id=rid and void_at is null;
    return to_jsonb(rid);
  end if;
  if act='save' then
    if not app_private.milk_can_edit() then raise exception 'read_only' using errcode='42501'; end if;
    if tok is null then raise exception 'milk_invalid'; end if;
    select id into rid from app_private.milk_doc where token=tok; if found then return (select jsonb_build_object('id',id,'no',no) from app_private.milk_doc where id=rid); end if;
    at:=(p->>'at')::timestamptz;
    if at is null or at>now()+interval '10 minutes' or at<'2023-01-01' then raise exception 'milk_invalid'; end if;
    select * into pr from public.onec_partners where code_1c=p->>'partner' and not deleted; if not found then raise exception 'milk_partner'; end if;
    select * into ct from public.onec_contracts where code_1c=p->>'contract' and partner_1c=pr.code_1c and not deleted;
    tar:=case p->>'tariff' when 'ЗаБасис' then 'По жиру' when 'ЗаНатуру' then 'За натуру' when 'ЗаЖирБелок' then 'По ж\б' end;
    if tar is null or coalesce(p->>'grade','') not in ('Населення','I сорт','II сорт','Вищий сорт','Екстра') or coalesce(p->>'form','') not in ('Первая','Вторая')
       or jsonb_typeof(p->'lines')<>'array' or jsonb_array_length(p->'lines') not between 1 and 30 or length(coalesce(p->>'comment',''))>500 then raise exception 'milk_invalid'; end if;
    perform pg_advisory_xact_lock(hashtextextended('milk_doc_no',0));
    insert into app_private.milk_doc(no,at,day,partner_1c,partner_name,contract_1c,contract_name,warehouse,tariff,grade,form,comment,author,token)
    values('ПМ-'||lpad(((select count(*) from app_private.milk_doc)+1)::text,6,'0'),at,(at at time zone 'Europe/Kyiv')::date,pr.code_1c,pr.name,ct.code_1c,coalesce(ct.name,''),
      left(coalesce(nullif(btrim(p->>'warehouse'),''),'Білики'),100),p->>'tariff',p->>'grade',p->>'form',btrim(coalesce(p->>'comment','')),uid,tok) returning * into d;
    for l in select * from jsonb_array_elements(p->'lines') loop
      f:=jsonb_build_object('who',pr.name,'grade',d.grade,'form',d.form,'kg',l->>'kg','fat',l->>'fat','protein',l->>'protein','price',l->>'price','tariff',tar,'note',d.comment);
      insert into app_private.milk_entry(tab,day,author,fields,cells,doc,token,doc_id)
      values(0,d.day,uid,f,app_private.milk_calc(0,f),d.no||case when n>0 then '/'||(n+1) else '' end,gen_random_uuid(),d.id);
      n:=n+1;
    end loop;
    update app_private.milk_doc set total=(select round(sum((cells->>15)::numeric),2) from app_private.milk_entry where doc_id=d.id) where id=d.id returning total into tot;
    return jsonb_build_object('id',d.id,'no',d.no,'total',tot);
  end if;
  raise exception 'unknown_action';
end $function$;

CREATE OR REPLACE FUNCTION app_private.milk_register(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid:=auth.uid();act text:=p->>'action'; t int:=(p->>'tab')::int; d date:=(p->>'day')::date; j jsonb; rid bigint; payload jsonb:=p->'fields'; ref text:=btrim(p->>'doc'); tok uuid:=(p->>'token')::uuid; a date; b date; offs int:=greatest(coalesce((p->>'offset')::int,0),0);
begin
 if uid is null or not app_private.acc_view('milk.docs') then raise exception 'not_allowed' using errcode='42501';end if;
 if act='init' then
 return jsonb_build_object('last',(select max(day) from app_private.milk_source where tab=0),'tabs',(select jsonb_agg(jsonb_build_object('name',title,'id',tab,'n',expected,'gid',source_gid,'ready',verified,'headers',(select jsonb_agg(cells order by rn) from app_private.milk_source s where s.tab=m.tab and rn<=case m.tab when 3 then 2 when 4 then 2 when 6 then 3 else 1 end)) order by tab) from app_private.milk_sheet m),
 'names',(select jsonb_object_agg(x.tab,x.names) from (select tab,jsonb_agg(distinct cells->>(case tab when 1 then 3 when 3 then 9 else 2 end)) names from app_private.milk_source where day is not null and tab<4 group by tab)x));
 end if;
 if act='save' then
 if not app_private.milk_can_edit() then raise exception 'read_only' using errcode='42501';end if;
 if t is null or t not between 0 and 5 or d is null or d> (now() at time zone 'Europe/Kyiv')::date or d<date '2023-01-01' or tok is null or coalesce(ref,'')='' or length(ref)>100 or length(payload::text)>5000 or jsonb_typeof(payload)<>'object' then raise exception 'milk_invalid';end if;
 perform pg_advisory_xact_lock(hashtextextended('milk.'||t||'.'||d,0));
 select id into rid from app_private.milk_entry where token=tok and author=uid and fields=payload and day=d and tab=t and doc=ref;
 if found then return to_jsonb(rid);end if;
 j:=app_private.milk_calc(t,payload);
 if exists(select from app_private.milk_entry where day=d and tab=t and void_at is null and (t>=4 or (lower(doc)=lower(ref) and lower(fields->>'who')=lower(payload->>'who'))))
 or (t>=4 and exists(select from app_private.milk_source where day=d and tab=t and cells->>2 is not null and not (fx?'2'))) then raise exception 'milk_duplicate';end if;
 if coalesce(p->>'confirm','')<>'yes' and (exists(select from app_private.milk_source where day=d and tab=t and (t>=4 or (lower(cells->>(case t when 1 then 3 when 3 then 9 else 2 end))=lower(j->>(case t when 1 then 3 when 3 then 9 else 2 end)) and cells->(case t when 2 then 6 when 3 then 8 else 5 end)=j->(case t when 2 then 6 when 3 then 8 else 5 end)))) or exists(select from app_private.milk_entry where tab=t and day=d and void_at is null and cells=j)) then raise exception 'milk_similar';end if;
 insert into app_private.milk_entry(tab,day,author,fields,cells,doc,token) values(t,d,uid,payload,j,ref,tok) returning id into rid;
 return to_jsonb(rid);
 end if;
 if act='void' then
 if not app_private.milk_can_edit() then raise exception 'read_only' using errcode='42501';end if;
 if coalesce(length(btrim(p->>'reason')),0) not between 1 and 500 then raise exception 'milk_invalid';end if;
 update app_private.milk_entry set void_at=now(),void_by=uid,void_note=btrim(p->>'reason') where id=(p->>'id')::bigint and (author=uid or app_private.is_owner()) and void_at is null returning id into rid;
 if not found then raise exception 'not_found';end if;return to_jsonb(rid);end if;
 if act='page' and t between 0 and 9 then
 a:=(p->>'a')::date;b:=(p->>'b')::date;
 return (with z as (
 select rn as id,day,false as fresh from app_private.milk_source s where tab=t and (a is null or day>=a) and (b is null or day<=b)
 and (coalesce(p->>'flags','')<>'yes' or exists(select from app_private.milk_flags fl where fl.tab=t and fl.rn=s.rn))
 and (coalesce(p->>'q','')='' or strpos(lower(cells::text),lower(p->>'q'))>0)
 union all select id,day,true from app_private.milk_entry where tab=t and (a is null or day>=a) and (b is null or day<=b) and coalesce(p->>'flags','')<>'yes' and (coalesce(p->>'q','')='' or strpos(lower(doc||' '||cells::text),lower(p->>'q'))>0)
 ),pg as (select * from z order by day desc nulls last,fresh desc,id desc limit 50 offset offs)
 select jsonb_build_object('total',(select count(*) from z),'rows',coalesce(jsonb_agg(jsonb_build_object('id',pg.id,'day',pg.day,'fresh',pg.fresh,'doc',e.doc,'void',e.void_note,'note',e.fields->>'note','cells',coalesce(e.cells,s.cells),
 'fx',(select jsonb_object_agg(x.key,m.formulas->(x.value::int)) from jsonb_each_text(s.fx)x),
 'flags',(select jsonb_agg(jsonb_build_array(col,reason,calc)) from app_private.milk_flags fl where fl.tab=t and fl.rn=s.rn)) order by pg.day desc nulls last,pg.fresh desc,pg.id desc),'[]'::jsonb))
 from pg join app_private.milk_sheet m on m.tab=t left join app_private.milk_source s on not pg.fresh and s.rn=pg.id and s.tab=t left join app_private.milk_entry e on pg.fresh and e.id=pg.id);
 end if;
 if act='day' and d is not null then
 return (select coalesce(jsonb_agg(jsonb_build_object('tab',tab,'cells',cells,'day',day,'derived',derived,'fresh',fresh,'nflags',nflags)),'[]'::jsonb) from (
 select tab,cells,day,fx?'2' derived,false fresh,(select count(*) from app_private.milk_flags fl where fl.tab=s.tab and fl.rn=s.rn) nflags from app_private.milk_source s where (day=d and tab<=5) or(day=d+1 and tab in(4,5))
 union all select tab,cells,day,false,true,0 from app_private.milk_entry where void_at is null and (day=d or(day=d+1 and tab in(4,5))))v);
 end if;
 raise exception 'unknown_action';end $function$;

CREATE OR REPLACE FUNCTION app_private.milk_report_fn(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare n jsonb;
begin
  if auth.uid() is null or not app_private.acc_view('milk.report') then raise exception 'not_allowed' using errcode='42501'; end if;
  with src as (
    select tab, day, cells from app_private.milk_source where day is not null and day <= (now() at time zone 'Europe/Kyiv')::date and tab in (0,2,3,4)
    union all select tab, day, cells from app_private.milk_entry where void_at is null and tab in (0,2,3)
  ), num as (
    select tab, day, cells,
      case when jsonb_typeof(cells->5)='number' then (cells->>5)::numeric end c5, case when jsonb_typeof(cells->6)='number' then (cells->>6)::numeric end c6,
      case when jsonb_typeof(cells->3)='number' then (cells->>3)::numeric end c3, case when jsonb_typeof(cells->8)='number' then (cells->>8)::numeric end c8,
      case when jsonb_typeof(cells->9)='number' then (cells->>9)::numeric end c9, case when jsonb_typeof(cells->11)='number' then (cells->>11)::numeric end c11,
      case when jsonb_typeof(cells->15)='number' then (cells->>15)::numeric end c15, case when jsonb_typeof(cells->14)='number' then (cells->>14)::numeric end c14,
      case when jsonb_typeof(cells->16)='number' then (cells->>16)::numeric end c16, case when jsonb_typeof(cells->2)='number' then (cells->>2)::numeric end c2
    from src
  ), m as (
    select date_trunc('month',day)::date mo,
      sum(c5) filter (where tab=0) in_kg, sum(c15) filter (where tab=0) in_sum, sum(c9) filter (where tab=0) in_units,
      sum(c6) filter (where tab=2) sold_kg, sum(c14) filter (where tab=2) sold_sum,
      sum(c3) filter (where tab=3) used_kg, sum(c8) filter (where tab=3) out_kg,
      sum(c11) filter (where tab=4) prod_fat, sum(c16) filter (where tab=4) pack_fat,
      count(*) filter (where tab=4) days, count(*) filter (where tab=4 and c2>0) measured
    from num group by 1
  ), pr as (
    select extract(year from day)::int y, btrim(cells->>9) product, sum(c8) kg from num where tab=3 and coalesce(btrim(cells->>9),'')<>'' group by 1,2
  ), sup as (
    select extract(year from day)::int y, btrim(cells->>2) who, sum(c5) kg, sum(c15) money from num where tab=0 and coalesce(btrim(cells->>2),'')<>'' group by 1,2
  )
  select jsonb_build_object(
    'months',(select jsonb_agg(jsonb_build_object('m',mo,'in_kg',round(in_kg),'in_sum',round(in_sum),'fat',round(in_units/nullif(in_kg,0),2),'sold_kg',round(sold_kg),'sold_sum',round(sold_sum),
       'used_kg',round(used_kg),'out_kg',round(out_kg),'loss',round((prod_fat-pack_fat)/nullif(prod_fat,0)*100,2),'loss_units',round(prod_fat-pack_fat),'days',days,'measured',measured) order by mo) from m),
    'products',(select jsonb_agg(jsonb_build_object('y',y,'p',product,'kg',round(kg)) order by y, kg desc) from pr where kg>0),
    'suppliers',(select jsonb_agg(jsonb_build_object('y',y,'w',who,'kg',round(kg),'sum',round(money)) order by y, kg desc) from sup where kg>0),
    'archive_to',(select max(day) from app_private.milk_source where tab=0))
  into n;
  return n;
end $function$;

CREATE OR REPLACE FUNCTION app_private.pos_name_set(p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id bigint := (p->>'id')::bigint; v_pt uuid := nullif(p->>'point', '')::uuid; v_term text := upper(nullif(btrim(coalesce(p->>'terminal', '')), '')); v_tid uuid;
begin
  if not (app_private.acc_edit('ref.desks') or app_private.acc_edit('bank.journal')) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_pt is not null and not exists (select 1 from public.cash_points where id = v_pt) then raise exception using errcode = '22023', message = 'bad_point'; end if;
  if v_term is not null then
    if v_term !~ '^[A-Z0-9]{4,20}$' then raise exception using errcode = '22023', message = 'bad_terminal'; end if;
    select id into v_tid from public.pos_terminals where terminal = v_term;
    if v_tid is null then insert into public.pos_terminals (terminal, point_id) values (v_term, v_pt) returning id into v_tid;
    elsif v_pt is not null then update public.pos_terminals set point_id = v_pt, updated_at = now() where id = v_tid; end if;
  end if;
  update public.pos_bank_names set terminal_id = coalesce(v_tid, terminal_id), point_id = case when coalesce(v_tid, terminal_id) is null then v_pt end,
    updated_at = now(), set_by_name = app_private.my_name() where id = v_id;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  if v_tid is null and v_pt is not null then
    update public.pos_terminals set point_id = v_pt, updated_at = now() where id = (select terminal_id from public.pos_bank_names where id = v_id);
  end if;
end $function$;

CREATE OR REPLACE FUNCTION app_private.pos_terminal_save(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid := nullif(p->>'id', '')::uuid; v_term text := upper(btrim(coalesce(p->>'terminal', '')));
  v_pt uuid := nullif(p->>'point', '')::uuid; v_note text := nullif(btrim(coalesce(p->>'note', '')), '');
  v_act boolean := coalesce((p->>'active')::boolean, true);
begin
  if not app_private.acc_edit('ref.desks') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_term !~ '^[A-Z0-9]{4,20}$' then raise exception using errcode = '22023', message = 'bad_terminal'; end if;
  if v_pt is not null and not exists (select 1 from public.cash_points where id = v_pt) then raise exception using errcode = '22023', message = 'bad_point'; end if;
  if length(v_note) > 200 then raise exception using errcode = '22023', message = 'too_long'; end if;
  if exists (select 1 from public.pos_terminals where terminal = v_term and id is distinct from v_id) then raise exception using errcode = '22023', message = 'terminal_exists'; end if;
  if v_id is null then
    insert into public.pos_terminals (terminal, point_id, note, active) values (v_term, v_pt, v_note, v_act) returning id into v_id;
  else
    update public.pos_terminals set terminal = v_term, point_id = v_pt, note = v_note, active = v_act, updated_at = now() where id = v_id;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  end if;
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION app_private.pos_terminals_list()
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not (app_private.acc_view('ref.desks') or app_private.acc_view('bank.journal')) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return json_build_object(
    'terminals', coalesce((select json_agg(json_build_object('id', t.id, 'terminal', t.terminal, 'point_id', t.point_id, 'point', p.name, 'city', p.city,
        'note', t.note, 'active', t.active,
        'names', coalesce((select json_agg(n.bank_name order by n.bank_name) from public.pos_bank_names n where n.terminal_id = t.id), '[]'::json))
      order by t.active desc, p.city nulls last, p.name nulls last, t.terminal)
      from public.pos_terminals t left join public.cash_points p on p.id = t.point_id), '[]'::json),
    'names', coalesce((select json_agg(json_build_object('id', n.id, 'bank_name', n.bank_name, 'point_id', n.point_id, 'point', p.name) order by n.bank_name)
      from public.pos_bank_names n left join public.cash_points p on p.id = n.point_id where n.terminal_id is null), '[]'::json));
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
        from public.cash_ops o where o.kind = 'accountable' and o.cancelled_at is null and o.counterparty_id is not null
      union all
      select o.counterparty_id, l.report_at, 0, l.amount, 0
        from public.cash_advance_lines l join public.cash_ops o on o.id = l.op_id
        where l.cancelled_at is null and o.cancelled_at is null and o.counterparty_id is not null
      union all
      select o.counterparty_id, o.op_at, 0, 0, o.amount
        from public.cash_ops o where o.kind = 'accountable_return' and o.cancelled_at is null and o.counterparty_id is not null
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
          where o.counterparty_id = v_person and o.kind in ('accountable', 'accountable_return') and o.cancelled_at is null
            and o.op_at >= t_from and o.op_at < t_to
          order by o.op_at desc limit 300) d), '[]'::json) end));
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
      and (v_co is null or c.company_id = v_co)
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
    and (v_desk is null or o.desk_id = v_desk) and (v_co is null or o.company_id = v_co) and app_private.desk_ok(o.desk_id);
  insert into pg_temp.rc_docs
  select 'adv', l.id::text, o.id, o.desk_id, null, (l.report_at at time zone 'Europe/Kyiv')::date, l.report_at, o.doc_no::text,
    coalesce(cp.name, o.counterparty_name), co.name, k.name, l.note, l.amount, l.item_id, o.counterparty_id
  from public.cash_advance_lines l join public.cash_ops o on o.id = l.op_id join public.cash_desks k on k.id = o.desk_id
  left join public.counterparties cp on cp.id = o.counterparty_id
  left join public.bank_companies co on co.id = o.company_id
  where l.cancelled_at is null and o.cancelled_at is null and (v_acc is null or o.acc = v_acc) and (l.report_at at time zone 'Europe/Kyiv')::date between v_from and v_to
    and (v_desk is null or o.desk_id = v_desk) and (v_co is null or o.company_id = v_co) and app_private.desk_ok(o.desk_id);

  if v_k is null then
    return json_build_object('from', v_from, 'to', v_to,
      'cells', coalesce((select json_agg(json_build_object('item', item_id, 'mon', mon, 'sum', s, 'n', n))
        from (select item_id, to_char(d, 'YYYY-MM') mon, round(sum(amount), 2) s, count(*) n from pg_temp.rc_docs group by 1, 2) g), '[]'::json),
      'items', coalesce((select json_agg(json_build_object('id', i.id, 'name', i.name_ru, 'grp', i.grp, 'in_costs', i.in_costs, 'active', i.active) order by i.sort, i.id)
        from public.expense_items i), '[]'::json),
      'companies', coalesce((select json_agg(json_build_object('id', c.id, 'name', c.name) order by c.name) from public.bank_companies c where c.active), '[]'::json),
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
    select g.d, g.dt, g.ct, g.amount from app_private.gl_lines g where (v_co is null or g.company_id = v_co) and g.d <= v_to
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
    'companies', coalesce((select json_agg(json_build_object('id', c.id, 'name', c.name) order by c.name) from public.bank_companies c where c.active), '[]'::json));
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
      where (v_co is null or l.company_id = v_co) and l.d between v_from and v_to
        and (l.dt = v_code or l.ct = v_code or left(l.dt, length(v_code)) = v_code and length(v_code) = 2 or left(l.ct, length(v_code)) = v_code and length(v_code) = 2)
      union all
      select 'cash', o.id::text, (o.op_at at time zone 'Europe/Kyiv')::date, o.doc_no, o.counterparty_name, c.name, o.purpose, l.dt, l.ct, l.amount,
        null, o.desk_id
      from app_private.gl_lines l join public.cash_ops o on o.id = l.op_id left join public.bank_companies c on c.id = o.company_id
      where (v_co is null or l.company_id = v_co) and l.d between v_from and v_to
        and app_private.desk_ok(o.desk_id)
        and (l.dt = v_code or l.ct = v_code or left(l.dt, length(v_code)) = v_code and length(v_code) = 2 or left(l.ct, length(v_code)) = v_code and length(v_code) = 2)
    ) u order by d desc, no desc limit 500) x), '[]'::json);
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

CREATE OR REPLACE FUNCTION app_private.spend_cancel(p_id bigint, p_note text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.spend_requests;
begin
  select * into r from public.spend_requests where id = p_id for update;
  if not found then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not ((app_private.acc_edit('spend.all') and r.status in ('draft','pending','approved','rejected','sent'))
       or (r.created_by = auth.uid() and app_private.acc_edit('spend.own') and r.status in ('draft','pending','rejected'))) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  update public.spend_requests set status = 'cancelled', updated_at = now() where id = p_id;
  perform app_private.spend_log(p_id, 'cancelled', p_note);
  return 'cancelled';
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
  if not found or r.status <> 'pending' then raise exception using errcode = '22023', message = 'wrong_status'; end if;
  update public.spend_requests set status = case when p_approve then 'approved' else 'rejected' end,
    decided_by = auth.uid(), decided_by_name = app_private.my_name(), decided_at = now(),
    decision_note = nullif(btrim(coalesce(p_note, '')), ''), updated_at = now()
  where id = p_id;
  perform app_private.spend_log(p_id, case when p_approve then 'approved' else 'rejected' end, p_note);
  return case when p_approve then 'approved' else 'rejected' end;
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

CREATE OR REPLACE FUNCTION app_private.spend_recipients(q text)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v text := btrim(coalesce(q, '')); v_low text; v_digits text;
begin
  if not (app_private.acc_view('spend.own') or app_private.acc_view('spend.all') or app_private.acc_view('cash.journal')) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  v_low := lower(v);
  v_digits := upper(regexp_replace(v, '\s', '', 'g'));
  -- Empty query: the whole list, newest first. One letter: names starting with it.
  -- Two or more: any field of the card (name, other names, code, IBAN: 4-5 digits match its end, 6+ anywhere,
  -- note, main counterparty); "hit" says which field matched, for the drop-down.
  return coalesce((
    select json_agg(x order by x.rank, x.last_op desc nulls last) from (
      select c.id, c.name, c.code, c.kind, c.last_op, m.hit,
             case when v = '' then 2 when c.code = v_digits then 0 when lower(c.name) like v_low || '%' then 1 else 2 end as rank,
             coalesce((select json_agg(json_build_object('iban', a.iban, 'bank', a.bank_name, 'last', a.last_op, 'ops', a.ops, 'main', a.rn = 1, 'manual', a.main_manual) order by a.rn)
                       from (select a.*, row_number() over (order by a.main_manual desc, a.last_op desc nulls last, a.ops desc, a.iban) rn
                               from public.counterparty_accounts a where a.counterparty_id = c.id) a), '[]'::json) as accounts
      from public.counterparties c
      left join public.counterparties p on p.id = c.parent_id
      cross join lateral (
        select case
          when v = '' or length(v) = 1 then null
          when lower(c.name) like '%' || v_low || '%' then 'name'
          when c.code is not null and length(v_digits) >= 3 and c.code like '%' || v_digits || '%' then 'code:' || c.code
          when length(v_digits) >= 4 and v_digits ~ '^[0-9A-Z]+$' then
            (select 'iban:' || a.iban from public.counterparty_accounts a
              where a.counterparty_id = c.id
                and (case when length(v_digits) < 6 then a.iban like '%' || v_digits else a.iban like '%' || v_digits || '%' end)
              order by a.last_op desc nulls last limit 1)
          else null end as h1,
        (select 'alias:' || n from unnest(c.names) n where length(v) >= 2 and lower(n) like '%' || v_low || '%' limit 1) as h2,
        case when length(v) >= 2 and lower(coalesce(c.note, '')) like '%' || v_low || '%' then 'note:' || left(c.note, 80) end as h3,
        case when length(v) >= 2 and p.id is not null and lower(p.name) like '%' || v_low || '%' then 'parent:' || p.name end as h4
      ) hh
      cross join lateral (select coalesce(hh.h1, hh.h2, hh.h3, hh.h4) as hit) m
      where c.kind <> 'bank'
        and (v = ''
             or (length(v) = 1 and lower(c.name) like v_low || '%')
             or (length(v) >= 2 and m.hit is not null))
      order by rank, c.last_op desc nulls last
      limit case when v = '' then 200 else 30 end
    ) x), '[]'::json);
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

CREATE OR REPLACE FUNCTION app_private.spend_set_file(p_id bigint, p_path text, p_name text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.spend_requests;
begin
  select * into r from public.spend_requests where id = p_id for update;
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
      from public.bank_companies co where co.active), '[]'::json),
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
      where coalesce(a.st, 'a') = 'a'), '[]'::json),
    'cash', coalesce((select json_agg(json_build_object('id', d.id, 'name', d.name, 'company_id', d.company_id,
        'currency', d.currency) order by d.name) from public.cash_desks d where d.active), '[]'::json),
    'items', coalesce((select json_agg(json_build_object('id', i.id, 'ru', i.name_ru, 'uk', i.name_uk, 'en', i.name_en) order by i.sort, i.id)
      from public.expense_items i where i.active), '[]'::json),
    'can_pay', is_pay,
    'is_owner', app_private.is_boss()
  );
end $function$;

CREATE OR REPLACE FUNCTION public.abank_status()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not (coalesce(app_private.is_owner(), false) or coalesce(app_private.acc_view('bank.journal'), false)) then raise exception 'not_allowed'; end if;
  return jsonb_build_object(
    'stage', (select stage from bank_private.abank_switch where id = 1),
    'companies', coalesce((select jsonb_agg(jsonb_build_object('tax_id', a.tax_id, 'name', coalesce(c.name, a.note),
        'status', case when not a.enabled or (select stage from bank_private.abank_switch where id = 1) < 1 or t.disabled then 'выключено'
                       when t.tax_id is null then 'нет токена' else t.status end,
        'enabled', a.enabled and (select stage from bank_private.abank_switch where id = 1) >= 1,
        'last_ok_at', t.last_ok_at, 'last_error', t.last_error,
        'new_token_waiting', t.new_secret_name is not null,
        'pilot_tail', right(t.pilot_iban, 4), 'load_from', t.load_from, 'load_to', t.load_to,
        'accounts', (select count(*) from public.bank_connections bc where bc.owner_tax_id = a.tax_id and bc.provider = 'abank'),
        'rejects', (select count(*) from bank_private.abank_rejects r where r.tax_id = a.tax_id and r.resolved_at is null),
        'last_payments_at', (select max(r.at) from bank_private.abank_runs r where r.tax_id = a.tax_id and r.kind = 'payments' and r.ok))
      order by a.tax_id)
      from bank_private.abank_allowed a left join public.bank_companies c on c.tax_id = a.tax_id left join bank_private.abank_tokens t on t.tax_id = a.tax_id), '[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION public.cash_item_names(p jsonb DEFAULT '{}'::jsonb)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(json_agg(n order by n), '[]'::json) from (
    select distinct n from (
      select i.name_ru n from public.expense_items i where i.active
      union all select o.onec->>'item' from public.cash_ops o where o.onec ? 'item'
      union all select e->>'item' from public.cash_ops o, jsonb_array_elements(coalesce(o.onec->'pays', '[]'::jsonb)) e where o.onec ? 'pays'
    ) a where n is not null and n <> '' and (coalesce(p->>'q', '') = '' or n ilike '%' || (p->>'q') || '%')
      and app_private.acc_view('cash.journal')
    limit 200) b
$function$;

CREATE OR REPLACE FUNCTION public.exchange_1c_match()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when not app_private.acc_view('sys.exchange') then null else jsonb_build_object(
    'orgs', (select count(*) from public.onec_orgs where not deleted),
    'orgs_matched', (select count(*) from public.onec_orgs where not deleted and company_id is not null),
    'orgs_missing', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'code', tax_key) order by name) from public.onec_orgs where not deleted and company_id is null), '[]'),
    'ours_missing', coalesce((select jsonb_agg(jsonb_build_object('name', b.name, 'code', b.tax_id) order by b.name) from public.bank_companies b
       where not exists (select 1 from public.onec_orgs o where o.company_id = b.id and not o.deleted)), '[]'),
    'partners', (select count(*) from public.onec_partners where not deleted),
    'partners_matched', (select count(*) from public.onec_partners where not deleted and counterparty_id is not null),
    'partners_no_code', (select count(*) from public.onec_partners where not deleted and tax_key is null),
    'contracts', (select count(*) from public.onec_contracts where not deleted),
    'contracts_priced', (select count(*) from public.onec_contracts where not deleted and price_type_id is not null)) end $function$;

CREATE OR REPLACE FUNCTION public.exchange_1c_status()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when not app_private.acc_view('sys.exchange') then null else jsonb_build_object(
    'login', s.login, 'has_password', s.pass_hash is not null, 'price_type_id', s.price_type_id,
    'owner', exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.role = 'owner'),
    'price_types', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name,
       'n', (select count(*) from public.goods_prices gp where gp.price_type_id = t.id)) order by t.id) from public.price_types t), '[]'),
    'goods', (select count(*) from public.goods where code_1c is not null),
    'last', coalesce((select jsonb_agg(x order by (x->>'at') desc) from (select jsonb_build_object('at', l.at, 'kind', l.kind, 'mode', l.mode,
       'file', l.filename, 'ok', l.ok, 'note', l.note) x from public.exchange_1c_log l order by l.at desc limit 12) z), '[]')) end
  from app_private.exchange_1c_settings s where s.id = 1 $function$;

CREATE OR REPLACE FUNCTION public.fleet_ref(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare last timestamptz;
begin
  if not app_private.acc_view('fleet') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select max(synced_at) into last from public.fleet_routes;
  if last is null or last < now() - interval '1 hour' or coalesce((p->>'sync')::boolean, false) then perform app_private.fleet_sync(); end if;
  return jsonb_build_object(
    'manage', app_private.fleet_manage(),
    'synced', (select max(synced_at) from public.fleet_routes),
    'vehicles', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'code', v.code, 'name', v.name, 'model', v.model, 'plate', v.plate, 'vin', v.vin,
        'year', v.year, 'trailer', v.trailer, 'place', v.place, 'driver_id', v.driver_id, 'driver', d.name,
        'own', coalesce(v.own, v.own_auto), 'own_set', v.own is not null, 'fuel', v.fuel, 'tank_l', v.tank_l, 'norm_l100', v.norm_l100,
        'insurance_until', v.insurance_until, 'inspection_until', v.inspection_until, 'note', v.note, 'active', v.active and not v.removed_1c,
        'routes', (select string_agg(r.name, ', ' order by r.docs60 desc) from public.fleet_routes r where r.vehicle_id = v.id and r.docs60 > 0))
        order by v.code) from public.fleet_vehicles v left join public.fleet_drivers d on d.id = v.driver_id), '[]'),
    'drivers', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'code', d.code, 'name', d.name, 'vehicle_id', d.vehicle_id,
        'vehicle', concat_ws(' ', v.name, v.plate), 'employee_id', d.employee_id, 'employee', e.full_name, 'user_id', d.user_id, 'user', u.full_name,
        'phone', d.phone, 'note', d.note, 'active', d.active and not d.removed_1c,
        'routes', (select string_agg(r.name, ', ' order by r.docs60 desc) from public.fleet_routes r where r.driver_id = d.id and r.docs60 > 0))
        order by d.code) from public.fleet_drivers d left join public.fleet_vehicles v on v.id = d.vehicle_id
        left join public.employees e on e.id = d.employee_id left join public.app_users u on u.user_id = d.user_id), '[]'),
    'routes', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'code', r.code, 'name', r.name, 'grp', r.grp,
        'vehicle_id', r.vehicle_id, 'vehicle', concat_ws(' ', v.name, v.plate), 'driver_id', r.driver_id, 'driver', d.name,
        'ttn_vehicle', (select concat_ws(' ', tv.name, tv.plate) from public.fleet_vehicles tv where tv.id = r.ttn_vehicle_id),
        'ttn_driver', (select td.name from public.fleet_drivers td where td.id = r.ttn_driver_id),
        'desk_id', r.desk_id, 'desk', k.name, 'price', r.price, 'extra_point', r.extra_point, 'docs60', r.docs60, 'last_doc', r.last_doc,
        'points', (select count(*) from public.fleet_route_points rp where rp.route_id = r.id and not rp.hidden and (rp.docs60 > 0 or rp.manual)),
        'note', r.note, 'active', r.active and not r.removed_1c) order by (r.docs60 > 0) desc, r.grp nulls first, r.code)
        from public.fleet_routes r left join public.fleet_vehicles v on v.id = r.vehicle_id left join public.fleet_drivers d on d.id = r.driver_id
        left join public.cash_desks k on k.id = r.desk_id), '[]'),
    'desks', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name) order by k.name) from public.cash_desks k where k.active), '[]'),
    'employees', case when app_private.fleet_manage() then coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.full_name, 'pos', e.position) order by e.full_name)
        from public.employees e where e.fired_on is null), '[]') end,
    'users', case when app_private.fleet_manage() then coalesce((select jsonb_agg(jsonb_build_object('id', u.user_id, 'name', coalesce(nullif(u.full_name,''), u.email)) order by u.full_name)
        from public.app_users u where u.status = 'active'), '[]') end);
end $function$;

CREATE OR REPLACE FUNCTION public.fleet_route_points(p_route bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when not app_private.acc_view('fleet') then null else coalesce((select jsonb_agg(jsonb_build_object(
    'cp_id', c.id, 'name', c.name, 'code', c.no_1c, 'kind', c.kind, 'docs60', rp.docs60, 'last_doc', rp.last_doc, 'hidden', rp.hidden, 'manual', rp.manual)
    order by rp.hidden, rp.sort, c.name)
    from public.fleet_route_points rp join public.counterparties c on c.id = rp.counterparty_id
   where rp.route_id = p_route and (rp.docs60 > 0 or rp.manual)), '[]') end $function$;

CREATE OR REPLACE FUNCTION public.fleet_shift_get(p_id bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when exists (select 1 from public.fleet_shifts s where s.id = p_id and app_private.acc_view('fleet')
    and (app_private.fleet_manage() or app_private.is_director() or s.driver_id = app_private.fleet_me()))
  then app_private.fleet_shift_json(p_id) end $function$;

CREATE OR REPLACE FUNCTION public.fleet_shifts_list(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me bigint := app_private.fleet_me(); a date := coalesce(nullif(p->>'from', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  b date := coalesce(nullif(p->>'to', '')::date, a);
begin
  if not app_private.acc_view('fleet') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return coalesce((select jsonb_agg(app_private.fleet_shift_json(s.id) - 'stops' - 'costs' order by s.started_at desc)
    from public.fleet_shifts s where s.day between a and b and s.status <> 'cancelled'
     and (app_private.fleet_manage() or app_private.is_director() or s.driver_id = me)), '[]');
end $function$;

CREATE OR REPLACE FUNCTION public.goods_card(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare g public.goods; d jsonb; v_grp text; v_units jsonb; v_prices jsonb; v_stock text; v_rep text;
begin
  if not app_private.acc_view_any(array['ref.goods','sales.orders']) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into g from public.goods where id = (p->>'id')::bigint;
  if g.id is null then return null; end if;
  select r.data into d from public.onec_raw r where r.meta = 'Справочник.Номенклатура' and r.id = g.code_1c;
  with recursive up as (select gg.id, gg.parent_id, gg.name, 1 n from public.goods_groups gg where gg.id = g.group_id
    union all select gg.id, gg.parent_id, gg.name, up.n + 1 from public.goods_groups gg join up on gg.id = up.parent_id where up.n < 10)
  select string_agg(name, ' / ' order by n desc) into v_grp from up;
  v_stock := split_part(coalesce(d->>'ЕдиницаХраненияОстатков', ''), ':', 2);
  v_rep := split_part(coalesce(d->>'ЕдиницаДляОтчетов', ''), ':', 2);
  select coalesce(jsonb_agg(jsonb_build_object('name', u.data->>'Наименование', 'code', u.data->>'Код',
      'coef', (u.data->>'Коэффициент')::numeric, 'weight', nullif((u.data->>'Вес')::numeric, 0), 'volume', nullif((u.data->>'Объем')::numeric, 0),
      'stock', u.id = v_stock, 'report', u.id = v_rep)
      order by (u.data->>'Коэффициент')::numeric, u.data->>'Наименование'), '[]')
    into v_units
    from public.onec_raw u
    where g.code_1c is not null and u.meta = 'Справочник.ЕдиницыИзмерения'
      and u.data->>'Владелец' = 'Справочник.Номенклатура:' || g.code_1c
      and not coalesce((u.data->>'ПометкаУдаления')::boolean, false);
  select coalesce(jsonb_agg(jsonb_build_object('type', pt.name, 'price', gp.price, 'at', gp.updated_at) order by pt.name), '[]') into v_prices
    from public.goods_prices gp join public.price_types pt on pt.id = gp.price_type_id where gp.goods_id = g.id;
  return jsonb_build_object('id', g.id, 'from_1c', g.code_1c is not null, 'in_1c', d is not null,
    'no', g.no_1c, 'name', g.name, 'full_name', nullif(btrim(d->>'НаименованиеПолное'), ''), 'article', g.article,
    'group', v_grp, 'active', g.active,
    'kind', app_private.onec_ref_name(d->>'ВидНоменклатуры'),
    'nom_group', app_private.onec_ref_name(d->>'НоменклатурнаяГруппа'),
    'category', app_private.onec_ref_name(d->>'КатегорияНоменклатуры'),
    'vat', nullif(split_part(coalesce(d->>'СтавкаНДС', ''), ':', 2), ''),
    'service', coalesce((d->>'Услуга')::boolean, false), 'weighed', coalesce((d->>'Весовой')::boolean, false),
    'base_unit', coalesce(app_private.onec_ref_name(d->>'БазоваяЕдиницаИзмерения'), g.unit),
    'comment', nullif(btrim(d->>'Комментарий'), ''),
    'units', v_units, 'prices', v_prices);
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
      join public.employees e on e.id = (r->>'e')::bigint
      left join lateral (select x.id, x.code from public.counterparties x
          where x.id = e.counterparty_id
             or (e.counterparty_id is null and upper(x.name) like upper('%' || split_part(e.full_name, ' ', 1) || ' ' || split_part(e.full_name, ' ', 2) || '%')
                 and x.code ~ '^\d{10}$')
          order by (x.id = e.counterparty_id) desc limit 1) cp on true
      left join lateral (select a.iban from public.counterparty_accounts a where a.counterparty_id = cp.id and a.iban ~ '^UA'
          order by a.main_manual desc nulls last, a.ops desc nulls last limit 1) ca on true
      where coalesce((r->>'fop_sum')::numeric, 0) > 0), '[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION public.payroll_acts_setup(p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not app_private.acc_edit('salary.sheet') or not app_private.is_owner() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  update public.payroll_settings set
    customer_id = case when p ? 'customer_id' then nullif(p->>'customer_id', '')::uuid else customer_id end,
    service = case when p ? 'service' then nullif(btrim(p->>'service'), '') else service end,
    updated_at = now()
  where id = 1;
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
      where (k.created_at at time zone 'Europe/Kiev')::date >= m0
        and (k.created_at at time zone 'Europe/Kiev')::date < (m0 + interval '1 month')::date), '[]'::jsonb));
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
  r := app_private.payroll_rows(m0);
  return jsonb_build_object('month', m0, 'is_owner', app_private.is_owner(),
    'calc', app_private.payroll_calc_of(m0), 'rules', app_private.payroll_rules_of(m0),
    'sheet', case when s.id is null then jsonb_build_object('status', 'draft') else jsonb_build_object('id', s.id, 'number', 'ЗП' || lpad(s.id::text, 7, '0'), 'status', s.status,
      'sent_at', s.sent_at, 'sent_by', (select u.full_name from public.app_users u where u.user_id = s.sent_by),
      'approved_at', s.approved_at, 'approved_by', (select u.full_name from public.app_users u where u.user_id = s.approved_by)) end,
    'lines', r,
    'totals', (select jsonb_object_agg(k, v) from (select k, sum(coalesce((l->>k)::numeric, 0)) v from jsonb_array_elements(r) l,
       unnest(array['hours','night','base','night_pay','topup','bonus','tax','accrued','vacation','card','adv','pdfo','vs','esv','fine','withheld','paid_req','rest','cost']) k group by k) q));
end $function$;

CREATE OR REPLACE FUNCTION public.payroll_set(p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m0 date := date_trunc('month', (p->>'month')::date)::date; v_f text := p->>'f'; v numeric; v_sid bigint; v_st text;
begin
  if not app_private.acc_edit('salary.sheet') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_f not in ('bonus', 'vacation', 'card', 'adv', 'fine', 'paid_req') then raise exception using errcode = '22023', message = 'bad_field'; end if;
  v := coalesce(nullif(p->>'v', '')::numeric, 0);
  if v < 0 or v > 10000000 then raise exception using errcode = '22023', message = 'bad_amount'; end if;
  select id, status into v_sid, v_st from public.payroll_sheets where month = m0;
  if v_st is not null and v_st <> 'draft' then raise exception using errcode = '22023', message = 'locked'; end if;
  if v_sid is null then insert into public.payroll_sheets(month) values (m0) returning id into v_sid; end if;
  insert into public.payroll_lines(sheet_id, employee_id) values (v_sid, (p->>'e')::bigint) on conflict do nothing;
  execute format('update public.payroll_lines set %I = $1 where sheet_id = $2 and employee_id = $3 and %I is distinct from $1', v_f, v_f)
    using round(v, 2), v_sid, (p->>'e')::bigint;
  update public.payroll_sheets set updated_at = now() where id = v_sid;
end $function$;

CREATE OR REPLACE FUNCTION public.payroll_set_calc(p jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m0 date := date_trunc('month', (p->>'month')::date)::date; v text := p->>'calc'; s public.payroll_sheets;
begin
  if not app_private.acc_edit('salary.sheet') or not app_private.is_owner() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v not in ('law', 'file') then raise exception using errcode = '22023', message = 'bad_status'; end if;
  select * into s from public.payroll_sheets where month = m0;
  if s.id is null then insert into public.payroll_sheets(month, calc) values (m0, v); return v; end if;
  if s.status <> 'draft' then raise exception using errcode = '22023', message = 'locked'; end if;
  update public.payroll_sheets set calc = v, updated_at = now() where id = s.id and calc is distinct from v;
  return v;
end $function$;

CREATE OR REPLACE FUNCTION public.payroll_status(p jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m0 date := date_trunc('month', (p->>'month')::date)::date; v_to text := p->>'to'; s public.payroll_sheets; r jsonb;
begin
  if not app_private.acc_edit('salary.sheet') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into s from public.payroll_sheets where month = m0;
  if s.id is null then insert into public.payroll_sheets(month, calc) values (m0, app_private.payroll_calc_of(m0)) returning * into s; end if;
  if v_to = 'pending' then
    if s.status <> 'draft' then raise exception using errcode = '22023', message = 'bad_status'; end if;
    if s.calc = 'law' and app_private.payroll_rules_of(m0) is null then raise exception using errcode = '22023', message = 'no_rules'; end if;
    r := app_private.payroll_rows(m0);
    if exists (select 1 from jsonb_array_elements(r) l where (l->>'hours')::numeric + (l->>'night')::numeric > 0 and l->>'rate' is null) then
      raise exception using errcode = '22023', message = 'no_rate'; end if;
    insert into public.payroll_lines(sheet_id, employee_id, fz_hours, fz_night, fz_rate, fz_adv, fz_card)
    select s.id, (l->>'e')::bigint, (l->>'hours')::numeric, (l->>'night')::numeric, nullif(l->>'rate', '')::numeric, nullif(l->>'adv_auto', '')::numeric,
           nullif(l->>'card_set', '')::numeric from jsonb_array_elements(r) l
    on conflict (sheet_id, employee_id) do update set fz_hours = excluded.fz_hours, fz_night = excluded.fz_night, fz_rate = excluded.fz_rate,
      fz_adv = excluded.fz_adv, fz_card = excluded.fz_card;
    update public.payroll_sheets set status = 'pending', sent_by = auth.uid(), sent_at = now(), updated_at = now(),
      rules = case when s.calc = 'law' then app_private.payroll_rules_of(m0) end where id = s.id;
  elsif v_to = 'approved' then
    if not app_private.is_owner() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    if s.status <> 'pending' then raise exception using errcode = '22023', message = 'bad_status'; end if;
    update public.payroll_sheets set status = 'approved', approved_by = auth.uid(), approved_at = now(), updated_at = now() where id = s.id;
  elsif v_to = 'draft' then
    if s.status = 'draft' then return 'draft'; end if;
    if s.status = 'approved' and not app_private.is_owner() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    update public.payroll_lines set fz_hours = null, fz_night = null, fz_rate = null, fz_adv = null, fz_card = null where sheet_id = s.id;
    update public.payroll_sheets set status = 'draft', approved_by = null, approved_at = null, rules = null, updated_at = now() where id = s.id;
  else raise exception using errcode = '22023', message = 'bad_status';
  end if;
  return v_to;
end $function$;

CREATE OR REPLACE FUNCTION public.person_card(p_cp bigint DEFAULT NULL::bigint, p_id bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_tax text; v_name text; v_pid bigint; v_link bigint;
begin
  if not ((select app_private.acc_view('ref.persons')) or (select app_private.acc_view('ref.persons')) or (select app_private.acc_view('ref.staff'))) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if p_cp is not null then
    select c.code, c.name, c.person_id into v_tax, v_name, v_link from public.counterparties c where c.id = p_cp;
    v_pid := v_link;
    if v_pid is null then
      if v_tax is null or v_tax !~ '^\d{10}$' then return null; end if;
      select id into v_pid from public.persons where tax_id = v_tax;
    end if;
  else v_pid := p_id; end if;
  if v_pid is null then
    return jsonb_build_object('person', null, 'tax_id', v_tax, 'suggest_name', v_name, 'can_edit', app_private.person_can_edit());
  end if;
  return (select jsonb_build_object(
    'person', to_jsonb(p) - 'created_at' - 'updated_at',
    'can_edit', app_private.person_can_edit(),
    'contacts', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'value', x.value, 'source', x.source, 'at', x.created_at) order by x.kind, x.created_at)
       from public.person_contacts x where x.person_id = p.id), '[]'),
    'users', coalesce((select jsonb_agg(jsonb_build_object('name', u.full_name, 'email', u.email, 'phone', u.phone, 'status', u.status))
       from public.app_users u where u.person_id = p.id), '[]'),
    'staff', l->'staff', 'cps', l->'cps', 'fops', l->'fops', 'onec', l->'onec')
    from public.persons p, lateral (select app_private.person_links(p.id) l) x where p.id = v_pid);
end $function$;

CREATE OR REPLACE FUNCTION public.person_find(p_q text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare q text := btrim(coalesce(p_q, '')); d text := regexp_replace(coalesce(p_q, ''), '\D', '', 'g');
begin
  if not app_private.acc_view('ref.persons') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if length(q) < 2 then return '[]'; end if;
  return coalesce((select jsonb_agg(r) from (
    select distinct on (coalesce(x.tax_id, 'p' || x.person_id::text)) x.* from (
      select p.id person_id, p.full_name name, p.tax_id, 1 ord from public.persons p
        where p.full_name ilike '%' || q || '%' or (length(d) >= 3 and p.tax_id like d || '%')
      union all
      select p.id, p.full_name, p.tax_id, 1 from public.onec_persons o join public.persons p on p.id = o.person_id
        where length(d) >= 3 and o.code like '%' || d
      union all
      select (select id from public.persons where tax_id = b.tax_id), regexp_replace(b.name, '^\s*ФОП\s+', '', 'i'), b.tax_id, 2 from public.bank_companies b
        where b.tax_id ~ '^\d{10}$' and (b.name ilike '%' || q || '%' or (length(d) >= 3 and b.tax_id like d || '%'))
      union all
      select coalesce(c.person_id, (select id from public.persons where tax_id = c.code)), regexp_replace(c.name, '^\s*ФОП\s+', '', 'i'), case when c.code ~ '^\d{10}$' then c.code end, 3
        from public.counterparties c
        where (c.code ~ '^\d{10}$' or c.person_id is not null)
          and (c.name ilike '%' || q || '%' or (length(d) >= 3 and (c.code like d || '%' or c.no_1c like '%' || d)))
    ) x where x.tax_id is not null or x.person_id is not null
    order by coalesce(x.tax_id, 'p' || x.person_id::text), x.ord limit 20) r), '[]');
end $function$;

CREATE OR REPLACE FUNCTION public.person_link(p_person bigint, p_user uuid DEFAULT NULL::uuid, p_employee bigint DEFAULT NULL::bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not app_private.acc_edit('ref.persons') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if p_user is not null then update public.app_users set person_id = p_person where user_id = p_user; end if;
  if p_employee is not null then update public.employees set person_id = p_person where id = p_employee; end if;
end $function$;

CREATE OR REPLACE FUNCTION public.person_link_cp(p_person bigint, p_cp bigint, p_on boolean DEFAULT true)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not app_private.acc_edit('ref.persons') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if p_on then update public.counterparties set person_id = p_person where id = p_cp;
  else update public.counterparties set person_id = null where id = p_cp and person_id = p_person; end if;
end $function$;

CREATE OR REPLACE FUNCTION public.person_link_emp(p_person bigint, p_emp bigint, p_on boolean DEFAULT true)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not app_private.acc_edit('ref.persons') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if p_on then update public.employees set person_id = p_person where id = p_emp;
  else update public.employees set person_id = null where id = p_emp and person_id = p_person; end if;
end $function$;

CREATE OR REPLACE FUNCTION public.person_link_user(p_user uuid, p_person bigint DEFAULT NULL::bigint, p_tax text DEFAULT NULL::text, p_name text DEFAULT NULL::text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id bigint := p_person; v_tax text := nullif(regexp_replace(coalesce(p_tax, ''), '\D', '', 'g'), '');
begin
  if not app_private.acc_edit('sys.users') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_id is null and v_tax is not null then
    if v_tax !~ '^\d{10}$' then raise exception using errcode = '22023', message = 'bad_tax_id'; end if;
    select id into v_id from public.persons where tax_id = v_tax;
    if v_id is null then
      if length(btrim(coalesce(p_name, ''))) < 2 then raise exception using errcode = '22023', message = 'bad_name'; end if;
      insert into public.persons(full_name, tax_id) values (btrim(p_name), v_tax) returning id into v_id;
    end if;
  end if;
  update public.app_users set person_id = v_id where user_id = p_user;
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION public.person_skip(p_subject text, p_target text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not app_private.acc_edit('ref.persons') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if p_subject !~ '^(p|u|cp):[0-9a-f-]+$' or p_target !~ '^(cp|emp|p|tax):[0-9a-f-]+$' then raise exception using errcode = '22023', message = 'bad_value'; end if;
  insert into public.person_link_skips(subject, target) values (p_subject, p_target) on conflict do nothing;
end $function$;

CREATE OR REPLACE FUNCTION public.person_suggest_cp(p_cp bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_pid bigint; v_code text; v_name text;
begin
  if not app_private.acc_view('ref.persons') then return null; end if;
  select person_id, code, name into v_pid, v_code, v_name from public.counterparties where id = p_cp;
  if v_pid is null and v_code ~ '^\d{10}$' then select id into v_pid from public.persons where tax_id = v_code; end if;
  if v_pid is not null then return jsonb_build_object('person_id', v_pid, 'similar', app_private.person_similar(v_pid)); end if;
  if v_code ~ '^\d{10}$' then return jsonb_build_object('person_id', null, 'people', '[]'::jsonb); end if;
  return jsonb_build_object('person_id', null, 'people', app_private.persons_like(v_name, 'cp:' || p_cp));
end $function$;

CREATE OR REPLACE FUNCTION public.person_suggest_users()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when not app_private.acc_view('sys.users') then '{}'::jsonb else coalesce((select jsonb_object_agg(u.user_id::text, s) from (
    select u.user_id, case when u.person_id is not null then app_private.person_similar(u.person_id)
      else app_private.persons_like(u.full_name, 'u:' || u.user_id) end s
    from public.app_users u where u.status in ('active', 'pending')) u where jsonb_array_length(u.s) > 0), '{}'::jsonb) end $function$;

CREATE OR REPLACE FUNCTION public.person_users()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when not app_private.acc_view('sys.users') then '{}'::jsonb else coalesce(
    (select jsonb_object_agg(u.user_id::text, app_private.person_links(u.person_id)) from public.app_users u where u.person_id is not null), '{}'::jsonb) end $function$;

CREATE OR REPLACE FUNCTION public.sales_catalog(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with t as (select app_private.client_price_type(nullif(p->>'client','')::bigint) pt)
  select case when not app_private.acc_view('sales.orders') then null else coalesce((select jsonb_agg(jsonb_build_object(
    'id', g.id, 'no', g.no_1c, 'name', g.name, 'article', g.article, 'unit', g.unit,
    'price', coalesce((select gp.price from public.goods_prices gp, t where gp.goods_id = g.id and gp.price_type_id = t.pt), g.price),
    'group', gg.name, 'gno', gg.no_1c, 'gid', gg.id, 'active', g.active, 'stock_1c', g.stock_1c)
    order by gg.sort, gg.name nulls last, g.sort, g.name)
  from public.goods g left join public.goods_groups gg on gg.id = g.group_id
  where g.active or coalesce((p->>'all')::boolean, false)), '[]') end $function$;

CREATE OR REPLACE FUNCTION public.sales_clients(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_ag bigint := app_private.my_agent(); v_q text := lower(btrim(coalesce(p->>'q','')));
begin
  if not app_private.acc_view('sales.orders') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return coalesce((select jsonb_agg(x order by x->>'route' nulls last, (x->>'sort')::int, x->>'name') from (
    select jsonb_build_object('id', c.id, 'name', c.name, 'code', c.code, 'kind', c.kind,
      'route_id', rc.route_id, 'route', r.name, 'sort', coalesce(rc.sort, 0)) x
    from public.counterparties c
    left join lateral (select rc.route_id, rc.sort from public.route_clients rc join public.sales_routes r2 on r2.id = rc.route_id
      where rc.counterparty_id = c.id and (v_ag is null or r2.agent_id = v_ag) order by rc.sort limit 1) rc on true
    left join public.sales_routes r on r.id = rc.route_id
    where (rc.route_id is not null or (v_ag is null and c.kind in ('buyer','external','shop')))
      and (v_q = '' or lower(c.name) like '%' || v_q || '%' or c.code like v_q || '%')
    limit 2000) s), '[]');
end $function$;

CREATE OR REPLACE FUNCTION public.sales_order_get(p_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_ag bigint := app_private.my_agent(); r jsonb;
begin
  if not app_private.acc_view('sales.orders') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select jsonb_build_object('id', o.id, 'no', o.no, 'date', o.order_date, 'ship', o.ship_date, 'status', o.status, 'total', o.total,
    'cp_id', o.counterparty_id, 'cp', c.name, 'agent_id', o.agent_id, 'agent', a.name, 'route_id', o.route_id, 'route', r.name,
    'comment', o.comment, 'created_at', o.created_at,
    'can_edit', (o.status = 'new' and (v_ag is null or o.agent_id = v_ag) and not coalesce(app_private.is_director(), false))
      or (o.status = 'accepted' and app_private.sales_manage()),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('goods_id', l.goods_id, 'name', g.name, 'unit', g.unit,
       'qty', l.qty, 'price', l.price, 'sum', l.sum) order by l.sort, l.id)
       from public.sales_order_lines l join public.goods g on g.id = l.goods_id where l.order_id = o.id), '[]')) into r
  from public.sales_orders o join public.counterparties c on c.id = o.counterparty_id
  left join public.sales_agents a on a.id = o.agent_id left join public.sales_routes r on r.id = o.route_id
  where o.id = p_id and (v_ag is null or o.agent_id = v_ag);
  return r;
end $function$;

CREATE OR REPLACE FUNCTION public.sales_order_save(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_ag bigint := app_private.my_agent(); v_mgr boolean := app_private.sales_manage();
  v_id bigint := nullif(p->>'id','')::bigint; v_cp bigint := nullif(p->>'counterparty_id','')::bigint;
  v_route bigint; v_agent bigint; o record; l jsonb; v_g record; n int := 0; v_qty numeric; v_pt bigint; v_price numeric;
begin
  if not app_private.acc_edit('sales.orders') or coalesce(app_private.is_director(), false) then
    raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_cp is null then raise exception using errcode = '22023', message = 'no_client'; end if;
  if jsonb_typeof(p->'lines') <> 'array' or jsonb_array_length(p->'lines') = 0 then
    raise exception using errcode = '22023', message = 'no_lines'; end if;
  if v_ag is not null then
    select rc.route_id into v_route from public.route_clients rc join public.sales_routes r on r.id = rc.route_id
      where rc.counterparty_id = v_cp and r.agent_id = v_ag and (nullif(p->>'route_id','') is null or rc.route_id = (p->>'route_id')::bigint)
      order by rc.sort limit 1;
    if v_route is null then raise exception using errcode = '42501', message = 'not_your_client'; end if;
    v_agent := v_ag;
  else
    v_route := nullif(p->>'route_id','')::bigint;
    v_agent := coalesce(nullif(p->>'agent_id','')::bigint, (select r.agent_id from public.sales_routes r where r.id = v_route));
  end if;
  if v_id is null then
    insert into public.sales_orders (counterparty_id, route_id, agent_id, ship_date, comment)
    values (v_cp, v_route, v_agent, nullif(p->>'ship','')::date, nullif(btrim(coalesce(p->>'comment','')), ''))
    returning id into v_id;
  else
    select * into o from public.sales_orders where id = v_id for update;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
    if not ((o.status = 'new' and (v_ag is null or o.agent_id = v_ag)) or (o.status = 'accepted' and v_mgr)) then
      raise exception using errcode = '42501', message = 'locked'; end if;
    update public.sales_orders set counterparty_id = v_cp, route_id = v_route, agent_id = v_agent,
      ship_date = nullif(p->>'ship','')::date, comment = nullif(btrim(coalesce(p->>'comment','')), ''), updated_at = now()
    where id = v_id;
    delete from public.sales_order_lines where order_id = v_id;
  end if;
  v_pt := app_private.client_price_type(v_cp);
  for l in select * from jsonb_array_elements(p->'lines') loop
    v_qty := nullif(l->>'qty','')::numeric;
    if v_qty is null or v_qty <= 0 then continue; end if;
    select id, price, active into v_g from public.goods where id = (l->>'goods_id')::bigint;
    if not found or not v_g.active then raise exception using errcode = '22023', message = 'bad_goods'; end if;
    v_price := coalesce((select gp.price from public.goods_prices gp where gp.goods_id = v_g.id and gp.price_type_id = v_pt), v_g.price);
    n := n + 1;
    insert into public.sales_order_lines (order_id, goods_id, qty, price, sort) values (v_id, v_g.id, v_qty, v_price, n);
  end loop;
  if n = 0 then raise exception using errcode = '22023', message = 'no_lines'; end if;
  update public.sales_orders set total = (select coalesce(sum(sum), 0) from public.sales_order_lines where order_id = v_id) where id = v_id;
  return public.sales_order_get(v_id);
end $function$;

CREATE OR REPLACE FUNCTION public.sales_order_status(p_id bigint, p_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_ag bigint := app_private.my_agent(); o record;
begin
  if not app_private.acc_edit('sales.orders') or coalesce(app_private.is_director(), false) then
    raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into o from public.sales_orders where id = p_id for update;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  if p_status not in ('new','accepted','shipped','cancelled') then raise exception using errcode = '22023', message = 'bad_status'; end if;
  if v_ag is not null then
    if not (o.agent_id = v_ag and o.status = 'new' and p_status = 'cancelled') then
      raise exception using errcode = '42501', message = 'not_allowed'; end if;
  elsif not app_private.sales_manage() then raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  update public.sales_orders set status = p_status, updated_at = now() where id = p_id;
  return public.sales_order_get(p_id);
end $function$;

CREATE OR REPLACE FUNCTION public.sales_orders_list(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_ag bigint := app_private.my_agent();
  v_from date := coalesce(nullif(p->>'from','')::date, (now() at time zone 'Europe/Kyiv')::date);
  v_to date := coalesce(nullif(p->>'to','')::date, v_from);
  v_q text := lower(btrim(coalesce(p->>'q',''))); v_st text := nullif(p->>'status','');
  v_agent bigint := nullif(p->>'agent','')::bigint;
begin
  if not app_private.acc_view('sales.orders') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return jsonb_build_object('me_agent', v_ag, 'manage', app_private.sales_manage(), 'rows', coalesce((select jsonb_agg(jsonb_build_object(
    'id', o.id, 'no', o.no, 'date', o.order_date, 'ship', o.ship_date, 'status', o.status, 'total', o.total,
    'cp_id', o.counterparty_id, 'cp', c.name, 'agent', a.name, 'route', r.name, 'comment', o.comment,
    'lines', (select count(*) from public.sales_order_lines l where l.order_id = o.id)) order by o.order_date desc, o.id desc)
    from public.sales_orders o join public.counterparties c on c.id = o.counterparty_id
    left join public.sales_agents a on a.id = o.agent_id left join public.sales_routes r on r.id = o.route_id
    where o.order_date between v_from and v_to
      and (v_ag is null or o.agent_id = v_ag)
      and (v_agent is null or o.agent_id = v_agent)
      and (v_st is null or o.status = v_st)
      and (v_q = '' or lower(c.name) like '%' || v_q || '%' or lower(o.no) like '%' || v_q || '%')), '[]'));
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
      order by (e.fired_on is not null and e.fired_on < current_date), e.sort, e.full_name) from public.employees e), '[]'::jsonb),
    'companies', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.name) from public.bank_companies c where c.active), '[]'::jsonb),
    'min_hour', (select r.mzp_hour from public.payroll_rules r where r.valid_from <= current_date order by r.valid_from desc limit 1));
end $function$;

CREATE OR REPLACE FUNCTION public.staff_save(p jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id bigint := nullif(p->>'id', '')::bigint; r jsonb; v_from date;
  v_tax text := nullif(regexp_replace(coalesce(p->>'tax_id', ''), '\s', '', 'g'), '');
  v_iban text := nullif(upper(regexp_replace(coalesce(p->>'iban', ''), '\s', '', 'g')), '');
begin
  if not app_private.acc_edit('ref.staff') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if char_length(btrim(coalesce(p->>'full_name', ''))) < 2 then raise exception using errcode = '22023', message = 'bad_name'; end if;
  if v_tax is not null and v_tax !~ '^\d{10}$' then raise exception using errcode = '22023', message = 'bad_tax_id'; end if;
  if v_iban is not null and v_iban !~ '^UA\d{27}$' then raise exception using errcode = '22023', message = 'bad_iban'; end if;
  if v_id is null then
    insert into public.employees(full_name, position, dept, company_id, hired_on, fired_on, note, sort, esv_no_min, is_fop, tax_id, iban, contract_no, contract_on)
    values (btrim(p->>'full_name'), nullif(btrim(p->>'position'), ''), coalesce(nullif(btrim(p->>'dept'), ''), 'Производство'),
            nullif(p->>'company_id', '')::uuid, nullif(p->>'hired_on', '')::date, nullif(p->>'fired_on', '')::date, nullif(btrim(p->>'note'), ''),
            (select coalesce(max(sort), 0) + 1 from public.employees), coalesce((p->>'esv_no_min')::boolean, false), coalesce((p->>'is_fop')::boolean, false),
            v_tax, v_iban, nullif(btrim(p->>'contract_no'), ''), nullif(p->>'contract_on', '')::date)
    returning id into v_id;
  else
    update public.employees set full_name = btrim(p->>'full_name'), position = nullif(btrim(p->>'position'), ''),
      dept = coalesce(nullif(btrim(p->>'dept'), ''), 'Производство'), company_id = nullif(p->>'company_id', '')::uuid,
      hired_on = nullif(p->>'hired_on', '')::date, fired_on = nullif(p->>'fired_on', '')::date, note = nullif(btrim(p->>'note'), ''),
      esv_no_min = case when p ? 'esv_no_min' then coalesce((p->>'esv_no_min')::boolean, false) else esv_no_min end,
      is_fop = case when p ? 'is_fop' then coalesce((p->>'is_fop')::boolean, false) else is_fop end,
      tax_id = case when p ? 'tax_id' then v_tax else tax_id end,
      iban = case when p ? 'iban' then v_iban else iban end,
      contract_no = case when p ? 'contract_no' then nullif(btrim(p->>'contract_no'), '') else contract_no end,
      contract_on = case when p ? 'contract_on' then nullif(p->>'contract_on', '')::date else contract_on end,
      updated_at = now()
    where id = v_id;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  end if;
  if p ? 'rates' then
    delete from public.employee_rates where employee_id = v_id
      and from_month not in (select date_trunc('month', (x->>'from')::date)::date from jsonb_array_elements(p->'rates') x);
    for r in select * from jsonb_array_elements(p->'rates') loop
      if (r->>'rate')::numeric < 0 then raise exception using errcode = '22023', message = 'bad_rate'; end if;
      v_from := date_trunc('month', (r->>'from')::date)::date;
      insert into public.employee_rates(employee_id, from_month, rate) values (v_id, v_from, (r->>'rate')::numeric)
      on conflict (employee_id, from_month) do update set rate = excluded.rate where public.employee_rates.rate is distinct from excluded.rate;
    end loop;
  end if;
  perform app_private.staff_save_card(v_id, p);
  return v_id;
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
      where e.in_timesheet and (e.hired_on is null or e.hired_on <= m1) and (e.fired_on is null or e.fired_on >= m0)
         or exists (select 1 from public.timesheet t where t.employee_id = e.id and t.day between m0 and m1)) s), '[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION public.timesheet_set(p jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c jsonb; v_n int := 0; v_h numeric; v_ni numeric;
begin
  if not app_private.acc_edit('salary.sheet') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if jsonb_array_length(coalesce(p->'cells', '[]'::jsonb)) > 3000 then raise exception using errcode = '22023', message = 'too_many'; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p->'cells', '[]'::jsonb)) x join public.payroll_sheets s
             on s.month = date_trunc('month', (x->>'d')::date)::date and s.status <> 'draft') then
    raise exception using errcode = '22023', message = 'locked'; end if;
  for c in select * from jsonb_array_elements(coalesce(p->'cells', '[]'::jsonb)) loop
    v_h := coalesce(nullif(c->>'h', '')::numeric, 0); v_ni := coalesce(nullif(c->>'n', '')::numeric, 0);
    if v_h < 0 or v_ni < 0 or v_h + v_ni > 24 then raise exception using errcode = '22023', message = 'bad_hours'; end if;
    if v_h = 0 and v_ni = 0 then
      delete from public.timesheet where employee_id = (c->>'e')::bigint and day = (c->>'d')::date;
    else
      insert into public.timesheet(employee_id, day, hours, night, updated_by, updated_at)
      values ((c->>'e')::bigint, (c->>'d')::date, v_h, v_ni, auth.uid(), now())
      on conflict (employee_id, day) do update set hours = excluded.hours, night = excluded.night, updated_by = excluded.updated_by, updated_at = now();
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $function$;
