-- Only a sender in a currently accessible room can see aggregate read receipts for their own messages.
-- Existing chat_reads tracks the latest message opened, not whether the content was understood.
create or replace function public.chat_read_receipts(p_room bigint,p_ids bigint[]) returns json
language plpgsql stable security definer set search_path='' as $$
declare v_uid uuid:=auth.uid();v_dot boolean;
begin
 if v_uid is null or not app_private.chat_can_see(p_room) then raise exception using errcode='42501',message='no_access';end if;
 if coalesce(cardinality(p_ids),0)>200 then raise exception using errcode='22023',message='too_many_ids';end if;
 v_dot:=app_private.dot_inbox_ready(p_room,v_uid);
 return (with recipients as (
   select u.user_id,coalesce(cr.last_id,0) as last_id from public.app_users u
   join public.chat_rooms r on r.id=p_room
   left join public.chat_reads cr on cr.room_id=p_room and cr.user_id=u.user_id
   where u.status='active' and u.user_id<>v_uid
   and (r.kind='all' or exists(select 1 from public.chat_members m where m.room_id=p_room and m.user_id=u.user_id))
 ), own as (
   select m.id from public.chat_msgs m where m.room_id=p_room and m.author_id=v_uid and not m.ai and m.id=any(p_ids)
 )
 select coalesce(json_agg(json_build_object('id',o.id,
   'read_count',case when v_dot then (exists(select 1 from app_private.dot_inbox_replies d where d.request_id=o.id))::int
                     else (select count(*) from recipients r where r.last_id>=o.id) end,
   'total',case when v_dot then 1 else (select count(*) from recipients) end) order by o.id),'[]'::json) from own o);
end $$;
revoke all on function public.chat_read_receipts(bigint,bigint[]) from public,anon;
grant execute on function public.chat_read_receipts(bigint,bigint[]) to authenticated;
