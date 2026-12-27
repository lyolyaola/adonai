-- 20261227143000: Full Safe Audit Suite — YouControl (YouScore), NBU official rates, and Counterparty Risk Screening

-- 1. Allow 'youscore' (YouControl API) alongside 'dps_open' and 'opendatabot' in app_private.dps_global_keys
alter table app_private.dps_global_keys
  drop constraint if exists dps_global_keys_provider_check;

alter table app_private.dps_global_keys
  add constraint dps_global_keys_provider_check
  check (provider in ('dps_open', 'opendatabot', 'youscore'));

-- Update dps_srv_global_key_save & dps_srv_global_key_delete to support 'youscore'
create or replace function public.dps_srv_global_key_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prov text := lower(btrim(coalesce(p->>'provider', '')));
  v_key text := btrim(coalesce(p->>'api_key', ''));
  v_uid uuid := nullif(btrim(coalesce(p->>'user_id', '')), '')::uuid;
  v_uname text := left(btrim(coalesce(p->>'user_name', '')), 120);
begin
  if v_prov not in ('dps_open', 'opendatabot', 'youscore') then
    raise exception using errcode = '22023', message = 'bad_provider';
  end if;
  if length(v_key) < 8 then
    raise exception using errcode = '22023', message = 'bad_key';
  end if;

  insert into app_private.dps_global_keys (
    provider, api_key, status, last_error, connected_at, connected_by, connected_by_name
  ) values (
    v_prov, v_key, 'ok', null, now(), v_uid, v_uname
  )
  on conflict (provider) do update set
    api_key = excluded.api_key,
    status = 'ok',
    last_error = null,
    connected_at = now(),
    connected_by = excluded.connected_by,
    connected_by_name = excluded.connected_by_name;

  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
  values (
    v_uid,
    coalesce(nullif(v_uname, ''), 'Владелец'),
    'accounting',
    'dps_global_keys',
    v_prov,
    'update',
    case v_prov
      when 'dps_open' then 'Подключён единый бесплатный токен открытых реестров ДПС'
      when 'youscore' then 'Подключён единый ключ YouControl (YouScore) на все компании и контрагентов'
      else 'Подключён единый ключ OpenDataBot на все компании и контрагентов'
    end
  );

  return jsonb_build_object('ok', true, 'provider', v_prov);
end $$;

create or replace function public.dps_srv_global_key_delete(p_provider text, p_user_id uuid default null, p_user_name text default '')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prov text := lower(btrim(coalesce(p_provider, '')));
begin
  delete from app_private.dps_global_keys where provider = v_prov;
  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
  values (
    p_user_id,
    coalesce(nullif(p_user_name, ''), 'Владелец'),
    'accounting',
    'dps_global_keys',
    v_prov,
    'delete',
    case v_prov
      when 'dps_open' then 'Отключён единый токен открытых реестров ДПС'
      when 'youscore' then 'Отключён ключ YouControl (YouScore)'
      else 'Отключён ключ OpenDataBot'
    end
  );
  return jsonb_build_object('ok', true);
end $$;

-- 2. Official NBU Exchange Rates cache (free public API bank.gov.ua, zero key needed)
create table if not exists public.audit_nbu_rates (
  cc text primary key,
  txt text not null default '',
  rate numeric not null default 0,
  rate_date text not null default '',
  synced_at timestamptz not null default now()
);

alter table public.audit_nbu_rates enable row level security;
revoke all on public.audit_nbu_rates from anon, authenticated, public;

create or replace function public.dps_srv_nbu_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  x jsonb;
  v_cnt integer := 0;
begin
  if jsonb_typeof(p->'rates') = 'array' then
    for x in select * from jsonb_array_elements(p->'rates') loop
      if coalesce(btrim(x->>'cc'), '') <> '' then
        insert into public.audit_nbu_rates (cc, txt, rate, rate_date, synced_at)
        values (
          upper(btrim(x->>'cc')),
          left(coalesce(x->>'txt', ''), 80),
          coalesce((x->>'rate')::numeric, 0),
          left(coalesce(x->>'rate_date', ''), 20),
          now()
        )
        on conflict (cc) do update set
          txt = excluded.txt,
          rate = excluded.rate,
          rate_date = excluded.rate_date,
          synced_at = now();
        v_cnt := v_cnt + 1;
      end if;
    end loop;
  end if;
  return jsonb_build_object('ok', true, 'count', v_cnt);
end $$;

revoke all on function public.dps_srv_nbu_save(jsonb) from public, anon, authenticated;
grant execute on function public.dps_srv_nbu_save(jsonb) to service_role;

-- 3. Counterparty Risk Screening cache (suppliers & wholesale buyers checked by EDRPOU/INN)
create table if not exists public.audit_partner_checks (
  code text primary key,
  name text not null default '',
  provider text not null default 'manual',
  risk_level text not null default 'ok' check (risk_level in ('ok', 'warn', 'crit')),
  reg_status text not null default '',
  vat_status text not null default '',
  ep_status text not null default '',
  tax_debt_uah numeric not null default 0,
  courts_cnt integer not null default 0,
  enforcement_cnt integer not null default 0,
  risk_score text not null default '',
  note text not null default '',
  checked_at timestamptz not null default now(),
  checked_by uuid,
  checked_by_name text not null default ''
);

alter table public.audit_partner_checks enable row level security;
revoke all on public.audit_partner_checks from anon, authenticated, public;

create or replace function public.dps_srv_partner_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := regexp_replace(coalesce(p->>'code', ''), '\D+', '', 'g');
  v_risk text := lower(btrim(coalesce(p->>'risk_level', 'ok')));
  v_uid uuid := nullif(btrim(coalesce(p->>'user_id', '')), '')::uuid;
  v_uname text := left(btrim(coalesce(p->>'user_name', '')), 120);
begin
  if length(v_code) < 8 then
    raise exception using errcode = '22023', message = 'bad_code';
  end if;
  if v_risk not in ('ok', 'warn', 'crit') then v_risk := 'ok'; end if;

  insert into public.audit_partner_checks (
    code, name, provider, risk_level, reg_status, vat_status, ep_status,
    tax_debt_uah, courts_cnt, enforcement_cnt, risk_score, note,
    checked_at, checked_by, checked_by_name
  ) values (
    v_code,
    left(btrim(coalesce(p->>'name', '')), 200),
    left(btrim(coalesce(p->>'provider', 'manual')), 40),
    v_risk,
    left(btrim(coalesce(p->>'reg_status', '')), 120),
    left(btrim(coalesce(p->>'vat_status', '')), 120),
    left(btrim(coalesce(p->>'ep_status', '')), 120),
    greatest(coalesce((p->>'tax_debt_uah')::numeric, 0), 0),
    greatest(coalesce((p->>'courts_cnt')::int, 0), 0),
    greatest(coalesce((p->>'enforcement_cnt')::int, 0), 0),
    left(btrim(coalesce(p->>'risk_score', '')), 80),
    left(btrim(coalesce(p->>'note', '')), 500),
    now(), v_uid, coalesce(nullif(v_uname, ''), 'Аудит')
  )
  on conflict (code) do update set
    name = case when excluded.name <> '' then excluded.name else public.audit_partner_checks.name end,
    provider = excluded.provider,
    risk_level = excluded.risk_level,
    reg_status = excluded.reg_status,
    vat_status = excluded.vat_status,
    ep_status = excluded.ep_status,
    tax_debt_uah = excluded.tax_debt_uah,
    courts_cnt = excluded.courts_cnt,
    enforcement_cnt = excluded.enforcement_cnt,
    risk_score = excluded.risk_score,
    note = excluded.note,
    checked_at = now(),
    checked_by = excluded.checked_by,
    checked_by_name = excluded.checked_by_name;

  return jsonb_build_object('ok', true, 'code', v_code, 'risk_level', v_risk);
end $$;

revoke all on function public.dps_srv_partner_save(jsonb) from public, anon, authenticated;
grant execute on function public.dps_srv_partner_save(jsonb) to service_role;

-- 4. RPC for Counterparty Risk Audit tab (lists real counterparties with valid 8/10-digit codes + screening results + NBU rates)
create or replace function public.buh_audit_partners(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_q text := lower(btrim(coalesce(p->>'q', '')));
  v_filter text := lower(btrim(coalesce(p->>'filter', 'all')));
  v_rows jsonb;
  v_nbu jsonb;
  v_stats jsonb;
begin
  if not (app_private.is_owner() or app_private.acc_view_any(array['acc.ledger','acc.rules','acc.reports','bank.journal','salary.sheet'])) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'cc', cc, 'txt', txt, 'rate', rate, 'rate_date', rate_date, 'synced_at', synced_at
  ) order by case cc when 'USD' then 1 when 'EUR' then 2 when 'PLN' then 3 else 4 end), '[]'::jsonb)
  into v_nbu
  from public.audit_nbu_rates;

  with base as (
    select
      cp.id,
      cp.code,
      cp.name,
      cp.kind,
      cp.last_op,
      pc.provider,
      pc.risk_level,
      pc.reg_status,
      pc.vat_status,
      pc.ep_status,
      pc.tax_debt_uah,
      pc.courts_cnt,
      pc.enforcement_cnt,
      pc.risk_score,
      pc.note,
      pc.checked_at
    from public.counterparties cp
    left join public.audit_partner_checks pc on pc.code = cp.code
    where cp.code ~ '^[0-9]{8,10}$'
      and cp.code not in (select tax_id from public.bank_companies where tax_id is not null)
  ),
  extra_checked as (
    select
      null::bigint as id,
      pc.code,
      coalesce(nullif(pc.name, ''), 'Контрагент ' || pc.code) as name,
      'external'::text as kind,
      null::date as last_op,
      pc.provider,
      pc.risk_level,
      pc.reg_status,
      pc.vat_status,
      pc.ep_status,
      pc.tax_debt_uah,
      pc.courts_cnt,
      pc.enforcement_cnt,
      pc.risk_score,
      pc.note,
      pc.checked_at
    from public.audit_partner_checks pc
    where not exists (select 1 from base b where b.code = pc.code)
  ),
  all_p as (
    select * from base
    union all
    select * from extra_checked
  )
  select jsonb_build_object(
    'total', count(*)::int,
    'checked', count(*) filter (where checked_at is not null)::int,
    'risky', count(*) filter (where risk_level in ('warn', 'crit'))::int,
    'crit', count(*) filter (where risk_level = 'crit')::int
  ) into v_stats from all_p;

  with base as (
    select
      cp.id,
      cp.code,
      cp.name,
      cp.kind,
      cp.last_op,
      pc.provider,
      pc.risk_level,
      pc.reg_status,
      pc.vat_status,
      pc.ep_status,
      pc.tax_debt_uah,
      pc.courts_cnt,
      pc.enforcement_cnt,
      pc.risk_score,
      pc.note,
      pc.checked_at
    from public.counterparties cp
    left join public.audit_partner_checks pc on pc.code = cp.code
    where cp.code ~ '^[0-9]{8,10}$'
      and cp.code not in (select tax_id from public.bank_companies where tax_id is not null)
  ),
  extra_checked as (
    select
      null::bigint as id,
      pc.code,
      coalesce(nullif(pc.name, ''), 'Контрагент ' || pc.code) as name,
      'external'::text as kind,
      null::date as last_op,
      pc.provider,
      pc.risk_level,
      pc.reg_status,
      pc.vat_status,
      pc.ep_status,
      pc.tax_debt_uah,
      pc.courts_cnt,
      pc.enforcement_cnt,
      pc.risk_score,
      pc.note,
      pc.checked_at
    from public.audit_partner_checks pc
    where not exists (select 1 from base b where b.code = pc.code)
  ),
  filtered as (
    select * from (select * from base union all select * from extra_checked) u
    where (v_q = '' or lower(u.name) like '%' || v_q || '%' or u.code like '%' || v_q || '%')
      and (
        v_filter = 'all'
        or (v_filter = 'risky' and u.risk_level in ('warn', 'crit'))
        or (v_filter = 'checked' and u.checked_at is not null)
        or (v_filter = 'unchecked' and u.checked_at is null)
      )
    order by
      case u.risk_level when 'crit' then 0 when 'warn' then 1 when 'ok' then 2 else 3 end,
      u.checked_at desc nulls last,
      u.last_op desc nulls last,
      u.name
    limit 80
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'code', code, 'name', name, 'kind', kind, 'last_op', last_op,
    'provider', provider, 'risk_level', risk_level, 'reg_status', reg_status,
    'vat_status', vat_status, 'ep_status', ep_status, 'tax_debt_uah', tax_debt_uah,
    'courts_cnt', courts_cnt, 'enforcement_cnt', enforcement_cnt, 'risk_score', risk_score,
    'note', note, 'checked_at', checked_at
  )), '[]'::jsonb)
  into v_rows
  from filtered;

  return jsonb_build_object(
    'stats', v_stats,
    'nbu', v_nbu,
    'partners', v_rows
  );
end $$;

revoke all on function public.buh_audit_partners(jsonb) from public, anon;
grant execute on function public.buh_audit_partners(jsonb) to authenticated;

-- 5. Update dps_srv_global_sync_save audit note for 'youscore' too
create or replace function public.dps_srv_global_sync_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prov text := lower(btrim(coalesce(p->>'provider', '')));
  v_status text := coalesce(nullif(btrim(p->>'status'), ''), 'ok');
  v_err text := nullif(btrim(coalesce(p->>'error', '')), '');
  v_uid uuid := nullif(btrim(coalesce(p->>'user_id', '')), '')::uuid;
  v_uname text := left(btrim(coalesce(p->>'user_name', '')), 120);
  v_cnt integer := 0;
  v_debts integer := 0;
  x jsonb;
  v_cid uuid;
  v_tax_id text;
  v_has_debt boolean;
  v_debt numeric;
  v_ep text;
  v_vat text;
  v_rro text;
  v_note text;
begin
  if jsonb_typeof(p->'items') = 'array' then
    for x in select * from jsonb_array_elements(p->'items') loop
      v_cid := nullif(btrim(coalesce(x->>'company_id', '')), '')::uuid;
      v_tax_id := btrim(coalesce(x->>'tax_id', ''));
      if v_cid is null or v_tax_id = '' then continue; end if;

      v_has_debt := coalesce((x->>'has_debt_data')::boolean, false);
      v_debt := greatest(coalesce((x->>'tax_debt_uah')::numeric, 0), 0);
      v_ep := left(btrim(coalesce(x->>'ep_status', '')), 120);
      v_vat := left(btrim(coalesce(x->>'vat_status', '')), 120);
      v_rro := left(btrim(coalesce(x->>'rro_status', '')), 120);
      v_note := left(btrim(coalesce(x->>'note', '')), 500);

      insert into public.tax_dps_checks (
        company_id, tax_id, source, tax_debt_uah, ep_status, vat_status, rro_status, note, checked_at, checked_by, checked_by_name
      ) values (
        v_cid, v_tax_id, v_prov,
        case when v_has_debt then v_debt else 0 end,
        v_ep, v_vat, v_rro, v_note,
        now(), v_uid,
        coalesce(nullif(v_uname, ''), case v_prov when 'dps_open' then 'ДПС (1 токен)' when 'youscore' then 'YouControl' else 'OpenDataBot' end)
      )
      on conflict (company_id) do update set
        source = case
          when public.tax_dps_checks.source = 'ecabinet' and not v_has_debt then public.tax_dps_checks.source
          else excluded.source
        end,
        tax_debt_uah = case
          when v_has_debt then excluded.tax_debt_uah
          else public.tax_dps_checks.tax_debt_uah
        end,
        ep_status = case when excluded.ep_status <> '' then excluded.ep_status else public.tax_dps_checks.ep_status end,
        vat_status = case when excluded.vat_status <> '' then excluded.vat_status else public.tax_dps_checks.vat_status end,
        rro_status = case when excluded.rro_status <> '' then excluded.rro_status else public.tax_dps_checks.rro_status end,
        note = case when excluded.note <> '' then excluded.note else public.tax_dps_checks.note end,
        checked_at = now(),
        checked_by = excluded.checked_by,
        checked_by_name = excluded.checked_by_name;

      v_cnt := v_cnt + 1;
      if v_has_debt and v_debt > 0 then v_debts := v_debts + 1; end if;
    end loop;
  end if;

  update app_private.dps_global_keys
     set status = v_status,
         last_error = v_err,
         synced_count = case when v_status = 'ok' then v_cnt else synced_count end,
         last_sync_at = case when v_status = 'ok' then now() else last_sync_at end
   where provider = v_prov;

  if v_status = 'ok' then
    insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, new_data, note)
    values (
      v_uid,
      coalesce(nullif(v_uname, ''), 'Аудит'),
      'accounting',
      'dps_global_keys',
      v_prov,
      'update',
      jsonb_build_object('provider', v_prov, 'synced', v_cnt, 'debts', v_debts),
      case v_prov
        when 'dps_open' then 'Массовая проверка по 1 токену ДПС: проверено ' || v_cnt || ' компаний'
        when 'youscore' then 'Массовая проверка по YouControl (YouScore): проверено ' || v_cnt || ' компаний'
        else 'Массовая проверка по OpenDataBot: проверено ' || v_cnt || ' компаний (долги: ' || v_debts || ')'
      end
    );
  end if;

  return jsonb_build_object('ok', v_status = 'ok', 'synced', v_cnt, 'debts', v_debts);
end $$;
