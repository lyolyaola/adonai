-- Один человек — одна карточка физлица: пользователь сайта, его ФОП (по ІПН), контрагенты (по ІПН или привязкой),
-- сотрудник. Оля, 20.12.2026: «чтобы оно подтягивалось… у работников сайта».
alter table public.counterparties add column if not exists person_id bigint references public.persons(id) on delete set null;
create index if not exists counterparties_person on public.counterparties(person_id) where person_id is not null;

-- Связи физлица одним объектом (для карточки пользователя и карточки контрагента).
create or replace function app_private.person_links(p_id bigint) returns jsonb
language sql stable security definer set search_path to '' as $$
  select jsonb_build_object(
    'id', p.id, 'full_name', p.full_name, 'tax_id', p.tax_id,
    'fops', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) order by b.name)
       from public.bank_companies b where p.tax_id is not null and b.tax_id = p.tax_id), '[]'),
    'cps', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'kind', c.kind, 'no_1c', c.no_1c, 'linked', c.person_id = p.id) order by c.name)
       from public.counterparties c where c.person_id = p.id or (p.tax_id is not null and c.code = p.tax_id)), '[]'),
    'staff', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.full_name, 'position', e.position, 'fired', e.fired_on))
       from public.employees e where e.person_id = p.id or (p.tax_id is not null and e.tax_id = p.tax_id)), '[]'))
  from public.persons p where p.id = p_id $$;

-- Карточка физлица: теперь находит и контрагента, привязанного без ІПН (из один-эс), и показывает ФОП.
create or replace function public.person_card(p_cp bigint default null, p_id bigint default null) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_tax text; v_name text; v_pid bigint; v_link bigint;
begin
  if not ((select app_private.has_section('bank')) or (select app_private.has_section('payments')) or (select app_private.has_section('salary'))) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if p_cp is not null then
    select c.code, c.name, c.person_id into v_tax, v_name, v_link from public.counterparties c where c.id = p_cp;
    v_pid := v_link;
    if v_pid is null then
      if v_tax is null or v_tax !~ '^\d{10}$' then return null; end if;
      select id into v_pid from public.persons where tax_id = v_tax;
    end if;
  else v_pid := p_id; end if;
  if v_pid is null then
    return jsonb_build_object('person', null, 'tax_id', v_tax, 'suggest_name', v_name, 'can_edit', app_private.person_can_edit());
  end if;
  return (select jsonb_build_object(
    'person', to_jsonb(p) - 'created_at' - 'updated_at',
    'can_edit', app_private.person_can_edit(),
    'contacts', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'value', x.value, 'source', x.source, 'at', x.created_at) order by x.kind, x.created_at)
       from public.person_contacts x where x.person_id = p.id), '[]'),
    'users', coalesce((select jsonb_agg(jsonb_build_object('name', u.full_name, 'email', u.email, 'phone', u.phone, 'status', u.status))
       from public.app_users u where u.person_id = p.id), '[]'),
    'staff', l->'staff', 'cps', l->'cps', 'fops', l->'fops')
    from public.persons p, lateral (select app_private.person_links(p.id) l) x where p.id = v_pid);
end $$;

-- Для раздела «Пользователи»: физлицо каждого пользователя со связями (только владелец и администратор).
create or replace function public.person_users() returns jsonb
language sql stable security definer set search_path to '' as $$
  select case when not app_private.is_boss() then '{}'::jsonb else coalesce(
    (select jsonb_object_agg(u.user_id::text, app_private.person_links(u.person_id)) from public.app_users u where u.person_id is not null), '{}'::jsonb) end $$;

-- Поиск физлица: по части имени, ІПН или коду один-эс. Ищет карточки физлиц, ФОП и контрагентов с ІПН.
create or replace function public.person_find(p_q text) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare q text := btrim(coalesce(p_q, '')); d text := regexp_replace(coalesce(p_q, ''), '\D', '', 'g');
begin
  if not app_private.is_boss() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if length(q) < 2 then return '[]'; end if;
  return coalesce((select jsonb_agg(r) from (
    select distinct on (coalesce(x.tax_id, 'p' || x.person_id::text)) x.* from (
      select p.id person_id, p.full_name name, p.tax_id, 1 ord from public.persons p
        where p.full_name ilike '%' || q || '%' or (length(d) >= 3 and p.tax_id like d || '%')
      union all
      select (select id from public.persons where tax_id = b.tax_id), regexp_replace(b.name, '^\s*ФОП\s+', '', 'i'), b.tax_id, 2 from public.bank_companies b
        where b.tax_id ~ '^\d{10}$' and (b.name ilike '%' || q || '%' or (length(d) >= 3 and b.tax_id like d || '%'))
      union all
      select coalesce(c.person_id, (select id from public.persons where tax_id = c.code)), regexp_replace(c.name, '^\s*ФОП\s+', '', 'i'), case when c.code ~ '^\d{10}$' then c.code end, 3
        from public.counterparties c
        where (c.code ~ '^\d{10}$' or c.person_id is not null)
          and (c.name ilike '%' || q || '%' or (length(d) >= 3 and (c.code like d || '%' or c.no_1c like '%' || d)))
    ) x where x.tax_id is not null or x.person_id is not null
    order by coalesce(x.tax_id, 'p' || x.person_id::text), x.ord limit 20) r), '[]');
end $$;

-- Привязать пользователя сайта к физлицу (по id или по ІПН — карточка заводится сама). p_person и p_tax пустые — отвязать.
create or replace function public.person_link_user(p_user uuid, p_person bigint default null, p_tax text default null, p_name text default null) returns bigint
language plpgsql security definer set search_path to '' as $$
declare v_id bigint := p_person; v_tax text := nullif(regexp_replace(coalesce(p_tax, ''), '\D', '', 'g'), '');
begin
  if not app_private.is_boss() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_id is null and v_tax is not null then
    if v_tax !~ '^\d{10}$' then raise exception using errcode = '22023', message = 'bad_tax_id'; end if;
    select id into v_id from public.persons where tax_id = v_tax;
    if v_id is null then
      if length(btrim(coalesce(p_name, ''))) < 2 then raise exception using errcode = '22023', message = 'bad_name'; end if;
      insert into public.persons(full_name, tax_id) values (btrim(p_name), v_tax) returning id into v_id;
    end if;
  end if;
  update public.app_users set person_id = v_id where user_id = p_user;
  return v_id;
end $$;

-- Привязать или отвязать контрагента (например, из один-эс без ІПН) к физлицу.
create or replace function public.person_link_cp(p_person bigint, p_cp bigint, p_on boolean default true) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if not app_private.is_boss() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if p_on then update public.counterparties set person_id = p_person where id = p_cp;
  else update public.counterparties set person_id = null where id = p_cp and person_id = p_person; end if;
end $$;

revoke all on function public.person_users(), public.person_find(text), public.person_link_user(uuid, bigint, text, text), public.person_link_cp(bigint, bigint, boolean) from public, anon;
grant execute on function public.person_users(), public.person_find(text), public.person_link_user(uuid, bigint, text, text), public.person_link_cp(bigint, bigint, boolean) to authenticated;
revoke all on function app_private.person_links(bigint) from public, anon, authenticated;
