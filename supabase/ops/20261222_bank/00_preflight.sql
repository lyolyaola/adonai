-- Шаг 0 выката: только чтение. Проверяет, что рабочая база такая же, как та, на которой всё проверено.
-- При любом расхождении — ошибка «ПРЕДПРОВЕРКА», выкат не начинать. Ничего не меняет.
do $$
declare
  fp jsonb; fn jsonb; bad text[] := '{}'; k text;
  exp_tables jsonb := '{"bank_api_pages":"665a356b10cd4a1319d405cc0501e3b2","bank_balances":"f12fb0f81f7bfab40ebea50e4c924958",
    "bank_companies":"1ec821cec4f3c1c424cad3c5c0d1df49","bank_connections":"8d218052eb7627b7124df44617893903",
    "bank_import_runs":"b6f2c69d58dd2ca3d592908fe7964426","bank_transactions":"1e64bfec9d6bf0bba5a97e81008c96e2"}';
  -- рабочая база 22.12.2026: функции, которые меняет миграция, и те, от которых она зависит
  exp_funcs jsonb := '{"bank_private.sync_worker(integer)":"bf9161365b9abb1bed23030071ed532c",
    "bank_private.import_page(uuid)":"eca6b5ac138292ec44b31986ce23030c","bank_private.discover_accounts(uuid)":"3b19bb7cb117f5baf0e47a0e0202e1e3",
    "bank_private.plan_company(uuid)":"83642d6f531f92bafa406a16e81079f7","bank_private.scheduled_sync()":"e57efe4c49760d8e05929584deb4099a",
    "bank_private.sync_companies()":"30b083fbfe338dca446d5b57ebe98f6a","bank_private.mark_token_problem(uuid,text,text)":"dd90ca494d39f18d16ee117de7d62c67",
    "bank_private.mark_token_ok(uuid)":"4f430d1bb68c581597f649c1d9e79da7","bank_private.throttle(uuid,uuid)":"2aeaaf9ebfd3bd2e890cc21b6c1a1ea4",
    "bank_private.response_json(extensions.http_response)":"4fd31ec9375ed7940a3eb924bb31edbf","bank_private.run_sync(text)":"96dd707bed868ddfe5aecdd37812af63"}';
begin
  if current_setting('server_version_num')::int < 170000 then bad := bad || 'версия PostgreSQL ниже 17'; end if;
  select jsonb_object_agg(t, h) into fp from (
    select t, md5(string_agg(x, E'\n' order by x)) h from (
      select c.table_name::text t, 'col '||c.column_name||' '||c.data_type||' '||c.is_nullable||' '||coalesce(c.column_default,'-')||' '||regexp_replace(coalesce(c.generation_expression,'-'),'\s+',' ','g') x
        from information_schema.columns c where c.table_schema='public' and c.table_name in ('bank_companies','bank_connections','bank_import_runs','bank_balances','bank_transactions','bank_api_pages')
      union all
      select conrelid::regclass::text, 'con '||contype::text||' '||pg_get_constraintdef(oid) from pg_constraint
       where conrelid in ('public.bank_companies'::regclass,'public.bank_connections'::regclass,'public.bank_import_runs'::regclass,'public.bank_balances'::regclass,'public.bank_transactions'::regclass,'public.bank_api_pages'::regclass)
      union all
      select tgrelid::regclass::text, 'trg '||pg_get_triggerdef(oid) from pg_trigger where not tgisinternal and tgname = 'audit_row'
        and tgrelid in ('public.bank_companies'::regclass,'public.bank_connections'::regclass)) z group by t) y;
  for k in select jsonb_object_keys(exp_tables) loop
    if fp->>k is distinct from exp_tables->>k then bad := bad || ('таблица ' || k || ' отличается'); end if;
  end loop;
  for k in select jsonb_object_keys(exp_funcs) loop
    if to_regprocedure(k) is null then bad := bad || ('нет функции ' || k);
    elsif md5(regexp_replace(pg_get_functiondef(to_regprocedure(k)),'\s+','','g')) <> exp_funcs->>k then bad := bad || ('функция ' || k || ' изменилась'); end if;
  end loop;
  for k in select unnest(array['bank_private.bank_get(text,text)','bank_private.is_token_error(integer,text)','bank_private.error_text(text)',
    'bank_private.retry_delay(integer)','bank_private.token_check(uuid)','bank_private.has_backlog(timestamp with time zone)',
    'bank_private.sync_reason(timestamp without time zone,boolean)','bank_private.retry_exhausted(uuid,uuid)','bank_private.coverage_check()']) loop
    if to_regprocedure(k) is not null then bad := bad || ('уже есть ' || k); end if;
  end loop;
  if to_regclass('bank_private.token_bad_messages') is not null then bad := bad || 'уже есть token_bad_messages'::text; end if;
  if to_regclass('app_private.bank_fix_backup') is not null then bad := bad || 'уже есть bank_fix_backup (выкат начинали?)'::text; end if;
  -- Схема bank_private закрыта для anon и authenticated целиком (без USAGE функции не вызвать).
  -- Справка: card_mask(text) имеет право PUBLIC на вызов, но без USAGE на схему оно не действует (22.12.2026).
  if has_schema_privilege('anon', 'bank_private', 'usage') or has_schema_privilege('authenticated', 'bank_private', 'usage') then
    bad := bad || 'у anon или authenticated есть доступ к схеме bank_private'::text;
  end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'bank_private'
             and p.proname <> 'card_mask'
             and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))) then
    bad := bad || 'anon или authenticated имеют право вызова функций bank_private'::text;
  end if;
  if cardinality(bad) > 0 then raise exception 'ПРЕДПРОВЕРКА: %', array_to_string(bad, '; '); end if;
  raise notice 'предпроверка пройдена';
end $$;
select 'предпроверка пройдена' result;
