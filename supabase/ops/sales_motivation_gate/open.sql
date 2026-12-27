-- Открыть «Мотивацию продаж» людям по их правам. ТОЛЬКО по слову Оли и после проверки Дота. Прав никому не добавляет.
create or replace function app_private.sales_motivation_gate() returns boolean language sql stable security definer set search_path to '' as $$ select true $$;
