-- Полностью выдуманные люди и документы за 23.12.2026. Грузится после seed_stand.sql стенда. ТАЄМНИЙ/ТАЄМНЕ и 987654.32 не должны попасть ни в одно письмо.
begin;
set session_replication_role = replica;
create function pg_temp.u(x text) returns uuid language sql as $$ select ('00000000-0000-0000-0000-0000000000' || x)::uuid $$;
update auth.users set email_confirmed_at = '2026-12-01';
insert into auth.users(id, email, email_confirmed_at) select pg_temp.u(x), x || '@test.invalid', '2026-12-01' from unnest(array['e1','e2','e3','e4','e5','e6','e7','e8','e9','ea','eb']) x;
insert into public.persons(id, full_name) overriding system value values (901,'ТАЄМНИЙ Звільнений'),(902,'ТАЄМНИЙ Повернувся') on conflict do nothing;
insert into public.app_users(user_id, role, full_name, status, email, sections, is_director, lang, point_id, person_id) select pg_temp.u(u), 'member', 'ТАЄМНИЙ ' || n, s, u || '@test.invalid', '{}', d, l, p::uuid, pr from (values
 ('e1','Касир','active',false,'ru',null,null),('e2','Склад','active',false,'uk',null,null),('e3','Директор','active',true,'ru',null,null),('e4','Водій','active',false,'uk',null,null),
 ('e5','Продавець','active',false,'en','00000000-0000-0000-0000-00000000e001',null),('e6','Очікує','pending',false,'ru',null,null),('e7','Вимкнений','disabled',false,'ru',null,null),
 ('e8','Непідтверджений','active',false,'ru',null,null),('e9','Звільнений','active',false,'ru',null,901),('ea','Без прав','active',false,'ru',null,null),('eb','Торговий','active',false,'uk',null,902)) z(u, n, s, d, l, p, pr);
update public.app_users set role = null where user_id = pg_temp.u('e6');
update auth.users set email_confirmed_at = null where id = pg_temp.u('e8');
insert into public.employees(full_name, dept, fired_on, person_id) values ('ТАЄМНИЙ Звільнений','т','2026-12-20',901),('ТАЄМНИЙ Повернувся','т','2026-06-01',902),('ТАЄМНИЙ Повернувся','т',null,902);
insert into public.user_access(user_id, area, can_view, can_edit) select pg_temp.u(u), a, true, e from (values
 ('e1','cash.journal',true),('e1','cash.book',true),('e1','spend.own',true),('e2','doc.receipt',false),('e2','doc.receipt_ntt',false),('e2','doc.ret',false),('e4','fleet',true),('e5','sales.handover',true),('eb','sales.orders',true),
 ('e6','cash.journal',true),('e7','cash.journal',true),('e8','cash.journal',true),('e9','cash.journal',true)) z(u, a, e);
insert into public.user_access(user_id, area, can_view, can_edit) select pg_temp.u('e3'), a, true, false from unnest(array['bank.journal','bank.recon','cash.journal','cash.book','spend.all','sales.handover','sales.orders','doc.receipt','doc.sale','milk.docs','milk.check','fleet','acc.ledger']) a;
insert into public.user_scope(user_id, kind, ref) values
 (pg_temp.u('e1'),'company','00000000-0000-0000-0000-00000000c001'),(pg_temp.u('e1'),'desk','00000000-0000-0000-0000-00000000d001'),
 (pg_temp.u('e2'),'company','*'),(pg_temp.u('e2'),'warehouse','W1'),(pg_temp.u('e3'),'company','*'),(pg_temp.u('e3'),'desk','*'),(pg_temp.u('e3'),'warehouse','*'),
 (pg_temp.u('e4'),'company','*'),(pg_temp.u('eb'),'company','*'),(pg_temp.u('e6'),'desk','*'),(pg_temp.u('e7'),'desk','*'),(pg_temp.u('e8'),'desk','*'),(pg_temp.u('e9'),'desk','*');
-- организации: ТОВ и два ФОП (их названия — фамилии)
update public.bank_companies set name = case tax_id when '11111111' then 'ТОВ Приклад' else name end, token_status = 'работает', last_success_at = '2026-12-24 07:00+02', tax_group = null;
update public.bank_companies set tax_id = '2222222222', name = 'ФОП ТАЄМНИЙ Перший', tax_group = 2 where tax_id = '22222222';
insert into public.bank_companies(id, tax_id, name, active, token_secret_name, token_status, last_success_at, tax_group) values ('00000000-0000-0000-0000-00000000c003','3333333333','ФОП ТАЄМНИЙ Другий',true,'t3','работает','2026-12-23 15:00+02',2);
insert into public.tax_limits(year, grp, limit_uah) values (2026, 2, 1000000) on conflict (year, grp) do update set limit_uah = 1000000;
insert into public.bank_daily(day, owner_tax_id, account, currency, direction, internal_kind, income, expense, amount, n, refund, counterparty) values
 ('2026-12-23','11111111','T1','UAH','C',null,1,0,1,4,false,'ТАЄМНИЙ'),('2026-12-23','11111111','T1','UAH','C','self',1,0,1,9,false,'ТАЄМНИЙ'),
 ('2026-12-23','2222222222','T2','UAH','C',null,987654.32,0,987654.32,6,false,'ТАЄМНИЙ'),('2026-12-23','3333333333','T3','UAH','D',null,0,1,1,2,false,'ТАЄМНИЙ'),('2026-12-22','11111111','T1','UAH','C',null,1,0,1,50,false,'ТАЄМНИЙ');
insert into public.reconciliation_acts select (jsonb_populate_record(null::public.reconciliation_acts, jsonb_build_object('id', gen_random_uuid(), 'doc_number', 'Т-1', 'doc_date', '2026-12-01', 'mode', 'bank', 'company_code', '11111111', 'company_name', 'т', 'account', '', 'account_label', '',
  'counterparty_name', 'ТАЄМНИЙ', 'contract_name', '', 'currency', 'UAH', 'period_from', '2026-11-01', 'period_to', '2026-11-30', 'opening_our_kop', 0, 'opening_ext_kop', 0, 'our_rows', '[]'::jsonb, 'ext_rows', '[]'::jsonb, 'our_debit_kop', 0, 'our_credit_kop', 0, 'ext_debit_kop', 0,
  'ext_credit_kop', 0, 'closing_our_kop', 0, 'closing_ext_kop', 1, 'diff_kop', 1, 'matched_count', 0, 'mismatch_count', 1, 'agreed', false, 'agreed_by_name', '', 'file_name', '', 'signed_file_path', '', 'signed_file_name', '', 'comment', '', 'created_by', pg_temp.u('a1'), 'created_by_name', 'т', 'created_at', now(), 'updated_at', now()))).*;
insert into app_private.ledger_checks(run_at, day, company, accounts, diffs, pending, missing, gaps, duplicates, unposted, sync_issue, seq_issue) values ('2026-12-24 07:05+02','2026-12-23','00000000-0000-0000-0000-00000000c001',1,0,0,0,0,0,0,false,false);
-- касса: 3 прихода, 2 расхода, перемещение между двумя кассами (одна пара), отменённый ордер; чужая касса; вчерашняя граница суток
insert into public.cash_ops(id, desk_id, op_at, direction, kind, amount, company_id, purpose, cancelled_at, counterparty_name, pair_id, auto) overriding system value values
 (8001,'00000000-0000-0000-0000-00000000d001','2026-12-23 00:00+02','in','retail',987654.32,'00000000-0000-0000-0000-00000000c001','ТАЄМНЕ',null,'ТАЄМНИЙ',null,false),
 (8002,'00000000-0000-0000-0000-00000000d001','2026-12-23 12:00+02','in','buyer',2,null,'ТАЄМНЕ',null,'ТАЄМНИЙ',null,false),(8003,'00000000-0000-0000-0000-00000000d001','2026-12-23 23:59+02','in','retail',3,null,'',null,null,null,true),
 (8004,'00000000-0000-0000-0000-00000000d001','2026-12-23 13:00+02','out','supplier',4,null,'ТАЄМНЕ',null,'ТАЄМНИЙ',null,false),(8005,'00000000-0000-0000-0000-00000000d001','2026-12-23 14:00+02','out','salary',5,null,'ТАЄМНЕ',null,'ТАЄМНИЙ',null,false),
 (8006,'00000000-0000-0000-0000-00000000d001','2026-12-23 15:00+02','out','to_desk',6,null,'',null,null,8007,false),(8007,'00000000-0000-0000-0000-00000000d002','2026-12-23 15:00+02','in','from_desk',6,null,'',null,null,8006,false),
 (8008,'00000000-0000-0000-0000-00000000d001','2026-12-23 16:00+02','in','retail',7,null,'',now(),null,null,false),(8009,'00000000-0000-0000-0000-00000000d002','2026-12-23 16:00+02','in','retail',8,null,'ТАЄМНЕ',null,null,null,false),
 (8010,'00000000-0000-0000-0000-00000000d001','2026-12-24 00:00+02','in','retail',9,null,'',null,null,null,false),(8011,'00000000-0000-0000-0000-00000000d001','2026-12-23 17:00+02','in','retail',9,'00000000-0000-0000-0000-00000000c003','',null,null,null,false);
insert into public.cash_points(id, name, desk_id, active) values ('00000000-0000-0000-0000-00000000e001','Точка 1','00000000-0000-0000-0000-00000000d001',true),('00000000-0000-0000-0000-00000000e002','Точка 2','00000000-0000-0000-0000-00000000d002',true);
insert into public.cash_handovers(point_id, day, amount, entered_by_name) values ('00000000-0000-0000-0000-00000000e001','2026-12-23',987654.32,'ТАЄМНИЙ'),('00000000-0000-0000-0000-00000000e002','2026-12-23',2,'ТАЄМНИЙ');
insert into app_private.onec_cash_desks(kassa_1c, desk_id, from_date) select 'KT1', '00000000-0000-0000-0000-00000000d001', '2026-01-01';
-- склад: два склада, документ на два склада, чужая организация, удалённый
insert into public.onec_warehouses(code_1c, name) values ('W2','Склад Другий');
insert into public.onec_orgs(code_1c, company_id, name, deleted) values ('ORG9',null,'ТАЄМНА без привʼязки',false);
create function pg_temp.d(m text, i text, wh text, wh2 text, org text, rem boolean, at timestamptz) returns void language sql as $f$
 insert into public.onec_raw(meta, id, kind, doc_at, removed, data) values (m, i, 'doc', at, rem, jsonb_build_object('Номер', 'ТАЄМНИЙ-' || i, 'Организация', 'Справочник.Организации:' || org, 'Контрагент', 'Справочник.Контрагенты:P1', 'Склад', 'Справочник.Склады:' || wh, 'СуммаДокумента', '987654.32',
  'Комментарий', 'ТАЄМНЕ', 'ТЧ.Товары', case when wh2 is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('Склад', 'Справочник.Склады:' || wh2)) end)) $f$;
select pg_temp.d('Документ.ПоступлениеТоваровУслуг','r1','W1',null,'ORG1',false,'2026-12-23 09:00+02'), pg_temp.d('Документ.ПоступлениеТоваровУслуг','r2','W1','W1','ORG1',false,'2026-12-23 10:00+02'),
 pg_temp.d('Документ.ПоступлениеТоваровУслуг','r3','W2',null,'ORG1',false,'2026-12-23 11:00+02'), pg_temp.d('Документ.ПоступлениеТоваровУслуг','r4','W1','W2','ORG1',false,'2026-12-23 11:00+02'),
 pg_temp.d('Документ.ПоступлениеТоваровУслуг','r5','W1',null,'ORG9',false,'2026-12-23 11:00+02'), pg_temp.d('Документ.ПоступлениеТоваровУслуг','r6','W1',null,'ORG1',true,'2026-12-23 11:00+02'),
 pg_temp.d('Документ.ПоступлениеТоваровУслуг','r7','W1',null,'ORG1',false,'2026-12-22 23:59+02'), pg_temp.d('Документ.ПоступлениеТоваровУслугВНТТ','n1','W1',null,'ORG1',false,'2026-12-23 11:00+02'),
 pg_temp.d('Документ.РеализацияТоваровУслуг','s1','W1',null,'ORG1',false,'2026-12-23 11:00+02'), pg_temp.d('Документ.РеализацияТоваровУслуг','s2','W2',null,'ORG1',false,'2026-12-23 11:00+02');
-- обмен после полуночи дошёл по всем видам, кроме возвратов от покупателя
insert into public.exchange_1c_log(at, kind, mode, ok, note) select '2026-12-24 06:00+02', 'catalog', 'json', true, m || ': 5, изменено 0' from unnest(array['Документ.ПоступлениеТоваровУслуг','Документ.ПоступлениеТоваровУслугВНТТ','Документ.РеализацияТоваровУслуг','Документ.ПриходныйКассовыйОрдер','Документ.РасходныйКассовыйОрдер']) m;
insert into public.exchange_1c_log(at, kind, mode, ok, note) values ('2026-12-23 18:00+02','catalog','json',true,'Документ.ВозвратТоваровОтПокупателя: 5'),('2026-12-24 06:00+02','catalog','json',false,'Документ.ВозвратТоваровОтПокупателя: ошибка');
-- автопарк: два рейса водителя, один чужой; вчерашний не закрыт, один ждёт приёмки
insert into public.fleet_drivers(id, name, user_id, active) overriding system value values (11,'ТАЄМНИЙ Водій',pg_temp.u('e4'),true),(12,'ТАЄМНИЙ Інший',null,true);
insert into public.fleet_shifts(id, no, day, driver_id, status) overriding system value values (21,'ПЛ-910001','2026-12-23',11,'open'),(22,'ПЛ-910002','2026-12-23',12,'closed'),(23,'ПЛ-910003','2026-12-22',11,'accepted'),(24,'ПЛ-910004','2026-12-23',12,'cancelled');
-- заказы, заявки, задания, молоко
insert into public.sales_agents(id, name, user_id, active) overriding system value values (31,'ТАЄМНИЙ Торговий',pg_temp.u('eb'),true),(32,'ТАЄМНИЙ Інший',null,true);
insert into public.sales_orders(order_date, agent_id, counterparty_id, total) values ('2026-12-23',31,9101,987654.32),('2026-12-23',32,9101,5),('2026-12-23',32,9101,5);
insert into public.spend_requests(created_at, created_by, status, company_id, source_kind, source_account, amount, recipient_name, purpose, decided_at) values
 ('2026-12-22 10:00+02',pg_temp.u('e1'),'approved','00000000-0000-0000-0000-00000000c001','bank','Т',987654.32,'ТАЄМНИЙ','ТАЄМНЕ','2026-12-23 11:00+02'),('2026-12-23 10:00+02',pg_temp.u('e1'),'pending','00000000-0000-0000-0000-00000000c001','bank','Т',1,'ТАЄМНИЙ','ТАЄМНЕ',null),
 ('2026-12-23 10:00+02',pg_temp.u('a1'),'pending','00000000-0000-0000-0000-00000000c003','bank','Т',1,'ТАЄМНИЙ','ТАЄМНЕ',null);
insert into public.tasks(title, assignee, created_by, due, created_at) values ('ТАЄМНЕ завдання',pg_temp.u('e1'),pg_temp.u('a1'),'2026-12-20','2026-12-23 09:00+02'),('ТАЄМНЕ завдання 2',pg_temp.u('e2'),pg_temp.u('a1'),null,'2026-12-20 09:00+02');
insert into app_private.milk_doc(no, at, day, partner_1c, partner_name, tariff, grade, form, comment, total, author, token, void_at) select 'ПМ-91000' || g, '2026-12-23 08:00+02', '2026-12-23', 'P1', 'ТАЄМНА Ферма', 'ЗаБасис', 'Екстра', 'Первая', 'ТАЄМНЕ', 987654.32, pg_temp.u('a1'), gen_random_uuid(), case when g = 3 then now() end from generate_series(1, 3) g;
insert into app_private.milk_check(key, partner_name, day, docs, t_src, kind, sig, status, found_at, updated_at) values ('k1','ТАЄМНА Ферма','2026-12-20','','сайт','цена','x','open',now(),now()),('k2','ТАЄМНА Ферма','2026-12-20','','сайт','цена','x','ok',now(),now());
-- выпуски сайта: для кассы, для молока, без пометки
insert into public.audit_log(at, section, row_id, action, new_data) values
 ('2026-12-23 12:00+02','site','v901','release','{"version":901,"changed":["ТАЄМНЕ"],"areas":["cash.journal"],"news":{"ru":"Журнал кассы открывается быстрее","uk":"Журнал каси відкривається швидше","en":"The cash journal opens faster"}}'),
 ('2026-12-23 13:00+02','site','v902','release','{"version":902,"areas":["milk.docs"],"news":{"ru":"Молоко: новый журнал накладных","uk":"Молоко: новий журнал накладних","en":"Milk: new waybill journal"}}'),
 ('2026-12-23 14:00+02','site','v903','release','{"version":903,"changed":["ТАЄМНЕ без позначки"]}');
update app_private.digest_settings set enabled = true, only_users = null;
commit;
