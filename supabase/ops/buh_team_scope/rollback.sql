-- Возврат buh_audit_team_get и buh_audit_mail_preview, как до 20261228120000_buh_team_scope. Данных не касается.
-- После возврата список бухгалтеров, организаций и настройки почты снова видит каждый с просмотром бухгалтерии.
begin;
do $$ declare r record; begin
  if not exists (select 1 from app_private.fn_snapshot where tag = 'buh_team_scope_20261228') then raise exception 'нет снимка'; end if;
  for r in select def from app_private.fn_snapshot where tag = 'buh_team_scope_20261228' loop execute r.def; end loop;
end $$;
delete from app_private.fn_snapshot where tag = 'buh_team_scope_20261228';
notify pgrst, 'reload schema';
commit;
