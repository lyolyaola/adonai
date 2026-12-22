-- ТОЛЬКО ДЛЯ ТЕСТОВОЙ КОПИИ (после 00_branch_base, миграции 20261222_bank_account_errors и 01_branch_mock).
-- Токен-пустышка, счета выдуманные, банк не вызывается.
select vault.create_secret('TEST-NOT-A-TOKEN','test_A'), vault.create_secret('TEST-NOT-A-TOKEN','test_B');
insert into public.bank_companies(id,tax_id,name,token_secret_name,history_from,token_status) values
 ('aaaaaaaa-0000-0000-0000-000000000001','10000001','Тест А (токен рабочий)','test_A',current_date-3,'работает'),
 ('bbbbbbbb-0000-0000-0000-000000000002','10000002','Тест Б (токен плохой)','test_B',current_date-3,'работает');
insert into public.bank_connections(id,name,owner_tax_id,account,token_secret_name,company_id) values
 ('a1000000-0000-0000-0000-000000000001','А счёт 403','10000001','UA000000000000000000000000001','test_A','aaaaaaaa-0000-0000-0000-000000000001'),
 ('a2000000-0000-0000-0000-000000000002','А счёт ок','10000001','UA000000000000000000000000002','test_A','aaaaaaaa-0000-0000-0000-000000000001'),
 ('a3000000-0000-0000-0000-000000000003','А счёт 501','10000001','UA000000000000000000000000003','test_A','aaaaaaaa-0000-0000-0000-000000000001'),
 ('b1000000-0000-0000-0000-000000000001','Б счёт 403','10000002','UA000000000000000000000000004','test_B','bbbbbbbb-0000-0000-0000-000000000002');
insert into public.bank_import_runs(id,connection_id,period_start,period_end,endpoint) values
 ('11111111-0000-0000-0000-000000000001','a1000000-0000-0000-0000-000000000001',current_date-1,current_date-1,'transactions'),
 ('11111111-0000-0000-0000-000000000002','a2000000-0000-0000-0000-000000000002',current_date-1,current_date-1,'transactions'),
 ('11111111-0000-0000-0000-000000000003','a3000000-0000-0000-0000-000000000003',current_date-1,current_date-1,'transactions'),
 ('11111111-0000-0000-0000-000000000004','b1000000-0000-0000-0000-000000000001',current_date-1,current_date-1,'transactions');

-- 1. Токен рабочий: 403 на одном счёте, 200 на другом, 501 на третьем.
insert into bank_private.mock_bank(url_like,status,content) values
 ('%transactions?acc=UA000000000000000000000000001%',403,'{"status":"ERROR","code":"403","message":"Forbidden for account UA000000000000000000000000001 id 1234567890 key abcdefghijklmnopqrstuvwxyz0123"}'),
 ('%transactions?acc=UA000000000000000000000000002%',200,'{"status":"SUCCESS","exist_next_page":false,"transactions":[{"AUT_MY_ACC":"UA000000000000000000000000002","REF":"R1","REFN":"1","CCY":"UAH","TRANTYPE":"C","SUM":"100.00"}]}'),
 ('%transactions?acc=UA000000000000000000000000003%',501,'<html>Not Implemented</html>'),
 ('%statements/balance?startDate=%',200,'{"status":"SUCCESS","exist_next_page":false,"balances":[]}');
select bank_private.import_page('11111111-0000-0000-0000-000000000001'); -- ожидается token=ok
select bank_private.import_page('11111111-0000-0000-0000-000000000002'); -- ожидается complete
select bank_private.import_page('11111111-0000-0000-0000-000000000003'); -- ожидается BANK_HTTP_501

-- 2. Токен плохой: 403 на счёте и 403 на проверке токена.
update bank_private.mock_bank set status=403, content='{"status":"ERROR","message":"token invalid"}' where url_like like '%balance%';
insert into bank_private.mock_bank(url_like,status,content) values ('%transactions?acc=UA000000000000000000000000004%',403,'{"status":"ERROR","message":"Forbidden"}');
select bank_private.import_page('11111111-0000-0000-0000-000000000004'); -- ожидается token=bad

-- 3. Повторы: берётся только прогон со сроком повтора; не берутся будущий срок, заблокированная организация, 5 попыток.
update bank_private.mock_bank set status=200, content='{"status":"SUCCESS","exist_next_page":false,"balances":[]}' where url_like like '%balance%';
update public.bank_companies set last_planned_at = now(), last_planned_on = current_date where tax_id in ('10000001','10000002');
update public.bank_import_runs set next_try_at = now() - interval '1 minute' where id='11111111-0000-0000-0000-000000000001';
insert into public.bank_import_runs(id,connection_id,period_start,period_end,endpoint,status,attempts,last_attempt_at,next_try_at) values
 ('11111111-0000-0000-0000-000000000005','a2000000-0000-0000-0000-000000000002',current_date-2,current_date-2,'transactions','failed',5,now()-interval '1 day',now()-interval '1 hour');
select bank_private.sync_worker(20); -- ожидается pages=1

-- 4. Итоги (отдельным запросом: в одном запросе с sync_worker изменения не видны).
select co.name, co.token_status from public.bank_companies co order by 1;
select bc.name, r.status, r.attempts, r.error_code, r.error_detail, round(extract(epoch from r.next_try_at - r.last_attempt_at)/60) delay_min
  from public.bank_import_runs r join public.bank_connections bc on bc.id = r.connection_id order by r.id;
select * from bank_private.coverage_check();
