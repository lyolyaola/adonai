CREATE OR REPLACE FUNCTION public.work_contacts_list_v2()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_role text:=app_private.my_role();
begin
 if auth.uid() is null or v_role is null then raise exception using errcode='42501',message='not_allowed';end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('name',display_name,'department',department,'responsibility',responsibility,'email',work_email,'phone',work_phone,'email_shared',work_email_shared,'phone_verified',work_phone_verified,'contact_kind',directory_kind)
 || case when directory_kind='person' then jsonb_build_object('personal_email',personal_email) else '{}'::jsonb end
 || case when v_role='owner' and directory_kind='person' then jsonb_build_object('contact_id',id,'personal_phone',personal_phone) else '{}'::jsonb end order by department,display_name,id),'[]'::jsonb)
 from app_private.work_contacts where active);
end $function$
;
