-- Remove only new endpoints, preserve saved personal data for forward recovery.
drop function if exists public.work_contacts_personal_set(bigint,text,text,boolean);
drop function if exists public.work_contacts_list_v2();
