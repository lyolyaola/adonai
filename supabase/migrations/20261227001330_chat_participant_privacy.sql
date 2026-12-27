-- Conversations are visible only to participants; no owner exception.
create or replace function app_private.chat_can_see(p_room bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and app_private.chat_can_write(p_room)
$$;

create or replace function app_private.chat_title(r public.chat_rooms) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when not app_private.chat_can_see(r.id) then ''
    when r.kind <> 'direct' then coalesce(r.title, '')
    else coalesce((select coalesce(nullif(u.full_name,''),u.email)
      from public.chat_members m join public.app_users u on u.user_id=m.user_id
      where m.room_id=r.id and m.user_id<>auth.uid() limit 1),'')
  end
$$;

-- No conversation history goes to the site's Claude assistant.
-- The separate personal sidebar assistant remains unchanged.
-- The existing edge function checks ok before reading chat_thread or contacting Anthropic.
create or replace function public.chat_ai_scope(p_room bigint,p_caller uuid) returns json
language sql stable security definer set search_path = '' as $$
  select json_build_object('ok',false,'kind',null,'readers',0,'all_sections',false,'sections','[]'::json)
$$;

create or replace function public.chat_ai_msg(p jsonb) returns json
language plpgsql security definer set search_path = '' as $$
begin
  raise exception using errcode='42501',message='chat_ai_disabled';
end
$$;
