-- ТОЛЬКО ДЛЯ ТЕСТОВОЙ КОПИИ: полное удаление объектов А-Банка. В рабочей базе не применять (там — 09_rollback.sql, без удаления).
do $$ begin
  if exists (select 1 from public.bank_transactions t join public.bank_connections c on c.id = t.connection_id where c.provider = 'abank') then
    raise exception 'есть операции А-Банка: удаление запрещено, используйте 09_rollback.sql';
  end if;
end $$;
delete from bank_private.abank_rejects; delete from bank_private.abank_balances; delete from bank_private.abank_runs;
delete from public.bank_connections where provider = 'abank';
drop function if exists public.abank_status(), public.abank_coverage(), public.abank_period_status(date,date), public.abank_token_check(text,jsonb),
  bank_private.abank_day_status(uuid,date), bank_private.abank_last_run(uuid,date), bank_private.abank_accounts_state(text,jsonb), bank_private.abank_need(int,text),
  app_private.abank_can_read(), public.abank_scope_set(text,text,date,date), public.abank_owner_ok(),
  public.abank_lease_take(uuid,int), public.abank_lease_free(uuid), public.abank_cron_ok(text),
  public.abank_log_error(text,uuid,text,text,date,date), public.abank_save_payments(uuid,date,date,jsonb,boolean),
  public.abank_save_accounts(text,jsonb), public.abank_promote_token(text,uuid,jsonb), public.abank_store_token(text,text),
  public.abank_link_config(text), public.abank_job(text), bank_private.abank_code_keep(text), bank_private.abank_code(text), bank_private.abank_tx_at(text);
drop table if exists bank_private.abank_switch, bank_private.abank_lease, bank_private.abank_balances, bank_private.abank_flags, bank_private.abank_rejects,
  bank_private.abank_runs, bank_private.abank_codes, bank_private.abank_tokens, bank_private.abank_allowed;
alter table public.bank_connections drop constraint bank_connections_provider_check;
alter table public.bank_connections add constraint bank_connections_provider_check check (provider = 'privatbank');
do $$ declare d text; begin
  d := pg_get_functiondef('bank_private.plan_company(uuid)'::regprocedure);
  execute replace(d, 'where company_id = p_company and provider = ''privatbank'' loop', 'where company_id = p_company loop');
  d := pg_get_functiondef('bank_private.sync_worker(integer)'::regprocedure);
  execute replace(d, 'where bc.company_id = comp.id and bc.provider = ''privatbank'')', 'where bc.company_id = comp.id)');
  d := pg_get_functiondef('bank_private.coverage_check()'::regprocedure);
  execute replace(d, E'where co.active and bc.provider = ''privatbank''),', E'where co.active),');
end $$;
