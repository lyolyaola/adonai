-- EXPDOC-001: Универсальный расходный документ (одновременно Кредит = РКО из кассы + Дебет = Затраты/Товары/Поставщики/Оборудование+Амортизация/Физлица).
begin;

-- 1. Шапка универсального расходного документа
create table if not exists public.expense_docs (
  id bigint generated always as identity primary key,
  doc_no text not null default '',
  doc_at timestamptz not null default now(),
  doc_day date not null default (now() at time zone 'Europe/Kyiv')::date,
  org_name text not null default '',
  default_dept text not null default '',
  default_warehouse text not null default '',
  default_project text not null default '',
  comment text not null default '',
  status text not null default 'posted' check (status in ('draft', 'posted', 'cancelled')),
  rko_lines jsonb not null default '[]'::jsonb,
  cost_lines jsonb not null default '[]'::jsonb,
  goods_lines jsonb not null default '[]'::jsonb,
  supplier_lines jsonb not null default '[]'::jsonb,
  asset_lines jsonb not null default '[]'::jsonb,
  person_lines jsonb not null default '[]'::jsonb,
  rko_total numeric(14,2) not null default 0,
  cost_total numeric(14,2) not null default 0,
  goods_total numeric(14,2) not null default 0,
  supplier_total numeric(14,2) not null default 0,
  asset_total numeric(14,2) not null default 0,
  person_total numeric(14,2) not null default 0,
  debit_total numeric(14,2) not null default 0,
  diff_total numeric(14,2) not null default 0,
  created_by uuid,
  created_by_name text not null default '',
  updated_by uuid,
  updated_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancelled_by_name text not null default ''
);
create index if not exists expense_docs_day_idx on public.expense_docs (doc_day desc, id desc);
alter table public.expense_docs enable row level security;
revoke all on public.expense_docs from public, anon, authenticated;

-- 2. Реестр оборудования и расчёта амортизации
create table if not exists public.fixed_assets (
  id bigint generated always as identity primary key,
  expense_doc_id bigint references public.expense_docs(id) on delete set null,
  name text not null,
  dept text not null default '',
  project text not null default '',
  initial_cost numeric(14,2) not null default 0 check (initial_cost >= 0),
  useful_months int not null default 36 check (useful_months >= 1 and useful_months <= 600),
  monthly_depr numeric(14,2) not null default 0,
  start_date date not null default (now() at time zone 'Europe/Kyiv')::date,
  start_mode text not null default 'next_month' check (start_mode in ('same_month', 'next_month')),
  note text not null default '',
  active boolean not null default true,
  created_by uuid,
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists fixed_assets_active_idx on public.fixed_assets (active, start_date desc, id desc);
alter table public.fixed_assets enable row level security;
revoke all on public.fixed_assets from public, anon, authenticated;

-- 3. Права доступа
create or replace function app_private.expdoc_can_view() returns boolean
language sql stable security definer set search_path to '' as $$
  select app_private.is_owner()
      or app_private.is_boss()
      or app_private.has_section('cash')
      or app_private.has_section('reports')
      or app_private.has_section('payments')
$$;

create or replace function app_private.expdoc_can_edit() returns boolean
language sql stable security definer set search_path to '' as $$
  select app_private.is_owner()
      or app_private.is_boss()
      or (not app_private.is_director() and (
           app_private.has_section('cash')
        or app_private.has_section('payments')
      ))
$$;

-- 4. Справочники из 1С и активные кассы (быстро, без гигантских 3500-строчных таблиц)
create or replace function public.expense_doc_refs() returns jsonb
language plpgsql stable security definer set search_path to '' as $$
begin
  perform app_private.sec_gate();
  if not app_private.expdoc_can_view() then raise exception 'not_allowed' using errcode = '42501'; end if;

  return jsonb_build_object(
    'can_edit', app_private.expdoc_can_edit(),
    'desks', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name) from public.cash_desks where active), '[]'::jsonb),
    'orgs', coalesce((select jsonb_agg(n order by n) from (select distinct btrim(data ->> 'Наименование') as n from public.onec_raw where kind = 'cat' and not removed and meta = 'Справочник.Организации' and nullif(btrim(data ->> 'Наименование'), '') is not null) q), '[]'::jsonb),
    'depts', coalesce((select jsonb_agg(n order by n) from (select distinct btrim(data ->> 'Наименование') as n from public.onec_raw where kind = 'cat' and not removed and meta = 'Справочник.Подразделения' and nullif(btrim(data ->> 'Наименование'), '') is not null) q), '[]'::jsonb),
    'cost_items', coalesce((select jsonb_agg(n order by n) from (select distinct btrim(data ->> 'Наименование') as n from public.onec_raw where kind = 'cat' and not removed and meta = 'Справочник.СтатьиЗатрат' and nullif(btrim(data ->> 'Наименование'), '') is not null) q), '[]'::jsonb),
    'nom_groups', coalesce((select jsonb_agg(n order by n) from (select distinct btrim(data ->> 'Наименование') as n from public.onec_raw where kind = 'cat' and not removed and meta = 'Справочник.НоменклатурныеГруппы' and nullif(btrim(data ->> 'Наименование'), '') is not null) q), '[]'::jsonb),
    'projects', coalesce((select jsonb_agg(n order by n) from (select distinct btrim(data ->> 'Наименование') as n from public.onec_raw where kind = 'cat' and not removed and meta = 'Справочник.Проекты' and nullif(btrim(data ->> 'Наименование'), '') is not null) q), '[]'::jsonb),
    'warehouses', coalesce((select jsonb_agg(n order by n) from (select distinct btrim(data ->> 'Наименование') as n from public.onec_raw where kind = 'cat' and not removed and meta = 'Справочник.Склады' and nullif(btrim(data ->> 'Наименование'), '') is not null) q), '[]'::jsonb),
    'assets_1c', coalesce((select jsonb_agg(n order by n) from (select distinct btrim(data ->> 'Наименование') as n from public.onec_raw where kind = 'cat' and not removed and meta = 'Справочник.ОсновныеСредства' and nullif(btrim(data ->> 'Наименование'), '') is not null) q), '[]'::jsonb),
    'persons', coalesce((select jsonb_agg(n order by n) from (select distinct btrim(data ->> 'Наименование') as n from public.onec_raw where kind = 'cat' and not removed and meta = 'Справочник.ФизическиеЛица' and nullif(btrim(data ->> 'Наименование'), '') is not null) q), '[]'::jsonb),
    'routes', coalesce((select jsonb_agg(n order by n) from (select distinct btrim(name) as n from public.fleet_routes where nullif(btrim(name), '') is not null) q), '[]'::jsonb)
  );
end $$;

-- 5. Быстрый поиск по большим справочникам (Контрагенты и Номенклатура)
create or replace function public.expense_doc_search(p jsonb) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare
  v_kind text := coalesce(p ->> 'kind', 'cp');
  v_q text := btrim(coalesce(p ->> 'q', ''));
  v_meta text := case when v_kind = 'item' then 'Справочник.Номенклатура' else 'Справочник.Контрагенты' end;
begin
  perform app_private.sec_gate();
  if not app_private.expdoc_can_view() then raise exception 'not_allowed' using errcode = '42501'; end if;
  if length(v_q) < 2 then return '[]'::jsonb; end if;

  return coalesce((
    select jsonb_agg(n order by n)
    from (
      select distinct btrim(data ->> 'Наименование') as n
      from public.onec_raw
      where kind = 'cat' and not removed and meta = v_meta
        and (data ->> 'Наименование') ilike ('%' || v_q || '%')
      limit 30
    ) q
  ), '[]'::jsonb);
end $$;

-- 6. Список расходных документов за месяц
create or replace function public.expense_docs_list(p jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare
  v_mon date := date_trunc('month', coalesce(nullif(p ->> 'month', '')::date, (now() at time zone 'Europe/Kyiv')::date))::date;
  v_next date := (v_mon + interval '1 month')::date;
  v_all boolean := coalesce((p ->> 'all')::boolean, false);
begin
  perform app_private.sec_gate();
  if not app_private.expdoc_can_view() then raise exception 'not_allowed' using errcode = '42501'; end if;

  return jsonb_build_object(
    'month', v_mon,
    'can_edit', app_private.expdoc_can_edit(),
    'totals', (
      select jsonb_build_object(
        'count', count(*)::int,
        'rko_total', coalesce(sum(rko_total), 0),
        'debit_total', coalesce(sum(debit_total), 0),
        'cost_total', coalesce(sum(cost_total), 0),
        'goods_total', coalesce(sum(goods_total), 0),
        'supplier_total', coalesce(sum(supplier_total), 0),
        'asset_total', coalesce(sum(asset_total), 0),
        'person_total', coalesce(sum(person_total), 0)
      )
      from public.expense_docs
      where status = 'posted' and (v_all or (doc_day >= v_mon and doc_day < v_next))
    ),
    'docs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id, 'doc_no', doc_no, 'doc_day', doc_day, 'doc_at', doc_at,
        'org_name', org_name, 'default_dept', default_dept, 'default_project', default_project,
        'comment', comment, 'status', status,
        'rko_cnt', jsonb_array_length(rko_lines),
        'cost_cnt', jsonb_array_length(cost_lines),
        'goods_cnt', jsonb_array_length(goods_lines),
        'supplier_cnt', jsonb_array_length(supplier_lines),
        'asset_cnt', jsonb_array_length(asset_lines),
        'person_cnt', jsonb_array_length(person_lines),
        'rko_total', rko_total, 'debit_total', debit_total, 'diff_total', diff_total,
        'created_by_name', created_by_name, 'updated_at', updated_at
      ) order by doc_day desc, id desc)
      from public.expense_docs
      where v_all or (doc_day >= v_mon and doc_day < v_next)
    ), '[]'::jsonb)
  );
end $$;

-- 7. Загрузка одного документа для просмотра / редактирования
create or replace function public.expense_doc_get(p jsonb) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare
  v_id bigint := nullif(p ->> 'id', '')::bigint;
  v_d public.expense_docs;
begin
  perform app_private.sec_gate();
  if not app_private.expdoc_can_view() then raise exception 'not_allowed' using errcode = '42501'; end if;
  if v_id is null then return null; end if;
  select * into v_d from public.expense_docs where id = v_id;
  if v_d.id is null then return null; end if;
  return to_jsonb(v_d);
end $$;

-- 8. Сохранение / проведение универсального расходного документа (одновременно создаёт РКО в Кассе и ОС в реестре амортизации!)
create or replace function public.expense_doc_save(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  v_uid uuid := auth.uid();
  v_id bigint := nullif(p ->> 'id', '')::bigint;
  v_day date := coalesce(nullif(p ->> 'doc_day', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  v_status text := case when (p ->> 'status') = 'draft' then 'draft' else 'posted' end;
  v_org text := left(btrim(coalesce(p ->> 'org_name', '')), 160);
  v_dept text := left(btrim(coalesce(p ->> 'default_dept', '')), 160);
  v_wh text := left(btrim(coalesce(p ->> 'default_warehouse', '')), 160);
  v_proj text := left(btrim(coalesce(p ->> 'default_project', '')), 160);
  v_comm text := left(btrim(coalesce(p ->> 'comment', '')), 400);
  v_who text;
  v_prev public.expense_docs;
  v_rko jsonb := '[]'::jsonb;
  v_cost jsonb := '[]'::jsonb;
  v_goods jsonb := '[]'::jsonb;
  v_sup jsonb := '[]'::jsonb;
  v_assets jsonb := '[]'::jsonb;
  v_pers jsonb := '[]'::jsonb;
  v_rko_sum numeric(14,2) := 0;
  v_cost_sum numeric(14,2) := 0;
  v_goods_sum numeric(14,2) := 0;
  v_sup_sum numeric(14,2) := 0;
  v_asset_sum numeric(14,2) := 0;
  v_pers_sum numeric(14,2) := 0;
  v_debit_sum numeric(14,2) := 0;
  v_doc public.expense_docs;
  v_rko_final jsonb := '[]'::jsonb;
  v_assets_final jsonb := '[]'::jsonb;
  v_line jsonb;
  v_desk_id uuid;
  v_desk_name text;
  v_amt numeric(14,2);
  v_op_id bigint;
  v_op_kind text;
  v_purpose text;
  v_a_id bigint;
  v_a_months int;
  v_a_monthly numeric(14,2);
  v_a_start date;
  v_a_mode text;
  v_old_op bigint;
begin
  perform app_private.sec_gate();
  if v_uid is null or not app_private.expdoc_can_edit() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  select coalesce(nullif(btrim(full_name), ''), 'Сотрудник') into v_who from public.app_users where user_id = v_uid;

  -- Нормализация и подсчёт всех 6 вкладок
  if jsonb_typeof(p -> 'rko_lines') = 'array' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'desk_id', nullif(btrim(coalesce(x ->> 'desk_id', '')), ''),
      'desk_name', left(btrim(coalesce(x ->> 'desk_name', '')), 120),
      'amount', round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2),
      'op_kind', case when (x ->> 'op_kind') in ('other_out', 'supplier', 'salary') then (x ->> 'op_kind') else 'other_out' end,
      'receiver', left(btrim(coalesce(x ->> 'receiver', '')), 160),
      'note', left(btrim(coalesce(x ->> 'note', '')), 240)
    )), '[]'::jsonb),
    coalesce(sum(round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2)), 0)
    into v_rko, v_rko_sum
    from jsonb_array_elements(p -> 'rko_lines') x
    where coalesce((x ->> 'amount')::numeric, 0) > 0;
  end if;

  if jsonb_typeof(p -> 'cost_lines') = 'array' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'dept', left(btrim(coalesce(nullif(x ->> 'dept', ''), v_dept)), 160),
      'item', left(btrim(coalesce(x ->> 'item', '')), 160),
      'nature', left(btrim(coalesce(x ->> 'nature', '')), 100),
      'analytics', left(btrim(coalesce(x ->> 'analytics', '')), 160),
      'project', left(btrim(coalesce(nullif(x ->> 'project', ''), v_proj)), 160),
      'content', left(btrim(coalesce(x ->> 'content', '')), 240),
      'counterparty', left(btrim(coalesce(x ->> 'counterparty', '')), 160),
      'doc_ref', left(btrim(coalesce(x ->> 'doc_ref', '')), 100),
      'amount', round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2)
    )), '[]'::jsonb),
    coalesce(sum(round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2)), 0)
    into v_cost, v_cost_sum
    from jsonb_array_elements(p -> 'cost_lines') x
    where coalesce((x ->> 'amount')::numeric, 0) > 0;
  end if;

  if jsonb_typeof(p -> 'goods_lines') = 'array' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'item', left(btrim(coalesce(x ->> 'item', '')), 200),
      'warehouse', left(btrim(coalesce(nullif(x ->> 'warehouse', ''), v_wh)), 160),
      'qty', round(greatest(0, coalesce((x ->> 'qty')::numeric, 1)), 3),
      'unit', left(btrim(coalesce(x ->> 'unit', 'шт')), 30),
      'price', round(greatest(0, coalesce((x ->> 'price')::numeric, 0)), 2),
      'amount', round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2),
      'supplier', left(btrim(coalesce(x ->> 'supplier', '')), 160)
    )), '[]'::jsonb),
    coalesce(sum(round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2)), 0)
    into v_goods, v_goods_sum
    from jsonb_array_elements(p -> 'goods_lines') x
    where coalesce((x ->> 'amount')::numeric, 0) > 0;
  end if;

  if jsonb_typeof(p -> 'supplier_lines') = 'array' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'supplier', left(btrim(coalesce(x ->> 'supplier', '')), 180),
      'contract', left(btrim(coalesce(x ->> 'contract', '')), 160),
      'doc_ref', left(btrim(coalesce(x ->> 'doc_ref', '')), 160),
      'project', left(btrim(coalesce(nullif(x ->> 'project', ''), v_proj)), 160),
      'content', left(btrim(coalesce(x ->> 'content', '')), 240),
      'amount', round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2)
    )), '[]'::jsonb),
    coalesce(sum(round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2)), 0)
    into v_sup, v_sup_sum
    from jsonb_array_elements(p -> 'supplier_lines') x
    where coalesce((x ->> 'amount')::numeric, 0) > 0;
  end if;

  if jsonb_typeof(p -> 'asset_lines') = 'array' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'name', left(btrim(coalesce(x ->> 'name', '')), 200),
      'dept', left(btrim(coalesce(nullif(x ->> 'dept', ''), v_dept)), 160),
      'project', left(btrim(coalesce(nullif(x ->> 'project', ''), v_proj)), 160),
      'cost', round(greatest(0, coalesce((x ->> 'cost')::numeric, 0)), 2),
      'useful_months', greatest(1, least(600, coalesce((x ->> 'useful_months')::int, 36))),
      'start_date', coalesce(nullif(x ->> 'start_date', '')::date, v_day),
      'start_mode', case when (x ->> 'start_mode') = 'same_month' then 'same_month' else 'next_month' end,
      'monthly_amt', round(greatest(0, coalesce((x ->> 'cost')::numeric, 0)) / greatest(1, least(600, coalesce((x ->> 'useful_months')::int, 36))), 2),
      'note', left(btrim(coalesce(x ->> 'note', '')), 240)
    )), '[]'::jsonb),
    coalesce(sum(round(greatest(0, coalesce((x ->> 'cost')::numeric, 0)), 2)), 0)
    into v_assets, v_asset_sum
    from jsonb_array_elements(p -> 'asset_lines') x
    where coalesce((x ->> 'cost')::numeric, 0) > 0;
  end if;

  if jsonb_typeof(p -> 'person_lines') = 'array' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'person_name', left(btrim(coalesce(x ->> 'person_name', '')), 160),
      'dept', left(btrim(coalesce(nullif(x ->> 'dept', ''), v_dept)), 160),
      'route', left(btrim(coalesce(x ->> 'route', '')), 140),
      'item', left(btrim(coalesce(x ->> 'item', '')), 160),
      'note', left(btrim(coalesce(x ->> 'note', '')), 240),
      'amount', round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2)
    )), '[]'::jsonb),
    coalesce(sum(round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2)), 0)
    into v_pers, v_pers_sum
    from jsonb_array_elements(p -> 'person_lines') x
    where coalesce((x ->> 'amount')::numeric, 0) > 0;
  end if;

  v_debit_sum := v_cost_sum + v_goods_sum + v_sup_sum + v_asset_sum + v_pers_sum;
  if v_status = 'posted' and v_debit_sum <= 0 and v_rko_sum <= 0 then
    raise exception 'empty_doc';
  end if;

  -- Если перепроводим существующий документ — сначала отменяем старые РКО и ОС этого документа
  if v_id is not null then
    select * into v_prev from public.expense_docs where id = v_id for update;
    if v_prev.id is null then raise exception 'not_found'; end if;
    for v_old_op in
      select nullif(x ->> 'cash_op_id', '')::bigint
      from jsonb_array_elements(coalesce(v_prev.rko_lines, '[]'::jsonb)) x
      where nullif(x ->> 'cash_op_id', '') is not null
    loop
      update public.cash_ops
         set cancelled_at = now(), cancelled_by_name = v_who, cancel_reason = 'Перепроведение ' || v_prev.doc_no
       where id = v_old_op and cancelled_at is null;
    end loop;
    delete from public.fixed_assets where expense_doc_id = v_id;
  end if;

  if v_id is null then
    insert into public.expense_docs (
      doc_day, doc_at, org_name, default_dept, default_warehouse, default_project, comment, status,
      rko_lines, cost_lines, goods_lines, supplier_lines, asset_lines, person_lines,
      rko_total, cost_total, goods_total, supplier_total, asset_total, person_total, debit_total, diff_total,
      created_by, created_by_name, updated_by, updated_by_name
    ) values (
      v_day, now(), v_org, v_dept, v_wh, v_proj, v_comm, v_status,
      v_rko, v_cost, v_goods, v_sup, v_assets, v_pers,
      v_rko_sum, v_cost_sum, v_goods_sum, v_sup_sum, v_asset_sum, v_pers_sum, v_debit_sum, v_rko_sum - v_debit_sum,
      v_uid, v_who, v_uid, v_who
    ) returning * into v_doc;

    update public.expense_docs set doc_no = 'РД-' || lpad(v_doc.id::text, 5, '0') where id = v_doc.id returning * into v_doc;
  else
    update public.expense_docs
       set doc_day = v_day,
           org_name = v_org,
           default_dept = v_dept,
           default_warehouse = v_wh,
           default_project = v_proj,
           comment = v_comm,
           status = v_status,
           rko_lines = v_rko,
           cost_lines = v_cost,
           goods_lines = v_goods,
           supplier_lines = v_sup,
           asset_lines = v_assets,
           person_lines = v_pers,
           rko_total = v_rko_sum,
           cost_total = v_cost_sum,
           goods_total = v_goods_sum,
           supplier_total = v_sup_sum,
           asset_total = v_asset_sum,
           person_total = v_pers_sum,
           debit_total = v_debit_sum,
           diff_total = v_rko_sum - v_debit_sum,
           updated_by = v_uid,
           updated_by_name = v_who,
           updated_at = now(),
           cancelled_at = null,
           cancelled_by_name = ''
     where id = v_id
     returning * into v_doc;
  end if;

  -- При проведении создаём реальные РКО в public.cash_ops + объекты ОС в public.fixed_assets
  if v_status = 'posted' then
    for v_line in select * from jsonb_array_elements(v_rko)
    loop
      v_desk_id := nullif(v_line ->> 'desk_id', '')::uuid;
      v_amt := coalesce((v_line ->> 'amount')::numeric, 0);
      if v_desk_id is null or not exists (select 1 from public.cash_desks where id = v_desk_id and active) then
        raise exception 'bad_desk';
      end if;
      select name into v_desk_name from public.cash_desks where id = v_desk_id;
      v_op_kind := coalesce(nullif(v_line ->> 'op_kind', ''), 'other_out');
      v_purpose := v_doc.doc_no || ' (' || to_char(v_day, 'DD.MM.YYYY') || ')'
        || case when v_dept <> '' then ' · ' || v_dept else '' end
        || case when coalesce(v_line ->> 'note', '') <> '' then ' · ' || (v_line ->> 'note')
                when v_comm <> '' then ' · ' || v_comm else '' end;

      insert into public.cash_ops (
        desk_id, op_at, direction, kind, amount,
        counterparty_name, purpose, comment, acc,
        entered_by, entered_by_name
      ) values (
        v_desk_id, now(), 'out', v_op_kind, v_amt,
        left(coalesce(nullif(v_line ->> 'receiver', ''), nullif(v_dept, ''), 'Прямой расход ' || v_doc.doc_no), 180),
        left(v_purpose, 300),
        left('Расходный документ ' || v_doc.doc_no, 200),
        'mgmt', v_uid, v_who
      ) returning id into v_op_id;

      v_rko_final := v_rko_final || jsonb_build_array(v_line || jsonb_build_object('desk_name', v_desk_name, 'cash_op_id', v_op_id));
    end loop;

    for v_line in select * from jsonb_array_elements(v_assets)
    loop
      v_a_months := greatest(1, least(600, coalesce((v_line ->> 'useful_months')::int, 36)));
      v_amt := coalesce((v_line ->> 'cost')::numeric, 0);
      v_a_monthly := round(v_amt / v_a_months, 2);
      v_a_start := coalesce(nullif(v_line ->> 'start_date', '')::date, v_day);
      v_a_mode := case when (v_line ->> 'start_mode') = 'same_month' then 'same_month' else 'next_month' end;

      insert into public.fixed_assets (
        expense_doc_id, name, dept, project, initial_cost, useful_months, monthly_depr,
        start_date, start_mode, note, active, created_by, created_by_name
      ) values (
        v_doc.id,
        coalesce(nullif(btrim(v_line ->> 'name'), ''), 'Оборудование (' || v_doc.doc_no || ')'),
        coalesce(v_line ->> 'dept', ''),
        coalesce(v_line ->> 'project', ''),
        v_amt, v_a_months, v_a_monthly, v_a_start, v_a_mode,
        coalesce(v_line ->> 'note', ''), true, v_uid, v_who
      ) returning id into v_a_id;

      v_assets_final := v_assets_final || jsonb_build_array(v_line || jsonb_build_object('asset_id', v_a_id, 'monthly_amt', v_a_monthly));
    end loop;

    update public.expense_docs
       set rko_lines = v_rko_final,
           asset_lines = v_assets_final
     where id = v_doc.id
     returning * into v_doc;
  end if;

  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
  values (v_uid, v_who, 'cash', 'expense_docs', v_doc.id::text, v_status,
          left(v_doc.doc_no || ': РКО ' || v_rko_sum::text || ' ₴ / Дебет ' || v_debit_sum::text || ' ₴', 160));

  return jsonb_build_object('ok', true, 'id', v_doc.id, 'doc_no', v_doc.doc_no, 'doc', to_jsonb(v_doc));
end $$;

-- 9. Отмена документа (одновременно отменяет связанные РКО в Кассе и ОС в реестре)
create or replace function public.expense_doc_cancel(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  v_uid uuid := auth.uid();
  v_id bigint := nullif(p ->> 'id', '')::bigint;
  v_doc public.expense_docs;
  v_who text;
  v_old_op bigint;
begin
  perform app_private.sec_gate();
  if v_uid is null or v_id is null or not app_private.expdoc_can_edit() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  select * into v_doc from public.expense_docs where id = v_id for update;
  if v_doc.id is null then raise exception 'not_found'; end if;

  select coalesce(nullif(btrim(full_name), ''), 'Сотрудник') into v_who from public.app_users where user_id = v_uid;

  for v_old_op in
    select nullif(x ->> 'cash_op_id', '')::bigint
    from jsonb_array_elements(coalesce(v_doc.rko_lines, '[]'::jsonb)) x
    where nullif(x ->> 'cash_op_id', '') is not null
  loop
    update public.cash_ops
       set cancelled_at = now(), cancelled_by_name = v_who, cancel_reason = 'Отмена ' || v_doc.doc_no
     where id = v_old_op and cancelled_at is null;
  end loop;

  update public.fixed_assets set active = false, updated_at = now() where expense_doc_id = v_id;

  update public.expense_docs
     set status = 'cancelled', cancelled_at = now(), cancelled_by_name = v_who, updated_at = now()
   where id = v_id;

  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
  values (v_uid, v_who, 'cash', 'expense_docs', v_id::text, 'cancel', 'Отмена ' || v_doc.doc_no);

  return jsonb_build_object('ok', true);
end $$;

-- 10. Реестр оборудования и расчёт ежемесячной амортизации за выбранный месяц
create or replace function public.fixed_assets_report(p jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare
  v_mon date := date_trunc('month', coalesce(nullif(p ->> 'month', '')::date, (now() at time zone 'Europe/Kyiv')::date))::date;
begin
  perform app_private.sec_gate();
  if not app_private.expdoc_can_view() then raise exception 'not_allowed' using errcode = '42501'; end if;

  return (
    with calc as (
      select
        a.*,
        (select d.doc_no from public.expense_docs d where d.id = a.expense_doc_id) as doc_no,
        case when a.start_mode = 'same_month'
          then date_trunc('month', a.start_date)::date
          else (date_trunc('month', a.start_date) + interval '1 month')::date
        end as first_depr_month
      from public.fixed_assets a
      where a.active
    ),
    m as (
      select
        c.*,
        ((extract(year from v_mon)::int - extract(year from c.first_depr_month)::int) * 12
          + (extract(month from v_mon)::int - extract(month from c.first_depr_month)::int) + 1) as month_idx
      from calc c
    ),
    fin as (
      select
        m.*,
        case when m.month_idx < 1 then 0
             when m.month_idx > m.useful_months then 0
             when m.month_idx = m.useful_months then greatest(0, round(m.initial_cost - m.monthly_depr * (m.useful_months - 1), 2))
             else m.monthly_depr end as month_depr,
        case when m.month_idx < 1 then 0
             when m.month_idx >= m.useful_months then m.initial_cost
             else least(m.initial_cost, round(m.monthly_depr * m.month_idx, 2)) end as accum_depr,
        greatest(0, m.useful_months - greatest(0, m.month_idx)) as months_left
      from m
    )
    select jsonb_build_object(
      'month', v_mon,
      'can_edit', app_private.expdoc_can_edit(),
      'totals', jsonb_build_object(
        'count', (select count(*)::int from fin),
        'initial_cost', coalesce((select sum(initial_cost) from fin), 0),
        'month_depr', coalesce((select sum(month_depr) from fin), 0),
        'accum_depr', coalesce((select sum(accum_depr) from fin), 0),
        'residual', coalesce((select sum(greatest(0, initial_cost - accum_depr)) from fin), 0)
      ),
      'by_dept', coalesce((
        select jsonb_agg(jsonb_build_object('dept', dept, 'count', cnt, 'month_depr', md, 'residual', res) order by md desc, dept)
        from (
          select coalesce(nullif(dept, ''), 'Без подразделения') as dept,
                 count(*)::int as cnt,
                 sum(month_depr) as md,
                 sum(greatest(0, initial_cost - accum_depr)) as res
          from fin group by 1
        ) q
      ), '[]'::jsonb),
      'assets', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', id, 'expense_doc_id', expense_doc_id, 'doc_no', doc_no,
          'name', name, 'dept', dept, 'project', project,
          'initial_cost', initial_cost, 'useful_months', useful_months,
          'monthly_depr', monthly_depr, 'start_date', start_date, 'start_mode', start_mode,
          'first_depr_month', first_depr_month, 'month_idx', month_idx,
          'month_depr', month_depr, 'accum_depr', accum_depr,
          'residual', greatest(0, initial_cost - accum_depr),
          'months_left', months_left, 'note', note
        ) order by start_date desc, id desc)
        from fin
      ), '[]'::jsonb)
    )
  );
end $$;

-- 11. Ручное добавление / правка оборудования в реестре амортизации
create or replace function public.fixed_asset_save(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  v_uid uuid := auth.uid();
  v_id bigint := nullif(p ->> 'id', '')::bigint;
  v_name text := left(btrim(coalesce(p ->> 'name', '')), 200);
  v_dept text := left(btrim(coalesce(p ->> 'dept', '')), 160);
  v_proj text := left(btrim(coalesce(p ->> 'project', '')), 160);
  v_cost numeric(14,2) := round(greatest(0, coalesce((p ->> 'initial_cost')::numeric, 0)), 2);
  v_months int := greatest(1, least(600, coalesce((p ->> 'useful_months')::int, 36)));
  v_monthly numeric(14,2) := round(v_cost / v_months, 2);
  v_start date := coalesce(nullif(p ->> 'start_date', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  v_mode text := case when (p ->> 'start_mode') = 'same_month' then 'same_month' else 'next_month' end;
  v_note text := left(btrim(coalesce(p ->> 'note', '')), 240);
  v_active boolean := coalesce((p ->> 'active')::boolean, true);
  v_who text;
  v_res public.fixed_assets;
begin
  perform app_private.sec_gate();
  if v_uid is null or not app_private.expdoc_can_edit() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if length(v_name) < 2 then raise exception 'bad_name'; end if;

  select coalesce(nullif(btrim(full_name), ''), 'Сотрудник') into v_who from public.app_users where user_id = v_uid;

  if v_id is null then
    insert into public.fixed_assets (
      name, dept, project, initial_cost, useful_months, monthly_depr,
      start_date, start_mode, note, active, created_by, created_by_name
    ) values (
      v_name, v_dept, v_proj, v_cost, v_months, v_monthly,
      v_start, v_mode, v_note, v_active, v_uid, v_who
    ) returning * into v_res;
  else
    update public.fixed_assets
       set name = v_name, dept = v_dept, project = v_proj,
           initial_cost = v_cost, useful_months = v_months, monthly_depr = v_monthly,
           start_date = v_start, start_mode = v_mode, note = v_note, active = v_active,
           updated_at = now()
     where id = v_id
     returning * into v_res;
    if v_res.id is null then raise exception 'not_found'; end if;
  end if;

  return jsonb_build_object('ok', true, 'id', v_res.id, 'monthly_depr', v_monthly);
end $$;

revoke all on function app_private.expdoc_can_view(), app_private.expdoc_can_edit() from public, anon, authenticated;
revoke all on function public.expense_doc_refs(), public.expense_doc_search(jsonb), public.expense_docs_list(jsonb), public.expense_doc_get(jsonb), public.expense_doc_save(jsonb), public.expense_doc_cancel(jsonb), public.fixed_assets_report(jsonb), public.fixed_asset_save(jsonb) from public, anon, authenticated;
grant execute on function public.expense_doc_refs(), public.expense_doc_search(jsonb), public.expense_docs_list(jsonb), public.expense_doc_get(jsonb), public.expense_doc_save(jsonb), public.expense_doc_cancel(jsonb), public.fixed_assets_report(jsonb), public.fixed_asset_save(jsonb) to authenticated;

commit;
