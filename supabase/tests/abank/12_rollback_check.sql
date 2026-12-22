\set ON_ERROR_STOP 1
create or replace function pg_temp.err(p text) returns text language plpgsql as $$
begin execute p; return 'no error'; exception when others then return sqlerrm; end $$;
do $$ declare c uuid := (select conn from before); d date := (now() at time zone 'Europe/Kyiv')::date - 10; runs0 bigint; begin
  assert (select stage from bank_private.abank_switch) = 0, 'R1 общий выключатель';
  assert (select count(*) from cron.job where jobname like 'adonai-abank%') = 0, 'R2 расписание снято';
  assert public.abank_job()->'tokens' = '[]'::jsonb, 'R3 функция ничего не получит';
  assert (public.abank_link_config('45672673')->>'disabled')::boolean and (public.abank_link_config('45446849')->>'disabled')::boolean, 'R4 токен не выдаётся, и ТОВ без токена тоже';
  -- «начатая раньше загрузка» продолжает звать функции — ничего не меняется
  runs0 := (select count(*) from bank_private.abank_runs);
  assert pg_temp.err(format('select public.abank_save_payments(%L, %L, %L, %L)', c, d, d, jsonb_build_array(jsonb_build_object('payment_ref','R123','date',d,'amount',123,'currency',980,
     'process_flag','3','credit',jsonb_build_object('iban','UA'||repeat('2',27)),'debit',jsonb_build_object('iban','UA'||repeat('9',27))))::text)) = 'abank_off', 'R5 операция 123 грн не записана';
  assert pg_temp.err($q$select public.abank_save_accounts('45672673', '[]'::jsonb)$q$) = 'abank_off', 'R6 счета не пишутся';
  assert pg_temp.err($q$select public.abank_store_token('45446849', 'tok-late-1')$q$) = 'abank_off', 'R7 токен второй ТОВ не сохраняется';
  assert pg_temp.err($q$select public.abank_store_token('45672673', 'tok-late-2')$q$) = 'abank_off', 'R8 новый токен первой ТОВ не сохраняется';
  assert pg_temp.err($q$select public.abank_promote_token('45672673', gen_random_uuid(), '[]'::jsonb)$q$) = 'abank_off', 'R9 замена не идёт';
  assert pg_temp.err($q$select public.abank_token_check('45672673', '[]'::jsonb)$q$) = 'abank_off', 'R10 проверка не пишет';
  perform public.abank_log_error('45672673', null, 'accounts', 'network');
  assert (select count(*) from bank_private.abank_runs) = runs0, 'R11 даже журнал ошибок не пишется';
  assert (select count(*) from public.bank_transactions) = (select tx from before), 'R12 операции на месте, новых нет';
  assert (select count(*) from bank_private.abank_rejects) = (select rj from before), 'R13 карантин на месте';
  assert (select count(*) from public.test_linked) = (select linked from before), 'R14 связанные записи на месте';
  assert md5(pg_get_functiondef('bank_private.sync_worker(integer)'::regprocedure)) = (select sw from before), 'R15 Приват не тронут';
  assert not exists (select 1 from vault.secrets where name in ('abank_token_45446849','abank_token_new_45446849') and secret like 'tok-late%'), 'R16 поздних токенов нет';
  raise notice 'R ok';
end $$;
