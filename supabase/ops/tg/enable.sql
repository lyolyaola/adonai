-- Расписание доставки. Пока бот не подключён владельцем (Профиль → «Подключить бота») и никто не привязан, задание ничего не делает.
select cron.schedule('adonai-tg', '1-59/2 * * * *', $$set statement_timeout = '20s'; select app_private.tg_tick()$$);
-- Открыть подключение сотрудникам, только по слову Оли: update app_private.tg_cfg set everyone = true where id = 1;
-- Выключить сразу (очередь уйдёт письмами): update app_private.tg_cfg set enabled = false where id = 1;
