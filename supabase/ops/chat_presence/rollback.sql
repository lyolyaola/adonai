begin;
drop function if exists public.chat_presence(jsonb);
drop function if exists public.chat_presence_ping();
drop function if exists app_private.chat_presence(jsonb);
drop function if exists app_private.chat_presence_ping();
drop table if exists app_private.chat_presence_state;
commit;
