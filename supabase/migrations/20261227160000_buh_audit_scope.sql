-- BUH-AUDIT-001 (Дот, 27.12.2026): «Аудит бухгалтерии» и кабинет ДПС показывают человеку только его организации и только то, на что у него есть право.
-- Было: любое из прав бухгалтерии, банка или зарплаты открывало суммы, коды и долги всех организаций; записать сверку можно было по чужой;
--       «Не платник ПДВ» ставило признак плательщика; источник сверки задавал браузер.
-- Стало: строка, число и проверка считаются по организациям (кассам) человека и по праву именно на эту часть. Чего он не видит, то «не проверено», а не «в норме».
--       Общая оценка, запуск и история — только при полном обзоре. Права людей не меняются.
--       Раздел по-прежнему открыт ТОЛЬКО ВЛАДЕЛЬЦУ (временная защита Дота 20261227134505 и 20261227134726, 20261227143500): её держит замок app_private.buh_audit_gate().
--       Открыть людям — отдельно, ops/buh_audit_gate/open.sql, по слову Оли; закрыть — ops/buh_audit_gate/close.sql.
-- Зависит от 20261227121500, 20261227124000, 20261227124500, 20261227134000 (общий ключ ДПС), 20261227143000 (сервисы v206).

do $$ begin
  if to_regprocedure('public.buh_audit_partners(jsonb)') is null or to_regprocedure('app_private.desk_all()') is null then raise exception 'Сначала 20261227143000_audit_services_suite.sql'; end if;
end $$;
insert into app_private.fn_snapshot(tag, fn, def)
  select 'buh_audit_scope_20261227', x, pg_get_functiondef(x)
  from unnest(array['public.buh_audit_overview(jsonb)', 'public.buh_audit_run_save(jsonb)', 'public.tax_dps_check_save(jsonb)', 'public.dps_ecabinet_data(jsonb)', 'public.buh_audit_partners(jsonb)']::regprocedure[]) x
  on conflict (tag, fn) do nothing;

-- Плательщик ПДВ? true / false / null — из текста не понять, решает человек
create or replace function app_private.dps_vat_flag(p text) returns boolean language sql immutable set search_path to '' as $$
  select case
    when x = '' then null
    when x ~ '^(не|ні|нет|no|немає|нема|відсутн|отсутств)( |,|\.|$)' or x ~ '^(відсутн|отсутств|неплатник|неплательщик)' then false
    when x ~ '(не|non)[ -]*(є |являється |является |був |была? |зареєстрован[а-яіїє]* |зарегистрирован[а-я]* |(як|как) )*(платник|плательщик|vat|пдв|ндс|зареєстр|зарегистр|актив)' then false
    when x ~ 'не (був |была? |було |было )*(анул|анульов|аннул|скасов|знят|снят|виключ|исключ|припин|прекращ)' then null
    when x ~ '(анул|анульов|аннул|скасов|виключ|исключ|припинен|прекращ)' or x ~ '(знят|снят)[а-яіїє]* з|снят[а-я]* с' then false
    when x ~ '(платник|плательщик|зареєстрован|зарегистрирован|активн|активен|active)' or x ~ '^(так|да|є|yes)( |,|\.|$)' then true
  end from (select btrim(regexp_replace(lower(coalesce(p, '')), '\s+', ' ', 'g')) x) q $$;
revoke all on function app_private.dps_vat_flag(text) from public, anon, authenticated;

-- Замок раздела. Сейчас: только владелец. Открытый замок пускает дальше, к проверке прав и организаций; сам он никому ничего не даёт.
create or replace function app_private.buh_audit_gate() returns boolean language sql stable security definer set search_path to '' as $$ select app_private.is_owner() $$;
revoke all on function app_private.buh_audit_gate() from public, anon, authenticated;

-- Вкладка «Контрагенты (риски)» из v206: это весь справочник контрагентов, поэтому кроме права на аудит нужно право «Контрагенты»
create or replace function app_private.buh_partners_ok() returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.is_owner() or app_private.acc_view('ref.cps') and app_private.acc_view_any(array['acc.ledger','acc.rules','acc.reports','bank.journal']) $$;
revoke all on function app_private.buh_partners_ok() from public, anon, authenticated;

-- Подключать, обновлять и отключать ДПС (спрашивает функция dps-ecabinet от имени человека). Просмотр раздела этого не даёт:
-- нужна правка «Организаций» (там же, где токены банка). companies — по каким организациям, all — общий ключ сразу на все.
create or replace function public.dps_ecabinet_access() returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('companies', to_jsonb(case when ok then app_private.my_companies() else '{}'::uuid[] end), 'all', ok and app_private.co_all())
  from (select app_private.buh_audit_gate() and not app_private.is_director() and (app_private.is_owner()
    or app_private.acc_edit('ref.companies') and app_private.acc_view_any(array['acc.ledger','acc.rules','acc.reports','bank.journal'])) ok) q $$;
revoke all on function public.dps_ecabinet_access() from public, anon;
grant execute on function public.dps_ecabinet_access() to authenticated;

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
  v_dps_nodebt integer := 0;
  v_dps_global jsonb := '[]'::jsonb;
  v_dps_acc jsonb := public.dps_ecabinet_access();
  v_companies jsonb;
  v_checks jsonb := '[]'::jsonb;
  v_runs jsonb;
  v_crit integer := 0;
  v_warn integer := 0;
  v_ok integer := 0;
  v_score integer := 100;
  v_day_of_month integer := extract(day from v_today)::int;
  v_is_past_20 boolean;
  -- BUH-AUDIT-001: каждая часть аудита открывается своим правом и только по организациям (кассам) человека
  v_owner boolean := app_private.is_owner();
  v_bank boolean := app_private.acc_view('bank.journal');
  v_acc boolean := app_private.acc_view_any(array['acc.ledger','acc.rules','acc.reports']);
  v_dps boolean;
  v_recon boolean := app_private.acc_view('bank.recon');
  v_cash boolean := app_private.acc_view('cash.journal');
  v_sal boolean := app_private.acc_view('salary.sheet');
  v_staff boolean;
  v_co_all boolean := app_private.co_all();
  v_desk_all boolean := app_private.desk_all();
  v_taxes text[] := app_private.my_tax_ids();
  v_miss text[] := '{}';
  v_full boolean;
  v_own text := '';
begin
  if not app_private.buh_audit_gate() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if not (app_private.is_owner() or app_private.acc_view_any(array['acc.ledger','acc.rules','acc.reports','bank.journal','salary.sheet'])) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  v_dps := v_acc or v_bank;
  v_staff := v_sal or app_private.acc_view('ref.staff');
  if not v_co_all then v_miss := v_miss || 'companies'::text; v_own := ' Только по вашим организациям.'; end if;
  if not v_acc then v_miss := v_miss || 'acc'::text; end if;
  if not v_bank then v_miss := v_miss || 'bank'::text; end if;
  -- акт без нашей организации в справочнике виден только владельцу: для остальных сверки тогда неполные
  if not v_recon or (not v_owner and exists (select 1 from public.reconciliation_acts a where not a.agreed and abs(coalesce(a.diff_kop, 0)) > 100
      and not exists (select 1 from public.bank_companies c where c.tax_id = a.company_code))) then v_miss := v_miss || 'recon'::text; end if;
  if not v_cash then v_miss := v_miss || 'cash'::text; elsif not v_desk_all then v_miss := v_miss || 'desks'::text; end if;
  if not v_sal then v_miss := v_miss || 'salary'::text; end if;
  v_full := cardinality(v_miss) = 0;

  if v_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    v_month := to_char(v_today, 'YYYY-MM');
  end if;
  v_mstart := (v_month || '-01')::date;
  v_mend := (v_mstart + interval '1 month' - interval '1 day')::date;
  v_year := extract(year from v_mstart)::int;
  v_is_past_20 := (v_mend < v_today) or (to_char(v_today, 'YYYY-MM') = v_month and v_day_of_month >= 20);
  v_can_edit := (app_private.is_owner() or app_private.acc_edit('acc.rules') or app_private.acc_edit('bank.journal')) and not app_private.is_director();

  if v_bank then v_limits := app_private.app_tax_limits__raw(v_year)::jsonb; end if;
  if v_acc and v_co_all then v_gl := app_private.gl_seq_status(); end if;   -- последовательность одна на всю фирму

  -- общий ключ ДПС проверяет сразу все организации: его состояние видит тот, кому открыты все
  if v_dps and v_co_all then
    select coalesce(jsonb_agg(jsonb_build_object(
      'provider', g.provider,
      'status', g.status,
      'last_error', case when app_private.acc_view('data.free_text') then g.last_error end,
      'synced_count', g.synced_count,
      'connected_at', g.connected_at,
      'connected_by', g.connected_by_name,
      'last_sync_at', g.last_sync_at
    ) order by g.provider), '[]'::jsonb)
    into v_dps_global
    from app_private.dps_global_keys g;
  end if;

  select count(*)::int, round(coalesce(sum(abs(diff_kop)) / 100.0, 0), 2)
    into v_recon_cnt, v_recon_sum
    from public.reconciliation_acts
    where v_recon and (v_owner or company_code = any (v_taxes)) and not agreed and abs(coalesce(diff_kop, 0)) > 100;

  select count(*)::int into v_token_bad
    from public.bank_companies
    where v_bank and (v_owner or tax_id = any (v_taxes)) and active and coalesce(token_status, '') <> 'работает';

  select count(*)::int into v_cash_unchk
    from public.cash_ops
    where v_cash and app_private.cash_ok(desk_id, company_id) and cancelled_at is null and checked_at is null
      and (op_at at time zone 'Europe/Kyiv')::date between v_mstart and v_mend;

  select count(*)::int into v_bank_noitem
    from public.bank_transactions t
    left join public.bank_tx_items ti on ti.tx_id = t.id
    where v_bank and (v_owner or t.owner_tax_id = any (v_taxes)) and ti.tx_id is null
      and t.source_dat_od ~ '^[0-9]{2}\.[0-9]{2}\.[0-9]{4}$'
      and to_date(t.source_dat_od, 'DD.MM.YYYY') between v_mstart and v_mend;

  select count(*)::int into v_payroll_draft
    from public.payroll_sheets
    where v_sal and v_co_all and status <> 'approved'   -- ведомость одна на всю фирму
      and month in (v_mstart, (v_mstart - interval '1 month')::date);

  select count(*)::int into v_emp_no_inn
    from public.employees
    where v_staff and app_private.emp_ok(id) and fired_on is null and coalesce(btrim(tax_id), '') = '';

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
    where v_bank and (v_owner or owner_tax_id = any (v_taxes)) and day between v_mstart and v_mend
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
    where v_bank and (v_owner or owner_tax_id = any (v_taxes)) and direction = 'D'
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
      case when v_bank then c.token_status end as token_status,
      case when v_bank then c.last_success_at end as last_success_at,
      case when v_bank then coalesce(l.year_inc, 0) end as year_inc,
      l.limit_uah,
      l.limit_pct,
      case when v_bank then coalesce(mi.inc_uah, 0) end as month_inc,
      case when v_bank then coalesce(mt.ep_sum, 0) end as ep_sum,
      mt.ep_dt,
      case when v_bank then coalesce(mt.vz_sum, 0) end as vz_sum,
      mt.vz_dt,
      case when v_bank then coalesce(mt.esv_sum, 0) end as esv_sum,
      mt.esv_dt,
      case when v_bank then coalesce(mt.pdfo_sum, 0) end as pdfo_sum,
      case when v_bank then coalesce(mt.pdv_sum, 0) end as pdv_sum,
      case when v_bank then coalesce(mt.total_tax, 0) end as total_tax,
      case when v_bank then coalesce(mt.tax_cnt, 0) end as tax_cnt,
      d.source as dps_source,
      case when d.source in ('dps_open', 'youscore') and coalesce(d.tax_debt_uah, 0) = 0 then null else d.tax_debt_uah end as dps_debt,   -- открытые реестры ДПС о долге не говорят: это «не проверено», а не 0
      d.ep_status as dps_ep_status,
      d.vat_status as dps_vat_status,
      d.rro_status as dps_rro_status,
      case when app_private.acc_view('data.free_text') then d.note end as dps_note,
      d.checked_at as dps_checked_at,
      d.checked_by_name as dps_checked_by,
      (dt.company_id is not null) as dps_connected,
      dt.status as dps_conn_status,
      case when app_private.acc_view('data.free_text') then dt.last_error end as dps_conn_error,
      dt.last_sync_at as dps_sync_at,
      coalesce(iu.unread_cnt, 0) as dps_unread
    from public.bank_companies c
    left join lim_rows l on l.id = c.id
    left join m_inc mi on mi.tax_id = c.tax_id
    left join m_tax mt on mt.tax_id = c.tax_id
    left join public.tax_dps_checks d on d.company_id = c.id
    left join app_private.dps_ecabinet_tokens dt on dt.company_id = c.id
    left join inc_unread iu on iu.company_id = c.id
    where c.tax_id <> '00000000' and v_dps and app_private.co_ok(c.id)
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
    coalesce(sum(dps_unread), 0)::int,
    count(*) filter (where active and dps_checked_at is not null and dps_debt is null)::int
  into v_companies, v_fop_over100, v_fop_over85, v_fop_no_ep, v_fop_no_vz, v_dps_debt_cnt, v_dps_debt_sum, v_dps_stale, v_dps_conn_cnt, v_dps_unread_cnt, v_dps_nodebt
  from comp;

  if not v_bank then
    v_checks := v_checks || jsonb_build_object(
      'id', 'fop_limit_na', 'sev', 'na', 'cat', 'Налоги и лимиты',
      'title', 'Годовые лимиты ФОП: не проверено',
      'detail', 'У вас нет права «Банк: выписки и платежи», поэтому эта часть не проверялась.',
      'hint', '', 'href', '', 'count', 0
    );
  elsif v_fop_over100 > 0 then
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
      'title', case when v_co_all then 'Годовые лимиты всех ФОП в норме' else 'Годовые лимиты ваших ФОП в норме' end,
      'detail', 'Ни один ФОП не превысил 85% годового лимита за ' || v_year || ' год.' || v_own,
      'hint', '', 'href', '#/buhaudit/taxes', 'count', 0
    );
    v_ok := v_ok + 1;
  end if;

  if not v_bank then
    v_checks := v_checks || jsonb_build_object(
      'id', 'fop_tax_na', 'sev', 'na', 'cat', 'Налоги и лимиты',
      'title', 'Оплата ЄП и ВЗ: не проверено',
      'detail', 'У вас нет права «Банк: выписки и платежи», поэтому эта часть не проверялась.',
      'hint', '', 'href', '', 'count', 0
    );
  elsif v_is_past_20 and (v_fop_no_ep > 0 or v_fop_no_vz > 0) then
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
      'detail', 'Все активные ФОП имеют оплаты в Казначейство (МФО 899998) или срок до 20-го числа ещё не наступил.' || v_own,
      'hint', '', 'href', '#/buhaudit/taxes', 'count', 0
    );
    v_ok := v_ok + 1;
  end if;

  if not v_dps then
    v_checks := v_checks || jsonb_build_object(
      'id', 'dps_na', 'sev', 'na', 'cat', 'Налоговая (ДПС)',
      'title', 'Налоговая: не проверено',
      'detail', 'У вас нет прав на бухгалтерию и банк, поэтому эта часть не проверялась.',
      'hint', '', 'href', '', 'count', 0
    );
  elsif v_dps_debt_cnt > 0 then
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
      'hint', case when (v_dps_acc->>'all')::boolean then 'Откройте вкладку «Налоговая (ДПС)» и подключите 1 общий ключ сразу на все компании (бесплатный токен ДПС или OpenDataBot).' else 'Попросите владельца обновить проверку в налоговой.' end,
      'href', '#/buhaudit/dps', 'count', v_dps_stale
    );
    v_warn := v_warn + 1;
  elsif v_dps_nodebt > 0 then
    v_checks := v_checks || jsonb_build_object(
      'id', 'dps_debt_na', 'sev', 'na', 'cat', 'Налоговая (ДПС)',
      'title', 'Налоговый долг: не проверено (' || v_dps_nodebt || ' компаний)',
      'detail', 'Регистрация и ПДВ сверены, но бесплатный токен открытых реестров ДПС не сообщает о долге.' || v_own,
      'hint', '', 'href', '#/buhaudit/dps', 'count', v_dps_nodebt
    );
  else
    v_checks := v_checks || jsonb_build_object(
      'id', 'dps_ok', 'sev', 'ok', 'cat', 'Налоговая (ДПС)',
      'title', case when v_co_all then 'Все организации сверены с ДПС, долгов нет' else 'Ваши организации сверены с ДПС, долгов нет' end,
      'detail', 'Сверка по ' || case when v_co_all then 'всем активным' else 'вашим' end || ' компаниям актуальна. Налоговых долгов и непрочитанных писем нет.',
      'hint', '', 'href', '#/buhaudit/dps', 'count', 0
    );
    v_ok := v_ok + 1;
  end if;

  if not (v_acc and v_co_all) then
    v_checks := v_checks || jsonb_build_object(
      'id', 'gl_seq_na', 'sev', 'na', 'cat', 'Проводки и 1С',
      'title', 'Последовательность проводок: не проверено',
      'detail', case when v_acc then 'Последовательность одна на все организации, а вам открыты не все.' else 'У вас нет прав на бухгалтерию, поэтому эта часть не проверялась.' end,
      'hint', '', 'href', '', 'count', 0
    );
  elsif coalesce(v_gl->>'broken_from', '') <> '' then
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

  if not v_recon then
    v_checks := v_checks || jsonb_build_object(
      'id', 'recon_na', 'sev', 'na', 'cat', 'Сверки и расчёты',
      'title', 'Акты сверок: не проверено',
      'detail', 'У вас нет права «Акты сверок», поэтому эта часть не проверялась.',
      'hint', '', 'href', '', 'count', 0
    );
  elsif v_recon_cnt > 0 then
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
      'detail', 'Все активные акты сверок согласованы или без расхождений.' || v_own,
      'hint', '', 'href', '#/reconcile', 'count', 0
    );
    v_ok := v_ok + 1;
  end if;

  if not v_bank then
    v_checks := v_checks || jsonb_build_object(
      'id', 'bank_tokens_na', 'sev', 'na', 'cat', 'Банк и Касса',
      'title', 'Загрузка выписок: не проверено',
      'detail', 'У вас нет права «Банк: выписки и платежи», поэтому эта часть не проверялась.',
      'hint', '', 'href', '', 'count', 0
    );
  elsif v_token_bad > 0 then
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
      'detail', 'Выписки по всем активным ФОП и ТОВ загружаются стабильно.' || v_own,
      'hint', '', 'href', '#/companies', 'count', 0
    );
    v_ok := v_ok + 1;
  end if;

  if v_cash_unchk > 0 or v_bank_noitem > 0 then
    v_checks := v_checks || jsonb_build_object(
      'id', 'bank_cash_unclassified', 'sev', 'warn', 'cat', 'Банк и Касса',
      'title', 'Неразнесённые операции за ' || v_month,
      'detail', 'Банк без статьи: ' || case when v_bank then v_bank_noitem::text else 'нет доступа' end || ' · Касса без проверки: ' || case when v_cash then v_cash_unchk::text else 'нет доступа' end || '.' || v_own,
      'hint', 'Проверьте правила авторазнесения статей в Банке и отметьте проверенные ордера в Кассе.',
      'href', '#/cash', 'count', v_cash_unchk + v_bank_noitem
    );
    v_warn := v_warn + 1;
  elsif not (v_bank and v_cash) then
    v_checks := v_checks || jsonb_build_object(
      'id', 'bank_cash_na', 'sev', 'na', 'cat', 'Банк и Касса',
      'title', 'Разнесение банка и кассы: проверено не всё',
      'detail', 'Банк: ' || case when v_bank then 'неразнесённых нет' else 'нет доступа' end || ' · Касса: ' || case when v_cash then 'непроверенных нет' else 'нет доступа' end || '.' || v_own,
      'hint', '', 'href', '', 'count', 0
    );
  else
    v_checks := v_checks || jsonb_build_object(
      'id', 'bank_cash_ok', 'sev', 'ok', 'cat', 'Банк и Касса',
      'title', 'Все операции Банка и Кассы разнесены',
      'detail', 'За ' || v_month || ' нет неразнесённых платежей и непроверенных кассовых ордеров.' || case when v_desk_all then '' else ' Только по вашим кассам.' end || v_own,
      'hint', '', 'href', '#/cash', 'count', 0
    );
    v_ok := v_ok + 1;
  end if;

  if v_emp_no_inn > 0 or v_payroll_draft > 0 then
    v_checks := v_checks || jsonb_build_object(
      'id', 'payroll_4df', 'sev', 'warn', 'cat', 'Кадры и 4ДФ',
      'title', 'Кадры и отчётность 4ДФ требуют проверки',
      'detail', 'Активных сотрудников без ІПН (РНОКПП): ' || case when v_staff then v_emp_no_inn::text else 'нет доступа' end || ' · Неутверждённых ведомостей: ' || case when not v_sal then 'нет доступа' when not v_co_all then 'не проверено, ведомость общая' else v_payroll_draft::text end || '.' || v_own,
      'hint', 'Заполните ІПН в «Сотрудниках» (сотрудники также могут загрузить фото ІПН через «Мой кабинет») и утвердите ведомость.',
      'href', '#/staff', 'count', v_emp_no_inn + v_payroll_draft
    );
    v_warn := v_warn + 1;
  elsif not (v_sal and v_co_all) then
    v_checks := v_checks || jsonb_build_object(
      'id', 'payroll_4df_na', 'sev', 'na', 'cat', 'Кадры и 4ДФ',
      'title', 'Кадры и ведомости: проверено не всё',
      'detail', case when v_staff then 'ІПН заполнен у всех, кого вы видите. ' else '' end || case when v_sal then 'Ведомость одна на все организации, а вам открыты не все: она не проверялась.' else 'У вас нет права «Зарплата: табель и ведомость», ведомости не проверялись.' end || v_own,
      'hint', '', 'href', '', 'count', 0
    );
  else
    v_checks := v_checks || jsonb_build_object(
      'id', 'payroll_4df_ok', 'sev', 'ok', 'cat', 'Кадры и 4ДФ',
      'title', 'Зарплата и ІПН сотрудников в порядке',
      'detail', 'У всех активных сотрудников заполнен ІПН, ведомости утверждены.' || v_own,
      'hint', '', 'href', '#/payroll', 'count', 0
    );
    v_ok := v_ok + 1;
  end if;

  -- Общая оценка и история запусков — только когда человек видит всё, что в них сложено
  v_score := case when v_full then greatest(15, least(100, 100 - v_crit * 18 - v_warn * 7)) end;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'month', month, 'score', score, 'crit', crit_cnt, 'warn', warn_cnt, 'ok', ok_cnt,
    'run_at', run_at, 'run_by', run_by_name
  ) order by id desc), '[]'::jsonb)
    into v_runs
    from (select * from public.buh_audit_runs where v_full order by id desc limit 10) r;

  return jsonb_build_object(
    'month', v_month,
    'year', v_year,
    'today', v_today,
    'can_edit', v_can_edit,
    'can_vat', app_private.can_tax_group(),
    'can_dps', jsonb_array_length(v_dps_acc->'companies') > 0,
    'can_dps_all', (v_dps_acc->>'all')::boolean,
    'can_partners', app_private.buh_partners_ok(),
    'can_run', v_full and (v_owner or v_acc) and not app_private.is_director(),
    'full', v_full,
    'missing', to_jsonb(v_miss),
    'score', v_score,
    'dps_connected_cnt', v_dps_conn_cnt,
    'dps_unread_cnt', v_dps_unread_cnt,
    'dps_global_keys', v_dps_global,
    'counts', jsonb_build_object('crit', v_crit, 'warn', v_warn, 'ok', v_ok, 'na', (select count(*) from jsonb_array_elements(v_checks) z where z->>'sev' = 'na')),
    'checks', v_checks,
    'companies', v_companies,
    'runs', v_runs
  );
end $$;

create or replace function public.buh_audit_run_save(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_res jsonb;
  v_uname text;
  v_id bigint;
begin
  if not app_private.buh_audit_gate() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if not (app_private.is_owner() or app_private.acc_view_any(array['acc.ledger','acc.rules','acc.reports'])) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if app_private.is_director() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  v_res := public.buh_audit_overview(p);
  if not coalesce((v_res->>'full')::boolean, false) then   -- неполный аудит общей оценкой не становится
    raise exception using errcode = '42501', message = 'audit_partial';
  end if;
  select full_name into v_uname from public.app_users where user_id = auth.uid();
  insert into public.buh_audit_runs (month, score, crit_cnt, warn_cnt, ok_cnt, summary, run_by, run_by_name)
  values (
    v_res->>'month',
    (v_res->>'score')::int,
    (v_res->'counts'->>'crit')::int,
    (v_res->'counts'->>'warn')::int,
    (v_res->'counts'->>'ok')::int,
    jsonb_build_object('counts', v_res->'counts'),
    auth.uid(),
    coalesce(v_uname, 'Аудитор')
  ) returning id into v_id;

  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, new_data, note)
  values (
    auth.uid(), coalesce(v_uname, 'Аудитор'), 'accounting', 'buh_audit_runs', v_id::text, 'insert',
    jsonb_build_object('month', v_res->>'month', 'score', v_res->>'score', 'counts', v_res->'counts'),
    'Запущен аудит бухгалтерии: индекс ' || (v_res->>'score') || '%'
  );

  return public.buh_audit_overview(p);
end $$;

create or replace function public.tax_dps_check_save(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cid uuid := (p->>'company_id')::uuid;
  v_tax_id text;
  v_cname text;
  v_uname text;
  v_debt numeric := greatest(coalesce((p->>'tax_debt_uah')::numeric, 0), 0);
  v_ep text := left(btrim(coalesce(p->>'ep_status', '')), 120);
  v_vat text := left(btrim(coalesce(p->>'vat_status', '')), 120);
  v_rro text := left(btrim(coalesce(p->>'rro_status', '')), 120);
  v_note text := left(btrim(coalesce(p->>'note', '')), 500);
begin
  if not ((app_private.is_owner() or app_private.acc_edit('acc.rules') or app_private.acc_edit('bank.journal')) and not app_private.is_director()) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if not app_private.co_ok(v_cid) then   -- чужая и несуществующая организация отвечают одинаково
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if v_debt = 'NaN'::numeric or v_debt = 'Infinity'::numeric then
    raise exception using errcode = '22023', message = 'bad_debt';
  end if;
  select tax_id, name into v_tax_id, v_cname from public.bank_companies where id = v_cid;
  if v_tax_id is null then
    raise exception using errcode = '22023', message = 'bad_company';
  end if;
  select full_name into v_uname from public.app_users where user_id = auth.uid();

  insert into public.tax_dps_checks (company_id, tax_id, source, tax_debt_uah, ep_status, vat_status, rro_status, note, checked_at, checked_by, checked_by_name)
  values (v_cid, v_tax_id, 'manual', v_debt, v_ep, v_vat, v_rro, v_note, now(), auth.uid(), coalesce(v_uname, 'Бухгалтер'))
  on conflict (company_id) do update set
    source = excluded.source,
    tax_debt_uah = excluded.tax_debt_uah,
    ep_status = excluded.ep_status,
    vat_status = excluded.vat_status,
    rro_status = excluded.rro_status,
    note = excluded.note,
    checked_at = now(),
    checked_by = auth.uid(),
    checked_by_name = excluded.checked_by_name;

  -- Признак ПДВ у организации меняет тот, кому открыта правка «Организаций»; непонятный ответ признак не трогает
  if app_private.can_tax_group() and app_private.dps_vat_flag(v_vat) is not null then
    update public.bank_companies set vat_payer = app_private.dps_vat_flag(v_vat)
      where id = v_cid and vat_payer is distinct from app_private.dps_vat_flag(v_vat);
  end if;

  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, new_data, note)
  values (
    auth.uid(), coalesce(v_uname, 'Бухгалтер'), 'accounting', 'tax_dps_checks', v_tax_id, 'update',
    jsonb_build_object('company', v_cname, 'tax_debt_uah', v_debt, 'ep_status', v_ep, 'vat_status', v_vat, 'rro_status', v_rro),
    'Сверка с ДПС: ' || v_cname || ' (долг: ' || v_debt || ' ₴)'
  );

  return jsonb_build_object('ok', true);
end $$;

create or replace function public.dps_ecabinet_data(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_cid uuid := nullif(btrim(coalesce(p->>'company_id', '')), '')::uuid;
  v_year integer := coalesce(nullif(btrim(coalesce(p->>'year', '')), '')::int, extract(year from (now() at time zone 'Europe/Kyiv'))::int);
  v_tok jsonb;
  v_card jsonb;
  v_budget jsonb;
  v_reports jsonb;
  v_incoming jsonb;
  v_conn_list jsonb;
begin
  if not app_private.buh_audit_gate() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if not (app_private.is_owner() or app_private.acc_view_any(array['acc.ledger','acc.rules','acc.reports','bank.journal'])) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  if v_cid is not null and not app_private.co_ok(v_cid) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'company_id', t.company_id,
    'tax_id', t.tax_id,
    'status', t.status,
    'last_error', case when app_private.acc_view('data.free_text') then t.last_error end,
    'connected_at', t.connected_at,
    'connected_by', t.connected_by_name,
    'last_sync_at', t.last_sync_at
  )), '[]'::jsonb)
  into v_conn_list
  from app_private.dps_ecabinet_tokens t
  where app_private.co_ok(t.company_id);

  if v_cid is null then
    return jsonb_build_object('connections', v_conn_list);
  end if;

  select jsonb_build_object(
    'connected', true,
    'status', t.status,
    'last_error', case when app_private.acc_view('data.free_text') then t.last_error end,
    'connected_at', t.connected_at,
    'connected_by', t.connected_by_name,
    'last_sync_at', t.last_sync_at
  ) into v_tok
  from app_private.dps_ecabinet_tokens t
  where t.company_id = v_cid;

  select jsonb_build_object(
    'ep_text', c.ep_text, 'vat_text', c.vat_text, 'rro_text', c.rro_text, 'esv_text', c.esv_text,
    'bank_accounts_cnt', c.bank_accounts_cnt, 'synced_at', c.synced_at
  ) into v_card
  from public.dps_payer_cards c
  where c.company_id = v_cid;

  select coalesce(jsonb_agg(jsonb_build_object(
    'idpmnt', b.idpmnt, 'name_plt', b.name_plt, 'plat1', b.plat1, 'name_sti', b.name_sti,
    'budget_iban', case when app_private.see_iban() then b.budget_iban else app_private.mask_acc_label(b.budget_iban) end, 'narah', b.narah, 'splbd', b.splbd, 'nedoim', b.nedoim,
    'penia', b.penia, 'perepl', b.perepl, 'debt_all', b.debt_all, 'synced_at', b.synced_at
  ) order by (case when b.nedoim > 0 or b.penia > 0 then 0 else 1 end), b.nedoim desc, b.name_plt), '[]'::jsonb)
  into v_budget
  from public.dps_budget_accounts b
  where b.company_id = v_cid and b.year = v_year;

  select coalesce(jsonb_agg(jsonb_build_object(
    'cod_regdoc', r.cod_regdoc, 'doc_code', r.doc_code, 'doc_name', r.doc_name,
    'period', r.period, 'dget', r.dget, 'nreg', r.nreg, 'flag_name', r.flag_name
  ) order by r.dget desc, r.cod_regdoc desc), '[]'::jsonb)
  into v_reports
  from (select * from public.dps_reports where company_id = v_cid order by dget desc, cod_regdoc desc limit 30) r;

  select coalesce(jsonb_agg(jsonb_build_object(
    'doc_id', i.doc_id, 'cdoc', i.cdoc, 'name', case when app_private.acc_view('data.free_text') then i.name end, 'date_in', i.date_in,
    'is_read', i.is_read, 'status', i.status
  ) order by i.date_in desc, i.doc_id desc), '[]'::jsonb)
  into v_incoming
  from (select * from public.dps_incoming where company_id = v_cid order by date_in desc, doc_id desc limit 25) i;

  return jsonb_build_object(
    'connection', coalesce(v_tok, jsonb_build_object('connected', false)),
    'card', v_card,
    'budget', v_budget,
    'reports', v_reports,
    'incoming', v_incoming,
    'connections', v_conn_list
  );
end $$;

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
  -- «Контрагенты (риски)»: замок раздела, право на аудит и право «Контрагенты». Проверять по общему ключу — dps_ecabinet_access().all
  if not (app_private.buh_audit_gate() and app_private.buh_partners_ok()) then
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

notify pgrst, 'reload schema';
