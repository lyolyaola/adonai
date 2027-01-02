-- Откат связи личного чата с Telegram: бот снова только шлёт сообщения Donai. В одной транзакции выполнить этот файл и следом supabase/migrations/20270102090000_tg.sql
-- (он возвращает прежние tg_next, tg_result, tg_tick, tg_chat, tg_my, tg_srv), потом выложить прежнюю функцию tg (v324). Сообщения, уже вставшие в чат, остаются.
-- Полный откат Telegram: сначала это, потом ops/tg/rollback.sql.
drop trigger if exists tg_chat_new on public.chat_msgs;
drop function if exists app_private.tg_chat_new(); drop function if exists app_private.tg_take(jsonb); drop function if exists app_private.tg_pick(jsonb); drop function if exists app_private.tg_post(uuid, bigint, text, bigint, bigint);
drop function if exists app_private.tg_room_name(uuid, bigint); drop function if exists app_private.tg_room(uuid, bigint); drop function if exists app_private.tg_allowed(uuid);
drop function if exists app_private.tg_result(bigint, text, int, timestamptz, bigint, bigint);
drop table if exists app_private.tg_in, app_private.tg_map, app_private.tg_chat_out;
