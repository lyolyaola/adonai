-- Полностью выдуманные данные: по одному известному сбою на каждый счётчик, рядом с именами, номерами, счетами и суммами, которых в ответе быть не должно.
begin;
set session_replication_role = replica;
create temp table d as select (now() at time zone 'Europe/Kyiv')::date - 1 y;
update public.bank_companies set active = false;
insert into public.bank_companies(id, tax_id, name, active, token_secret_name, token_status, history_from) select ('00000000-0000-0000-0000-0000000e000' || n)::uuid, repeat((n + 2)::text, 8), nm, true, 'ТАЄМНИЙ_ТОКЕН_' || n, st, y - 4
  from d, (values (1, 'ТОВ ТАЄМНА ФІРМА', 'работает'), (2, 'ФОП Таємненко Т.Т.', 'нужен новый токен')) v(n, nm, st);
insert into public.bank_connections(id, name, provider, owner_tax_id, account, token_secret_name, company_id) select ('00000000-0000-0000-0000-0000000e010' || n)::uuid, 'Рахунок ТАЄМНИЙ', 'privatbank', '33333333', 'UA00000000000000000000000' || (7770 + n), 't', ('00000000-0000-0000-0000-0000000e000' || o)::uuid
  from (values (1, 1), (2, 1), (3, 2)) v(n, o);
-- счёт 1: всё есть; счёт 2: нет выписки за 2 дня и остатков за 1 день; счёт 3: остатков нет совсем, загрузка исчерпала попытки
insert into public.bank_import_runs(id, connection_id, endpoint, status, period_start, period_end, pages_completed, records_received, started_at, completed_at, attempts, error_code, error_detail, last_attempt_at) select gen_random_uuid(), ('00000000-0000-0000-0000-0000000e010' || n)::uuid, 'transactions', st, y - a, y - b, 1, 1, now() - age, case when st = 'complete' then now() - interval '20 min' end, 1, er, case when er is not null then 'ТАЄМНА ПОМИЛКА 5555.55' end, now() - interval '1 hour'
  from d, (values (1, 'complete', 4, 0, interval '1 hour', null), (2, 'complete', 4, 2, interval '1 hour', null), (3, 'complete', 4, 0, interval '1 hour', null), (3, 'exhausted', 0, 0, interval '3 days', 'http_500')) v(n, st, a, b, age, er);
insert into public.bank_balances(id, connection_id, account, currency, period_start, period_end, payload) select gen_random_uuid(), c.id, c.account, 'UAH', y - k, y - k, jsonb_build_object('acc', c.account, 'currency', 'UAH', 'balanceIn', '4444.44', 'balanceOut', '4444.44', 'is_final_bal', case when right(c.account, 1) = '1' and k = 0 then 'false' else 'true' end)
  from d, public.bank_connections c, generate_series(0, 4) k where right(c.account, 4) in ('7771', '7772') and not (right(c.account, 1) = '2' and k = 3);
insert into bank_private.sync_state(id, last_finished_at) values (1, now() - interval '10 min') on conflict (id) do update set last_finished_at = excluded.last_finished_at;
insert into app_private.ledger_checks select now() - interval '2 hours', y, ('00000000-0000-0000-0000-0000000e000' || o)::uuid, ('00000000-0000-0000-0000-0000000e010' || n)::uuid, 1, df, 1, 0, g, 0, un, false, false from d, (values (1, 1, 0, 0, 0), (2, 1, 2, 1, 3)) v(n, o, df, g, un);
insert into app_private.ledger_checks select now() - interval '2 days', y, '00000000-0000-0000-0000-0000000e0001', '00000000-0000-0000-0000-0000000e0101', 1, 99, 0, 0, 0, 0, 0, true, true from d; -- прошлый запуск не считается
-- один-эс и касса
insert into public.exchange_1c_log(at, kind, mode, filename, ok, note) values (now() - interval '1 hour', 'catalog', 'json', 'ТАЄМНИЙ.json', true, 'x'), (now() - interval '2 hours', 'catalog', 'json', 'x', false, 'ТАЄМНА ПОМИЛКА'), (now() - interval '3 days', 'catalog', 'json', 'x', false, 'давно');
insert into app_private.onec_cash_desks(kassa_1c, desk_id, from_date) values ('Справочник.Кассы:E1', '00000000-0000-0000-0000-00000000d001', current_date - 30);
insert into public.onec_raw(meta, id, kind, doc_at, removed, at, data) select 'Документ.' || m, i, 'doc', y + time '12:00', rm, now() - age, jsonb_build_object('Номер', 'ТАЄМНИЙ-777', 'Касса', 'Справочник.Кассы:E1', 'СуммаДокумента', s, 'Комментарий', 'ТАЄМНЕ ПРИЗНАЧЕННЯ')
  from d, (values ('РеализацияТоваровУслуг', 'e1', false, interval '3 hours', '3333.33'), ('ПриходныйКассовыйОрдер', 'e2', false, interval '3 hours', '2222.22'), ('РасходныйКассовыйОрдер', 'e3', false, interval '5 hours', '2222.22'),
    ('ПриходныйКассовыйОрдер', 'e4', false, interval '10 min', '2222.22'), ('ПриходныйКассовыйОрдер', 'e5', true, interval '5 hours', '2222.22'), ('ПриходныйКассовыйОрдер', 'e6', false, interval '5 hours', ''), ('ПриходныйКассовыйОрдер', 'e7', false, interval '5 hours', '2222.22')) v(m, i, rm, age, s);
insert into public.cash_ops(id, desk_id, op_at, direction, kind, amount, counterparty_name, purpose, doc_no, onec_id, pair_id, cancelled_at) overriding system value values
 (9901, '00000000-0000-0000-0000-00000000d001', now(), 'in', 'retail', 2222.22, 'Таємненко', 'ТАЄМНЕ', 99001, 'e7', null, null),
 (9902, '00000000-0000-0000-0000-00000000d001', now(), 'out', 'to_desk', 2222.22, null, '', 99002, null, 9903, null),
 (9903, '00000000-0000-0000-0000-00000000d002', now(), 'in', 'from_desk', 2222.22, null, '', 99003, null, 9902, now());
-- молоко, сверки, копия, безопасность, задачи
insert into app_private.milk_check(key, partner_name, day, kind, sig, status, c_sum) select 'k' || row_number() over (), 'Ферма ТАЄМНА', y, k, 's', s, 6666.66 from d, (values ('вес', 'open'), ('цена', 'open'), ('цена', 'open'), ('нет в один-эс', 'open'), ('неполные данные', 'open'), ('вес', 'ok')) v(k, s);
insert into app_private.milk_check_state(id, ran_at, onec_docs, onec_last_at, onec_last_day, src_rows, src_last_day, entry_rows, entry_last_day, incomplete) select 1, now() - interval '20 min', 5, now(), y, 5, y, 0, null, 1 from d
  on conflict (id) do update set ran_at = excluded.ran_at, onec_docs = 5, onec_last_at = excluded.onec_last_at, onec_last_day = excluded.onec_last_day, src_rows = 5, src_last_day = excluded.src_last_day, incomplete = 1;
insert into public.recon_items(id, kind, contract, partner_1c, cp_name, contract_name, org_name, period_from, period_to, opening, debit, credit, closing, rows, status, onec_act) select 9900 + n, '1c', 'c' || n, 'P1', 'Клієнт ТАЄМНИЙ', 'Договір ТАЄМНИЙ', 'ТОВ ТАЄМНА ФІРМА', y - 30, y, 1111.11, 0, 0, 1111.11, '[]', s, 'a' || n from d, (values (1, 'diff'), (2, 'new'), (3, 'ok')) v(n, s);
insert into public.audit_log(at, section, action, row_id, new_data, note) values (now() - interval '1 day 8 hours', 'backup', 'backup', '1:1', '{"status":"ok","rows":777777,"db_mb":888}', null),
 (now() - interval '8 hours', 'backup', 'backup', '2:1', '{"status":"error","failed_step":"check","problems":["ТАЄМНА ПОМИЛКА","друга"],"tag":"d-2026-01-01_0101"}', 'error');
insert into app_private.sec_checks(id, at, ok, items) overriding system value values (9900, now() - interval '7 hours', false, '[{"k":"rls","ok":true,"note":"x"},{"k":"anon_fn","ok":false,"note":"доступны без входа: ТАЄМНА"},{"k":"github","ok":null,"note":"GitHub не ответил"},{"k":"bosses","ok":true,"note":"Таємненко (владелец)"}]');
insert into app_private.sec_alerts(id, at, kind, level, title, body, push_tries) overriding system value values (9901, now(), 'login_country', 'red', 'Вход из другой страны: Таємненко', '10.9.8.7', 0), (9902, now(), 'x', 'yellow', 'Таємненко', '', 0);
delete from cron.job;
insert into cron.job(jobid, schedule, command, nodename, nodeport, database, username, active, jobname) values (9901, '0 0 1 1 *', 'select ''ТАЄМНА КОМАНДА''', '', 5432, current_database(), 'postgres', true, 'adonai-bank-sync'), (9902, '0 0 1 1 *', 'x', '', 5432, current_database(), 'postgres', false, 'adonai-settle'), (9903, '0 0 1 1 *', 'x', '', 5432, current_database(), 'postgres', true, 'adonai-milk-check');
insert into cron.job_run_details(jobid, runid, database, username, command, status, return_message, start_time, end_time) values (9901, 990001, current_database(), 'postgres', 'x', 'failed', 'ТАЄМНА ПОМИЛКА 7777.77', now() - interval '1 hour', now()), (9901, 990002, current_database(), 'postgres', 'x', 'succeeded', '', now(), now());
commit;
