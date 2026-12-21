-- Физлица и сотрудники из один-эс (Оля, 21.12: «Да, забери»), связь с зарплатными ведомостями Привата по ІПН.
-- Новых сотрудников в «Сотрудники» сами не добавляем: они попали бы в табель производства. Строку ведомости связываем с физлицом.

create table if not exists public.onec_persons (
  code_1c text primary key, code text, name text not null, inn text, birth date,
  deleted boolean not null default false, person_id bigint references public.persons(id) on delete set null,
  updated_at timestamptz not null default now());
create table if not exists public.onec_staff (
  code_1c text primary key, code text, name text, person_1c text, org_1c text, position text, dept text,
  hired date, fired date, deleted boolean not null default false,
  employee_id bigint references public.employees(id) on delete set null, updated_at timestamptz not null default now());
create index if not exists onec_persons_inn on public.onec_persons (inn);
create index if not exists onec_staff_person on public.onec_staff (person_1c);

alter table public.onec_persons enable row level security;
alter table public.onec_staff enable row level security;
drop policy if exists onec_persons_read on public.onec_persons;
create policy onec_persons_read on public.onec_persons for select to authenticated using (app_private.is_boss());
drop policy if exists onec_staff_read on public.onec_staff;
create policy onec_staff_read on public.onec_staff for select to authenticated using (app_private.is_boss());
drop policy if exists mfa_gate on public.onec_persons;
create policy mfa_gate on public.onec_persons as restrictive for all to authenticated using ((select app_private.aal_ok())) with check ((select app_private.aal_ok()));
drop policy if exists mfa_gate on public.onec_staff;
create policy mfa_gate on public.onec_staff as restrictive for all to authenticated using ((select app_private.aal_ok())) with check ((select app_private.aal_ok()));
revoke insert, update, delete on public.onec_persons, public.onec_staff from anon, authenticated;

alter table public.bank_payroll_records add column if not exists person_id bigint references public.persons(id) on delete set null;
create index if not exists bank_payroll_records_person on public.bank_payroll_records (person_id);

-- Фамилия и имя без различий украинского и русского написания и апострофов.
create or replace function app_private.person_key(t text) returns text language sql immutable set search_path to '' as $$
  select nullif(btrim(split_part(x, ' ', 1) || ' ' || split_part(x, ' ', 2)), '')
  from (select btrim(regexp_replace(translate(lower(coalesce(t, '')), 'іїєёэыґ''ʼ’`', 'ииееиг'), '\s+', ' ', 'g')) x) s $$;

create or replace function app_private.name_case(t text) returns text language sql immutable set search_path to '' as $$
  select string_agg(upper(left(w, 1)) || lower(substr(w, 2)), ' ' order by i)
  from unnest(string_to_array(btrim(regexp_replace(coalesce(t, ''), '\s+', ' ', 'g')), ' ')) with ordinality u(w, i) $$;

create or replace function app_private.persons_link() returns jsonb language plpgsql security definer set search_path to '' as $$
declare n_new int := 0; n_x int; n_emp int := 0;
begin
  -- 1. Физлица: сначала из один-эс (имя как в один-эс), потом из ведомостей Привата.
  insert into public.persons (full_name, tax_id, note)
  select distinct on (o.inn) left(o.name, 200), o.inn, 'Из один-эс'
  from public.onec_persons o where o.inn is not null and not o.deleted
  order by o.inn, o.updated_at desc
  on conflict (tax_id) do nothing;
  get diagnostics n_x = row_count; n_new := n_new + n_x;
  insert into public.persons (full_name, tax_id, note)
  select distinct on (r.inn) app_private.name_case(r.fio), r.inn, 'Из зарплатной ведомости Привата'
  from public.bank_payroll_records r where r.inn ~ '^\d{10}$' and coalesce(r.fio, '') <> ''
  order by r.inn, r.reference desc
  on conflict (tax_id) do nothing;
  get diagnostics n_x = row_count; n_new := n_new + n_x;
  update public.onec_persons o set person_id = p.id from public.persons p
   where p.tax_id = o.inn and o.person_id is distinct from p.id;

  -- 2. Сотрудники Адоная без ІПН: по фамилии и имени, только если совпадение единственное с обеих сторон.
  with e as (select id, app_private.person_key(full_name) k from public.employees where coalesce(tax_id, '') = '' and person_id is null),
       eu as (select k from e where k like '% %' group by k having count(*) = 1),
       q as (select p.id, p.tax_id, app_private.person_key(p.full_name) k from public.persons p),
       qu as (select k from q group by k having count(*) = 1),
       m as (select e.id eid, q.id pid, q.tax_id from e join eu using (k) join q using (k) join qu using (k))
  update public.employees x set tax_id = m.tax_id, person_id = m.pid, updated_at = now() from m
   where x.id = m.eid and not exists (select 1 from public.employees y where y.tax_id = m.tax_id);
  get diagnostics n_emp = row_count;
  update public.employees x set person_id = p.id from public.persons p
   where x.person_id is null and x.tax_id = p.tax_id;

  -- 3. Строки ведомостей Привата: физлицо и сотрудник по ІПН.
  update public.bank_payroll_records r set person_id = p.id from public.persons p
   where p.tax_id = r.inn and r.person_id is distinct from p.id;
  update public.bank_payroll_records r set employee_id = e.id from public.employees e
   where r.employee_id is null and e.tax_id = r.inn;
  update public.onec_staff s set employee_id = e.id from public.onec_persons o, public.employees e
   where o.code_1c = s.person_1c and e.person_id = o.person_id and s.employee_id is distinct from e.id;

  return jsonb_build_object('persons_new', n_new, 'employees_by_name', n_emp,
    'pay_people', (select count(distinct inn) from public.bank_payroll_records),
    'pay_person', (select count(distinct inn) from public.bank_payroll_records where person_id is not null),
    'pay_employee', (select count(distinct inn) from public.bank_payroll_records where employee_id is not null),
    'pay_in_1c', (select count(distinct r.inn) from public.bank_payroll_records r join public.onec_persons o on o.inn = r.inn),
    'employees_tax', (select count(*) from public.employees where coalesce(tax_id, '') <> ''));
end $$;

-- Новые строки ведомостей (загрузка Привата) сами получают физлицо.
create or replace function app_private.bpr_person() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.person_id is null and new.inn is not null then
    select p.id into new.person_id from public.persons p where p.tax_id = new.inn;
  end if;
  return new;
end $$;
drop trigger if exists bpr_person on public.bank_payroll_records;
create trigger bpr_person before insert or update of inn on public.bank_payroll_records
  for each row execute function app_private.bpr_person();

create or replace function app_private.d1c(t text) returns date language sql immutable set search_path to '' as $$
  select case when t ~ '^\d{4}-\d{2}-\d{2}' and left(t, 4) > '1900' then left(t, 10)::date end $$;

create or replace function app_private.exchange_1c_apply_persons(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare n_p int := 0; n_s int := 0; res jsonb;
begin
  insert into public.onec_persons (code_1c, code, name, inn, birth, deleted, updated_at)
  select x->>'id', nullif(btrim(x->>'code'), ''), left(btrim(x->>'name'), 200),
    case when regexp_replace(coalesce(x->>'inn', ''), '\D', '', 'g') ~ '^\d{10}$' then regexp_replace(x->>'inn', '\D', '', 'g') end,
    app_private.d1c(x->>'birth'), coalesce((x->>'deleted')::boolean, false), now()
  from jsonb_array_elements(coalesce(p->'persons', '[]')) x
  where coalesce(x->>'id', '') <> '' and coalesce(btrim(x->>'name'), '') <> ''
  on conflict (code_1c) do update set code = excluded.code, name = excluded.name, inn = excluded.inn, birth = excluded.birth,
    deleted = excluded.deleted, updated_at = now();
  get diagnostics n_p = row_count;
  insert into public.onec_staff (code_1c, code, name, person_1c, org_1c, position, dept, hired, fired, deleted, updated_at)
  select x->>'id', nullif(btrim(x->>'code'), ''), left(btrim(x->>'name'), 200), nullif(x->>'person', ''), nullif(x->>'org', ''),
    nullif(left(btrim(x->>'position'), 120), ''), nullif(left(btrim(x->>'dept'), 120), ''),
    app_private.d1c(x->>'hired'), app_private.d1c(x->>'fired'), coalesce((x->>'deleted')::boolean, false), now()
  from jsonb_array_elements(coalesce(p->'staff', '[]')) x
  where coalesce(x->>'id', '') <> ''
  on conflict (code_1c) do update set code = excluded.code, name = excluded.name, person_1c = excluded.person_1c, org_1c = excluded.org_1c,
    position = excluded.position, dept = excluded.dept, hired = excluded.hired, fired = excluded.fired, deleted = excluded.deleted, updated_at = now();
  get diagnostics n_s = row_count;
  res := app_private.persons_link();
  return res || jsonb_build_object('persons', n_p, 'staff', n_s,
    'note', case when p ? 'persons' then format('Физлица %s', n_p) else format('Сотрудники %s', n_s) end
      || format(' (зарплата Привата: людей %s, в один-эс нашлось %s, связано с сотрудниками %s)',
                res->>'pay_people', res->>'pay_in_1c', res->>'pay_employee'));
end $$;

revoke all on function app_private.persons_link(), app_private.exchange_1c_apply_persons(jsonb) from public, anon, authenticated;

-- Маршрут в exchange_1c_apply: ключи persons и staff.
do $$ declare d text; begin
  d := pg_get_functiondef('public.exchange_1c_apply(jsonb)'::regprocedure);
  if position('exchange_1c_apply_persons' in d) = 0 then
    d := replace(d, '  if p ? ''bank_accounts'' then',
      '  if p ? ''persons'' or p ? ''staff'' then' || chr(10) || '    return app_private.exchange_1c_apply_persons(p);' || chr(10) || '  end if;' || chr(10) || '  if p ? ''bank_accounts'' then');
    execute d;
  end if;
end $$;
