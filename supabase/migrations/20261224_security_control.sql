-- SEC-001: с каких устройств выполнен вход у каждого человека; человек закрывает свои входы, владелец — любые (Оля, 27.12.2026: «чтобы человек мог
-- выкинуть себя, и я могу выкинуть всех»). Перенесено в рабочую базу 27.12.2026 по её «Выпустить сейчас».
-- Выход в браузере ничего не закрывает: уже выданный токен живёт до часа. Поэтому действительность сеанса, блокировка человека
-- и общая остановка проверяются в базе при каждом запросе, в одной точке — app_private.aal_ok(). Через неё уже проходят
-- все таблицы (ограничительная политика mfa_gate), файлы Storage и все функции прав. Оставшиеся служебные вызовы сайта закрыты здесь же.
-- Банк, платежи, выгрузки, расписание и копия базы не меняются: у фоновых задач нет пользователя (auth.uid() is null).

do $$ begin
  if to_regprocedure('app_private.aal_ok()') is null or to_regprocedure('app_private.is_owner()') is null then
    raise exception 'Сначала миграции 20261220_security*.sql'; end if;
end $$;

create table if not exists app_private.sec_blocks (
  user_id uuid primary key, at timestamptz not null default now(), by_user uuid, reason text not null default '');
create table if not exists app_private.sec_lock (
  id int primary key default 1 check (id = 1), on_at timestamptz, by_user uuid, reason text not null default '');
insert into app_private.sec_lock(id) values (1) on conflict do nothing;
-- запрет входа, поставленный нами, и что стояло до него: снимаем ровно своё
create table if not exists app_private.sec_bans (user_id uuid primary key, prev timestamptz, at timestamptz not null default now());
alter table app_private.sec_blocks enable row level security;
alter table app_private.sec_lock enable row level security;
alter table app_private.sec_bans enable row level security;
revoke all on app_private.sec_blocks, app_private.sec_lock, app_private.sec_bans from public, anon, authenticated;

create or replace function app_private.sec_sid() returns uuid language plpgsql stable security definer set search_path to '' as $f$
begin return nullif(auth.jwt() ->> 'session_id', '')::uuid;
exception when others then return '00000000-0000-0000-0000-000000000000'; end $f$;

-- Почему доступ закрыт: null — открыт. Номер сеанса подписан вместе с токеном, убрать его из токена нельзя.
create or replace function app_private.sec_why() returns text language sql stable security definer set search_path to '' as $f$
  select case
    when auth.uid() is null then null
    when exists (select 1 from app_private.sec_blocks b where b.user_id = auth.uid()) then 'blocked'
    when exists (select 1 from app_private.sec_lock l where l.on_at is not null)
      and not exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.role = 'owner' and u.status = 'active') then 'lock'
    when app_private.sec_sid() is not null and not exists (select 1 from auth.sessions s
      where s.id = app_private.sec_sid() and s.user_id = auth.uid() and (s.not_after is null or s.not_after > now())) then 'ended'
  end $f$;
create or replace function app_private.sec_live() returns boolean language sql stable security definer set search_path to '' as $f$ select app_private.sec_why() is null $f$;

create or replace function app_private.sec_gate() returns boolean language plpgsql stable security definer set search_path to '' as $f$
begin
  if not app_private.sec_live() then raise exception using errcode = '42501', message = 'session_ended'; end if;
  return true;
end $f$;

-- Уведомления привязаны к входу: закрыли вход — на это устройство больше ничего не приходит (в уведомлении чата есть текст сообщения).
-- Старые подписки без номера входа сайт перепривязывает сам, когда человек открывает его на своём устройстве.
alter table public.chat_push_subs add column if not exists session_id uuid;
create or replace function app_private.sec_push_sid() returns trigger language plpgsql security definer set search_path to '' as $f$
begin if auth.uid() is not null then new.session_id := app_private.sec_sid(); end if; return new; end $f$;
drop trigger if exists sec_push_sid on public.chat_push_subs;
create trigger sec_push_sid before insert or update on public.chat_push_subs for each row execute function app_private.sec_push_sid();

-- прежние тексты функций — для отката
insert into app_private.fn_snapshot(tag, fn, def)
  select 'security_control_20261224', p.oid::regprocedure, pg_get_functiondef(p.oid) from pg_proc p
  where p.oid = 'app_private.aal_ok()'::regprocedure or p.pronamespace = 'public'::regnamespace and p.proname in ('app_activity_ping', 'app_home_save', 'app_home_usage', 'app_log_auth',
      'app_log_login', 'app_set_lang', 'app_set_title', 'chat_push_drop', 'chat_push_targets', 'security_device_state', 'security_device_trust', 'security_hello', 'security_push_take', 'set_my_photo', 'task_my_open', 'work_contacts_list')
  on conflict (tag, fn) do nothing;

do $do$
declare d text; o text; r record;
begin
  d := pg_get_functiondef('app_private.aal_ok()'::regprocedure);
  if position('sec_live' in d) = 0 then
    o := d;
    d := regexp_replace(d, 'select auth\.uid\(\) is null\s+or not app_private\.sec_code_required\(\)', 'select auth.uid() is null
      or app_private.sec_live() and (not app_private.sec_code_required()');
    d := regexp_replace(d, '(t\.user_id = auth\.uid\(\)\))(\s*\$function\$)', '\1)\2');
    if d = o or position('t.user_id = auth.uid()))' in d) = 0 then raise exception 'security_control: aal_ok изменилась'; end if;
    execute d;
  end if;
  -- служебные вызовы сайта, которые не доходили до aal_ok: свой язык, имя, фото, отметки активности и входа, код и устройства
  for r in select p.oid, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('app_activity_ping', 'app_home_save', 'app_home_usage', 'app_log_auth',
      'app_log_login', 'app_set_lang', 'app_set_title', 'chat_push_drop', 'security_device_state', 'security_device_trust', 'security_hello', 'set_my_photo', 'task_my_open') loop
    d := pg_get_functiondef(r.oid);
    if position('sec_gate' in d) = 0 then
      o := d; d := regexp_replace(d, '(select app_private\.[a-z_]+\([a-z_]*\));?(\s*\$function\$)', '\1 from app_private.sec_gate()\2');
      if d = o then raise exception 'security_control: % изменилась', r.proname; end if;
      execute d;
    end if;
  end loop;
  -- «Рабочие контакты» (v147) проверяли только, что человек активен: закрытый вход их ещё видел
  if to_regprocedure('public.work_contacts_list()') is not null then
    d := pg_get_functiondef('public.work_contacts_list()'::regprocedure);
    if position('sec_gate' in d) = 0 then
      o := d; d := regexp_replace(d, '\nbegin\n', E'\nbegin\n  perform app_private.sec_gate();\n');
      if d = o then raise exception 'security_control: work_contacts_list изменилась'; end if;
      execute d;
    end if;
  end if;
  -- уведомления закрытым людям и на закрытые входы не отправляем
  d := pg_get_functiondef('public.chat_push_targets(bigint,uuid)'::regprocedure);
  if position('sec_blocks' in d) = 0 then
    o := d; d := replace(d, 'where s.user_id <> m.author_id and', 'where s.user_id <> m.author_id
        and not exists (select 1 from app_private.sec_blocks x where x.user_id = s.user_id)
        and (u.role = ''owner'' or not exists (select 1 from app_private.sec_lock x where x.on_at is not null))
        and (s.session_id is null or exists (select 1 from auth.sessions x where x.id = s.session_id)) and');
    if d = o then raise exception 'security_control: chat_push_targets изменилась'; end if;
    execute d;
  end if;
  d := pg_get_functiondef('public.security_push_take(text)'::regprocedure);
  if position('auth.sessions' in d) = 0 then
    o := d; d := replace(d, 'u.status = ''active'' and u.role = ''owner'';', 'u.status = ''active'' and u.role = ''owner''
      and (s2.session_id is null or exists (select 1 from auth.sessions x where x.id = s2.session_id));');
    if d = o then raise exception 'security_control: security_push_take изменилась'; end if;
    execute d;
  end if;
end $do$;

-- Деньги: ещё раз в момент фиксации. Операция, начатая до блокировки, после неё не запишется.
create or replace function app_private.sec_commit() returns trigger language plpgsql security definer set search_path to '' as $f$
begin
  if auth.uid() is not null and not app_private.sec_live() then raise exception using errcode = '42501', message = 'session_ended'; end if;
  return null;
end $f$;
do $$ declare x text; begin
  foreach x in array array['cash_ops', 'spend_requests', 'payroll_sheets', 'cash_handovers'] loop
    if to_regclass('public.' || x) is not null then
      execute format('drop trigger if exists zz_sec_commit on public.%I', x);
      execute format('create constraint trigger zz_sec_commit after insert or update on public.%I deferrable initially deferred for each row execute function app_private.sec_commit()', x);
    end if;
  end loop;
end $$;

-- Запрет входа на стороне Supabase Auth: новый вход и продление сеанса отклоняются. Снимается только то, что поставлено отсюда.
create or replace function app_private.sec_ban_sync() returns void language plpgsql security definer set search_path to '' as $f$
declare lk boolean := exists (select 1 from app_private.sec_lock where on_at is not null);
begin
  -- роль может быть пустой (заявка ещё не одобрена), а строки в app_users может не быть вовсе: закрываем всех, кроме владельца
  with s as (select a.id as user_id from auth.users a where not exists (select 1 from public.app_users u where u.user_id = a.id and u.role = 'owner') and (lk or exists (select 1 from app_private.sec_blocks b where b.user_id = a.id))),
    ins as (insert into app_private.sec_bans(user_id, prev) select s.user_id, a.banned_until from s join auth.users a on a.id = s.user_id on conflict do nothing returning user_id)
  update auth.users set banned_until = now() + interval '100 years' where id in (select user_id from ins);
  with del as (delete from app_private.sec_bans x where not (lk and not exists (select 1 from public.app_users u where u.user_id = x.user_id and u.role = 'owner'))
      and not exists (select 1 from app_private.sec_blocks b where b.user_id = x.user_id) returning user_id, prev)
  update auth.users a set banned_until = del.prev from del where a.id = del.user_id;
end $f$;

-- Свежее подтверждение: пароль или код из письма введены меньше 10 минут назад. Время подписано внутри токена и при продлении сеанса не меняется.
create or replace function app_private.sec_fresh() returns boolean language sql stable security definer set search_path to '' as $f$
  select exists (select 1 from jsonb_array_elements(case when jsonb_typeof(auth.jwt() -> 'amr') = 'array' then auth.jwt() -> 'amr' else '[]'::jsonb end) a
    where a ->> 'method' in ('password', 'otp', 'magiclink', 'recovery', 'totp') and (a ->> 'timestamp') ~ '^[0-9]{9,11}$'
      and to_timestamp((a ->> 'timestamp')::bigint) between now() - interval '10 minutes' and now() + interval '2 minutes') $f$;

create or replace function app_private.sec_session_name(p_sid uuid) returns text language sql stable security definer set search_path to '' as $f$
  select coalesce(l.device, (app_private.sec_ua(x.user_agent) ->> 'browser') || ' · ' || (app_private.sec_ua(x.user_agent) ->> 'os'))
    from auth.sessions x left join app_private.sec_logins l on l.session_id = x.id where x.id = p_sid $f$;
-- Открытые входы одного человека: устройство, откуда, когда вошёл и когда был. Токенов здесь нет.
create or replace function app_private.sec_sessions(p_user uuid) returns jsonb language sql stable security definer set search_path to '' as $f$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'at', x.created_at, 'seen', greatest(x.created_at, x.refreshed_at at time zone 'UTC'), 'me', x.id is not distinct from app_private.sec_sid(),
      'device', app_private.sec_session_name(x.id), 'ip', host(coalesce(x.ip, l.ip)), 'country', app_private.sec_country_name(l.country), 'new', l.new_device and x.created_at > now() - interval '7 days', 'code', t.session_id is not null)
      order by x.id is not distinct from app_private.sec_sid() desc, greatest(x.created_at, x.refreshed_at at time zone 'UTC') desc), '[]')
    from auth.sessions x left join app_private.sec_logins l on l.session_id = x.id left join app_private.sec_trusted_sessions t on t.session_id = x.id
    where x.user_id = p_user and (x.not_after is null or x.not_after > now()) $f$;
-- Закрыть один вход. Украденное устройство перестаёт быть знакомым: когда включён код из письма, без него с этого устройства не войти.
create or replace function app_private.sec_end_one(p_sid uuid) returns void language sql security definer set search_path to '' as $f$
  delete from app_private.sec_trusted_devices d using app_private.sec_trusted_sessions t where t.session_id = p_sid and d.id = t.device_id;
  delete from app_private.sec_trusted_sessions where session_id = p_sid;
  delete from auth.sessions where id = p_sid $f$;

-- Свои входы: видит и закрывает сам человек, кто бы он ни был (директор тоже: это его вход, а не данные фирмы). Чужих здесь не видно и не закрыть.
create or replace function app_private.sec_my(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $f$
declare act text := coalesce(p ->> 'action', 'state'); sid uuid; n int := 0; nm text;
begin
  if not app_private.me_active() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if act = 'state' then return jsonb_build_object('sessions', app_private.sec_sessions(auth.uid())); end if;
  if act = 'end' then
    sid := (p ->> 'session')::uuid;
    if sid is not distinct from app_private.sec_sid() then raise exception using errcode = '22023', message = 'own_session'; end if;
    if exists (select 1 from auth.sessions x where x.id = sid and x.user_id = auth.uid()) then
      nm := app_private.sec_session_name(sid); perform app_private.sec_end_one(sid); n := 1;
    end if;
  elsif act = 'end_others' then
    delete from auth.sessions where user_id = auth.uid() and id is distinct from app_private.sec_sid(); get diagnostics n = row_count;
    delete from public.chat_push_subs where user_id = auth.uid() and session_id is null;
    nm := 'входов: ' || n;
  else raise exception using errcode = '22023', message = 'bad_action'; end if;
  if n > 0 then
    insert into public.audit_log(user_id, user_name, section, tbl, row_id, action, note)
    values (auth.uid(), app_private.my_name(), 'login', 'app_users', auth.uid()::text, 'sec_my_' || act, nm);
  end if;
  return jsonb_build_object('ok', true, 'n', n);
end $f$;

create or replace function app_private.sec_control(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $f$
declare act text := coalesce(p ->> 'action', 'state'); v uuid; sid uuid; n int := 0; v_why text := left(btrim(coalesce(p ->> 'reason', '')), 200); nm text; lk app_private.sec_lock;
begin
  if not app_private.is_owner() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if act = 'state' then
    select * into lk from app_private.sec_lock where id = 1;
    return jsonb_build_object('fresh', app_private.sec_fresh(),
      'lock', case when lk.on_at is not null then jsonb_build_object('at', lk.on_at, 'reason', lk.reason) end,
      'users', (select coalesce(jsonb_agg(jsonb_build_object('id', u.user_id, 'who', app_private.sec_user_name(u.user_id), 'owner', u.role = 'owner',
          'blocked', (select jsonb_build_object('at', b.at, 'reason', b.reason) from app_private.sec_blocks b where b.user_id = u.user_id),
          'sessions', app_private.sec_sessions(u.user_id)) order by u.role = 'owner' desc, app_private.sec_user_name(u.user_id)), '[]')
        from public.app_users u where u.status = 'active' or exists (select 1 from app_private.sec_blocks b where b.user_id = u.user_id) or exists (select 1 from auth.sessions x where x.user_id = u.user_id)));
  end if;
  if act not in ('end', 'end_user', 'block', 'unblock', 'end_all', 'lock', 'unlock') then raise exception using errcode = '22023', message = 'bad_action'; end if;
  if not app_private.sec_fresh() then raise exception using errcode = '42501', message = 'need_password'; end if;
  perform pg_advisory_xact_lock(hashtextextended('adonai.sec.control', 0));

  if act = 'end' then
    sid := (p ->> 'session')::uuid;
    if sid = app_private.sec_sid() then raise exception using errcode = '22023', message = 'own_session'; end if;
    select user_id into v from auth.sessions where id = sid;
    if v is null then return jsonb_build_object('ok', true, 'n', 0); end if;
    nm := app_private.sec_session_name(sid); perform app_private.sec_end_one(sid); n := 1;
  elsif act in ('end_user', 'block', 'unblock') then
    v := (p ->> 'user')::uuid;
    if not exists (select 1 from public.app_users u where u.user_id = v) then raise exception using errcode = '22023', message = 'no_user'; end if;
    if act <> 'end_user' and exists (select 1 from public.app_users u where u.user_id = v and (u.role = 'owner' or u.user_id = auth.uid())) then
      raise exception using errcode = '42501', message = 'owner_protected'; end if;
    if act = 'block' then
      insert into app_private.sec_blocks(user_id, by_user, reason) values (v, auth.uid(), v_why) on conflict do nothing;
      get diagnostics n = row_count;
      delete from app_private.sec_trusted_devices where user_id = v;
    elsif act = 'unblock' then
      delete from app_private.sec_blocks where user_id = v; get diagnostics n = row_count;
    end if;
    if act <> 'unblock' then
      delete from auth.sessions where user_id = v and id is distinct from app_private.sec_sid();
      if act = 'end_user' then get diagnostics n = row_count; end if;
      delete from public.chat_push_subs where user_id = v and session_id is null;
    end if;
    if act <> 'end_user' then perform app_private.sec_ban_sync(); end if;
  elsif act = 'end_all' then
    -- все входы всех людей, и свои на других устройствах тоже: под именем владельца мог войти чужой. Остаётся только этот вход
    delete from auth.sessions where id is distinct from app_private.sec_sid(); get diagnostics n = row_count;
    delete from public.chat_push_subs where session_id is null;
  elsif act = 'lock' then
    update app_private.sec_lock set on_at = now(), by_user = auth.uid(), reason = v_why where id = 1 and on_at is null; get diagnostics n = row_count;
    perform app_private.sec_ban_sync();
    delete from auth.sessions x where not exists (select 1 from public.app_users u where u.user_id = x.user_id and u.role = 'owner');
  else
    update app_private.sec_lock set on_at = null, by_user = null, reason = '' where id = 1 and on_at is not null; get diagnostics n = row_count;
    perform app_private.sec_ban_sync();
  end if;
  delete from app_private.sec_trusted_sessions t where not exists (select 1 from auth.sessions x where x.id = t.session_id);
  -- журнал: кто, когда, что, над кем, основание. Без токенов и номеров сеансов
  if n > 0 then
    insert into public.audit_log(user_id, user_name, section, tbl, row_id, action, note)
    values (auth.uid(), app_private.my_name(), 'login', 'app_users', v::text, 'sec_' || act,
      concat_ws(' · ', case when v is not null then app_private.sec_user_name(v) end, nm, case when act in ('end_user', 'end_all') then 'входов: ' || n end, nullif(v_why, '')));
  end if;
  return jsonb_build_object('ok', true, 'n', n);
end $f$;

create or replace function public.security_my(p jsonb default '{}'::jsonb) returns jsonb language sql set search_path to '' as $f$ select app_private.sec_my(p) $f$;
create or replace function public.security_control(p jsonb default '{}'::jsonb) returns jsonb language sql set search_path to '' as $f$ select app_private.sec_control(p) $f$;
-- Что с моим сеансом: сайт спрашивает, чтобы убрать данные с экрана. Говорит человеку только о нём самом.
create or replace function public.security_session() returns jsonb language sql stable set search_path to '' as $f$ select jsonb_build_object('why', app_private.sec_why()) $f$;

revoke all on function app_private.sec_sid(), app_private.sec_why(), app_private.sec_live(), app_private.sec_gate(), app_private.sec_commit(), app_private.sec_ban_sync(), app_private.sec_fresh(),
  app_private.sec_push_sid(), app_private.sec_sessions(uuid), app_private.sec_session_name(uuid), app_private.sec_end_one(uuid), app_private.sec_my(jsonb), public.security_my(jsonb),
  app_private.sec_control(jsonb), public.security_control(jsonb), public.security_session() from public, anon, authenticated;
grant execute on function app_private.sec_why(), app_private.sec_gate(), app_private.sec_my(jsonb), public.security_my(jsonb), app_private.sec_control(jsonb), public.security_control(jsonb), public.security_session() to authenticated;
notify pgrst, 'reload schema';
