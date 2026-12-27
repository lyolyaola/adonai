begin;
create function public.buddy_status(p_room bigint) returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce((select jsonb_build_object('eligible',true,'consented',coalesce(c.consent_user=t.user_id and c.consent_at is not null,false),'enabled',coalesce(c.enabled and c.consent_user=t.user_id and c.consent_at is not null,false))
 from app_private.buddy_config c join app_private.buddy_target() t on t.user_id=auth.uid() and t.room_id=p_room where c.singleton),jsonb_build_object('eligible',false))
$$;
revoke all on function public.buddy_status(bigint) from public,anon,authenticated,service_role;
grant execute on function public.buddy_status(bigint) to authenticated;
commit;
