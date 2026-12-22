-- А-Банк Open API: только просмотр. Список счетов (EXAPI0002) и выписка (EXAPI0003).
-- Платежей здесь нет и не будет. Токен получает функция abank (EXAPI0001) только по кнопке владельца.
-- Ключ, System ID и токены лежат только в Vault; в таблицы, журналы и ответы сайту они не попадают.

-- 1. Счёт А-Банка — та же строка bank_connections, provider = 'abank'.
alter table public.bank_connections drop constraint bank_connections_provider_check;
alter table public.bank_connections add constraint bank_connections_provider_check
  check (provider in ('privatbank','abank'));

-- 2. Загрузчик Привата не трогает счета А-Банка (иначе он пошёл бы с токеном Привата за чужим счётом).
create or replace function bank_private.plan_company(p_company uuid)
 returns integer language plpgsql set search_path to '' as $function$
declare comp public.bank_companies%rowtype; c record; v_today date; v_start date; v_last date; v_min date; v_block date; created int := 0;
begin
  select * into comp from public.bank_companies where id = p_company;
  if not found then return 0; end if;
  v_today := (now() at time zone 'Europe/Kyiv')::date;
  for c in select id from public.bank_connections where company_id = p_company and provider = 'privatbank' loop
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

-- sync_worker планирует организацию, если у неё есть счета; считаем только счета Привата.
do $$
declare d text := pg_get_functiondef('bank_private.sync_worker(integer)'::regprocedure);
begin
  if position('where bc.company_id = comp.id)' in d) = 0 then raise exception 'sync_worker изменился, правка не применена'; end if;
  execute replace(d, 'where bc.company_id = comp.id)', 'where bc.company_id = comp.id and bc.provider = ''privatbank'')');
end $$;

-- coverage_check проверяет полноту по прогонам Привата; счета А-Банка проверяются в abank_status().
do $$
declare d text := pg_get_functiondef('bank_private.coverage_check()'::regprocedure);
begin
  if position(E'join public.bank_companies co on co.id = bc.company_id\n     where co.active),' in d) = 0 then raise exception 'coverage_check изменился, правка не применена'; end if;
  execute replace(d, E'join public.bank_companies co on co.id = bc.company_id\n     where co.active),',
                     E'join public.bank_companies co on co.id = bc.company_id\n     where co.active and bc.provider = ''privatbank''),');
end $$;

-- 3. Токены А-Банка (по одному на организацию). Сам токен — только в Vault под secret_name.
create table bank_private.abank_tokens (
  tax_id text primary key check (tax_id ~ '^[0-9]{8,10}$'),
  company_id uuid not null references public.bank_companies(id),
  secret_name text not null unique check (secret_name ~ '^abank_token_[0-9]{8,10}$'),
  status text not null default 'ждёт активации' check (status in ('ждёт активации','работает','ошибка')),
  history_from date not null default date '2026-01-01',
  created_at timestamptz not null default now(),
  last_ok_at timestamptz,
  last_error text,
  last_error_at timestamptz);

create table bank_private.abank_runs (
  id bigserial primary key,
  at timestamptz not null default clock_timestamp(),
  tax_id text not null,
  connection_id uuid references public.bank_connections(id),
  kind text not null check (kind in ('link','accounts','payments')),
  period_from date, period_to date,
  ok boolean not null,
  received int not null default 0,
  saved int not null default 0,
  error_code text check (error_code ~ '^[a-z0-9_]{1,40}$'));
create index abank_runs_conn on bank_private.abank_runs(connection_id, kind, ok, period_to);
revoke all on bank_private.abank_tokens, bank_private.abank_runs from public, anon, authenticated;

-- код ошибки банка: только короткий латинский код; текст и stacktrace банка не храним
create or replace function bank_private.abank_code(p text) returns text language sql immutable set search_path to '' as $$
  select case when lower(coalesce(p,'')) ~ '^[a-z0-9_]{1,40}$' then lower(p) else 'other' end $$;

-- 4. Функции для Edge Function abank (вызываются только с ключом service_role).
-- 4.1 Настройки: System ID, закрытый ключ, токены. Только для service_role.
create or replace function public.abank_job(p_tax_id text default null)
 returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object(
    'system_id', (select btrim(decrypted_secret) from vault.decrypted_secrets where name = 'abank_system_id'),
    'key',       (select decrypted_secret from vault.decrypted_secrets where name = 'abank_private_key'),
    -- только на тестовой копии: адрес мок-банка (в рабочей базе такого секрета нет; функция пускает лишь *.supabase.co/functions/v1/abank-mock)
    'mock_base', (select btrim(decrypted_secret) from vault.decrypted_secrets where name = 'abank_mock_base'),
    'tokens', coalesce((select jsonb_agg(jsonb_build_object('tax_id', t.tax_id, 'token', btrim(v.decrypted_secret)) order by t.tax_id)
                  from bank_private.abank_tokens t join vault.decrypted_secrets v on v.name = t.secret_name
                 where p_tax_id is null or t.tax_id = p_tax_id), '[]'::jsonb)) $$;

-- 4.2 Для получения токена (EXAPI0001): телефон и организация. Организация должна быть в bank_companies.
create or replace function public.abank_link_config(p_tax_id text)
 returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object(
    'system_id', (select btrim(decrypted_secret) from vault.decrypted_secrets where name = 'abank_system_id'),
    'key',       (select decrypted_secret from vault.decrypted_secrets where name = 'abank_private_key'),
    'phone',     (select btrim(decrypted_secret) from vault.decrypted_secrets where name = 'abank_adonai_phone'),
    'mock_base', (select btrim(decrypted_secret) from vault.decrypted_secrets where name = 'abank_mock_base'),
    'company',   (select c.name from public.bank_companies c where c.tax_id = p_tax_id),
    'has_token', exists (select 1 from bank_private.abank_tokens t where t.tax_id = p_tax_id)) $$;

-- 4.3 Сохранить новый токен в Vault (или заменить старый).
create or replace function public.abank_store_token(p_tax_id text, p_token text)
 returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_company uuid; v_name text := 'abank_token_' || p_tax_id; v_id uuid;
begin
  if p_tax_id !~ '^[0-9]{8,10}$' or p_token !~ '^[A-Za-z0-9._~+/=-]+$' or length(p_token) not between 8 and 4096 then
    raise exception 'abank_bad_input';
  end if;
  select id into v_company from public.bank_companies where tax_id = p_tax_id;
  if v_company is null then raise exception 'abank_no_company'; end if;
  select id into v_id from vault.secrets where name = v_name;
  if v_id is null then
    perform vault.create_secret(p_token, v_name, 'А-Банк, только выписки');
  else
    perform vault.update_secret(v_id, p_token);
  end if;
  insert into bank_private.abank_tokens(tax_id, company_id, secret_name) values (p_tax_id, v_company, v_name)
  on conflict (tax_id) do update set status = 'ждёт активации', last_error = null, last_error_at = null, created_at = now();
  insert into bank_private.abank_runs(tax_id, kind, ok) values (p_tax_id, 'link', true);
  return jsonb_build_object('ok', true);
end $$;

-- 4.4 Записать счета из EXAPI0002, вернуть счета и с какой даты грузить.
create or replace function public.abank_save_accounts(p_tax_id text, p_accounts jsonb)
 returns jsonb language plpgsql security definer set search_path to '' as $$
declare tk bank_private.abank_tokens%rowtype; a jsonb; v_iban text; v_ccy text; v_conn uuid; out jsonb := '[]'; v_from date; n int := 0;
begin
  select * into tk from bank_private.abank_tokens where tax_id = p_tax_id;
  if not found then raise exception 'abank_no_token'; end if;
  for a in select value from jsonb_array_elements(coalesce(p_accounts, '[]')) loop
    v_iban := upper(btrim(a->>'iban'));
    -- счёт чужой организации или неверный номер — пропускаем
    if v_iban !~ '^UA[0-9]{27}$' or coalesce(a->>'okpo','') <> p_tax_id then continue; end if;
    v_ccy := case a->>'currency' when '980' then 'UAH' when '840' then 'USD' when '978' then 'EUR' when '985' then 'PLN' else a->>'currency' end;
    insert into public.bank_connections(name, provider, owner_tax_id, account, token_secret_name, company_id)
    values (left('А-Банк ' || coalesce(nullif(btrim(a->>'name_short'),''), nullif(btrim(a->>'name_full'),''), right(v_iban,4)) || ' ' || v_ccy, 120),
            'abank', p_tax_id, v_iban, tk.secret_name, tk.company_id)
    on conflict (provider, account) do update set last_ok_at = clock_timestamp()
      where public.bank_connections.owner_tax_id = excluded.owner_tax_id
    returning id into v_conn;
    if v_conn is null then continue; end if;
    -- после первой загрузки: последние 3 дня заново (поздние проводки банка)
    select max(period_to) - 3 into v_from from bank_private.abank_runs r
     where r.connection_id = v_conn and r.kind = 'payments' and r.ok;
    v_from := greatest(coalesce(v_from, tk.history_from), tk.history_from);
    out := out || jsonb_build_object('connection_id', v_conn, 'iban', v_iban, 'from', v_from,
                                     'balance', a->'balance', 'currency', v_ccy);
    n := n + 1;
  end loop;
  update bank_private.abank_tokens set status = 'работает', last_ok_at = clock_timestamp(), last_error = null, last_error_at = null
   where tax_id = p_tax_id;
  insert into bank_private.abank_runs(tax_id, kind, ok, received, saved) values (p_tax_id, 'accounts', true, jsonb_array_length(coalesce(p_accounts,'[]')), n);
  return out;
end $$;

-- 4.5 Записать выписку EXAPI0003 по одному счёту в bank_transactions (в формате Привата, чтобы журнал, контрагенты и проводки работали как есть).
create or replace function public.abank_save_payments(p_connection uuid, p_from date, p_to date, p_items jsonb)
 returns jsonb language plpgsql security definer set search_path to '' as $$
declare conn public.bank_connections%rowtype; it jsonb; my jsonb; other jsonb; dir text; ccy text; d date; dc timestamp;
        got int := 0; saved int := 0; skipped int := 0; cnt int;
begin
  select * into conn from public.bank_connections where id = p_connection and provider = 'abank';
  if not found then raise exception 'abank_no_connection'; end if;
  for it in select value from jsonb_array_elements(coalesce(p_items, '[]')) loop
    got := got + 1;
    if nullif(btrim(it->>'payment_ref'),'') is null or (it->>'date') !~ '^\d{4}-\d{2}-\d{2}' then skipped := skipped + 1; continue; end if;
    if upper(it->'credit'->>'iban') = conn.account then dir := 'C'; my := it->'credit'; other := it->'debit';
    elsif upper(it->'debit'->>'iban') = conn.account then dir := 'D'; my := it->'debit'; other := it->'credit';
    else skipped := skipped + 1; continue; end if;
    ccy := case it->>'currency' when '980' then 'UAH' when '840' then 'USD' when '978' then 'EUR' when '985' then 'PLN' else it->>'currency' end;
    d := left(it->>'date', 10)::date;
    dc := case when (it->>'date_create') ~ '^\d{4}-\d{2}-\d{2} \d{2}:\d{2}' then left(it->>'date_create', 19)::timestamp else d + time '12:00' end;
    insert into public.bank_transactions as t(connection_id, owner_tax_id, account, currency, bank_ref, bank_ref_line, direction, amount, amount_uah,
      source_aut_my_crf, source_aut_my_mfo, source_aut_my_acc, source_aut_my_nam,
      source_aut_cntr_crf, source_aut_cntr_mfo, source_aut_cntr_acc, source_aut_cntr_nam,
      source_ccy, source_num_doc, source_dat_kl, source_dat_od, source_osnd, source_sum, source_sum_e, source_ref, source_refn,
      source_tim_p, source_date_time_dat_od_tim_p, source_trantype, extra)
    values (conn.id, conn.owner_tax_id, conn.account, ccy, btrim(it->>'payment_ref'), 'A', dir,
      abs((it->>'amount')::numeric), abs(coalesce(nullif(it->>'amount_eq','')::numeric, (it->>'amount')::numeric)),
      my->>'okpo', my->>'mfo', coalesce(my->>'iban', my->>'account'), my->>'name',
      other->>'okpo', other->>'mfo', coalesce(other->>'iban', other->>'account'), other->>'name',
      ccy, it->>'payment_num', to_char(dc, 'DD.MM.YYYY'), to_char(d, 'DD.MM.YYYY'), it->>'title',
      it->>'amount', it->>'amount_eq', btrim(it->>'payment_ref'), 'A',
      to_char(dc, 'HH24:MI'), to_char(d, 'DD.MM.YYYY') || ' ' || to_char(dc, 'HH24:MI:SS'), dir,
      jsonb_strip_nulls(jsonb_build_object('provider','abank', 'oper_type', it->'oper'->>'type', 'oper_title', it->'oper'->>'title',
        'process_flag', it->>'process_flag', 'date_create', it->>'date_create')))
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
  end loop;
  update public.bank_connections set last_ok_at = clock_timestamp(), last_error = null, last_error_at = null where id = conn.id;
  insert into bank_private.abank_runs(tax_id, connection_id, kind, period_from, period_to, ok, received, saved)
  values (conn.owner_tax_id, conn.id, 'payments', p_from, p_to, true, got, saved);
  return jsonb_build_object('received', got, 'saved', saved, 'skipped', skipped);
end $$;

-- 4.6 Ошибка: короткий код без текста банка.
create or replace function public.abank_log_error(p_tax_id text, p_connection uuid, p_kind text, p_code text, p_from date default null, p_to date default null)
 returns void language plpgsql security definer set search_path to '' as $$
declare c text := bank_private.abank_code(p_code);
begin
  insert into bank_private.abank_runs(tax_id, connection_id, kind, period_from, period_to, ok, error_code)
  values (p_tax_id, p_connection, case when p_kind in ('link','accounts','payments') then p_kind else 'accounts' end, p_from, p_to, false, c);
  if p_kind = 'accounts' then
    update bank_private.abank_tokens set status = case when last_ok_at is null then 'ждёт активации' else 'ошибка' end,
           last_error = c, last_error_at = clock_timestamp() where tax_id = p_tax_id;
  elsif p_connection is not null then
    update public.bank_connections set last_error = c, last_error_at = clock_timestamp() where id = p_connection;
  end if;
end $$;

-- 4.7 Проверка вызова по расписанию (секрет в Vault, сравнение внутри базы).
create or replace function public.abank_cron_ok(p_secret text)
 returns boolean language sql stable security definer set search_path to '' as $$
  select coalesce(length(p_secret) >= 32 and p_secret = (select decrypted_secret from vault.decrypted_secrets where name = 'abank_cron_secret'), false) $$;

revoke all on function public.abank_job(text), public.abank_link_config(text), public.abank_store_token(text,text),
  public.abank_save_accounts(text,jsonb), public.abank_save_payments(uuid,date,date,jsonb),
  public.abank_log_error(text,uuid,text,text,date,date), public.abank_cron_ok(text), bank_private.abank_code(text)
  from public, anon, authenticated;
grant execute on function public.abank_job(text), public.abank_link_config(text), public.abank_store_token(text,text),
  public.abank_save_accounts(text,jsonb), public.abank_save_payments(uuid,date,date,jsonb),
  public.abank_log_error(text,uuid,text,text,date,date), public.abank_cron_ok(text)
  to service_role;

-- 5. Для сайта: состояние без токенов и без номеров счетов целиком. Видит владелец и раздел «Банк».
create or replace function public.abank_status()
 returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if not (app_private.is_owner() or app_private.has_section('bank')) then raise exception 'not_allowed'; end if;
  return jsonb_build_object(
    'companies', coalesce((select jsonb_agg(jsonb_build_object('tax_id', c.tax_id, 'name', c.name,
        'status', coalesce(t.status, 'нет токена'), 'last_ok_at', t.last_ok_at, 'last_error', t.last_error,
        'accounts', (select count(*) from public.bank_connections bc where bc.company_id = c.id and bc.provider = 'abank'),
        'last_payments_at', (select max(r.at) from bank_private.abank_runs r where r.tax_id = c.tax_id and r.kind = 'payments' and r.ok))
      order by c.name)
      from public.bank_companies c left join bank_private.abank_tokens t on t.tax_id = c.tax_id
     where c.tax_id in ('45672673','45446849') or t.tax_id is not null), '[]'::jsonb));
end $$;
revoke all on function public.abank_status() from public, anon;
grant execute on function public.abank_status() to authenticated;
