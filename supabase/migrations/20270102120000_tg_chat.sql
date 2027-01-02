-- Личный чат сайта и Telegram в обе стороны (Оля 02.01.2027: «А может как-то связать телеграм и чат?» → «Да, с личных»).
-- Из чата: личное сообщение коллеги или Donai приходит боту того, кому написано. Из Telegram: ответ встаёт в ту же переписку от имени ответившего.
-- Группы и общий чат не участвуют. Непонятно, кому ответ, — бот спрашивает кнопками и не угадывает.
create table if not exists app_private.tg_chat_out (                                         -- очередь: одно сообщение одному человеку один раз
  id bigint generated always as identity primary key, msg_id bigint not null references public.chat_msgs(id) on delete cascade, user_id uuid not null references public.app_users(user_id) on delete cascade,
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'unknown', 'skipped')), tries int not null default 0, next_at timestamptz not null default now(), lease timestamptz, at timestamptz not null default now(),
  unique (msg_id, user_id));
create index if not exists tg_chat_out_wait on app_private.tg_chat_out(next_at) where status in ('queued', 'sending');
create table if not exists app_private.tg_map (                                              -- какое сообщение в Telegram из какой переписки: по нему находится место ответа
  chat_id bigint not null, tg_id bigint not null, user_id uuid not null references public.app_users(user_id) on delete cascade, room_id bigint not null references public.chat_rooms(id) on delete cascade, at timestamptz not null default now(), primary key (chat_id, tg_id));
create table if not exists app_private.tg_in (                                               -- пришедшее из Telegram: повтор не встанет дважды; текст хранится, только пока человек не выбрал кому
  chat_id bigint not null, tg_id bigint not null, user_id uuid references public.app_users(user_id) on delete cascade, state text not null check (state in ('ask', 'done', 'no')), body text, room_id bigint, at timestamptz not null default now(), primary key (chat_id, tg_id));
alter table app_private.tg_chat_out enable row level security; alter table app_private.tg_map enable row level security; alter table app_private.tg_in enable row level security;
revoke all on app_private.tg_chat_out, app_private.tg_map, app_private.tg_in from public, anon, authenticated, service_role;

-- можно ли сейчас человеку в Telegram: активен, не закрыт безопасностью, вход фирмы не заперт
create or replace function app_private.tg_allowed(u uuid) returns boolean language sql stable security definer set search_path to '' as $f$
  select exists (select 1 from public.app_users a join app_private.tg_cfg c on c.id = 1 and c.enabled where a.user_id = u and a.status = 'active' and (c.everyone or a.role = 'owner')
    and not exists (select 1 from app_private.sec_blocks b where b.user_id = u) and (a.role = 'owner' or not exists (select 1 from app_private.sec_lock k where k.on_at is not null))) $f$;
create or replace function app_private.tg_chat(u uuid) returns bigint language sql stable security definer set search_path to '' as $f$
  select l.chat_id from app_private.tg_links l where l.user_id = u and l.broken_at is null and app_private.tg_allowed(u) $f$;
-- личная переписка этого человека: вдвоём или его комната с Donai, и он сам в ней состоит
create or replace function app_private.tg_room(u uuid, p_room bigint) returns boolean language sql stable security definer set search_path to '' as $f$
  select exists (select 1 from public.chat_rooms r join public.chat_members m on m.room_id = r.id and m.user_id = u where r.id = p_room
    and (r.kind = 'direct' or exists (select 1 from app_private.donai_note_rooms d where d.room_id = r.id and d.user_id = u))) $f$;
create or replace function app_private.tg_room_name(u uuid, p_room bigint) returns text language sql stable security definer set search_path to '' as $f$
  select case when r.kind = 'direct' then (select coalesce(nullif(btrim(a.full_name), ''), a.email) from public.chat_members m join public.app_users a on a.user_id = m.user_id where m.room_id = r.id and m.user_id <> u limit 1) else 'Donai' end
    from public.chat_rooms r where r.id = p_room $f$;

-- новое сообщение в чате: в очередь тем, у кого подключён Telegram, кроме автора. Сбой здесь не мешает чату
create or replace function app_private.tg_chat_new() returns trigger language plpgsql security definer set search_path to '' as $f$
declare k int;
begin
  insert into app_private.tg_chat_out(msg_id, user_id) select new.id, m.user_id from public.chat_members m
    where m.room_id = new.room_id and m.user_id <> new.author_id and app_private.tg_chat(m.user_id) is not null and app_private.tg_room(m.user_id, new.room_id) on conflict do nothing;
  get diagnostics k = row_count; if k > 0 then perform app_private.tg_tick(); end if;
  return new;
exception when others then raise warning 'tg_chat_new: %', sqlstate; return new;
end $f$;
drop trigger if exists tg_chat_new on public.chat_msgs;
create trigger tg_chat_new after insert on public.chat_msgs for each row execute function app_private.tg_chat_new();

-- будит функцию tg, только если есть что слать
create or replace function app_private.tg_tick() returns text
language plpgsql security definer set search_path to '' as $f$
declare u text; k text; r record;
begin
  if not exists (select 1 from app_private.donai_talk where tg_status = 'queued' and tg_next <= now() or tg_status = 'sending' and tg_lease < now())
    and not exists (select 1 from app_private.tg_chat_out where status = 'queued' and next_at <= now() or status = 'sending' and lease < now()) then return 'empty'; end if;
  if not (select enabled from app_private.tg_cfg where id = 1) then                    -- бот выключен: ничего не застревает, Donai уходит письмом, личное остаётся в чате сайта
    for r in select id from app_private.donai_talk where tg_status = 'queued' loop perform app_private.tg_to_mail(r.id, now()); end loop;
    update app_private.tg_chat_out set status = 'skipped' where status = 'queued'; return 'off'; end if;
  select regexp_replace(send_url, '[^/]*$', 'tg') into u from app_private.digest_settings where id = 1; select decrypted_secret into k from vault.decrypted_secrets where name = 'adonai_digest_key';
  if u is null or k is null then return 'no_key'; end if;
  perform net.http_post(url := u, body := '{}'::jsonb, headers := jsonb_build_object('Content-Type', 'application/json', 'x-adonai-digest', k), timeout_milliseconds := 60000);
  return 'sent';
end $f$;

-- следующее на отправку: сначала очередь Donai (как было), потом личный чат. Номер из очереди чата отрицательный
create or replace function app_private.tg_next(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare c app_private.donai_team_cfg; t app_private.donai_talk; tm time := (p_now at time zone 'Europe/Kyiv')::time; v_chat bigint; v_room bigint; v_site text; r record; uk boolean; v_day boolean;
begin
  select * into c from app_private.donai_team_cfg where id = 1; select rtrim(site, '/') || '/' into v_site from app_private.digest_settings where id = 1;
  v_day := c.enabled and tm >= c.mail_from and tm < c.mail_to;
  update app_private.donai_talk set tg_status = 'unknown', tg_lease = null where tg_status = 'sending' and tg_lease < p_now;                         -- ответа не было: второй раз не слать
  update app_private.tg_chat_out set status = 'unknown', lease = null where status = 'sending' and lease < p_now;
  update app_private.tg_in set state = 'no', body = null where state = 'ask' and at < p_now - interval '1 day';                                           -- не выбрали кому: текст не храним
  -- человек успел отключить Telegram, или бот два часа не отвечает: письмом
  for r in select x.id from app_private.donai_talk x where x.tg_status = 'queued' and x.tg_next <= p_now and (app_private.tg_chat(x.user_id) is null or x.tg_tries > 0 and x.sent_at < p_now - interval '2 hours') loop perform app_private.tg_to_mail(r.id, p_now); end loop;
  select x.* into t from app_private.donai_talk x where x.tg_status = 'queued' and x.tg_next <= p_now and (x.topic = 'tg_test' or v_day) order by x.tg_next, x.id limit 1 for update skip locked;
  if t.id is not null then
    v_chat := app_private.tg_chat(t.user_id); select room_id into v_room from app_private.donai_note_rooms where user_id = t.user_id;
    update app_private.donai_talk set tg_status = 'sending', tg_tries = tg_tries + 1, tg_lease = p_now + interval '10 minutes' where id = t.id;
    return jsonb_build_object('id', t.id, 'chat', v_chat, 'text', t.body || case when t.topic = 'tg_test' then '' when t.lang = 'uk'
      then E'\n\nDonai, ШІ-помічник фірми «Адонай» (програма, не людина). Щоб відповісти, натисніть на це повідомлення і виберіть «Відповісти». Або в чаті сайту: '
      else E'\n\nDonai, ИИ-помощник фирмы «Адонай» (программа, не человек). Чтобы ответить, нажмите на это сообщение и выберите «Ответить». Или в чате сайта: ' end || case when t.topic = 'tg_test' then '' else coalesce(v_site, '') || '#/chat' || coalesce('/' || v_room, '') end);
  end if;
  -- личный чат. Уже ушедшее очередью Donai не повторяем; кто вышел, отключился или закрыт, не получает; старше двух часов не шлём, оно в чате
  update app_private.tg_chat_out o set status = 'skipped' from public.chat_msgs m where m.id = o.msg_id and o.status = 'queued' and o.next_at <= p_now
    and (app_private.tg_chat(o.user_id) is null or not app_private.tg_room(o.user_id, m.room_id) or exists (select 1 from app_private.donai_talk d where d.chat_msg_id = o.msg_id and d.tg_status is not null));
  update app_private.tg_chat_out set status = 'failed' where status = 'queued' and next_at <= p_now and tries > 0 and at < p_now - interval '2 hours';
  select o.id, o.user_id, m.room_id, m.author_name, m.author_id, m.kind, m.text, m.file_name, m.ai, q.kind rkind into r from app_private.tg_chat_out o join public.chat_msgs m on m.id = o.msg_id join public.chat_rooms q on q.id = m.room_id
    where o.status = 'queued' and o.next_at <= p_now and (q.kind = 'direct' or v_day)                                                                       -- Donai пишет только в свои часы, люди когда угодно
      and not exists (select 1 from app_private.tg_chat_out b where b.user_id = o.user_id and b.id < o.id and b.status = 'sending')                        -- по порядку
    order by o.id limit 1 for update of o skip locked;
  if r.id is null then return null; end if;
  update app_private.tg_chat_out set status = 'sending', tries = tries + 1, lease = p_now + interval '10 minutes' where id = r.id;
  uk := (select lang = 'uk' from public.app_users where user_id = r.user_id);
  return jsonb_build_object('id', -r.id, 'chat', app_private.tg_chat(r.user_id), 'text', coalesce(nullif(btrim(r.author_name), ''), case when uk then 'Колега' else 'Коллега' end) || E':\n'
      || case r.kind when 'text' then r.text else case r.kind when 'photo' then case when uk then '[фото]' else '[фото]' end when 'voice' then case when uk then '[голосове]' else '[голосовое]' end else '[файл] ' || coalesce(r.file_name, '') end
        || coalesce(E'\n' || nullif(r.text, ''), '') || case when uk then E'\n\nПодивитися в чаті сайту: ' else E'\n\nПосмотреть в чате сайта: ' end || coalesce(v_site, '') || '#/chat/' || r.room_id end,
    'more', case when uk then E'…\n\nПовністю в чаті сайту: ' else E'…\n\nПолностью в чате сайта: ' end || coalesce(v_site, '') || '#/chat/' || r.room_id,
    -- без звука: ночью, если чат приглушён на сайте или уже прочитано там
    'quiet', tm < time '08:00' or tm >= time '21:00' or exists (select 1 from app_private.chat_notify_prefs s where s.room_id = r.room_id and s.user_id = r.user_id and s.silent)
      or exists (select 1 from public.chat_reads d join app_private.tg_chat_out o on o.id = r.id where d.room_id = r.room_id and d.user_id = r.user_id and d.last_id >= o.msg_id));
end $f$;

-- чем кончилась отправка; p_tg — номер сообщения в Telegram, чтобы ответ на него попал в ту же переписку
drop function if exists app_private.tg_result(bigint, text, int, timestamptz);
create or replace function app_private.tg_result(p_id bigint, p_result text, p_wait int default null, p_now timestamptz default now(), p_chat bigint default null, p_tg bigint default null) returns text
language plpgsql security definer set search_path to '' as $f$
declare t app_private.donai_talk; o app_private.tg_chat_out; v_room bigint; st text; nx timestamptz;
begin
  if p_result not in ('sent', 'blocked', 'perm', 'temp', 'wait', 'unknown') then raise exception using errcode = '22023', message = 'bad_result'; end if;
  if p_id < 0 then
    select * into o from app_private.tg_chat_out where id = -p_id for update; if o.id is null then raise exception using errcode = '22023', message = 'bad_result'; end if;
    if not (o.status = 'sending' or o.status = 'unknown' and p_result = 'sent') then return o.status; end if;
    st := case when p_result in ('sent', 'unknown') then p_result when p_result in ('blocked', 'perm') or p_result = 'temp' and o.tries >= 3 then 'failed' else 'queued' end;
    nx := p_now + make_interval(secs => case when p_result = 'wait' then greatest(least(coalesce(p_wait, 600), 3600), 5) else 60 * o.tries end);
    update app_private.tg_chat_out set status = st, lease = null, next_at = nx where id = o.id;
    if p_result = 'blocked' then update app_private.tg_links set broken_at = p_now where user_id = o.user_id; end if;
    select room_id into v_room from public.chat_msgs where id = o.msg_id; t.user_id := o.user_id;
  else
    select * into t from app_private.donai_talk where id = p_id for update; if t.id is null then raise exception using errcode = '22023', message = 'bad_result'; end if;
    if not (t.tg_status = 'sending' or t.tg_status = 'unknown' and p_result = 'sent') then return t.tg_status; end if;
    if p_result = 'blocked' then update app_private.tg_links set broken_at = p_now where user_id = t.user_id; end if;
    if p_result in ('blocked', 'perm') or p_result = 'temp' and t.tg_tries >= 3 then perform app_private.tg_to_mail(p_id, p_now); return 'failed'; end if;
    st := case when p_result in ('sent', 'unknown') then p_result else 'queued' end;
    update app_private.donai_talk set tg_lease = null, tg_status = st,
      tg_next = p_now + make_interval(secs => case when p_result = 'wait' then greatest(least(coalesce(p_wait, 600), 3600), 5) else 60 * t.tg_tries end) where id = p_id;
    select room_id into v_room from public.chat_msgs where id = t.chat_msg_id;
  end if;
  if p_result = 'sent' and p_chat is not null and p_tg is not null and v_room is not null then
    insert into app_private.tg_map(chat_id, tg_id, user_id, room_id) values (p_chat, p_tg, t.user_id, v_room) on conflict (chat_id, tg_id) do update set user_id = excluded.user_id, room_id = excluded.room_id, at = now(); end if;
  return st;
end $f$;

-- поставить ответ в переписку от имени человека: те же правила, что у отправки на сайте. null — нельзя
create or replace function app_private.tg_post(u uuid, p_room bigint, p_text text, p_chat bigint, p_tg bigint) returns bigint
language plpgsql security definer set search_path to '' as $f$
declare m public.chat_msgs;
begin
  if not app_private.tg_allowed(u) or not app_private.tg_room(u, p_room) then return null; end if;
  insert into public.chat_msgs (room_id, author_id, author_name, kind, text) select p_room, u, coalesce(nullif(btrim(a.full_name), ''), a.email, 'user'), 'text', p_text from public.app_users a where a.user_id = u returning * into m;
  update public.chat_rooms set last_msg_id = m.id, last_msg_at = m.created_at where id = p_room;
  insert into public.chat_reads (room_id, user_id, last_id) values (p_room, u, m.id) on conflict (room_id, user_id) do update set last_id = greatest(public.chat_reads.last_id, excluded.last_id);
  insert into app_private.tg_map(chat_id, tg_id, user_id, room_id) values (p_chat, p_tg, u, p_room) on conflict (chat_id, tg_id) do nothing;
  return m.id;
end $f$;

-- сообщение человека боту. r: ok | ask (кому?) | help | media | long | empty (переписок нет) | left (переписка закрыта) | alien (не подключён) | none (молчать)
create or replace function app_private.tg_take(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare v_chat bigint := (p->>'chat')::bigint; v_tg bigint := (p->>'mid')::bigint; v_text text := btrim(coalesce(p->>'text', '')); u uuid; lg text; i app_private.tg_in; rm bigint; id bigint; rs jsonb;
begin
  if v_chat is null or v_chat <= 0 or v_tg is null then raise exception using errcode = '22023', message = 'bad_chat'; end if;
  select l.user_id, case when a.lang = 'uk' then 'uk' else 'ru' end into u, lg from app_private.tg_links l join public.app_users a on a.user_id = l.user_id where l.chat_id = v_chat;
  delete from app_private.tg_in where chat_id = v_chat and at < now() - interval '7 days';
  if u is null or not app_private.tg_allowed(u) then                                                                                             -- чужому и отключённому: одно пояснение в час, ничего не сохраняем
    if exists (select 1 from app_private.tg_in where chat_id = v_chat and user_id is null and at > now() - interval '1 hour') then return '{"r": "none"}'; end if;
    insert into app_private.tg_in(chat_id, tg_id, state) values (v_chat, v_tg, 'no') on conflict do nothing; return jsonb_build_object('r', case when found then 'alien' else 'none' end, 'lang', coalesce(lg, 'ru'));
  end if;
  update app_private.tg_links set broken_at = null where user_id = u and broken_at is not null;                                                    -- снова пишет боту, значит, разблокировал
  insert into app_private.tg_in(chat_id, tg_id, user_id, state) values (v_chat, v_tg, u, 'no') on conflict do nothing;
  if not found then                                                                                                                              -- Telegram повторил то же сообщение
    select * into i from app_private.tg_in where chat_id = v_chat and tg_id = v_tg;
    if i.state <> 'ask' or i.user_id <> u then return jsonb_build_object('r', case when i.state = 'done' and i.user_id = u then 'ok' else 'none' end, 'lang', lg); end if;   -- вопрос мог не дойти: зададим ещё раз
    v_text := i.body; p := '{}';
  end if;
  if coalesce((p->>'media')::boolean, false) then return jsonb_build_object('r', 'media', 'lang', lg); end if;
  if v_text = '' then return '{"r": "none"}'; end if;
  if v_text ~ '^/[A-Za-z0-9_]+(@\w+)?$' then return jsonb_build_object('r', 'help', 'lang', lg); end if;
  if length(v_text) > 4000 then return jsonb_build_object('r', 'long', 'lang', lg); end if;
  select room_id into rm from app_private.tg_map where chat_id = v_chat and tg_id = (p->>'reply')::bigint and user_id = u;
  if rm is not null then
    id := app_private.tg_post(u, rm, v_text, v_chat, v_tg); if id is null then return jsonb_build_object('r', 'left', 'lang', lg); end if;
    update app_private.tg_in set state = 'done', room_id = rm where chat_id = v_chat and tg_id = v_tg; return jsonb_build_object('r', 'ok', 'lang', lg, 'msg', id, 'user', u);
  end if;
  select jsonb_agg(jsonb_build_object('id', z.id, 'name', left(z.n, 40)) order by z.last_msg_at desc nulls last) into rs from (select r.id, app_private.tg_room_name(u, r.id) n, r.last_msg_at from public.chat_members m join public.chat_rooms r on r.id = m.room_id
    where m.user_id = u and app_private.tg_room(u, r.id) and (r.kind <> 'direct' or exists (select 1 from public.chat_members o join public.app_users a on a.user_id = o.user_id and a.status = 'active' where o.room_id = r.id and o.user_id <> u))
    order by r.last_msg_at desc nulls last limit 8) z where z.n is not null;
  if rs is null then return jsonb_build_object('r', 'empty', 'lang', lg); end if;
  update app_private.tg_in set state = 'ask', body = v_text where chat_id = v_chat and tg_id = v_tg; return jsonb_build_object('r', 'ask', 'lang', lg, 'rooms', rs);
end $f$;
-- человек выбрал, кому (room 0 — никому). r: ok | no | old | left
create or replace function app_private.tg_pick(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare v_chat bigint := (p->>'chat')::bigint; v_tg bigint := (p->>'mid')::bigint; rm bigint := (p->>'room')::bigint; i app_private.tg_in; lg text; id bigint;
begin
  select * into i from app_private.tg_in where chat_id = v_chat and tg_id = v_tg for update;
  select case when a.lang = 'uk' then 'uk' else 'ru' end into lg from app_private.tg_links l join public.app_users a on a.user_id = l.user_id where l.chat_id = v_chat and l.user_id = i.user_id;
  if i.user_id is null or lg is null or not app_private.tg_allowed(i.user_id) then
    return jsonb_build_object('r', 'old', 'lang', (select case when a.lang = 'uk' then 'uk' else 'ru' end from app_private.tg_links l join public.app_users a on a.user_id = l.user_id where l.chat_id = v_chat)); end if;
  if i.state = 'done' then return jsonb_build_object('r', 'ok', 'lang', lg, 'name', app_private.tg_room_name(i.user_id, i.room_id)); end if;                   -- второе нажатие: второй раз не ставим
  if i.state <> 'ask' or i.at < now() - interval '1 day' then return jsonb_build_object('r', case when i.state = 'no' then 'no' else 'old' end, 'lang', lg); end if;
  if rm = 0 then update app_private.tg_in set state = 'no', body = null where chat_id = v_chat and tg_id = v_tg; return jsonb_build_object('r', 'no', 'lang', lg); end if;
  id := app_private.tg_post(i.user_id, rm, i.body, v_chat, v_tg); if id is null then return jsonb_build_object('r', 'left', 'lang', lg); end if;
  update app_private.tg_in set state = 'done', body = null, room_id = rm where chat_id = v_chat and tg_id = v_tg; return jsonb_build_object('r', 'ok', 'lang', lg, 'name', app_private.tg_room_name(i.user_id, rm), 'msg', id, 'user', i.user_id);
end $f$;

-- правки двух функций поверх того, что стоит в базе
do $m$
declare src text; r record;
begin
  src := pg_get_functiondef('public.tg_srv(text,jsonb)'::regprocedure);
  if position('tg_take' in src) = 0 then
    for r in select * from (values ($a$(p->>'wait')::int)$a$, $b$(p->>'wait')::int, now(), (p->>'chat')::bigint, (p->>'tg')::bigint)$b$),
      ($a$elsif p_do = 'start' then$a$, $b$elsif p_do = 'take' then return app_private.tg_take(p);
  elsif p_do = 'pick' then return app_private.tg_pick(p);
  elsif p_do = 'start' then$b$)) v(a, b) loop
      if position(r.a in src) = 0 then raise exception 'tg_chat: в tg_srv не найдено место правки: %', r.a; end if; src := replace(src, r.a, r.b); end loop; execute src;
  end if;
  src := pg_get_functiondef('public.tg_my(jsonb)'::regprocedure);
  if position('aal_ok' in src) = 0 then                                                 -- подключать Telegram можно только из подтверждённого входа; пробное уходит сразу, не ждёт задания
    for r in select * from (values ($a$if a = 'link' then$a$, $b$if a = 'link' then
    if not app_private.aal_ok() then raise exception using errcode = '42501', message = 'no_access'; end if;$b$),
      ($a$now(), 'queued', now());$a$, $b$now(), 'queued', now()); perform app_private.tg_tick();$b$)) v(a, b) loop
      if position(r.a in src) = 0 then raise exception 'tg_chat: в tg_my не найдено место правки: %', r.a; end if; src := replace(src, r.a, r.b); end loop; execute src;
  end if;
end $m$;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app_private' and p.proname like 'tg\_%' loop execute format('revoke all on function %s from public, anon, authenticated, service_role', f); end loop; end $$;
