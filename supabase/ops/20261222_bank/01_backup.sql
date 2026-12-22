-- Шаг 1 выката (до миграции): сохранить текущие определения всех функций, которые меняет миграция.
-- Функций, которых ещё нет, сохраняются с def = null: при откате они удаляются.
create table if not exists app_private.bank_fix_backup (sig text primary key, def text, saved_at timestamptz not null default now());
revoke all on app_private.bank_fix_backup from public, anon, authenticated;
insert into app_private.bank_fix_backup(sig, def)
select s.sig, case when to_regprocedure(s.sig) is not null then pg_get_functiondef(to_regprocedure(s.sig)) end
  from unnest(array['bank_private.bank_get(text,text)','bank_private.is_token_error(integer,text)','bank_private.error_text(text)','bank_private.retry_delay(integer)','bank_private.token_check(uuid)','bank_private.import_page(uuid)','bank_private.run_due(public.bank_import_runs,timestamp with time zone)','bank_private.discover_due(public.bank_companies,timestamp with time zone)','bank_private.sync_worker(integer)','bank_private.discover_accounts(uuid)','bank_private.plan_company(uuid)','bank_private.sync_companies()','bank_private.has_backlog(timestamp with time zone)','bank_private.sync_reason(timestamp without time zone,boolean)','bank_private.scheduled_sync()','bank_private.retry_exhausted(uuid,uuid)','bank_private.coverage_check()']) s(sig)
on conflict (sig) do nothing;
create table if not exists app_private.bank_fix_backup_constraint (name text primary key, def text);
insert into app_private.bank_fix_backup_constraint
select conname, pg_get_constraintdef(oid) from pg_constraint
 where conrelid = 'public.bank_import_runs'::regclass and conname = 'bank_import_runs_status_check'
on conflict do nothing;
create table if not exists app_private.bank_fix_backup_trigger (tbl text, name text, def text, primary key (tbl, name));
insert into app_private.bank_fix_backup_trigger
select tgrelid::regclass::text, tgname, pg_get_triggerdef(oid) from pg_trigger
 where not tgisinternal and tgname = 'audit_row' and tgrelid in ('public.bank_companies'::regclass, 'public.bank_connections'::regclass)
on conflict do nothing;
revoke all on app_private.bank_fix_backup_constraint, app_private.bank_fix_backup_trigger from public, anon, authenticated;
