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
      coalesce((select pref.silent from app_private.chat_notify_prefs pref where pref.room_id=r.id and pref.user_id=auth.uid()),false) as silent,
      (select count(*) from public.chat_msgs c where c.room_id = r.id and c.author_id <> auth.uid()
         and c.id > coalesce((select d.last_id from public.chat_reads d where d.room_id = r.id and d.user_id = auth.uid()), 0)) as unread
    from public.chat_rooms r where app_private.chat_can_see(r.id)) x;
  return v;
end $function$

