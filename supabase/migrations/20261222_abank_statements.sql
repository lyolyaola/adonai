-- А-Банк Open API: только просмотр. Список счетов (EXAPI0002) и выписка (EXAPI0003). Платежей нет.
-- v2 (после ревью Дота 22.12): полнота периода, карантин сомнительных строк, статусы только из утверждённого списка,
-- пилот одного счёта и одного дня, строгий список кодов ошибок, двухшаговая замена токена, аренда от параллельных запусков,
-- отключение без удаления данных. Ключ, System ID и токены — только в Vault.

-- 1. Счёт А-Банка — строка bank_connections с provider = 'abank'.
alter table public.bank_connections drop constraint bank_connections_provider_check;
alter table public.bank_connections add constraint bank_connections_provider_check
  check (provider in ('privatbank','abank'));

-- 2. Загрузчик Привата не трогает счета А-Банка.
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

do $$
declare d text := pg_get_functiondef('bank_private.sync_worker(integer)'::regprocedure);
begin
  if position('where bc.company_id = comp.id)' in d) = 0 then raise exception 'sync_worker изменился, правка не применена'; end if;
  execute replace(d, 'where bc.company_id = comp.id)', 'where bc.company_id = comp.id and bc.provider = ''privatbank'')');
end $$;

do $$
declare d text := pg_get_functiondef('bank_private.coverage_check()'::regprocedure);
begin
  if position(E'join public.bank_companies co on co.id = bc.company_id\n     where co.active),' in d) = 0 then raise exception 'coverage_check изменился, правка не применена'; end if;
  execute replace(d, E'join public.bank_companies co on co.id = bc.company_id\n     where co.active),',
                     E'join public.bank_companies co on co.id = bc.company_id\n     where co.active and bc.provider = ''privatbank''),');
end $$;

-- 3. Таблицы
-- организации, для которых вообще можно получить токен (решение Оли 22.12: две ТОВ)
create table bank_private.abank_allowed (tax_id text primary key check (tax_id ~ '^[0-9]{8,10}$'), note text);
insert into bank_private.abank_allowed values ('45672673','ТОВ АДОНАЙ 2026'), ('45446849','ТОВ ОПТОМОЛ');

create table bank_private.abank_tokens (
  tax_id text primary key references bank_private.abank_allowed(tax_id),
  company_id uuid not null references public.bank_companies(id),
  secret_name text not null unique check (secret_name ~ '^abank_token_[0-9]{8,10}$'),
  new_secret_name text unique check (new_secret_name ~ '^abank_token_new_[0-9]{8,10}$'),
  status text not null default 'ждёт активации' check (status in ('ждёт активации','работает','ошибка')),
  disabled boolean not null default false,
  -- пилот: загружается только этот счёт и только эти дни; без них выписки не загружаются совсем
  pilot_iban text check (pilot_iban ~ '^UA[0-9]{27}$'),
  load_from date, load_to date,
  check (load_to is null or load_from is not null and load_to >= load_from and load_to - load_from <= 31),
  created_at timestamptz not null default now(),
  last_ok_at timestamptz, last_error text, last_error_at timestamptz);

-- коды, которые можно хранить и показывать. Всё прочее от банка — 'bank_other'.
create table bank_private.abank_codes (code text primary key, meaning text not null);
insert into bank_private.abank_codes values
 ('network','нет связи с банком'), ('internal','внутренняя ошибка'), ('time_limit','не успели за один запуск'),
 ('path_not_allowed','запрещённый адрес банка'), ('bad_token_from_bank','банк вернул токен в непонятном виде'),
 ('no_payments_list','в ответе нет списка операций'), ('no_accounts_list','в ответе нет списка счетов'),
 ('no_own_accounts','в ответе нет счетов этой организации'), ('foreign_accounts','в ответе есть чужие или неверные счета'),
 ('incomplete_rows','часть строк выписки отложена на проверку'), ('maybe_truncated','ответ мог быть обрезан банком'),
 ('new_token_not_active','новый токен ещё не включён банком'), ('busy','уже идёт другая загрузка'),
 ('disabled','загрузка выключена'), ('bank_other','другая ошибка банка'),
 ('system_error','ошибка системы банка'), ('token_not_active','токен не включён банком');

create table bank_private.abank_runs (
  id bigserial primary key,
  at timestamptz not null default clock_timestamp(),
  tax_id text not null,
  connection_id uuid references public.bank_connections(id),
  kind text not null check (kind in ('link','accounts','payments','promote')),
  period_from date, period_to date,
  ok boolean not null,
  received int not null default 0,
  saved int not null default 0,
  rejected int not null default 0,
  error_code text references bank_private.abank_codes(code));
create index abank_runs_conn on bank_private.abank_runs(connection_id, kind, ok, period_from);

-- карантин: строки, которые не пошли в учёт, с причиной. Решает человек; ничего не теряется молча.
create table bank_private.abank_rejects (
  id bigserial primary key,
  at timestamptz not null default clock_timestamp(),
  tax_id text not null,
  connection_id uuid references public.bank_connections(id),
  kind text not null check (kind in ('account','payment')),
  reason text not null check (reason in ('not_own_account','bad_iban','no_ref','bad_date','outside_period','not_our_account',
                                         'bad_amount','no_uah_equivalent','unknown_status','duplicate_in_response')),
  payment_ref text,
  raw jsonb not null,
  resolved_at timestamptz);
create unique index abank_rejects_once on bank_private.abank_rejects(connection_id, payment_ref, reason) where payment_ref is not null and resolved_at is null;

-- статусы документа банка (process_flag), которые можно проводить. Пусто, пока банк не подтвердит справочник.
create table bank_private.abank_flags (flag text primary key, meaning text not null, post boolean not null);

-- остатки из списка счетов (EXAPI0002) на момент запроса — для сверки с операциями
create table bank_private.abank_balances (
  id bigserial primary key, connection_id uuid not null references public.bank_connections(id),
  at timestamptz not null default clock_timestamp(), currency text not null, balance numeric not null);

-- аренда: одна загрузка за раз (расписание и кнопка не идут параллельно)
create table bank_private.abank_lease (id int primary key default 1 check (id = 1), holder uuid, until timestamptz);
insert into bank_private.abank_lease(id) values (1);

revoke all on bank_private.abank_allowed, bank_private.abank_tokens, bank_private.abank_codes, bank_private.abank_runs,
  bank_private.abank_rejects, bank_private.abank_flags, bank_private.abank_balances, bank_private.abank_lease from public, anon, authenticated;

create or replace function bank_private.abank_code(p text) returns text language sql stable set search_path to '' as $$
  select case when exists (select 1 from bank_private.abank_codes c where c.code = p) then p
              when p ~ '^http_[0-9]{3}(_not_json)?$' then p
              else 'bank_other' end $$;
-- код http_NNN нужен в журнале как есть: добавляем его в справочник на лету
create or replace function bank_private.abank_code_keep(p text) returns text language plpgsql set search_path to '' as $$
declare c text := bank_private.abank_code(p);
begin
  if c ~ '^http_' then insert into bank_private.abank_codes values (c, 'ответ банка HTTP ' || substr(c, 6, 3)) on conflict do nothing; end if;
  return c;
end $$;

-- 4. Функции для Edge Function abank (только service_role)
create or replace function public.abank_job(p_tax_id text default null)
 returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object(
    'system_id', (select btrim(decrypted_secret) from vault.decrypted_secrets where name = 'abank_system_id'),
    'key',       (select decrypted_secret from vault.decrypted_secrets where name = 'abank_private_key'),
    'tokens', coalesce((select jsonb_agg(jsonb_build_object('tax_id', t.tax_id,
                   'token', btrim(v.decrypted_secret),
                   'new_token', nullif(nullif(btrim(n.decrypted_secret), ''), '-')) order by t.tax_id)
                  from bank_private.abank_tokens t
                  join bank_private.abank_allowed a on a.tax_id = t.tax_id
                  join vault.decrypted_secrets v on v.name = t.secret_name
                  left join vault.decrypted_secrets n on n.name = t.new_secret_name
                 where not t.disabled and (p_tax_id is null or t.tax_id = p_tax_id)), '[]'::jsonb)) $$;

create or replace function public.abank_link_config(p_tax_id text)
 returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object(
    'system_id', (select btrim(decrypted_secret) from vault.decrypted_secrets where name = 'abank_system_id'),
    'key',       (select decrypted_secret from vault.decrypted_secrets where name = 'abank_private_key'),
    'phone',     (select btrim(decrypted_secret) from vault.decrypted_secrets where name = 'abank_adonai_phone'),
    'company',   (select c.name from public.bank_companies c join bank_private.abank_allowed a on a.tax_id = c.tax_id where c.tax_id = p_tax_id),
    'has_token', exists (select 1 from bank_private.abank_tokens t where t.tax_id = p_tax_id),
    'disabled',  exists (select 1 from bank_private.abank_tokens t where t.tax_id = p_tax_id and t.disabled)) $$;

-- Новый токен. Если рабочего ещё нет — он становится рабочим. Если рабочий есть — кладётся рядом как «новый»
-- и заменит рабочий только после того, как банк его включит (abank_promote_token).
create or replace function public.abank_store_token(p_tax_id text, p_token text)
 returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_company uuid; v_main text := 'abank_token_' || p_tax_id; v_new text := 'abank_token_new_' || p_tax_id; v_id uuid; v_where text;
begin
  if p_tax_id !~ '^[0-9]{8,10}$' or p_token !~ '^[A-Za-z0-9._~+/=-]+$' or length(p_token) not between 8 and 4096 then
    raise exception 'abank_bad_input';
  end if;
  if not exists (select 1 from bank_private.abank_allowed where tax_id = p_tax_id) then raise exception 'abank_not_allowed'; end if;
  select id into v_company from public.bank_companies where tax_id = p_tax_id;
  if v_company is null then raise exception 'abank_no_company'; end if;
  if not exists (select 1 from bank_private.abank_tokens where tax_id = p_tax_id) then
    select id into v_id from vault.secrets where name = v_main;
    if v_id is null then perform vault.create_secret(p_token, v_main, 'А-Банк, только выписки'); else perform vault.update_secret(v_id, p_token); end if;
    insert into bank_private.abank_tokens(tax_id, company_id, secret_name) values (p_tax_id, v_company, v_main);
    v_where := 'main';
  else
    select id into v_id from vault.secrets where name = v_new;
    if v_id is null then perform vault.create_secret(p_token, v_new, 'А-Банк, новый токен до включения'); else perform vault.update_secret(v_id, p_token); end if;
    update bank_private.abank_tokens set new_secret_name = v_new where tax_id = p_tax_id;
    v_where := 'new';
  end if;
  insert into bank_private.abank_runs(tax_id, kind, ok) values (p_tax_id, 'link', true);
  return jsonb_build_object('ok', true, 'stored', v_where);
end $$;

-- банк включил новый токен: он становится рабочим, «новый» очищается
create or replace function public.abank_promote_token(p_tax_id text)
 returns jsonb language plpgsql security definer set search_path to '' as $$
declare t bank_private.abank_tokens%rowtype; v_new text;
begin
  select * into t from bank_private.abank_tokens where tax_id = p_tax_id for update;
  if not found or t.new_secret_name is null then return jsonb_build_object('ok', false); end if;
  select decrypted_secret into v_new from vault.decrypted_secrets where name = t.new_secret_name;
  if coalesce(v_new, '-') in ('', '-') then return jsonb_build_object('ok', false); end if;
  perform vault.update_secret((select id from vault.secrets where name = t.secret_name), v_new);
  perform vault.update_secret((select id from vault.secrets where name = t.new_secret_name), '-');
  update bank_private.abank_tokens set new_secret_name = null where tax_id = p_tax_id;
  insert into bank_private.abank_runs(tax_id, kind, ok) values (p_tax_id, 'promote', true);
  return jsonb_build_object('ok', true);
end $$;

-- Счета из EXAPI0002. Чужие и неверные — в карантин. «Работает» — только если есть хоть один свой счёт.
-- Возвращает только счёт пилота с периодом, который ещё не загружен полностью.
create or replace function public.abank_save_accounts(p_tax_id text, p_accounts jsonb)
 returns jsonb language plpgsql security definer set search_path to '' as $$
declare tk bank_private.abank_tokens%rowtype; a jsonb; v_iban text; v_ccy text; v_conn uuid; own int := 0; bad int := 0;
        out jsonb := '[]'; v_today date := (now() at time zone 'Europe/Kyiv')::date; v_to date; v_from date; d date;
begin
  select * into tk from bank_private.abank_tokens where tax_id = p_tax_id;
  if not found then raise exception 'abank_no_token'; end if;
  if jsonb_typeof(p_accounts) is distinct from 'array' then raise exception 'abank_no_accounts_list'; end if;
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
    -- пилот: только один счёт и только окно дат
    if tk.pilot_iban = v_iban and tk.load_from is not null then
      v_to := least(coalesce(tk.load_to, v_today), v_today);
      -- первый день окна без успешной загрузки; дни за последние 3 дня перечитываем всегда (поздние проводки)
      v_from := null;
      for d in select g::date from generate_series(tk.load_from, v_to, interval '1 day') g loop
        if d >= v_today - 3 or not exists (select 1 from bank_private.abank_runs r where r.connection_id = v_conn and r.kind = 'payments'
                                             and r.ok and d between r.period_from and r.period_to) then
          v_from := d; exit;
        end if;
      end loop;
      if v_from is not null then
        out := out || jsonb_build_object('connection_id', v_conn, 'iban', v_iban, 'from', v_from, 'to', v_to, 'currency', v_ccy);
      end if;
    end if;
  end loop;
  if own = 0 then
    update bank_private.abank_tokens set status = case when last_ok_at is null then 'ждёт активации' else 'ошибка' end,
           last_error = 'no_own_accounts', last_error_at = clock_timestamp() where tax_id = p_tax_id;
    insert into bank_private.abank_runs(tax_id, kind, ok, received, rejected, error_code)
    values (p_tax_id, 'accounts', false, jsonb_array_length(p_accounts), bad, 'no_own_accounts');
    return '[]'::jsonb;
  end if;
  update bank_private.abank_tokens set status = 'работает', last_ok_at = clock_timestamp(),
         last_error = case when bad > 0 then 'foreign_accounts' end, last_error_at = case when bad > 0 then clock_timestamp() end
   where tax_id = p_tax_id;
  insert into bank_private.abank_runs(tax_id, kind, ok, received, saved, rejected, error_code)
  values (p_tax_id, 'accounts', bad = 0, jsonb_array_length(p_accounts), own, bad, case when bad > 0 then 'foreign_accounts' end);
  return out;
end $$;

-- Выписка EXAPI0003 за один день по одному счёту. В учёт идут только полностью понятные строки;
-- остальные — в карантин, а день остаётся незагруженным (следующий запуск прочитает его снова).
create or replace function public.abank_save_payments(p_connection uuid, p_from date, p_to date, p_items jsonb, p_truncated boolean default false)
 returns jsonb language plpgsql security definer set search_path to '' as $$
declare conn public.bank_connections%rowtype; it jsonb; my jsonb; other jsonb; dir text; ccy text; d date; dc timestamp;
        amt numeric; eq numeric; why text; ref text; refs text[] := '{}';
        got int := 0; saved int := 0; bad int := 0; cnt int; v_ok boolean; v_code text;
begin
  select * into conn from public.bank_connections where id = p_connection and provider = 'abank';
  if not found then raise exception 'abank_no_connection'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'abank_bad_period'; end if;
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
    dc := case when (it->>'date_create') ~ '^\d{4}-\d{2}-\d{2} \d{2}:\d{2}' then left(it->>'date_create', 19)::timestamp else d + time '12:00' end;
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

create or replace function public.abank_log_error(p_tax_id text, p_connection uuid, p_kind text, p_code text, p_from date default null, p_to date default null)
 returns void language plpgsql security definer set search_path to '' as $$
declare c text := bank_private.abank_code_keep(p_code);
begin
  insert into bank_private.abank_runs(tax_id, connection_id, kind, period_from, period_to, ok, error_code)
  values (p_tax_id, p_connection, case when p_kind in ('link','accounts','payments','promote') then p_kind else 'accounts' end, p_from, p_to, false, c);
  if p_kind = 'accounts' then
    update bank_private.abank_tokens set status = case when last_ok_at is null then 'ждёт активации' else 'ошибка' end,
           last_error = c, last_error_at = clock_timestamp() where tax_id = p_tax_id;
  elsif p_kind = 'promote' then
    update bank_private.abank_tokens set last_error = c, last_error_at = clock_timestamp() where tax_id = p_tax_id;
  elsif p_connection is not null then
    update public.bank_connections set last_error = c, last_error_at = clock_timestamp() where id = p_connection;
  end if;
end $$;

create or replace function public.abank_cron_ok(p_secret text)
 returns boolean language sql stable security definer set search_path to '' as $$
  select coalesce(length(p_secret) >= 32 and p_secret = (select decrypted_secret from vault.decrypted_secrets where name = 'abank_cron_secret'), false) $$;

-- аренда на p_seconds; true — взяли
create or replace function public.abank_lease_take(p_holder uuid, p_seconds int)
 returns boolean language plpgsql security definer set search_path to '' as $$
declare n int;
begin
  update bank_private.abank_lease set holder = p_holder, until = clock_timestamp() + make_interval(secs => least(greatest(p_seconds, 10), 300))
   where id = 1 and (holder is null or until < clock_timestamp() or holder = p_holder);
  get diagnostics n = row_count;
  return n = 1;
end $$;
create or replace function public.abank_lease_free(p_holder uuid)
 returns void language sql security definer set search_path to '' as $$
  update bank_private.abank_lease set holder = null, until = null where id = 1 and holder = p_holder $$;

revoke all on function public.abank_job(text), public.abank_link_config(text), public.abank_store_token(text,text), public.abank_promote_token(text),
  public.abank_save_accounts(text,jsonb), public.abank_save_payments(uuid,date,date,jsonb,boolean),
  public.abank_log_error(text,uuid,text,text,date,date), public.abank_cron_ok(text), public.abank_lease_take(uuid,int), public.abank_lease_free(uuid),
  bank_private.abank_code(text), bank_private.abank_code_keep(text)
  from public, anon, authenticated;
grant execute on function public.abank_job(text), public.abank_link_config(text), public.abank_store_token(text,text), public.abank_promote_token(text),
  public.abank_save_accounts(text,jsonb), public.abank_save_payments(uuid,date,date,jsonb,boolean),
  public.abank_log_error(text,uuid,text,text,date,date), public.abank_cron_ok(text), public.abank_lease_take(uuid,int), public.abank_lease_free(uuid)
  to service_role;

-- 5. Для сайта и функции (вход пользователя): кто владелец сейчас, по базе
create or replace function public.abank_owner_ok()
 returns boolean language sql stable security definer set search_path to '' as $$ select coalesce(app_private.is_owner(), false) $$;
revoke all on function public.abank_owner_ok() from public, anon;
grant execute on function public.abank_owner_ok() to authenticated;

-- пилот: один счёт, окно дат до 31 дня. Только владелец.
create or replace function public.abank_scope_set(p_tax_id text, p_iban text, p_from date, p_to date)
 returns jsonb language plpgsql security definer set search_path to '' as $$
begin
  if not coalesce(app_private.is_owner(), false) then raise exception 'not_allowed'; end if;
  if p_iban is not null and not exists (select 1 from public.bank_connections where provider = 'abank' and owner_tax_id = p_tax_id and account = upper(p_iban)) then
    raise exception 'abank_unknown_account';
  end if;
  update bank_private.abank_tokens set pilot_iban = upper(p_iban), load_from = p_from, load_to = p_to where tax_id = p_tax_id;
  if not found then raise exception 'abank_no_token'; end if;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.abank_scope_set(text,text,date,date) from public, anon;
grant execute on function public.abank_scope_set(text,text,date,date) to authenticated;

create or replace function bank_private.abank_tx_at(p text) returns timestamptz language sql immutable set search_path to '' as $$
  select case when p ~ '^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}:\d{2}$' then (to_timestamp(p, 'DD.MM.YYYY HH24:MI:SS')::timestamp) at time zone 'Europe/Kyiv' end $$;

-- 6. Полнота А-Банка — отдельно от Привата: незагруженные дни окна, строки в карантине, расхождение остатков.
create or replace function public.abank_coverage()
 returns table(tax_id text, account_tail text, kind text, from_day date, to_day date, n bigint)
 language plpgsql stable security definer set search_path to '' as $$
begin
  if not (coalesce(app_private.is_owner(), false) or coalesce(app_private.has_section('bank'), false) or session_user = 'postgres' or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '') = 'service_role') then
    raise exception 'not_allowed';
  end if;
  return query
  with win as (
    select t.tax_id, bc.id conn, right(bc.account, 4) tail, t.load_from f,
           least(coalesce(t.load_to, (now() at time zone 'Europe/Kyiv')::date), (now() at time zone 'Europe/Kyiv')::date) l
      from bank_private.abank_tokens t join public.bank_connections bc on bc.provider = 'abank' and bc.account = t.pilot_iban
     where t.load_from is not null),
  days as (select w.*, g::date d from win w, generate_series(w.f, w.l, interval '1 day') g),
  miss as (select x.* from days x where not exists (select 1 from bank_private.abank_runs r where r.connection_id = x.conn and r.kind = 'payments' and r.ok and x.d between r.period_from and r.period_to))
  select m.tax_id, m.tail, 'день не загружен полностью'::text, min(m.d), max(m.d), count(*) from miss m group by m.tax_id, m.tail
  union all
  select r.tax_id, right(coalesce(bc.account,''), 4), 'в карантине: ' || r.reason, min((r.at at time zone 'Europe/Kyiv')::date), max((r.at at time zone 'Europe/Kyiv')::date), count(*)
    from bank_private.abank_rejects r left join public.bank_connections bc on bc.id = r.connection_id
   where r.resolved_at is null group by r.tax_id, bc.account, r.reason
  union all
  -- два снимка остатка внутри полностью загруженного окна: изменение остатка = сумма операций между снимками
  select w.tax_id, w.tail, 'остаток не сходится с операциями', (b1.at at time zone 'Europe/Kyiv')::date, (b2.at at time zone 'Europe/Kyiv')::date, 1::bigint
    from win w
    join bank_private.abank_balances b2 on b2.connection_id = w.conn
    join lateral (select * from bank_private.abank_balances x where x.connection_id = b2.connection_id and x.at < b2.at order by x.at desc limit 1) b1 on true
   where (b1.at at time zone 'Europe/Kyiv')::date >= w.f and (b2.at at time zone 'Europe/Kyiv')::date <= w.l
     and not exists (select 1 from miss m where m.conn = w.conn)
     and not exists (select 1 from bank_private.abank_rejects r where r.connection_id = w.conn and r.resolved_at is null)
     and b2.balance - b1.balance <> coalesce((select sum(case t.direction when 'C' then t.amount else -t.amount end) from public.bank_transactions t
            where t.connection_id = w.conn and bank_private.abank_tx_at(t.source_date_time_dat_od_tim_p) > b1.at
              and bank_private.abank_tx_at(t.source_date_time_dat_od_tim_p) <= b2.at), 0);
end $$;
revoke all on function public.abank_coverage() from public, anon;
grant execute on function public.abank_coverage() to authenticated, service_role;

-- 7. Для сайта: состояние без токенов. Видит владелец и раздел «Банк».
create or replace function public.abank_status()
 returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if not (coalesce(app_private.is_owner(), false) or coalesce(app_private.has_section('bank'), false)) then raise exception 'not_allowed'; end if;
  return jsonb_build_object(
    'companies', coalesce((select jsonb_agg(jsonb_build_object('tax_id', a.tax_id, 'name', coalesce(c.name, a.note),
        'status', case when t.tax_id is null then 'нет токена' when t.disabled then 'выключено' else t.status end,
        'last_ok_at', t.last_ok_at, 'last_error', t.last_error,
        'new_token_waiting', t.new_secret_name is not null,
        'pilot_tail', right(t.pilot_iban, 4), 'load_from', t.load_from, 'load_to', t.load_to,
        'accounts', (select count(*) from public.bank_connections bc where bc.owner_tax_id = a.tax_id and bc.provider = 'abank'),
        'rejects', (select count(*) from bank_private.abank_rejects r where r.tax_id = a.tax_id and r.resolved_at is null),
        'last_payments_at', (select max(r.at) from bank_private.abank_runs r where r.tax_id = a.tax_id and r.kind = 'payments' and r.ok))
      order by a.tax_id)
      from bank_private.abank_allowed a left join public.bank_companies c on c.tax_id = a.tax_id left join bank_private.abank_tokens t on t.tax_id = a.tax_id), '[]'::jsonb));
end $$;
revoke all on function public.abank_status() from public, anon;
grant execute on function public.abank_status() to authenticated;
