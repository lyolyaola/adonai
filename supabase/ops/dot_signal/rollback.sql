update app_private.dot_signal_config set enabled=false where singleton;
drop trigger if exists dot_signal_enqueue on public.chat_msgs;
-- Preserve all queued messages, idempotent reply ledger, history and original private bridge.
