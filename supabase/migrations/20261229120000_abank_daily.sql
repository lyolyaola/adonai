-- А-Банк: ежедневная загрузка выписок (этап 3). Оля 29.12: «Да, готовь на копии». Включение в рабочем Адонае — только по её отдельному «да» (ops/abank_daily).
-- Банк 29.12: API отдаёт только успешные операции (process_flag 3), все сразу без страниц, успешные за прошлые дни не меняются.
-- Что меняется:
--  1. Этап 3 («каждый день»): все свои счета включённых организаций, день за днём с allowed_from по вчера (сегодня не грузится),
--     пока день не загружен полностью; загруженный день больше не перечитывается. allowed_to на этапе 3 можно не задавать.
--  2. Повтор строки в одном ответе: точная копия — пропускается (не ошибка); тот же номер с другим содержимым — в карантин, день неполный.
--  3. Строка другого дня в ответе за день — в карантин с причиной outside_period, но день не портит; снимется, когда загрузится её день.
--  4. abank_coverage на этапе 3 показывает все счета с allowed_from по вчера.
-- Этапы 0–2 и пилот работают как раньше. Если текущий текст функций не тот, что ожидается, миграция падает и ничего не меняет.
-- Повторное применение ничего не делает. Справочник статусов (abank_flags), расписание и сам этап миграция НЕ трогает.
do $$ begin
  if position('abank_daily' in pg_get_functiondef('public.abank_save_payments(uuid,date,date,jsonb,boolean)'::regprocedure)) = 0 then
    if md5(pg_get_functiondef('public.abank_save_accounts(text,jsonb)'::regprocedure)) <> 'df13fb445af7c1b230089cb7c461e15a'
       or md5(pg_get_functiondef('public.abank_save_payments(uuid,date,date,jsonb,boolean)'::regprocedure)) <> 'eff1ed83b8cee395e35b56db9e5b14a6'
       or md5(pg_get_functiondef('public.abank_coverage()'::regprocedure)) <> '866da3214f1885e8e1660215fd6c7068' then
      raise exception 'функции А-Банка изменились, ежедневная загрузка не применена';
    end if;
  end if;
end $$;

alter table bank_private.abank_switch drop constraint if exists abank_switch_stage_check;
alter table bank_private.abank_switch add constraint abank_switch_stage_check check (stage between 0 and 3);
alter table bank_private.abank_switch drop constraint if exists abank_switch_check;
alter table bank_private.abank_switch add constraint abank_switch_check check (
  ((allowed_from is null) = (allowed_to is null) or (stage = 3 and allowed_from is not null and allowed_to is null))
  and (allowed_to is null or allowed_to >= allowed_from));
comment on table bank_private.abank_switch is 'stage: 0 выключено; 1 только токен; 2 пилот; 3 каждый день с allowed_from по вчера (abank_daily)';

create or replace function public.abank_save_accounts(p_tax_id text, p_accounts jsonb)
 returns jsonb language plpgsql security definer set search_path to '' as $$
declare tk bank_private.abank_tokens%rowtype; sw bank_private.abank_switch%rowtype; a jsonb; v_iban text; v_ccy text; v_conn uuid; own int := 0; bad int := 0;
        out jsonb := '[]'; v_today date := (now() at time zone 'Europe/Kyiv')::date; v_from date; v_to date; d date; lr bank_private.abank_runs; pilot_seen boolean := false; n int;
begin
  perform bank_private.abank_need(2, p_tax_id);
  select * into sw from bank_private.abank_switch where id = 1;
  select * into tk from bank_private.abank_tokens where tax_id = p_tax_id;
  if not found then raise exception 'abank_no_token'; end if;
  if jsonb_typeof(p_accounts) is distinct from 'array' then raise exception 'abank_no_accounts_list'; end if;
  n := jsonb_array_length(p_accounts);
  for a in select value from jsonb_array_elements(p_accounts) loop
    v_iban := upper(btrim(coalesce(a->>'iban','')));
    if v_iban !~ '^UA[0-9]{27}$' then
      insert into bank_private.abank_rejects(tax_id, kind, reason, raw) values (p_tax_id, 'account', 'bad_iban', a); bad := bad + 1; continue;
    end if;
    if coalesce(a->>'okpo','') <> p_tax_id then
      insert into bank_private.abank_rejects(tax_id, kind, reason, raw) values (p_tax_id, 'account', 'not_own_account', a); bad := bad + 1; continue;
    end if;
    v_ccy := case a->>'currency' when '980' then 'UAH' when '840' then 'USD' when '978' then 'EUR' when '985' then 'PLN' else 'C' || coalesce(a->>'currency','?') end;
    v_conn := null;
    insert into public.bank_connections(name, provider, owner_tax_id, account, token_secret_name, company_id)
    values (left('А-Банк ' || coalesce(nullif(btrim(a->>'name_short'),''), nullif(btrim(a->>'name_full'),''), right(v_iban,4)) || ' ' || v_ccy, 120),
            'abank', p_tax_id, v_iban, tk.secret_name, tk.company_id)
    on conflict (provider, account) do update set last_ok_at = clock_timestamp()
      where public.bank_connections.owner_tax_id = excluded.owner_tax_id
    returning id into v_conn;
    if v_conn is null then
      insert into bank_private.abank_rejects(tax_id, kind, reason, raw) values (p_tax_id, 'account', 'not_own_account', a); bad := bad + 1; continue;
    end if;
    own := own + 1;
    if (a->>'balance') ~ '^-?[0-9]+(\.[0-9]+)?$' then
      insert into bank_private.abank_balances(connection_id, currency, balance) values (v_conn, v_ccy, (a->>'balance')::numeric);
    end if;
    v_from := null; v_to := null;
    if sw.stage >= 3 and sw.allowed_from is not null then
      -- abank_daily: каждый свой счёт; первый незагруженный день с allowed_from (после закрытых) по вчера; загруженные дни не перечитываем
      pilot_seen := true;
      v_to := least(coalesce(sw.allowed_to, v_today - 1), v_today - 1);
      for d in select g::date from generate_series(greatest(sw.allowed_from, coalesce(sw.closed_to + 1, sw.allowed_from)), v_to, interval '1 day') g loop
        lr := bank_private.abank_last_run(v_conn, d);
        if lr.id is null or not lr.ok then v_from := d; exit; end if;
      end loop;
    elsif tk.pilot_iban = v_iban and tk.load_from is not null and tk.load_to is not null then
      -- пилот: только один счёт и только окно дат (обе даты обязательны)
      pilot_seen := true;
      v_to := least(tk.load_to, v_today - 1);
      -- первый день окна, где последний прогон не ok; дни за последние 3 дня перечитываем всегда (поздние проводки); закрытые дни не трогаем
      for d in select g::date from generate_series(greatest(tk.load_from, coalesce(sw.closed_to + 1, tk.load_from)), v_to, interval '1 day') g loop
        lr := bank_private.abank_last_run(v_conn, d);
        if d >= v_today - 3 or lr.id is null or not lr.ok then v_from := d; exit; end if;
      end loop;
    end if;
    if v_from is not null then
      out := out || jsonb_build_object('connection_id', v_conn, 'iban', v_iban, 'from', v_from, 'to', v_to, 'currency', v_ccy);
    end if;
  end loop;
  if own = 0 then
    update bank_private.abank_tokens set status = case when last_ok_at is null then 'ждёт активации' else 'ошибка' end,
           last_error = case when n = 0 then 'no_accounts' else 'no_own_accounts' end, last_error_at = clock_timestamp() where tax_id = p_tax_id;
    insert into bank_private.abank_runs(tax_id, kind, ok, received, rejected, error_code)
    values (p_tax_id, 'accounts', false, n, bad, case when n = 0 then 'no_accounts' else 'no_own_accounts' end);
    return jsonb_build_object('state', 'no_accounts', 'accounts', '[]'::jsonb);
  end if;
  update bank_private.abank_tokens set status = 'работает', last_ok_at = clock_timestamp(),
         last_error = case when bad > 0 then 'foreign_accounts' end, last_error_at = case when bad > 0 then clock_timestamp() end
   where tax_id = p_tax_id;
  insert into bank_private.abank_runs(tax_id, kind, ok, received, saved, rejected, error_code)
  values (p_tax_id, 'accounts', bad = 0, n, own, bad, case when bad > 0 then 'foreign_accounts' end);
  return jsonb_build_object('state', case when bad > 0 then 'foreign_accounts' when not pilot_seen then 'no_pilot'
                                          when jsonb_array_length(out) = 0 then 'pilot_done' else 'loading' end, 'accounts', out);
end $$;

create or replace function public.abank_save_payments(p_connection uuid, p_from date, p_to date, p_items jsonb, p_truncated boolean default false)
 returns jsonb language plpgsql security definer set search_path to '' as $$
-- abank_daily: этап 3; точная копия строки пропускается; строка другого дня в карантин, но день не портит
declare conn public.bank_connections%rowtype; sw bank_private.abank_switch%rowtype; it jsonb; my jsonb; other jsonb; dir text; ccy text; d date; dc timestamp;
        amt numeric; eq numeric; why text; ref text; refs text[] := '{}'; seen jsonb := '{}';
        got int := 0; saved int := 0; bad int := 0; cnt int; v_ok boolean; v_code text; v_missing int := 0; v_other int := 0; v_same int := 0;
        v_today date := (now() at time zone 'Europe/Kyiv')::date;
begin
  select * into conn from public.bank_connections where id = p_connection and provider = 'abank';
  if not found then raise exception 'abank_no_connection'; end if;
  perform bank_private.abank_need(2, conn.owner_tax_id);
  if p_from is null or p_to is null or p_to < p_from then raise exception 'abank_bad_period'; end if;
  select * into sw from bank_private.abank_switch where id = 1;
  if sw.stage >= 3 then
    -- каждый день: только завершённые дни, с allowed_from (и до allowed_to, если задан), после закрытых
    if sw.allowed_from is null or p_from < sw.allowed_from or p_to >= v_today or (sw.allowed_to is not null and p_to > sw.allowed_to)
       or p_from <= sw.closed_to then raise exception 'abank_closed_period'; end if;
  else
    -- только счёт и дни пилота, только согласованный период, закрытые дни не меняются
    if not exists (select 1 from bank_private.abank_tokens t where t.tax_id = conn.owner_tax_id and t.pilot_iban = conn.account
                     and p_from >= t.load_from and p_to <= t.load_to) then raise exception 'abank_outside_pilot'; end if;
    if sw.allowed_from is null or p_from < sw.allowed_from or p_to > sw.allowed_to or p_from <= sw.closed_to then raise exception 'abank_closed_period'; end if;
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'abank_no_payments_list'; end if;
  for it in select value from jsonb_array_elements(p_items) loop
    got := got + 1; why := null; ref := nullif(btrim(coalesce(it->>'payment_ref','')), '');
    if ref is null then why := 'no_ref';
    elsif seen ? ref then
      if seen->ref = it then v_same := v_same + 1; continue; end if;   -- точная копия той же строки: не ошибка
      why := 'duplicate_in_response';
    elsif coalesce(it->>'date','') !~ '^\d{4}-\d{2}-\d{2}$' then why := 'bad_date';
    end if;
    if ref is not null and not (seen ? ref) then seen := seen || jsonb_build_object(ref, it); end if;
    if why is null then
      d := (it->>'date')::date;
      if d not between p_from and p_to then
        -- строка другого дня: в карантин до её дня, но этот день не портит
        insert into bank_private.abank_rejects(tax_id, connection_id, kind, reason, payment_ref, raw)
        values (conn.owner_tax_id, conn.id, 'payment', 'outside_period', ref, it)
        on conflict (connection_id, payment_ref, reason) where payment_ref is not null and resolved_at is null do update set raw = excluded.raw, at = excluded.at;
        v_other := v_other + 1; continue;
      end if;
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
    -- строка снова понятна (например, статус утвердили или пришёл её день) — снять её из карантина
    update bank_private.abank_rejects set resolved_at = clock_timestamp() where connection_id = conn.id and payment_ref = ref and resolved_at is null;
  end loop;
  select count(*) into v_missing from public.bank_transactions t where t.connection_id = conn.id
     and to_date(t.source_dat_od, 'DD.MM.YYYY') between p_from and p_to and not (t.bank_ref = any(refs));
  v_ok := bad = 0 and not p_truncated and v_missing = 0;
  v_code := case when p_truncated then 'maybe_truncated' when v_missing > 0 then 'missing_rows' when bad > 0 then 'incomplete_rows' end;
  update public.bank_connections set last_ok_at = case when v_ok then clock_timestamp() else last_ok_at end,
         last_error = v_code, last_error_at = case when v_code is not null then clock_timestamp() end where id = conn.id;
  insert into bank_private.abank_runs(tax_id, connection_id, kind, period_from, period_to, ok, received, saved, rejected, error_code)
  values (conn.owner_tax_id, conn.id, 'payments', p_from, p_to, v_ok, got, saved, bad, v_code);
  return jsonb_build_object('received', got, 'saved', saved, 'rejected', bad, 'missing', v_missing, 'other_day', v_other, 'same_copy', v_same, 'complete', v_ok);
end $$;

-- дни пилота со статусом; на этапе 3 — все счета А-Банка с allowed_from по вчера
create or replace function public.abank_coverage()
 returns table(tax_id text, account_tail text, day date, status text)
 language plpgsql stable security definer set search_path to '' as $$
declare sw bank_private.abank_switch%rowtype; v_today date := (now() at time zone 'Europe/Kyiv')::date;
begin
  if not app_private.abank_can_read() then raise exception 'not_allowed'; end if;
  select * into sw from bank_private.abank_switch where id = 1;
  if sw.stage >= 3 and sw.allowed_from is not null then
    return query
    select bc.owner_tax_id, right(bc.account, 4), g::date, bank_private.abank_day_status(bc.id, g::date)
      from public.bank_connections bc
     cross join generate_series(greatest(sw.allowed_from, coalesce(sw.closed_to + 1, sw.allowed_from)),
                                least(coalesce(sw.allowed_to, v_today - 1), v_today - 1), interval '1 day') g
     where bc.provider = 'abank'
     order by 1, 2, 3;
    return;
  end if;
  return query
  select t.tax_id, right(bc.account, 4), g::date, bank_private.abank_day_status(bc.id, g::date)
    from bank_private.abank_tokens t join public.bank_connections bc on bc.provider = 'abank' and bc.account = t.pilot_iban
   cross join generate_series(t.load_from, t.load_to, interval '1 day') g
   where t.load_from is not null and t.load_to is not null
   order by 1, 3;
end $$;
