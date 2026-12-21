-- После нескольких вызовов в одном соединении PL/pgSQL переходит на «общий» план, где список кодов считается крошечным,
-- и проверка 44 тыс. заказов снова идёт перебором (21.12, 23:18 Киев; воспроизведено и проверено). Всегда планируем под настоящий список.
alter function app_private.exchange_1c_apply_raw(jsonb) set plan_cache_mode = force_custom_plan;
-- Приём из один-эс идёт от имени service_role (только сервер). 8 секунд мало для итоговых проверок по году документов.
alter role service_role set statement_timeout = '120s';
notify pgrst, 'reload config';
notify pgrst, 'reload schema';
