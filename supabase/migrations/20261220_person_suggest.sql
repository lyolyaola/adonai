-- Похожие карточки: сайт сам находит людей с той же фамилией и именем (рус/укр написание) и спрашивает «Связать?».
-- Оля, 20.12.2026: «если система находит что-то похожее пускай спрашивает нужно ли связать эти карточки между собой».
-- «Не то» запоминается и больше не предлагается.
create table if not exists public.person_link_skips (
  subject text not null,   -- p:<физлицо> | u:<пользователь> | cp:<контрагент>
  target text not null,    -- cp:<id> | emp:<id> | p:<id> | tax:<ІПН>
  at timestamptz not null default now(),
  by_user uuid default auth.uid(),
  primary key (subject, target)
);
alter table public.person_link_skips enable row level security;

-- Имя в слова: нижний регистр, рус/укр буквы сведены (і/и/ы/ї → и, є/э/ё → е, ґ → г), без «ФОП» и знаков.
create or replace function app_private.nm_tokens(p text) returns text[] language sql immutable set search_path to '' as $$
  select array_remove(array_remove(regexp_split_to_array(btrim(regexp_replace(regexp_replace(
    translate(lower(coalesce(p, '')), 'ёэєыіїґъ', 'еееииигь'), '[''’ʼ`]', '', 'g'), '[^a-zа-яь]+', ' ', 'g')), ' '), 'фоп'), '') $$;

-- (nm_ini из первой версии больше не используется)
-- Ключ имени: известные пары рус/укр сведены, первая гласная отброшена, первые 3 буквы (Олена = Елена, Андрій = Андрей).
create or replace function app_private.nm_key(p text) returns text language sql immutable set search_path to '' as $$
  with a as (select case p when 'надежда' then 'надия' when 'николай' then 'микола' when 'екатерина' then 'катерина' when 'ганна' then 'анна'
      when 'тетяна' then 'татьяна' when 'свитлана' then 'светлана' when 'володимир' then 'владимир' when 'вира' then 'вера' else p end n)
  select left(case when length(n) > 3 and left(n, 1) in ('а','о','е','и','я') then substr(n, 2) else n end, 3) from a $$;

-- Совпадает фамилия и имя (полное имя по ключу, инициал — по первой букве); отчество не считается.
create or replace function app_private.nm_match(p text[], c text[]) returns boolean language sql immutable set search_path to '' as $$
  select coalesce(array_length(p, 1), 0) >= 2 and length(p[1]) >= 3 and p[1] = any(c)
    and exists (select 1 from unnest(c) t where t <> p[1] and t !~ '(вна|вич|ична|ич)$' and (
      (length(t) <= 2 and (left(t, 1) = left(p[2], 1) or (left(t, 1) in ('а','о','е','и','я') and left(p[2], 1) in ('а','о','е','и','я'))))
      or (length(t) > 2 and app_private.nm_key(t) = app_private.nm_key(p[2])))) $$;

-- Похожие на физлицо контрагенты (без ІПН и ни к кому не привязанные) и сотрудники.
create or replace function app_private.person_similar(p_id bigint) returns jsonb
language sql stable security definer set search_path to '' as $$
  with p as (select id, app_private.nm_tokens(full_name) t from public.persons where id = p_id)
  select coalesce(jsonb_agg(x order by x->>'name'), '[]') from (
    select jsonb_build_object('kind', 'cp', 'id', c.id, 'name', c.name, 'no_1c', c.no_1c, 'target', 'cp:' || c.id) x
      from public.counterparties c, p
      where c.person_id is null and coalesce(c.code, '') !~ '^\d{10}$' and c.kind not in ('bank', 'budget')
        and app_private.nm_match(p.t, app_private.nm_tokens(c.name))
        and not exists (select 1 from public.person_link_skips s where s.subject = 'p:' || p.id and s.target = 'cp:' || c.id)
    union all
    select jsonb_build_object('kind', 'emp', 'id', e.id, 'name', e.full_name, 'position', e.position, 'fired', e.fired_on, 'target', 'emp:' || e.id)
      from public.employees e, p
      where e.person_id is null and e.tax_id is null
        and app_private.nm_match(p.t, app_private.nm_tokens(e.full_name))
        and not exists (select 1 from public.person_link_skips s where s.subject = 'p:' || p.id and s.target = 'emp:' || e.id)
  ) y $$;

-- Похожие физлица для имени: карточки физлиц, ФОП и контрагенты с ІПН. subject — для «Не то».
create or replace function app_private.persons_like(p_name text, p_subject text) returns jsonb
language sql stable security definer set search_path to '' as $$
  with c as (select app_private.nm_tokens(p_name) t),
  x as (
    select p.id person_id, p.full_name name, p.tax_id, 1 ord from public.persons p, c where app_private.nm_match(app_private.nm_tokens(p.full_name), c.t)
    union all
    select (select id from public.persons where tax_id = b.tax_id), regexp_replace(b.name, '^\s*ФОП\s+', '', 'i'), b.tax_id, 2
      from public.bank_companies b, c where b.tax_id ~ '^\d{10}$' and app_private.nm_match(app_private.nm_tokens(b.name), c.t)
    union all
    select (select id from public.persons where tax_id = k.code), regexp_replace(k.name, '^\s*ФОП\s+', '', 'i'), k.code, 3
      from public.counterparties k, c where k.code ~ '^\d{10}$' and app_private.nm_match(app_private.nm_tokens(k.name), c.t)
  ),
  d as (select distinct on (coalesce(tax_id, 'p' || person_id)) * from x order by coalesce(tax_id, 'p' || person_id), ord)
  select coalesce(jsonb_agg(jsonb_build_object('person_id', d.person_id, 'name', d.name, 'tax_id', d.tax_id,
      'target', case when d.person_id is not null then 'p:' || d.person_id else 'tax:' || d.tax_id end) order by d.name), '[]')
  from d where not exists (select 1 from public.person_link_skips s where s.subject = p_subject
      and s.target in ('tax:' || coalesce(d.tax_id, ''), 'p:' || coalesce(d.person_id::text, ''))) $$;

-- Для «Пользователей»: у привязанного — похожие контрагенты и сотрудники, у непривязанного — похожие физлица.
create or replace function public.person_suggest_users() returns jsonb
language sql stable security definer set search_path to '' as $$
  select case when not app_private.is_boss() then '{}'::jsonb else coalesce((select jsonb_object_agg(u.user_id::text, s) from (
    select u.user_id, case when u.person_id is not null then app_private.person_similar(u.person_id)
      else app_private.persons_like(u.full_name, 'u:' || u.user_id) end s
    from public.app_users u where u.status in ('active', 'pending')) u where jsonb_array_length(u.s) > 0), '{}'::jsonb) end $$;

-- Для карточки контрагента: у его физлица — похожие карточки; без физлица — похожие физлица.
create or replace function public.person_suggest_cp(p_cp bigint) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_pid bigint; v_code text; v_name text;
begin
  if not app_private.is_boss() then return null; end if;
  select person_id, code, name into v_pid, v_code, v_name from public.counterparties where id = p_cp;
  if v_pid is null and v_code ~ '^\d{10}$' then select id into v_pid from public.persons where tax_id = v_code; end if;
  if v_pid is not null then return jsonb_build_object('person_id', v_pid, 'similar', app_private.person_similar(v_pid)); end if;
  if v_code ~ '^\d{10}$' then return jsonb_build_object('person_id', null, 'people', '[]'::jsonb); end if;
  return jsonb_build_object('person_id', null, 'people', app_private.persons_like(v_name, 'cp:' || p_cp));
end $$;

-- «Не то»: больше не предлагать эту пару.
create or replace function public.person_skip(p_subject text, p_target text) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if not app_private.is_boss() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if p_subject !~ '^(p|u|cp):[0-9a-f-]+$' or p_target !~ '^(cp|emp|p|tax):[0-9a-f-]+$' then raise exception using errcode = '22023', message = 'bad_value'; end if;
  insert into public.person_link_skips(subject, target) values (p_subject, p_target) on conflict do nothing;
end $$;

-- Привязать сотрудника к физлицу (как в 1С: из похожих). Владелец или администратор.
create or replace function public.person_link_emp(p_person bigint, p_emp bigint, p_on boolean default true) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if not app_private.is_boss() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if p_on then update public.employees set person_id = p_person where id = p_emp;
  else update public.employees set person_id = null where id = p_emp and person_id = p_person; end if;
end $$;

revoke all on function public.person_suggest_users(), public.person_suggest_cp(bigint), public.person_skip(text, text), public.person_link_emp(bigint, bigint, boolean) from public, anon;
grant execute on function public.person_suggest_users(), public.person_suggest_cp(bigint), public.person_skip(text, text), public.person_link_emp(bigint, bigint, boolean) to authenticated;
revoke all on function app_private.person_similar(bigint), app_private.persons_like(text, text) from public, anon, authenticated;
