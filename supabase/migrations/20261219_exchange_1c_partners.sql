-- Организации, контрагенты и договоры из один-эс (Оля, 19.12: «добавить все организации… чтобы сходилось с нашими», «и контрагенты точно так же»).
-- Тип цен в один-эс стоит в договоре контрагента: цена клиенту на Адонае = цена по типу цен его договора.
-- Только связываем с нашими по коду ЕДРПОУ/ИПН, новых контрагентов и организаций не создаём.

create or replace function app_private.tax_key(p_edrpou text, p_inn text) returns text
language sql immutable set search_path to '' as $$
  select coalesce(
    nullif(case when regexp_replace(coalesce(p_edrpou,''), '\D', '', 'g') ~ '^(\d{8}|\d{10})$' then regexp_replace(p_edrpou, '\D', '', 'g') end, ''),
    nullif(case when regexp_replace(coalesce(p_inn,''), '\D', '', 'g') ~ '^\d{10}$' then regexp_replace(p_inn, '\D', '', 'g') end, ''))
$$;

create table if not exists public.onec_orgs (
  id bigint generated always as identity primary key,
  code_1c text not null unique, code text, name text not null, edrpou text, inn text,
  tax_key text, company_id uuid references public.bank_companies(id), deleted boolean not null default false,
  updated_at timestamptz not null default now());

create table if not exists public.onec_partners (
  id bigint generated always as identity primary key,
  code_1c text not null unique, code text, name text not null, full_name text, edrpou text, inn text,
  tax_key text, parent_1c text, main_contract_1c text, deleted boolean not null default false,
  counterparty_id bigint references public.counterparties(id), updated_at timestamptz not null default now());
create index if not exists onec_partners_cp on public.onec_partners(counterparty_id);
create index if not exists onec_partners_tax on public.onec_partners(tax_key);

create table if not exists public.onec_contracts (
  id bigint generated always as identity primary key,
  code_1c text not null unique, partner_1c text, org_1c text, code text, name text, kind text,
  price_type_id bigint references public.price_types(id), deleted boolean not null default false,
  updated_at timestamptz not null default now());
create index if not exists onec_contracts_partner on public.onec_contracts(partner_1c);

alter table public.onec_orgs enable row level security;
alter table public.onec_partners enable row level security;
alter table public.onec_contracts enable row level security;
drop policy if exists onec_orgs_read on public.onec_orgs;
drop policy if exists onec_partners_read on public.onec_partners;
drop policy if exists onec_contracts_read on public.onec_contracts;
create policy onec_orgs_read on public.onec_orgs for select to authenticated using (app_private.is_boss());
create policy onec_partners_read on public.onec_partners for select to authenticated using (app_private.is_boss());
create policy onec_contracts_read on public.onec_contracts for select to authenticated using (app_private.is_boss());
grant select on public.onec_orgs, public.onec_partners, public.onec_contracts to authenticated;
revoke insert, update, delete on public.onec_orgs, public.onec_partners, public.onec_contracts from authenticated, anon;

-- Тип цен клиента: из основного договора, иначе из любого действующего договора с типом цен.
create or replace function app_private.client_price_type(p_cp bigint) returns bigint
language sql stable security definer set search_path to '' as $$
  select c.price_type_id
  from public.onec_partners p join public.onec_contracts c on c.partner_1c = p.code_1c
  where p.counterparty_id = p_cp and not p.deleted and not c.deleted and c.price_type_id is not null
  order by (c.code_1c = p.main_contract_1c) desc, (c.kind ilike '%покуп%') desc, c.updated_at desc
  limit 1
$$;

create or replace function app_private.exchange_1c_apply_partners(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare n_o int := 0; n_p int := 0; n_c int := 0;
begin
  if p ? 'orgs' then
    insert into public.onec_orgs (code_1c, code, name, edrpou, inn, tax_key, deleted)
    select x->>'id', left(x->>'code', 30), left(x->>'name', 300), left(x->>'edrpou', 20), left(x->>'inn', 20),
      app_private.tax_key(x->>'edrpou', x->>'inn'), coalesce((x->>'deleted')::boolean, false)
    from jsonb_array_elements(p->'orgs') x where coalesce(x->>'id','') <> '' and coalesce(x->>'name','') <> ''
    on conflict (code_1c) do update set code = excluded.code, name = excluded.name, edrpou = excluded.edrpou, inn = excluded.inn,
      tax_key = excluded.tax_key, deleted = excluded.deleted, updated_at = now();
    get diagnostics n_o = row_count;
    update public.onec_orgs o set company_id = b.id from public.bank_companies b
      where b.tax_id = o.tax_key and o.company_id is distinct from b.id;
    update public.onec_orgs o set company_id = null where o.company_id is not null
      and not exists (select 1 from public.bank_companies b where b.id = o.company_id and b.tax_id = o.tax_key);
  end if;
  if p ? 'partners' then
    insert into public.onec_partners (code_1c, code, name, full_name, edrpou, inn, tax_key, parent_1c, main_contract_1c, deleted)
    select x->>'id', left(x->>'code', 30), left(x->>'name', 300), left(x->>'full', 500), left(x->>'edrpou', 20), left(x->>'inn', 20),
      app_private.tax_key(x->>'edrpou', x->>'inn'), nullif(x->>'parent', ''), nullif(x->>'main', ''), coalesce((x->>'deleted')::boolean, false)
    from jsonb_array_elements(p->'partners') x where coalesce(x->>'id','') <> '' and coalesce(x->>'name','') <> ''
    on conflict (code_1c) do update set code = excluded.code, name = excluded.name, full_name = excluded.full_name, edrpou = excluded.edrpou,
      inn = excluded.inn, tax_key = excluded.tax_key, parent_1c = excluded.parent_1c, main_contract_1c = excluded.main_contract_1c,
      deleted = excluded.deleted, updated_at = now();
    get diagnostics n_p = row_count;
    -- Связь с нашим контрагентом только по коду ЕДРПОУ/ИПН (одинаковый код у нас один).
    update public.onec_partners o set counterparty_id = c.id from public.counterparties c
      where c.code = o.tax_key and o.counterparty_id is distinct from c.id;
    update public.onec_partners o set counterparty_id = null where o.counterparty_id is not null
      and not exists (select 1 from public.counterparties c where c.id = o.counterparty_id and c.code = o.tax_key);
  end if;
  if p ? 'contracts' then
    insert into public.onec_contracts (code_1c, partner_1c, org_1c, code, name, kind, price_type_id, deleted)
    select x->>'id', nullif(x->>'partner', ''), nullif(x->>'org', ''), left(x->>'code', 30), left(x->>'name', 300), left(x->>'kind', 60),
      (select t.id from public.price_types t where t.code_1c = x->>'price_type'), coalesce((x->>'deleted')::boolean, false)
    from jsonb_array_elements(p->'contracts') x where coalesce(x->>'id','') <> ''
    on conflict (code_1c) do update set partner_1c = excluded.partner_1c, org_1c = excluded.org_1c, code = excluded.code, name = excluded.name,
      kind = excluded.kind, price_type_id = excluded.price_type_id, deleted = excluded.deleted, updated_at = now();
    get diagnostics n_c = row_count;
  end if;
  return jsonb_build_object('orgs', n_o, 'partners', n_p, 'contracts', n_c,
    'orgs_matched', (select count(*) from public.onec_orgs where company_id is not null and not deleted),
    'partners_matched', (select count(*) from public.onec_partners where counterparty_id is not null and not deleted));
end $$;
revoke all on function app_private.exchange_1c_apply_partners(jsonb) from public, anon, authenticated;

-- Существующий приём: если пришли организации/контрагенты/договоры — разбираем их, иначе как раньше.
do $$
declare d text := pg_get_functiondef('public.exchange_1c_apply(jsonb)'::regprocedure);
begin
  if position('exchange_1c_apply_partners' in d) = 0 then
    d := replace(d, E'begin\n  for r in select', E'begin\n  if p ? ''orgs'' or p ? ''partners'' or p ? ''contracts'' then\n    return app_private.exchange_1c_apply_partners(p);\n  end if;\n  for r in select');
    execute d;
  end if;
end $$;

-- Каталог для заказа: с клиентом — цена по типу цен его договора, без клиента или без цены — общая цена.
create or replace function public.sales_catalog(p jsonb default '{}'::jsonb) returns jsonb
language sql stable security definer set search_path to '' as $$
  with t as (select app_private.client_price_type(nullif(p->>'client','')::bigint) pt)
  select case when not app_private.has_section('sales') then null else coalesce((select jsonb_agg(jsonb_build_object(
    'id', g.id, 'name', g.name, 'article', g.article, 'unit', g.unit,
    'price', coalesce((select gp.price from public.goods_prices gp, t where gp.goods_id = g.id and gp.price_type_id = t.pt), g.price),
    'group', gg.name, 'active', g.active, 'stock_1c', g.stock_1c)
    order by gg.sort, gg.name nulls last, g.sort, g.name)
  from public.goods g left join public.goods_groups gg on gg.id = g.group_id
  where g.active or coalesce((p->>'all')::boolean, false)), '[]') end $$;

do $$
declare d text := pg_get_functiondef('public.sales_order_save(jsonb)'::regprocedure);
begin
  if position('client_price_type' in d) = 0 then
    d := replace(d, 'v_g record; n int := 0; v_qty numeric;', 'v_g record; n int := 0; v_qty numeric; v_pt bigint; v_price numeric;');
    d := replace(d, E'  for l in select * from jsonb_array_elements(p->''lines'') loop',
      E'  v_pt := app_private.client_price_type(v_cp);\n  for l in select * from jsonb_array_elements(p->''lines'') loop');
    d := replace(d, E'    n := n + 1;\n    insert into public.sales_order_lines (order_id, goods_id, qty, price, sort) values (v_id, v_g.id, v_qty, v_g.price, n);',
      E'    v_price := coalesce((select gp.price from public.goods_prices gp where gp.goods_id = v_g.id and gp.price_type_id = v_pt), v_g.price);\n    n := n + 1;\n    insert into public.sales_order_lines (order_id, goods_id, qty, price, sort) values (v_id, v_g.id, v_qty, v_price, n);');
    if position('v_price := coalesce' in d) = 0 then raise exception 'sales_order_save patch failed'; end if;
    execute d;
  end if;
end $$;

-- В окне «Обмен с один-эс»: сколько пришло и сколько сошлось с нашими.
create or replace function public.exchange_1c_match() returns jsonb
language sql stable security definer set search_path to '' as $$
  select case when not app_private.is_boss() then null else jsonb_build_object(
    'orgs', (select count(*) from public.onec_orgs where not deleted),
    'orgs_matched', (select count(*) from public.onec_orgs where not deleted and company_id is not null),
    'orgs_missing', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'code', tax_key) order by name) from public.onec_orgs where not deleted and company_id is null), '[]'),
    'ours_missing', coalesce((select jsonb_agg(jsonb_build_object('name', b.name, 'code', b.tax_id) order by b.name) from public.bank_companies b
       where not exists (select 1 from public.onec_orgs o where o.company_id = b.id and not o.deleted)), '[]'),
    'partners', (select count(*) from public.onec_partners where not deleted),
    'partners_matched', (select count(*) from public.onec_partners where not deleted and counterparty_id is not null),
    'partners_no_code', (select count(*) from public.onec_partners where not deleted and tax_key is null),
    'contracts', (select count(*) from public.onec_contracts where not deleted),
    'contracts_priced', (select count(*) from public.onec_contracts where not deleted and price_type_id is not null)) end $$;
grant execute on function public.exchange_1c_match() to authenticated;

-- 12:15 UTC: в один-эс у организаций ЕДРПОУ/ИНН пустые → запасное сведение по названию (миграции exchange_1c_org_name_key, exchange_1c_org_name_match):
-- app_private.org_name_key(name): фамилия + инициалы / слова названия; app_private.exchange_1c_match_orgs() — только единственные совпадения.
