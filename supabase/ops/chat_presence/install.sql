-- Presence for actual participants in group chats. No history, IP, device or route.
begin;
create table if not exists app_private.chat_presence_state (
  user_id uuid primary key references public.app_users(user_id) on delete cascade,
  last_at timestamptz not null
);
alter table app_private.chat_presence_state enable row level security;
revoke all on app_private.chat_presence_state from public, anon, authenticated;

create or replace function app_private.chat_presence_ping() returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_now timestamptz := statement_timestamp();
begin
  if v_uid is null or app_private.my_role() is null then return false; end if;
  if not exists(select 1 from public.chat_members m join public.chat_rooms r on r.id=m.room_id
      where m.user_id=v_uid and r.kind='group') then return false; end if;
  insert into app_private.chat_presence_state as s(user_id,last_at) values(v_uid,v_now)
  on conflict(user_id) do update set last_at=excluded.last_at
  where s.last_at < excluded.last_at - interval '30 seconds';
  return true;
end $$;
create or replace function app_private.chat_presence(p jsonb) returns json
language plpgsql stable security definer set search_path = '' as $$
declare v_room bigint := nullif(p->>'room','')::bigint; v json;
begin
  if auth.uid() is null or app_private.my_role() is null or not exists(
    select 1 from public.chat_members m join public.chat_rooms r on r.id=m.room_id
    where r.id=v_room and r.kind='group' and m.user_id=auth.uid()
  ) then raise exception using errcode='42501', message='no_access'; end if;
  select coalesce(json_agg(json_build_object(
    'name', coalesce(nullif(u.full_name,''),u.email),
    'last_at',s.last_at,
    'online',coalesce(s.last_at >= statement_timestamp() - interval '125 seconds',false)
  ) order by u.full_name,u.user_id),'[]'::json) into v
  from public.chat_members m join public.app_users u on u.user_id=m.user_id
  left join app_private.chat_presence_state s on s.user_id=u.user_id
  where m.room_id=v_room and u.status='active';
  return v;
end $$;
create or replace function public.chat_presence_ping() returns boolean
language sql set search_path = '' as $$ select app_private.chat_presence_ping() $$;
create or replace function public.chat_presence(p jsonb) returns json
language sql stable set search_path = '' as $$ select app_private.chat_presence(p) $$;
revoke all on function app_private.chat_presence_ping(),app_private.chat_presence(jsonb),
  public.chat_presence_ping(),public.chat_presence(jsonb) from public,anon;
grant execute on function app_private.chat_presence_ping(),app_private.chat_presence(jsonb),
  public.chat_presence_ping(),public.chat_presence(jsonb) to authenticated;
commit;
