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
    'subs', (select coalesce(json_agg(json_build_object('endpoint', s.endpoint, 'keys', json_build_object('p256dh', s.p256dh, 'auth', s.auth))), '[]'::json)
      from public.chat_push_subs s join public.app_users u on u.user_id = s.user_id and u.status = 'active'
      where s.user_id <> m.author_id
        and not exists (select 1 from app_private.sec_blocks x where x.user_id = s.user_id)
        and (u.role = 'owner' or not exists (select 1 from app_private.sec_lock x where x.on_at is not null))
        and (s.session_id is null or exists (select 1 from auth.sessions x where x.id = s.session_id)) and (r.kind = 'all' or exists (select 1 from public.chat_members cm where cm.room_id = r.id and cm.user_id = s.user_id))))
  from public.chat_msgs m join public.chat_rooms r on r.id = m.room_id
  where m.id = p_msg and m.author_id = p_caller and m.created_at > now() - interval '5 minutes'
$function$;
drop function if exists public.chat_sound_set(bigint,boolean);
drop function if exists public.chat_sound_get(bigint);
-- Preserve existing user preferences for reinstallation.
