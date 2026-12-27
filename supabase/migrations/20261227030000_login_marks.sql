-- SEC-004: пометка «Claude, проверка» у входов, которые сделал Claude ради задачи (Оля, 27.12.2026: «запоминай эти входы и как-то помечай их…
-- что это ты заходил, выполнял задачу, чтобы я не пугалась»).
-- Пометка — запись про один конкретный вход. Её ставит только служебное подключение к базе: с сайта, с паролем владельца и с сервисным ключом
-- поставить нельзя. Название браузера ничего не доказывает (его можно подделать): без записи вход, который зовёт себя Claude, показывается как неподтверждённый.
-- Права и входы пометка не меняет.
do $$ begin if to_regprocedure('app_private.sec_sessions(uuid)') is null then raise exception 'Сначала миграция 20261224_security_control.sql'; end if; end $$;

create table if not exists app_private.sec_marks (
  session_id uuid primary key, user_id uuid not null, task text not null check (length(btrim(task)) between 3 and 120), login_at timestamptz not null, at timestamptz not null default now());
alter table app_private.sec_marks enable row level security;
revoke all on app_private.sec_marks from public, anon, authenticated, service_role;

-- p_at — время входа, которое тред видит на своём экране («Профиль», «Где вы вошли», строка «вы сейчас здесь»). Не совпало или вход не один — отказ.
create or replace function app_private.sec_mark_claude(p_session uuid, p_task text, p_at timestamptz) returns text language plpgsql security definer set search_path to '' as $f$
declare l app_private.sec_logins; t text := btrim(regexp_replace(coalesce(p_task, ''), '\s+', ' ', 'g'));
begin
  if auth.uid() is not null or coalesce(auth.jwt() ->> 'role', '') <> '' then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if length(t) not between 3 and 120 then raise exception 'mark: нужна задача, от 3 до 120 знаков'; end if;
  select * into l from app_private.sec_logins where session_id = p_session;
  if not found then raise exception 'mark: такого входа нет'; end if;
  if p_at is null or abs(extract(epoch from l.at - p_at)) > 90 then raise exception 'mark: время входа не совпало'; end if;
  if l.at < now() - interval '24 hours' then raise exception 'mark: старые входы не помечаются'; end if;
  if coalesce(l.user_agent, '') !~ 'Claude-Agent' then raise exception 'mark: это не браузер Claude'; end if;
  if not l.evaluated then raise exception 'mark: вход ещё не проверен сайтом, повторите через минуту'; end if;
  insert into app_private.sec_marks(session_id, user_id, task, login_at) values (l.session_id, l.user_id, t, l.at) on conflict do nothing;
  if not found then return 'уже помечен'; end if;
  -- Тревоги, которые появились только из-за этого входа: объясняем и считаем прочитанными. Если за то же время был другой такой же вход без пометки, тревога остаётся красной.
  -- Ключ тревоги меняем: повтор за 12 часов сайт не сообщает, и чужой вход после нашего должен поднять новую тревогу.
  update app_private.sec_alerts a set title = 'Claude, проверка: ' || a.title, body = 'Это Claude, проверка сайта. Задача: ' || t || '. ' || a.body, seen_at = coalesce(a.seen_at, now()), ref_key = a.ref_key || '|claude|' || l.id
    where a.at >= l.at - interval '1 minute' and (a.kind in ('login_bot', 'login_new_device') and a.ref_key = l.user_id::text || '|' || l.device or a.kind = 'login_country' and a.ref_key = l.user_id::text || '|' || upper(l.country))
      and not exists (select 1 from app_private.sec_logins o where o.user_id = l.user_id and o.id <> l.id and o.at >= a.at - interval '5 minutes'
        and (a.kind <> 'login_country' and o.device is not distinct from l.device or a.kind = 'login_country' and upper(o.country) = upper(l.country) or not o.evaluated)
        and not exists (select 1 from app_private.sec_marks m where m.session_id = o.session_id));
  insert into public.audit_log(user_id, user_name, section, tbl, row_id, action, note)
    values (null, 'Claude', 'login', 'app_users', l.user_id::text, 'sec_claude', concat_ws(' · ', app_private.sec_user_name(l.user_id), l.device, 'задача: ' || t));
  return 'помечен';
end $f$;
create or replace function app_private.sec_mark_task(p_session uuid) returns text language sql stable security definer set search_path to '' as $f$ select m.task from app_private.sec_marks m where m.session_id = p_session $f$;
revoke all on function app_private.sec_mark_claude(uuid, text, timestamptz), app_private.sec_mark_task(uuid) from public, anon, authenticated, service_role;

insert into app_private.fn_snapshot(tag, fn, def)
  select 'login_marks_20261227', p.oid::regprocedure, pg_get_functiondef(p.oid) from pg_proc p where p.oid in ('app_private.sec_sessions(uuid)'::regprocedure, 'app_private.sec_overview(jsonb)'::regprocedure)
  on conflict (tag, fn) do nothing;
do $do$
declare d text; o text;
begin
  d := pg_get_functiondef('app_private.sec_sessions(uuid)'::regprocedure);
  if position('sec_mark_task' in d) = 0 then
    o := d; d := replace(d, '''new'', l.new_device and x.created_at > now() - interval ''7 days''', '''claude'', app_private.sec_mark_task(x.id), ''claims'', coalesce(x.user_agent, l.user_agent, '''') ~* ''claude'', ''new'', l.new_device and app_private.sec_mark_task(x.id) is null and x.created_at > now() - interval ''7 days''');
    if d = o then raise exception 'login_marks: sec_sessions изменилась'; end if; execute d;
  end if;
  d := pg_get_functiondef('app_private.sec_overview(jsonb)'::regprocedure);
  if position('sec_mark_task' in d) = 0 then
    o := d; d := replace(d, '''site'', l.source = ''site'')', '''site'', l.source = ''site'', ''claude'', app_private.sec_mark_task(l.session_id), ''claims'', coalesce(l.user_agent, '''') ~* ''claude'')');
    if d = o then raise exception 'login_marks: sec_overview изменилась'; end if; execute d;
  end if;
end $do$;
