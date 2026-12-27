-- Reversible off switch. Retains the audit trail and messages; no owner Dot changes.
begin;
update app_private.buddy_config set enabled=false,endpoint=null,consent_at=null,consent_user=null where singleton;
drop trigger if exists buddy_enqueue on public.chat_msgs;
revoke execute on function public.buddy_consent(boolean),public.buddy_pending(),public.buddy_reply(bigint,text) from authenticated;
revoke execute on function public.buddy_signal_claim(uuid,text),public.buddy_signal_result(uuid,boolean,text) from service_role;
commit;
