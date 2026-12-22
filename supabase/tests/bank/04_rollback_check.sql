-- После 09_rollback.sql: всё как до выката. Любое расхождение — ошибка «ПРОВАЛ».
\set ON_ERROR_STOP 1
create or replace function pg_temp.ok(c boolean, m text) returns void language plpgsql as $$
begin if c is not true then raise exception 'ПРОВАЛ: %', m; end if; raise notice 'ок: %', m; end $$;
select pg_temp.ok(not exists (select 1 from app_private.bank_fix_backup b
   where b.def is not null and (to_regprocedure(b.sig) is null or pg_get_functiondef(to_regprocedure(b.sig)) <> b.def)), 'прежние функции восстановлены слово в слово');
select pg_temp.ok(not exists (select 1 from app_private.bank_fix_backup b where b.def is null and to_regprocedure(b.sig) is not null), 'новые функции удалены');
select pg_temp.ok((select pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.bank_import_runs'::regclass and conname = 'bank_import_runs_status_check')
   = (select def from app_private.bank_fix_backup_constraint where name = 'bank_import_runs_status_check'), 'проверка статусов прогонов как была');
select pg_temp.ok(not exists (select 1 from information_schema.columns where table_schema = 'public'
   and (table_name, column_name) in (('bank_import_runs','error_detail'),('bank_import_runs','next_try_at'),('bank_connections','last_error'),
     ('bank_connections','last_error_at'),('bank_connections','last_ok_at'),('bank_companies','discover_attempts'),('bank_companies','discover_next_at'),
     ('bank_companies','discover_error_since'))), 'новые столбцы убраны');
select pg_temp.ok(not exists (select 1 from app_private.bank_fix_backup_trigger b
   where (select pg_get_triggerdef(t.oid) from pg_trigger t where t.tgrelid = b.tbl::regclass and t.tgname = b.name) is distinct from b.def), 'триггеры журнала как были');
select pg_temp.ok(to_regclass('bank_private.token_bad_messages') is null, 'список сообщений убран');
select pg_temp.ok((select count(*) from public.bank_transactions) > 0, 'загруженные операции на месте');
select 'ОТКАТ ПРОВЕРЕН' result;
