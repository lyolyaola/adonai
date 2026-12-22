set session_replication_role = replica;
-- после fill_users.sql для сравнения: убрать записи журнала о самом переносе (в старой базе их нет)
delete from public.audit_log where tbl in ('user_access', 'user_scope');
