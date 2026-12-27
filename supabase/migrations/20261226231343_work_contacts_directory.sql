-- Explicitly published work contact rows only; never exposes persons, wages, bank/tax data or logins.
create table if not exists app_private.work_contacts (
  id bigint generated always as identity primary key,
  display_name text not null check (length(btrim(display_name)) between 1 and 160),
  department text not null check (length(btrim(department)) between 1 and 160),
  responsibility text not null default '' check (length(responsibility) <= 240),
  work_email text check (work_email is null or work_email ~ '^[A-Za-z0-9.!#$%&''*+/=?^_{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$'),
  work_phone text check (work_phone is null or work_phone ~ '^\+[0-9]{10,15}$'),
  person_id bigint references public.persons(id) on delete set null,
  active boolean not null default true,
  unique(department,display_name)
);
alter table app_private.work_contacts enable row level security;
revoke all on app_private.work_contacts from public, anon, authenticated;
create or replace function public.work_contacts_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.app_users u where u.user_id=auth.uid() and u.status='active'
  ) then raise exception using errcode='42501', message='not_allowed'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'name',display_name,'department',department,'responsibility',responsibility,
    'email',work_email,'phone',work_phone
  ) order by department,display_name,id),'[]'::jsonb)
  from app_private.work_contacts where active);
end $$;
revoke all on function public.work_contacts_list() from public, anon;
grant execute on function public.work_contacts_list() to authenticated;
