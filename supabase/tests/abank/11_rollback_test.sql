-- Откат 09_rollback.sql (выключение) не удаляет данных и останавливает всё, в т.ч. ТОВ без токена.
\set ON_ERROR_STOP 1
create table if not exists public.test_linked(id serial, tx uuid references public.bank_transactions(id));  -- «связанная проводка»
insert into public.test_linked(tx) select id from public.bank_transactions limit 1;
select cron.schedule('adonai-abank-sync', '4 * * * *', 'select 1');
update bank_private.abank_allowed set enabled = true;   -- обе ТОВ включены, у второй токена нет
create temp table before as select (select count(*) from public.bank_transactions) tx, (select count(*) from bank_private.abank_rejects) rj,
  (select count(*) from bank_private.abank_runs) runs, (select count(*) from public.test_linked) linked,
  (select md5(pg_get_functiondef('bank_private.sync_worker(integer)'::regprocedure))) sw,
  (select id from public.bank_connections where provider = 'abank') conn;
