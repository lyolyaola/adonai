-- Банк: ошибка одного счёта не останавливает всю организацию (согласовано Оля + Дот, 22.12.2026).
-- 1) 401 и «плохой токен» — проблема токена организации, как раньше.
-- 2) 403 на одном счёте: сначала проверяем токен отдельным запросом остатков организации.
--    Токен работает → ошибка только этого счёта; токен не работает → «нужен новый токен».
-- 3) Неудачная загрузка повторяется с паузой 15 мин, 1 ч, 3 ч, 6 ч; не больше 5 попыток.
-- 4) В журнале — только очищенное описание ошибки (код HTTP и код/текст банка без номеров и длинных строк), не ответ банка.
-- 5) bank_private.coverage_check(): пропущенные дни и дубли по каждому счёту.
-- Все вызовы банка в загрузке идут через одну функцию bank_private.bank_get, чтобы её можно было проверить на копии без банка.

alter table public.bank_import_runs
  add column if not exists error_detail text,
  add column if not exists next_try_at timestamptz;
alter table public.bank_connections
  add column if not exists last_error text,
  add column if not exists last_error_at timestamptz,
  add column if not exists last_ok_at timestamptz;

-- один GET в банк; токен уходит только в заголовок
create or replace function bank_private.bank_get(p_url text, p_token text)
 returns extensions.http_response language plpgsql set search_path to '' as $function$
declare r extensions.http_response;
begin
  if p_url !~ '^https://acp\.privatbank\.ua/api/' then raise exception using errcode = '22023', message = 'Bad bank url'; end if;
  perform set_config('http.curlopt_timeout_msec','20000',true);
  perform set_config('http.curlopt_followlocation','0',true);
  select * into r from extensions.http((
    'GET', p_url,
    array[
      extensions.http_header('User-Agent','Adonai-bank-statements/1.0'),
      extensions.http_header('token',p_token),
      extensions.http_header('Content-Type','application/json;charset=utf8'),
      extensions.http_header('Accept','application/json')
    ], null, null)::extensions.http_request);
  return r;
end $function$;

-- очищенное описание ошибки: не больше 200 символов, без счетов, кодов, длинных строк
create or replace function bank_private.error_detail(p_status int, p_content text)
 returns text language plpgsql immutable set search_path to '' as $function$
declare j jsonb; m text;
begin
  begin j := p_content::jsonb; exception when others then j := null; end;
  if jsonb_typeof(j) = 'object' then
    m := concat_ws(' ', nullif(j->>'code',''), nullif(j->>'error',''), nullif(j->>'message',''));
  elsif p_content is null or p_content = '' then m := 'пустой ответ';
  else m := 'ответ не JSON';
  end if;
  m := regexp_replace(m, 'UA[0-9]{27}', 'UA…', 'g');
  m := regexp_replace(m, '[0-9]{6,}', '…', 'g');
  m := regexp_replace(m, '[A-Za-z0-9+/=_-]{24,}', '…', 'g');
  m := regexp_replace(m, '[[:cntrl:]]', ' ', 'g');
  return left('HTTP ' || coalesce(p_status::text, '?') || coalesce(': ' || nullif(btrim(m), ''), ''), 200);
end $function$;

-- пауза перед следующей попыткой: 15 мин, 1 ч, 3 ч, 6 ч
create or replace function bank_private.retry_delay(p_attempts int)
 returns interval language sql immutable set search_path to '' as $function$
  select case when p_attempts <= 1 then interval '15 minutes' when p_attempts = 2 then interval '1 hour'
              when p_attempts = 3 then interval '3 hours' else interval '6 hours' end;
$function$;

-- проверка токена организации одним запросом остатков за сегодня (без счёта)
-- 'ok' — токен работает, 'bad' — токен не принят, 'unknown' — банк не ответил понятно
create or replace function bank_private.token_check(p_company uuid)
 returns text language plpgsql set search_path to '' as $function$
declare comp public.bank_companies%rowtype; secret_value text; r extensions.http_response; body jsonb; d text;
begin
  select * into comp from public.bank_companies where id = p_company;
  if not found then return 'unknown'; end if;
  select btrim(decrypted_secret) into secret_value from vault.decrypted_secrets where name = comp.token_secret_name;
  if secret_value is null or secret_value = '' then return 'bad'; end if;
  d := to_char((now() at time zone 'Europe/Kyiv')::date, 'DD-MM-YYYY');
  perform bank_private.throttle(comp.id, null);
  begin
    r := bank_private.bank_get('https://acp.privatbank.ua/api/statements/balance?startDate=' || d || '&endDate=' || d || '&limit=1', secret_value);
  exception when others then return 'unknown';
  end;
  if r.status in (401, 403) or (r.status = 400 and r.content ilike '%token%') then return 'bad'; end if;
  if r.status <> 200 then return 'unknown'; end if;
  begin body := bank_private.response_json(r); exception when others then return 'unknown'; end;
  return case when body->>'status' = 'SUCCESS' then 'ok' else 'unknown' end;
end $function$;

create or replace function bank_private.import_page(p_run_id uuid)
 returns jsonb language plpgsql set search_path to '' as $function$
declare
  run public.bank_import_runs%rowtype;
  conn public.bank_connections%rowtype;
  secret_value text;
  request_url text;
  response extensions.http_response;
  body jsonb;
  item jsonb;
  items jsonb;
  v_next_cursor text;
  record_count integer;
  failure_code text;
  v_detail text;
  v_check text;
begin
  select * into run from public.bank_import_runs where id = p_run_id for update;
  if not found then return jsonb_build_object('ok',false,'error','IMPORT_RUN_NOT_FOUND'); end if;
  if run.status = 'complete' then
    return jsonb_build_object('ok',true,'complete',true,'records_received',run.records_received,'already_complete',true);
  end if;
  select * into conn from public.bank_connections where id = run.connection_id for update;
  if not found then return jsonb_build_object('ok',false,'error','CONNECTION_NOT_FOUND'); end if;
  if not pg_try_advisory_xact_lock(hashtextextended('adonai-bank-' || coalesce(conn.company_id, conn.id)::text, 0)) then
    return jsonb_build_object('ok',false,'error','IMPORT_BUSY');
  end if;

  select decrypted_secret into secret_value from vault.decrypted_secrets where name = conn.token_secret_name;
  secret_value := btrim(secret_value);
  if secret_value is null or secret_value = '' then
    update public.bank_import_runs set status = 'failed', error_code = 'BANK_TOKEN_MISSING', error_detail = 'нет токена в хранилище',
      attempts = attempts + 1, last_attempt_at = clock_timestamp(), next_try_at = clock_timestamp() + bank_private.retry_delay(attempts + 1)
     where id = run.id;
    perform bank_private.mark_token_problem(conn.company_id, 'нет токена', 'BANK_TOKEN_MISSING');
    return jsonb_build_object('ok',false,'error','BANK_TOKEN_MISSING');
  end if;

  perform bank_private.throttle(conn.company_id, conn.id);
  request_url := 'https://acp.privatbank.ua/api/statements/' || run.endpoint
    || '?acc=' || extensions.urlencode(conn.account)
    || '&startDate=' || to_char(run.period_start, 'DD-MM-YYYY')
    || '&endDate=' || to_char(run.period_end, 'DD-MM-YYYY') || '&limit=100';
  if run.next_cursor is not null then
    if length(run.next_cursor) > 500 then raise exception using errcode = '22023', message = 'Invalid cursor'; end if;
    request_url := request_url || '&followId=' || extensions.urlencode(run.next_cursor);
  end if;

  begin
    response := bank_private.bank_get(request_url, secret_value);
    if response.status <> 200 then
      failure_code := case when response.status = 400 and response.content ilike '%token%' then 'BANK_TOKEN_BAD' else 'BANK_HTTP_' || response.status::text end;
      v_detail := bank_private.error_detail(response.status, response.content);
      raise exception using errcode = 'P0001', message = 'Bank request failed';
    end if;
    body := bank_private.response_json(response);
    if body ->> 'status' is distinct from 'SUCCESS' then
      failure_code := 'BANK_RESPONSE_ERROR';
      v_detail := bank_private.error_detail(response.status, response.content);
      raise exception using errcode = 'P0001', message = 'Bank response failed';
    end if;
    items := body -> case when run.endpoint = 'balance' then 'balances' else 'transactions' end;
    if jsonb_typeof(items) is distinct from 'array' or jsonb_typeof(body->'exist_next_page') is distinct from 'boolean' then
      failure_code := 'INVALID_BANK_RESPONSE';
      raise exception using errcode = 'P0001', message = 'Bank response invalid';
    end if;
    v_next_cursor := case when (body->>'exist_next_page')::boolean then nullif(body->>'next_page_id','') else null end;
    if (body->>'exist_next_page')::boolean and (
      v_next_cursor is null or v_next_cursor = run.next_cursor or length(v_next_cursor) > 500
      or exists(select 1 from public.bank_api_pages where import_run_id = run.id and request_cursor = v_next_cursor)
    ) then
      failure_code := 'PAGINATION_LOOP';
      raise exception using errcode = 'P0001', message = 'Pagination invalid';
    end if;

    for item in select value from jsonb_array_elements(items) loop
      if jsonb_typeof(item) is distinct from 'object' then raise exception using errcode = '22023', message = 'Invalid item'; end if;
      if run.endpoint = 'transactions' then
        if item->>'AUT_MY_ACC' is distinct from conn.account then
          failure_code := 'WRONG_ACCOUNT_OR_OWNER';
          raise exception using errcode = 'P0001', message = 'Unexpected bank account';
        end if;
        if nullif(item->>'REF','') is null or nullif(item->>'REFN','') is null or nullif(item->>'CCY','') is null
          or not (item ? 'TRANTYPE') or item->>'TRANTYPE' not in ('C','D')
          or not (item ? 'SUM') or not (item->>'SUM' ~ '^[+]?[0-9]+([.][0-9]+)?$') then
          failure_code := 'INVALID_TRANSACTION';
          raise exception using errcode = 'P0001', message = 'Transaction invalid';
        end if;
        insert into public.bank_transactions as t(connection_id,owner_tax_id,account,currency,bank_ref,bank_ref_line,direction,amount,amount_uah,
          source_aut_my_crf,source_aut_my_mfo,source_aut_my_acc,source_aut_my_nam,source_aut_my_mfo_name,source_aut_my_mfo_city,source_aut_cntr_crf,source_aut_cntr_mfo,source_aut_cntr_acc,source_aut_cntr_nam,source_aut_cntr_mfo_name,source_aut_cntr_mfo_city,source_ccy,source_fl_real,source_pr_pr,source_doc_typ,source_num_doc,source_dat_kl,source_dat_od,source_osnd,source_sum,source_sum_e,source_ref,source_refn,source_tim_p,source_date_time_dat_od_tim_p,source_id,source_trantype,source_dlr,source_technical_transaction_id,source_uetr,source_ultmt,source_payer_ultmt_nceo,source_payer_ultmt_document,source_payer_ultmt_name,source_payer_ultmt_country_code,source_recipient_ultmt_nceo,source_recipient_ultmt_document,source_recipient_ultmt_name,source_recipient_ultmt_country_code,source_struct_code,source_struct_type,source_struct_category,extra)
        values(conn.id,conn.owner_tax_id,conn.account,item->>'CCY',item->>'REF',item->>'REFN',item->>'TRANTYPE',(item->>'SUM')::numeric,
               case when item->>'SUM_E' ~ '^[+-]?[0-9]+([.][0-9]+)?$' then (item->>'SUM_E')::numeric end,
               item->>'AUT_MY_CRF',item->>'AUT_MY_MFO',item->>'AUT_MY_ACC',item->>'AUT_MY_NAM',item->>'AUT_MY_MFO_NAME',item->>'AUT_MY_MFO_CITY',item->>'AUT_CNTR_CRF',item->>'AUT_CNTR_MFO',item->>'AUT_CNTR_ACC',item->>'AUT_CNTR_NAM',item->>'AUT_CNTR_MFO_NAME',item->>'AUT_CNTR_MFO_CITY',item->>'CCY',item->>'FL_REAL',item->>'PR_PR',item->>'DOC_TYP',item->>'NUM_DOC',item->>'DAT_KL',item->>'DAT_OD',item->>'OSND',item->>'SUM',item->>'SUM_E',item->>'REF',item->>'REFN',item->>'TIM_P',item->>'DATE_TIME_DAT_OD_TIM_P',item->>'ID',item->>'TRANTYPE',item->>'DLR',item->>'TECHNICAL_TRANSACTION_ID',item->>'UETR',item->>'ULTMT',item->>'PAYER_ULTMT_NCEO',item->>'PAYER_ULTMT_DOCUMENT',item->>'PAYER_ULTMT_NAME',item->>'PAYER_ULTMT_COUNTRY_CODE',item->>'RECIPIENT_ULTMT_NCEO',item->>'RECIPIENT_ULTMT_DOCUMENT',item->>'RECIPIENT_ULTMT_NAME',item->>'RECIPIENT_ULTMT_COUNTRY_CODE',item->>'STRUCT_CODE',item->>'STRUCT_TYPE',item->>'STRUCT_CATEGORY',
               nullif(item - array['AUT_MY_CRF','AUT_MY_MFO','AUT_MY_ACC','AUT_MY_NAM','AUT_MY_MFO_NAME','AUT_MY_MFO_CITY','AUT_CNTR_CRF','AUT_CNTR_MFO','AUT_CNTR_ACC','AUT_CNTR_NAM','AUT_CNTR_MFO_NAME','AUT_CNTR_MFO_CITY','CCY','FL_REAL','PR_PR','DOC_TYP','NUM_DOC','DAT_KL','DAT_OD','OSND','SUM','SUM_E','REF','REFN','TIM_P','DATE_TIME_DAT_OD_TIM_P','ID','TRANTYPE','DLR','TECHNICAL_TRANSACTION_ID','UETR','ULTMT','PAYER_ULTMT_NCEO','PAYER_ULTMT_DOCUMENT','PAYER_ULTMT_NAME','PAYER_ULTMT_COUNTRY_CODE','RECIPIENT_ULTMT_NCEO','RECIPIENT_ULTMT_DOCUMENT','RECIPIENT_ULTMT_NAME','RECIPIENT_ULTMT_COUNTRY_CODE','STRUCT_CODE','STRUCT_TYPE','STRUCT_CATEGORY']::text[], '{}'::jsonb))
        on conflict (connection_id,account,currency,bank_ref,bank_ref_line) do update
        set direction = excluded.direction, amount = excluded.amount, amount_uah = excluded.amount_uah,
          source_aut_my_crf = excluded.source_aut_my_crf, source_aut_my_mfo = excluded.source_aut_my_mfo,
          source_aut_my_acc = excluded.source_aut_my_acc, source_aut_my_nam = excluded.source_aut_my_nam,
          source_aut_my_mfo_name = excluded.source_aut_my_mfo_name, source_aut_my_mfo_city = excluded.source_aut_my_mfo_city,
          source_aut_cntr_crf = excluded.source_aut_cntr_crf, source_aut_cntr_mfo = excluded.source_aut_cntr_mfo,
          source_aut_cntr_acc = excluded.source_aut_cntr_acc, source_aut_cntr_nam = excluded.source_aut_cntr_nam,
          source_aut_cntr_mfo_name = excluded.source_aut_cntr_mfo_name, source_aut_cntr_mfo_city = excluded.source_aut_cntr_mfo_city,
          source_ccy = excluded.source_ccy, source_fl_real = excluded.source_fl_real, source_pr_pr = excluded.source_pr_pr,
          source_doc_typ = excluded.source_doc_typ, source_num_doc = excluded.source_num_doc, source_dat_kl = excluded.source_dat_kl,
          source_dat_od = excluded.source_dat_od, source_osnd = excluded.source_osnd, source_sum = excluded.source_sum,
          source_sum_e = excluded.source_sum_e, source_ref = excluded.source_ref, source_refn = excluded.source_refn,
          source_tim_p = excluded.source_tim_p, source_date_time_dat_od_tim_p = excluded.source_date_time_dat_od_tim_p,
          source_id = excluded.source_id, source_trantype = excluded.source_trantype, source_dlr = excluded.source_dlr,
          source_technical_transaction_id = excluded.source_technical_transaction_id, source_uetr = excluded.source_uetr,
          source_ultmt = excluded.source_ultmt, source_payer_ultmt_nceo = excluded.source_payer_ultmt_nceo,
          source_payer_ultmt_document = excluded.source_payer_ultmt_document, source_payer_ultmt_name = excluded.source_payer_ultmt_name,
          source_payer_ultmt_country_code = excluded.source_payer_ultmt_country_code,
          source_recipient_ultmt_nceo = excluded.source_recipient_ultmt_nceo, source_recipient_ultmt_document = excluded.source_recipient_ultmt_document,
          source_recipient_ultmt_name = excluded.source_recipient_ultmt_name,
          source_recipient_ultmt_country_code = excluded.source_recipient_ultmt_country_code,
          source_struct_code = excluded.source_struct_code, source_struct_type = excluded.source_struct_type,
          source_struct_category = excluded.source_struct_category,
          extra = excluded.extra, last_seen_at = clock_timestamp()
        where (t.direction, t.amount, t.amount_uah, t.extra, t.source_aut_my_crf, t.source_aut_my_mfo, t.source_aut_my_acc, t.source_aut_my_nam, t.source_aut_my_mfo_name, t.source_aut_my_mfo_city, t.source_aut_cntr_crf, t.source_aut_cntr_mfo, t.source_aut_cntr_acc, t.source_aut_cntr_nam, t.source_aut_cntr_mfo_name, t.source_aut_cntr_mfo_city, t.source_ccy, t.source_fl_real, t.source_pr_pr, t.source_doc_typ, t.source_num_doc, t.source_dat_kl, t.source_dat_od, t.source_osnd, t.source_sum, t.source_sum_e, t.source_ref, t.source_refn, t.source_tim_p, t.source_date_time_dat_od_tim_p, t.source_id, t.source_trantype, t.source_dlr, t.source_technical_transaction_id, t.source_uetr, t.source_ultmt, t.source_payer_ultmt_nceo, t.source_payer_ultmt_document, t.source_payer_ultmt_name, t.source_payer_ultmt_country_code, t.source_recipient_ultmt_nceo, t.source_recipient_ultmt_document, t.source_recipient_ultmt_name, t.source_recipient_ultmt_country_code, t.source_struct_code, t.source_struct_type, t.source_struct_category)
          is distinct from (excluded.direction, excluded.amount, excluded.amount_uah, excluded.extra, excluded.source_aut_my_crf, excluded.source_aut_my_mfo, excluded.source_aut_my_acc, excluded.source_aut_my_nam, excluded.source_aut_my_mfo_name, excluded.source_aut_my_mfo_city, excluded.source_aut_cntr_crf, excluded.source_aut_cntr_mfo, excluded.source_aut_cntr_acc, excluded.source_aut_cntr_nam, excluded.source_aut_cntr_mfo_name, excluded.source_aut_cntr_mfo_city, excluded.source_ccy, excluded.source_fl_real, excluded.source_pr_pr, excluded.source_doc_typ, excluded.source_num_doc, excluded.source_dat_kl, excluded.source_dat_od, excluded.source_osnd, excluded.source_sum, excluded.source_sum_e, excluded.source_ref, excluded.source_refn, excluded.source_tim_p, excluded.source_date_time_dat_od_tim_p, excluded.source_id, excluded.source_trantype, excluded.source_dlr, excluded.source_technical_transaction_id, excluded.source_uetr, excluded.source_ultmt, excluded.source_payer_ultmt_nceo, excluded.source_payer_ultmt_document, excluded.source_payer_ultmt_name, excluded.source_payer_ultmt_country_code, excluded.source_recipient_ultmt_nceo, excluded.source_recipient_ultmt_document, excluded.source_recipient_ultmt_name, excluded.source_recipient_ultmt_country_code, excluded.source_struct_code, excluded.source_struct_type, excluded.source_struct_category);
      else
        if item->>'acc' is distinct from conn.account or nullif(item->>'currency','') is null then
          failure_code := 'WRONG_BALANCE_ACCOUNT';
          raise exception using errcode = 'P0001', message = 'Balance account invalid';
        end if;
        insert into public.bank_balances(connection_id,account,currency,period_start,period_end,payload)
        values(conn.id,conn.account,item->>'currency',run.period_start,run.period_end,item)
        on conflict(connection_id,account,currency,period_start,period_end) do update
        set payload = excluded.payload, fetched_at = clock_timestamp();
      end if;
    end loop;
    record_count := jsonb_array_length(items);
    insert into public.bank_api_pages(import_run_id,request_cursor,response_body)
    values(run.id,coalesce(run.next_cursor,''),(body - 'transactions' - 'balances') || jsonb_build_object('items_count',record_count))
    on conflict (import_run_id,request_cursor) do update
      set response_body = excluded.response_body, fetched_at = clock_timestamp();
    update public.bank_import_runs
    set next_cursor = v_next_cursor, pages_completed = pages_completed + 1,
      records_received = records_received + record_count,
      status = case when v_next_cursor is null then 'complete' else 'running' end,
      completed_at = case when v_next_cursor is null then clock_timestamp() else null end,
      error_code = null, error_detail = null, next_try_at = null, last_attempt_at = clock_timestamp()
    where id = run.id;
    update public.bank_connections set last_ok_at = clock_timestamp(), last_error = null, last_error_at = null where id = conn.id;
    perform bank_private.mark_token_ok(conn.company_id);
    return jsonb_build_object('ok',true,'complete',v_next_cursor is null,'page_records',record_count,'run_id',run.id);
  exception when others then
    failure_code := coalesce(failure_code,'IMPORT_ERROR_' || sqlstate);
    v_detail := coalesce(v_detail, failure_code);
    if failure_code in ('BANK_HTTP_401','BANK_TOKEN_BAD') then
      perform bank_private.mark_token_problem(conn.company_id, 'нужен новый токен', failure_code);
    elsif failure_code = 'BANK_HTTP_403' and conn.company_id is not null then
      -- 403 бывает и на одном счёте при рабочем токене (22.12.2026): решаем по отдельной проверке токена
      v_check := bank_private.token_check(conn.company_id);
      if v_check = 'bad' then
        perform bank_private.mark_token_problem(conn.company_id, 'нужен новый токен', failure_code);
      end if;
      v_detail := left(v_detail || '; токен: ' || v_check, 200);
    end if;
    update public.bank_import_runs set status = 'failed', error_code = failure_code, error_detail = v_detail,
      attempts = attempts + 1, last_attempt_at = clock_timestamp(),
      next_try_at = clock_timestamp() + bank_private.retry_delay(attempts + 1)
     where id = run.id;
    update public.bank_connections set last_error = failure_code, last_error_at = clock_timestamp() where id = conn.id;
    if conn.company_id is not null and failure_code not in ('BANK_HTTP_401','BANK_TOKEN_BAD')
       and coalesce(v_check, '') <> 'bad' then
      update public.bank_companies set last_error = failure_code where id = conn.company_id;
    end if;
    return jsonb_build_object('ok',false,'error',failure_code,'run_id',run.id,'token',v_check);
  end;
end;
$function$;

create or replace function bank_private.sync_worker(p_max_seconds integer default 150)
 returns jsonb language plpgsql set search_path to '' as $function$
declare
  t0 timestamptz := clock_timestamp();
  v_backlog_only boolean := (pg_catalog.current_setting('adonai.sync_reason', true) = 'backlog');
  comp record; v_run uuid; res jsonb; pages int := 0; companies int := 0;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('adonai-bank-worker', 0)) then
    return jsonb_build_object('ok',false,'error','WORKER_BUSY');
  end if;
  perform bank_private.sync_companies();
  for comp in
    select id from public.bank_companies
     where active and token_status not in ('нужен новый токен','нет токена')
       and (token_status = 'не проверен' or last_planned_at is null
            or (not v_backlog_only and last_planned_at < clock_timestamp() - interval '4 minutes'))
     order by created_at
  loop
    exit when clock_timestamp() - t0 > make_interval(secs => p_max_seconds);
    res := bank_private.discover_accounts(comp.id);
    if coalesce((res->>'ok')::boolean, false) then perform bank_private.plan_company(comp.id); end if;
    companies := companies + 1;
  end loop;
  loop
    exit when clock_timestamp() - t0 > make_interval(secs => p_max_seconds);
    v_run := null;
    select r.id into v_run
      from public.bank_import_runs r
      join public.bank_connections bc on bc.id = r.connection_id
      join public.bank_companies co on co.id = bc.company_id
     where r.status <> 'complete' and r.attempts < 5
       and co.active and co.token_status not in ('нужен новый токен','нет токена')
       and (r.status = 'running' or r.last_attempt_at is null
            or coalesce(r.next_try_at, r.last_attempt_at + interval '15 minutes') <= clock_timestamp())
     order by coalesce(r.last_attempt_at, r.started_at), r.started_at, r.id
     limit 1;
    exit when v_run is null;
    res := bank_private.import_page(v_run);
    pages := pages + 1;
    exit when res->>'error' = 'IMPORT_BUSY';
  end loop;
  return jsonb_build_object('ok',true,'companies',companies,'pages',pages);
end $function$;

-- то же, что было, но запрос в банк через bank_get и с очищенным описанием ошибки
create or replace function bank_private.discover_accounts(p_company uuid)
 returns jsonb language plpgsql set search_path to '' as $function$
declare
  comp public.bank_companies%rowtype;
  secret_value text;
  response extensions.http_response;
  body jsonb; item jsonb;
  v_day date; v_cursor text; v_url text; v_conn uuid; v_acc text;
  failure_code text; pages int; found_accounts int := 0;
begin
  select * into comp from public.bank_companies where id = p_company for update;
  if not found then return jsonb_build_object('ok',false,'error','COMPANY_NOT_FOUND'); end if;
  select decrypted_secret into secret_value from vault.decrypted_secrets where name = comp.token_secret_name;
  secret_value := btrim(secret_value);
  if secret_value is null or secret_value = '' then
    perform bank_private.mark_token_problem(comp.id, 'нет токена', 'BANK_TOKEN_MISSING');
    return jsonb_build_object('ok',false,'error','BANK_TOKEN_MISSING');
  end if;
  begin
    foreach v_day in array array[(now() at time zone 'Europe/Kyiv')::date - 1, (now() at time zone 'Europe/Kyiv')::date] loop
      v_cursor := null; pages := 0;
      loop
        pages := pages + 1;
        if pages > 50 then failure_code := 'PAGINATION_LOOP'; raise exception using errcode='P0001', message='Too many pages'; end if;
        perform bank_private.throttle(comp.id, null);
        v_url := 'https://acp.privatbank.ua/api/statements/balance?startDate=' || to_char(v_day,'DD-MM-YYYY')
              || '&endDate=' || to_char(v_day,'DD-MM-YYYY') || '&limit=100';
        if v_cursor is not null then v_url := v_url || '&followId=' || extensions.urlencode(v_cursor); end if;
        response := bank_private.bank_get(v_url, secret_value);
        if response.status <> 200 then
          failure_code := case when response.status = 400 and response.content ilike '%token%' then 'BANK_TOKEN_BAD' else 'BANK_HTTP_' || response.status::text end;
          raise exception using errcode = 'P0001', message = 'Bank request failed';
        end if;
        body := bank_private.response_json(response);
        if body->>'status' is distinct from 'SUCCESS' or jsonb_typeof(body->'balances') is distinct from 'array' then
          failure_code := 'BANK_RESPONSE_ERROR';
          raise exception using errcode = 'P0001', message = 'Bank response failed';
        end if;
        for item in select value from jsonb_array_elements(body->'balances') loop
          v_acc := item->>'acc';
          continue when v_acc is null or v_acc !~ '^(UA[0-9]{27}|[0-9]{14})$' or nullif(item->>'currency','') is null;
          insert into public.bank_connections(name, provider, owner_tax_id, account, token_secret_name, company_id)
          values (coalesce(nullif(item->>'nameACC',''), v_acc), 'privatbank', comp.tax_id, v_acc, comp.token_secret_name, comp.id)
          on conflict (provider, account) do update
            set company_id = excluded.company_id, token_secret_name = excluded.token_secret_name, name = excluded.name
          returning id into v_conn;
          insert into public.bank_balances(connection_id, account, currency, period_start, period_end, payload)
          values (v_conn, v_acc, item->>'currency', v_day, v_day, item)
          on conflict (connection_id, account, currency, period_start, period_end) do update
            set payload = excluded.payload, fetched_at = clock_timestamp();
          if v_day = (now() at time zone 'Europe/Kyiv')::date then found_accounts := found_accounts + 1; end if;
        end loop;
        exit when not coalesce((body->>'exist_next_page')::boolean, false);
        v_cursor := nullif(body->>'next_page_id','');
        exit when v_cursor is null;
      end loop;
    end loop;
    perform bank_private.mark_token_ok(comp.id);
    return jsonb_build_object('ok',true,'accounts',found_accounts);
  exception when others then
    failure_code := coalesce(failure_code,'DISCOVER_ERROR_' || sqlstate);
    -- запрос остатков без счёта = проверка токена организации: здесь 401/403 значит токен
    if failure_code in ('BANK_HTTP_401','BANK_HTTP_403','BANK_TOKEN_BAD') then
      perform bank_private.mark_token_problem(comp.id, 'нужен новый токен', failure_code);
    else
      update public.bank_companies set last_error = failure_code where id = comp.id;
    end if;
    return jsonb_build_object('ok',false,'error',failure_code);
  end;
end $function$;

-- пропуски и дубли: по каждому счёту организаций с рабочим токеном,
-- дни от начала выписки до вчера, не покрытые ни одной завершённой загрузкой
create or replace function bank_private.coverage_check()
 returns table(company text, account_tail text, kind text, from_day date, to_day date, days int)
 language sql stable set search_path to '' as $function$
  with acc as (
    select co.name, bc.id, right(bc.account, 4) tail, co.history_from
      from public.bank_connections bc join public.bank_companies co on co.id = bc.company_id
     where co.active and co.token_status = 'работает'),
  day as (
    select a.name, a.id, a.tail, g::date d
      from acc a, generate_series(a.history_from, (now() at time zone 'Europe/Kyiv')::date - 1, interval '1 day') g),
  miss as (
    select d.* from day d
     where not exists (select 1 from public.bank_import_runs r where r.connection_id = d.id and r.endpoint = 'transactions'
                         and r.status = 'complete' and d.d between r.period_start and r.period_end)),
  grp as (select m.*, m.d - (row_number() over (partition by m.id order by m.d))::int g from miss m)
  select name, tail, 'пропуск', min(d), max(d), count(*)::int from grp group by name, tail, id, g
  union all
  select co.name, right(t.account, 4), 'дубль', null::date, null::date, count(*)::int
    from public.bank_transactions t join public.bank_connections bc on bc.id = t.connection_id
    join public.bank_companies co on co.id = bc.company_id
   group by co.name, t.account, t.currency, t.bank_ref, t.bank_ref_line having count(*) > 1
$function$;

revoke all on function bank_private.bank_get(text,text) from public, anon, authenticated;
revoke all on function bank_private.error_detail(int,text) from public, anon, authenticated;
revoke all on function bank_private.retry_delay(int) from public, anon, authenticated;
revoke all on function bank_private.token_check(uuid) from public, anon, authenticated;
revoke all on function bank_private.import_page(uuid) from public, anon, authenticated;
revoke all on function bank_private.sync_worker(integer) from public, anon, authenticated;
revoke all on function bank_private.discover_accounts(uuid) from public, anon, authenticated;
revoke all on function bank_private.coverage_check() from public, anon, authenticated;
