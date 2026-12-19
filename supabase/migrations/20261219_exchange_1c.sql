-- Обмен с один-эс (Оля, 19.12.2026): один-эс сам отправляет на Адонай товары, цены и остатки
-- по протоколу «Обмен с WEB-сайтом» (CommerceML 2, 1С-Битрикс). Обратно в один-эс ничего не уходит.
-- Принимает Edge Function exchange-1c. Логин и пароль Оля задаёт на сайте; хранится только хеш пароля.

create table if not exists app_private.exchange_1c_settings (
  id int primary key default 1 check (id = 1),
  login text not null default '1c',
  pass_hash text,
  price_type_id bigint,
  updated_at timestamptz not null default now()
);
insert into app_private.exchange_1c_settings (id) values (1) on conflict do nothing;

create table if not exists app_private.exchange_1c_sessions (
  token text primary key,
  created_at timestamptz not null default now()
);
create table if not exists app_private.exchange_1c_files (
  id bigint generated always as identity primary key,
  token text not null,
  name text not null,
  seq int not null,
  data text not null,
  created_at timestamptz not null default now()
);
create index if not exists exchange_1c_files_tn on app_private.exchange_1c_files(token, name, seq);
create table if not exists public.exchange_1c_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  kind text not null,
  mode text not null,
  filename text,
  bytes int,
  ok boolean not null default true,
  note text
);
create index if not exists exchange_1c_log_at on public.exchange_1c_log(at desc);
alter table public.exchange_1c_log enable row level security;
create policy "exchange log read" on public.exchange_1c_log for select to authenticated using ((select app_private.is_boss()));
grant select on public.exchange_1c_log to authenticated;

-- Типы цен из один-эс и цены по каждому типу. goods.price — цена выбранного типа (для торговых).
create table if not exists public.price_types (
  id bigint generated always as identity primary key,
  code_1c text unique,
  name text not null,
  created_at timestamptz not null default now()
);
create table if not exists public.goods_prices (
  goods_id bigint not null references public.goods(id) on delete cascade,
  price_type_id bigint not null references public.price_types(id) on delete cascade,
  price numeric(12,2) not null,
  updated_at timestamptz not null default now(),
  primary key (goods_id, price_type_id)
);
alter table public.price_types enable row level security;
alter table public.goods_prices enable row level security;
create policy "price types read" on public.price_types for select to authenticated using (
  (select app_private.has_section('sales')) or (select app_private.has_section('stock')));
create policy "goods prices read" on public.goods_prices for select to authenticated using (
  (select app_private.has_section('sales')) or (select app_private.has_section('stock')));
grant select on public.price_types, public.goods_prices to authenticated;

-- Остаток из один-эс — только для сравнения, пока работаем параллельно. Свои остатки Адонай считает сам.
alter table public.goods add column if not exists stock_1c numeric(14,3);
alter table public.goods add column if not exists stock_1c_at timestamptz;

-- Пароль для один-эс (задаёт владелец на сайте).
create or replace function public.exchange_1c_set(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
begin
  if not exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active' and u.role = 'owner') then
    raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if p ? 'password' then
    if length(coalesce(p->>'password','')) < 10 or p->>'password' !~ '[A-Za-z]' or p->>'password' !~ '\d' then
      raise exception using errcode = '22023', message = 'weak_password'; end if;
    update app_private.exchange_1c_settings set pass_hash = extensions.crypt(p->>'password', extensions.gen_salt('bf')), updated_at = now() where id = 1;
    -- WHERE обязателен: запросы сайта не дают удалять без него (v88).
    delete from app_private.exchange_1c_sessions where true;
    insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
      select w.uid, w.uname, 'sales', 'exchange_1c', '1', 'update', 'Пароль обмена с один-эс изменён' from app_private.audit_who() w;
  end if;
  if p ? 'price_type_id' then
    update app_private.exchange_1c_settings set price_type_id = nullif(p->>'price_type_id','')::bigint, updated_at = now() where id = 1;
    update public.goods g set price = gp.price, updated_at = now() from public.goods_prices gp
      where gp.goods_id = g.id and gp.price_type_id = nullif(p->>'price_type_id','')::bigint and g.price is distinct from gp.price;
  end if;
  return public.exchange_1c_status();
end $$;

create or replace function public.exchange_1c_status() returns jsonb
language sql stable security definer set search_path to '' as $$
  select case when not app_private.is_boss() then null else jsonb_build_object(
    'login', s.login, 'has_password', s.pass_hash is not null, 'price_type_id', s.price_type_id,
    'owner', exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.role = 'owner'),
    'price_types', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name,
       'n', (select count(*) from public.goods_prices gp where gp.price_type_id = t.id)) order by t.id) from public.price_types t), '[]'),
    'goods', (select count(*) from public.goods where code_1c is not null),
    'last', coalesce((select jsonb_agg(x order by (x->>'at') desc) from (select jsonb_build_object('at', l.at, 'kind', l.kind, 'mode', l.mode,
       'file', l.filename, 'ok', l.ok, 'note', l.note) x from public.exchange_1c_log l order by l.at desc limit 12) z), '[]')) end
  from app_private.exchange_1c_settings s where s.id = 1 $$;

-- Ниже — только для Edge Function (service_role).
create or replace function public.exchange_1c_auth(p_login text, p_password text) returns text
language plpgsql security definer set search_path to '' as $$
declare s record; v_tok text;
begin
  select * into s from app_private.exchange_1c_settings where id = 1;
  if s.pass_hash is null or lower(btrim(coalesce(p_login,''))) <> lower(s.login) or extensions.crypt(coalesce(p_password,''), s.pass_hash) <> s.pass_hash then
    insert into public.exchange_1c_log (kind, mode, ok, note) values ('auth', 'checkauth', false, 'Неверный логин или пароль');
    return null;
  end if;
  delete from app_private.exchange_1c_sessions where created_at < now() - interval '12 hours';
  delete from app_private.exchange_1c_files where created_at < now() - interval '2 days';
  v_tok := encode(extensions.gen_random_bytes(24), 'hex');
  insert into app_private.exchange_1c_sessions (token) values (v_tok);
  return v_tok;
end $$;

create or replace function public.exchange_1c_session_ok(p_token text) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from app_private.exchange_1c_sessions where token = p_token and created_at > now() - interval '12 hours') $$;

create or replace function public.exchange_1c_file_put(p_token text, p_name text, p_data text) returns int
language plpgsql security definer set search_path to '' as $$
declare v_seq int;
begin
  if not public.exchange_1c_session_ok(p_token) then raise exception 'no_session'; end if;
  select coalesce(max(seq), 0) + 1 into v_seq from app_private.exchange_1c_files where token = p_token and name = p_name;
  insert into app_private.exchange_1c_files (token, name, seq, data) values (p_token, p_name, v_seq, p_data);
  return v_seq;
end $$;

create or replace function public.exchange_1c_file_get(p_token text, p_name text) returns text
language sql stable security definer set search_path to '' as $$
  select string_agg(data, '' order by seq) from app_private.exchange_1c_files where token = p_token and name = p_name $$;

create or replace function public.exchange_1c_init(p_token text) returns void
language sql security definer set search_path to '' as $$
  delete from app_private.exchange_1c_files where token = p_token $$;

create or replace function public.exchange_1c_log_add(p_kind text, p_mode text, p_file text, p_bytes int, p_ok boolean, p_note text) returns void
language sql security definer set search_path to '' as $$
  insert into public.exchange_1c_log (kind, mode, filename, bytes, ok, note) values (p_kind, p_mode, p_file, p_bytes, p_ok, left(p_note, 500)) $$;

-- Разобранный файл: группы, товары (import.xml) или цены и остатки (offers.xml). Только добавляет и обновляет.
create or replace function public.exchange_1c_apply(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare n_g int := 0; n_t int := 0; n_p int := 0; n_s int := 0; v_pt bigint; r jsonb; i int;
begin
  -- группы: в порядке файла (родитель раньше детей)
  for r in select * from jsonb_array_elements(coalesce(p->'groups','[]')) loop
    insert into public.goods_groups (code_1c, name, parent_id, sort)
    values (r->>'id', left(r->>'name', 200), (select g.id from public.goods_groups g where g.code_1c = r->>'parent'), coalesce((r->>'sort')::int, 0))
    on conflict (code_1c) do update set name = excluded.name, parent_id = excluded.parent_id, sort = excluded.sort;
    n_g := n_g + 1;
  end loop;
  -- товары
  insert into public.goods (code_1c, article, name, unit, group_id, active)
  select x->>'id', nullif(left(x->>'article', 60), ''), left(x->>'name', 300), coalesce(nullif(left(x->>'unit', 20), ''), 'шт'),
    (select g.id from public.goods_groups g where g.code_1c = x->>'group'), not coalesce((x->>'deleted')::boolean, false)
  from jsonb_array_elements(coalesce(p->'goods','[]')) x
  where coalesce(x->>'id','') <> '' and coalesce(x->>'name','') <> ''
  on conflict (code_1c) do update set article = excluded.article, name = excluded.name, unit = excluded.unit,
    group_id = coalesce(excluded.group_id, public.goods.group_id), active = excluded.active, updated_at = now()
  where (public.goods.article, public.goods.name, public.goods.unit, public.goods.group_id, public.goods.active)
    is distinct from (excluded.article, excluded.name, excluded.unit, coalesce(excluded.group_id, public.goods.group_id), excluded.active);
  get diagnostics n_t = row_count;
  -- полная выгрузка (не «только изменения»): товары, которых нет в файле, больше не продаются
  if coalesce((p->>'full')::boolean, false) and jsonb_array_length(coalesce(p->'goods','[]')) > 0 then
    update public.goods set active = false, updated_at = now()
    where code_1c is not null and active and code_1c not in (select x->>'id' from jsonb_array_elements(p->'goods') x);
  end if;
  -- типы цен
  insert into public.price_types (code_1c, name)
  select x->>'id', left(x->>'name', 120) from jsonb_array_elements(coalesce(p->'price_types','[]')) x
  on conflict (code_1c) do update set name = excluded.name;
  select price_type_id into v_pt from app_private.exchange_1c_settings where id = 1;
  if v_pt is null then
    select id into v_pt from public.price_types order by id limit 1;
    if v_pt is not null then update app_private.exchange_1c_settings set price_type_id = v_pt where id = 1; end if;
  end if;
  -- цены и остатки
  insert into public.goods_prices (goods_id, price_type_id, price, updated_at)
  select g.id, t.id, max((c->>'price')::numeric), now()
  from jsonb_array_elements(coalesce(p->'offers','[]')) o
  cross join lateral jsonb_array_elements(coalesce(o->'prices','[]')) c
  join public.goods g on g.code_1c = o->>'id' join public.price_types t on t.code_1c = c->>'type'
  where c->>'price' ~ '^-?\d+(\.\d+)?$'
  group by g.id, t.id
  on conflict (goods_id, price_type_id) do update set price = excluded.price, updated_at = now()
  where public.goods_prices.price is distinct from excluded.price;
  get diagnostics n_p = row_count;
  update public.goods g set price = gp.price, updated_at = now() from public.goods_prices gp
    where gp.goods_id = g.id and gp.price_type_id = v_pt and g.price is distinct from gp.price;
  update public.goods g set stock_1c = s.q, stock_1c_at = now()
  from (select o->>'id' id, sum((o->>'qty')::numeric) q from jsonb_array_elements(coalesce(p->'offers','[]')) o
        where o->>'qty' ~ '^-?\d+(\.\d+)?$' group by 1) s
  where g.code_1c = s.id;
  get diagnostics n_s = row_count;
  return jsonb_build_object('groups', n_g, 'goods', n_t, 'prices', n_p, 'stocks', n_s);
end $$;

revoke all on function public.exchange_1c_auth(text, text), public.exchange_1c_session_ok(text), public.exchange_1c_file_put(text, text, text),
  public.exchange_1c_file_get(text, text), public.exchange_1c_init(text), public.exchange_1c_log_add(text, text, text, int, boolean, text),
  public.exchange_1c_apply(jsonb) from public, anon, authenticated;
grant execute on function public.exchange_1c_auth(text, text), public.exchange_1c_session_ok(text), public.exchange_1c_file_put(text, text, text),
  public.exchange_1c_file_get(text, text), public.exchange_1c_init(text), public.exchange_1c_log_add(text, text, text, int, boolean, text),
  public.exchange_1c_apply(jsonb) to service_role;
revoke all on function public.exchange_1c_set(jsonb), public.exchange_1c_status() from public, anon;
grant execute on function public.exchange_1c_set(jsonb), public.exchange_1c_status() to authenticated;

-- Каталог для заказа показывает и остаток один-эс (справочно).
create or replace function public.sales_catalog(p jsonb default '{}') returns jsonb
language sql stable security definer set search_path to '' as $$
  select case when not app_private.has_section('sales') then null else coalesce((select jsonb_agg(jsonb_build_object(
    'id', g.id, 'name', g.name, 'article', g.article, 'unit', g.unit, 'price', g.price, 'group', gg.name, 'active', g.active,
    'stock_1c', g.stock_1c)
    order by gg.sort, gg.name nulls last, g.sort, g.name)
  from public.goods g left join public.goods_groups gg on gg.id = g.group_id
  where g.active or coalesce((p->>'all')::boolean, false)), '[]') end $$;

select app_private.ro_guard_all();
