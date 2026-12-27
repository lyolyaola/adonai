-- Откат правки missing_rows (20261224_abank_pilot.sql): вернуть abank_save_payments как в 20261222_abank_statements.sql.
-- Права и security definer не меняются (create or replace их сохраняет). Код missing_rows удаляется, только если им ничего не помечено.
\set ON_ERROR_STOP 1
begin;
create or replace function public.abank_save_payments(p_connection uuid, p_from date, p_to date, p_items jsonb, p_truncated boolean default false)
 returns jsonb language plpgsql security definer set search_path to '' as $$
declare conn public.bank_connections%rowtype; it jsonb; my jsonb; other jsonb; dir text; ccy text; d date; dc timestamp;
        amt numeric; eq numeric; why text; ref text; refs text[] := '{}';
        got int := 0; saved int := 0; bad int := 0; cnt int; v_ok boolean; v_code text;
begin
  select * into conn from public.bank_connections where id = p_connection and provider = 'abank';
  if not found then raise exception 'abank_no_connection'; end if;
  perform bank_private.abank_need(2, conn.owner_tax_id);
  if p_from is null or p_to is null or p_to < p_from then raise exception 'abank_bad_period'; end if;
  -- только счёт и дни пилота, только согласованный период, закрытые дни не меняются
  if not exists (select 1 from bank_private.abank_tokens t where t.tax_id = conn.owner_tax_id and t.pilot_iban = conn.account
                   and p_from >= t.load_from and p_to <= t.load_to) then raise exception 'abank_outside_pilot'; end if;
  if exists (select 1 from bank_private.abank_switch w where w.id = 1 and (w.allowed_from is null or p_from < w.allowed_from or p_to > w.allowed_to
                                                                         or p_from <= w.closed_to)) then raise exception 'abank_closed_period'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'abank_no_payments_list'; end if;
  for it in select value from jsonb_array_elements(p_items) loop
    got := got + 1; why := null; ref := nullif(btrim(coalesce(it->>'payment_ref','')), '');
    if ref is null then why := 'no_ref';
    elsif ref = any(refs) then why := 'duplicate_in_response';
    elsif coalesce(it->>'date','') !~ '^\d{4}-\d{2}-\d{2}$' then why := 'bad_date';
    end if;
    if why is null then
      d := (it->>'date')::date;
      if d not between p_from and p_to then why := 'outside_period'; end if;
    end if;
    if why is null then
      if upper(coalesce(it->'credit'->>'iban','')) = conn.account and upper(coalesce(it->'debit'->>'iban','')) <> conn.account then dir := 'C'; my := it->'credit'; other := it->'debit';
      elsif upper(coalesce(it->'debit'->>'iban','')) = conn.account and upper(coalesce(it->'credit'->>'iban','')) <> conn.account then dir := 'D'; my := it->'debit'; other := it->'credit';
      else why := 'not_our_account'; end if;
    end if;
    if why is null then
      if coalesce(it->>'amount','') !~ '^-?[0-9]+(\.[0-9]+)?$' or (it->>'amount')::numeric = 0 then why := 'bad_amount'; end if;
    end if;
    if why is null then
      ccy := case it->>'currency' when '980' then 'UAH' when '840' then 'USD' when '978' then 'EUR' when '985' then 'PLN' else null end;
      amt := abs((it->>'amount')::numeric);
      if ccy is null then why := 'bad_amount';
      elsif ccy = 'UAH' then eq := amt;
      elsif coalesce(it->>'amount_eq','') ~ '^-?[0-9]+(\.[0-9]+)?$' and (it->>'amount_eq')::numeric <> 0 then eq := abs((it->>'amount_eq')::numeric);
      else why := 'no_uah_equivalent'; end if;  -- эквивалент не придумываем
    end if;
    if why is null and not exists (select 1 from bank_private.abank_flags f where f.flag = it->>'process_flag' and f.post) then
      why := 'unknown_status';   -- статус документа не утверждён: в учёт не идёт
    end if;
    if why is not null then
      insert into bank_private.abank_rejects(tax_id, connection_id, kind, reason, payment_ref, raw)
      values (conn.owner_tax_id, conn.id, 'payment', why, ref, it)
      on conflict (connection_id, payment_ref, reason) where payment_ref is not null and resolved_at is null do update set raw = excluded.raw, at = excluded.at;
      bad := bad + 1; continue;
    end if;
    refs := refs || ref;
    -- время проводки настоящее, только если банк дал время того же дня; иначе полдень и пометка time_real=false (в сверку не идёт)
    dc := case when (it->>'date_create') ~ '^\d{4}-\d{2}-\d{2} \d{2}:\d{2}' and left(it->>'date_create', 10) = it->>'date' then left(it->>'date_create', 19)::timestamp else d + time '12:00' end;
    insert into public.bank_transactions as t(connection_id, owner_tax_id, account, currency, bank_ref, bank_ref_line, direction, amount, amount_uah,
      source_aut_my_crf, source_aut_my_mfo, source_aut_my_acc, source_aut_my_nam,
      source_aut_cntr_crf, source_aut_cntr_mfo, source_aut_cntr_acc, source_aut_cntr_nam,
      source_ccy, source_num_doc, source_dat_kl, source_dat_od, source_osnd, source_sum, source_sum_e, source_ref, source_refn,
      source_tim_p, source_date_time_dat_od_tim_p, source_trantype, extra)
    values (conn.id, conn.owner_tax_id, conn.account, ccy, ref, 'A', dir, amt, eq,
      my->>'okpo', my->>'mfo', coalesce(my->>'iban', my->>'account'), my->>'name',
      other->>'okpo', other->>'mfo', coalesce(other->>'iban', other->>'account'), other->>'name',
      ccy, it->>'payment_num', to_char(dc, 'DD.MM.YYYY'), to_char(d, 'DD.MM.YYYY'), it->>'title',
      it->>'amount', it->>'amount_eq', ref, 'A',
      to_char(dc, 'HH24:MI'), to_char(d, 'DD.MM.YYYY') || ' ' || to_char(dc, 'HH24:MI:SS'), dir,
      jsonb_strip_nulls(jsonb_build_object('provider','abank', 'oper_type', it->'oper'->>'type', 'oper_title', it->'oper'->>'title',
        'process_flag', it->>'process_flag', 'date_create', it->>'date_create',
        'time_real', (it->>'date_create') ~ '^\d{4}-\d{2}-\d{2} \d{2}:\d{2}' and left(it->>'date_create', 10) = it->>'date')))
    on conflict (connection_id, account, currency, bank_ref, bank_ref_line) do update set
      direction = excluded.direction, amount = excluded.amount, amount_uah = excluded.amount_uah,
      source_aut_my_crf = excluded.source_aut_my_crf, source_aut_my_mfo = excluded.source_aut_my_mfo, source_aut_my_acc = excluded.source_aut_my_acc, source_aut_my_nam = excluded.source_aut_my_nam,
      source_aut_cntr_crf = excluded.source_aut_cntr_crf, source_aut_cntr_mfo = excluded.source_aut_cntr_mfo, source_aut_cntr_acc = excluded.source_aut_cntr_acc, source_aut_cntr_nam = excluded.source_aut_cntr_nam,
      source_num_doc = excluded.source_num_doc, source_dat_kl = excluded.source_dat_kl, source_dat_od = excluded.source_dat_od, source_osnd = excluded.source_osnd,
      source_sum = excluded.source_sum, source_sum_e = excluded.source_sum_e, source_tim_p = excluded.source_tim_p,
      source_date_time_dat_od_tim_p = excluded.source_date_time_dat_od_tim_p, source_trantype = excluded.source_trantype, extra = excluded.extra,
      last_seen_at = clock_timestamp()
    where (t.direction, t.amount, t.amount_uah, t.source_aut_cntr_crf, t.source_aut_cntr_acc, t.source_aut_cntr_nam, t.source_dat_od, t.source_osnd,
           t.source_date_time_dat_od_tim_p, t.source_num_doc, t.extra)
      is distinct from (excluded.direction, excluded.amount, excluded.amount_uah, excluded.source_aut_cntr_crf, excluded.source_aut_cntr_acc, excluded.source_aut_cntr_nam,
           excluded.source_dat_od, excluded.source_osnd, excluded.source_date_time_dat_od_tim_p, excluded.source_num_doc, excluded.extra);
    get diagnostics cnt = row_count;
    saved := saved + cnt;
    -- строка снова понятна (например, статус утвердили) — снять её из карантина
    update bank_private.abank_rejects set resolved_at = clock_timestamp() where connection_id = conn.id and payment_ref = ref and resolved_at is null;
  end loop;
  v_ok := bad = 0 and not p_truncated;
  v_code := case when p_truncated then 'maybe_truncated' when bad > 0 then 'incomplete_rows' end;
  update public.bank_connections set last_ok_at = case when v_ok then clock_timestamp() else last_ok_at end,
         last_error = v_code, last_error_at = case when v_code is not null then clock_timestamp() end where id = conn.id;
  insert into bank_private.abank_runs(tax_id, connection_id, kind, period_from, period_to, ok, received, saved, rejected, error_code)
  values (conn.owner_tax_id, conn.id, 'payments', p_from, p_to, v_ok, got, saved, bad, v_code);
  return jsonb_build_object('received', got, 'saved', saved, 'rejected', bad, 'complete', v_ok);
end $$;
delete from bank_private.abank_codes c where c.code = 'missing_rows' and not exists (select 1 from bank_private.abank_runs r where r.error_code = 'missing_rows');
commit;
