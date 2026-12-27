-- Закрыть «Аудит бухгалтерии» и кабинет ДПС для всех, кроме владельца (так ставит и миграция 20261227160000).
create or replace function app_private.buh_audit_gate() returns boolean language sql stable security definer set search_path to '' as $$ select app_private.is_owner() $$;
