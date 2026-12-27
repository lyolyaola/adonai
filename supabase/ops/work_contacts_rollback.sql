-- Remove the directory endpoint, preserving verified contact rows for reinstallation.
drop function if exists public.work_contacts_list();
