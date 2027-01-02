-- Telegram: фото к расходному ордеру, голосовые и фото в личный чат, вопросы Помощнику (Оля 02.01.2027: «А у нас Telegram не принимает ни фото, ни голосовые», «И голосовые тоже»; ответы Помощника — «Сразу всем»).
-- Права человека те же, что на сайте: каждое действие идёт от его имени через те же функции (cash_op_photo, chat_send, функции чтения Помощника). Своих прав у бота нет.
-- Кому что: ответ на сообщение человека — ему; просто текст — вопрос Помощнику; первым написать коллеге — /write; фото без ответа — бот спрашивает ордер; голосовое без ответа — спрашивает, кому.
-- Ответы Помощника включаются отдельно (tg_cfg.ask_on). Помощник в Telegram только читает: записать он не может ничего, кроме своего разговора с этим же человеком.
alter table app_private.tg_cfg add column if not exists ask_on boolean not null default false, add column if not exists ask_day int not null default 30, add column if not exists ask_all int not null default 60;   -- вопросов за сутки: одному человеку и всей фирме
alter table app_private.tg_in drop constraint if exists tg_in_state_check;
alter table app_private.tg_in add constraint tg_in_state_check check (state in ('ask', 'done', 'no', 'put', 'ai')),
  add column if not exists kind text not null default 'text' check (kind in ('text', 'photo', 'voice', 'ai')), add column if not exists file jsonb, add column if not exists grp text,
  add column if not exists op_id bigint, add column if not exists photo_id bigint, add column if not exists busy timestamptz;   -- busy: с какого времени забираем файл или ждём Помощника
create index if not exists tg_in_grp on app_private.tg_in(chat_id, grp) where grp is not null;
create table if not exists app_private.tg_mark (                                             -- особые сообщения бота: 'ai' — вопрос и ответ Помощника, 'find' — «напишите номер ордера» для фото mid
  chat_id bigint not null, tg_id bigint not null, user_id uuid not null references public.app_users(user_id) on delete cascade, what text not null check (what in ('ai', 'find')), mid bigint, at timestamptz not null default now(), primary key (chat_id, tg_id));
alter table app_private.tg_mark enable row level security; revoke all on app_private.tg_mark from public, anon, authenticated, service_role;

-- дальше в этом запросе база видит этого человека, как если бы он вошёл на сайт (только до конца запроса). Закрытому безопасностью и запертой фирме откажут те же проверки, что на сайте
create or replace function app_private.tg_as(u uuid) returns void language plpgsql security definer set search_path to '' as $f$
begin
  if u is null or not app_private.tg_allowed(u) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  perform set_config('request.jwt.claim.sub', u::text, true), set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claims', jsonb_build_object('sub', u, 'role', 'authenticated')::text, true);
end $f$;

-- расходные ордера, к которым этот человек может добавить фото на сайте. null — касса ему закрыта. Запрос идёт уже от его имени
create or replace function app_private.tg_orders(q text default null) returns jsonb language plpgsql stable security definer set search_path to '' as $f$
declare v_desks uuid[]; n text := ltrim(regexp_replace(coalesce(q, ''), '^\s*[№#]?\s*[A-Za-zА-Яа-яІіЇїЄєҐґ]{0,4}[-–]?\s*', ''), '0'); w text := lower(btrim(coalesce(q, ''))); s numeric;
begin
  if not app_private.acc_edit('cash.journal') then return null; end if;
  select array_agg(d.id) into v_desks from public.cash_desks d where app_private.desk_ok(d.id);
  if n ~ '^[\d\s]{1,12}([.,]\d{1,2})?$' then s := replace(regexp_replace(n, '\s', '', 'g'), ',', '.')::numeric; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', z.id, 'no', z.no, 'day', z.day, 'sum', z.amount, 'who', z.who, 'desk', z.desk, 'n', z.n) order by z.op_at desc, z.id desc) from (
    select o.id, o.op_at, o.amount, left(coalesce(nullif(btrim(o.counterparty_name), ''), ''), 40) who, d.name desk, to_char(o.op_at at time zone 'Europe/Kyiv', 'DD.MM') "day",
      case when o.onec_no is not null then ltrim(regexp_replace(o.onec_no, '\D', '', 'g'), '0') else o.doc_no::text end "no", (select count(*) from public.cash_op_photos f where f.op_id = o.id and f.voided_at is null) n
    from (select * from public.cash_ops c where c.desk_id = any(v_desks) and c.direction = 'out' and c.cancelled_at is null and c.op_at < now() + interval '1 day' and c.op_at > now() - interval '92 days'
        and (w <> '' or c.kind not in ('to_desk', 'to_bank'))
        and (w = '' or s is not null and (c.amount = s or ltrim(regexp_replace(coalesce(c.onec_no, c.doc_no::text), '\D', '', 'g'), '0') = regexp_replace(n, '\D', '', 'g')) or s is null and length(w) >= 3 and position(w in lower(coalesce(c.counterparty_name, ''))) > 0)
        order by c.op_at desc, c.id desc limit 60) o join public.cash_desks d on d.id = o.desk_id
    where app_private.cash_ok(o.desk_id, o.company_id) order by o.op_at desc, o.id desc limit 6) z), '[]'::jsonb);
end $f$;
create or replace function app_private.tg_orders_of(u uuid, q text default null) returns jsonb language plpgsql security definer set search_path to '' as $f$
declare was text := current_setting('request.jwt.claims', true); r jsonb;
begin
  perform app_private.tg_as(u); r := app_private.tg_orders(q);
  perform set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', '', true), set_config('request.jwt.claims', coalesce(was, ''), true); return r;
end $f$;

-- с кем у человека есть личная переписка
create or replace function app_private.tg_rooms(u uuid) returns jsonb language sql stable security definer set search_path to '' as $f$
  select jsonb_agg(jsonb_build_object('id', z.id, 'name', left(z.n, 40)) order by z.last_msg_at desc nulls last) from (select r.id, app_private.tg_room_name(u, r.id) n, r.last_msg_at from public.chat_members m join public.chat_rooms r on r.id = m.room_id
    where m.user_id = u and app_private.tg_room(u, r.id) and (r.kind <> 'direct' or exists (select 1 from public.chat_members o join public.app_users a on a.user_id = o.user_id and a.status = 'active' where o.room_id = r.id and o.user_id <> u))
    order by r.last_msg_at desc nulls last limit 8) z where z.n is not null $f$;
-- что забрать из Telegram и куда положить: путь в закрытом хранилище чата тот же, что у самого сайта
create or replace function app_private.tg_job(i app_private.tg_in) returns jsonb language sql volatile security definer set search_path to '' as $f$
  select jsonb_build_object('mid', i.tg_id, 'kind', i.kind, 'file', i.file->>'id', 'path', case when i.op_id is null then i.room_id || '/' || i.user_id || '/tg' || encode(extensions.gen_random_bytes(12), 'hex') || case i.kind when 'voice' then '.ogg' else '.jpg' end end) $f$;

-- сообщение человека боту. r: ok | ask (кому?) | where (к какому ордеру?) | put (забрать файл) | ai (вопрос Помощнику) | write (кому написать?) | limit | help | media | big | long | empty | left | alien | none (молчать)
create or replace function app_private.tg_take(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare v_chat bigint := (p->>'chat')::bigint; v_tg bigint := (p->>'mid')::bigint; v_text text := btrim(coalesce(p->>'text', '')); u uuid; lg text; i app_private.tg_in; k app_private.tg_mark; c app_private.tg_cfg; rm bigint; id bigint; rs jsonb; os jsonb;
  v_kind text := case when jsonb_typeof(p->'photo') = 'object' then 'photo' when jsonb_typeof(p->'voice') = 'object' then 'voice' else 'text' end; v_file jsonb; v_grp text; g app_private.tg_in; again boolean := false;
begin
  if v_chat is null or v_chat <= 0 or v_tg is null then raise exception using errcode = '22023', message = 'bad_chat'; end if;
  select l.user_id, app_private.staff_lang(l.user_id) into u, lg from app_private.tg_links l join public.app_users a on a.user_id = l.user_id where l.chat_id = v_chat;
  select * into c from app_private.tg_cfg where tg_cfg.id = 1;
  delete from app_private.tg_in where chat_id = v_chat and at < now() - interval '7 days'; delete from app_private.tg_mark where chat_id = v_chat and at < now() - interval '90 days';
  if u is null or not app_private.tg_allowed(u) then                                                                                             -- чужому и отключённому: одно пояснение в час, ничего не сохраняем
    if exists (select 1 from app_private.tg_in where chat_id = v_chat and user_id is null and at > now() - interval '1 hour') then return '{"r": "none"}'; end if;
    insert into app_private.tg_in(chat_id, tg_id, state) values (v_chat, v_tg, 'no') on conflict do nothing; return jsonb_build_object('r', case when found then 'alien' else 'none' end, 'lang', coalesce(lg, 'uk'));
  end if;
  perform pg_advisory_xact_lock(hashtextextended('tg:' || v_chat, 0));                                                                             -- альбом приходит несколькими сообщениями сразу
  update app_private.tg_links set broken_at = null where user_id = u and broken_at is not null;                                                    -- снова пишет боту, значит, разблокировал
  insert into app_private.tg_in(chat_id, tg_id, user_id, state, kind) values (v_chat, v_tg, u, 'no', v_kind) on conflict do nothing;
  if not found then                                                                                                                              -- Telegram повторил то же сообщение
    select * into i from app_private.tg_in where chat_id = v_chat and tg_id = v_tg;
    if i.state <> 'ask' or i.user_id <> u then return jsonb_build_object('r', case when i.state = 'done' and i.user_id = u and i.kind = 'text' then 'ok' else 'none' end, 'lang', lg); end if;   -- вопрос мог не дойти: зададим ещё раз
    again := true; v_text := i.body; v_kind := i.kind; v_file := i.file; v_grp := i.grp; p := '{}';
  end if;
  if coalesce((p->>'media')::boolean, false) then return jsonb_build_object('r', 'media', 'lang', lg); end if;
  select room_id into rm from app_private.tg_map where chat_id = v_chat and tg_id = (p->>'reply')::bigint and user_id = u;

  if v_kind in ('photo', 'voice') then
    if not again then
      v_file := jsonb_build_object('id', left(p->v_kind->>'id', 300), 'dur', (p->v_kind->>'dur')::int); v_grp := left(p->>'grp', 64); v_text := left(v_text, 1000);
      if nullif(v_file->>'id', '') is null or coalesce((p->v_kind->>'size')::bigint, 0) > (case v_kind when 'photo' then 510000 else 10000000 end) or coalesce((v_file->>'dur')::int, 0) > 300 then return jsonb_build_object('r', case v_kind when 'photo' then 'big' else 'long_voice' end, 'lang', lg); end if;
      update app_private.tg_in set file = v_file, grp = v_grp, body = nullif(v_text, '') where chat_id = v_chat and tg_id = v_tg returning * into i;
      if rm is not null then                                                                                                                       -- ответ на сообщение человека: ему
        if not app_private.tg_room(u, rm) then update app_private.tg_in set file = null, body = null where chat_id = v_chat and tg_id = v_tg; return jsonb_build_object('r', 'left', 'lang', lg); end if;
        update app_private.tg_in set state = 'put', busy = now(), room_id = rm where chat_id = v_chat and tg_id = v_tg returning * into i; return jsonb_build_object('r', 'put', 'lang', lg, 'jobs', jsonb_build_array(app_private.tg_job(i)), 'quiet', true);
      end if;
      if v_grp is not null then                                                                                                                    -- следующее фото альбома: туда же, куда первое, второй раз не спрашиваем
        select * into g from app_private.tg_in where chat_id = v_chat and grp = v_grp and tg_id <> v_tg and user_id = u and state in ('ask', 'put', 'done') order by tg_id limit 1;
        if g.state = 'ask' then update app_private.tg_in set state = 'ask' where chat_id = v_chat and tg_id = v_tg; return '{"r": "none"}'; end if;
        if g.state is not null then update app_private.tg_in set state = 'put', busy = now(), room_id = g.room_id, op_id = g.op_id where chat_id = v_chat and tg_id = v_tg returning * into i; return jsonb_build_object('r', 'put', 'lang', lg, 'jobs', jsonb_build_array(app_private.tg_job(i)), 'quiet', true); end if;
      end if;
    end if;
    if v_kind = 'photo' then
      os := app_private.tg_orders_of(u, case when v_text ~ '\d' and length(v_text) <= 20 then v_text end); if os = '[]'::jsonb then os := app_private.tg_orders_of(u); end if;
      if os is not null then update app_private.tg_in set state = 'ask' where chat_id = v_chat and tg_id = v_tg; return jsonb_build_object('r', 'where', 'lang', lg, 'mid', v_tg, 'orders', os, 'chat', app_private.tg_rooms(u) is not null); end if;
    end if;
    rs := app_private.tg_rooms(u); if rs is null then update app_private.tg_in set file = null, body = null where chat_id = v_chat and tg_id = v_tg; return jsonb_build_object('r', 'empty', 'lang', lg); end if;
    update app_private.tg_in set state = 'ask' where chat_id = v_chat and tg_id = v_tg; return jsonb_build_object('r', 'ask', 'lang', lg, 'rooms', rs);
  end if;

  if v_text = '' then return '{"r": "none"}'; end if;
  if v_text ~ '^/write(@\w+)?$' then rs := app_private.tg_rooms(u); return jsonb_build_object('r', case when rs is null then 'empty' else 'write' end, 'lang', lg, 'rooms', rs); end if;
  if v_text ~ '^/[A-Za-z0-9_]+(@\w+)?$' then return jsonb_build_object('r', 'help', 'lang', lg, 'ask', c.ask_on); end if;
  if length(v_text) > 4000 then return jsonb_build_object('r', 'long', 'lang', lg); end if;
  if rm is not null then
    id := app_private.tg_post(u, rm, v_text, v_chat, v_tg); if id is null then return jsonb_build_object('r', 'left', 'lang', lg); end if;
    update app_private.tg_in set state = 'done', room_id = rm where chat_id = v_chat and tg_id = v_tg; return jsonb_build_object('r', 'ok', 'lang', lg, 'msg', id, 'user', u);
  end if;
  select * into k from app_private.tg_mark where chat_id = v_chat and tg_id = (p->>'reply')::bigint and user_id = u;
  if k.what = 'find' then                                                                                                                        -- номер, сумма или имя для присланного фото
    if not exists (select 1 from app_private.tg_in where chat_id = v_chat and tg_id = k.mid and user_id = u and state = 'ask' and at > now() - interval '1 day') then return jsonb_build_object('r', 'old', 'lang', lg); end if;
    os := app_private.tg_orders_of(u, v_text); return jsonb_build_object('r', case when os is null then 'closed' else 'where' end, 'lang', lg, 'mid', k.mid, 'orders', os, 'chat', app_private.tg_rooms(u) is not null, 'found', coalesce(os, '[]') <> '[]'::jsonb);
  end if;
  if c.ask_on and not again and (k.what = 'ai' or p->>'reply' is null) then                                                                          -- вопрос Помощнику. Ответ на неизвестное сообщение сюда не идёт: спросим, кому
    if (select count(*) from app_private.tg_in x where x.chat_id = v_chat and x.kind = 'ai' and x.at > now() - interval '1 day') >= c.ask_day then return jsonb_build_object('r', 'limit', 'lang', lg); end if;
    if (select count(*) from app_private.tg_in x where x.kind = 'ai' and x.at > now() - interval '1 day') >= c.ask_all then return jsonb_build_object('r', 'limit', 'lang', lg); end if;
    update app_private.tg_in set state = 'ai', busy = now(), kind = 'ai', body = v_text where chat_id = v_chat and tg_id = v_tg;
    insert into app_private.tg_mark(chat_id, tg_id, user_id, what) values (v_chat, v_tg, u, 'ai') on conflict do nothing; return jsonb_build_object('r', 'ai', 'lang', lg);
  end if;
  rs := app_private.tg_rooms(u); if rs is null then return jsonb_build_object('r', 'empty', 'lang', lg); end if;
  update app_private.tg_in set state = 'ask', body = v_text where chat_id = v_chat and tg_id = v_tg; return jsonb_build_object('r', 'ask', 'lang', lg, 'rooms', rs);
end $f$;

-- человек нажал кнопку. do: r (в переписку room, 0 — никому) | o (к ордеру op) | c (показать, кому) | f (другой ордер) | w (написать первым) | x (убрать фото)
create or replace function app_private.tg_pick(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare v_chat bigint := (p->>'chat')::bigint; v_tg bigint := (p->>'mid')::bigint; v_do text := coalesce(p->>'do', 'r'); rm bigint := (p->>'room')::bigint; v_op bigint := (p->>'op')::bigint; i app_private.tg_in; u uuid; lg text; id bigint; js jsonb; r record; n int := 0;
begin
  select l.user_id, app_private.staff_lang(l.user_id) into u, lg from app_private.tg_links l where l.chat_id = v_chat;
  perform pg_advisory_xact_lock(hashtextextended('tg:' || v_chat, 0));
  if v_do = 'w' then                                                                                                                             -- первым написать коллеге: ответ на подсказку бота уйдёт в эту переписку
    if u is null or not app_private.tg_allowed(u) or not app_private.tg_room(u, rm) then return jsonb_build_object('r', 'left', 'lang', lg); end if;
    return jsonb_build_object('r', 'say', 'lang', lg, 'room', rm, 'name', app_private.tg_room_name(u, rm));
  end if;
  select * into i from app_private.tg_in where chat_id = v_chat and tg_id = v_tg for update;
  if i.user_id is null or i.user_id is distinct from u or lg is null or not app_private.tg_allowed(i.user_id) then return jsonb_build_object('r', 'old', 'lang', lg); end if;
  if v_do = 'x' then                                                                                                                             -- убрать только что прикреплённое: те же права, что у удаления на сайте
    if i.at < now() - interval '1 day' then return jsonb_build_object('r', 'old', 'lang', lg); end if;
    perform app_private.tg_as(i.user_id);
    for r in select x.tg_id, x.photo_id from app_private.tg_in x where x.chat_id = v_chat and x.user_id = i.user_id and x.photo_id is not null and (x.tg_id = v_tg or i.grp is not null and x.grp = i.grp) loop
      begin perform app_private.cash_op_photo(jsonb_build_object('del', r.photo_id)); n := n + 1; exception when sqlstate '22023' or insufficient_privilege then null; end;
      update app_private.tg_in set photo_id = null, state = 'no' where chat_id = v_chat and tg_id = r.tg_id;
    end loop;
    return jsonb_build_object('r', case when n > 0 then 'undone' else 'old' end, 'lang', lg);
  end if;
  if i.state = 'done' then return jsonb_build_object('r', case when i.op_id is null then 'ok' else 'none' end, 'lang', lg, 'name', app_private.tg_room_name(i.user_id, i.room_id)); end if;   -- второе нажатие: второй раз не ставим
  if i.state = 'put' then return '{"r": "none"}'; end if;
  if i.state <> 'ask' or i.at < now() - interval '1 day' then return jsonb_build_object('r', case when i.state = 'no' then 'no' else 'old' end, 'lang', lg); end if;
  if v_do = 'f' then return jsonb_build_object('r', 'find', 'lang', lg, 'mid', v_tg); end if;
  if v_do = 'c' then js := app_private.tg_rooms(i.user_id); return jsonb_build_object('r', case when js is null then 'empty' else 'ask' end, 'lang', lg, 'mid', v_tg, 'rooms', js); end if;
  if v_do = 'r' and rm = 0 then update app_private.tg_in set state = 'no', body = null, file = null where chat_id = v_chat and (tg_id = v_tg or i.grp is not null and grp = i.grp) and state = 'ask'; return jsonb_build_object('r', 'no', 'lang', lg); end if;
  if i.kind in ('photo', 'voice') then
    if v_do = 'o' then
      if i.kind <> 'photo' or not exists (select 1 from public.cash_ops o where o.id = v_op and o.direction = 'out') then return jsonb_build_object('r', 'old', 'lang', lg); end if; rm := null;
    else v_op := null; if not app_private.tg_room(i.user_id, rm) then return jsonb_build_object('r', 'left', 'lang', lg); end if; end if;
    js := '[]';
    for i in update app_private.tg_in x set state = 'put', busy = now(), room_id = rm, op_id = v_op where x.chat_id = v_chat and x.state = 'ask' and x.user_id = i.user_id and (x.tg_id = v_tg or i.grp is not null and x.grp = i.grp) returning x.* loop js := js || app_private.tg_job(i); end loop;
    return jsonb_build_object('r', 'put', 'lang', lg, 'jobs', js);
  end if;
  if v_do <> 'r' then return jsonb_build_object('r', 'old', 'lang', lg); end if;
  id := app_private.tg_post(i.user_id, rm, i.body, v_chat, v_tg); if id is null then return jsonb_build_object('r', 'left', 'lang', lg); end if;
  update app_private.tg_in set state = 'done', body = null, room_id = rm where chat_id = v_chat and tg_id = v_tg; return jsonb_build_object('r', 'ok', 'lang', lg, 'name', app_private.tg_room_name(i.user_id, rm), 'msg', id, 'user', i.user_id);
end $f$;

-- файл забран из Telegram: поставить от имени человека. Права проверяет та же функция, что и на сайте, ещё раз и в этот момент. r: ok | full | closed | cancelled | fail
create or replace function app_private.tg_put(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare v_chat bigint := (p->>'chat')::bigint; v_tg bigint := (p->>'mid')::bigint; i app_private.tg_in; lg text; d jsonb; o public.cash_ops; id bigint; e text := null;
begin
  select * into i from app_private.tg_in where chat_id = v_chat and tg_id = v_tg and state = 'put' for update; if i.user_id is null then return '{"r": "none"}'; end if;
  lg := app_private.staff_lang(i.user_id);
  if not exists (select 1 from app_private.tg_links l where l.chat_id = v_chat and l.user_id = i.user_id) then e := 'closed'; elsif p->>'fail' is not null then e := 'fail'; end if;
  if e is null then begin
    perform app_private.tg_as(i.user_id);
    if i.op_id is not null then
      d := app_private.cash_op_photo(jsonb_build_object('op', i.op_id, 'image', p->>'image'))::jsonb; select * into o from public.cash_ops c where c.id = i.op_id;
      update app_private.tg_in set state = 'done', body = null, file = null, photo_id = (d->>'id')::bigint where chat_id = v_chat and tg_id = v_tg;
      return jsonb_build_object('r', 'ok', 'lang', lg, 'order', jsonb_build_object('no', case when o.onec_no is not null then ltrim(regexp_replace(o.onec_no, '\D', '', 'g'), '0') else o.doc_no::text end, 'day', to_char(o.op_at at time zone 'Europe/Kyiv', 'DD.MM'), 'sum', o.amount, 'who', left(coalesce(o.counterparty_name, ''), 40)));
    end if;
    if not app_private.tg_room(i.user_id, i.room_id) then e := 'left'; else
      d := app_private.chat_send(jsonb_build_object('room', i.room_id, 'kind', i.kind, 'path', p->>'path', 'text', i.body, 'name', case i.kind when 'voice' then 'voice.ogg' else 'photo.jpg' end, 'duration', i.file->>'dur'))::jsonb; id := (d->>'id')::bigint;
      insert into app_private.tg_map(chat_id, tg_id, user_id, room_id) values (v_chat, v_tg, i.user_id, i.room_id) on conflict (chat_id, tg_id) do nothing;
      update app_private.tg_in set state = 'done', body = null, file = null where chat_id = v_chat and tg_id = v_tg;
      return jsonb_build_object('r', 'ok', 'lang', lg, 'msg', id, 'user', i.user_id, 'name', app_private.tg_room_name(i.user_id, i.room_id));
    end if;
  exception when insufficient_privilege then e := 'closed'; when others then e := case sqlerrm when 'too_many_photos' then 'full' when 'cancelled' then 'cancelled' when 'not_found' then 'cancelled' else 'fail' end; end; end if;
  update app_private.tg_in set state = 'no', body = null, file = null where chat_id = v_chat and tg_id = v_tg; return jsonb_build_object('r', e, 'lang', lg);
end $f$;

create or replace function app_private.tg_lost() returns jsonb language sql volatile security definer set search_path to '' as $f$
  with z as (update app_private.tg_in i set state = 'no', body = null, file = null where i.state in ('ai', 'put') and i.busy < now() - interval '5 minutes' and i.user_id is not null returning i.chat_id, i.tg_id, i.kind, i.user_id)
  select jsonb_agg(jsonb_build_object('chat', z.chat_id, 'mid', z.tg_id, 'kind', z.kind, 'lang', app_private.staff_lang(z.user_id))) from z where app_private.tg_chat(z.user_id) = z.chat_id $f$;

-- Помощник. Что можно прочесть из Telegram: ровно то, чем он пользуется на сайте для ответов. Записывать нечем
create or replace function app_private.tg_read(p_fn text, p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $f$                                     -- владелец функции — роль authenticated (ниже): права на таблицы и строки ровно те, что у вошедшего на сайт
declare f oid; q text; r jsonb; n int; x jsonb; w text[] := '{}'; o text[] := '{}'; t text; c text; y text;
begin
  if p_fn = 'from' then
    if p->>'t' not in ('site_companies', 'site_balances', 'site_operations_x', 'site_counterparties', 'site_spend_requests', 'reconciliation_acts') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    t := format('public.%I', p->>'t');
    for x in select e from jsonb_array_elements(coalesce(p->'w', '[]')) e loop                         -- условия: [[столбец, знак, значение], …] внутри одного «или», между собой «и»
      o := '{}';
      for r in select e from jsonb_array_elements(x) e loop
        select format_type(a.atttypid, a.atttypmod) into y from pg_catalog.pg_attribute a where a.attrelid = t::regclass and a.attname = r->>0 and a.attnum > 0 and not a.attisdropped;
        if y is null or r->>1 not in ('eq', 'neq', 'gte', 'lte', 'ilike') then raise exception using errcode = '22023', message = 'bad_filter'; end if;
        o := o || case when r->>1 = 'ilike' then format('x.%I::text ilike %L', r->>0, r->>2) else format('x.%I %s %L::%s', r->>0, case r->>1 when 'eq' then '=' when 'neq' then '<>' when 'gte' then '>=' else '<=' end, r->>2, y) end;
      end loop; w := w || ('(' || array_to_string(o, ' or ') || ')');
    end loop;
    select string_agg(format('x.%I', btrim(e)), ', ') into c from unnest(string_to_array(p->>'s', ',')) e;
    q := format('from %s x where %s', t, coalesce(nullif(array_to_string(w, ' and '), ''), 'true'));
    if coalesce((p->>'n')::boolean, false) then execute 'select count(*) ' || q into n; end if;
    execute format('select coalesce(jsonb_agg(to_jsonb(z)), ''[]'') from (select %s %s %s limit %s) z', c, q,
      case when p->>'o' is null then '' else format('order by x.%I %s %s', p->>'o', case when (p->>'d')::boolean then 'desc' else 'asc' end, case when (p->>'nf')::boolean then 'nulls first' else 'nulls last' end) end, least(greatest(coalesce((p->>'l')::int, 1000), 1), 1000)) into r;
    return jsonb_build_object('d', r, 'n', n);
  end if;
  if p_fn <> all (array['app_my_access', 'app_chart_query', 'cash_desks_list', 'site_account_period', 'site_operations_summary', 'report_debts', 'buh_audit_overview', 'cash_expect', 'cash_journal', 'cp_settle', 'crews_day_get', 'crews_month_get', 'docs_journal', 'donai_mem',
    'expense_docs_list', 'fixed_assets_report', 'fleet_shifts_list', 'fleet_vehicle_costs', 'goods_card', 'handover_list', 'ledger_review', 'milk_camera', 'milk_check', 'milk_register', 'milk_report', 'milk_sync', 'pay_calendar', 'payroll_bank', 'payroll_get', 'receipt_doc',
    'receipt_filters', 'receipt_journal', 'report_accountable', 'report_costs', 'sales_catalog', 'sales_motivation_board', 'staff_link', 'workday_day', 'workday_facts', 'workday_month']) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if p_fn = 'donai_mem' and coalesce(p->'p'->>'op', '') not in ('ctx', 'recall', 'say') or p_fn = 'donai_mem' and p->'p' ? 'first' then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select min(pr.oid), count(*) into f, n from pg_catalog.pg_proc pr where pr.pronamespace = 'public'::regnamespace and pr.proname = p_fn;
  if n <> 1 or exists (select 1 from jsonb_object_keys(p) a where not a = any (coalesce((select pr.proargnames from pg_catalog.pg_proc pr where pr.oid = f), '{}'))) then raise exception using errcode = '42883', message = 'bad_call'; end if;
  select string_agg(format('%I => %s', a.nm, case when a.ty in ('jsonb'::regtype, 'json'::regtype) then format('%L::%s', p->a.nm, a.ty::regtype) else format('%L::%s', p->>a.nm, a.ty::regtype) end), ', ') into q
    from (select z.nm, z.ty from pg_catalog.pg_proc pr, unnest(pr.proargnames[1:pr.pronargs], pr.proargtypes::oid[]) z(nm, ty) where pr.oid = f) a where p ? a.nm;
  -- что бы ни делала функция внутри, база ничего не запишет. Исключения: разговор с Помощником и две функции, которым нужна своя временная таблица (кроме неё они ничего не пишут)
  if p_fn not in ('receipt_journal', 'report_costs') and (p_fn <> 'donai_mem' or p->'p'->>'op' <> 'say') then perform set_config('transaction_read_only', 'on', true); end if;
  if (select pr.proretset from pg_catalog.pg_proc pr where pr.oid = f) then execute format('select coalesce(jsonb_agg(to_jsonb(z)), ''[]'') from public.%I(%s) z', p_fn, coalesce(q, '')) into r;
  else execute format('select to_jsonb(public.%I(%s))', p_fn, coalesce(q, '')) into r; end if;
  return jsonb_build_object('d', r);
end $f$;
-- функцию ai пускает сюда только служебный ключ и только на время открытого вопроса: чьи данные читать, решает сам вопрос (чат и номер сообщения), а не запрос
create or replace function public.tg_ask(p_chat bigint, p_mid bigint, p_fn text, p jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare u uuid;
begin
  select i.user_id into u from app_private.tg_in i join app_private.tg_links l on l.chat_id = i.chat_id and l.user_id = i.user_id join app_private.tg_cfg c on c.id = 1 and c.ask_on
    where i.chat_id = p_chat and i.tg_id = p_mid and i.state = 'ai' and i.busy > now() - interval '5 minutes';
  if u is null then raise exception using errcode = '42501', message = 'no_question'; end if;
  perform app_private.tg_as(u); return app_private.tg_read(p_fn, coalesce(p, '{}'));
end $f$;

-- правка tg_srv, tg_tick поверх того, что стоит в базе
do $m$
declare src text := pg_get_functiondef('public.tg_srv(text,jsonb)'::regprocedure); a text := $a$elsif p_do = 'pick' then return app_private.tg_pick(p);$a$;
begin
  if position('tg_put' in src) = 0 then
    if position(a in src) = 0 then raise exception 'tg_media: в tg_srv не найдено место правки'; end if;
    execute replace(src, a, a || $b$
  elsif p_do = 'put' then return app_private.tg_put(p);
  elsif p_do = 'mark' then                                                     -- сообщение бота, ответ на которое что-то значит
    select l.user_id into a.user_id from app_private.tg_links l where l.chat_id = (p->>'chat')::bigint; if a.user_id is null then return 'false'; end if;
    if p->>'what' = 'room' then
      if not app_private.tg_room(a.user_id, (p->>'room')::bigint) then return 'false'; end if;
      insert into app_private.tg_map(chat_id, tg_id, user_id, room_id) values ((p->>'chat')::bigint, (p->>'tg')::bigint, a.user_id, (p->>'room')::bigint) on conflict do nothing;
    else insert into app_private.tg_mark(chat_id, tg_id, user_id, what, mid) values ((p->>'chat')::bigint, (p->>'tg')::bigint, a.user_id, p->>'what', (p->>'mid')::bigint) on conflict do nothing; end if; return 'true';
  elsif p_do = 'ask_open' then                                                 -- сам вопрос для функции ai
    return (select jsonb_build_object('text', i.body, 'lang', app_private.staff_lang(i.user_id)) from app_private.tg_in i where i.chat_id = (p->>'chat')::bigint and i.tg_id = (p->>'mid')::bigint and i.state = 'ai' and i.busy > now() - interval '5 minutes' and app_private.tg_allowed(i.user_id) and (select ask_on from app_private.tg_cfg where id = 1));
  elsif p_do = 'ask_done' then                                                 -- ответ ушёл или не вышло: текст вопроса больше не храним
    update app_private.tg_in set state = case when (p->>'ok')::boolean then 'done' else 'no' end, body = null where chat_id = (p->>'chat')::bigint and tg_id = (p->>'mid')::bigint and state = 'ai'; return to_jsonb(found);
  elsif p_do = 'lost' then                                                     -- функция оборвалась: человеку надо сказать, что ответа или файла не будет
    return app_private.tg_lost();
  elsif p_do = 'menu' then                                                     -- подписи команд: всем по-украински, владельцу на его языке
    return (select jsonb_build_object('ask', c.ask_on, 'own', (select jsonb_agg(jsonb_build_object('chat', l.chat_id, 'lang', app_private.staff_lang(l.user_id))) from app_private.tg_links l join public.app_users o on o.user_id = l.user_id and o.role = 'owner' and o.status = 'active')) from app_private.tg_cfg c where c.id = 1);$b$);
  end if;
  src := pg_get_functiondef('app_private.tg_next(timestamptz)'::regprocedure); a := $a$set state = 'no', body = null where state = 'ask'$a$;
  if position('file = null' in src) = 0 then                                   -- не выбрали за сутки: забываем и файл
    if position(a in src) = 0 then raise exception 'tg_media: в tg_next не найдено место правки'; end if; execute replace(src, a, $b$set state = 'no', body = null, file = null where state = 'ask'$b$);
  end if;
  src := pg_get_functiondef('app_private.tg_tick()'::regprocedure); a := $a$or status = 'sending' and lease < now()) then return 'empty'; end if;$a$;
  if position('tg_in' in src) = 0 then
    if position(a in src) = 0 then raise exception 'tg_media: в tg_tick не найдено место правки'; end if;
    execute replace(src, a, $b$or status = 'sending' and lease < now())
    and not exists (select 1 from app_private.tg_in where state in ('ai', 'put') and busy < now() - interval '5 minutes' and user_id is not null) then return 'empty'; end if;$b$);
  end if;
end $m$;

do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app_private' and p.proname like 'tg\_%' loop execute format('revoke all on function %s from public, anon, authenticated, service_role', f); end loop; end $$;
-- tg_read выполняется с правами роли authenticated, но вызвать её сами вошедшие не могут: схема закрыта, и право вызова снято
grant create on schema app_private to authenticated; alter function app_private.tg_read(text, jsonb) owner to authenticated; revoke create on schema app_private from authenticated;
revoke all on function app_private.tg_read(text, jsonb) from public, anon, authenticated, service_role; grant execute on function app_private.tg_read(text, jsonb) to postgres;
revoke all on function public.tg_ask(bigint, bigint, text, jsonb) from public, anon, authenticated; grant execute on function public.tg_ask(bigint, bigint, text, jsonb) to service_role;
-- функции tg и ai уже новые, проверка прав на стенде пройдена: ответы включены всем подключённым (Оля: «Сразу всем»). Выключить: ask_on = false
update app_private.tg_cfg set ask_on = true where id = 1;
