-- Открыть «Аудит бухгалтерии» и кабинет ДПС людям по их правам и организациям. ТОЛЬКО по слову Оли и после проверки Дота.
-- Прав никому не добавляет: каждый увидит своё, у кого прав нет, тому раздел по-прежнему закрыт. Вернуть «только владелец»: close.sql.
create or replace function app_private.buh_audit_gate() returns boolean language sql stable security definer set search_path to '' as $$ select true $$;
