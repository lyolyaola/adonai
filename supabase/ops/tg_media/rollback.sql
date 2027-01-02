-- Откат фото, голосовых и ответов Помощника в Telegram: возвращает функции базы к v326. Выполнить целиком одной транзакцией, потом выложить прежние функции tg (v326) и ai (v327).
-- Только Помощника выключает одна строка: update app_private.tg_cfg set ask_on = false;  фото и голосовые работают дальше.
-- Фото, уже прикреплённые к ордерам, и сообщения в чате остаются.
CREATE OR REPLACE FUNCTION app_private.tg_next(p_now timestamp with time zone DEFAULT now())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    return jsonb_build_object('id', t.id, 'chat', v_chat, 'text', t.body || case when t.topic = 'tg_test' then '' when app_private.staff_lang(t.user_id) = 'uk'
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
  uk := app_private.staff_lang(r.user_id) = 'uk';
  return jsonb_build_object('id', -r.id, 'chat', app_private.tg_chat(r.user_id), 'text', coalesce(nullif(btrim(r.author_name), ''), case when uk then 'Колега' else 'Коллега' end) || E':\n'
      || case r.kind when 'text' then r.text else case r.kind when 'photo' then case when uk then '[фото]' else '[фото]' end when 'voice' then case when uk then '[голосове]' else '[голосовое]' end else '[файл] ' || coalesce(r.file_name, '') end
        || coalesce(E'\n' || nullif(r.text, ''), '') || case when uk then E'\n\nПодивитися в чаті сайту: ' else E'\n\nПосмотреть в чате сайта: ' end || coalesce(v_site, '') || '#/chat/' || r.room_id end,
    'more', case when uk then E'…\n\nПовністю в чаті сайту: ' else E'…\n\nПолностью в чате сайта: ' end || coalesce(v_site, '') || '#/chat/' || r.room_id,
    -- без звука: ночью, если чат приглушён на сайте или уже прочитано там
    'quiet', tm < time '08:00' or tm >= time '21:00' or exists (select 1 from app_private.chat_notify_prefs s where s.room_id = r.room_id and s.user_id = r.user_id and s.silent)
      or exists (select 1 from public.chat_reads d join app_private.tg_chat_out o on o.id = r.id where d.room_id = r.room_id and d.user_id = r.user_id and d.last_id >= o.msg_id));
end $function$
;
CREATE OR REPLACE FUNCTION app_private.tg_pick(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_chat bigint := (p->>'chat')::bigint; v_tg bigint := (p->>'mid')::bigint; rm bigint := (p->>'room')::bigint; i app_private.tg_in; lg text; id bigint;
begin
  select * into i from app_private.tg_in where chat_id = v_chat and tg_id = v_tg for update;
  select app_private.staff_lang(l.user_id) into lg from app_private.tg_links l join public.app_users a on a.user_id = l.user_id where l.chat_id = v_chat and l.user_id = i.user_id;
  if i.user_id is null or lg is null or not app_private.tg_allowed(i.user_id) then
    return jsonb_build_object('r', 'old', 'lang', app_private.staff_lang((select l.user_id from app_private.tg_links l where l.chat_id = v_chat))); end if;
  if i.state = 'done' then return jsonb_build_object('r', 'ok', 'lang', lg, 'name', app_private.tg_room_name(i.user_id, i.room_id)); end if;                   -- второе нажатие: второй раз не ставим
  if i.state <> 'ask' or i.at < now() - interval '1 day' then return jsonb_build_object('r', case when i.state = 'no' then 'no' else 'old' end, 'lang', lg); end if;
  if rm = 0 then update app_private.tg_in set state = 'no', body = null where chat_id = v_chat and tg_id = v_tg; return jsonb_build_object('r', 'no', 'lang', lg); end if;
  id := app_private.tg_post(i.user_id, rm, i.body, v_chat, v_tg); if id is null then return jsonb_build_object('r', 'left', 'lang', lg); end if;
  update app_private.tg_in set state = 'done', body = null, room_id = rm where chat_id = v_chat and tg_id = v_tg; return jsonb_build_object('r', 'ok', 'lang', lg, 'name', app_private.tg_room_name(i.user_id, rm), 'msg', id, 'user', i.user_id);
end $function$
;
CREATE OR REPLACE FUNCTION public.tg_srv(p_do text, p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare h text; k app_private.tg_codes; a public.app_users; v_chat bigint; v_lang text;
begin
  if p_do = 'hook_ok' then select decrypted_secret into h from vault.decrypted_secrets where name = 'adonai_tg_hook'; return to_jsonb(h is not null and p->>'key' is not distinct from h);
  elsif p_do = 'hook_key' then select decrypted_secret into h from vault.decrypted_secrets where name = 'adonai_tg_hook'; return to_jsonb(h);
  elsif p_do = 'send_ok' then select decrypted_secret into h from vault.decrypted_secrets where name = 'adonai_digest_key'; return to_jsonb(h is not null and p->>'key' is not distinct from h and (select enabled from app_private.tg_cfg where id = 1));
  elsif p_do = 'ready' then
    if coalesce(p->>'bot', '') !~ '^[A-Za-z0-9_]{5,32}$' then raise exception using errcode = '22023', message = 'bad_bot'; end if;
    update app_private.tg_cfg set bot = p->>'bot', enabled = true, hook_at = now() where id = 1; return to_jsonb(true);
  elsif p_do = 'next' then return app_private.tg_next();
  elsif p_do = 'result' then return to_jsonb(app_private.tg_result((p->>'id')::bigint, p->>'result', (p->>'wait')::int, now(), (p->>'chat')::bigint, (p->>'tg')::bigint));
  elsif p_do = 'take' then return app_private.tg_take(p);
  elsif p_do = 'pick' then return app_private.tg_pick(p);
  elsif p_do = 'start' then
    v_chat := (p->>'chat')::bigint; if v_chat is null or v_chat <= 0 then raise exception using errcode = '22023', message = 'bad_chat'; end if;      -- только личный чат
    select * into k from app_private.tg_codes where hash = encode(extensions.digest(coalesce(p->>'code', ''), 'sha256'), 'hex') for update;
    select * into a from public.app_users where user_id = k.user_id and status = 'active'; v_lang := app_private.staff_lang(coalesce(a.user_id, (select l.user_id from app_private.tg_links l where l.chat_id = v_chat)));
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
end $function$
;
CREATE OR REPLACE FUNCTION app_private.tg_take(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_chat bigint := (p->>'chat')::bigint; v_tg bigint := (p->>'mid')::bigint; v_text text := btrim(coalesce(p->>'text', '')); u uuid; lg text; i app_private.tg_in; rm bigint; id bigint; rs jsonb;
begin
  if v_chat is null or v_chat <= 0 or v_tg is null then raise exception using errcode = '22023', message = 'bad_chat'; end if;
  select l.user_id, app_private.staff_lang(l.user_id) into u, lg from app_private.tg_links l join public.app_users a on a.user_id = l.user_id where l.chat_id = v_chat;
  delete from app_private.tg_in where chat_id = v_chat and at < now() - interval '7 days';
  if u is null or not app_private.tg_allowed(u) then                                                                                             -- чужому и отключённому: одно пояснение в час, ничего не сохраняем
    if exists (select 1 from app_private.tg_in where chat_id = v_chat and user_id is null and at > now() - interval '1 hour') then return '{"r": "none"}'; end if;
    insert into app_private.tg_in(chat_id, tg_id, state) values (v_chat, v_tg, 'no') on conflict do nothing; return jsonb_build_object('r', case when found then 'alien' else 'none' end, 'lang', coalesce(lg, 'uk'));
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
end $function$
;
CREATE OR REPLACE FUNCTION app_private.tg_tick()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$
;

drop function if exists public.tg_ask(bigint, bigint, text, jsonb); drop function if exists app_private.tg_read(text, jsonb); drop function if exists app_private.tg_put(jsonb); drop function if exists app_private.tg_job(app_private.tg_in);
drop function if exists app_private.tg_orders_of(uuid, text); drop function if exists app_private.tg_orders(text); drop function if exists app_private.tg_rooms(uuid); drop function if exists app_private.tg_lost(); drop function if exists app_private.tg_as(uuid);
update app_private.tg_in set state = 'no', body = null, file = null where state in ('ai', 'put') or kind <> 'text' and state = 'ask'; drop table if exists app_private.tg_mark;
