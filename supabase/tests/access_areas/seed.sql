begin;
-- Тестовые данные (выдуманные). Две организации, две кассы, два склада, документы, операции, заявки.
set session_replication_role = replica;  -- без триггеров загрузки (банк, проводки)
insert into auth.users (id, email) values
 ('00000000-0000-0000-0000-0000000000a1','owner@test'), ('00000000-0000-0000-0000-0000000000a2','admin@test'),
 ('00000000-0000-0000-0000-0000000000a3','cash@test'), ('00000000-0000-0000-0000-0000000000a4','dir@test'),
 ('00000000-0000-0000-0000-0000000000a5','empty@test'), ('00000000-0000-0000-0000-0000000000a6','blocked@test'),
 ('00000000-0000-0000-0000-0000000000a7','narrow@test'), ('00000000-0000-0000-0000-0000000000a8','admin2@test'),
 ('00000000-0000-0000-0000-0000000000a9','docs@test');
insert into public.app_users (user_id, role, full_name, status, email, sections, is_admin, is_accountant, is_director, journal_all, cash_desks) values
 ('00000000-0000-0000-0000-0000000000a1','owner','Владелец','active','owner@test','{}',false,false,false,false,null),
 ('00000000-0000-0000-0000-0000000000a2','member','Админ','active','admin@test','{bank,cash,payments,requests,reports}',true,true,false,false,null),
 ('00000000-0000-0000-0000-0000000000a3','member','Кассир','active','cash@test','{cash,requests}',false,false,false,false,'{00000000-0000-0000-0000-00000000d001}'),
 ('00000000-0000-0000-0000-0000000000a4','member','Директор','active','dir@test','{}',false,false,true,false,null),
 ('00000000-0000-0000-0000-0000000000a5','member','Пустой','active','empty@test','{}',false,false,false,false,null),
 ('00000000-0000-0000-0000-0000000000a6','member','Заблокирован','disabled','blocked@test','{bank}',false,false,false,false,null),
 ('00000000-0000-0000-0000-0000000000a7','member','Узкий','active','narrow@test','{bank}',false,false,false,false,null),
 ('00000000-0000-0000-0000-0000000000a8','member','Админ-2','active','admin2@test','{}',false,false,false,false,null),
 ('00000000-0000-0000-0000-0000000000a9','member','Склад','active','docs@test','{stock}',false,false,false,false,null);

insert into public.bank_companies (id, tax_id, name, active, token_secret_name) values
 ('00000000-0000-0000-0000-00000000c001','11111111','ТОВ Перша',true,'t1'), ('00000000-0000-0000-0000-00000000c002','22222222','ТОВ Друга',true,'t2');
insert into public.bank_connections (id, company_id, owner_tax_id, account, name)
 values ('00000000-0000-0000-0000-00000000b001','00000000-0000-0000-0000-00000000c001','11111111','UA113052990000026001111111111','Рахунок 1'),
        ('00000000-0000-0000-0000-00000000b002','00000000-0000-0000-0000-00000000c002','22222222','UA223052990000026002222222222','Рахунок 2');
insert into public.counterparties (id, code, name, kind) overriding system value values (9001, '33333333', 'Постачальник', 'supplier'), (9002, '44444444', 'Покупець', 'buyer');
insert into public.counterparty_accounts (counterparty_id, iban, bank_name) values (9001, 'UA213052990000026006016350003', 'ПриватБанк');
insert into public.bank_transactions (id, connection_id, owner_tax_id, account, currency, direction, amount, amount_uah,
   source_dat_od, source_aut_cntr_nam, source_aut_cntr_crf, source_aut_cntr_acc, source_osnd, counterparty_id, doc_no, bank_ref, bank_ref_line)
values ('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-00000000b001','11111111','UA113052990000026001111111111','UAH','D',100,100,
        '10.12.2026','Постачальник','33333333','UA213052990000026006016350003','Оплата за товар, рахунок UA21 3052 9900 0002 6006 0163 5000 3, картка 4149 4999 1234 5678',9001,1,'R1','1'),
       ('00000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-00000000b002','22222222','UA223052990000026002222222222','UAH','C',200,200,
        '11.12.2026','Покупець','44444444','UA993052990000026009999999999','Оплата від покупця',9002,2,'R2','1');
insert into public.bank_daily (day, owner_tax_id, connection_id, account, currency, direction, counterparty, counterparty_code, income, expense, amount, max_amount, n)
values ('2026-12-10','11111111','00000000-0000-0000-0000-00000000b001','UA113052990000026001111111111','UAH','D','Постачальник','33333333',0,100,100,100,1),
       ('2026-12-11','22222222','00000000-0000-0000-0000-00000000b002','UA223052990000026002222222222','UAH','C','Покупець','44444444',200,0,200,200,1);

insert into public.cash_desks (id, name, currency, balance, active, company_id) values
 ('00000000-0000-0000-0000-00000000d001','Каса 1','UAH',0,true,null), ('00000000-0000-0000-0000-00000000d002','Каса 2','UAH',0,true,null);
insert into public.cash_ops (id, desk_id, op_at, direction, amount, company_id, purpose, kind, doc_no) overriding system value values
 (5001,'00000000-0000-0000-0000-00000000d001','2026-12-10 10:00+02','in',50,'00000000-0000-0000-0000-00000000c001','Виручка, картка 4149 4999 1234 5678','other_in',901),
 (5002,'00000000-0000-0000-0000-00000000d001','2026-12-10 11:00+02','out',20,'00000000-0000-0000-0000-00000000c002','Чужа організація','other_out',902),
 (5003,'00000000-0000-0000-0000-00000000d002','2026-12-10 12:00+02','in',30,null,'Інша каса','other_in',903);

insert into public.expense_items (id, name_ru, name_uk, name_en, active) overriding system value values (1, 'Товар','Товар','Goods', true) on conflict do nothing;
insert into public.spend_requests (id, created_by, created_by_name, status, company_id, source_kind, source_account, currency, amount,
   recipient_name, recipient_code, recipient_iban, purpose, expense_item_id) overriding system value
values (7001,'00000000-0000-0000-0000-0000000000a7','Узкий','pending','00000000-0000-0000-0000-00000000c001','bank','UA113052990000026001111111111','UAH',10,
        'Постачальник','33333333','UA213052990000026006016350003','Оплата за товар',1),
       (7002,'00000000-0000-0000-0000-0000000000a2','Админ','pending','00000000-0000-0000-0000-00000000c002','bank','UA223052990000026002222222222','UAH',20,
        'Покупець','44444444','UA993052990000026009999999999','Повернення',1);

insert into public.onec_orgs (code_1c, company_id, name, deleted) values ('ORG1','00000000-0000-0000-0000-00000000c001','ТОВ Перша',false), ('ORG2','00000000-0000-0000-0000-00000000c002','ТОВ Друга',false);
insert into public.onec_warehouses (code_1c, name) values ('W1','Склад 1'), ('W2','Склад 2');
insert into public.onec_raw (meta, id, kind, doc_at, data, removed) values
 ('Документ.ПоступлениеТоваровУслуг','D1','doc','2026-12-10 10:00+02','{"Номер":"П-1","Организация":"Справочник.Организации:ORG1","Склад":"Справочник.Склады:W1","СуммаДокумента":"100","Комментарий":"рахунок UA213052990000026006016350003"}',false),
 ('Документ.ПоступлениеТоваровУслуг','D2','doc','2026-12-10 11:00+02','{"Номер":"П-2","Организация":"Справочник.Организации:ORG2","Склад":"Справочник.Склады:W1","СуммаДокумента":"200"}',false),
 ('Документ.ПоступлениеТоваровУслуг','D3','doc','2026-12-10 12:00+02','{"Номер":"П-3","Организация":"Справочник.Организации:ORG1","Склад":"Справочник.Склады:W2","СуммаДокумента":"300"}',false),
 ('Документ.ПоступлениеТоваровУслуг','D4','doc','2026-12-10 14:00+02','{"Номер":"П-4","Организация":"Справочник.Организации:ORG1","Склад":"","СкладОрдер":"Справочник.Склады:W1","СуммаДокумента":"500"}',false),
 ('Документ.ПоступлениеТоваровУслуг','D5','doc','2026-12-10 15:00+02','{"Номер":"П-5","Организация":"Справочник.Организации:ORG1","Склад":"Справочник.Склады:W1","СуммаДокумента":"98865","ТЧ.Товары":[{"НомерСтроки":"1","Склад":"Справочник.Склады:W1","Цена":"100","Сумма":"100"},{"НомерСтроки":"2","Склад":"Справочник.Склады:W2","Цена":"98765","Сумма":"98765"}]}',false),
 ('Документ.ПоступлениеТоваровУслуг','D6','doc','2026-12-10 16:00+02','{"Номер":"П-6","Организация":"Справочник.Организации:ORG1","Склад":"Справочник.Склады:W1","СкладОрдер":"Справочник.Склады:W2","СуммаДокумента":"77701"}',false),
 ('Документ.ПоступлениеТоваровУслуг','D7','doc','2026-12-10 17:00+02','{"Номер":"П-7","Организация":"Справочник.Организации:ORG1","Склад":"Справочник.Склады:W1","СуммаДокумента":"66602","ТЧ.Товары":[{"НомерСтроки":"1","Склад":"Справочник.Склады:W1","Сумма":"100"}],"ТЧ.ВозвратнаяТара":[{"НомерСтроки":"1","Склад":"Справочник.Склады:W2","Сумма":"66502"}]}',false),
 ('Документ.РеализацияТоваровУслуг','S1','doc','2026-12-10 13:00+02','{"Номер":"Р-1","Организация":"Справочник.Организации:ORG1","Склад":"Справочник.Склады:W1","СуммаДокумента":"400"}',false);

insert into public.reconciliation_acts (company_code, company_name, agreed, period_from, period_to, created_by) values ('11111111','ТОВ Перша',false,'2026-12-01','2026-12-31','00000000-0000-0000-0000-0000000000a1'), ('22222222','ТОВ Друга',false,'2026-12-01','2026-12-31','00000000-0000-0000-0000-0000000000a1');
insert into app_private.gl_lines (company_id, d, dt, ct, amount) values ('00000000-0000-0000-0000-00000000c001','2026-12-10','281','631',100), ('00000000-0000-0000-0000-00000000c002','2026-12-10','281','631',200);
set session_replication_role = origin;
commit;

-- Ревью Дота 23.12 (регрессия 2): поступление D1 оплачено двумя РКО — своей организации, но кассой D2, и чужой организации
insert into public.onec_raw (meta, id, kind, doc_at, data, removed) values
 ('Документ.РасходныйКассовыйОрдер','RK1','doc','2026-12-11 10:00+02','{"Номер":"РК-1","Организация":"Справочник.Организации:ORG1","Касса":"Справочник.Кассы:K2","СуммаДокумента":"6969.9"}',false),
 ('Документ.РасходныйКассовыйОрдер','RK2','doc','2026-12-11 11:00+02','{"Номер":"РК-2","Организация":"Справочник.Организации:ORG2","Касса":"Справочник.Кассы:K2","СуммаДокумента":"5858.8"}',false);
insert into public.cash_ops (id, desk_id, op_at, direction, amount, company_id, purpose, kind, onec_id) overriding system value values
 (5101, '00000000-0000-0000-0000-00000000d002', '2026-12-11 10:00+02', 'out', 6969.9, '00000000-0000-0000-0000-00000000c001', 'тест', 'other_out', 'RK1'),
 (5102, '00000000-0000-0000-0000-00000000d002', '2026-12-11 11:00+02', 'out', 5858.8, '00000000-0000-0000-0000-00000000c002', 'тест', 'other_out', 'RK2');
insert into app_private.settle_link (contract, a, b, amt, how) values
 ('CT1', 'Документ.ПоступлениеТоваровУслуг:D1', 'Документ.РасходныйКассовыйОрдер:RK1', 6969.9, 'pay'),
 ('CT1', 'Документ.ПоступлениеТоваровУслуг:D1', 'Документ.РасходныйКассовыйОрдер:RK2', 5858.8, 'pay');

-- Аудит Дота 06efaf2: сотрудники двух организаций, примечания, файлы актов, журнал
insert into public.employees (id, full_name, company_id, iban, note, in_timesheet) overriding system value values
  (8101, 'Працівник Один', '00000000-0000-0000-0000-00000000c001', 'UA553052990000026005555555555', 'НотаткаОдин', true),
  (8102, 'Працівник Два', '00000000-0000-0000-0000-00000000c002', 'UA663052990000026006666666666', 'НотаткаДва', true);
update public.counterparties set note = 'ТаємнаПримітка' where id = 9001;
update public.spend_requests set decision_note = 'РішенняТаємне', paid_note = 'ОплатаТаємна', bank_error = 'ПомилкаБанкуТаємна' where id = 7001;
insert into public.spend_request_events (request_id, at, by_user, by_name, action, note)
  values (7001, now(), '00000000-0000-0000-0000-0000000000a1', 'Власник', 'decide', 'ПодіяТаємна');
insert into storage.buckets (id, name) values ('reconcile-files', 'reconcile-files') on conflict do nothing;
insert into storage.objects (bucket_id, name) select 'reconcile-files', a.id || '/' || a.company_code || '_signed.pdf' from public.reconciliation_acts a;
insert into public.audit_log (at, section, tbl, row_id, action, new_data) values
  (now(), 'bank', 'bank_transactions', 'AUD1', 'update', '{"owner_tax_id": "11111111", "amount": 111, "x": "АудитСвій"}'),
  (now(), 'bank', 'bank_transactions', 'AUD2', 'update', '{"owner_tax_id": "22222222", "amount": 555, "x": "АудитЧужий"}'),
  (now(), 'staff', 'employees', '8102', 'update', '{"id": 8102, "company_id": "00000000-0000-0000-0000-00000000c002", "iban": "UA663052990000026006666666666"}'),
  (now(), 'sales', 'sales_orders', 'AUD3', 'update', '{"no": "З-000077", "x": "АудитПродажі"}'),
  (now(), 'production', 'milk_doc', 'AUD4', 'update', '{"no": "ПМ-000077", "x": "АудитМолоко"}'),
  (now(), 'bank', 'bank_transactions', 'AUD5', 'update', '{"company_id": "00000000-0000-0000-0000-00000000c002", "owner_tax_id": "11111111", "x": "АудитСуперечить"}'),
  (now(), 'bank', 'bank_transactions', 'AUD6', 'update', '{"company_id": "не-uuid", "owner_tax_id": "11111111", "x": "АудитКривий"}');

-- Ревью Дота 23.12 по журналу: касса отдельно от организации, обе версии записи, свои действия, записи без таблицы
insert into public.audit_log (at, user_id, section, tbl, row_id, action, old_data, new_data) values
  (now(), null, 'cash', 'cash_ops', 'AUD7', 'update', null, '{"desk_id": "00000000-0000-0000-0000-00000000d001", "x": "АудитЛишеКаса"}'),
  (now(), null, 'cash', 'cash_ops', 'AUD8', 'update', null, '{"desk_id": "00000000-0000-0000-0000-00000000d002", "company_id": "00000000-0000-0000-0000-00000000c001", "x": "АудитКасаЧужоїОрг"}'),
  (now(), null, 'cash', 'cash_ops', 'AUD9', 'update', null, '{"desk_id": "00000000-0000-0000-0000-00000000d001", "company_id": "00000000-0000-0000-0000-00000000c001", "x": "АудитКасаСвоя"}'),
  (now(), null, 'bank', 'bank_transactions', 'AUD10', 'update', '{"owner_tax_id": "22222222", "x": "АудитСтараВерсія"}', '{"owner_tax_id": "11111111"}'),
  (now(), '00000000-0000-0000-0000-0000000000a8', 'bank', 'bank_transactions', 'AUD11', 'update', null, '{"owner_tax_id": "22222222", "x": "АудитСвоєЧуже"}'),
  (now(), null, 'backup', null, 'AUD12', 'backup', null, '{"status": "ok", "x": "АудитКопія"}'),
  (now(), null, 'site', null, 'AUD13', 'release', null, '{"added": ["АудитВипуск"]}'),
  (now(), '00000000-0000-0000-0000-0000000000a7', 'bank', 'bank_transactions', 'AUD14', 'update', null, '{"owner_tax_id": "22222222", "x": "АудитВласнеЧуже"}'),
  (now(), '00000000-0000-0000-0000-0000000000a7', 'bank', 'bank_transactions', 'AUD15', 'update', null, '{"owner_tax_id": "11111111", "x": "АудитВласнеСвоє"}');
