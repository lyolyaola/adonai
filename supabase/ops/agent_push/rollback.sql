begin;
update app_private.agent_push_config set enabled=false,endpoint=null where singleton;
drop trigger if exists agent_push_enqueue on public.chat_msgs;
revoke execute on function public.agent_push_claim(uuid,text),public.agent_push_result(uuid,integer,integer,text) from service_role;
commit;
