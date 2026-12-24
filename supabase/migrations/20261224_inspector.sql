-- «Инспектор»: внешний проверяющий (Gemini) видит только счётчики состояния Адоная (QA-ROLE-001; Оля 24.12.2026: «Да, готовь на копии»).
-- Только ветка и стенд. В рабочую базу — после проверки Дота и отдельного «да» Оли.
-- Один готовый ответ без параметров: ни запроса, ни фильтра, ни страницы передать нельзя. Наружу уходят только целые числа, даты,
-- да/нет и коды из закрытого списка: это проверяет inspector_safe перед каждой отдачей, иначе ответ не выдаётся совсем.
-- Имён, номеров документов, счетов, сумм и свободного текста в ответе нет. Менять что-либо этим доступом нельзя.
-- Ключ создаёт и отзывает только владелец (inspector_access). В базе лежит его sha256, сам ключ виден один раз. Действует один ключ, до 30 дней.
-- Откат: supabase/ops/inspector/rollback.sql. Выключить без отката: supabase/ops/inspector/off.sql.

create table if not exists app_private.inspector_key (
  id bigint generated always as identity primary key,
  hash text not null unique check (hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  created_by uuid,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  last_used_at timestamptz,
  check (expires_at <= created_at + interval '30 days'));
create unique index if not exists inspector_key_one on app_private.inspector_key ((true)) where revoked_at is null;
create table if not exists app_private.inspector_calls ( -- только сколько и чем кончилось, по минутам: ни адресов, ни содержимого
  minute timestamptz not null, result text not null check (result in ('ok', 'denied', 'limited', 'error')), n int not null default 1,
  primary key (minute, result));
create table if not exists app_private.inspector_state (id int primary key default 1 check (id = 1), made_at timestamptz not null, report jsonb not null);
alter table app_private.inspector_key enable row level security;
alter table app_private.inspector_calls enable row level security;
alter table app_private.inspector_state enable row level security;
revoke all on app_private.inspector_key, app_private.inspector_calls, app_private.inspector_state from public, anon, authenticated, service_role;

-- Последний рубеж: что вообще может уйти наружу.
create or replace function app_private.inspector_safe(j jsonb, depth int default 0) returns boolean
language plpgsql immutable set search_path = '' as $$
declare k text; v jsonb; s text;
begin
  if depth > 5 then return false; end if;
  case jsonb_typeof(j)
    when 'null', 'boolean' then return true;
    when 'number' then return j::text ~ '^[0-9]{1,7}$'; -- целые до 9 999 999: код, счёт или сумма с копейками не пройдут
    when 'string' then
      s := j #>> '{}';
      return s ~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}(T[0-9]{2}:[0-9]{2}Z)?$' or s = any (array[
        'ok', 'attention', 'incomplete', 'error', 'missing', 'never', 'stale', 'empty', 'tools', 'copy', 'check', 'keep', 'other',
        'bank', 'ledger', 'onec', 'milk', 'cash', 'recon', 'backup', 'security', 'jobs',
        'bank_stale', 'bank_tokens', 'bank_gaps', 'bank_duplicates', 'bank_stuck', 'ledger_stale', 'ledger_diff', 'onec_stale', 'onec_errors',
        'milk_stale', 'milk_diff', 'cash_not_loaded', 'cash_broken_pairs', 'recon_diff', 'backup_error', 'backup_stale',
        'security_failed', 'security_stale', 'security_alerts', 'jobs_failed', 'jobs_off', 'jobs_silent']);
    when 'array' then
      for v in select * from jsonb_array_elements(j) loop if not app_private.inspector_safe(v, depth + 1) then return false; end if; end loop;
      return true;
    when 'object' then
      for k, v in select * from jsonb_each(j) loop
        if k !~ '^([a-z][a-z0-9_]{0,39}|adonai-[a-z0-9-]{1,40})$' or not app_private.inspector_safe(v, depth + 1) then return false; end if;
      end loop;
      return true;
  end case;
  return false;
end $$;

create or replace function app_private.inspector_ts(t timestamptz) returns text
language sql immutable set search_path = '' as $$ select to_char(t at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"') $$;

-- Сами счётчики. Каждый раздел считается отдельно: если раздел не посчитался, он попадает в unchecked, а не в «всё хорошо».
create or replace function app_private.inspector_build() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r jsonb := '{}'; p text[] := '{}'; u text[] := '{}'; x jsonb; h jsonb; t timestamptz; t2 timestamptz; n int; m int; b boolean;
begin
  -- банк: свежесть, доступ, полнота (готовая проверка bank_private.coverage_check, из неё берутся только вид, дни и число)
  begin
    select last_finished_at into t from bank_private.sync_state where id = 1;
    select max(completed_at) into t2 from public.bank_import_runs where status = 'complete';
    select jsonb_object_agg(k.code, case when k.code = 'duplicates' then jsonb_build_object('n', coalesce(c.n, 0))
             else jsonb_build_object('n', coalesce(c.n, 0), 'days', coalesce(c.days, 0), 'from', c.f::text, 'to', c.t::text) end) into x
      from (values ('missing_statements', 'пропуск выписки'), ('missing_balances', 'пропуск остатков'), ('balances_not_final', 'остаток не окончательный'),
                   ('attempts_exhausted', 'попытки исчерпаны'), ('no_balance_data', 'нет данных по остаткам'), ('account_search_broken', 'поиск счетов не работает'),
                   ('duplicates', 'дубль'), ('other_gaps', 'прочее')) k(code, ru)
      left join (select case when kind in ('пропуск выписки', 'пропуск остатков', 'остаток не окончательный', 'попытки исчерпаны', 'нет данных по остаткам',
                                           'поиск счетов не работает', 'дубль') then kind else 'прочее' end ru,
                        count(*) n, sum(days) days, min(from_day) f, max(to_day) t from bank_private.coverage_check() group by 1) c using (ru);
    select count(*) filter (where status <> 'complete' and started_at < now() - interval '1 day') into n from public.bank_import_runs;
    select count(*) filter (where token_status is distinct from 'работает') into m from public.bank_companies where active;
    r := r || jsonb_build_object('bank', jsonb_build_object(
      'last_run_at', app_private.inspector_ts(t), 'last_load_at', app_private.inspector_ts(t2),
      'orgs', (select count(*) from public.bank_companies where active), 'orgs_token_problem', m,
      'accounts', (select count(*) from public.bank_connections c join public.bank_companies o on o.id = c.company_id and o.active),
      'loads_waiting', (select count(*) from public.bank_import_runs where status <> 'complete'), 'loads_stuck_over_day', n,
      'load_errors_24h', (select count(*) from public.bank_import_runs where error_code is not null and last_attempt_at > now() - interval '24 hours'),
      'gaps', x));
    if t is null or t2 is null or t < now() - interval '8 hours' then p := p || 'bank_stale'::text; end if; -- ночью между загрузками 7 часов
    if m > 0 then p := p || 'bank_tokens'::text; end if;
    if exists (select 1 from jsonb_each(x) e where e.key not in ('balances_not_final', 'duplicates') and (e.value->>'n')::int > 0) then p := p || 'bank_gaps'::text; end if;
    if (x->'duplicates'->>'n')::int > 0 then p := p || 'bank_duplicates'::text; end if;
    if n > 0 then p := p || 'bank_stuck'::text; end if;
  exception when others then u := u || 'bank'::text; end;

  -- сверка остатков банка с операциями и проводками: последний запуск ночной проверки
  begin
    select max(run_at) into t from app_private.ledger_checks;
    select jsonb_build_object('last_run_at', app_private.inspector_ts(t), 'from', min(day)::text, 'to', max(day)::text, 'accounts', count(distinct connection),
        'accounts_not_matching', count(distinct connection) filter (where diffs > 0), 'diffs', coalesce(sum(diffs), 0), 'balances_not_final', coalesce(sum(pending), 0),
        'missing', coalesce(sum(missing), 0), 'gaps', coalesce(sum(gaps), 0), 'duplicates', coalesce(sum(duplicates), 0), 'unposted', coalesce(sum(unposted), 0),
        'sync_issue', count(distinct company) filter (where sync_issue), 'sequence_issue', coalesce(bool_or(seq_issue), false)),
      coalesce(sum(diffs + missing + gaps + duplicates + unposted), 0) > 0 or coalesce(bool_or(sync_issue or seq_issue), false)
      into x, b from app_private.ledger_checks where run_at = t;
    r := r || jsonb_build_object('ledger', x);
    if t is null or t < now() - interval '26 hours' then p := p || 'ledger_stale'::text; end if;
    if b then p := p || 'ledger_diff'::text; end if;
  exception when others then u := u || 'ledger'::text; end;

  -- один-эс: когда приходили данные и до какого дня дошёл каждый вид документа (без количества документов)
  begin
    select o.at into t from public.onec_raw o where o.kind = 'doc' order by o.at desc limit 1;
    select count(*) into n from public.exchange_1c_log where not ok and at > now() - interval '24 hours';
    select jsonb_object_agg(k.code, (select (o.doc_at at time zone 'Europe/Kyiv')::date::text from public.onec_raw o
             where o.meta = k.meta and o.kind = 'doc' and o.doc_at < now() + interval '1 day' order by o.doc_at desc limit 1)) into x
      from (values ('sales', 'Документ.РеализацияТоваровУслуг'), ('receipts', 'Документ.ПоступлениеТоваровУслуг'), ('returns', 'Документ.ВозвратТоваровОтПокупателя'),
                   ('moves', 'Документ.ПеремещениеТоваров'), ('cash_in', 'Документ.ПриходныйКассовыйОрдер'), ('cash_out', 'Документ.РасходныйКассовыйОрдер')) k(code, meta);
    r := r || jsonb_build_object('onec', jsonb_build_object('last_exchange_at', (select app_private.inspector_ts(max(at)) from public.exchange_1c_log where ok),
      'last_document_received_at', app_private.inspector_ts(t), 'errors_24h', n, 'last_day', x));
    if t is null or t < now() - interval '48 hours' then p := p || 'onec_stale'::text; end if;
    if n > 0 then p := p || 'onec_errors'::text; end if;
  exception when others then u := u || 'onec'::text; end;

  -- молоко: готовая сверка с один-эс и её же признак «данные свежие и полные»
  begin
    h := app_private.milk_check_health();
    select jsonb_build_object('open', count(*), 'weight', count(*) filter (where kind = 'вес'), 'price', count(*) filter (where kind = 'цена'),
        'not_in_onec', count(*) filter (where kind = 'нет в один-эс'), 'not_on_site', count(*) filter (where kind = 'нет на сайте'),
        'not_in_table', count(*) filter (where kind = 'нет в таблице'), 'no_weight_or_sum', count(*) filter (where kind = 'неполные данные')), count(*)
      into x, n from app_private.milk_check where status = 'open';
    r := r || jsonb_build_object('milk', jsonb_build_object('state', h->>'state', 'last_run_at', app_private.inspector_ts((h->>'ran_at')::timestamptz),
      'onec_last_day', h->>'onec_last_day', 'site_last_day', h->>'data_last_day', 'incomplete', (select incomplete from app_private.milk_check_state where id = 1), 'mismatches', x));
    if h->>'state' is distinct from 'ok' then p := p || 'milk_stale'::text; end if;
    if n > 0 then p := p || 'milk_diff'::text; end if;
  exception when others then u := u || 'milk'::text; end;

  -- касса: документы один-эс, которые пришли больше часа назад и не попали в кассу; перемещения без второй половины
  begin
    select count(*), min(z.at) into n, t from (
      select o.at from public.onec_raw o join app_private.onec_cash_desks d on d.kassa_1c = o.data->>'Касса' left join public.cash_ops q on q.onec_id = o.id
       where o.meta in ('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер') and q.id is null and not o.removed
         and o.doc_at >= d.from_date::timestamp at time zone 'Europe/Kyiv' and o.data->>'СуммаДокумента' ~ '[1-9]' and o.data->>'СуммаДокумента' !~ '^\s*-') z
     where z.at < now() - interval '1 hour';
    select count(*) into m from public.cash_ops o left join public.cash_ops q on q.id = o.pair_id and q.cancelled_at is null
     where o.pair_id is not null and o.cancelled_at is null and q.id is null;
    r := r || jsonb_build_object('cash', jsonb_build_object('onec_orders_not_loaded', n, 'oldest_not_loaded_at', app_private.inspector_ts(t), 'transfers_without_pair', m));
    if n > 0 then p := p || 'cash_not_loaded'::text; end if;
    if m > 0 then p := p || 'cash_broken_pairs'::text; end if;
  exception when others then u := u || 'cash'::text; end;

  -- сверки с контрагентами: только сколько с расхождением и сколько ещё открыто
  begin
    select count(*) filter (where status = 'diff'), count(*) filter (where status in ('new', 'sent', 'diff')) into n, m from public.recon_items;
    r := r || jsonb_build_object('recon', jsonb_build_object('with_difference', n, 'open', m,
      'saved_acts_with_difference', (select count(*) from public.reconciliation_acts where not agreed and mismatch_count > 0)));
    if n > 0 then p := p || 'recon_diff'::text; end if;
  exception when others then u := u || 'recon'::text; end;

  -- ночная копия базы: строка «Ночная копия базы» из «Журнала регистрации», без текста ошибок
  begin
    select a.at, a.new_data into t, h from public.audit_log a where a.section = 'backup' order by a.at desc, a.id desc limit 1;
    select max(a.at) into t2 from public.audit_log a where a.section = 'backup' and a.new_data->>'status' = 'ok';
    n := case when jsonb_typeof(h->'problems') = 'array' then jsonb_array_length(h->'problems') else 0 end;
    r := r || jsonb_build_object('backup', jsonb_build_object('last_at', app_private.inspector_ts(t),
      'status', case when t is null then 'never' when h->>'status' in ('ok', 'error', 'missing') then h->>'status' else 'other' end,
      'failed_step', case when h->>'failed_step' in ('tools', 'copy', 'check', 'keep') then h->>'failed_step' when h ? 'failed_step' then 'other' end,
      'problems', n, 'last_ok_at', app_private.inspector_ts(t2)));
    if h->>'status' is distinct from 'ok' or n > 0 then p := p || 'backup_error'::text; end if;
    if t2 is null or t2 < now() - interval '30 hours' then p := p || 'backup_stale'::text; end if;
  exception when others then u := u || 'backup'::text; end;

  -- безопасность: пункты ночной проверки да/нет (null — не проверено) и число тревог, без текста
  begin
    select c.at, c.ok, c.items into t, b, h from app_private.sec_checks c order by c.at desc limit 1;
    select jsonb_object_agg(k.code, (select case when jsonb_typeof(i->'ok') = 'boolean' then (i->>'ok')::boolean end from jsonb_array_elements(h) i where i->>'k' = k.code limit 1)) into x
      from unnest(array['rls', 'anon_tables', 'anon_fn', 'anon_schema', 'buckets', 'orphans', 'jobs', 'github']) k(code);
    select count(*) into n from app_private.sec_alerts where seen_at is null and level = 'red';
    r := r || jsonb_build_object('security', jsonb_build_object('last_check_at', app_private.inspector_ts(t), 'passed', b, 'items', x,
      'red_alerts_7d', (select count(*) from app_private.sec_alerts where level = 'red' and at > now() - interval '7 days'),
      'yellow_alerts_7d', (select count(*) from app_private.sec_alerts where level = 'yellow' and at > now() - interval '7 days'), 'red_alerts_unread', n));
    if t is null or t < now() - interval '26 hours' then p := p || 'security_stale'::text; end if;
    if b is false then p := p || 'security_failed'::text; end if;
    if n > 0 then p := p || 'security_alerts'::text; end if;
  exception when others then u := u || 'security'::text; end;

  -- фоновые задачи: сколько упало, выключено и молчит; названия — технические имена расписаний adonai-…
  begin
    with j as (select jobid, jobname, active from cron.job where jobname ~ '^adonai-[a-z0-9-]{1,40}$'),
         d as (select jobid, count(*) filter (where status = 'failed') f, count(*) c, max(start_time) filter (where status = 'failed') lf
                 from cron.job_run_details where start_time > now() - interval '26 hours' group by jobid)
    select jsonb_build_object('total', count(*), 'off', count(*) filter (where not active), 'silent_26h', count(*) filter (where active and coalesce(c, 0) = 0),
        'failures_26h', coalesce(sum(f), 0), 'last_failure_at', app_private.inspector_ts(max(lf)), 'failed', coalesce(jsonb_object_agg(jobname, f) filter (where f > 0), '{}'))
      into x from j left join d using (jobid);
    r := r || jsonb_build_object('jobs', x);
    if (x->>'failures_26h')::int > 0 then p := p || 'jobs_failed'::text; end if;
    if (x->>'off')::int > 0 then p := p || 'jobs_off'::text; end if;
    if (x->>'silent_26h')::int > 0 then p := p || 'jobs_silent'::text; end if;
  exception when others then u := u || 'jobs'::text; end;

  return jsonb_build_object('version', 1, 'made_at', app_private.inspector_ts(now()), 'complete', cardinality(u) = 0,
    'overall', case when cardinality(u) > 0 then 'incomplete' when cardinality(p) > 0 then 'attention' else 'ok' end,
    'problems', to_jsonb(p), 'unchecked', to_jsonb(u)) || r;
end $$;

-- Вход проверяющего. Вызывает только Edge Function inspector (service_role). Любой негодный ключ (чужой, старый, отозванный) — один и тот же отказ.
create or replace function public.inspector_report(p_key text) returns jsonb
language plpgsql security definer set search_path = '' set statement_timeout = '25s' as $$
declare k app_private.inspector_key; s app_private.inspector_state; res text := 'ok'; v jsonb; mi timestamptz := date_trunc('minute', now());
begin
  if p_key ~ '^[a-f0-9]{64}$' then
    select * into k from app_private.inspector_key where hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex') and revoked_at is null and expires_at > now();
  end if;
  if k.id is null then res := 'denied'; v := '{"error":"no_access"}';
  elsif (select c.n from app_private.inspector_calls c where c.minute = mi and c.result = 'ok') >= 10 then res := 'limited'; v := '{"error":"too_many"}';
  else
    -- не чаще одного расчёта в 5 минут: между расчётами отдаётся готовый ответ
    select * into s from app_private.inspector_state where id = 1;
    if s.made_at is null or s.made_at < now() - interval '5 minutes' then
      if pg_try_advisory_xact_lock(hashtextextended('adonai-inspector', 0)) then
        s.report := app_private.inspector_build(); s.made_at := now();
        insert into app_private.inspector_state (id, made_at, report) values (1, s.made_at, s.report)
          on conflict (id) do update set made_at = excluded.made_at, report = excluded.report;
      elsif s.made_at is null then res := 'limited'; v := '{"error":"too_many"}'; end if;
    end if;
    if v is null then
      if coalesce(app_private.inspector_safe(s.report), false) then
        v := jsonb_build_object('report', s.report || jsonb_build_object('access_until', app_private.inspector_ts(k.expires_at)));
        update app_private.inspector_key set last_used_at = now() where id = k.id;
      else res := 'error'; v := '{"error":"unavailable"}'; end if;
    end if;
  end if;
  insert into app_private.inspector_calls (minute, result) values (mi, res) on conflict (minute, result) do update set n = app_private.inspector_calls.n + 1;
  delete from app_private.inspector_calls where minute < now() - interval '90 days';
  return v;
end $$;

-- Владелец: state — включён ли и до какого дня; on — создать ключ (показывается один раз, прежний перестаёт действовать); off — отключить сразу.
create or replace function app_private.inspector_access(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a text := coalesce(p->>'action', 'state'); v_key text; d int; k app_private.inspector_key;
begin
  if auth.uid() is null or not app_private.is_owner() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if a not in ('state', 'on', 'off') then raise exception using errcode = '22023', message = 'bad_action'; end if;
  if a <> 'state' then
    if p->>'days' is not null and p->>'days' !~ '^[0-9]{1,2}$' then raise exception using errcode = '22023', message = 'bad_days'; end if;
    d := least(greatest(coalesce((p->>'days')::int, 30), 1), 30);
    lock table app_private.inspector_key in share row exclusive mode;
    update app_private.inspector_key set revoked_at = now() where revoked_at is null;
    delete from app_private.inspector_state where id = 1;
    if a = 'on' then
      v_key := encode(extensions.gen_random_bytes(32), 'hex');
      insert into app_private.inspector_key (hash, created_by, expires_at) values (encode(sha256(convert_to(v_key, 'UTF8')), 'hex'), auth.uid(), now() + make_interval(days => d));
    end if;
    insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, new_data)
    values (auth.uid(), app_private.my_name(), 'system', null, null, 'update', jsonb_build_object('Gemini, только счётчики',
      case a when 'on' then 'включён до ' || to_char((now() + make_interval(days => d)) at time zone 'Europe/Kyiv', 'DD.MM.YYYY') else 'выключен' end));
  end if;
  select * into k from app_private.inspector_key where revoked_at is null and expires_at > now();
  return jsonb_strip_nulls(jsonb_build_object('on', k.id is not null, 'until', k.expires_at, 'last_used_at', k.last_used_at, 'key', v_key,
    'denied_24h', (select coalesce(sum(n), 0) from app_private.inspector_calls where result = 'denied' and minute > now() - interval '24 hours')));
end $$;
create or replace function public.inspector_access(p jsonb) returns jsonb language sql set search_path = '' as $$ select app_private.inspector_access(p) $$;

revoke all on function app_private.inspector_safe(jsonb, int), app_private.inspector_ts(timestamptz), app_private.inspector_build(),
  app_private.inspector_access(jsonb), public.inspector_report(text), public.inspector_access(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.inspector_report(text) to service_role;
grant execute on function public.inspector_access(jsonb), app_private.inspector_access(jsonb) to authenticated;
