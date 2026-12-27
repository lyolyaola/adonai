-- 20261227113000: Company Modules Manager + Wholesale Prices/Stock (no cost leak) + Sales Motivation System

-- 1. COMPANY MODULES (SaaS toggles persisted in DB, owner-only write)
create table if not exists public.company_modules (
  code text primary key,
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

alter table public.company_modules enable row level security;
revoke all on public.company_modules from anon, authenticated, public;

insert into public.company_modules (code, enabled) values
  ('finance', true),
  ('hr', true),
  ('wholesale', true),
  ('retail', true),
  ('warehouse', true),
  ('fleet', true),
  ('production', true),
  ('accounting', true)
on conflict (code) do nothing;

create or replace function public.company_modules_get()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_mods jsonb;
  v_all jsonb;
begin
  if not app_private.me_active() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  select coalesce(jsonb_agg(code order by array_position(array['finance','hr','wholesale','retail','warehouse','fleet','production','accounting'], code)), '[]'::jsonb)
    into v_mods
    from public.company_modules
    where enabled;
  select coalesce(jsonb_agg(jsonb_build_object('code', code, 'enabled', enabled, 'updated_at', updated_at)
      order by array_position(array['finance','hr','wholesale','retail','warehouse','fleet','production','accounting'], code)), '[]'::jsonb)
    into v_all
    from public.company_modules;
  return jsonb_build_object(
    'modules', v_mods,
    'items', v_all,
    'is_owner', app_private.is_owner()
  );
end $$;

create or replace function public.company_modules_set(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := btrim(coalesce(p->>'code', ''));
  v_en boolean := coalesce((p->>'enabled')::boolean, true);
  v_old boolean;
  v_uname text;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if v_code not in ('finance','hr','wholesale','retail','warehouse','fleet','production','accounting') then
    raise exception using errcode = '22023', message = 'bad_module';
  end if;
  select enabled into v_old from public.company_modules where code = v_code;
  update public.company_modules
     set enabled = v_en, updated_at = now(), updated_by = auth.uid()
   where code = v_code;
  select full_name into v_uname from public.app_users where user_id = auth.uid();
  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, old_data, new_data, note)
  values (
    auth.uid(), coalesce(v_uname, 'Владелец'), 'modules', 'company_modules', v_code, 'update',
    jsonb_build_object('enabled', v_old), jsonb_build_object('enabled', v_en),
    case when v_en then 'Модуль включён' else 'Модуль выключен' end
  );
  return public.company_modules_get();
end $$;

revoke all on function public.company_modules_get() from public, anon;
grant execute on function public.company_modules_get() to authenticated;
revoke all on function public.company_modules_set(jsonb) from public, anon;
grant execute on function public.company_modules_set(jsonb) to authenticated;

-- 2. STRICT COST PRICE TYPE FILTER + PATCH goods_card__raw
create or replace function app_private.is_cost_price_type(p_name text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_name, '') ~* '(себест|собіварт|закуп|приход|вход)'
$$;

create or replace function app_private.goods_card__raw(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare g public.goods; d jsonb; v_grp text; v_units jsonb; v_prices jsonb; v_stock text; v_rep text; v_cost boolean;
begin
  if not app_private.acc_view_any(array['ref.goods','sales.orders','doc.receipt','doc.move','doc.sale']) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  v_cost := app_private.acc_view('data.cost');
  select * into g from public.goods where id = (p->>'id')::bigint;
  if g.id is null then return null; end if;
  select r.data into d from public.onec_raw r where r.meta = 'Справочник.Номенклатура' and r.id = g.code_1c;
  with recursive up as (
    select gg.id, gg.parent_id, gg.name, 1 n from public.goods_groups gg where gg.id = g.group_id
    union all
    select gg.id, gg.parent_id, gg.name, up.n + 1 from public.goods_groups gg join up on gg.id = up.parent_id where up.n < 10
  )
  select string_agg(name, ' / ' order by n desc) into v_grp from up;
  v_stock := split_part(coalesce(d->>'ЕдиницаХраненияОстатков', ''), ':', 2);
  v_rep := split_part(coalesce(d->>'ЕдиницаДляОтчетов', ''), ':', 2);
  select coalesce(jsonb_agg(jsonb_build_object('name', u.data->>'Наименование', 'code', u.data->>'Код',
      'coef', (u.data->>'Коэффициент')::numeric, 'weight', nullif((u.data->>'Вес')::numeric, 0), 'volume', nullif((u.data->>'Объем')::numeric, 0),
      'stock', u.id = v_stock, 'report', u.id = v_rep)
      order by (u.data->>'Коэффициент')::numeric, u.data->>'Наименование'), '[]')
    into v_units
    from public.onec_raw u
    where g.code_1c is not null and u.meta = 'Справочник.ЕдиницыИзмерения'
      and u.data->>'Владелец' = 'Справочник.Номенклатура:' || g.code_1c
      and not coalesce((u.data->>'ПометкаУдаления')::boolean, false);
  select coalesce(jsonb_agg(jsonb_build_object('type', pt.name, 'price', gp.price, 'at', gp.updated_at) order by pt.name), '[]') into v_prices
    from public.goods_prices gp
    join public.price_types pt on pt.id = gp.price_type_id
    where gp.goods_id = g.id
      and (v_cost or not app_private.is_cost_price_type(pt.name));
  return jsonb_build_object('id', g.id, 'from_1c', g.code_1c is not null, 'in_1c', d is not null,
    'no', g.no_1c, 'name', g.name, 'full_name', nullif(btrim(d->>'НаименованиеПолное'), ''), 'article', g.article,
    'group', v_grp, 'active', g.active,
    'kind', app_private.onec_ref_name(d->>'ВидНоменклатуры'),
    'nom_group', app_private.onec_ref_name(d->>'НоменклатурнаяГруппа'),
    'category', app_private.onec_ref_name(d->>'КатегорияНоменклатуры'),
    'vat', nullif(split_part(coalesce(d->>'СтавкаНДС', ''), ':', 2), ''),
    'service', coalesce((d->>'Услуга')::boolean, false), 'weighed', coalesce((d->>'Весовой')::boolean, false),
    'base_unit', coalesce(app_private.onec_ref_name(d->>'БазоваяЕдиницаИзмерения'), g.unit),
    'comment', nullif(btrim(d->>'Комментарий'), ''),
    'units', v_units, 'prices', v_prices, 'can_cost', v_cost);
end $$;

-- 3. STOCK CACHE & WHOLESALE PRICES/STOCK RPC (ZERO COST LEAKAGE)
create table if not exists app_private.goods_stock_cache (
  goods_id bigint not null,
  wh_code text not null,
  wh_name text not null,
  wh_kind text not null default '',
  inv_qty numeric,
  inv_at timestamptz,
  in_30d numeric not null default 0,
  out_30d numeric not null default 0,
  refreshed_at timestamptz not null default now(),
  primary key (goods_id, wh_code)
);

create index if not exists idx_goods_stock_cache_wh on app_private.goods_stock_cache (wh_code);

create or replace function app_private.stock_cache_rebuild()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cnt integer := 0;
begin
  truncate app_private.goods_stock_cache;

  with wh_map as (
    select code_1c, btrim(name) as name, coalesce(kind, '') as kind
    from public.onec_warehouses
    where not deleted
  ),
  inv_raw as (
    select
      split_part(coalesce(r.data->>'Склад', r.data->>'СкладКомпании', ''), ':', 2) as wh_code,
      split_part(coalesce(line->>'Номенклатура', ''), ':', 2) as g_code,
      r.doc_at,
      coalesce(
        nullif((line->>'Количество')::numeric, 0),
        (line->>'КоличествоУчет')::numeric,
        0
      ) * coalesce(nullif((line->>'Коэффициент')::numeric, 0), 1) as qty,
      row_number() over (
        partition by split_part(coalesce(r.data->>'Склад', r.data->>'СкладКомпании', ''), ':', 2),
                     split_part(coalesce(line->>'Номенклатура', ''), ':', 2)
        order by r.doc_at desc
      ) as rn
    from public.onec_raw r,
         jsonb_array_elements(coalesce(r.data->'ТЧ.Товары', '[]'::jsonb)) as line
    where r.meta = 'Документ.ИнвентаризацияТоваровНаСкладе'
      and not r.removed
      and r.doc_at >= now() - interval '90 days'
  ),
  inv as (
    select wh_code, g_code, doc_at as inv_at, round(qty, 3) as inv_qty
    from inv_raw
    where rn = 1 and wh_code <> '' and g_code <> ''
  ),
  mov_lines as (
    select
      case
        when r.meta = 'Документ.ПеремещениеТоваров' then split_part(coalesce(r.data->>'СкладПолучатель', ''), ':', 2)
        else split_part(coalesce(r.data->>'Склад', r.data->>'СкладКомпании', ''), ':', 2)
      end as wh_code,
      split_part(coalesce(line->>'Номенклатура', ''), ':', 2) as g_code,
      coalesce((line->>'Количество')::numeric, 0) * coalesce(nullif((line->>'Коэффициент')::numeric, 0), 1) as in_qty,
      0::numeric as out_qty
    from public.onec_raw r,
         jsonb_array_elements(coalesce(r.data->'ТЧ.Товары', '[]'::jsonb)) as line
    where r.meta in (
        'Документ.ПоступлениеТоваровУслуг',
        'Документ.ПоступлениеТоваровУслугВНТТ',
        'Документ.ОприходованиеТоваров',
        'Документ.ВозвратТоваровОтПокупателя',
        'Документ.ПеремещениеТоваров'
      )
      and not r.removed
      and coalesce((r.data->>'Проведен')::boolean, false)
      and r.doc_at >= now() - interval '30 days'
    union all
    select
      case
        when r.meta = 'Документ.ПеремещениеТоваров' then split_part(coalesce(r.data->>'СкладОтправитель', ''), ':', 2)
        else split_part(coalesce(r.data->>'Склад', r.data->>'СкладКомпании', ''), ':', 2)
      end as wh_code,
      split_part(coalesce(line->>'Номенклатура', ''), ':', 2) as g_code,
      0::numeric as in_qty,
      coalesce((line->>'Количество')::numeric, 0) * coalesce(nullif((line->>'Коэффициент')::numeric, 0), 1) as out_qty
    from public.onec_raw r,
         jsonb_array_elements(coalesce(r.data->'ТЧ.Товары', '[]'::jsonb)) as line
    where r.meta in (
        'Документ.РеализацияТоваровУслуг',
        'Документ.СписаниеТоваров',
        'Документ.ВозвратТоваровПоставщику',
        'Документ.ВозвратТоваровПоставщикуИзНТТ',
        'Документ.ПеремещениеТоваров'
      )
      and not r.removed
      and coalesce((r.data->>'Проведен')::boolean, false)
      and r.doc_at >= now() - interval '30 days'
  ),
  mov as (
    select wh_code, g_code, round(sum(in_qty), 3) as in_30d, round(sum(out_qty), 3) as out_30d
    from mov_lines
    where wh_code <> '' and g_code <> ''
    group by 1, 2
  ),
  combined as (
    select
      coalesce(m.wh_code, i.wh_code) as wh_code,
      coalesce(m.g_code, i.g_code) as g_code,
      i.inv_qty,
      i.inv_at,
      coalesce(m.in_30d, 0) as in_30d,
      coalesce(m.out_30d, 0) as out_30d
    from mov m
    full outer join inv i on i.wh_code = m.wh_code and i.g_code = m.g_code
  )
  insert into app_private.goods_stock_cache (goods_id, wh_code, wh_name, wh_kind, inv_qty, inv_at, in_30d, out_30d, refreshed_at)
  select
    g.id,
    c.wh_code,
    coalesce(w.name, 'Склад'),
    coalesce(w.kind, ''),
    c.inv_qty,
    c.inv_at,
    c.in_30d,
    c.out_30d,
    now()
  from combined c
  join public.goods g on g.code_1c = c.g_code
  left join wh_map w on w.code_1c = c.wh_code;

  get diagnostics v_cnt = row_count;
  return v_cnt;
end $$;

create or replace function public.stock_cache_refresh()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_last timestamptz;
  v_cnt integer;
begin
  if not app_private.acc_view_any(array['sales.orders','ref.goods','doc.receipt','doc.move','doc.sale']) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  select max(refreshed_at) into v_last from app_private.goods_stock_cache;
  if v_last is not null and v_last > now() - interval '60 seconds' then
    select count(*) into v_cnt from app_private.goods_stock_cache;
    return jsonb_build_object('ok', true, 'cached', true, 'rows', v_cnt, 'refreshed_at', v_last);
  end if;
  v_cnt := app_private.stock_cache_rebuild();
  return jsonb_build_object('ok', true, 'cached', false, 'rows', v_cnt, 'refreshed_at', now());
end $$;

create or replace function public.wholesale_catalog(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_cost boolean;
  v_pt_id bigint := nullif(btrim(coalesce(p->>'price_type_id', '')), '')::bigint;
  v_wh text := nullif(btrim(coalesce(p->>'wh', '')), '');
  v_q text := btrim(coalesce(p->>'q', ''));
  v_only_priced boolean := coalesce((p->>'only_priced')::boolean, false);
  v_only_active_mov boolean := coalesce((p->>'only_mov')::boolean, false);
  v_pt_name text;
  v_pts jsonb;
  v_whs jsonb;
  v_rows jsonb;
  v_refreshed timestamptz;
begin
  if not app_private.acc_view_any(array['sales.orders','ref.goods','doc.receipt','doc.move','doc.sale']) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  v_cost := app_private.acc_view('data.cost');

  -- Strictly block cost/purchase price types if user lacks data.cost
  if v_pt_id is not null then
    select name into v_pt_name from public.price_types where id = v_pt_id;
    if v_pt_name is null or (not v_cost and app_private.is_cost_price_type(v_pt_name)) then
      v_pt_id := null;
    end if;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', btrim(x.name), 'cnt', x.cnt) order by x.cnt desc, btrim(x.name)), '[]'::jsonb)
    into v_pts
    from (
      select pt.id, pt.name, count(gp.goods_id)::int as cnt
      from public.price_types pt
      left join public.goods_prices gp on gp.price_type_id = pt.id and gp.price > 0
      where v_cost or not app_private.is_cost_price_type(pt.name)
      group by pt.id, pt.name
      having count(gp.goods_id) > 0
    ) x;

  -- Default to the richest selling price type if none selected
  if v_pt_id is null then
    select (v_pts->0->>'id')::bigint into v_pt_id;
  end if;

  select max(refreshed_at) into v_refreshed from app_private.goods_stock_cache;

  select coalesce(jsonb_agg(jsonb_build_object('code', x.wh_code, 'name', x.wh_name, 'kind', x.wh_kind, 'items', x.cnt)
      order by (case when x.wh_kind = 'Оптовый' then 0 else 1 end), x.cnt desc, x.wh_name), '[]'::jsonb)
    into v_whs
    from (
      select wh_code, wh_name, wh_kind, count(*)::int as cnt
      from app_private.goods_stock_cache
      group by wh_code, wh_name, wh_kind
    ) x;

  with st as (
    select
      goods_id,
      sum(in_30d) as in_30d,
      sum(out_30d) as out_30d,
      sum(coalesce(inv_qty, 0)) filter (where inv_qty is not null) as inv_qty,
      max(inv_at) as inv_at,
      jsonb_agg(jsonb_build_object('wh', wh_name, 'kind', wh_kind, 'inv', inv_qty, 'inv_at', inv_at, 'in30', in_30d, 'out30', out_30d)
        order by (case when wh_kind = 'Оптовый' then 0 else 1 end), out_30d desc, wh_name) as wh_detail
    from app_private.goods_stock_cache
    where v_wh is null or wh_code = v_wh
    group by goods_id
  ),
  pr as (
    select goods_id, price, updated_at
    from public.goods_prices
    where price_type_id = v_pt_id and price > 0
  ),
  pcnt as (
    select gp.goods_id, count(*)::int as pt_cnt
    from public.goods_prices gp
    join public.price_types pt on pt.id = gp.price_type_id
    where gp.price > 0 and (v_cost or not app_private.is_cost_price_type(pt.name))
    group by gp.goods_id
  )
  select coalesce(jsonb_agg(row_obj), '[]'::jsonb)
    into v_rows
    from (
      select jsonb_build_object(
        'id', g.id,
        'no', g.no_1c,
        'name', g.name,
        'article', g.article,
        'unit', g.unit,
        'group', gg.name,
        'price', pr.price,
        'price_at', pr.updated_at,
        'pt_cnt', coalesce(pc.pt_cnt, 0),
        'stock_1c', g.stock_1c,
        'stock_1c_at', g.stock_1c_at,
        'inv_qty', st.inv_qty,
        'inv_at', st.inv_at,
        'in_30d', coalesce(st.in_30d, 0),
        'out_30d', coalesce(st.out_30d, 0),
        'whs', coalesce(st.wh_detail, '[]'::jsonb)
      ) as row_obj
      from public.goods g
      left join public.goods_groups gg on gg.id = g.group_id
      left join pr on pr.goods_id = g.id
      left join pcnt pc on pc.goods_id = g.id
      left join st on st.goods_id = g.id
      where g.active
        and (not v_only_priced or pr.price is not null)
        and (not v_only_active_mov or (coalesce(st.in_30d, 0) > 0 or coalesce(st.out_30d, 0) > 0 or st.inv_qty is not null or coalesce(g.stock_1c, 0) > 0))
        and (v_wh is null or st.goods_id is not null)
        and (v_q = '' or g.name ilike '%' || v_q || '%' or coalesce(g.no_1c, '') ilike '%' || v_q || '%' or coalesce(g.article, '') ilike '%' || v_q || '%' or coalesce(gg.name, '') ilike '%' || v_q || '%')
      order by (case when coalesce(st.out_30d, 0) > 0 then 0 else 1 end), coalesce(st.out_30d, 0) desc, (case when pr.price is not null then 0 else 1 end), g.name
      limit 400
    ) q;

  return jsonb_build_object(
    'can_cost', v_cost,
    'price_type_id', v_pt_id,
    'price_types', v_pts,
    'warehouses', v_whs,
    'refreshed_at', v_refreshed,
    'rows', v_rows
  );
end $$;

revoke all on function public.stock_cache_refresh() from public, anon;
grant execute on function public.stock_cache_refresh() to authenticated;
revoke all on function public.wholesale_catalog(jsonb) from public, anon;
grant execute on function public.wholesale_catalog(jsonb) to authenticated;

-- 4. SALES MOTIVATION RULES & LIVE KPI CALCULATION
create table if not exists public.sales_motivation_rules (
  id bigserial primary key,
  agent_code text,
  agent_name text not null default '',
  base_salary numeric not null default 0,
  sales_pct numeric not null default 1.5,
  plan_amount numeric not null default 0,
  plan_bonus numeric not null default 0,
  over_plan_pct numeric not null default 0,
  client_bonus numeric not null default 0,
  max_return_pct numeric not null default 5,
  return_penalty_pct numeric not null default 0,
  note text not null default '',
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create unique index if not exists idx_sales_mot_default on public.sales_motivation_rules ((1)) where agent_code is null;
create unique index if not exists idx_sales_mot_agent on public.sales_motivation_rules (agent_code) where agent_code is not null;

alter table public.sales_motivation_rules enable row level security;
revoke all on public.sales_motivation_rules from anon, authenticated, public;

insert into public.sales_motivation_rules (
  agent_code, agent_name, base_salary, sales_pct, plan_amount, plan_bonus, over_plan_pct, client_bonus, max_return_pct, return_penalty_pct, note
) values (
  null, 'Общее правило отдела продаж', 0, 1.5, 1000000, 5000, 0.5, 0, 5, 1,
  'Базовая схема: 1,5% от чистых продаж (реализации минус возвраты), премия 5 000 ₴ за выполнение плана и +0,5% сверх плана. Руководитель отдела продаж может изменить правило в любой момент.'
) on conflict do nothing;

create or replace function app_private.user_agent_codes(p_user uuid, p_person_id bigint default null)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  with pid as (
    select coalesce(p_person_id, (select u.person_id from public.app_users u where u.user_id = p_user)) as id
  )
  select coalesce(array_agg(distinct code), '{}'::text[])
  from (
    select 'Справочник.ФизическиеЛица:' || op.code_1c as code
    from public.onec_persons op, pid
    where pid.id is not null and op.person_id = pid.id and coalesce(op.code_1c, '') <> ''
    union
    select case when sa.code_1c like 'Справочник.%' then sa.code_1c else 'Справочник.ФизическиеЛица:' || sa.code_1c end as code
    from public.sales_agents sa
    where sa.user_id = p_user and coalesce(sa.code_1c, '') <> ''
  ) s
$$;

create or replace function public.sales_motivation_board(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_month text := coalesce(nullif(btrim(p->>'month'), ''), to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM'));
  v_start timestamptz;
  v_end timestamptz;
  v_manage boolean;
  v_all boolean;
  v_my_codes text[];
  v_def jsonb;
  v_rows jsonb;
begin
  if not app_private.me_active() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if v_month !~ '^\d{4}-\d{2}$' then
    v_month := to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM');
  end if;
  v_start := ((v_month || '-01')::timestamp at time zone 'Europe/Kyiv');
  v_end := (((v_month || '-01')::date + interval '1 month')::timestamp at time zone 'Europe/Kyiv');

  v_manage := (app_private.is_owner() or app_private.acc_edit('sales.orders') or app_private.acc_edit('salary.sheet'))
              and not app_private.is_director();
  v_all := app_private.is_owner() or app_private.acc_view_any(array['sales.orders','salary.sheet','doc.sale']);
  v_my_codes := app_private.user_agent_codes(auth.uid(), null);

  if not v_all and coalesce(array_length(v_my_codes, 1), 0) = 0 then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  select jsonb_build_object(
    'base_salary', r.base_salary, 'sales_pct', r.sales_pct, 'plan_amount', r.plan_amount,
    'plan_bonus', r.plan_bonus, 'over_plan_pct', r.over_plan_pct, 'client_bonus', r.client_bonus,
    'max_return_pct', r.max_return_pct, 'return_penalty_pct', r.return_penalty_pct,
    'note', r.note, 'updated_at', r.updated_at
  ) into v_def
  from public.sales_motivation_rules r
  where r.agent_code is null
  limit 1;

  if v_def is null then
    v_def := jsonb_build_object(
      'base_salary', 0, 'sales_pct', 1.5, 'plan_amount', 0, 'plan_bonus', 0,
      'over_plan_pct', 0, 'client_bonus', 0, 'max_return_pct', 5, 'return_penalty_pct', 0, 'note', ''
    );
  end if;

  with docs as (
    select
      d.agent as agent_code,
      count(*) filter (where d.meta = 'Документ.РеализацияТоваровУслуг')::int as sales_cnt,
      coalesce(sum(d.sum) filter (where d.meta = 'Документ.РеализацияТоваровУслуг'), 0)::numeric as sales_sum,
      count(*) filter (where d.meta = 'Документ.ВозвратТоваровОтПокупателя')::int as ret_cnt,
      coalesce(sum(d.sum) filter (where d.meta = 'Документ.ВозвратТоваровОтПокупателя'), 0)::numeric as ret_sum,
      count(distinct d.cp) filter (where d.meta = 'Документ.РеализацияТоваровУслуг' and coalesce(d.cp, '') <> '')::int as clients_cnt
    from app_private.onec_docs d
    where not d.deleted
      and d.posted
      and d.meta in ('Документ.РеализацияТоваровУслуг', 'Документ.ВозвратТоваровОтПокупателя')
      and d.at >= v_start and d.at < v_end
      and coalesce(d.agent, '') <> ''
      and (v_all or d.agent = any(v_my_codes))
    group by d.agent
  ),
  all_agents as (
    select agent_code from docs
    union
    select r.agent_code from public.sales_motivation_rules r
    where r.agent_code is not null and r.active and (v_all or r.agent_code = any(v_my_codes))
  ),
  calc as (
    select
      a.agent_code,
      coalesce(nullif(btrim(op.name), ''), nullif(btrim(ar.agent_name), ''), a.agent_code) as agent_name,
      op.person_id,
      coalesce(d.sales_cnt, 0) as sales_cnt,
      round(coalesce(d.sales_sum, 0), 2) as sales_sum,
      coalesce(d.ret_cnt, 0) as ret_cnt,
      round(coalesce(d.ret_sum, 0), 2) as ret_sum,
      round(greatest(coalesce(d.sales_sum, 0) - coalesce(d.ret_sum, 0), 0), 2) as net_sales,
      coalesce(d.clients_cnt, 0) as clients_cnt,
      case when coalesce(d.sales_sum, 0) > 0 then round(coalesce(d.ret_sum, 0) * 100.0 / d.sales_sum, 2) else 0 end as return_pct,
      (ar.id is not null) as has_custom_rule,
      coalesce(ar.base_salary, (v_def->>'base_salary')::numeric) as base_salary,
      coalesce(ar.sales_pct, (v_def->>'sales_pct')::numeric) as sales_pct,
      coalesce(ar.plan_amount, (v_def->>'plan_amount')::numeric) as plan_amount,
      coalesce(ar.plan_bonus, (v_def->>'plan_bonus')::numeric) as plan_bonus,
      coalesce(ar.over_plan_pct, (v_def->>'over_plan_pct')::numeric) as over_plan_pct,
      coalesce(ar.client_bonus, (v_def->>'client_bonus')::numeric) as client_bonus,
      coalesce(ar.max_return_pct, (v_def->>'max_return_pct')::numeric) as max_return_pct,
      coalesce(ar.return_penalty_pct, (v_def->>'return_penalty_pct')::numeric) as return_penalty_pct,
      coalesce(nullif(ar.note, ''), v_def->>'note', '') as rule_note
    from all_agents a
    left join docs d on d.agent_code = a.agent_code
    left join public.onec_persons op on op.code_1c = split_part(a.agent_code, ':', 2)
    left join public.sales_motivation_rules ar on ar.agent_code = a.agent_code and ar.active
  ),
  final_calc as (
    select
      c.*,
      round(c.net_sales * c.sales_pct / 100.0, 2) as pct_part,
      case when c.plan_amount > 0 then round(c.net_sales * 100.0 / c.plan_amount, 1) else null end as plan_pct,
      case when c.plan_amount > 0 and c.net_sales >= c.plan_amount then c.plan_bonus else 0 end as plan_bonus_part,
      case when c.plan_amount > 0 and c.net_sales > c.plan_amount and c.over_plan_pct > 0
           then round((c.net_sales - c.plan_amount) * c.over_plan_pct / 100.0, 2) else 0 end as over_plan_part,
      round(c.clients_cnt * c.client_bonus, 2) as client_bonus_part,
      case when c.sales_sum > 0 and c.return_pct > c.max_return_pct and c.return_penalty_pct > 0
           then round(c.ret_sum * c.return_penalty_pct / 100.0, 2) else 0 end as penalty_part
    from calc c
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'agent_code', f.agent_code,
    'agent_name', f.agent_name,
    'person_id', f.person_id,
    'sales_cnt', f.sales_cnt,
    'sales_sum', f.sales_sum,
    'ret_cnt', f.ret_cnt,
    'ret_sum', f.ret_sum,
    'net_sales', f.net_sales,
    'clients_cnt', f.clients_cnt,
    'return_pct', f.return_pct,
    'has_custom_rule', f.has_custom_rule,
    'rule', jsonb_build_object(
      'base_salary', f.base_salary, 'sales_pct', f.sales_pct, 'plan_amount', f.plan_amount,
      'plan_bonus', f.plan_bonus, 'over_plan_pct', f.over_plan_pct, 'client_bonus', f.client_bonus,
      'max_return_pct', f.max_return_pct, 'return_penalty_pct', f.return_penalty_pct, 'note', f.rule_note
    ),
    'plan_pct', f.plan_pct,
    'base_part', f.base_salary,
    'pct_part', f.pct_part,
    'plan_bonus_part', f.plan_bonus_part,
    'over_plan_part', f.over_plan_part,
    'client_bonus_part', f.client_bonus_part,
    'penalty_part', f.penalty_part,
    'total_pay', round(greatest(f.base_salary + f.pct_part + f.plan_bonus_part + f.over_plan_part + f.client_bonus_part - f.penalty_part, 0), 2)
  ) order by f.net_sales desc, f.agent_name), '[]'::jsonb)
  into v_rows
  from final_calc f;

  return jsonb_build_object(
    'month', v_month,
    'can_manage', v_manage,
    'my_only', not v_all,
    'default_rule', v_def,
    'rows', v_rows
  );
end $$;

create or replace function public.sales_motivation_rule_save(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_agent text := nullif(btrim(coalesce(p->>'agent_code', '')), '');
  v_name text := btrim(coalesce(p->>'agent_name', ''));
  v_del boolean := coalesce((p->>'delete')::boolean, false);
  v_uname text;
begin
  if not ((app_private.is_owner() or app_private.acc_edit('sales.orders') or app_private.acc_edit('salary.sheet')) and not app_private.is_director()) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  select full_name into v_uname from public.app_users where user_id = auth.uid();

  if v_del then
    if v_agent is null then
      raise exception using errcode = '22023', message = 'cannot_delete_default';
    end if;
    delete from public.sales_motivation_rules where agent_code = v_agent;
    insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
    values (auth.uid(), coalesce(v_uname, 'Менеджер'), 'sales', 'sales_motivation_rules', v_agent, 'delete', 'Сброшено индивидуальное правило мотивации');
    return jsonb_build_object('ok', true, 'deleted', true);
  end if;

  if v_agent is null then
    update public.sales_motivation_rules set
      base_salary = greatest(coalesce((p->>'base_salary')::numeric, 0), 0),
      sales_pct = greatest(coalesce((p->>'sales_pct')::numeric, 0), 0),
      plan_amount = greatest(coalesce((p->>'plan_amount')::numeric, 0), 0),
      plan_bonus = greatest(coalesce((p->>'plan_bonus')::numeric, 0), 0),
      over_plan_pct = greatest(coalesce((p->>'over_plan_pct')::numeric, 0), 0),
      client_bonus = greatest(coalesce((p->>'client_bonus')::numeric, 0), 0),
      max_return_pct = greatest(coalesce((p->>'max_return_pct')::numeric, 5), 0),
      return_penalty_pct = greatest(coalesce((p->>'return_penalty_pct')::numeric, 0), 0),
      note = left(btrim(coalesce(p->>'note', '')), 500),
      updated_at = now(),
      updated_by = auth.uid()
    where agent_code is null;

    if not found then
      insert into public.sales_motivation_rules (
        agent_code, agent_name, base_salary, sales_pct, plan_amount, plan_bonus, over_plan_pct,
        client_bonus, max_return_pct, return_penalty_pct, note, updated_by
      ) values (
        null, 'Общее правило отдела продаж',
        greatest(coalesce((p->>'base_salary')::numeric, 0), 0),
        greatest(coalesce((p->>'sales_pct')::numeric, 0), 0),
        greatest(coalesce((p->>'plan_amount')::numeric, 0), 0),
        greatest(coalesce((p->>'plan_bonus')::numeric, 0), 0),
        greatest(coalesce((p->>'over_plan_pct')::numeric, 0), 0),
        greatest(coalesce((p->>'client_bonus')::numeric, 0), 0),
        greatest(coalesce((p->>'max_return_pct')::numeric, 5), 0),
        greatest(coalesce((p->>'return_penalty_pct')::numeric, 0), 0),
        left(btrim(coalesce(p->>'note', '')), 500),
        auth.uid()
      );
    end if;
  else
    insert into public.sales_motivation_rules (
      agent_code, agent_name, base_salary, sales_pct, plan_amount, plan_bonus, over_plan_pct,
      client_bonus, max_return_pct, return_penalty_pct, note, active, updated_at, updated_by
    ) values (
      v_agent, v_name,
      greatest(coalesce((p->>'base_salary')::numeric, 0), 0),
      greatest(coalesce((p->>'sales_pct')::numeric, 0), 0),
      greatest(coalesce((p->>'plan_amount')::numeric, 0), 0),
      greatest(coalesce((p->>'plan_bonus')::numeric, 0), 0),
      greatest(coalesce((p->>'over_plan_pct')::numeric, 0), 0),
      greatest(coalesce((p->>'client_bonus')::numeric, 0), 0),
      greatest(coalesce((p->>'max_return_pct')::numeric, 5), 0),
      greatest(coalesce((p->>'return_penalty_pct')::numeric, 0), 0),
      left(btrim(coalesce(p->>'note', '')), 500),
      true, now(), auth.uid()
    )
    on conflict (agent_code) where agent_code is not null do update set
      agent_name = excluded.agent_name,
      base_salary = excluded.base_salary,
      sales_pct = excluded.sales_pct,
      plan_amount = excluded.plan_amount,
      plan_bonus = excluded.plan_bonus,
      over_plan_pct = excluded.over_plan_pct,
      client_bonus = excluded.client_bonus,
      max_return_pct = excluded.max_return_pct,
      return_penalty_pct = excluded.return_penalty_pct,
      note = excluded.note,
      active = true,
      updated_at = now(),
      updated_by = auth.uid();
  end if;

  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, new_data, note)
  values (
    auth.uid(), coalesce(v_uname, 'Менеджер'), 'sales', 'sales_motivation_rules', coalesce(v_agent, 'default'), 'update',
    p, case when v_agent is null then 'Обновлено общее правило мотивации продаж' else 'Обновлено правило мотивации: ' || v_name end
  );

  return jsonb_build_object('ok', true);
end $$;

create or replace function public.sales_motivation_my(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_month text := coalesce(nullif(btrim(p->>'month'), ''), to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM'));
  v_pid bigint := nullif(btrim(coalesce(p->>'person_id', '')), '')::bigint;
  v_my_pid bigint;
  v_codes text[];
  v_board jsonb;
  v_row jsonb;
begin
  if not app_private.me_active() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  select person_id into v_my_pid from public.app_users where user_id = auth.uid();
  if v_pid is not null and v_pid <> coalesce(v_my_pid, -1) then
    if not (app_private.is_owner() or app_private.acc_view_any(array['salary.sheet','sales.orders'])) then
      v_pid := v_my_pid;
    end if;
  else
    v_pid := v_my_pid;
  end if;

  v_codes := app_private.user_agent_codes(auth.uid(), v_pid);
  if coalesce(array_length(v_codes, 1), 0) = 0 then
    return jsonb_build_object('has_sales', false, 'month', v_month);
  end if;

  v_board := public.sales_motivation_board(jsonb_build_object('month', v_month));
  select elem into v_row
  from jsonb_array_elements(coalesce(v_board->'rows', '[]'::jsonb)) elem
  where elem->>'agent_code' = any(v_codes)
  limit 1;

  if v_row is null then
    return jsonb_build_object('has_sales', false, 'month', v_month);
  end if;
  return jsonb_build_object('has_sales', true, 'month', v_month, 'row', v_row);
end $$;

revoke all on function public.sales_motivation_board(jsonb) from public, anon;
grant execute on function public.sales_motivation_board(jsonb) to authenticated;
revoke all on function public.sales_motivation_rule_save(jsonb) from public, anon;
grant execute on function public.sales_motivation_rule_save(jsonb) to authenticated;
revoke all on function public.sales_motivation_my(jsonb) from public, anon;
grant execute on function public.sales_motivation_my(jsonb) to authenticated;

-- Populate initial stock cache right away
select app_private.stock_cache_rebuild();
