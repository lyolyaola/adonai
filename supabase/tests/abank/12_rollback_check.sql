\set ON_ERROR_STOP 1
do $$ begin
  assert (select count(*) from cron.job where jobname like 'adonai-abank%') = 0, 'R1 расписание снято';
  assert not exists (select 1 from bank_private.abank_tokens where not disabled), 'R2 всё выключено';
  assert public.abank_job()->'tokens' = '[]'::jsonb, 'R3 функция ничего не получит';
  assert (select count(*) from public.bank_transactions) = (select tx from before), 'R4 операции на месте';
  assert (select count(*) from bank_private.abank_rejects) = (select rj from before), 'R5 карантин на месте';
  assert (select count(*) from public.test_linked) = (select linked from before), 'R6 связанные записи на месте';
  assert md5(pg_get_functiondef('bank_private.sync_worker(integer)'::regprocedure)) = (select sw from before), 'R7 Приват не тронут';
  assert (public.abank_link_config('45672673')->>'disabled')::boolean, 'R8 кнопка токена тоже выключена';
  raise notice 'R ok';
end $$;
