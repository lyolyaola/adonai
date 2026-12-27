-- Откат 20261227_security_fast.sql: прежние (медленные) тексты из 20261224_security_control.sql и v155. Правила те же.
create or replace function app_private.sec_why() returns text language sql stable security definer set search_path to '' as $f$
  select case
    when auth.uid() is null then null
    when exists (select 1 from app_private.sec_blocks b where b.user_id = auth.uid()) then 'blocked'
    when exists (select 1 from app_private.sec_lock l where l.on_at is not null)
      and not exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.role = 'owner' and u.status = 'active') then 'lock'
    when app_private.sec_sid() is not null and not exists (select 1 from auth.sessions s
      where s.id = app_private.sec_sid() and s.user_id = auth.uid() and (s.not_after is null or s.not_after > now())) then 'ended'
  end $f$;
create or replace function app_private.sec_live() returns boolean language sql stable security definer set search_path to '' as $f$ select app_private.sec_why() is null $f$;

create or replace function app_private.aal_ok() returns boolean language sql stable security definer set search_path to '' as $function$
  select auth.uid() is null
      or app_private.sec_live() and (not app_private.sec_code_required()
      or app_private.sec_session_mailed()
      or exists (select 1 from app_private.sec_trusted_sessions t
                  where t.session_id = nullif(auth.jwt()->>'session_id', '')::uuid and t.user_id = auth.uid()))
$function$;
