-- ТОЛЬКО ДЛЯ ТЕСТОВОЙ КОПИИ: остальная подготовка (тексты sync_worker/coverage_check как в рабочей базе — сверяется md5).
-- старая процедура из ранних миграций копии мешает поставить функцию как в рабочей базе
do $$ begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'bank_private' and p.proname = 'sync_worker' and p.prokind = 'p') then
    alter procedure bank_private.sync_worker(integer) rename to sync_worker_old_proc;
  end if;
end $$;
-- столбцы рабочей базы, которых нет в базовом файле
alter table public.bank_companies add column if not exists discover_attempts integer not null default 0, add column if not exists discover_next_at timestamptz, add column if not exists discover_error_since timestamptz;
alter table public.bank_connections add column if not exists last_error text, add column if not exists last_error_at timestamptz, add column if not exists last_ok_at timestamptz;
alter table public.bank_import_runs add column if not exists error_detail text, add column if not exists next_try_at timestamptz;
alter table public.bank_import_runs drop constraint if exists bank_import_runs_status_check;
alter table public.bank_import_runs add constraint bank_import_runs_status_check check (status = any (array['running','failed','complete','exhausted']));
create or replace function bank_private.discover_due(c public.bank_companies, p_at timestamptz) returns boolean language sql as $$ select false $$;
create or replace function bank_private.discover_accounts(p_company uuid) returns jsonb language sql as $$ select '{"ok":true}'::jsonb $$;
create or replace function bank_private.run_due(r public.bank_import_runs, p_at timestamptz) returns boolean language sql as $$ select r.status in ('running','failed') and r.attempts < 1 $$;
create or replace function bank_private.import_page(p_run_id uuid) returns jsonb language sql as $$ update public.bank_import_runs set attempts = attempts + 1 where id = p_run_id; select '{"ok":true}'::jsonb $$;
create table if not exists bank_private.balance_rechecks(company_id uuid, day date, checked_at timestamptz default now(), result text, confirmed int, conflicts int);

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
end $function$
;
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
$function$
;
-- права сайта как на рабочей базе: проверка доступа
create table if not exists app_private.test_user(owner boolean, bank boolean);
insert into app_private.test_user select false, false where not exists (select 1 from app_private.test_user);
create table if not exists public.app_users (user_id uuid primary key, role text, status text);
create or replace function app_private.is_owner() returns boolean language sql stable security definer set search_path to '' as $$
  select coalesce((select owner from app_private.test_user), false)
      or exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active' and u.role = 'owner') $$;
create or replace function app_private.has_section(p text) returns boolean language sql as $$ select bank and p = 'bank' from app_private.test_user $$;
-- тестовые данные: организации как в рабочей базе (id, ЄДРПОУ), счёт Привата-пустышка, тестовые секреты (не настоящие)
insert into public.bank_companies(id, tax_id, name, token_secret_name, history_from) values
 ('c5b23b69-eb35-4126-aad0-6cb3fdb2141f','45672673','ТОВ АДОНАЙ 2026','Пріват_45672673','2026-12-01'),
 ('fb82d1ac-5a6c-42be-98a6-10115609769a','45446849','ОПТОМОЛ','Пріват_45446849','2026-01-01');
update public.bank_companies set active = false, token_status = 'нет токена' where tax_id = '45446849';
insert into public.bank_connections(name, owner_tax_id, account, company_id) values ('Приват счёт (тест)','45672673','UA'||repeat('1',27),'c5b23b69-eb35-4126-aad0-6cb3fdb2141f');
select vault.create_secret('TEST-NOT-A-TOKEN', 'Пріват_45672673');
select vault.create_secret('SYS-TEST', 'abank_system_id');
select vault.create_secret('+380000000001', 'abank_adonai_phone');
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'abank_cron_secret', 'тест копии');
insert into public.bank_companies(tax_id, name, token_secret_name) values ('12345678','Чужая ТОВ','Пріват_12345678');
select md5(pg_get_functiondef('bank_private.sync_worker(integer)'::regprocedure)) sw, md5(pg_get_functiondef('bank_private.coverage_check()'::regprocedure)) cc;
