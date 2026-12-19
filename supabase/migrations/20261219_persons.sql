-- Физлица: один человек — одна карточка. Почты и телефоны, его ФОП (по ІПН), сотрудник, пользователь сайта.
create table if not exists public.persons (
  id bigint generated always as identity primary key,
  full_name text not null,
  tax_id text unique check (tax_id is null or tax_id ~ '^\d{10}$'),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.person_contacts (
  id bigint generated always as identity primary key,
  person_id bigint not null references public.persons(id) on delete cascade,
  kind text not null check (kind in ('email','phone')),
  value text not null,
  source text,
  created_at timestamptz not null default now(),
  unique (kind, value)
);
create index if not exists person_contacts_person on public.person_contacts(person_id);
alter table public.employees add column if not exists person_id bigint references public.persons(id) on delete set null;
alter table public.app_users add column if not exists person_id bigint references public.persons(id) on delete set null;

alter table public.persons enable row level security;
alter table public.person_contacts enable row level security;
create policy "persons read" on public.persons for select to authenticated using (
  (select app_private.has_section('bank')) or (select app_private.has_section('payments')) or (select app_private.has_section('salary')));
create policy "person contacts read" on public.person_contacts for select to authenticated using (
  (select app_private.has_section('bank')) or (select app_private.has_section('payments')) or (select app_private.has_section('salary')));
grant select on public.persons, public.person_contacts to authenticated;

create or replace function app_private.person_can_edit() returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.is_boss() or app_private.has_section('bank')
    or exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active' and u.is_accountant) $$;

create or replace function app_private.contact_norm(p_kind text, p_value text) returns text language sql immutable set search_path to '' as $$
  select case when p_kind = 'email' then nullif(lower(btrim(p_value)), '')
    else nullif(case when length(regexp_replace(p_value, '\D', '', 'g')) = 10 and regexp_replace(p_value, '\D', '', 'g') like '0%'
      then '+38' || regexp_replace(p_value, '\D', '', 'g')
      else '+' || regexp_replace(p_value, '\D', '', 'g') end, '+') end $$;

-- Карточка физлица по контрагенту (ФОП или физлицо: ІПН из 10 цифр) или по id.
create or replace function public.person_card(p_cp bigint default null, p_id bigint default null) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_tax text; v_name text; v_pid bigint;
begin
  if not ((select app_private.has_section('bank')) or (select app_private.has_section('payments')) or (select app_private.has_section('salary'))) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if p_cp is not null then
    select c.code, c.name into v_tax, v_name from public.counterparties c where c.id = p_cp;
    if v_tax is null or v_tax !~ '^\d{10}$' then return null; end if;
    select id into v_pid from public.persons where tax_id = v_tax;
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
    'staff', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.full_name, 'position', e.position, 'fired', e.fired_on))
       from public.employees e where e.person_id = p.id or (p.tax_id is not null and e.tax_id = p.tax_id)), '[]'),
    'cps', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'kind', c.kind))
       from public.counterparties c where p.tax_id is not null and c.code = p.tax_id), '[]'))
    from public.persons p where p.id = v_pid);
end $$;

-- Создать или изменить физлицо.
create or replace function public.person_save(p jsonb) returns bigint
language plpgsql security definer set search_path to '' as $$
declare v_id bigint := nullif(p->>'id','')::bigint; v_name text := btrim(coalesce(p->>'full_name','')); v_tax text := nullif(regexp_replace(coalesce(p->>'tax_id',''), '\D', '', 'g'), '');
begin
  if not app_private.person_can_edit() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if length(v_name) < 2 then raise exception using errcode = '22023', message = 'bad_name'; end if;
  if v_tax is not null and v_tax !~ '^\d{10}$' then raise exception using errcode = '22023', message = 'bad_tax_id'; end if;
  if v_id is null then
    select id into v_id from public.persons where v_tax is not null and tax_id = v_tax;
    if v_id is null then
      insert into public.persons(full_name, tax_id, note) values (v_name, v_tax, nullif(btrim(coalesce(p->>'note','')), '')) returning id into v_id;
      return v_id;
    end if;
  end if;
  update public.persons set full_name = v_name, tax_id = coalesce(v_tax, tax_id), note = coalesce(nullif(btrim(coalesce(p->>'note','')), ''), note), updated_at = now() where id = v_id;
  return v_id;
end $$;

-- Добавить почту или телефон. Почта уже у другого человека — ошибка taken.
create or replace function public.person_contact_add(p_person bigint, p_kind text, p_value text, p_source text default null) returns bigint
language plpgsql security definer set search_path to '' as $$
declare v text := app_private.contact_norm(p_kind, p_value); v_owner bigint; v_id bigint;
begin
  if not app_private.person_can_edit() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if p_kind not in ('email','phone') or v is null then raise exception using errcode = '22023', message = 'bad_value'; end if;
  if p_kind = 'email' and v !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception using errcode = '22023', message = 'bad_email'; end if;
  if p_kind = 'phone' and length(v) not between 11 and 16 then raise exception using errcode = '22023', message = 'bad_phone'; end if;
  select person_id, id into v_owner, v_id from public.person_contacts where kind = p_kind and value = v;
  if v_owner is not null and v_owner <> p_person then raise exception using errcode = '23505', message = 'taken'; end if;
  if v_id is not null then return v_id; end if;
  insert into public.person_contacts(person_id, kind, value, source) values (p_person, p_kind, v, nullif(btrim(coalesce(p_source,'')), '')) returning id into v_id;
  return v_id;
end $$;

create or replace function public.person_contact_del(p_id bigint) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if not app_private.person_can_edit() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  delete from public.person_contacts where id = p_id;
end $$;

-- Привязать пользователя сайта или сотрудника к физлицу (только владелец или админ).
create or replace function public.person_link(p_person bigint, p_user uuid default null, p_employee bigint default null) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if not app_private.is_boss() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if p_user is not null then update public.app_users set person_id = p_person where user_id = p_user; end if;
  if p_employee is not null then update public.employees set person_id = p_person where id = p_employee; end if;
end $$;

revoke all on function public.person_card(bigint, bigint), public.person_save(jsonb), public.person_contact_add(bigint, text, text, text), public.person_contact_del(bigint), public.person_link(bigint, uuid, bigint) from public, anon;
grant execute on function public.person_card(bigint, bigint), public.person_save(jsonb), public.person_contact_add(bigint, text, text, text), public.person_contact_del(bigint), public.person_link(bigint, uuid, bigint) to authenticated;
