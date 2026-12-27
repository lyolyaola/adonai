create role authenticated;
create role anon;
create role service_role;
create schema auth;
create schema app_private;
create schema storage;
grant usage on schema public,auth,app_private,storage to authenticated,anon,service_role;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
create table public.app_users(user_id uuid primary key,status text,role text,full_name text,email text);
create function app_private.my_role() returns text language sql stable security definer set search_path='' as $$select role from public.app_users where user_id=auth.uid() and status='active'$$;
create function app_private.is_owner() returns boolean language sql stable security definer set search_path='' as $$select coalesce(app_private.my_role()='owner',false)$$;
create function app_private.my_name() returns text language sql stable security definer set search_path='' as $$select full_name from public.app_users where user_id=auth.uid()$$;
create table public.access_areas(code text,section text);
create table public.user_access(user_id uuid,area text,can_view boolean,can_edit boolean);
create table storage.objects(bucket_id text,name text,metadata jsonb);
alter table storage.objects enable row level security;
grant select on storage.objects to authenticated;
create function storage.foldername(text) returns text[] language sql immutable as $$select string_to_array($1,'/')$$;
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

alter table public.chat_msgs add column ai boolean not null default false;
CREATE OR REPLACE FUNCTION app_private.chat_can_see(p_room bigint)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select app_private.my_role() is not null and exists (
    select 1 from public.chat_rooms r where r.id = p_room and (
      r.kind = 'all' or app_private.is_owner()
      or exists (select 1 from public.chat_members m where m.room_id = r.id and m.user_id = auth.uid())))
$function$;

CREATE OR REPLACE FUNCTION app_private.chat_can_write(p_room bigint)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select app_private.my_role() is not null and exists (
    select 1 from public.chat_rooms r where r.id = p_room and (
      r.kind = 'all' or exists (select 1 from public.chat_members m where m.room_id = r.id and m.user_id = auth.uid())))
$function$;

CREATE OR REPLACE FUNCTION app_private.chat_list(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$;

CREATE OR REPLACE FUNCTION app_private.chat_send(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$;

CREATE OR REPLACE FUNCTION app_private.chat_thread(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_room bigint := nullif(p->>'room', '')::bigint; v_after bigint := coalesce(nullif(p->>'after', '')::bigint, 0); v json; v_last bigint; r public.chat_rooms;
begin
  if auth.uid() is null or not app_private.chat_can_see(v_room) then raise exception using errcode = '42501', message = 'no_access'; end if;
  select * into r from public.chat_rooms where id = v_room;
  select coalesce(json_agg(row_to_json(m) order by m.id), '[]'::json), max(m.id) into v, v_last from (
    select * from (select id, author_id, author_name, kind, text, file_path, file_name, file_size, file_mime, duration, created_at, ai
      from public.chat_msgs where room_id = v_room and id > v_after order by id desc limit 200) z order by id) m;
  if v_last is not null and (r.kind = 'all' or exists (select 1 from public.chat_members where room_id = v_room and user_id = auth.uid())) then
    insert into public.chat_reads (room_id, user_id, last_id) values (v_room, auth.uid(), v_last)
      on conflict (room_id, user_id) do update set last_id = greatest(public.chat_reads.last_id, excluded.last_id);
  end if;
  return json_build_object('msgs', v, 'title', app_private.chat_title(r), 'kind', r.kind, 'can_write', app_private.chat_can_write(v_room),
    'members', (select coalesce(json_agg(coalesce(nullif(u.full_name, ''), u.email) order by u.full_name), '[]'::json)
                from public.chat_members m join public.app_users u on u.user_id = m.user_id where m.room_id = v_room));
end $function$;

CREATE OR REPLACE FUNCTION app_private.chat_title(r chat_rooms)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when r.kind <> 'direct' then coalesce(r.title, '')
    when exists (select 1 from public.chat_members m where m.room_id = r.id and m.user_id = auth.uid()) then
      coalesce((select coalesce(nullif(u.full_name, ''), u.email) from public.chat_members m join public.app_users u on u.user_id = m.user_id
                where m.room_id = r.id and m.user_id <> auth.uid() limit 1), '')
    else coalesce((select string_agg(coalesce(nullif(u.full_name, ''), u.email), ' — ' order by u.full_name) from public.chat_members m
                join public.app_users u on u.user_id = m.user_id where m.room_id = r.id), '')
  end
$function$;

CREATE OR REPLACE FUNCTION app_private.chat_unread()
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(count(*), 0)::int from public.chat_msgs c join public.chat_rooms r on r.id = c.room_id
  where app_private.my_role() is not null and c.author_id <> auth.uid()
    and (r.kind = 'all' or exists (select 1 from public.chat_members m where m.room_id = r.id and m.user_id = auth.uid()))
    and c.id > coalesce((select d.last_id from public.chat_reads d where d.room_id = r.id and d.user_id = auth.uid()), 0)
$function$;

create or replace function public.chat_list(p jsonb) returns json language sql set search_path='' as $$select app_private.chat_list(p)$$;
create or replace function public.chat_thread(p jsonb) returns json language sql set search_path='' as $$select app_private.chat_thread(p)$$;
create or replace function public.chat_send(p jsonb) returns json language sql set search_path='' as $$select app_private.chat_send(p)$$;
create or replace function public.chat_unread() returns integer language sql set search_path='' as $$select app_private.chat_unread()$$;
create policy "chat files read" on storage.objects for select to authenticated using(bucket_id='chat-files' and (select app_private.chat_can_see((storage.foldername(name))[1]::bigint)));
