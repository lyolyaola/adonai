-- Disable new wake behavior without touching the message backlog or the existing Dot bridge.
update app_private.dot_wake_config set enabled=false where singleton;
drop trigger if exists dot_wake_enqueue on public.chat_msgs;
