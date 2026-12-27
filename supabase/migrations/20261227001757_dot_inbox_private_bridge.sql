-- A private asynchronous bridge: one verified owner, one room, no Claude, no external model API.
-- The actual personal Dot checks and replies through the administrative connector.
create table if not exists app_private.dot_inbox (
  room_id bigint primary key references public.chat_rooms(id) on delete cascade,
  user_id uuid not null unique references public.app_users(user_id) on delete cascade,
  enabled boolean not null default true
);
create table if not exists app_private.dot_inbox_replies (
  request_id bigint primary key references public.chat_msgs(id) on delete cascade,
  response_id bigint not null unique references public.chat_msgs(id) on delete cascade
);
alter table app_private.dot_inbox enable row level security;
alter table app_private.dot_inbox_replies enable row level security;
revoke all on app_private.dot_inbox,app_private.dot_inbox_replies from public,anon,authenticated;

-- A private Dot room cannot gain another participant through a future membership editor.
create or replace function app_private.dot_inbox_member_guard() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from app_private.dot_inbox d where d.room_id=new.room_id and d.user_id<>new.user_id) then
     raise exception using errcode='42501',message='dot_room_not_private';
  end if;
  return new;
end $$;
drop trigger if exists dot_inbox_member_guard on public.chat_members;
create trigger dot_inbox_member_guard before insert or update on public.chat_members
for each row execute function app_private.dot_inbox_member_guard();
revoke all on function app_private.dot_inbox_member_guard() from public,anon,authenticated;

create or replace function app_private.dot_inbox_ready(p_room bigint,p_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from app_private.dot_inbox d
    join public.chat_rooms r on r.id=d.room_id and r.kind='group'
    join public.app_users u on u.user_id=d.user_id and u.status='active' and u.role='owner'
    where d.room_id=p_room and d.user_id=p_user and d.enabled
      and exists(select 1 from public.chat_members m where m.room_id=d.room_id and m.user_id=d.user_id)
      and (select count(*) from public.chat_members m where m.room_id=d.room_id)=1)
$$;

create or replace function app_private.dot_inbox_open(p_email text) returns bigint
language plpgsql security definer set search_path='' as $$
declare v_user uuid; v_room bigint; v_msg bigint; v_at timestamptz;
  v_dot constant uuid:='00000000-0000-4000-8000-000000000001';
begin
  select user_id into strict v_user from public.app_users where lower(email)=lower(p_email) and status='active' and role='owner';
  perform pg_advisory_xact_lock(hashtextextended(v_user::text,0));
  if exists(select 1 from public.app_users where user_id=v_dot) then raise exception 'dot_identity_collision'; end if;
  select room_id into v_room from app_private.dot_inbox where user_id=v_user;
  if v_room is not null then
    if not app_private.dot_inbox_ready(v_room,v_user) then raise exception using errcode='42501',message='dot_room_not_private'; end if;
    return v_room;
  end if;
  insert into public.chat_rooms(kind,title,created_by) values('group','Личный Дот',v_user) returning id into v_room;
  insert into public.chat_members(room_id,user_id) values(v_room,v_user);
  insert into app_private.dot_inbox(room_id,user_id) values(v_room,v_user);
  insert into public.chat_msgs(room_id,author_id,author_name,kind,text,ai)
    values(v_room,v_dot,'Дот Оли','text','Оля, это твой личный Дот. Мы можем переписываться здесь. Я проверяю новые сообщения периодически, поэтому ответ может прийти с задержкой. Напиши мне пробное сообщение.',true)
    returning id,created_at into v_msg,v_at;
  update public.chat_rooms set last_msg_id=v_msg,last_msg_at=v_at where id=v_room;
  return v_room;
end $$;

create or replace function app_private.dot_inbox_pending(p_room bigint) returns table(id bigint,kind text,body text,created_at timestamptz)
language sql stable security definer set search_path='' as $$
  select m.id,m.kind,case when m.kind='text' then m.text else '' end,m.created_at
  from app_private.dot_inbox d join public.chat_msgs m on m.room_id=d.room_id and m.author_id=d.user_id
  where d.room_id=p_room and app_private.dot_inbox_ready(d.room_id,d.user_id)
    and not m.ai and not exists(select 1 from app_private.dot_inbox_replies p where p.request_id=m.id)
  order by m.id limit 10
$$;

create or replace function app_private.dot_inbox_reply(p_room bigint,p_request bigint,p_text text) returns bigint
language plpgsql security definer set search_path='' as $$
declare v_room bigint; v_user uuid; v_msg bigint; v_at timestamptz;
  v_dot constant uuid:='00000000-0000-4000-8000-000000000001';
begin
  if p_text is null or length(btrim(p_text)) not between 1 and 4000 then raise exception using errcode='22023',message='bad_reply'; end if;
  select d.room_id,d.user_id into v_room,v_user from app_private.dot_inbox d
    join public.chat_msgs m on m.room_id=d.room_id and m.id=p_request and m.author_id=d.user_id and not m.ai
    where d.room_id=p_room for update of d;
  if v_room is null or not app_private.dot_inbox_ready(v_room,v_user) then raise exception using errcode='42501',message='dot_room_not_private'; end if;
  select response_id into v_msg from app_private.dot_inbox_replies where request_id=p_request;
  if v_msg is not null then return v_msg; end if;
  insert into public.chat_msgs(room_id,author_id,author_name,kind,text,ai)
    values(v_room,v_dot,'Дот Оли','text',btrim(p_text),true) returning id,created_at into v_msg,v_at;
  insert into app_private.dot_inbox_replies(request_id,response_id) values(p_request,v_msg);
  update public.chat_rooms set last_msg_id=v_msg,last_msg_at=v_at where id=v_room;
  return v_msg;
end $$;
revoke all on function app_private.dot_inbox_ready(bigint,uuid),app_private.dot_inbox_open(text),app_private.dot_inbox_pending(bigint),app_private.dot_inbox_reply(bigint,bigint,text) from public,anon,authenticated;
grant execute on function app_private.dot_inbox_open(text),app_private.dot_inbox_pending(bigint),app_private.dot_inbox_reply(bigint,bigint,text) to service_role;
