-- 20261227134000: Global 1-Key Tax Check across ALL companies (Official FREE DPS Open Registers Token + OpenDataBot API)

-- 1. Global 1-key storage (STRICTLY in app_private — NEVER readable from browser clients!)
create table if not exists app_private.dps_global_keys (
  provider text primary key check (provider in ('dps_open', 'opendatabot')),
  api_key text not null,
  status text not null default 'ok',
  last_error text,
  synced_count integer not null default 0,
  connected_at timestamptz not null default now(),
  connected_by uuid,
  connected_by_name text not null default '',
  last_sync_at timestamptz
);

-- 2. Service-role-only helpers for Edge Function dps-ecabinet
create or replace function public.dps_srv_companies_list()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id,
    'name', name,
    'tax_id', tax_id,
    'tax_group', tax_group,
    'vat_payer', vat_payer,
    'active', active
  ) order by name), '[]'::jsonb)
  from public.bank_companies
  where active and tax_id <> '00000000' and coalesce(btrim(tax_id), '') <> ''
$$;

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
  if v_prov not in ('dps_open', 'opendatabot') then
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
    case when v_prov = 'dps_open'
      then 'Подключён единый бесплатный токен открытых реестров ДПС (на все компании)'
      else 'Подключён единый ключ OpenDataBot (на все компании)'
    end
  );

  return jsonb_build_object('ok', true, 'provider', v_prov);
end $$;

create or replace function public.dps_srv_global_key_get(p_provider text default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'provider', provider,
    'api_key', api_key,
    'status', status,
    'last_sync_at', last_sync_at
  ) order by provider), '[]'::jsonb)
  from app_private.dps_global_keys
  where p_provider is null or provider = lower(btrim(p_provider))
$$;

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
    case when v_prov = 'dps_open'
      then 'Отключён единый токен открытых реестров ДПС'
      else 'Отключён единый ключ OpenDataBot'
    end
  );
  return jsonb_build_object('ok', true);
end $$;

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
        coalesce(nullif(v_uname, ''), case when v_prov = 'dps_open' then 'ДПС (1 токен)' else 'OpenDataBot' end)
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
      coalesce(nullif(v_uname, ''), 'ДПС'),
      'accounting',
      'dps_global_keys',
      v_prov,
      'update',
      jsonb_build_object('provider', v_prov, 'synced', v_cnt, 'debts', v_debts),
      case when v_prov = 'dps_open'
        then 'Массовая проверка по 1 токену ДПС: проверено ' || v_cnt || ' компаний'
        else 'Массовая проверка по OpenDataBot: проверено ' || v_cnt || ' компаний (долги: ' || v_debts || ')'
      end
    );
  end if;

  return jsonb_build_object('ok', v_status = 'ok', 'synced', v_cnt, 'debts', v_debts);
end $$;

revoke all on function public.dps_srv_companies_list() from public, anon, authenticated;
grant execute on function public.dps_srv_companies_list() to service_role;
revoke all on function public.dps_srv_global_key_save(jsonb) from public, anon, authenticated;
grant execute on function public.dps_srv_global_key_save(jsonb) to service_role;
revoke all on function public.dps_srv_global_key_get(text) from public, anon, authenticated;
grant execute on function public.dps_srv_global_key_get(text) to service_role;
revoke all on function public.dps_srv_global_key_delete(text, uuid, text) from public, anon, authenticated;
grant execute on function public.dps_srv_global_key_delete(text, uuid, text) to service_role;
revoke all on function public.dps_srv_global_sync_save(jsonb) from public, anon, authenticated;
grant execute on function public.dps_srv_global_sync_save(jsonb) to service_role;

-- 3. Update buh_audit_overview to return dps_global_keys (non-secret status only!) + dps_source per company
create or replace function public.buh_audit_overview(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Europe/Kyiv')::date;
  v_month text := coalesce(nullif(btrim(p->>'month'), ''), to_char(v_today, 'YYYY-MM'));
  v_year integer;
  v_mstart date;
  v_mend date;
  v_can_edit boolean;
  v_limits jsonb;
  v_gl jsonb;
  v_recon_cnt integer := 0;
  v_recon_sum numeric := 0;
  v_token_bad integer := 0;
  v_cash_unchk integer := 0;
  v_bank_noitem integer := 0;
  v_payroll_draft integer := 0;
  v_emp_no_inn integer := 0;
  v_fop_over100 integer := 0;
  v_fop_over85 integer := 0;
  v_fop_no_ep integer := 0;
  v_fop_no_vz integer := 0;
  v_dps_debt_cnt integer := 0;
  v_dps_debt_sum numeric := 0;
  v_dps_stale integer := 0;
  v_dps_conn_cnt integer := 0;
  v_dps_unread_cnt integer := 0;
  v_dps_global jsonb;
  v_companies jsonb;
  v_checks jsonb := '[]'::jsonb;
  v_runs jsonb;
  v_crit integer := 0;
  v_warn integer := 0;
  v_ok integer := 0;
  v_score integer := 100;
  v_day_of_month integer := extract(day from v_today)::int;
  v_is_past_20 boolean;
begin
  if not (app_private.is_owner() or app_private.acc_view_any(array['acc.ledger','acc.rules','acc.reports','bank.journal','salary.sheet'])) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  if v_month !~ '^\d{4}-\d{2}$' then
    v_month := to_char(v_today, 'YYYY-MM');
  end if;
  v_mstart := (v_month || '-01')::date;
  v_mend := (v_mstart + interval '1 month' - interval '1 day')::date;
  v_year := extract(year from v_mstart)::int;
  v_is_past_20 := (v_mend < v_today) or (to_char(v_today, 'YYYY-MM') = v_month and v_day_of_month >= 20);
  v_can_edit := (app_private.is_owner() or app_private.acc_edit('acc.rules') or app_private.acc_edit('bank.journal')) and not app_private.is_director();

  v_limits := app_private.app_tax_limits__raw(v_year)::jsonb;
  v_gl := app_private.gl_seq_status();

  select coalesce(jsonb_agg(jsonb_build_object(
    'provider', g.provider,
    'status', g.status,
    'last_error', g.last_error,
    'synced_count', g.synced_count,
    'connected_at', g.connected_at,
    'connected_by', g.connected_by_name,
    'last_sync_at', g.last_sync_at
  ) order by g.provider), '[]'::jsonb)
  into v_dps_global
  from app_private.dps_global_keys g;

  select count(*)::int, round(coalesce(sum(abs(diff_kop)) / 100.0, 0), 2)
    into v_recon_cnt, v_recon_sum
    from public.reconciliation_acts
    where not agreed and abs(coalesce(diff_kop, 0)) > 100;

  select count(*)::int into v_token_bad
    from public.bank_companies
    where active and coalesce(token_status, '') <> 'работает';

  select count(*)::int into v_cash_unchk
    from public.cash_ops
    where cancelled_at is null and checked_at is null
      and (op_at at time zone 'Europe/Kyiv')::date between v_mstart and v_mend;

  select count(*)::int into v_bank_noitem
    from public.bank_transactions t
    left join public.bank_tx_items ti on ti.tx_id = t.id
    where ti.tx_id is null
      and t.source_dat_od ~ '^[0-9]{2}\.[0-9]{2}\.[0-9]{4}$'
      and to_date(t.source_dat_od, 'DD.MM.YYYY') between v_mstart and v_mend;

  select count(*)::int into v_payroll_draft
    from public.payroll_sheets
    where status <> 'approved'
      and month in (v_mstart, (v_mstart - interval '1 month')::date);

  select count(*)::int into v_emp_no_inn
    from public.employees
    where fired_on is null and coalesce(btrim(tax_id), '') = '';

  with lim_rows as (
    select
      (x->>'id')::uuid as id,
      coalesce((x->>'v')::numeric, 0) as year_inc,
      (x->>'lim')::numeric as limit_uah,
      (x->>'pct')::numeric as limit_pct
    from jsonb_array_elements(coalesce(v_limits->'rows', '[]'::jsonb)) x
  ),
  m_inc as (
    select owner_tax_id as tax_id, round(coalesce(sum(amount), 0), 2) as inc_uah
    from public.bank_daily
    where day between v_mstart and v_mend
      and direction = 'C'
      and coalesce(internal_kind, '') not in ('self', 'cash_own')
      and not refund
    group by owner_tax_id
  ),
  m_tax as (
    select
      owner_tax_id as tax_id,
      round(coalesce(sum(amount_uah) filter (where source_osnd ~* '(^|[^а-яіїєґa-z])(єп|еп|єдин[а-яіїєґ]*\s+подат|един[а-я]*\s+налог|18050400|18050300)'), 0), 2) as ep_sum,
      max(to_date(source_dat_od, 'DD.MM.YYYY')) filter (where source_osnd ~* '(^|[^а-яіїєґa-z])(єп|еп|єдин[а-яіїєґ]*\s+подат|един[а-я]*\s+налог|18050400|18050300)') as ep_dt,
      round(coalesce(sum(amount_uah) filter (where source_osnd ~* '(^|[^а-яіїєґa-z])(вз|військов|военн|11011700|11011000)'), 0), 2) as vz_sum,
      max(to_date(source_dat_od, 'DD.MM.YYYY')) filter (where source_osnd ~* '(^|[^а-яіїєґa-z])(вз|військов|военн|11011700|11011000)') as vz_dt,
      round(coalesce(sum(amount_uah) filter (where source_osnd ~* '(^|[^а-яіїєґa-z])(єсв|есв|єдиний\s+соц|єдиний\s+внесок|71040000|71010000)'), 0), 2) as esv_sum,
      max(to_date(source_dat_od, 'DD.MM.YYYY')) filter (where source_osnd ~* '(^|[^а-яіїєґa-z])(єсв|есв|єдиний\s+соц|єдиний\s+внесок|71040000|71010000)') as esv_dt,
      round(coalesce(sum(amount_uah) filter (where source_osnd ~* '(^|[^а-яіїєґa-z])(пдфо|ндфл|податок\s+на\s+доход|11010100)'), 0), 2) as pdfo_sum,
      round(coalesce(sum(amount_uah) filter (where source_osnd ~* '(^|[^а-яіїєґa-z])(пдв|ндс|14060100)'), 0), 2) as pdv_sum,
      round(coalesce(sum(amount_uah), 0), 2) as total_tax,
      count(*)::int as tax_cnt
    from public.bank_transactions
    where direction = 'D'
      and source_aut_cntr_mfo = '899998'
      and source_dat_od ~ '^[0-9]{2}\.[0-9]{2}\.[0-9]{4}$'
      and to_date(source_dat_od, 'DD.MM.YYYY') between v_mstart and v_mend
    group by owner_tax_id
  ),
  inc_unread as (
    select company_id, count(*) filter (where is_read = 0)::int as unread_cnt
    from public.dps_incoming
    group by company_id
  ),
  comp as (
    select
      c.id,
      c.name,
      c.tax_id,
      c.tax_group,
      c.vat_payer,
      c.active,
      c.token_status,
      c.last_success_at,
      coalesce(l.year_inc, 0) as year_inc,
      l.limit_uah,
      l.limit_pct,
      coalesce(mi.inc_uah, 0) as month_inc,
      coalesce(mt.ep_sum, 0) as ep_sum,
      mt.ep_dt,
      coalesce(mt.vz_sum, 0) as vz_sum,
      mt.vz_dt,
      coalesce(mt.esv_sum, 0) as esv_sum,
      mt.esv_dt,
      coalesce(mt.pdfo_sum, 0) as pdfo_sum,
      coalesce(mt.pdv_sum, 0) as pdv_sum,
      coalesce(mt.total_tax, 0) as total_tax,
      coalesce(mt.tax_cnt, 0) as tax_cnt,
      d.source as dps_source,
      d.tax_debt_uah as dps_debt,
      d.ep_status as dps_ep_status,
      d.vat_status as dps_vat_status,
      d.rro_status as dps_rro_status,
      d.note as dps_note,
      d.checked_at as dps_checked_at,
      d.checked_by_name as dps_checked_by,
      (dt.company_id is not null) as dps_connected,
      dt.status as dps_conn_status,
      dt.last_error as dps_conn_error,
      dt.last_sync_at as dps_sync_at,
      coalesce(iu.unread_cnt, 0) as dps_unread
    from public.bank_companies c
    left join lim_rows l on l.id = c.id
    left join m_inc mi on mi.tax_id = c.tax_id
    left join m_tax mt on mt.tax_id = c.tax_id
    left join public.tax_dps_checks d on d.company_id = c.id
    left join app_private.dps_ecabinet_tokens dt on dt.company_id = c.id
    left join inc_unread iu on iu.company_id = c.id
    where c.tax_id <> '00000000'
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'id', id, 'name', name, 'tax_id', tax_id, 'tax_group', tax_group, 'vat_payer', vat_payer,
      'active', active, 'token_status', token_status, 'last_success_at', last_success_at,
      'year_inc', year_inc, 'limit_uah', limit_uah, 'limit_pct', limit_pct,
      'month_inc', month_inc,
      'ep_sum', ep_sum, 'ep_dt', ep_dt,
      'vz_sum', vz_sum, 'vz_dt', vz_dt,
      'esv_sum', esv_sum, 'esv_dt', esv_dt,
      'pdfo_sum', pdfo_sum, 'pdv_sum', pdv_sum,
      'total_tax', total_tax, 'tax_cnt', tax_cnt,
      'dps_source', dps_source,
      'dps_debt', dps_debt, 'dps_ep_status', dps_ep_status, 'dps_vat_status', dps_vat_status,
      'dps_rro_status', dps_rro_status, 'dps_note', dps_note,
      'dps_checked_at', dps_checked_at, 'dps_checked_by', dps_checked_by,
      'dps_connected', dps_connected, 'dps_conn_status', dps_conn_status,
      'dps_conn_error', dps_conn_error, 'dps_sync_at', dps_sync_at, 'dps_unread', dps_unread
    ) order by (case when limit_pct >= 100 then 0 when limit_pct >= 85 then 1 when dps_connected then 2 when tax_group is null then 3 else 4 end), limit_pct desc nulls last, name), '[]'::jsonb),
    count(*) filter (where limit_pct >= 100)::int,
    count(*) filter (where limit_pct >= 85 and limit_pct < 100)::int,
    count(*) filter (where active and tax_group in (1, 2) and (month_inc > 0 or year_inc > 0) and ep_sum = 0)::int,
    count(*) filter (where active and tax_group in (1, 2) and (month_inc > 0 or year_inc > 0) and vz_sum = 0)::int,
    count(*) filter (where coalesce(dps_debt, 0) > 0)::int,
    round(coalesce(sum(dps_debt) filter (where coalesce(dps_debt, 0) > 0), 0), 2),
    count(*) filter (where active and (dps_checked_at is null or dps_checked_at < now() - interval '30 days'))::int,
    count(*) filter (where dps_connected)::int,
    coalesce(sum(dps_unread), 0)::int
  into v_companies, v_fop_over100, v_fop_over85, v_fop_no_ep, v_fop_no_vz, v_dps_debt_cnt, v_dps_debt_sum, v_dps_stale, v_dps_conn_cnt, v_dps_unread_cnt
  from comp;

  if v_fop_over100 > 0 then
    v_checks := v_checks || jsonb_build_object(
      'id', 'fop_limit_100', 'sev', 'crit', 'cat', 'Налоги и лимиты',
      'title', 'Превышен годовой лимит ФОП (' || v_fop_over100 || ')',
      'detail', 'У ' || v_fop_over100 || ' ФОП оборот за ' || v_year || ' год достиг или превысил предел группы единого налога. Риск перехода на общую систему.',
      'hint', 'Срочно проверьте обороты в выписке банка (исключите возвраты и собственные переводы) и сверьтесь с бухгалтером.',
      'href', '#/buhaudit/taxes', 'count', v_fop_over100
    );
    v_crit := v_crit + 1;
  elsif v_fop_over85 > 0 then
    v_checks := v_checks || jsonb_build_object(
      'id', 'fop_limit_85', 'sev', 'warn', 'cat', 'Налоги и лимиты',
      'title', 'ФОП подходят к годовому лимиту (' || v_fop_over85 || ')',
      'detail', 'У ' || v_fop_over85 || ' ФОП выбрано более 85% годового лимита ' || v_year || ' года.',
      'hint', 'Переключите новые оплаты и терминалы на ФОПы с запасом лимита.',
      'href', '#/buhaudit/taxes', 'count', v_fop_over85
    );
    v_warn := v_warn + 1;
  else
    v_checks := v_checks || jsonb_build_object(
      'id', 'fop_limit_ok', 'sev', 'ok', 'cat', 'Налоги и лимиты',
      'title', 'Годовые лимиты всех ФОП в норме',
      'detail', 'Ни один ФОП не превысил 85% годового лимита за ' || v_year || ' год.',
      'hint', '', 'href', '#/buhaudit/taxes', 'count', 0
    );
    v_ok := v_ok + 1;
  end if;

  if v_is_past_20 and (v_fop_no_ep > 0 or v_fop_no_vz > 0) then
    v_checks := v_checks || jsonb_build_object(
      'id', 'fop_tax_unpaid', 'sev', 'warn', 'cat', 'Налоги и лимиты',
      'title', 'Не найдена оплата ЄП/ВЗ в выписке (' || greatest(v_fop_no_ep, v_fop_no_vz) || ' ФОП)',
      'detail', 'За ' || v_month || ' в платежах Казначейству (МФО 899998) не найден ЄП у ' || v_fop_no_ep || ' ФОП и ВЗ у ' || v_fop_no_vz || ' ФОП.',
      'hint', 'Проверьте вкладку «Налоги по компаниям»: возможно, оплата прошла с другого банка/карты или ещё не отправлена (срок — до 20-го числа).',
      'href', '#/buhaudit/taxes', 'count', greatest(v_fop_no_ep, v_fop_no_vz)
    );
    v_warn := v_warn + 1;
  else
    v_checks := v_checks || jsonb_build_object(
      'id', 'fop_tax_ok', 'sev', 'ok', 'cat', 'Налоги и лимиты',
      'title', 'Оплаты ЄП и ВЗ по выписке под контролем',
      'detail', 'Все активные ФОП имеют оплаты в Казначейство (МФО 899998) или срок до 20-го числа ещё не наступил.',
      'hint', '', 'href', '#/buhaudit/taxes', 'count', 0
    );
    v_ok := v_ok + 1;
  end if;

  if v_dps_debt_cnt > 0 then
    v_checks := v_checks || jsonb_build_object(
      'id', 'dps_debt', 'sev', 'crit', 'cat', 'Налоговая (ДПС)',
      'title', 'Зафиксирован налоговый долг в ДПС (' || v_dps_debt_cnt || ')',
      'detail', 'По данным проверки ДПС числится долг на общую сумму ' || v_dps_debt_sum || ' ₴.',
      'hint', 'Откройте вкладку «Налоговая (ДПС)», проверьте компанию с долгом и погасите задолженность.',
      'href', '#/buhaudit/dps', 'count', v_dps_debt_cnt
    );
    v_crit := v_crit + 1;
  elsif v_dps_unread_cnt > 0 then
    v_checks := v_checks || jsonb_build_object(
      'id', 'dps_unread', 'sev', 'warn', 'cat', 'Налоговая (ДПС)',
      'title', 'Непрочитанные письма и уведомления от ДПС (' || v_dps_unread_cnt || ')',
      'detail', 'В подключённых кабинетах ДПС есть ' || v_dps_unread_cnt || ' непрочитанных входящих документов.',
      'hint', 'Откройте вкладку «Налоговая (ДПС)» и проверьте входящие письма, чтобы не пропустить запрос или квитанцию.',
      'href', '#/buhaudit/dps', 'count', v_dps_unread_cnt
    );
    v_warn := v_warn + 1;
  elsif v_dps_stale > 0 then
    v_checks := v_checks || jsonb_build_object(
      'id', 'dps_stale', 'sev', 'warn', 'cat', 'Налоговая (ДПС)',
      'title', 'Не сверены с реестрами ДПС (' || v_dps_stale || ' компаний)',
      'detail', 'У ' || v_dps_stale || ' активных организаций нет свежей проверки с налоговой за последние 30 дней.',
      'hint', 'Откройте вкладку «Налоговая (ДПС)» и подключите 1 общий ключ сразу на все компании (бесплатный токен ДПС или OpenDataBot).',
      'href', '#/buhaudit/dps', 'count', v_dps_stale
    );
    v_warn := v_warn + 1;
  else
    v_checks := v_checks || jsonb_build_object(
      'id', 'dps_ok', 'sev', 'ok', 'cat', 'Налоговая (ДПС)',
      'title', 'Все организации сверены с ДПС, долгов нет',
      'detail', 'Сверка по всем активным компаниям актуальна. Налоговых долгов и непрочитанных писем нет.',
      'hint', '', 'href', '#/buhaudit/dps', 'count', 0
    );
    v_ok := v_ok + 1;
  end if;

  if coalesce(v_gl->>'broken_from', '') <> '' then
    v_checks := v_checks || jsonb_build_object(
      'id', 'gl_seq', 'sev', 'crit', 'cat', 'Проводки и 1С',
      'title', 'Сбита последовательность проводок с ' || (v_gl->>'broken_from'),
      'detail', 'После редактирования прошлых документов нужно перепровести последовательность, чтобы ОСВ и остатки сходились точно.',
      'hint', 'Нажмите «Восстановить последовательность» — система пересчитает проводки автоматически.',
      'href', '#/ledger', 'action', 'gl_seq_restore', 'count', 1
    );
    v_crit := v_crit + 1;
  else
    v_checks := v_checks || jsonb_build_object(
      'id', 'gl_seq_ok', 'sev', 'ok', 'cat', 'Проводки и 1С',
      'title', 'Последовательность проводок целая',
      'detail', 'Все проводки перепроведены по порядку, ОСВ актуальна.',
      'hint', '', 'href', '#/ledger', 'count', 0
    );
    v_ok := v_ok + 1;
  end if;

  if v_recon_cnt > 0 then
    v_checks := v_checks || jsonb_build_object(
      'id', 'recon_diff', 'sev', 'warn', 'cat', 'Сверки и расчёты',
      'title', 'Расхождения в актах сверок (' || v_recon_cnt || ')',
      'detail', 'Несогласованных актов с расхождениями: ' || v_recon_cnt || ' на общую сумму ' || v_recon_sum || ' ₴.',
      'hint', 'Откройте «Акты сверок», разберите расхождения с контрагентом и поставьте ответственного.',
      'href', '#/reconcile', 'count', v_recon_cnt
    );
    v_warn := v_warn + 1;
  else
    v_checks := v_checks || jsonb_build_object(
      'id', 'recon_ok', 'sev', 'ok', 'cat', 'Сверки и расчёты',
      'title', 'Расхождений в актах сверок нет',
      'detail', 'Все активные акты сверок согласованы или без расхождений.',
      'hint', '', 'href', '#/reconcile', 'count', 0
    );
    v_ok := v_ok + 1;
  end if;

  if v_token_bad > 0 then
    v_checks := v_checks || jsonb_build_object(
      'id', 'bank_tokens', 'sev', 'crit', 'cat', 'Банк и Касса',
      'title', 'Не работают ключи загрузки выписок (' || v_token_bad || ')',
      'detail', 'У ' || v_token_bad || ' организаций сбился доступ к банку — выписки и налоги по ним не обновляются.',
      'hint', 'Откройте «Организации» и обновите токен банка.',
      'href', '#/companies', 'count', v_token_bad
    );
    v_crit := v_crit + 1;
  else
    v_checks := v_checks || jsonb_build_object(
      'id', 'bank_tokens_ok', 'sev', 'ok', 'cat', 'Банк и Касса',
      'title', 'Все банковские подключения работают',
      'detail', 'Выписки по всем активным ФОП и ТОВ загружаются стабильно.',
      'hint', '', 'href', '#/companies', 'count', 0
    );
    v_ok := v_ok + 1;
  end if;

  if v_cash_unchk > 0 or v_bank_noitem > 0 then
    v_checks := v_checks || jsonb_build_object(
      'id', 'bank_cash_unclassified', 'sev', 'warn', 'cat', 'Банк и Касса',
      'title', 'Неразнесённые операции за ' || v_month,
      'detail', 'Банк без статьи: ' || v_bank_noitem || ' · Касса без проверки: ' || v_cash_unchk || '.',
      'hint', 'Проверьте правила авторазнесения статей в Банке и отметьте проверенные ордера в Кассе.',
      'href', '#/cash', 'count', v_cash_unchk + v_bank_noitem
    );
    v_warn := v_warn + 1;
  else
    v_checks := v_checks || jsonb_build_object(
      'id', 'bank_cash_ok', 'sev', 'ok', 'cat', 'Банк и Касса',
      'title', 'Все операции Банка и Кассы разнесены',
      'detail', 'За ' || v_month || ' нет неразнесённых платежей и непроверенных кассовых ордеров.',
      'hint', '', 'href', '#/cash', 'count', 0
    );
    v_ok := v_ok + 1;
  end if;

  if v_emp_no_inn > 0 or v_payroll_draft > 0 then
    v_checks := v_checks || jsonb_build_object(
      'id', 'payroll_4df', 'sev', 'warn', 'cat', 'Кадры и 4ДФ',
      'title', 'Кадры и отчётность 4ДФ требуют проверки',
      'detail', 'Активных сотрудников без ІПН (РНОКПП): ' || v_emp_no_inn || ' · Неутверждённых ведомостей: ' || v_payroll_draft || '.',
      'hint', 'Заполните ІПН в «Сотрудниках» (сотрудники также могут загрузить фото ІПН через «Мой кабинет») и утвердите ведомость.',
      'href', '#/staff', 'count', v_emp_no_inn + v_payroll_draft
    );
    v_warn := v_warn + 1;
  else
    v_checks := v_checks || jsonb_build_object(
      'id', 'payroll_4df_ok', 'sev', 'ok', 'cat', 'Кадры и 4ДФ',
      'title', 'Зарплата и ІПН сотрудников в порядке',
      'detail', 'У всех активных сотрудников заполнен ІПН, ведомости утверждены.',
      'hint', '', 'href', '#/payroll', 'count', 0
    );
    v_ok := v_ok + 1;
  end if;

  v_score := greatest(15, least(100, 100 - v_crit * 18 - v_warn * 7));

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'month', month, 'score', score, 'crit', crit_cnt, 'warn', warn_cnt, 'ok', ok_cnt,
    'run_at', run_at, 'run_by', run_by_name
  ) order by id desc), '[]'::jsonb)
    into v_runs
    from (select * from public.buh_audit_runs order by id desc limit 10) r;

  return jsonb_build_object(
    'month', v_month,
    'year', v_year,
    'today', v_today,
    'can_edit', v_can_edit,
    'score', v_score,
    'dps_connected_cnt', v_dps_conn_cnt,
    'dps_unread_cnt', v_dps_unread_cnt,
    'dps_global_keys', v_dps_global,
    'counts', jsonb_build_object('crit', v_crit, 'warn', v_warn, 'ok', v_ok),
    'checks', v_checks,
    'companies', v_companies,
    'runs', v_runs
  );
end $$;
