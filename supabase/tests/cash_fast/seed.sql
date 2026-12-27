-- Выдуманные данные поверх копии устройства рабочей базы.
begin;
set session_replication_role = replica;
insert into auth.users(id, email) select ('00000000-0000-0000-0000-0000000000' || x)::uuid, x || '@test' from unnest(array['a1','a3','a4','a5','a6','a7']) x;
insert into public.app_users(user_id, role, full_name, status, email, sections, is_director) values
 ('00000000-0000-0000-0000-0000000000a1','owner','Власниця','active','a1@test','{}',false), ('00000000-0000-0000-0000-0000000000a3','member','Касирка','active','a3@test','{cash}',false),
 ('00000000-0000-0000-0000-0000000000a4','member','Директор','active','a4@test','{}',true), ('00000000-0000-0000-0000-0000000000a5','member','Дивиться','active','a5@test','{cash}',false),
 ('00000000-0000-0000-0000-0000000000a6','member','Без прав','active','a6@test','{}',false), ('00000000-0000-0000-0000-0000000000a7','member','Інша каса','active','a7@test','{cash}',false);
insert into public.user_access(user_id, area, can_view, can_edit) select ('00000000-0000-0000-0000-0000000000' || u)::uuid, a, true, e from (values
 ('a3','cash.journal',true),('a3','cash.book',true),('a4','cash.journal',true),('a5','cash.journal',false),('a7','cash.journal',true),('a6','doc.receipt',false)) z(u, a, e);
insert into public.bank_companies(id, tax_id, name, active, token_secret_name) values
 ('00000000-0000-0000-0000-00000000c001','11111111','ТОВ Приклад',true,'t1'), ('00000000-0000-0000-0000-00000000c002','22222222','ФОП Зразок',true,'t2');
insert into public.cash_desks(id, name, currency, balance, active, company_id) values
 ('00000000-0000-0000-0000-00000000d001','Каса Центр','UAH',1000,true,'00000000-0000-0000-0000-00000000c001'), ('00000000-0000-0000-0000-00000000d002','Каса Північ','UAH',500,true,null),
 ('00000000-0000-0000-0000-00000000d003','Каса один-ес','UAH',9000,true,null);
insert into app_private.onec_cash_desks(kassa_1c, desk_id) values ('KS3','00000000-0000-0000-0000-00000000d003');
insert into public.user_scope(user_id, kind, ref) select ('00000000-0000-0000-0000-0000000000' || u)::uuid, k, r from (values
 ('a3','desk','00000000-0000-0000-0000-00000000d001'),('a3','desk','00000000-0000-0000-0000-00000000d002'),('a3','desk','00000000-0000-0000-0000-00000000d003'),('a3','company','00000000-0000-0000-0000-00000000c001'),
 ('a4','desk','*'),('a4','company','*'),('a5','desk','*'),('a5','company','*'),('a7','desk','00000000-0000-0000-0000-00000000d002'),('a7','company','*')) z(u, k, r);
insert into public.expense_items(id, name_ru, name_uk, name_en, active) overriding system value values (1,'Сырьё','Сировина','Raw',true),(3,'Зарплата','Зарплата','Salary',true),(5,'Топливо','Пальне','Fuel',true) on conflict (id) do update set name_ru = excluded.name_ru;
insert into public.cash_points(id, name, desk_id) values ('00000000-0000-0000-0000-00000000e001','Ромашка',null),('00000000-0000-0000-0000-00000000e002','Вокзал',null);
insert into public.counterparties(id, code, name, kind, last_op, point_id) overriding system value values (9001,'30000001','Точка Ромашка','shop','2026-12-20','00000000-0000-0000-0000-00000000e001'),(9002,'30000002','Точка Вокзал','shop','2026-12-19','00000000-0000-0000-0000-00000000e002'),
 (9003,'30000003','АЗС Синя','supplier','2026-12-20',null),(9004,'30000004','Кафе Мята','buyer','2026-12-18',null),(9005,'3000000005','Перевіркін Іван','person','2026-12-18',null),(9006,'30000006','Новий без історії','supplier',null,null);
insert into public.onec_raw(meta, id, kind, data, removed) values ('Справочник.Подразделения','G1','ref','{"Наименование":"Роздріб"}',false),('Справочник.Подразделения','G2','ref','{"Наименование":"Виробництво"}',false),
 ('Справочник.Подразделения','G3','ref','{"Наименование":"Старе","ПометкаУдаления":true}',false);
insert into public.cash_ops(id, desk_id, op_at, direction, kind, amount, counterparty_id, company_id, purpose, item_id, doc_no, onec_id, onec_no, onec, entered_by_name) overriding system value values
 (5001,'00000000-0000-0000-0000-00000000d003','2026-12-20 10:00+02','out','supplier',300,9003,null,'Оплата по накладной 777',null,null,'X1','ЦБ-1','{"item":"Топливо","dept":"Виробництво"}','один-эс'),
 (5002,'00000000-0000-0000-0000-00000000d001','2026-12-21 10:00+02','in','retail',400,9001,'00000000-0000-0000-0000-00000000c001','Выручка за день',null,901,null,null,null,'Касирка'),
 (5003,'00000000-0000-0000-0000-00000000d002','2026-12-22 10:00+02','in','buyer',250,9004,'00000000-0000-0000-0000-00000000c002','Чужа організація',null,902,null,null,null,'Власниця');
select setval('public.cash_in_no_seq', 950), setval('public.cash_out_no_seq', 950);
commit;
