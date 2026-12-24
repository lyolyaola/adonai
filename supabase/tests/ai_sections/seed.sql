-- Выдуманные данные: 2 организации, 2 кассы, 2 склада, документы, молоко, контрагенты; люди с разными правами. Только для копии.
set session_replication_role = replica;
create or replace function pg_temp.u(n int) returns uuid language sql as $$ select ('00000000-0000-0000-0000-0000000000a'||n)::uuid $$;
insert into public.app_users (user_id, role, full_name, status, email, sections, is_admin, is_accountant, is_director) values
 (pg_temp.u(1),'owner','Владелец','active','o@t','{}',false,false,false), (pg_temp.u(2),'member','Кассир','active','c@t','{}',false,false,false),
 (pg_temp.u(3),'member','Кладовщик','active','w@t','{}',false,false,false), (pg_temp.u(4),'member','Молоко','active','m@t','{}',false,false,false),
 (pg_temp.u(5),'member','Водитель','active','d@t','{}',false,false,false), (pg_temp.u(6),'member','Отключён','disabled','x@t','{}',false,false,false),
 (pg_temp.u(7),'member','Бухгалтер','active','b@t','{}',false,false,false);
insert into public.access_areas (code, grp, name, ord, editable, critical, section) values
 ('bank.journal','','',1,true,true,'bank'),('cash.journal','','',1,true,false,'cash'),('cash.book','','',1,true,false,'cash'),('sales.handover','','',1,true,false,'shops'),('sales.orders','','',1,true,false,'sales'),
 ('doc.receipt','','',1,false,false,'stock'),('doc.receipt_ntt','','',1,false,false,'stock'),('doc.receipt_proc','','',1,false,false,'stock'),('doc.sale','','',1,false,false,'stock'),('doc.ret','','',1,false,false,'stock'),
 ('doc.retsup','','',1,false,false,'stock'),('doc.retntt','','',1,false,false,'stock'),('milk.docs','','',1,true,false,'production'),('milk.check','','',1,true,false,'production'),('milk.report','','',1,false,false,'production'),
 ('fleet','','',1,true,false,'fleet'),('ref.cps','','',1,true,false,'bank'),('acc.reports','','',1,false,false,'reports'),('data.iban_full','','',1,false,true,null),('data.free_text','','',1,false,true,null),('data.cost','','',1,false,true,null);
insert into public.user_access (user_id, area, can_view, can_edit)
 select pg_temp.u(n), x, true, false from (values (2,'cash.journal'),(3,'doc.receipt'),(4,'milk.docs'),(5,'fleet'),(6,'cash.journal'),(6,'ref.cps'),
  (7,'cash.journal'),(7,'doc.receipt'),(7,'doc.sale'),(7,'ref.cps'),(7,'sales.orders'),(7,'milk.report'),(7,'milk.check')) v(n, x);
insert into public.bank_companies (id, tax_id, name, active) values ('00000000-0000-0000-0000-00000000c001','11111111','ТОВ Перша',true), ('00000000-0000-0000-0000-00000000c002','22222222','ТОВ Друга',true);
insert into public.user_scope (user_id, kind, ref) values
 (pg_temp.u(2),'company','*'),(pg_temp.u(2),'desk','00000000-0000-0000-0000-00000000d001'),
 (pg_temp.u(3),'company','00000000-0000-0000-0000-00000000c001'),(pg_temp.u(3),'warehouse','W1'),
 (pg_temp.u(6),'company','*'),(pg_temp.u(6),'desk','*'),
 (pg_temp.u(7),'company','00000000-0000-0000-0000-00000000c001'),(pg_temp.u(7),'desk','*'),(pg_temp.u(7),'warehouse','*');
insert into public.cash_desks (id, name, currency, balance, active) values ('00000000-0000-0000-0000-00000000d001','Каса Північ','UAH',1000,true), ('00000000-0000-0000-0000-00000000d002','Каса Південь','UAH',500,true);
insert into public.counterparties (id, code, name, kind, no_1c, note) values (9001,'33333333','Постачальник Ромашка','supplier','К-0001','ТАЄМНО'), (9002,'44444444','Покупець Волошка','buyer','К-0002',null), (9003,'55555555','Покупець Мальва','buyer','К-0003',null);
insert into public.cash_ops (id, doc_no, desk_id, op_at, direction, amount, company_id, counterparty_id, purpose, kind) values
 (1,901,'00000000-0000-0000-0000-00000000d001','2026-12-10 10:00+02','in',50,null,9002,'ВИРУЧКА1','other_in'), (2,902,'00000000-0000-0000-0000-00000000d001','2026-12-11 11:00+02','out',20,'00000000-0000-0000-0000-00000000c002',9001,'ДРУГАОРГ','other_out'),
 (3,903,'00000000-0000-0000-0000-00000000d002','2026-12-12 12:00+02','in',777,null,9003,'ЧУЖАКАСА','other_in');
insert into public.cash_points (id, name, desk_id, active) values ('00000000-0000-0000-0000-00000000f001','Точка А','00000000-0000-0000-0000-00000000d001',true), ('00000000-0000-0000-0000-00000000f002','Точка Б','00000000-0000-0000-0000-00000000d002',true);
insert into public.cash_handovers (id, point_id, day, amount, cash_op_id, entered_at) values (1,'00000000-0000-0000-0000-00000000f001','2026-12-10',50,1,now()), (2,'00000000-0000-0000-0000-00000000f001','2026-12-13',60,null,now()), (3,'00000000-0000-0000-0000-00000000f002','2026-12-13',888,null,now());
insert into public.onec_orgs (code_1c, company_id, name, deleted) values ('ORG1','00000000-0000-0000-0000-00000000c001','ТОВ Перша',false), ('ORG2','00000000-0000-0000-0000-00000000c002','ТОВ Друга',false);
insert into public.onec_warehouses (code_1c, name) values ('W1','Склад Сирний'), ('W2','Склад Дальній');
insert into public.onec_partners (code_1c, code, name, edrpou, counterparty_id, deleted) values ('P1','К-0001','Постачальник Ромашка','33333333',9001,false), ('P2','К-0002','Покупець Волошка','44444444',9002,false);
insert into public.onec_contracts (code_1c, code, name, partner_1c, org_1c, deleted) values ('CT1','Д-1','Договір поставки','P1','ORG1',false), ('CT2','Д-2','Договір таємний','P1','ORG2',false), ('CT3','Д-3','Договір продажу','P2','ORG1',false);
insert into public.onec_raw (meta, id, kind, doc_at, data, removed) values
 ('Справочник.Организации','ORG1','ref',null,'{"Наименование":"ТОВ Перша"}',false), ('Справочник.Организации','ORG2','ref',null,'{"Наименование":"ТОВ Друга"}',false),
 ('Справочник.Склады','W1','ref',null,'{"Наименование":"Склад Сирний"}',false), ('Справочник.Склады','W2','ref',null,'{"Наименование":"Склад Дальній"}',false),
 ('Справочник.Контрагенты','P1','ref',null,'{"Наименование":"Постачальник Ромашка"}',false), ('Справочник.Контрагенты','P2','ref',null,'{"Наименование":"Покупець Волошка"}',false),
 ('Справочник.Номенклатура','G1','ref',null,'{"Наименование":"Сир Тестовий","Код":"Т-1"}',false);
insert into public.onec_raw (meta, id, kind, doc_at, data, removed)
 select m, d, 'doc', t::timestamptz, jsonb_build_object('Номер',no,'Проведен',true,'Организация','Справочник.Организации:'||o,'Склад','Справочник.Склады:'||w,'Контрагент','Справочник.Контрагенты:'||cp,'ДоговорКонтрагента','Справочник.ДоговорыКонтрагентов:'||ct,
   'СуммаДокумента',s,'Комментарий','КОМЕНТАР IBAN UA213052990000026006016350003','ТЧ.Товары',jsonb_build_array(jsonb_build_object('НомерСтроки',1,'Номенклатура','Справочник.Номенклатура:G1','Количество',2,'Цена',s/2,'Сумма',s))), false
 from (values ('Документ.ПоступлениеТоваровУслуг','D1','2026-12-10 10:00+02','П-1','ORG1','W1','P1','CT1',100), ('Документ.ПоступлениеТоваровУслуг','D2','2026-12-11 10:00+02','П-2','ORG2','W1','P1','CT2',2222),
  ('Документ.ПоступлениеТоваровУслуг','D3','2026-12-12 10:00+02','П-3','ORG1','W2','P1','CT1',3333), ('Документ.ПоступлениеТоваровУслуг','D4','2026-11-20 10:00+02','П-4','ORG1','W1','P1','CT1',400),
  ('Документ.РеализацияТоваровУслуг','S1','2026-12-10 13:00+02','Р-1','ORG1','W1','P2','CT3',600), ('Документ.РеализацияТоваровУслуг','S2','2026-12-01 00:30+02','Р-2','ORG1','W1','P2','CT3',50)) v(m,d,t,no,o,w,cp,ct,s);
-- 25 продаж в день 5 и 6 декабря: проверка частей и групп
insert into public.onec_raw (meta, id, kind, doc_at, data, removed)
 select 'Документ.РеализацияТоваровУслуг','B'||g,'doc',('2026-12-0'||(5+g%2)||' 12:00+02')::timestamptz, jsonb_build_object('Номер','Б-'||g,'Проведен',true,'Организация','Справочник.Организации:ORG1','Склад','Справочник.Склады:W1','Контрагент','Справочник.Контрагенты:P2','СуммаДокумента',10), false from generate_series(1,50) g;
insert into app_private.settle_mov (doc, line, at, cp, contract, org, amt) values ('Документ.ПоступлениеТоваровУслуг:D1',1,'2026-12-10','P1','CT1','ORG1',-100), ('Документ.ПоступлениеТоваровУслуг:D2',1,'2026-12-11','P1','CT2','ORG2',-2222), ('Документ.РеализацияТоваровУслуг:S1',1,'2026-12-10','P2','CT3','ORG1',600);
insert into app_private.settle_doc (doc, contract, at, amt, open) values ('Документ.ПоступлениеТоваровУслуг:D1','CT1','2026-12-10',-100,-40), ('Документ.ПоступлениеТоваровУслуг:D2','CT2','2026-12-11',-2222,-2222), ('Документ.РеализацияТоваровУслуг:S1','CT3','2026-12-10',600,600);
insert into public.goods_groups (id, name, sort) values (1,'Сири',1); insert into public.price_types (id, name) values (1,'Опт');
insert into public.goods (id, code_1c, no_1c, name, group_id, unit, price, active, sort) values (1,'G1','Т-1','Сир Тестовий',1,'кг',120,true,1), (2,'G2','Т-2','Сир Другий',1,'кг',130,true,2), (3,'G3','Т-3','Масло',1,'шт',90,true,3);
insert into public.goods_prices (goods_id, price_type_id, price, updated_at) values (1,1,111,now());
insert into app_private.milk_sheet (tab, title, expected, verified) values (0,'Молоко',3,true);
insert into app_private.milk_source (tab, rn, day, cells) select 0, 10+g, ('2026-12-'||lpad((1+g%20)::text,2,'0'))::date, jsonb_build_array(null,46000,case when g%2=0 then 'Маршрут Схід' else 'Маршрут Захід' end,'Н','В',100,3.5,3,null,350,null,null,'По жиру',null,10,1000) from generate_series(0,119) g;
insert into app_private.milk_check (key, day, partner_name, docs, c_kg, c_sum, t_kg, t_sum, kind, status) values ('k1','2026-12-10','Маршрут Схід','x',100,1000,90,900,'kg','open'), ('k2','2026-12-09','Маршрут Захід','y',1,1,1,1,'kg','ok');
set session_replication_role = origin;
