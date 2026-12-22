-- Банк: ошибка одного счёта не останавливает всю организацию (Оля + Дот, 22.12.2026; версия 2 после ревью Дота).
-- 1) Токен считается плохим только при подтверждённой причине: HTTP 401 или точное сообщение банка из списка
--    bank_private.token_bad_messages (сейчас список пуст: подтверждённых примеров нет). Любой другой отказ,
--    в т.ч. 403 с упоминанием токена, — ошибка счёта/службы, организация не блокируется.
-- 2) Неудачная загрузка повторяется с паузой 15 мин, 1 ч, 3 ч, 6 ч; после 5-й неудачи прогон получает статус
--    'exhausted' (попытки исчерпаны). plan_company не создаёт новый прогон на тот же счёт и пересекающийся период.
--    Вернуть исчерпанные прогоны в работу можно только явно: bank_private.retry_exhausted() или новым токеном.
-- 3) Поиск счетов организации (discover_accounts) при неясной ошибке повторяется: 15 мин, 1 ч, 3 ч, затем каждые 6 ч
--    без лимита (политика: служба остатков может временно отказывать, данные нужны). Начиная с 5-й неудачи подряд
--    coverage_check выдаёт сигнал «поиск счетов не работает» с датой начала. Выписки по уже известным счетам
--    планируются и грузятся независимо от поиска счетов.
-- 6) Журнал изменений (audit_row) не пишет служебные поля загрузки: иначе запись на каждую страницу выписки.
-- 7) На время миграции берётся та же блокировка, что у загрузчика: параллельные загрузки ждут или пропускаются.
-- 4) В журнал пишется только код ошибки и готовое описание из списка; текст ответа банка не сохраняется.
-- 5) bank_private.coverage_check(): по всем активным организациям, и заблокированным тоже — пропуски выписки,
--    дубли, исчерпанные прогоны, пропуски остатков и неокончательные остатки.
-- Все вызовы банка в загрузке идут через bank_private.bank_get (на копии его подменяют, банк не вызывается).

-- Не даём загрузчику работать во время миграции (scheduled_sync, sync_worker, recheck_balance, refresh_run берут эту же блокировку).
set local lock_timeout = '60s';
select pg_advisory_xact_lock(hashtextextended('adonai-bank-worker', 0));

alter table public.bank_import_runs
  add column if not exists error_detail text,
  add column if not exists next_try_at timestamptz;
alter table public.bank_connections
  add column if not exists last_error text,
  add column if not exists last_error_at timestamptz,
  add column if not exists last_ok_at timestamptz;
alter table public.bank_companies
  add column if not exists discover_attempts integer not null default 0,
  add column if not exists discover_next_at timestamptz,
  add column if not exists discover_error_since timestamptz;

-- Точные сообщения банка, которые подтверждённо означают недействительный токен. Пусто, пока нет подтверждённых примеров.
create table if not exists bank_private.token_bad_messages (message text primary key, note text, added_at timestamptz not null default now());
revoke all on bank_private.token_bad_messages from public, anon, authenticated;

alter table public.bank_import_runs drop constraint if exists bank_import_runs_status_check;
alter table public.bank_import_runs add constraint bank_import_runs_status_check
  check (status = any (array['running','failed','complete','exhausted']));
update public.bank_import_runs set status = 'exhausted', next_try_at = null
 where status in ('running','failed') and attempts >= 5;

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

-- Подтверждённая проблема токена: 401, или 400/403 с точным сообщением из token_bad_messages. Иначе — не ясно.
create or replace function bank_private.is_token_error(p_status int, p_content text)
 returns boolean language plpgsql stable set search_path to '' as $function$
declare j jsonb; m text;
begin
  if p_status = 401 then return true; end if;
  if p_status not in (400, 403) then return false; end if;
  begin j := p_content::jsonb; exception when others then return false; end;
  if jsonb_typeof(j) <> 'object' then return false; end if;
  m := btrim(coalesce(j->>'message', j->>'error', ''));
  return m <> '' and exists (select 1 from bank_private.token_bad_messages t where t.message = m);
end $function$;

-- Готовые описания: в журнал не попадает ни одного слова из ответа банка.
create or replace function bank_private.error_text(p_code text)
 returns text language sql immutable set search_path to '' as $function$
  select case
    when p_code = 'BANK_HTTP_400' then 'HTTP 400: банк отклонил запрос'
    when p_code = 'BANK_HTTP_401' then 'HTTP 401: токен не принят'
    when p_code = 'BANK_HTTP_403' then 'HTTP 403: доступ запрещён'
    when p_code = 'BANK_HTTP_404' then 'HTTP 404: не найдено'
    when p_code = 'BANK_HTTP_429' then 'HTTP 429: слишком много запросов'
    when p_code ~ '^BANK_HTTP_5[0-9]{2}$' then 'HTTP ' || right(p_code, 3) || ': ошибка на стороне банка'
    when p_code ~ '^BANK_HTTP_[0-9]{3}$' then 'HTTP ' || right(p_code, 3) || ': неожиданный ответ банка'
    when p_code = 'BANK_TOKEN_BAD' then 'банк сообщил, что токен не подходит'
    when p_code = 'BANK_TOKEN_MISSING' then 'нет токена в хранилище'
    when p_code = 'BANK_RESPONSE_ERROR' then 'банк вернул ошибку в ответе'
    when p_code = 'INVALID_BANK_RESPONSE' then 'ответ банка не по формату'
    when p_code = 'PAGINATION_LOOP' then 'ошибка листания страниц'
    when p_code = 'WRONG_ACCOUNT_OR_OWNER' then 'в ответе чужой счёт'
    when p_code = 'INVALID_TRANSACTION' then 'операция в ответе не по формату'
    when p_code = 'WRONG_BALANCE_ACCOUNT' then 'остаток в ответе по чужому счёту'
    when p_code ~ '^(IMPORT|DISCOVER)_ERROR_[0-9A-Z]{5}$' then 'внутренняя ошибка загрузки'
    else 'другая ошибка'
  end;
$function$;

create or replace function bank_private.retry_delay(p_attempts int)
 returns interval language sql immutable set search_path to '' as $function$
  select case when p_attempts <= 1 then interval '15 minutes' when p_attempts = 2 then interval '1 hour'
              when p_attempts = 3 then interval '3 hours' else interval '6 hours' end;
$function$;

-- Проверка токена одним запросом остатков организации: 'ok', 'bad' (только подтверждённая причина) или 'unknown'.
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
  if bank_private.is_token_error(r.status, r.content) then return 'bad'; end if;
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
  v_att integer;
  v_st text;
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
    update public.bank_import_runs set error_code = 'BANK_TOKEN_MISSING', error_detail = bank_private.error_text('BANK_TOKEN_MISSING'),
      attempts = attempts + 1, last_attempt_at = clock_timestamp(),
      status = case when attempts + 1 >= 5 then 'exhausted' else 'failed' end,
      next_try_at = case when attempts + 1 >= 5 then null else clock_timestamp() + bank_private.retry_delay(attempts + 1) end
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
      failure_code := case when response.status = 401 then 'BANK_HTTP_401'
                           when bank_private.is_token_error(response.status, response.content) then 'BANK_TOKEN_BAD'
                           else 'BANK_HTTP_' || response.status::text end;
      raise exception using errcode = 'P0001', message = 'Bank request failed';
    end if;
    body := bank_private.response_json(response);
    if body ->> 'status' is distinct from 'SUCCESS' then
      failure_code := 'BANK_RESPONSE_ERROR';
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
    v_detail := bank_private.error_text(failure_code);
    if failure_code in ('BANK_HTTP_401','BANK_TOKEN_BAD') then
      perform bank_private.mark_token_problem(conn.company_id, 'нужен новый токен', failure_code);
    elsif failure_code = 'BANK_HTTP_403' and conn.company_id is not null then
      -- 403 бывает и на одном счёте при рабочем токене (22.12.2026): решаем по отдельной проверке токена
      v_check := bank_private.token_check(conn.company_id);
      if v_check = 'bad' then
        perform bank_private.mark_token_problem(conn.company_id, 'нужен новый токен', failure_code);
      end if;
      v_detail := v_detail || case v_check when 'ok' then '; проверка токена: работает'
                                           when 'bad' then '; проверка токена: не работает'
                                           else '; проверка токена: не ясно' end;
    end if;
    v_att := run.attempts + 1;
    v_st := case when v_att >= 5 then 'exhausted' else 'failed' end;
    update public.bank_import_runs set status = v_st, error_code = failure_code, error_detail = v_detail,
      attempts = v_att, last_attempt_at = clock_timestamp(),
      next_try_at = case when v_st = 'exhausted' then null else clock_timestamp() + bank_private.retry_delay(v_att) end
     where id = run.id;
    update public.bank_connections set last_error = failure_code, last_error_at = clock_timestamp() where id = conn.id;
    if conn.company_id is not null and failure_code not in ('BANK_HTTP_401','BANK_TOKEN_BAD')
       and coalesce(v_check, '') <> 'bad' then
      update public.bank_companies set last_error = failure_code where id = conn.company_id;
    end if;
    return jsonb_build_object('ok',false,'error',failure_code,'run_id',run.id,'token',v_check,'status',v_st,'attempts',v_att);
  end;
end;
$function$;


-- Прогон к выполнению: не завершён, попытки не исчерпаны, срок повтора пришёл, организация не заблокирована.
create or replace function bank_private.run_due(r public.bank_import_runs, p_at timestamptz)
 returns boolean language sql stable set search_path to '' as $function$
  select r.status in ('running','failed') and r.attempts < 5
     and (r.status = 'running' or r.last_attempt_at is null
          or coalesce(r.next_try_at, r.last_attempt_at + interval '15 minutes') <= p_at);
$function$;

create or replace function bank_private.discover_due(c public.bank_companies, p_at timestamptz)
 returns boolean language sql stable set search_path to '' as $function$
  select c.active and c.token_status not in ('нужен новый токен','нет токена')
     and (c.discover_next_at is null or c.discover_next_at <= p_at);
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
    select c.id, bank_private.discover_due(c, clock_timestamp()) due from public.bank_companies c
     where c.active and c.token_status not in ('нужен новый токен','нет токена')
       and (c.token_status = 'не проверен' or c.last_planned_at is null
            or (not v_backlog_only and c.last_planned_at < clock_timestamp() - interval '4 minutes'))
     order by c.created_at
  loop
    exit when clock_timestamp() - t0 > make_interval(secs => p_max_seconds);
    res := null;
    if comp.due then res := bank_private.discover_accounts(comp.id); end if;
    -- выписки по уже известным счетам планируем, даже если поиск счетов сейчас не удался или ждёт паузы
    if coalesce((res->>'ok')::boolean, false)
       or exists (select 1 from public.bank_connections bc where bc.company_id = comp.id) then
      perform bank_private.plan_company(comp.id);
    end if;
    companies := companies + 1;
  end loop;
  loop
    exit when clock_timestamp() - t0 > make_interval(secs => p_max_seconds);
    v_run := null;
    select r.id into v_run
      from public.bank_import_runs r
      join public.bank_connections bc on bc.id = r.connection_id
      join public.bank_companies co on co.id = bc.company_id
     where bank_private.run_due(r, clock_timestamp())
       and co.active and co.token_status not in ('нужен новый токен','нет токена')
     order by coalesce(r.last_attempt_at, r.started_at), r.started_at, r.id
     limit 1;
    exit when v_run is null;
    res := bank_private.import_page(v_run);
    pages := pages + 1;
    exit when res->>'error' = 'IMPORT_BUSY';
  end loop;
  return jsonb_build_object('ok',true,'companies',companies,'pages',pages);
end $function$;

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
          failure_code := case when response.status = 401 then 'BANK_HTTP_401'
                               when bank_private.is_token_error(response.status, response.content) then 'BANK_TOKEN_BAD'
                               else 'BANK_HTTP_' || response.status::text end;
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
    update public.bank_companies set discover_attempts = 0, discover_next_at = null, discover_error_since = null
     where id = comp.id and (discover_attempts <> 0 or discover_next_at is not null or discover_error_since is not null);
    return jsonb_build_object('ok',true,'accounts',found_accounts);
  exception when others then
    failure_code := coalesce(failure_code,'DISCOVER_ERROR_' || sqlstate);
    if failure_code in ('BANK_HTTP_401','BANK_TOKEN_BAD') then
      perform bank_private.mark_token_problem(comp.id, 'нужен новый токен', failure_code);
    else
      -- неясная ошибка (в т.ч. общий 403): организация не блокируется, повтор с паузой
      update public.bank_companies set last_error = failure_code,
             discover_attempts = discover_attempts + 1,
             discover_next_at = clock_timestamp() + bank_private.retry_delay(discover_attempts + 1),
             discover_error_since = coalesce(discover_error_since, clock_timestamp())
       where id = comp.id;
    end if;
    return jsonb_build_object('ok',false,'error',failure_code);
  end;
end $function$;

-- Как в рабочей базе, плюс: исчерпанный прогон не повторяется новым прогоном на тот же счёт и период.
create or replace function bank_private.plan_company(p_company uuid)
 returns integer language plpgsql set search_path to '' as $function$
declare comp public.bank_companies%rowtype; c record; v_today date; v_start date; v_last date; v_min date; v_block date; created int := 0;
begin
  select * into comp from public.bank_companies where id = p_company;
  if not found then return 0; end if;
  v_today := (now() at time zone 'Europe/Kyiv')::date;
  for c in select id from public.bank_connections where company_id = p_company loop
    if not exists (select 1 from public.bank_import_runs r where r.connection_id = c.id and r.endpoint = 'transactions'
                   and r.status in ('running','failed')) then
      select max(period_end), min(period_start) into v_last, v_min from public.bank_import_runs r
       where r.connection_id = c.id and r.endpoint = 'transactions' and r.status = 'complete';
      -- same day again: yesterday and today; first run of a new day: the last 3 days, for late bookings
      v_start := greatest(coalesce(v_last - case when v_last >= v_today then 1 else 3 end, comp.history_from), comp.history_from);
      select max(period_end) into v_block from public.bank_import_runs r
       where r.connection_id = c.id and r.endpoint = 'transactions' and r.status = 'exhausted' and r.period_end >= v_start;
      if v_block is not null then v_start := v_block + 1; end if;
      if v_start <= v_today then
        insert into public.bank_import_runs(connection_id, period_start, period_end, endpoint)
        values (c.id, v_start, v_today, 'transactions');
        created := created + 1;
      end if;
      if v_min is not null and comp.history_from < v_min
         and not exists (select 1 from public.bank_import_runs r where r.connection_id = c.id and r.endpoint = 'transactions'
                           and r.status = 'exhausted' and r.period_start <= v_min and r.period_end >= comp.history_from) then
        insert into public.bank_import_runs(connection_id, period_start, period_end, endpoint)
        values (c.id, comp.history_from, v_min, 'transactions');
        created := created + 1;
      end if;
    end if;
  end loop;
  update public.bank_companies set last_planned_on = v_today, last_planned_at = clock_timestamp() where id = p_company;
  return created;
end $function$;

-- Как в рабочей базе; новый токен возвращает в работу и исчерпанные прогоны, и поиск счетов.
create or replace function bank_private.sync_companies()
 returns void language plpgsql set search_path to '' as $function$
begin
  -- Имя секрета: privat_<код>, приват_<код> или пріват_<код> (любые буквы, большие/маленькие)
  insert into public.bank_companies(tax_id, name, token_secret_name)
  select substring(s.name from '_([0-9]{8,10})$'),
         coalesce(nullif(btrim(s.description),''), 'Предприятие ' || substring(s.name from '_([0-9]{8,10})$')),
         s.name
    from vault.secrets s
   where lower(btrim(s.name)) ~ '^(privat|приват|пріват)_[0-9]{8,10}$'
  on conflict do nothing;

  with fixed as (
    update public.bank_companies c
       set token_status = 'не проверен', token_problem_at = null, last_error = null,
           discover_attempts = 0, discover_next_at = null, discover_error_since = null
      from vault.secrets s
     where s.name = c.token_secret_name
       and c.token_status in ('нужен новый токен','нет токена')
       and s.updated_at > coalesce(c.token_problem_at, '-infinity'::timestamptz)
    returning c.id)
  update public.bank_import_runs r
     set attempts = 0, next_try_at = null, status = case when r.status = 'exhausted' then 'failed' else r.status end
    from public.bank_connections bc
   where bc.id = r.connection_id and bc.company_id in (select id from fixed) and r.status <> 'complete';

  update public.bank_companies c
     set token_status = 'нет токена', token_problem_at = clock_timestamp(), last_error = 'BANK_TOKEN_MISSING'
   where c.token_status <> 'нет токена'
     and not exists (select 1 from vault.secrets s where s.name = c.token_secret_name);
end $function$;

-- Есть ли работа прямо сейчас (а не «есть неудачный прогон с паузой»).
create or replace function bank_private.has_backlog(p_at timestamptz default clock_timestamp())
 returns boolean language sql stable set search_path to '' as $function$
  select exists (select 1 from public.bank_companies c
                  where bank_private.discover_due(c, p_at) and (c.token_status = 'не проверен' or c.last_planned_at is null))
      or exists (select 1 from public.bank_import_runs r
                  join public.bank_connections bc on bc.id = r.connection_id
                  join public.bank_companies co on co.id = bc.company_id
                 where bank_private.run_due(r, p_at)
                   and co.active and co.token_status not in ('нужен новый токен','нет токена'));
$function$;

-- Расписание как в рабочей базе: 8:00–19:45 каждые 15 мин, 20:00, ночью 3:00 (Киев); при работе — сразу.
create or replace function bank_private.sync_reason(p_kyiv timestamp, p_backlog boolean)
 returns text language sql immutable set search_path to '' as $function$
  select case
    when p_backlog then 'backlog'
    when (extract(hour from p_kyiv) between 8 and 19 and extract(minute from p_kyiv)::int % 15 = 0)
         or (extract(hour from p_kyiv) = 20 and extract(minute from p_kyiv) = 0) then 'day'
    when extract(hour from p_kyiv) = 3 and extract(minute from p_kyiv) = 0 then 'night'
  end;
$function$;

create or replace function bank_private.scheduled_sync()
 returns jsonb language plpgsql set search_path to '' as $function$
declare reason text;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('adonai-bank-worker', 0)) then
    return jsonb_build_object('skip', 'busy');
  end if;
  perform app_private.bank_daily_flush();
  perform bank_private.sync_companies();
  reason := bank_private.sync_reason((now() at time zone 'Europe/Kyiv')::timestamp, bank_private.has_backlog(clock_timestamp()));
  if reason is null then return jsonb_build_object('skip', 'schedule'); end if;
  return bank_private.run_sync(reason);
end $function$;

-- Явно вернуть исчерпанные прогоны в работу (после того как причина выяснена). Сам ничего не вызывает.
create or replace function bank_private.retry_exhausted(p_company uuid default null, p_connection uuid default null)
 returns integer language plpgsql set search_path to '' as $function$
declare n int;
begin
  if p_company is null and p_connection is null then
    raise exception using errcode = '22023', message = 'Нужна организация или счёт';
  end if;
  update public.bank_import_runs r set status = 'failed', attempts = 0, next_try_at = null
    from public.bank_connections bc
   where bc.id = r.connection_id and r.status = 'exhausted'
     and (p_connection is null or bc.id = p_connection)
     and (p_company is null or bc.company_id = p_company);
  get diagnostics n = row_count;
  return n;
end $function$;

-- Полнота загрузки по всем активным организациям, и заблокированным тоже.
create or replace function bank_private.coverage_check()
 returns table(company text, token_status text, account_tail text, kind text, from_day date, to_day date, days int)
 language sql stable set search_path to '' as $function$
  with acc as (
    select co.name, co.token_status st, bc.id, right(bc.account, 4) tail, co.history_from
      from public.bank_connections bc join public.bank_companies co on co.id = bc.company_id
     where co.active),
  y as (select (now() at time zone 'Europe/Kyiv')::date - 1 d),
  tday as (
    select a.*, g::date d from acc a, y, generate_series(a.history_from, y.d, interval '1 day') g),
  tmiss as (
    select t.* from tday t
     where not exists (select 1 from public.bank_import_runs r where r.connection_id = t.id and r.endpoint = 'transactions'
                         and r.status = 'complete' and t.d between r.period_start and r.period_end)),
  bfirst as (
    select a.id, min(b.period_start) f from acc a join public.bank_balances b on b.connection_id = a.id and b.period_start = b.period_end group by a.id),
  bday as (
    select a.*, g::date d from acc a join bfirst f on f.id = a.id, y, generate_series(f.f, y.d, interval '1 day') g),
  bmiss as (
    select x.*, 'пропуск остатков'::text k from bday x
     where not exists (select 1 from public.bank_balances b where b.connection_id = x.id and b.period_start = x.d and b.period_end = x.d)
    union all
    select x.*, 'остаток не окончательный' from bday x
     where exists (select 1 from public.bank_balances b where b.connection_id = x.id and b.period_start = x.d and b.period_end = x.d)
       and not exists (select 1 from public.bank_balances b where b.connection_id = x.id and b.period_start = x.d and b.period_end = x.d
                         and b.source_is_final_bal = 'true')),
  grp as (
    select name, st, tail, id, 'пропуск выписки'::text k, d, d - (row_number() over (partition by id order by d))::int g from tmiss
    union all
    select name, st, tail, id, k, d, d - (row_number() over (partition by id, k order by d))::int from bmiss)
  select name, st, tail, k, min(d), max(d), count(*)::int from grp group by name, st, tail, id, k, g
  union all
  select a.name, a.st, a.tail, 'попытки исчерпаны', r.period_start, r.period_end, (r.period_end - r.period_start + 1)
    from public.bank_import_runs r join acc a on a.id = r.connection_id where r.status = 'exhausted'
  union all
  select a.name, a.st, a.tail, 'нет данных по остаткам', a.history_from, y.d, (y.d - a.history_from + 1)
    from acc a, y where not exists (select 1 from bfirst f where f.id = a.id)
  union all
  select co.name, co.token_status, null::text, 'поиск счетов не работает', (co.discover_error_since at time zone 'Europe/Kyiv')::date,
         (now() at time zone 'Europe/Kyiv')::date,
         ((now() at time zone 'Europe/Kyiv')::date - (co.discover_error_since at time zone 'Europe/Kyiv')::date + 1)
    from public.bank_companies co where co.active and co.discover_attempts >= 5
  union all
  select co.name, co.token_status, right(t.account, 4), 'дубль', null::date, null::date, count(*)::int
    from public.bank_transactions t join public.bank_connections bc on bc.id = t.connection_id
    join public.bank_companies co on co.id = bc.company_id
   group by co.name, co.token_status, t.account, t.currency, t.bank_ref, t.bank_ref_line having count(*) > 1
$function$;

-- Журнал изменений: служебные поля загрузки не пишем (как уже не писали last_request_at).
drop trigger if exists audit_row on public.bank_connections;
create trigger audit_row after insert or delete or update on public.bank_connections for each row
  execute function app_private.audit_row('bank', 'last_request_at,last_error,last_error_at,last_ok_at');
drop trigger if exists audit_row on public.bank_companies;
create trigger audit_row after insert or delete or update on public.bank_companies for each row
  execute function app_private.audit_row('bank', 'token_problem_at,token_checked_at,last_success_at,last_planned_on,last_request_at,last_error,last_planned_at,token_status,discover_attempts,discover_next_at,discover_error_since');

revoke all on function bank_private.bank_get(text,text) from public, anon, authenticated;
revoke all on function bank_private.is_token_error(int,text) from public, anon, authenticated;
revoke all on function bank_private.error_text(text) from public, anon, authenticated;
revoke all on function bank_private.retry_delay(int) from public, anon, authenticated;
revoke all on function bank_private.token_check(uuid) from public, anon, authenticated;
revoke all on function bank_private.import_page(uuid) from public, anon, authenticated;
revoke all on function bank_private.run_due(public.bank_import_runs, timestamptz) from public, anon, authenticated;
revoke all on function bank_private.discover_due(public.bank_companies, timestamptz) from public, anon, authenticated;
revoke all on function bank_private.sync_worker(integer) from public, anon, authenticated;
revoke all on function bank_private.discover_accounts(uuid) from public, anon, authenticated;
revoke all on function bank_private.plan_company(uuid) from public, anon, authenticated;
revoke all on function bank_private.sync_companies() from public, anon, authenticated;
revoke all on function bank_private.has_backlog(timestamptz) from public, anon, authenticated;
revoke all on function bank_private.sync_reason(timestamp, boolean) from public, anon, authenticated;
revoke all on function bank_private.scheduled_sync() from public, anon, authenticated;
revoke all on function bank_private.retry_exhausted(uuid, uuid) from public, anon, authenticated;
revoke all on function bank_private.coverage_check() from public, anon, authenticated;
