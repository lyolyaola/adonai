-- Заказы торговых (Оля, 19.12.2026): торговый входит на Адонай и создаёт заказы для клиентов своих маршрутов.
-- Товары, цены, агенты, маршруты и клиенты один раз переносятся из один-эс (code_1c), дальше их ведёт Адонай.
-- Остатки будут после инвентаризации (Оля: начальные остатки по инвентаризации, не из один-эс).

create table if not exists public.goods_groups (
  id bigint generated always as identity primary key,
  code_1c text unique,
  name text not null,
  parent_id bigint references public.goods_groups(id) on delete set null,
  sort int not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.goods (
  id bigint generated always as identity primary key,
  code_1c text unique,
  article text,
  name text not null,
  unit text not null default 'шт',
  group_id bigint references public.goods_groups(id) on delete set null,
  price numeric(12,2) not null default 0 check (price >= 0),
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists goods_group on public.goods(group_id);

-- Торговый агент. user_id — его вход на сайт (видит только свои заказы).
create table if not exists public.sales_agents (
  id bigint generated always as identity primary key,
  code_1c text unique,
  name text not null,
  user_id uuid unique references public.app_users(user_id) on delete set null,
  employee_id bigint references public.employees(id) on delete set null,
  phone text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.sales_routes (
  id bigint generated always as identity primary key,
  code_1c text unique,
  name text not null,
  agent_id bigint references public.sales_agents(id) on delete set null,
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists sales_routes_agent on public.sales_routes(agent_id);

create table if not exists public.route_clients (
  route_id bigint not null references public.sales_routes(id) on delete cascade,
  counterparty_id bigint not null references public.counterparties(id) on delete cascade,
  sort int not null default 0,
  primary key (route_id, counterparty_id)
);
create index if not exists route_clients_cp on public.route_clients(counterparty_id);

create sequence if not exists public.sales_order_no;
create table if not exists public.sales_orders (
  id bigint generated always as identity primary key,
  no text not null unique default ('З-' || lpad(nextval('public.sales_order_no')::text, 6, '0')),
  order_date date not null default (now() at time zone 'Europe/Kyiv')::date,
  ship_date date,
  agent_id bigint references public.sales_agents(id),
  route_id bigint references public.sales_routes(id),
  counterparty_id bigint not null references public.counterparties(id),
  status text not null default 'new' check (status in ('new','accepted','shipped','cancelled')),
  comment text,
  total numeric(14,2) not null default 0,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists sales_orders_date on public.sales_orders(order_date desc);
create index if not exists sales_orders_agent on public.sales_orders(agent_id, order_date desc);
create index if not exists sales_orders_cp on public.sales_orders(counterparty_id);

create table if not exists public.sales_order_lines (
  id bigint generated always as identity primary key,
  order_id bigint not null references public.sales_orders(id) on delete cascade,
  goods_id bigint not null references public.goods(id),
  qty numeric(12,3) not null check (qty > 0),
  price numeric(12,2) not null check (price >= 0),
  sum numeric(14,2) generated always as (round(qty * price, 2)) stored,
  sort int not null default 0
);
create index if not exists sales_order_lines_order on public.sales_order_lines(order_id);

-- Чтение: раздел «Продажи» (агент видит только свои заказы). Запись только через функции ниже.
alter table public.goods_groups enable row level security;
alter table public.goods enable row level security;
alter table public.sales_agents enable row level security;
alter table public.sales_routes enable row level security;
alter table public.route_clients enable row level security;
alter table public.sales_orders enable row level security;
alter table public.sales_order_lines enable row level security;

create or replace function app_private.my_agent() returns bigint language sql stable security definer set search_path to '' as $$
  select a.id from public.sales_agents a join public.app_users u on u.user_id = a.user_id
  where a.user_id = auth.uid() and u.status = 'active' and u.role <> 'owner' and not u.is_admin and not u.is_director $$;

-- Видит все заказы: владелец, админ, директор, и «Продажи» без привязки к агенту (менеджер).
create or replace function app_private.sales_all() returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.has_section('sales') and app_private.my_agent() is null $$;

create policy "goods groups read" on public.goods_groups for select to authenticated using (
  (select app_private.has_section('sales')) or (select app_private.has_section('stock')) or (select app_private.has_section('production')));
create policy "goods read" on public.goods for select to authenticated using (
  (select app_private.has_section('sales')) or (select app_private.has_section('stock')) or (select app_private.has_section('production')));
create policy "agents read" on public.sales_agents for select to authenticated using (
  (select app_private.sales_all()) or id = (select app_private.my_agent()));
create policy "routes read" on public.sales_routes for select to authenticated using (
  (select app_private.sales_all()) or agent_id = (select app_private.my_agent()));
create policy "route clients read" on public.route_clients for select to authenticated using (
  (select app_private.sales_all()) or route_id in (select r.id from public.sales_routes r where r.agent_id = (select app_private.my_agent())));
create policy "orders read" on public.sales_orders for select to authenticated using (
  (select app_private.sales_all()) or (agent_id is not null and agent_id = (select app_private.my_agent())));
create policy "order lines read" on public.sales_order_lines for select to authenticated using (
  order_id in (select o.id from public.sales_orders o));
grant select on public.goods_groups, public.goods, public.sales_agents, public.sales_routes, public.route_clients,
  public.sales_orders, public.sales_order_lines to authenticated;

-- Журнал регистрации и защита от удаления заказов.
create trigger audit_row after insert or update or delete on public.goods for each row execute function app_private.audit_row('sales', '');
create trigger audit_row after insert or update or delete on public.sales_agents for each row execute function app_private.audit_row('sales', '');
create trigger audit_row after insert or update or delete on public.sales_routes for each row execute function app_private.audit_row('sales', '');
create trigger audit_row after insert or update or delete on public.sales_orders for each row execute function app_private.audit_row('sales', 'total');
create trigger no_delete before delete on public.sales_orders for each row execute function app_private.no_delete();

-- Может ли править справочники (товары, агенты, маршруты) и принимать заказы.
create or replace function app_private.sales_manage() returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.is_boss() or (app_private.has_section('sales') and app_private.my_agent() is null
    and not exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.is_director)) $$;

-- Клиенты для заказа: агенту — клиенты его маршрутов, менеджеру — ещё и все покупатели и свои точки.
create or replace function public.sales_clients(p jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_ag bigint := app_private.my_agent(); v_q text := lower(btrim(coalesce(p->>'q','')));
begin
  if not app_private.has_section('sales') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return coalesce((select jsonb_agg(x order by x->>'route' nulls last, (x->>'sort')::int, x->>'name') from (
    select jsonb_build_object('id', c.id, 'name', c.name, 'code', c.code, 'kind', c.kind,
      'route_id', rc.route_id, 'route', r.name, 'sort', coalesce(rc.sort, 0)) x
    from public.counterparties c
    left join lateral (select rc.route_id, rc.sort from public.route_clients rc join public.sales_routes r2 on r2.id = rc.route_id
      where rc.counterparty_id = c.id and (v_ag is null or r2.agent_id = v_ag) order by rc.sort limit 1) rc on true
    left join public.sales_routes r on r.id = rc.route_id
    where (rc.route_id is not null or (v_ag is null and c.kind in ('buyer','external','shop')))
      and (v_q = '' or lower(c.name) like '%' || v_q || '%' or c.code like v_q || '%')
    limit 2000) s), '[]');
end $$;

-- Товары для заказа (только действующие).
create or replace function public.sales_catalog(p jsonb default '{}') returns jsonb
language sql stable security definer set search_path to '' as $$
  select case when not app_private.has_section('sales') then null else coalesce((select jsonb_agg(jsonb_build_object(
    'id', g.id, 'name', g.name, 'article', g.article, 'unit', g.unit, 'price', g.price, 'group', gg.name, 'active', g.active)
    order by gg.sort, gg.name nulls last, g.sort, g.name)
  from public.goods g left join public.goods_groups gg on gg.id = g.group_id
  where g.active or coalesce((p->>'all')::boolean, false)), '[]') end $$;

-- Журнал заказов.
create or replace function public.sales_orders_list(p jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_ag bigint := app_private.my_agent();
  v_from date := coalesce(nullif(p->>'from','')::date, (now() at time zone 'Europe/Kyiv')::date);
  v_to date := coalesce(nullif(p->>'to','')::date, v_from);
  v_q text := lower(btrim(coalesce(p->>'q',''))); v_st text := nullif(p->>'status','');
  v_agent bigint := nullif(p->>'agent','')::bigint;
begin
  if not app_private.has_section('sales') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return jsonb_build_object('me_agent', v_ag, 'manage', app_private.sales_manage(), 'rows', coalesce((select jsonb_agg(jsonb_build_object(
    'id', o.id, 'no', o.no, 'date', o.order_date, 'ship', o.ship_date, 'status', o.status, 'total', o.total,
    'cp_id', o.counterparty_id, 'cp', c.name, 'agent', a.name, 'route', r.name, 'comment', o.comment,
    'lines', (select count(*) from public.sales_order_lines l where l.order_id = o.id)) order by o.order_date desc, o.id desc)
    from public.sales_orders o join public.counterparties c on c.id = o.counterparty_id
    left join public.sales_agents a on a.id = o.agent_id left join public.sales_routes r on r.id = o.route_id
    where o.order_date between v_from and v_to
      and (v_ag is null or o.agent_id = v_ag)
      and (v_agent is null or o.agent_id = v_agent)
      and (v_st is null or o.status = v_st)
      and (v_q = '' or lower(c.name) like '%' || v_q || '%' or lower(o.no) like '%' || v_q || '%')), '[]'));
end $$;

create or replace function public.sales_order_get(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_ag bigint := app_private.my_agent(); r jsonb;
begin
  if not app_private.has_section('sales') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select jsonb_build_object('id', o.id, 'no', o.no, 'date', o.order_date, 'ship', o.ship_date, 'status', o.status, 'total', o.total,
    'cp_id', o.counterparty_id, 'cp', c.name, 'agent_id', o.agent_id, 'agent', a.name, 'route_id', o.route_id, 'route', r.name,
    'comment', o.comment, 'created_at', o.created_at,
    'can_edit', (o.status = 'new' and (v_ag is null or o.agent_id = v_ag) and not coalesce(app_private.is_director(), false))
      or (o.status = 'accepted' and app_private.sales_manage()),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('goods_id', l.goods_id, 'name', g.name, 'unit', g.unit,
       'qty', l.qty, 'price', l.price, 'sum', l.sum) order by l.sort, l.id)
       from public.sales_order_lines l join public.goods g on g.id = l.goods_id where l.order_id = o.id), '[]')) into r
  from public.sales_orders o join public.counterparties c on c.id = o.counterparty_id
  left join public.sales_agents a on a.id = o.agent_id left join public.sales_routes r on r.id = o.route_id
  where o.id = p_id and (v_ag is null or o.agent_id = v_ag);
  return r;
end $$;

-- Создать или изменить заказ. Цена берётся из справочника товаров, торговый её не меняет.
create or replace function public.sales_order_save(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare v_ag bigint := app_private.my_agent(); v_mgr boolean := app_private.sales_manage();
  v_id bigint := nullif(p->>'id','')::bigint; v_cp bigint := nullif(p->>'counterparty_id','')::bigint;
  v_route bigint; v_agent bigint; o record; l jsonb; v_g record; n int := 0; v_qty numeric;
begin
  if not app_private.has_section('sales') or coalesce(app_private.is_director(), false) then
    raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_cp is null then raise exception using errcode = '22023', message = 'no_client'; end if;
  if jsonb_typeof(p->'lines') <> 'array' or jsonb_array_length(p->'lines') = 0 then
    raise exception using errcode = '22023', message = 'no_lines'; end if;
  -- Клиент агента должен быть на его маршруте.
  if v_ag is not null then
    select rc.route_id into v_route from public.route_clients rc join public.sales_routes r on r.id = rc.route_id
      where rc.counterparty_id = v_cp and r.agent_id = v_ag and (nullif(p->>'route_id','') is null or rc.route_id = (p->>'route_id')::bigint)
      order by rc.sort limit 1;
    if v_route is null then raise exception using errcode = '42501', message = 'not_your_client'; end if;
    v_agent := v_ag;
  else
    v_route := nullif(p->>'route_id','')::bigint;
    v_agent := coalesce(nullif(p->>'agent_id','')::bigint, (select r.agent_id from public.sales_routes r where r.id = v_route));
  end if;
  if v_id is null then
    insert into public.sales_orders (counterparty_id, route_id, agent_id, ship_date, comment)
    values (v_cp, v_route, v_agent, nullif(p->>'ship','')::date, nullif(btrim(coalesce(p->>'comment','')), ''))
    returning id into v_id;
  else
    select * into o from public.sales_orders where id = v_id for update;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
    if not ((o.status = 'new' and (v_ag is null or o.agent_id = v_ag)) or (o.status = 'accepted' and v_mgr)) then
      raise exception using errcode = '42501', message = 'locked'; end if;
    update public.sales_orders set counterparty_id = v_cp, route_id = v_route, agent_id = v_agent,
      ship_date = nullif(p->>'ship','')::date, comment = nullif(btrim(coalesce(p->>'comment','')), ''), updated_at = now()
    where id = v_id;
    delete from public.sales_order_lines where order_id = v_id;
  end if;
  for l in select * from jsonb_array_elements(p->'lines') loop
    v_qty := nullif(l->>'qty','')::numeric;
    if v_qty is null or v_qty <= 0 then continue; end if;
    select id, price, active into v_g from public.goods where id = (l->>'goods_id')::bigint;
    if not found or not v_g.active then raise exception using errcode = '22023', message = 'bad_goods'; end if;
    n := n + 1;
    insert into public.sales_order_lines (order_id, goods_id, qty, price, sort) values (v_id, v_g.id, v_qty, v_g.price, n);
  end loop;
  if n = 0 then raise exception using errcode = '22023', message = 'no_lines'; end if;
  update public.sales_orders set total = (select coalesce(sum(sum), 0) from public.sales_order_lines where order_id = v_id) where id = v_id;
  return public.sales_order_get(v_id);
end $$;

-- Статус: торговый может только отменить свой новый заказ; принять, отгрузить, отменить — менеджер и владелец.
create or replace function public.sales_order_status(p_id bigint, p_status text) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare v_ag bigint := app_private.my_agent(); o record;
begin
  if not app_private.has_section('sales') or coalesce(app_private.is_director(), false) then
    raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into o from public.sales_orders where id = p_id for update;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  if p_status not in ('new','accepted','shipped','cancelled') then raise exception using errcode = '22023', message = 'bad_status'; end if;
  if v_ag is not null then
    if not (o.agent_id = v_ag and o.status = 'new' and p_status = 'cancelled') then
      raise exception using errcode = '42501', message = 'not_allowed'; end if;
  elsif not app_private.sales_manage() then raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  update public.sales_orders set status = p_status, updated_at = now() where id = p_id;
  return public.sales_order_get(p_id);
end $$;

-- Торговые и маршруты (для владельца и менеджера).
create or replace function public.sales_setup(p jsonb default '{}') returns jsonb
language plpgsql security definer set search_path to '' as $$
declare v_a text := coalesce(p->>'action','list'); v_id bigint;
begin
  if v_a = 'list' then
    if not app_private.sales_all() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    return jsonb_build_object('manage', app_private.sales_manage(),
      'agents', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'phone', a.phone, 'active', a.active,
         'user_id', a.user_id, 'user', u.full_name, 'code_1c', a.code_1c,
         'routes', (select count(*) from public.sales_routes r where r.agent_id = a.id)) order by a.active desc, a.name)
         from public.sales_agents a left join public.app_users u on u.user_id = a.user_id), '[]'),
      'routes', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'agent_id', r.agent_id, 'active', r.active,
         'clients', (select count(*) from public.route_clients rc where rc.route_id = r.id)) order by r.sort, r.name)
         from public.sales_routes r), '[]'),
      'users', coalesce((select jsonb_agg(jsonb_build_object('id', u.user_id, 'name', coalesce(u.full_name, u.email)) order by u.full_name)
         from public.app_users u where u.status = 'active' and u.role <> 'owner' and not u.is_admin and not u.is_director
           and app_private.sales_manage()), '[]'));
  end if;
  if not app_private.sales_manage() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_a = 'agent' then
    v_id := nullif(p->>'id','')::bigint;
    if length(btrim(coalesce(p->>'name',''))) < 2 then raise exception using errcode = '22023', message = 'bad_name'; end if;
    if v_id is null then
      insert into public.sales_agents (name, phone, user_id, active) values (btrim(p->>'name'), nullif(btrim(coalesce(p->>'phone','')),''),
        nullif(p->>'user_id','')::uuid, coalesce((p->>'active')::boolean, true)) returning id into v_id;
    else
      update public.sales_agents set name = btrim(p->>'name'), phone = nullif(btrim(coalesce(p->>'phone','')),''),
        user_id = nullif(p->>'user_id','')::uuid, active = coalesce((p->>'active')::boolean, true), updated_at = now() where id = v_id;
    end if;
    -- Торговому нужен раздел «Продажи».
    update public.app_users set sections = array_append(coalesce(sections, '{}'), 'sales')
      where user_id = nullif(p->>'user_id','')::uuid and not ('sales' = any(coalesce(sections, '{}')));
    return jsonb_build_object('id', v_id);
  elsif v_a = 'route' then
    v_id := nullif(p->>'id','')::bigint;
    if length(btrim(coalesce(p->>'name',''))) < 2 then raise exception using errcode = '22023', message = 'bad_name'; end if;
    if v_id is null then
      insert into public.sales_routes (name, agent_id, active) values (btrim(p->>'name'), nullif(p->>'agent_id','')::bigint,
        coalesce((p->>'active')::boolean, true)) returning id into v_id;
    else
      update public.sales_routes set name = btrim(p->>'name'), agent_id = nullif(p->>'agent_id','')::bigint,
        active = coalesce((p->>'active')::boolean, true), updated_at = now() where id = v_id;
    end if;
    return jsonb_build_object('id', v_id);
  elsif v_a = 'route_clients' then
    v_id := (p->>'id')::bigint;
    delete from public.route_clients where route_id = v_id;
    insert into public.route_clients (route_id, counterparty_id, sort)
      select v_id, (x.v)::bigint, x.n from jsonb_array_elements_text(coalesce(p->'clients','[]')) with ordinality x(v, n)
      on conflict do nothing;
    return jsonb_build_object('id', v_id);
  elsif v_a = 'route_get' then
    return (select jsonb_build_object('id', r.id, 'name', r.name, 'agent_id', r.agent_id, 'active', r.active,
      'clients', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'code', c.code) order by rc.sort)
        from public.route_clients rc join public.counterparties c on c.id = rc.counterparty_id where rc.route_id = r.id), '[]'))
      from public.sales_routes r where r.id = (p->>'id')::bigint);
  elsif v_a = 'goods' then
    v_id := nullif(p->>'id','')::bigint;
    if length(btrim(coalesce(p->>'name',''))) < 2 then raise exception using errcode = '22023', message = 'bad_name'; end if;
    if v_id is null then
      insert into public.goods (name, unit, price, article, active) values (btrim(p->>'name'), coalesce(nullif(btrim(p->>'unit'),''),'шт'),
        coalesce(nullif(p->>'price','')::numeric, 0), nullif(btrim(coalesce(p->>'article','')),''), coalesce((p->>'active')::boolean, true)) returning id into v_id;
    else
      update public.goods set name = btrim(p->>'name'), unit = coalesce(nullif(btrim(p->>'unit'),''),'шт'),
        price = coalesce(nullif(p->>'price','')::numeric, 0), article = nullif(btrim(coalesce(p->>'article','')),''),
        active = coalesce((p->>'active')::boolean, true), updated_at = now() where id = v_id;
    end if;
    return jsonb_build_object('id', v_id);
  end if;
  raise exception using errcode = '22023', message = 'bad_action';
end $$;

revoke all on function public.sales_clients(jsonb), public.sales_catalog(jsonb), public.sales_orders_list(jsonb), public.sales_order_get(bigint),
  public.sales_order_save(jsonb), public.sales_order_status(bigint, text), public.sales_setup(jsonb) from public, anon;
grant execute on function public.sales_clients(jsonb), public.sales_catalog(jsonb), public.sales_orders_list(jsonb), public.sales_order_get(bigint),
  public.sales_order_save(jsonb), public.sales_order_status(bigint, text), public.sales_setup(jsonb) to authenticated;

-- Сайт узнаёт, что вошёл торговый: показывает ему только «Заказы».
create or replace function app_private.my_access() returns json language sql stable security definer set search_path to '' as $$
  select case when u.status = 'active' then json_build_object('role', u.role, 'admin', u.is_admin,
    'accountant', u.is_accountant,
    'director', (u.is_director and u.role is distinct from 'owner'),
    'journal', (u.role = 'owner' or u.is_admin or u.journal_all or u.is_director),
    'sections', s.secs,
    'title', u.site_title,
    'home', h.blocks,
    'charts', coalesce(h.charts, app_private.home_default_charts(s.secs, u.role = 'owner' or u.is_admin or u.is_accountant or u.is_director)),
    'charts_default', h.charts is null,
    'agent', app_private.my_agent()) end
  from public.app_users u
  cross join lateral (select case when u.role = 'owner' or u.is_admin or u.is_director then app_private.all_sections() else u.sections end secs) s
  left join public.user_home h on h.user_id = u.user_id
  where u.user_id = auth.uid() $$;

select app_private.ro_guard_all();
