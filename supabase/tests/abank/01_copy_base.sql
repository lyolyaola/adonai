-- ТОЛЬКО ДЛЯ ТЕСТОВОЙ КОПИИ (ветка bank-fix-test). Не применять к рабочей базе.
-- Банковская часть Адоная в том виде, как она есть в рабочей базе на 22.12.2026 ~09:40 UTC.
drop view if exists public.bank_company_status, public.bank_statement, public.bank_transaction_fields cascade;
drop table if exists public.bank_api_pages, public.bank_balances, public.bank_transactions, public.bank_import_runs, public.bank_connections, public.bank_companies cascade;
create schema if not exists bank_private;
create schema if not exists app_private;

create table public.bank_companies (
  id uuid not null default gen_random_uuid(), tax_id text not null, name text not null, token_secret_name text not null,
  history_from date not null default '2026-01-01'::date, active boolean not null default true,
  token_status text not null default 'не проверен'::text, token_problem_at timestamptz, token_checked_at timestamptz,
  last_success_at timestamptz, last_planned_on date, last_request_at timestamptz, last_error text,
  created_at timestamptz not null default now(), last_planned_at timestamptz, tax_group smallint,
  tax_group_confirmed boolean not null default false, vat_payer boolean,
  primary key (id), check (tax_group = any (array[1,2,3])), check (tax_id ~ '^[0-9]{8,10}$'), unique (tax_id), unique (token_secret_name),
  check (token_status = any (array['не проверен','работает','нужен новый токен','нет токена'])));
create table public.bank_connections (
  id uuid not null default gen_random_uuid(), name text not null, provider text not null default 'privatbank',
  owner_tax_id text not null, account text not null, token_secret_name text not null default 'adonai_privatbank_token',
  created_at timestamptz not null default now(), last_request_at timestamptz, company_id uuid,
  check (account ~ '^(UA[0-9]{27}|[0-9]{14})$'), unique (id, owner_tax_id, account), check (owner_tax_id ~ '^[0-9]{8,10}$'),
  primary key (id), unique (provider, account), check (provider = 'privatbank'));
create index bank_connections_company_idx on public.bank_connections (company_id);
create table public.bank_import_runs (
  id uuid not null default gen_random_uuid(), connection_id uuid not null, period_start date not null, period_end date not null,
  endpoint text not null, status text not null default 'running', next_cursor text, pages_completed integer not null default 0,
  records_received integer not null default 0, started_at timestamptz not null default now(), completed_at timestamptz,
  error_code text, attempts integer not null default 0, last_attempt_at timestamptz,
  check (period_start <= period_end), check ((status <> 'complete') or (next_cursor is null and completed_at is not null)),
  check (endpoint = any (array['transactions','balance'])), check (pages_completed >= 0), primary key (id),
  check (records_received >= 0), check (status = any (array['running','failed','complete'])));
create table public.bank_api_pages (
  id uuid not null default gen_random_uuid(), import_run_id uuid not null, request_cursor text not null default '',
  response_body jsonb not null, fetched_at timestamptz not null default now(), unique (import_run_id, request_cursor), primary key (id));
create table public.bank_balances (
  id uuid not null default gen_random_uuid(), connection_id uuid not null, account text not null, currency text not null,
  period_start date not null, period_end date not null, payload jsonb not null, fetched_at timestamptz not null default now(),
  source_is_final_bal text generated always as ((payload ->> 'is_final_bal')) stored,
  check (period_start <= period_end), check ((payload ->> 'acc') = account), check ((payload ->> 'currency') = currency),
  unique (connection_id, account, currency, period_start, period_end), check (jsonb_typeof(payload) = 'object'), primary key (id));
create table public.bank_transactions (
  id uuid not null default gen_random_uuid(), connection_id uuid not null, owner_tax_id text not null, account text not null,
  currency text not null, bank_ref text not null, bank_ref_line text not null, direction text not null, amount numeric not null,
  amount_uah numeric, imported_at timestamptz not null default now(), last_seen_at timestamptz not null default now(),
  source_aut_my_crf text, source_aut_my_mfo text, source_aut_my_acc text, source_aut_my_nam text, source_aut_my_mfo_name text,
  source_aut_my_mfo_city text, source_aut_cntr_crf text, source_aut_cntr_mfo text, source_aut_cntr_acc text, source_aut_cntr_nam text,
  source_aut_cntr_mfo_name text, source_aut_cntr_mfo_city text, source_ccy text, source_fl_real text, source_pr_pr text,
  source_doc_typ text, source_num_doc text, source_dat_kl text, source_dat_od text, source_osnd text, source_sum text,
  source_sum_e text, source_ref text, source_refn text, source_tim_p text, source_date_time_dat_od_tim_p text, source_id text,
  source_trantype text, source_dlr text, source_technical_transaction_id text, source_uetr text, source_ultmt text,
  source_payer_ultmt_nceo text, source_payer_ultmt_document text, source_payer_ultmt_name text, source_payer_ultmt_country_code text,
  source_recipient_ultmt_nceo text, source_recipient_ultmt_document text, source_recipient_ultmt_name text,
  source_recipient_ultmt_country_code text, source_struct_code text, source_struct_type text, source_struct_category text,
  counterparty_id bigint, doc_no bigint, extra jsonb, acc text not null default 'both',
  check (amount >= 0), unique (connection_id, account, currency, bank_ref, bank_ref_line), check (direction = any (array['C','D'])),
  primary key (id), check (acc = any (array['both','mgmt'])));
create table if not exists app_private.sec_bank_calls (id bigserial primary key, at timestamptz not null default clock_timestamp(),
  company_id uuid, connection_id uuid, uid uuid, what text);
create table if not exists bank_private.sync_state (id integer not null default 1 primary key check (id = 1),
  refresh_requested_at timestamptz, refresh_requested_by uuid, last_started_at timestamptz, last_finished_at timestamptz,
  last_reason text, last_result jsonb);
insert into bank_private.sync_state(id) values (1) on conflict do nothing;

-- Заглушки того, что в этой проверке не участвует
create or replace function app_private.bank_daily_flush() returns void language sql as $$ select $$;
create or replace function app_private.audit_import_digest() returns void language sql as $$ select $$;

create or replace function bank_private.mark_token_problem(p_company uuid, p_status text, p_code text)
 returns void language sql set search_path to '' as $function$
  update public.bank_companies set token_status = p_status, token_problem_at = clock_timestamp(), last_error = p_code where id = p_company;
$function$;
create or replace function bank_private.mark_token_ok(p_company uuid)
 returns void language sql set search_path to '' as $function$
  update public.bank_companies set token_status = 'работает', token_checked_at = clock_timestamp(),
         last_success_at = clock_timestamp(), token_problem_at = null, last_error = null where id = p_company;
$function$;
create or replace function bank_private.response_json(p extensions.http_response)
 returns jsonb language plpgsql immutable set search_path to '' as $function$
begin
  if coalesce(p.content_type,'') ~* '(cp|windows-)1251' then return convert_from(textsend(p.content), 'WIN1251')::jsonb; end if;
  return p.content::jsonb;
end $function$;
create or replace function bank_private.throttle(p_company uuid, p_connection uuid)
 returns void language plpgsql set search_path to '' as $function$
declare q text;
begin
  -- в тестовой копии без паузы 1,1 с, остальное как в рабочей базе
  if p_company is not null then update public.bank_companies set last_request_at = clock_timestamp() where id = p_company; end if;
  if p_connection is not null then update public.bank_connections set last_request_at = clock_timestamp() where id = p_connection; end if;
  begin
    q := lower(coalesce(current_query(), ''));
    insert into app_private.sec_bank_calls (company_id, connection_id, uid, what)
    values (coalesce(p_company, (select c.company_id from public.bank_connections c where c.id = p_connection)), p_connection, auth.uid(),
      case when q like '%scheduled_sync%' then 'schedule' when q like '%discover%' or q like '%sync_companies%' then 'accounts' else 'other' end);
  exception when others then null;
  end;
end $function$;
create or replace function bank_private.plan_company(p_company uuid)
 returns integer language plpgsql set search_path to '' as $function$
declare comp public.bank_companies%rowtype; c record; v_today date; v_start date; v_last date; v_min date; created int := 0;
begin
  select * into comp from public.bank_companies where id = p_company;
  if not found then return 0; end if;
  v_today := (now() at time zone 'Europe/Kyiv')::date;
  for c in select id from public.bank_connections where company_id = p_company loop
    if not exists (select 1 from public.bank_import_runs r where r.connection_id = c.id and r.endpoint = 'transactions'
                   and r.status <> 'complete' and r.attempts < 5) then
      select max(period_end), min(period_start) into v_last, v_min from public.bank_import_runs r
       where r.connection_id = c.id and r.endpoint = 'transactions' and r.status = 'complete';
      v_start := greatest(coalesce(v_last - case when v_last >= v_today then 1 else 3 end, comp.history_from), comp.history_from);
      if v_start <= v_today then
        insert into public.bank_import_runs(connection_id, period_start, period_end, endpoint) values (c.id, v_start, v_today, 'transactions');
        created := created + 1;
      end if;
      if v_min is not null and comp.history_from < v_min then
        insert into public.bank_import_runs(connection_id, period_start, period_end, endpoint) values (c.id, comp.history_from, v_min, 'transactions');
        created := created + 1;
      end if;
    end if;
  end loop;
  update public.bank_companies set last_planned_on = v_today, last_planned_at = clock_timestamp() where id = p_company;
  return created;
end $function$;
create or replace function bank_private.sync_companies()
 returns void language plpgsql set search_path to '' as $function$
begin
  with fixed as (
    update public.bank_companies c set token_status = 'не проверен', token_problem_at = null, last_error = null
      from vault.secrets s
     where s.name = c.token_secret_name and c.token_status in ('нужен новый токен','нет токена')
       and s.updated_at > coalesce(c.token_problem_at, '-infinity'::timestamptz)
    returning c.id)
  update public.bank_import_runs r set attempts = 0 from public.bank_connections bc
   where bc.id = r.connection_id and bc.company_id in (select id from fixed) and r.status <> 'complete';
  update public.bank_companies c set token_status = 'нет токена', token_problem_at = clock_timestamp(), last_error = 'BANK_TOKEN_MISSING'
   where c.token_status <> 'нет токена' and not exists (select 1 from vault.secrets s where s.name = c.token_secret_name);
end $function$;
create or replace function bank_private.run_sync(p_reason text)
 returns jsonb language plpgsql set search_path to '' as $function$
declare res jsonb;
begin
  update bank_private.sync_state set last_started_at = now(), last_reason = p_reason where id = 1;
  perform pg_catalog.set_config('adonai.sync_reason', coalesce(p_reason, ''), true);
  res := bank_private.sync_worker(55);
  perform app_private.bank_daily_flush();
  perform app_private.audit_import_digest();
  update bank_private.sync_state set last_finished_at = clock_timestamp(), last_result = res where id = 1;
  return res;
end $function$;

-- Журнал изменений как в рабочей базе (триггеры audit_row на bank_companies и bank_connections).
create table if not exists public.audit_log (id bigserial primary key, at timestamptz not null default now(), user_id uuid, user_name text,
  section text, tbl text, row_id text, action text, old_data jsonb, new_data jsonb, note text);
create or replace function app_private.audit_who(out uid uuid, out uname text) language sql stable as $$ select null::uuid, 'система'::text $$;
create or replace function app_private.audit_row()
 returns trigger language plpgsql security definer set search_path to '' as $function$
declare
  o jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  n jsonb := case when tg_op in ('UPDATE', 'INSERT') then to_jsonb(new) end;
  skip text[] := coalesce(string_to_array(nullif(tg_argv[1], ''), ','), '{}') || array['updated_at'];
  k text; od jsonb := '{}'; nd jsonb := '{}'; rid text; w record;
begin
  if coalesce(current_setting('app.no_audit', true), '') = 'on' then return null; end if;
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(n) loop
      if not (k = any (skip)) and (o -> k) is distinct from (n -> k) then
        od := od || jsonb_build_object(k, o -> k); nd := nd || jsonb_build_object(k, n -> k);
      end if;
    end loop;
    if nd = '{}'::jsonb then return null; end if;
    o := od; n := nd;
  else
    for k in select unnest(skip) loop o := o - k; n := n - k; end loop;
  end if;
  rid := case tg_table_name
    when 'counterparty_accounts' then coalesce(n ->> 'counterparty_id', o ->> 'counterparty_id', to_jsonb(coalesce(new, old)) ->> 'counterparty_id') || ':' || coalesce(to_jsonb(coalesce(new, old)) ->> 'iban', '')
    when 'app_users' then to_jsonb(coalesce(new, old)) ->> 'user_id'
    else to_jsonb(coalesce(new, old)) ->> 'id' end;
  select * into w from app_private.audit_who();
  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, old_data, new_data)
  values (w.uid, w.uname, tg_argv[0], tg_table_name, rid, lower(tg_op), o, n);
  return null;
end $function$;
create trigger audit_row after insert or delete or update on public.bank_companies for each row
  execute function app_private.audit_row('bank', 'token_problem_at,token_checked_at,last_success_at,last_planned_on,last_request_at,last_error,last_planned_at,token_status');
create trigger audit_row after insert or delete or update on public.bank_connections for each row
  execute function app_private.audit_row('bank', 'last_request_at');

-- Как в рабочей базе: вычисляемые столбцы и внешние ключи (сверено с рабочей базой 22.12.2026, см. ops/20261222_bank/00_preflight.sql).
create table if not exists public.counterparties (id bigint primary key);
alter table public.bank_balances
  add column source_acc text generated always as (payload ->> 'acc') stored,
  add column source_atp text generated always as (payload ->> 'atp') stored,
  add column source_balancein text generated always as (payload ->> 'balanceIn') stored,
  add column source_balanceineq text generated always as (payload ->> 'balanceInEq') stored,
  add column source_balanceout text generated always as (payload ->> 'balanceOut') stored,
  add column source_balanceouteq text generated always as (payload ->> 'balanceOutEq') stored,
  add column source_bgfibrnm text generated always as (payload ->> 'bgfIBrnm') stored,
  add column source_brnm text generated always as (payload ->> 'brnm') stored,
  add column source_currency text generated always as (payload ->> 'currency') stored,
  add column source_date_close_acc text generated always as (payload ->> 'date_close_acc') stored,
  add column source_date_open_acc_reg text generated always as (payload ->> 'date_open_acc_reg') stored,
  add column source_date_open_acc_sys text generated always as (payload ->> 'date_open_acc_sys') stored,
  add column source_dpd text generated always as (payload ->> 'dpd') stored,
  add column source_flmn text generated always as (payload ->> 'flmn') stored,
  add column source_nameacc text generated always as (payload ->> 'nameACC') stored,
  add column source_state text generated always as (payload ->> 'state') stored,
  add column source_turnovercred text generated always as (payload ->> 'turnoverCred') stored,
  add column source_turnovercredeq text generated always as (payload ->> 'turnoverCredEq') stored,
  add column source_turnoverdebt text generated always as (payload ->> 'turnoverDebt') stored,
  add column source_turnoverdebteq text generated always as (payload ->> 'turnoverDebtEq') stored;
alter table public.bank_transactions
  add column expense numeric generated always as (case when direction = 'D' then amount else 0::numeric end) stored,
  add column income numeric generated always as (case when direction = 'C' then amount else 0::numeric end) stored;
alter table public.bank_connections add foreign key (company_id) references public.bank_companies(id);
alter table public.bank_import_runs add foreign key (connection_id) references public.bank_connections(id);
alter table public.bank_api_pages add foreign key (import_run_id) references public.bank_import_runs(id);
alter table public.bank_balances add foreign key (connection_id) references public.bank_connections(id);
alter table public.bank_transactions add foreign key (connection_id, owner_tax_id, account) references public.bank_connections(id, owner_tax_id, account);
alter table public.bank_transactions add foreign key (counterparty_id) references public.counterparties(id);
