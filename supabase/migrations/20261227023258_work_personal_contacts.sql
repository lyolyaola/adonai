-- Extend only the curated directory; personal details are visible to the owner, never to general staff.
alter table app_private.work_contacts add column if not exists directory_kind text not null default 'person' check(directory_kind in('person','department'));
alter table app_private.work_contacts add column if not exists work_email_shared boolean not null default false;
alter table app_private.work_contacts add column if not exists work_phone_verified boolean not null default false;
alter table app_private.work_contacts add column if not exists personal_email text check(personal_email is null or personal_email ~ '^[A-Za-z0-9.!#$%&''*+/=?^_{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$');
alter table app_private.work_contacts add column if not exists personal_phone text check(personal_phone is null or personal_phone ~ '^\+[0-9]{10,15}$');
create unique index if not exists work_contacts_personal_email_unique on app_private.work_contacts(lower(personal_email)) where personal_email is not null;
create or replace function public.work_contacts_list_v2() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_role text:=app_private.my_role();
begin
 if auth.uid() is null or v_role is null then raise exception using errcode='42501',message='not_allowed';end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('name',display_name,'department',department,'responsibility',responsibility,'email',work_email,'phone',work_phone,'email_shared',work_email_shared,'phone_verified',work_phone_verified,'contact_kind',directory_kind)
 || case when v_role='owner' and directory_kind='person' then jsonb_build_object('contact_id',id,'personal_email',personal_email,'personal_phone',personal_phone) else '{}'::jsonb end order by department,display_name,id),'[]'::jsonb)
 from app_private.work_contacts where active);
end $$;
revoke all on function public.work_contacts_list_v2() from public,anon;
grant execute on function public.work_contacts_list_v2() to authenticated;
create or replace function public.work_contacts_personal_set(p_id bigint,p_email text,p_phone text,p_work_phone_verified boolean) returns boolean
language plpgsql security definer set search_path='' as $$
declare v_email text:=nullif(lower(btrim(p_email)),'');v_phone text:=nullif(btrim(p_phone),'');
begin
 if auth.uid() is null or app_private.my_role() is distinct from 'owner' then raise exception using errcode='42501',message='not_allowed';end if;
 if p_work_phone_verified is null then raise exception using errcode='22023',message='bad_phone_type';end if;
 if v_email is not null and exists(select 1 from app_private.work_contacts where active and work_email_shared and lower(work_email)=v_email) then raise exception using errcode='22023',message='shared_mail_not_personal';end if;
 update app_private.work_contacts set personal_email=v_email,personal_phone=v_phone,work_phone_verified=p_work_phone_verified where id=p_id and active and directory_kind='person';
 if not found then raise exception using errcode='42501',message='not_allowed';end if;
 return true;
end $$;
revoke all on function public.work_contacts_personal_set(bigint,text,text,boolean) from public,anon;
grant execute on function public.work_contacts_personal_set(bigint,text,text,boolean) to authenticated;
