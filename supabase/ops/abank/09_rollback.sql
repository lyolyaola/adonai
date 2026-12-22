-- Откат загрузки А-Банка одной транзакцией. Операции А-Банка удаляются из журнала банка.
begin;
delete from public.bank_transactions t using public.bank_connections c where c.id = t.connection_id and c.provider = 'abank';
delete from bank_private.abank_runs;
delete from public.bank_connections where provider = 'abank';
drop function if exists public.abank_status(), public.abank_job(text), public.abank_link_config(text), public.abank_store_token(text,text),
  public.abank_save_accounts(text,jsonb), public.abank_save_payments(uuid,date,date,jsonb),
  public.abank_log_error(text,uuid,text,text,date,date), public.abank_cron_ok(text), bank_private.abank_code(text);
drop table if exists bank_private.abank_runs, bank_private.abank_tokens;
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
-- Токены А-Банка в Vault (abank_token_*) не удаляются: это решает Оля.
commit;
