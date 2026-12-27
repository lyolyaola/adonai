-- Откат 20261227030000_login_marks.sql. Сначала вернуть сайт. Входы и права не меняются; записи о пометках остаются в app_private.sec_marks.
do $$ declare d text; begin for d in select def from app_private.fn_snapshot where tag = 'login_marks_20261227' loop execute d; end loop; end $$;
drop function if exists app_private.sec_mark_claude(uuid, text, timestamptz), app_private.sec_mark_task(uuid);
delete from app_private.fn_snapshot where tag = 'login_marks_20261227';
