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

CREATE OR REPLACE FUNCTION public.chat_ai_msg(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_room bigint := nullif(p->>'room', '')::bigint; v_caller uuid := nullif(p->>'caller', '')::uuid;
  v_text text := left(btrim(coalesce(p->>'text', '')), 4000); m public.chat_msgs;
begin
  if v_text = '' then raise exception using errcode = '22023', message = 'text_required'; end if;
  if not exists (select 1 from public.chat_rooms r join public.app_users u on u.user_id = v_caller and u.status = 'active'
                 where r.id = v_room and (r.kind = 'all' or exists (select 1 from public.chat_members cm where cm.room_id = r.id and cm.user_id = v_caller))) then
    raise exception using errcode = '42501', message = 'no_access'; end if;
  insert into public.chat_msgs (room_id, author_id, author_name, kind, text, ai)
  values (v_room, v_caller, 'ИИ-помощник', 'text', v_text, true) returning * into m;
  update public.chat_rooms set last_msg_id = m.id, last_msg_at = m.created_at where id = v_room;
  return row_to_json(m);
end $function$;

CREATE OR REPLACE FUNCTION public.chat_ai_scope(p_room bigint, p_caller uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with r as (select * from public.chat_rooms where id = p_room),
  readers as (
    select u.* from public.app_users u, r
    where u.status = 'active' and (r.kind = 'all' or u.role = 'owner'
      or exists (select 1 from public.chat_members m where m.room_id = r.id and m.user_id = u.user_id))),
  secs as (
    select case when u.role = 'owner' then null else coalesce((select array_agg(distinct r2.section) from public.user_access x join public.access_areas r2 on r2.code = x.area
       where x.user_id = u.user_id and r2.section is not null and (x.can_view or x.can_edit)), '{}') end s from readers u)
  select json_build_object(
    'ok', exists (select 1 from r, public.app_users u where u.user_id = p_caller and u.status = 'active'
                    and (r.kind = 'all' or exists (select 1 from public.chat_members m where m.room_id = r.id and m.user_id = p_caller))),
    'kind', (select kind from r),
    'readers', (select count(*) from readers),
    'all_sections', not exists (select 1 from secs where s is not null),
    'sections', (select coalesce(json_agg(x), '[]'::json) from (
        select distinct unnest(s) x from secs where s is not null) z
        where not exists (select 1 from secs where s is not null and not (z.x = any(s)))))
$function$;

