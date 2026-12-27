-- Откат 20261227160000_buh_audit_scope.sql: сначала сайт и функция dps-ecabinet, потом это.
-- ВНИМАНИЕ: возвращает прежнее поведение, при котором аудит видит все организации. Данные не трогает.
do $$ declare d text; begin
  for d in select def from app_private.fn_snapshot where tag = 'buh_audit_scope_20261227' loop execute d; end loop;
end $$;
drop function if exists public.dps_ecabinet_can();
drop function if exists app_private.dps_vat_flag(text);
delete from app_private.fn_snapshot where tag = 'buh_audit_scope_20261227';
notify pgrst, 'reload schema';
