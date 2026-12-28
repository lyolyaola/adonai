-- откат 20261231_cash_z_notes.sql: пояснений из один-эс в «Комментарии» больше нет, касса работает как прежде
drop function if exists public.cash_notes(jsonb);
drop function if exists app_private.cash_notes_fn(jsonb);
drop function if exists app_private.cash_note_same(text, text);
drop function if exists app_private.cash_note_key(text);
notify pgrst, 'reload schema';
