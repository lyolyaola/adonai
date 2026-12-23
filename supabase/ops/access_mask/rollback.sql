-- Откат маски номеров (20261223_access_0_mask_acc.sql). Порядок: молоко → права → этот файл. Откат прав их уже убирает; здесь — на случай, если права не ставились.
drop function if exists app_private.mask_acc_json(jsonb);
drop function if exists app_private.mask_acc_label(text);
drop function if exists app_private.mask_acc_text(text);
