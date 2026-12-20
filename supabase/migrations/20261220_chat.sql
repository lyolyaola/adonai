-- Чат сотрудников (Оля, 20.12.2026): общий чат, группы и личные переписки, фото, файлы, голосовые, уведомления на телефон.
-- Видимость: общий чат — все активные пользователи; группа и личка — их участники и владелец (руководитель).
-- Помощник Claude читает переписки через сервисный доступ (Оля так решила), и это написано в самом чате.
-- Таблицы закрыты от прямого доступа: всё идёт через функции ниже.

create table if not exists public.chat_rooms (
  id bigserial primary key,
  kind text not null check (kind in ('all', 'group', 'direct')),
  title text,
  direct_key text unique,
  created_by uuid,
  created_at timestamptz not null default now(),
  last_msg_id bigint not null default 0,
  last_msg_at timestamptz
);
create unique index if not exists chat_rooms_one_all on public.chat_rooms ((kind)) where kind = 'all';

create table if not exists public.chat_members (
  room_id bigint not null references public.chat_rooms(id) on delete cascade,
  user_id uuid not null,
  added_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
create index if not exists chat_members_user on public.chat_members (user_id);

create table if not exists public.chat_msgs (
  id bigserial primary key,
  room_id bigint not null references public.chat_rooms(id) on delete cascade,
  author_id uuid not null,
  author_name text,
  kind text not null default 'text' check (kind in ('text', 'photo', 'file', 'voice')),
  text text not null default '',
  file_path text,
  file_name text,
  file_size integer,
  file_mime text,
  duration integer,
  created_at timestamptz not null default now()
);
create index if not exists chat_msgs_room on public.chat_msgs (room_id, id);

create table if not exists public.chat_reads (
  room_id bigint not null references public.chat_rooms(id) on delete cascade,
  user_id uuid not null,
  last_id bigint not null default 0,
  primary key (room_id, user_id)
);

create table if not exists public.chat_push_subs (
  endpoint text primary key,
  user_id uuid not null,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index if not exists chat_push_subs_user on public.chat_push_subs (user_id);

alter table public.chat_rooms enable row level security;
alter table public.chat_members enable row level security;
alter table public.chat_msgs enable row level security;
alter table public.chat_reads enable row level security;
alter table public.chat_push_subs enable row level security;
revoke all on public.chat_rooms, public.chat_members, public.chat_msgs, public.chat_reads, public.chat_push_subs from anon, authenticated;

insert into public.chat_rooms (kind, title) select 'all', 'Общий чат' where not exists (select 1 from public.chat_rooms where kind = 'all');

-- Who may read a room.
create or replace function app_private.chat_can_see(p_room bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select app_private.my_role() is not null and exists (
    select 1 from public.chat_rooms r where r.id = p_room and (
      r.kind = 'all' or app_private.is_owner()
      or exists (select 1 from public.chat_members m where m.room_id = r.id and m.user_id = auth.uid())))
$$;
-- Who may write in a room: everyone in the common chat, members elsewhere.
create or replace function app_private.chat_can_write(p_room bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select app_private.my_role() is not null and exists (
    select 1 from public.chat_rooms r where r.id = p_room and (
      r.kind = 'all' or exists (select 1 from public.chat_members m where m.room_id = r.id and m.user_id = auth.uid())))
$$;

create or replace function app_private.chat_title(r public.chat_rooms) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when r.kind <> 'direct' then coalesce(r.title, '')
    when exists (select 1 from public.chat_members m where m.room_id = r.id and m.user_id = auth.uid()) then
      coalesce((select coalesce(nullif(u.full_name, ''), u.email) from public.chat_members m join public.app_users u on u.user_id = m.user_id
                where m.room_id = r.id and m.user_id <> auth.uid() limit 1), '')
    else coalesce((select string_agg(coalesce(nullif(u.full_name, ''), u.email), ' — ' order by u.full_name) from public.chat_members m
                join public.app_users u on u.user_id = m.user_id where m.room_id = r.id), '')
  end
$$;

-- The rooms the person sees, newest first, with the last message and the unread count.
create or replace function app_private.chat_list(p jsonb) returns json
language plpgsql stable security definer set search_path = '' as $$
declare v json;
begin
  if auth.uid() is null or app_private.my_role() is null then raise exception using errcode = '42501', message = 'no_access'; end if;
  select coalesce(json_agg(x order by x.pin desc, x.last_at desc nulls last, x.id), '[]'::json) into v from (
    select r.id, r.kind, app_private.chat_title(r) as title,
      (r.kind = 'all') as pin,
      exists (select 1 from public.chat_members m where m.room_id = r.id and m.user_id = auth.uid()) or r.kind = 'all' as mine,
      (select count(*) from public.chat_members m where m.room_id = r.id) as members,
      (select json_build_object('kind', c.kind, 'text', left(c.text, 120), 'author', c.author_name, 'author_id', c.author_id)
         from public.chat_msgs c where c.id = r.last_msg_id) as last,
      r.last_msg_at as last_at,
      (select count(*) from public.chat_msgs c where c.room_id = r.id and c.author_id <> auth.uid()
         and c.id > coalesce((select d.last_id from public.chat_reads d where d.room_id = r.id and d.user_id = auth.uid()), 0)) as unread
    from public.chat_rooms r where app_private.chat_can_see(r.id)) x;
  return v;
end $$;

-- Unread messages in the person's own rooms (for the menu badge). Other people's private chats don't count for the owner.
create or replace function app_private.chat_unread() returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(count(*), 0)::int from public.chat_msgs c join public.chat_rooms r on r.id = c.room_id
  where app_private.my_role() is not null and c.author_id <> auth.uid()
    and (r.kind = 'all' or exists (select 1 from public.chat_members m where m.room_id = r.id and m.user_id = auth.uid()))
    and c.id > coalesce((select d.last_id from public.chat_reads d where d.room_id = r.id and d.user_id = auth.uid()), 0)
$$;

-- People one can write to.
create or replace function app_private.chat_people(p jsonb) returns json
language sql stable security definer set search_path = '' as $$
  select coalesce(json_agg(json_build_object('id', u.user_id, 'name', coalesce(nullif(u.full_name, ''), u.email)) order by coalesce(nullif(u.full_name, ''), u.email)), '[]'::json)
  from public.app_users u where app_private.my_role() is not null and u.status = 'active' and u.user_id <> auth.uid()
$$;

-- Opens (or starts) a private chat with one person.
create or replace function app_private.chat_direct(p jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_with uuid := nullif(p->>'with', '')::uuid; v_key text; v_id bigint;
begin
  if auth.uid() is null or app_private.my_role() is null then raise exception using errcode = '42501', message = 'no_access'; end if;
  if v_with is null or v_with = auth.uid() or not exists (select 1 from public.app_users where user_id = v_with and status = 'active') then
    raise exception using errcode = '22023', message = 'not_found'; end if;
  v_key := least(auth.uid()::text, v_with::text) || ':' || greatest(auth.uid()::text, v_with::text);
  select id into v_id from public.chat_rooms where direct_key = v_key;
  if v_id is null then
    insert into public.chat_rooms (kind, direct_key, created_by) values ('direct', v_key, auth.uid()) returning id into v_id;
    insert into public.chat_members (room_id, user_id) values (v_id, auth.uid()), (v_id, v_with);
  end if;
  return v_id;
end $$;

-- Starts a group with a name and people.
create or replace function app_private.chat_group(p jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_title text := btrim(coalesce(p->>'title', '')); v_id bigint;
begin
  if auth.uid() is null or app_private.my_role() is null then raise exception using errcode = '42501', message = 'no_access'; end if;
  if length(v_title) < 2 or length(v_title) > 60 then raise exception using errcode = '22023', message = 'bad_name'; end if;
  insert into public.chat_rooms (kind, title, created_by) values ('group', v_title, auth.uid()) returning id into v_id;
  insert into public.chat_members (room_id, user_id) values (v_id, auth.uid());
  insert into public.chat_members (room_id, user_id)
    select v_id, u.user_id from public.app_users u
    where u.status = 'active' and u.user_id <> auth.uid()
      and u.user_id::text in (select jsonb_array_elements_text(coalesce(p->'members', '[]'::jsonb)))
    on conflict do nothing;
  return v_id;
end $$;

-- Messages of a room after a given id (or the last 200), and marks them read.
create or replace function app_private.chat_thread(p jsonb) returns json
language plpgsql security definer set search_path = '' as $$
declare v_room bigint := nullif(p->>'room', '')::bigint; v_after bigint := coalesce(nullif(p->>'after', '')::bigint, 0); v json; v_last bigint; r public.chat_rooms;
begin
  if auth.uid() is null or not app_private.chat_can_see(v_room) then raise exception using errcode = '42501', message = 'no_access'; end if;
  select * into r from public.chat_rooms where id = v_room;
  select coalesce(json_agg(row_to_json(m) order by m.id), '[]'::json), max(m.id) into v, v_last from (
    select * from (select id, author_id, author_name, kind, text, file_path, file_name, file_size, file_mime, duration, created_at
      from public.chat_msgs where room_id = v_room and id > v_after order by id desc limit 200) z order by id) m;
  if v_last is not null and (r.kind = 'all' or exists (select 1 from public.chat_members where room_id = v_room and user_id = auth.uid())) then
    insert into public.chat_reads (room_id, user_id, last_id) values (v_room, auth.uid(), v_last)
      on conflict (room_id, user_id) do update set last_id = greatest(public.chat_reads.last_id, excluded.last_id);
  end if;
  return json_build_object('msgs', v, 'title', app_private.chat_title(r), 'kind', r.kind, 'can_write', app_private.chat_can_write(v_room),
    'members', (select coalesce(json_agg(coalesce(nullif(u.full_name, ''), u.email) order by u.full_name), '[]'::json)
                from public.chat_members m join public.app_users u on u.user_id = m.user_id where m.room_id = v_room));
end $$;

-- Sends a message. A file must already be in the room's folder of the person: chat-files/<room>/<user>/<name>.
create or replace function app_private.chat_send(p jsonb) returns json
language plpgsql security definer set search_path = '' as $$
declare v_room bigint := nullif(p->>'room', '')::bigint; v_kind text := coalesce(nullif(p->>'kind', ''), 'text');
  v_text text := btrim(coalesce(p->>'text', '')); v_path text := nullif(p->>'path', ''); v_size int; v_mime text; m public.chat_msgs;
begin
  if auth.uid() is null or not app_private.chat_can_write(v_room) then raise exception using errcode = '42501', message = 'no_access'; end if;
  if v_kind not in ('text', 'photo', 'file', 'voice') then raise exception using errcode = '22023', message = 'bad_kind'; end if;
  if length(v_text) > 4000 then raise exception using errcode = '22023', message = 'text_too_long'; end if;
  if v_kind = 'text' then
    if v_text = '' then raise exception using errcode = '22023', message = 'text_required'; end if;
    v_path := null;
  else
    if v_path is null or v_path !~ ('^' || v_room || '/' || auth.uid() || '/[A-Za-z0-9_-]{6,64}\.[a-z0-9]{1,5}$') then
      raise exception using errcode = '22023', message = 'bad_file'; end if;
    select (o.metadata->>'size')::int, o.metadata->>'mimetype' into v_size, v_mime from storage.objects o where o.bucket_id = 'chat-files' and o.name = v_path;
    if v_size is null then raise exception using errcode = '22023', message = 'bad_file'; end if;
  end if;
  insert into public.chat_msgs (room_id, author_id, author_name, kind, text, file_path, file_name, file_size, file_mime, duration)
  values (v_room, auth.uid(), app_private.my_name(), v_kind, v_text, v_path,
    case when v_path is null then null else left(coalesce(nullif(btrim(p->>'name'), ''), 'file'), 120) end,
    v_size, v_mime,
    case when v_kind = 'voice' then least(greatest(coalesce(nullif(p->>'duration', '')::int, 0), 0), 300) end)
  returning * into m;
  update public.chat_rooms set last_msg_id = m.id, last_msg_at = m.created_at where id = v_room;
  insert into public.chat_reads (room_id, user_id, last_id) values (v_room, auth.uid(), m.id)
    on conflict (room_id, user_id) do update set last_id = greatest(public.chat_reads.last_id, excluded.last_id);
  return row_to_json(m);
end $$;

-- Phone notifications: the browser's push address for this person.
create or replace function app_private.chat_push_save(p jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_ep text := p->>'endpoint';
begin
  if auth.uid() is null or app_private.my_role() is null then raise exception using errcode = '42501', message = 'no_access'; end if;
  if v_ep is null or v_ep !~ '^https://' or length(v_ep) > 1000 or coalesce(p->'keys'->>'p256dh', '') = '' or coalesce(p->'keys'->>'auth', '') = '' then
    raise exception using errcode = '22023', message = 'bad_sub'; end if;
  insert into public.chat_push_subs (endpoint, user_id, p256dh, auth) values (v_ep, auth.uid(), p->'keys'->>'p256dh', p->'keys'->>'auth')
    on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, created_at = now();
  return true;
end $$;
create or replace function app_private.chat_push_drop(p jsonb) returns boolean
language sql security definer set search_path = '' as $$
  with d as (delete from public.chat_push_subs where endpoint = p->>'endpoint' and user_id = auth.uid() returning 1) select exists (select 1 from d)
$$;

create or replace function public.chat_list(p jsonb) returns json language sql set search_path = '' as $$ select app_private.chat_list(p) $$;
create or replace function public.chat_unread() returns integer language sql set search_path = '' as $$ select app_private.chat_unread() $$;
create or replace function public.chat_people(p jsonb) returns json language sql set search_path = '' as $$ select app_private.chat_people(p) $$;
create or replace function public.chat_direct(p jsonb) returns bigint language sql set search_path = '' as $$ select app_private.chat_direct(p) $$;
create or replace function public.chat_group(p jsonb) returns bigint language sql set search_path = '' as $$ select app_private.chat_group(p) $$;
create or replace function public.chat_thread(p jsonb) returns json language sql set search_path = '' as $$ select app_private.chat_thread(p) $$;
create or replace function public.chat_send(p jsonb) returns json language sql set search_path = '' as $$ select app_private.chat_send(p) $$;
create or replace function public.chat_push_save(p jsonb) returns boolean language sql set search_path = '' as $$ select app_private.chat_push_save(p) $$;
create or replace function public.chat_push_drop(p jsonb) returns boolean language sql set search_path = '' as $$ select app_private.chat_push_drop(p) $$;
do $$ declare f text; begin
  foreach f in array array['chat_list(jsonb)','chat_unread()','chat_people(jsonb)','chat_direct(jsonb)','chat_group(jsonb)','chat_thread(jsonb)','chat_send(jsonb)','chat_push_save(jsonb)','chat_push_drop(jsonb)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- Private storage for chat files: photos (shrunk JPEG), voice (opus/aac), documents; 10 MB each.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat-files', 'chat-files', false, 10485760, array[
  'image/jpeg', 'image/png', 'image/webp',
  'audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/aac', 'audio/x-m4a',
  'application/pdf', 'text/plain', 'text/csv',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "chat files read" on storage.objects;
create policy "chat files read" on storage.objects for select to authenticated
  using (bucket_id = 'chat-files' and (select app_private.chat_can_see(((storage.foldername(name))[1])::bigint)));
drop policy if exists "chat files add" on storage.objects;
create policy "chat files add" on storage.objects for insert to authenticated
  with check (bucket_id = 'chat-files' and (storage.foldername(name))[2] = (select auth.uid())::text
    and (storage.foldername(name))[1] ~ '^[0-9]{1,12}$'
    and (select app_private.chat_can_write(((storage.foldername(name))[1])::bigint)));

-- Push sending (Edge Function chat-push, service role only). The VAPID key pair is made by the function itself
-- on its first run and kept in Vault; it never appears in code or chat. The public half is given to browsers.
create or replace function public.chat_vapid_get() returns json
language sql stable security definer set search_path = '' as $$
  select json_build_object(
    'public', (select decrypted_secret from vault.decrypted_secrets where name = 'chat_vapid_public' limit 1),
    'private', (select decrypted_secret from vault.decrypted_secrets where name = 'chat_vapid_private' limit 1))
$$;
create or replace function public.chat_vapid_set(p_public text, p_private text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from vault.secrets where name = 'chat_vapid_private') then return false; end if;
  perform vault.create_secret(p_private, 'chat_vapid_private', 'Чат: закрытый ключ уведомлений');
  perform vault.create_secret(p_public, 'chat_vapid_public', 'Чат: открытый ключ уведомлений');
  return true;
end $$;
-- Whom to notify about a message that the caller has just sent.
create or replace function public.chat_push_targets(p_msg bigint, p_caller uuid) returns json
language sql stable security definer set search_path = '' as $$
  select json_build_object('room', m.room_id, 'kind', r.kind,
    'title', case when r.kind = 'direct' then coalesce(m.author_name, '') else coalesce(r.title, '') || ': ' || coalesce(m.author_name, '') end,
    'body', case m.kind when 'photo' then 'Фото' || coalesce(': ' || nullif(left(m.text, 100), ''), '') when 'voice' then 'Голосовое сообщение'
             when 'file' then 'Файл: ' || coalesce(m.file_name, '') else left(m.text, 140) end,
    'subs', (select coalesce(json_agg(json_build_object('endpoint', s.endpoint, 'keys', json_build_object('p256dh', s.p256dh, 'auth', s.auth))), '[]'::json)
      from public.chat_push_subs s join public.app_users u on u.user_id = s.user_id and u.status = 'active'
      where s.user_id <> m.author_id and (r.kind = 'all' or exists (select 1 from public.chat_members cm where cm.room_id = r.id and cm.user_id = s.user_id))))
  from public.chat_msgs m join public.chat_rooms r on r.id = m.room_id
  where m.id = p_msg and m.author_id = p_caller and m.created_at > now() - interval '5 minutes'
$$;
create or replace function public.chat_push_gone(p_endpoint text) returns void
language sql security definer set search_path = '' as $$ delete from public.chat_push_subs where endpoint = p_endpoint $$;
create or replace function public.chat_vapid_key() returns text
language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'chat_vapid_public' and app_private.my_role() is not null limit 1
$$;
revoke all on function public.chat_vapid_get(), public.chat_vapid_set(text, text), public.chat_push_targets(bigint, uuid), public.chat_push_gone(text) from public, anon, authenticated;
grant execute on function public.chat_vapid_get(), public.chat_vapid_set(text, text), public.chat_push_targets(bigint, uuid), public.chat_push_gone(text) to service_role;
revoke all on function public.chat_vapid_key() from public, anon;
grant execute on function public.chat_vapid_key() to authenticated;
