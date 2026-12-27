-- Закрыть «Мотивацию продаж» для всех, кроме владельца (так ставит и миграция 20261227170000).
create or replace function app_private.sales_motivation_gate() returns boolean language sql stable security definer set search_path to '' as $$ select app_private.is_owner() $$;
