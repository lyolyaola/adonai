-- Per-account per-room silent notification preference, preserving all unread counts and access checks.
create table if not exists app_private.chat_notify_prefs (
 room_id bigint not null references public.chat_rooms(id) on delete cascade,
 user_id uuid not null references public.app_users(user_id) on delete cascade,
 silent boolean not null default false,
 primary key(room_id,user_id)
);
alter table app_private.chat_notify_prefs enable row level security;
revoke all on app_private.chat_notify_prefs from public,anon,authenticated;
create or replace function public.chat_sound_get(p_room bigint) returns boolean
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not app_private.chat_can_see(p_room) then raise exception using errcode='42501',message='no_access'; end if;
 return coalesce((select silent from app_private.chat_notify_prefs where room_id=p_room and user_id=auth.uid()),false);
end $$;
create or replace function public.chat_sound_set(p_room bigint,p_silent boolean) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not app_private.chat_can_see(p_room) then raise exception using errcode='42501',message='no_access'; end if;
 if p_silent is null then raise exception using errcode='22023',message='bad_silent'; end if;
 insert into app_private.chat_notify_prefs(room_id,user_id,silent) values(p_room,auth.uid(),p_silent)
 on conflict(room_id,user_id) do update set silent=excluded.silent;
 return p_silent;
end $$;
revoke all on function public.chat_sound_get(bigint),public.chat_sound_set(bigint,boolean) from public,anon;
grant execute on function public.chat_sound_get(bigint),public.chat_sound_set(bigint,boolean) to authenticated;

CREATE OR REPLACE FUNCTION public.chat_push_targets(p_msg bigint, p_caller uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select json_build_object('room', m.room_id, 'kind', r.kind,
    'title', case when r.kind = 'direct' then coalesce(m.author_name, '') else coalesce(r.title, '') || ': ' || coalesce(m.author_name, '') end,
    'body', case m.kind when 'photo' then 'Фото' || coalesce(': ' || nullif(left(m.text, 100), ''), '') when 'voice' then 'Голосовое сообщение'
             when 'file' then 'Файл: ' || coalesce(m.file_name, '') else left(m.text, 140) end,
    'subs', (select coalesce(json_agg(json_build_object('endpoint', s.endpoint, 'keys', json_build_object('p256dh', s.p256dh, 'auth', s.auth), 'silent', coalesce(pref.silent,false))), '[]'::json)
      from public.chat_push_subs s join public.app_users u on u.user_id = s.user_id and u.status = 'active'
      left join app_private.chat_notify_prefs pref on pref.room_id=r.id and pref.user_id=s.user_id
      where s.user_id <> m.author_id
        and not exists (select 1 from app_private.sec_blocks x where x.user_id = s.user_id)
        and (u.role = 'owner' or not exists (select 1 from app_private.sec_lock x where x.on_at is not null))
        and (s.session_id is null or exists (select 1 from auth.sessions x where x.id = s.session_id)) and (r.kind = 'all' or exists (select 1 from public.chat_members cm where cm.room_id = r.id and cm.user_id = s.user_id))))
  from public.chat_msgs m join public.chat_rooms r on r.id = m.room_id
  where m.id = p_msg and m.author_id = p_caller and m.created_at > now() - interval '5 minutes'
$function$;
