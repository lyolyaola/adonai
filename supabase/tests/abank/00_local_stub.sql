-- Минимальная копия нужных частей рабочей базы для локальной проверки (структура как в Supabase).
do $$ begin create role anon nologin; exception when others then null; end $$; do $$ begin create role authenticated nologin; exception when others then null; end $$; do $$ begin create role service_role nologin; exception when others then null; end $$;
create schema vault; create schema app_private; create schema bank_private; create extension if not exists pgcrypto;
create table vault.secrets(id uuid primary key default gen_random_uuid(), name text unique, description text, secret text, updated_at timestamptz default now(), created_at timestamptz default now());
create view vault.decrypted_secrets as select id, name, description, secret as decrypted_secret, updated_at from vault.secrets;
create function vault.create_secret(s text, n text, d text) returns uuid language sql as $$ insert into vault.secrets(name, description, secret) values (n, d, s) returning id $$;
create function vault.update_secret(i uuid, s text) returns void language sql as $$ update vault.secrets set secret = s, updated_at = now() where id = i $$;
create table app_private.test_user(owner boolean, bank boolean);
insert into app_private.test_user values (false, false);
create function app_private.is_owner() returns boolean language sql as $$ select owner from app_private.test_user $$;
create function app_private.has_section(p text) returns boolean language sql as $$ select bank and p = 'bank' from app_private.test_user $$;

create table public.bank_companies(id uuid primary key default gen_random_uuid(), tax_id text not null unique, name text not null, token_secret_name text not null,
  history_from date not null default '2026-01-01', active boolean not null default true, token_status text not null default 'не проверен',
  last_planned_on date, last_planned_at timestamptz, created_at timestamptz not null default now(), last_request_at timestamptz,
  discover_attempts int not null default 0, discover_next_at timestamptz, discover_error_since timestamptz);
create table public.bank_connections(id uuid primary key default gen_random_uuid(), name text not null, provider text not null default 'privatbank',
  owner_tax_id text not null, account text not null, token_secret_name text not null default 'adonai_privatbank_token', created_at timestamptz not null default now(),
  last_request_at timestamptz, company_id uuid references public.bank_companies(id), last_error text, last_error_at timestamptz, last_ok_at timestamptz,
  constraint bank_connections_account_check check (account ~ '^(UA[0-9]{27}|[0-9]{14})$'),
  constraint bank_connections_owner_tax_id_check check (owner_tax_id ~ '^[0-9]{8,10}$'),
  constraint bank_connections_provider_check check (provider = 'privatbank'),
  unique (id, owner_tax_id, account), unique (provider, account));
create table public.bank_transactions(id uuid primary key default gen_random_uuid(), connection_id uuid not null, owner_tax_id text not null, account text not null,
  currency text not null, bank_ref text not null, bank_ref_line text not null, direction text not null check (direction in ('C','D')), amount numeric not null check (amount >= 0),
  amount_uah numeric, income numeric, expense numeric, imported_at timestamptz not null default now(), last_seen_at timestamptz not null default now(),
  source_aut_my_crf text, source_aut_my_mfo text, source_aut_my_acc text, source_aut_my_nam text, source_aut_cntr_crf text, source_aut_cntr_mfo text,
  source_aut_cntr_acc text, source_aut_cntr_nam text, source_ccy text, source_fl_real text, source_pr_pr text, source_doc_typ text, source_num_doc text,
  source_dat_kl text, source_dat_od text, source_osnd text, source_sum text, source_sum_e text, source_ref text, source_refn text, source_tim_p text,
  source_date_time_dat_od_tim_p text, source_trantype text, extra jsonb, acc text not null default 'both',
  foreign key (connection_id, owner_tax_id, account) references public.bank_connections(id, owner_tax_id, account),
  unique (connection_id, account, currency, bank_ref, bank_ref_line));
create table public.bank_import_runs(id uuid primary key default gen_random_uuid(), connection_id uuid not null, period_start date not null, period_end date not null,
  endpoint text not null, status text not null default 'running', started_at timestamptz not null default now(), last_attempt_at timestamptz, attempts int not null default 0, next_try_at timestamptz);
create table public.bank_balances(id uuid primary key default gen_random_uuid(), connection_id uuid not null, account text, currency text, period_start date, period_end date, payload jsonb, source_is_final_bal text);
create function bank_private.discover_due(c public.bank_companies, p timestamptz) returns boolean language sql as $$ select false $$;
create function bank_private.discover_accounts(p uuid) returns jsonb language sql as $$ select '{"ok":true}'::jsonb $$;
create function bank_private.sync_companies() returns void language sql as $$ select $$;
create function bank_private.run_due(r public.bank_import_runs, p timestamptz) returns boolean language sql as $$ select r.status in ('running','failed') and r.attempts < 1 $$;
create function bank_private.import_page(p uuid) returns jsonb language sql as $$ update public.bank_import_runs set attempts = attempts + 1, status = 'complete' where id = p; select '{"ok":true}'::jsonb $$;

-- рабочие тексты (как в базе 22.12, без изменений)
CREATE OR REPLACE FUNCTION bank_private.plan_company(p_company uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare comp public.bank_companies%rowtype; c record; v_today date; created int := 0;
begin
  select * into comp from public.bank_companies where id = p_company;
  for c in select id from public.bank_connections where company_id = p_company loop
    insert into public.bank_import_runs(connection_id, period_start, period_end, endpoint) values (c.id, comp.history_from, current_date, 'transactions');
    created := created + 1;
  end loop;
  return created;
end $function$;

CREATE OR REPLACE FUNCTION bank_private.sync_worker(p_max_seconds integer DEFAULT 150)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
  return jsonb_build_object('ok',true,'companies',companies,'pages',pages);
end $function$;

CREATE OR REPLACE FUNCTION bank_private.coverage_check()
 RETURNS TABLE(company text, token_status text, account_tail text, kind text, from_day date, to_day date, days integer)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with acc as (
    select co.name, co.token_status st, bc.id, right(bc.account, 4) tail, co.history_from
      from public.bank_connections bc join public.bank_companies co on co.id = bc.company_id
     where co.active),
  y as (select (now() at time zone 'Europe/Kyiv')::date - 1 d)
  select a.name, a.st, a.tail, 'пропуск выписки'::text, a.history_from, y.d, 1 from acc a, y
   where not exists (select 1 from public.bank_import_runs r where r.connection_id = a.id and r.status = 'complete')
$function$;

-- данные
insert into vault.secrets(name, secret) values ('abank_system_id','SYS-TEST'), ('abank_adonai_phone','+380000000001'), ('abank_cron_secret', repeat('x', 40));
insert into public.bank_companies(id, tax_id, name, token_secret_name, history_from) values
 ('c5b23b69-eb35-4126-aad0-6cb3fdb2141f','45672673','ТОВ АДОНАЙ 2026','Пріват_45672673','2026-12-01'),
 ('fb82d1ac-5a6c-42be-98a6-10115609769a','45446849','ОПТОМОЛ','Пріват_45446849','2026-01-01');
update public.bank_companies set active = false, token_status = 'нет токена' where tax_id = '45446849';
insert into public.bank_connections(name, owner_tax_id, account, company_id) values ('Приват счёт','45672673','UA'||repeat('1',27),'c5b23b69-eb35-4126-aad0-6cb3fdb2141f');
create schema if not exists cron; create table if not exists cron.job(jobid serial, jobname text, schedule text, command text);
create or replace function cron.unschedule(n text) returns boolean language sql as $$ delete from cron.job where jobname = n returning true $$;
create or replace function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.job(jobname, schedule, command) values (n, s, c) returning jobid::bigint $$;
insert into public.bank_companies(tax_id, name, token_secret_name) values ('12345678','Чужая ТОВ','Пріват_12345678');
create table if not exists public.audit_log (id bigserial primary key, new_data jsonb, old_data jsonb);
