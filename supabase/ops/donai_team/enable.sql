-- Включить: Donai готовит черновики и читает ответы. Людям без нажатия владельца ничего не уходит (кроме вечернего вопроса тем, кому владелец его включил).
update app_private.donai_team_cfg set enabled = true, docs = true where id = 1;
select cron.schedule('adonai-donai-team', '*/5 * * * *', $$set statement_timeout = '60s'; select app_private.donai_team_tick()$$);
select cron.schedule('adonai-donai-team-mail', '2-59/5 * * * *', $$set statement_timeout = '20s'; select app_private.donai_team_mail_tick()$$);
-- Выключить сразу: update app_private.donai_team_cfg set enabled = false where id = 1;
