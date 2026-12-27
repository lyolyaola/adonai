-- Убирает функции значков; выбранные значки и фото остаются в app_private.chat_room_face (удалять отдельно, по слову Оли).
drop function if exists public.chat_face_set(jsonb);
drop function if exists public.chat_faces(jsonb);
drop function if exists app_private.chat_face_can_edit(bigint);
