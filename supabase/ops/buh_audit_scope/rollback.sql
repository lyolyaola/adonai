-- Откат 20261227160000_buh_audit_scope.sql: сначала сайт и функция dps-ecabinet, потом это.
-- Функции возвращаются точно такими, как стояли до миграции: в рабочей базе это версии с защитой Дота «только владелец». Данные не трогает.
do $$ declare d text; begin
  for d in select def from app_private.fn_snapshot where tag = 'buh_audit_scope_20261227' loop execute d; end loop;
end $$;
drop function if exists public.dps_ecabinet_access();
drop function if exists app_private.buh_partners_ok();
drop function if exists app_private.buh_audit_gate();
drop function if exists app_private.dps_vat_flag(text);
delete from app_private.fn_snapshot where tag = 'buh_audit_scope_20261227';
notify pgrst, 'reload schema';
