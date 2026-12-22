-- Откат: вернуть функции банка в точности как до выката (из app_private.bank_fix_backup).
-- Загруженные операции и остатки не трогаются. Выполнять одной транзакцией (begin … commit).
-- На время отката загрузчик не работает: та же блокировка, что у scheduled_sync, sync_worker, recheck_balance, refresh_run.
set local lock_timeout = '60s';
select pg_advisory_xact_lock(hashtextextended('adonai-bank-worker', 0));
do $$
declare r record;
begin
  if not exists (select 1 from app_private.bank_fix_backup) then raise exception 'Нет сохранённых определений — откат невозможен'; end if;
  -- сначала новые функции (их не было до выката)
  for r in select sig from app_private.bank_fix_backup where def is null loop
    execute 'drop function if exists ' || r.sig;
  end loop;
  -- затем прежние определения
  for r in select def from app_private.bank_fix_backup where def is not null loop
    execute r.def;
  end loop;
end $$;
update public.bank_import_runs set status = 'failed' where status = 'exhausted';
alter table public.bank_import_runs drop constraint if exists bank_import_runs_status_check;
do $$ declare d text; begin
  select def into d from app_private.bank_fix_backup_constraint where name = 'bank_import_runs_status_check';
  execute 'alter table public.bank_import_runs add constraint bank_import_runs_status_check ' || coalesce(d, $c$check (status = any (array['running','failed','complete']))$c$);
end $$;
alter table public.bank_import_runs drop column if exists error_detail, drop column if exists next_try_at;
alter table public.bank_connections drop column if exists last_error, drop column if exists last_error_at, drop column if exists last_ok_at;
do $$ declare r record; begin
  for r in select tbl, name, def from app_private.bank_fix_backup_trigger loop
    execute format('drop trigger if exists %I on %s', r.name, r.tbl);
    execute r.def;
  end loop;
end $$;
alter table public.bank_companies drop column if exists discover_attempts, drop column if exists discover_next_at, drop column if exists discover_error_since;
drop table if exists bank_private.token_bad_messages;
