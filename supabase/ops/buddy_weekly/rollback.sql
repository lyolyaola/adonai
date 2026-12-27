begin;
drop trigger if exists buddy_report_disconnect on app_private.buddy_config;
update app_private.buddy_report_config set enabled=false,consent_user=null,consent_room=null,consent_at=null where singleton;
revoke execute on function public.buddy_report_status(bigint),public.buddy_report_consent(bigint,boolean),public.buddy_report_publish(bigint,date,text) from authenticated;
commit;
