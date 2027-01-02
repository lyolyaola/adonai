-- Сообщения сотрудникам в Telegram (Оля, 02.01.2027: «слать сообщения не на почту, а куда-нибудь в Viber» → «Сделаем в Telegram»).
-- Не отдельная рассылка, а ещё один способ доставки той же очереди app_private.donai_talk: у кого Telegram подключён, тому вместо письма приходит сообщение бота,
-- и копия ложится в чат сайта (отвечают там). Не подключён, отключён или заблокировал бота — по-прежнему письмо.
-- Бот пишет только тому, кто сам вошёл на сайт, взял одноразовый код и нажал «Старт». Чужие сообщения боту не читаются и не хранятся.
-- Ключ бота — секрет сервера TELEGRAM_BOT_TOKEN: в базе, коде, ответах и журнале его нет.
create table if not exists app_private.tg_cfg (
  id int primary key default 1 check (id = 1), enabled boolean not null default false,        -- включается, когда бот подключён владельцем
  everyone boolean not null default false,                                                    -- пока false, подключение видит только владелец
  bot text, hook_at timestamptz);
insert into app_private.tg_cfg(id) values (1) on conflict do nothing;
create table if not exists app_private.tg_links (
  user_id uuid primary key references public.app_users(user_id) on delete cascade, chat_id bigint not null unique, name text, linked_at timestamptz not null default now(), broken_at timestamptz);
create table if not exists app_private.tg_codes (                                             -- хранится только отпечаток кода; у человека один действующий код
  user_id uuid primary key references public.app_users(user_id) on delete cascade, hash text not null unique, expires_at timestamptz not null, used_chat bigint);
alter table app_private.tg_cfg enable row level security; alter table app_private.tg_links enable row level security; alter table app_private.tg_codes enable row level security;
revoke all on app_private.tg_cfg, app_private.tg_links, app_private.tg_codes from public, anon, authenticated, service_role;
alter table app_private.donai_talk add column if not exists tg_status text check (tg_status in ('queued', 'sending', 'sent', 'failed', 'unknown')),
  add column if not exists tg_tries int not null default 0, add column if not exists tg_next timestamptz, add column if not exists tg_lease timestamptz;
create index if not exists donai_talk_tg on app_private.donai_talk(tg_next) where tg_status in ('queued', 'sending');
do $$ begin if not exists (select 1 from vault.decrypted_secrets where name = 'adonai_tg_hook') then
  perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'adonai_tg_hook', 'Адонай: пропуск, с которым Telegram обращается к функции tg'); end if; end $$;

-- чат этого человека, если ему сейчас можно писать в Telegram
create or replace function app_private.tg_chat(u uuid) returns bigint language sql stable security definer set search_path to '' as $f$
  select l.chat_id from app_private.tg_links l join public.app_users a on a.user_id = l.user_id and a.status = 'active' join app_private.tg_cfg c on c.id = 1 and c.enabled
   where l.user_id = u and l.broken_at is null and (c.everyone or a.role = 'owner') $f$;

-- отправка Donai: как было (чат сразу, почта в очередь), но у кого подключён Telegram, вместо письма — Telegram и всегда копия в чат, чтобы было где ответить
create or replace function app_private.donai_team_post(p_id bigint, p_now timestamptz default now()) returns void
language plpgsql security definer set search_path to '' as $f$
declare t app_private.donai_talk; a public.app_users; rid bigint; mid bigint; v_tg boolean;
begin
  select * into t from app_private.donai_talk where id = p_id and dir = 'out' and status = 'draft' for update; if not found then raise exception using errcode = '22023', message = 'not_draft'; end if;
  select * into a from public.app_users where user_id = t.user_id and status = 'active'; if not found then raise exception using errcode = '22023', message = 'not_active'; end if;
  v_tg := t.channel in ('mail', 'both') and app_private.tg_chat(t.user_id) is not null;
  if t.channel in ('chat', 'both') or v_tg then
    perform pg_advisory_xact_lock(hashtext('adonai_donai_note'));                    -- комната одна с утренними сообщениями
    select room_id into rid from app_private.donai_note_rooms where user_id = t.user_id;
    if rid is null then
      insert into public.chat_rooms (kind, title, created_by) values ('group', case when a.lang = 'uk' then 'Донай: мої справи' else 'Донай: мои дела' end, a.user_id) returning id into rid;
      insert into public.chat_members (room_id, user_id) values (rid, a.user_id);
      insert into app_private.donai_note_rooms (user_id, room_id) values (a.user_id, rid);
    end if;
    insert into public.chat_msgs (room_id, author_id, author_name, kind, text, ai) values (rid, '00000000-0000-4000-8000-000000000003', 'Donai', 'text', t.body, true) returning id into mid;
    update public.chat_rooms set last_msg_id = mid, last_msg_at = now() where id = rid;
  end if;
  update app_private.donai_talk set status = 'sent', sent_at = p_now, chat_msg_id = mid,
    tg_status = case when v_tg then 'queued' end, tg_next = case when v_tg then p_now end,
    mail_status = case when not v_tg and t.channel in ('mail', 'both') and nullif(btrim(a.email), '') is not null then 'queued' end, mail_next = p_now where id = p_id;
end $f$;

-- Telegram не смог: то же сообщение уходит письмом. Пробное сообщение письмом не заменяется
create or replace function app_private.tg_to_mail(p_id bigint, p_now timestamptz) returns void language sql security definer set search_path to '' as $f$
  update app_private.donai_talk t set tg_status = 'failed', tg_lease = null, mail_next = p_now,
    mail_status = case when t.topic <> 'tg_test' and t.mail_status is null and exists (select 1 from public.app_users a where a.user_id = t.user_id and a.status = 'active' and nullif(btrim(a.email), '') is not null) then 'queued' else t.mail_status end
   where t.id = p_id $f$;

create or replace function app_private.tg_next(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare c app_private.donai_team_cfg; t app_private.donai_talk; tm time := (p_now at time zone 'Europe/Kyiv')::time; v_chat bigint; v_room bigint; v_site text; r record;
begin
  select * into c from app_private.donai_team_cfg where id = 1;
  update app_private.donai_talk set tg_status = 'unknown', tg_lease = null where tg_status = 'sending' and tg_lease < p_now;                         -- ответа не было: второй раз не слать
  -- человек успел отключить Telegram, или бот два часа не отвечает: письмом
  for r in select x.id from app_private.donai_talk x where x.tg_status = 'queued' and x.tg_next <= p_now and (app_private.tg_chat(x.user_id) is null or x.tg_tries > 0 and x.sent_at < p_now - interval '2 hours') loop perform app_private.tg_to_mail(r.id, p_now); end loop;
  select x.* into t from app_private.donai_talk x where x.tg_status = 'queued' and x.tg_next <= p_now and (x.topic = 'tg_test' or c.enabled and tm >= c.mail_from and tm < c.mail_to) order by x.tg_next, x.id limit 1 for update skip locked;
  if t.id is null then return null; end if;
  v_chat := app_private.tg_chat(t.user_id); select room_id into v_room from app_private.donai_note_rooms where user_id = t.user_id; select rtrim(site, '/') || '/' into v_site from app_private.digest_settings where id = 1;
  update app_private.donai_talk set tg_status = 'sending', tg_tries = tg_tries + 1, tg_lease = p_now + interval '10 minutes' where id = t.id;
  return jsonb_build_object('id', t.id, 'chat', v_chat, 'text', t.body || case when t.topic = 'tg_test' then '' when t.lang = 'uk'
    then E'\n\nDonai, ШІ-помічник фірми «Адонай» (програма, не людина). Тут відповіді не читаються, відповісти можна в чаті сайту: '
    else E'\n\nDonai, ИИ-помощник фирмы «Адонай» (программа, не человек). Здесь ответы не читаются, ответить можно в чате сайта: ' end || case when t.topic = 'tg_test' then '' else coalesce(v_site, '') || '#/chat' || coalesce('/' || v_room, '') end);
end $f$;

-- p_result: sent | blocked (человек закрыл бота) | perm (не принято) | temp (повторить) | wait (не работает сам бот, попытка идёт в счёт двух часов) | unknown
create or replace function app_private.tg_result(p_id bigint, p_result text, p_wait int default null, p_now timestamptz default now()) returns text
language plpgsql security definer set search_path to '' as $f$
declare t app_private.donai_talk;
begin
  select * into t from app_private.donai_talk where id = p_id for update;
  if t.id is null or p_result not in ('sent', 'blocked', 'perm', 'temp', 'wait', 'unknown') then raise exception using errcode = '22023', message = 'bad_result'; end if;
  if not (t.tg_status = 'sending' or t.tg_status = 'unknown' and p_result = 'sent') then return t.tg_status; end if;
  if p_result = 'blocked' then update app_private.tg_links set broken_at = p_now where user_id = t.user_id; end if;
  if p_result in ('blocked', 'perm') or p_result = 'temp' and t.tg_tries >= 3 then perform app_private.tg_to_mail(p_id, p_now); return 'failed'; end if;
  update app_private.donai_talk set tg_lease = null, tg_status = case when p_result in ('sent', 'unknown') then p_result else 'queued' end,
    tg_next = p_now + make_interval(secs => case when p_result = 'wait' then greatest(least(coalesce(p_wait, 600), 3600), 5) else 60 * t.tg_tries end) where id = p_id;
  return case when p_result in ('sent', 'unknown') then p_result else 'queued' end;
end $f$;

-- будит функцию tg, только если есть что слать. Ключ тот же, что у писем
create or replace function app_private.tg_tick() returns text
language plpgsql security definer set search_path to '' as $f$
declare u text; k text; r record;
begin
  if not exists (select 1 from app_private.donai_talk where tg_status = 'queued' and tg_next <= now() or tg_status = 'sending' and tg_lease < now()) then return 'empty'; end if;
  if not (select enabled from app_private.tg_cfg where id = 1) then                    -- бот выключен: ничего не застревает, уходит письмом
    for r in select id from app_private.donai_talk where tg_status = 'queued' loop perform app_private.tg_to_mail(r.id, now()); end loop; return 'off'; end if;
  select regexp_replace(send_url, '[^/]*$', 'tg') into u from app_private.digest_settings where id = 1; select decrypted_secret into k from vault.decrypted_secrets where name = 'adonai_digest_key';
  if u is null or k is null then return 'no_key'; end if;
  perform net.http_post(url := u, body := '{}'::jsonb, headers := jsonb_build_object('Content-Type', 'application/json', 'x-adonai-digest', k), timeout_milliseconds := 60000);
  return 'sent';
end $f$;

-- свой Telegram в «Профиле»: одно действие за вызов, в ответ новое состояние
create or replace function public.tg_my(p jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare a text := coalesce(p->>'action', 'state'); u uuid := auth.uid(); c app_private.tg_cfg; me public.app_users; l app_private.tg_links; v_code text; own boolean;
begin
  perform app_private.sec_gate();
  select * into me from public.app_users where user_id = u and status = 'active'; if not found then raise exception using errcode = '42501', message = 'no_access'; end if;
  own := app_private.is_owner(); select * into c from app_private.tg_cfg where id = 1;
  if not own and not (c.everyone and c.enabled) then return jsonb_build_object('show', false); end if;
  if a in ('setup', 'test') and not own then raise exception using errcode = '42501', message = 'owner_only'; end if;
  if a = 'link' then
    if not c.enabled or c.bot is null then raise exception using errcode = '22023', message = 'no_bot'; end if;
    v_code := encode(extensions.gen_random_bytes(24), 'hex');
    insert into app_private.tg_codes(user_id, hash, expires_at) values (u, encode(extensions.digest(v_code, 'sha256'), 'hex'), now() + interval '10 minutes')
      on conflict (user_id) do update set hash = excluded.hash, expires_at = excluded.expires_at, used_chat = null;
  elsif a = 'unlink' then
    delete from app_private.tg_links where user_id = u; delete from app_private.tg_codes where user_id = u;
    insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note) values (u, app_private.my_name(), 'users', 'tg_links', u::text, 'tg_unlink', 'Telegram отключён');
  elsif a = 'test' then
    if app_private.tg_chat(u) is null then raise exception using errcode = '22023', message = 'not_linked'; end if;
    if exists (select 1 from app_private.donai_talk where user_id = u and topic = 'tg_test' and created_at > now() - interval '30 seconds') then raise exception using errcode = '22023', message = 'too_often'; end if;
    insert into app_private.donai_talk(user_id, dir, topic, status, channel, lang, body, sent_at, tg_status, tg_next)
      values (u, 'out', 'tg_test', 'sent', 'mail', case when me.lang = 'uk' then 'uk' else 'ru' end, case when me.lang = 'uk' then E'Пробне повідомлення з сайту Адонай.\n\nТак сюди приходитимуть повідомлення Donai, ШІ-помічника фірми.' else E'Пробное сообщение с сайта Адонай.\n\nТак сюда будут приходить сообщения Donai, ИИ-помощника фирмы.' end, now(), 'queued', now());
  elsif a not in ('state', 'setup') then raise exception using errcode = '22023', message = 'bad_action'; end if;
  select * into l from app_private.tg_links where user_id = u;
  return jsonb_build_object('show', true, 'owner', own, 'bot', c.bot, 'on', c.enabled, 'everyone', c.everyone, 'url', case when v_code is not null then 'https://t.me/' || c.bot || '?start=' || v_code end,
    'link', case when l.user_id is not null then jsonb_build_object('name', l.name, 'at', l.linked_at, 'broken', l.broken_at is not null) end,
    'test', (select x.tg_status from app_private.donai_talk x where own and x.user_id = u and x.topic = 'tg_test' order by x.id desc limit 1));
end $f$;

-- для функции tg (служебный ключ)
create or replace function public.tg_srv(p_do text, p jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare h text; k app_private.tg_codes; a public.app_users; v_chat bigint; v_lang text;
begin
  if p_do = 'hook_ok' then select decrypted_secret into h from vault.decrypted_secrets where name = 'adonai_tg_hook'; return to_jsonb(h is not null and p->>'key' is not distinct from h);
  elsif p_do = 'hook_key' then select decrypted_secret into h from vault.decrypted_secrets where name = 'adonai_tg_hook'; return to_jsonb(h);
  elsif p_do = 'send_ok' then select decrypted_secret into h from vault.decrypted_secrets where name = 'adonai_digest_key'; return to_jsonb(h is not null and p->>'key' is not distinct from h and (select enabled from app_private.tg_cfg where id = 1));
  elsif p_do = 'ready' then
    if coalesce(p->>'bot', '') !~ '^[A-Za-z0-9_]{5,32}$' then raise exception using errcode = '22023', message = 'bad_bot'; end if;
    update app_private.tg_cfg set bot = p->>'bot', enabled = true, hook_at = now() where id = 1; return to_jsonb(true);
  elsif p_do = 'next' then return app_private.tg_next();
  elsif p_do = 'result' then return to_jsonb(app_private.tg_result((p->>'id')::bigint, p->>'result', (p->>'wait')::int));
  elsif p_do = 'start' then
    v_chat := (p->>'chat')::bigint; if v_chat is null or v_chat <= 0 then raise exception using errcode = '22023', message = 'bad_chat'; end if;      -- только личный чат
    select * into k from app_private.tg_codes where hash = encode(extensions.digest(coalesce(p->>'code', ''), 'sha256'), 'hex') for update;
    select * into a from public.app_users where user_id = k.user_id and status = 'active'; v_lang := case when a.lang = 'uk' then 'uk' else 'ru' end;
    if k.user_id is null or a.user_id is null or k.expires_at < now() or k.used_chat is not null and k.used_chat <> v_chat or not exists (select 1 from app_private.tg_cfg where id = 1 and enabled and (everyone or a.role = 'owner')) then return jsonb_build_object('r', 'bad', 'lang', v_lang); end if;
    if k.used_chat = v_chat then return jsonb_build_object('r', 'ok', 'lang', v_lang); end if;                                              -- Telegram повторил то же нажатие
    if exists (select 1 from app_private.tg_links where chat_id = v_chat and user_id <> k.user_id) then return jsonb_build_object('r', 'taken', 'lang', v_lang); end if;
    insert into app_private.tg_links(user_id, chat_id, name) values (k.user_id, v_chat, left(nullif(btrim(regexp_replace(coalesce(p->>'name', ''), '[[:cntrl:]]+', ' ', 'g')), ''), 80))
      on conflict (user_id) do update set chat_id = excluded.chat_id, name = excluded.name, linked_at = now(), broken_at = null;
    update app_private.tg_codes set used_chat = v_chat where user_id = k.user_id;
    insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note) values (k.user_id, a.full_name, 'users', 'tg_links', k.user_id::text, 'tg_link', 'Telegram подключён');
    return jsonb_build_object('r', 'ok', 'lang', v_lang);
  end if;
  raise exception using errcode = '22023', message = 'bad_do';
end $f$;

-- окно «Donai и сотрудники»: подключён ли Telegram и чем кончилась отправка. Правка поверх того, что стоит в базе
do $m$
declare src text := pg_get_functiondef('public.donai_team(jsonb)'::regprocedure); r record;
begin
  if position('tg_chat' in src) = 0 then
    for r in select * from (values ($a$'channel', d.channel, 'body', d.body,$a$, $b$'channel', d.channel, 'tg', app_private.tg_chat(d.user_id) is not null, 'body', d.body,$b$),
      ($a$'by', g.channel_by, 'evening',$a$, $b$'by', g.channel_by, 'tg', app_private.tg_chat(u.user_id) is not null, 'evening',$b$), ($a$'mail', x.mail_status) order by x.id)$a$, $b$'mail', x.mail_status, 'tg', x.tg_status) order by x.id)$b$)) v(a, b) loop
      if position(r.a in src) = 0 then raise exception 'tg: в donai_team не найдено место правки: %', r.a; end if; src := replace(src, r.a, r.b);
    end loop; execute src;
  end if;
end $m$;

do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('app_private', 'public') and p.proname like 'tg\_%' or n.nspname = 'app_private' and p.proname = 'donai_team_post' loop execute format('revoke all on function %s from public, anon, authenticated, service_role', f); end loop; end $$;
grant execute on function public.tg_my(jsonb) to authenticated;
grant execute on function public.tg_srv(text, jsonb) to service_role;
