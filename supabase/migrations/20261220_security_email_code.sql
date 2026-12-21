-- Адонай — код входа по почте вместо приложения (Оля, 20.12.2026: «Да, код по почте»).
-- Новое устройство: после пароля на почту приходит код (письмо Supabase «Magic Link» с {{ .Token }}), его вводят на сайте.
-- Знакомое устройство сайт помнит 90 дней и код не спрашивает. Обязательно для всех, когда владелец включит
-- (кнопка в «Безопасность» включает только после того, как сама владелица получила и ввела код — так письмо проверено).
-- База: без подтверждённого входа (код из письма, письмо смены пароля или знакомое устройство) ничего не отдаёт.

-- the app code (TOTP) is not used any more: its keys were removed separately on 21.12.2026
-- (delete from auth.mfa_factors where status = 'unverified'; there was one, never confirmed).
-- Applied 21.12.2026 as migration security_email_code.

create table if not exists app_private.sec_trusted_devices (
  id bigserial primary key,
  user_id uuid not null,
  token_hash text not null unique,
  name text,
  created_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '90 days',
  ip inet
);
create index if not exists sec_trusted_devices_user on app_private.sec_trusted_devices (user_id);
create table if not exists app_private.sec_trusted_sessions (
  session_id uuid primary key,
  user_id uuid not null,
  device_id bigint references app_private.sec_trusted_devices (id) on delete cascade,
  at timestamptz not null default now()
);
alter table app_private.sec_trusted_devices enable row level security;
alter table app_private.sec_trusted_sessions enable row level security;
revoke all on app_private.sec_trusted_devices, app_private.sec_trusted_sessions from public, anon, authenticated;

create or replace function app_private.sec_code_required() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select (val #>> '{}')::boolean from app_private.sec_state where key = 'code_required'), false)
$$;

-- the session proved the mailbox: signed in with the code from the letter, or came from the password-reset letter
create or replace function app_private.sec_session_mailed() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from jsonb_array_elements(case when jsonb_typeof(auth.jwt()->'amr') = 'array' then auth.jwt()->'amr' else '[]'::jsonb end) a
                  where a->>'method' in ('otp', 'magiclink', 'recovery'))
$$;

create or replace function app_private.aal_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is null
      or not app_private.sec_code_required()
      or app_private.sec_session_mailed()
      or exists (select 1 from app_private.sec_trusted_sessions t
                  where t.session_id = nullif(auth.jwt()->>'session_id', '')::uuid and t.user_id = auth.uid())
$$;
grant execute on function app_private.aal_ok() to authenticated;

-- The site asks at every start: is this sign-in confirmed? A remembered device confirms it without a code.
create or replace function app_private.sec_device_state(p jsonb) returns json
language plpgsql security definer set search_path = '' as $$
declare sid uuid; d app_private.sec_trusted_devices; tok text := nullif(p->>'device', ''); active boolean; em text;
begin
  if auth.uid() is null then return json_build_object('required', false, 'trusted', false); end if;
  begin sid := nullif(auth.jwt()->>'session_id', '')::uuid; exception when others then sid := null; end;
  select exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active') into active;
  select email into em from auth.users where id = auth.uid();
  if not app_private.sec_code_required() or not active then
    return json_build_object('required', false, 'trusted', true, 'email', em);
  end if;
  if tok is not null then
    select * into d from app_private.sec_trusted_devices
     where user_id = auth.uid() and token_hash = encode(extensions.digest(tok, 'sha256'), 'hex') and expires_at > now();
    if d.id is not null then
      update app_private.sec_trusted_devices set last_at = now() where id = d.id;
      if sid is not null then
        insert into app_private.sec_trusted_sessions (session_id, user_id, device_id) values (sid, auth.uid(), d.id)
        on conflict (session_id) do nothing;
      end if;
      return json_build_object('required', true, 'trusted', true, 'email', em);
    end if;
  end if;
  if app_private.sec_session_mailed() then
    return json_build_object('required', true, 'trusted', true, 'remember', true, 'email', em);
  end if;
  if exists (select 1 from app_private.sec_trusted_sessions where session_id = sid and user_id = auth.uid()) then
    return json_build_object('required', true, 'trusted', true, 'email', em);
  end if;
  return json_build_object('required', true, 'trusted', false, 'email', em);
end $$;

-- After the code from the letter: remember this device for 90 days. The token is made here; the site keeps it.
create or replace function app_private.sec_device_trust(p jsonb) returns json
language plpgsql security definer set search_path = '' as $$
declare sid uuid; tok text; v bigint; h jsonb; v_ip inet;
begin
  if auth.uid() is null or not app_private.sec_session_mailed() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  begin sid := nullif(auth.jwt()->>'session_id', '')::uuid; exception when others then sid := null; end;
  begin h := current_setting('request.headers', true)::jsonb; exception when others then h := '{}'; end;
  begin v_ip := nullif(coalesce(h->>'cf-connecting-ip', ''), '')::inet; exception when others then v_ip := null; end;
  tok := encode(extensions.gen_random_bytes(32), 'hex');
  insert into app_private.sec_trusted_devices (user_id, token_hash, name, ip)
  values (auth.uid(), encode(extensions.digest(tok, 'sha256'), 'hex'),
    left(coalesce(nullif(p->>'name', ''), (app_private.sec_ua(h->>'user-agent')->>'browser') || ' · ' || (app_private.sec_ua(h->>'user-agent')->>'os')), 60), v_ip)
  returning id into v;
  if sid is not null then
    insert into app_private.sec_trusted_sessions (session_id, user_id, device_id) values (sid, auth.uid(), v)
    on conflict (session_id) do update set device_id = excluded.device_id;
  end if;
  return json_build_object('device', tok, 'days', 90);
end $$;

-- owner: the remembered devices, «Забыть», and switching the code on for everyone
create or replace function app_private.sec_devices_list() returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app_private.is_owner() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return json_build_object('required', app_private.sec_code_required(),
    'devices', (select coalesce(json_agg(json_build_object('id', d.id, 'who', app_private.sec_user_name(d.user_id), 'name', d.name,
        'first', d.created_at, 'last', d.last_at, 'until', d.expires_at, 'ip', host(d.ip)) order by d.last_at desc), '[]')
      from app_private.sec_trusted_devices d where d.expires_at > now()));
end $$;

create or replace function app_private.sec_device_forget(p jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare d app_private.sec_trusted_devices;
begin
  if not app_private.is_owner() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  delete from app_private.sec_trusted_devices where id = (p->>'id')::bigint returning * into d;
  if d.id is null then return false; end if;
  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
  values (auth.uid(), app_private.my_name(), 'login', 'app_users', d.user_id::text, 'device_forget', app_private.sec_user_name(d.user_id) || ': ' || coalesce(d.name, ''));
  return true;
end $$;

create or replace function app_private.sec_code_require(p jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v boolean := coalesce((p->>'on')::boolean, true);
begin
  if not app_private.is_owner() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  -- switching on only from a sign-in made with the code from the letter: so the letter is known to work
  if v and not app_private.sec_session_mailed() then raise exception using errcode = '42501', message = 'code_first'; end if;
  insert into app_private.sec_state (key, val, at) values ('code_required', to_jsonb(v), now())
    on conflict (key) do update set val = excluded.val, at = now();
  insert into public.audit_log (user_id, user_name, section, action, note)
  values (auth.uid(), app_private.my_name(), 'login', case when v then 'code_on' else 'code_off' end, null);
  return v;
end $$;

create or replace function public.security_device_state(p jsonb) returns json language sql set search_path = '' as $$ select app_private.sec_device_state(p) $$;
create or replace function public.security_device_trust(p jsonb) returns json language sql set search_path = '' as $$ select app_private.sec_device_trust(p) $$;
create or replace function public.security_devices_list() returns json language sql set search_path = '' as $$ select app_private.sec_devices_list() $$;
create or replace function public.security_device_forget(p jsonb) returns boolean language sql set search_path = '' as $$ select app_private.sec_device_forget(p) $$;
create or replace function public.security_code_require(p jsonb) returns boolean language sql set search_path = '' as $$ select app_private.sec_code_require(p) $$;
revoke all on function app_private.sec_device_state(jsonb), app_private.sec_device_trust(jsonb), app_private.sec_devices_list(),
  app_private.sec_device_forget(jsonb), app_private.sec_code_require(jsonb), app_private.sec_code_required(), app_private.sec_session_mailed(),
  public.security_device_state(jsonb), public.security_device_trust(jsonb), public.security_devices_list(), public.security_device_forget(jsonb),
  public.security_code_require(jsonb) from public, anon;
grant execute on function app_private.sec_device_state(jsonb), app_private.sec_device_trust(jsonb), app_private.sec_devices_list(),
  app_private.sec_device_forget(jsonb), app_private.sec_code_require(jsonb), app_private.sec_code_required(), app_private.sec_session_mailed(),
  public.security_device_state(jsonb), public.security_device_trust(jsonb), public.security_devices_list(), public.security_device_forget(jsonb),
  public.security_code_require(jsonb) to authenticated;
-- the app-code functions are not used any more
revoke all on function public.security_mfa_reset(jsonb), public.security_mfa_list() from authenticated;

-- cleanup with the night check
create or replace function app_private.sec_device_cleanup() returns void
language sql security definer set search_path = '' as $$
  delete from app_private.sec_trusted_sessions t where not exists (select 1 from auth.sessions s where s.id = t.session_id);
  delete from app_private.sec_trusted_devices where expires_at < now() - interval '7 days';
$$;
select cron.schedule('adonai-sec-devices', '50 1 * * *', $$select app_private.sec_device_cleanup();$$);
