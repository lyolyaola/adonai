-- Адонай — код с телефона обязателен (Оля, 20.12.2026: «Сделать обязательным»).
-- Сайт просит настроить код при входе каждого, у кого его ещё нет, и спрашивает код у тех, у кого он есть.
-- База: тот, у кого код есть, без кода (aal2) ничего не получает — ни таблицы, ни функции сайта.
-- Расписания и функции сервера (без входа пользователя) работают как раньше.

create or replace function app_private.aal_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is null
      or coalesce(auth.jwt()->>'aal', 'aal1') = 'aal2'
      or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified')
$$;
grant execute on function app_private.aal_ok() to authenticated;

create or replace function app_private.has_section(p text) returns boolean
language sql stable security definer set search_path to '' as $function$
  select exists (select 1 from public.app_users u
    where u.user_id = auth.uid() and u.status = 'active' and (u.role = 'owner' or u.is_admin or u.is_director or p = any(u.sections)))
    and app_private.aal_ok() $function$;

create or replace function app_private.is_boss() returns boolean
language sql stable security definer set search_path to '' as $function$
  select exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active' and (u.role = 'owner' or u.is_admin))
    and app_private.aal_ok() $function$;

create or replace function app_private.is_director() returns boolean
language sql stable security definer set search_path to '' as $function$
  select exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active'
                 and u.is_director and u.role is distinct from 'owner') and app_private.aal_ok() $function$;

create or replace function app_private.is_owner() returns boolean
language sql stable security definer set search_path to '' as $function$
  select exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active' and u.role = 'owner')
    and app_private.aal_ok() $function$;

create or replace function app_private.my_role() returns text
language sql stable security definer set search_path to '' as $function$
  select u.role from public.app_users u where u.user_id = auth.uid() and u.status = 'active' and app_private.aal_ok()
$function$;

create or replace function app_private.my_access() returns json
language sql stable security definer set search_path to '' as $function$
  select case when u.status = 'active' and app_private.aal_ok() then json_build_object('role', u.role, 'admin', u.is_admin,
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
  where u.user_id = auth.uid() $function$;

-- every table of the site: one more rule on top of the ones it has — without the code nothing is read or written
do $$ declare r record; begin
  for r in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relrowsecurity loop
    execute format('drop policy if exists mfa_gate on public.%I', r.relname);
    execute format('create policy mfa_gate on public.%I as restrictive for all to authenticated using ((select app_private.aal_ok())) with check ((select app_private.aal_ok()))', r.relname);
  end loop;
end $$;
do $$ begin
  begin
    drop policy if exists mfa_gate on storage.objects;
    create policy mfa_gate on storage.objects as restrictive for all to authenticated using ((select app_private.aal_ok())) with check ((select app_private.aal_ok()));
  exception when others then raise notice 'storage policy skipped: %', sqlerrm;
  end;
end $$;

-- the owner resets someone's code (a new or lost phone): at the next sign-in the site asks to set it up again
create or replace function app_private.sec_mfa_reset(p jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v uuid := (p->>'user_id')::uuid; n int;
begin
  if not app_private.is_owner() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  delete from auth.mfa_factors where user_id = v;
  get diagnostics n = row_count;
  if n > 0 then
    insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
    values (auth.uid(), app_private.my_name(), 'login', 'app_users', v::text, 'mfa_reset', app_private.sec_user_name(v));
  end if;
  return n > 0;
end $$;
create or replace function public.security_mfa_reset(p jsonb) returns boolean language sql set search_path = '' as $$ select app_private.sec_mfa_reset(p) $$;
revoke all on function app_private.sec_mfa_reset(jsonb), public.security_mfa_reset(jsonb) from public, anon;
grant execute on function app_private.sec_mfa_reset(jsonb), public.security_mfa_reset(jsonb) to authenticated;

-- the list for «Безопасность» → «Устройства», with the button «Сбросить код»
create or replace function app_private.sec_mfa_list() returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app_private.is_owner() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return (select coalesce(json_agg(json_build_object('id', u.user_id, 'who', coalesce(nullif(u.full_name, ''), u.email),
      'on', exists (select 1 from auth.mfa_factors f where f.user_id = u.user_id and f.status = 'verified')) order by u.full_name), '[]')
    from public.app_users u where u.status = 'active');
end $$;
create or replace function public.security_mfa_list() returns json language sql set search_path = '' as $$ select app_private.sec_mfa_list() $$;
revoke all on function app_private.sec_mfa_list(), public.security_mfa_list() from public, anon;
grant execute on function app_private.sec_mfa_list(), public.security_mfa_list() to authenticated;
