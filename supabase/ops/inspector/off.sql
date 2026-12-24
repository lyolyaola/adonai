-- Немедленно отключить проверяющего (то же делает владелец кнопкой «Выключить» в «Безопасность → Проверка»). Повторять можно.
update app_private.inspector_key set revoked_at = now() where revoked_at is null;
delete from app_private.inspector_state where id = 1;
