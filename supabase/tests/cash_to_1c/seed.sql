-- Выдуманные данные поверх копии устройства рабочей базы. Кассы: 1 — в Адонае с {D}, 2 — в один-эс, 3 — в Адонае, 4 — без пары в один-эс, 5 — в один-эс (для перехода).
begin;
set session_replication_role = replica;
insert into auth.users(id, email) select ('00000000-0000-0000-0000-0000000000' || x)::uuid, x || '@test' from unnest(array['a1','a3','a4','a5','a7']) x;
insert into public.app_users(user_id, role, full_name, status, email, sections, is_director) values
 ('00000000-0000-0000-0000-0000000000a1','owner','Власниця','active','a1@test','{}',false), ('00000000-0000-0000-0000-0000000000a3','member','Касирка','active','a3@test','{cash}',false),
 ('00000000-0000-0000-0000-0000000000a4','member','Директор','active','a4@test','{}',true), ('00000000-0000-0000-0000-0000000000a5','member','Дивиться','active','a5@test','{cash}',false),
 ('00000000-0000-0000-0000-0000000000a7','member','Інша каса','active','a7@test','{cash}',false);
insert into public.user_access(user_id, area, can_view, can_edit) select ('00000000-0000-0000-0000-0000000000' || u)::uuid, a, true, e from (values
 ('a3','cash.journal',true),('a3','cash.book',true),('a3','cash.transfer',true),('a3','ref.desks',true),('a3','ref.cps',false),('a4','cash.journal',true),('a5','cash.journal',false),('a7','cash.journal',true)) z(u, a, e);
insert into public.bank_companies(id, tax_id, name, active, token_secret_name) values ('00000000-0000-0000-0000-00000000c001','11111111','ТОВ Приклад',true,'t1'), ('00000000-0000-0000-0000-00000000c002','22222222','ФОП Зразок',true,'t2');
insert into public.cash_desks(id, name, currency, balance, balance_at, active, company_id) select ('00000000-0000-0000-0000-00000000d00' || n)::uuid, nm, 'UAH', 100000, '2026-01-01', true, null
  from (values (1,'Каса Центр'),(2,'Каса Північ'),(3,'Каса Захід'),(4,'Каса нова'),(5,'Каса Схід')) z(n, nm);
insert into public.user_scope(user_id, kind, ref) select ('00000000-0000-0000-0000-0000000000' || u)::uuid, k, r from (values
 ('a3','desk','*'),('a3','company','*'),('a4','desk','*'),('a4','company','*'),('a5','desk','*'),('a5','company','*'),('a7','desk','00000000-0000-0000-0000-00000000d002'),('a7','company','*')) z(u, k, r);
insert into public.onec_orgs(code_1c, code, name, company_id, our_name) values ('org-1','1','ТОВ Приклад','00000000-0000-0000-0000-00000000c001','МК'), ('org-2','2','ФОП Зразок','00000000-0000-0000-0000-00000000c002',null);
insert into public.onec_raw(meta, id, kind, data) select 'Справочник.Кассы', 'k' || n, 'ref', jsonb_build_object('Наименование', 'Каса ' || n, 'Владелец', 'Справочник.Организации:org-1') from generate_series(1, 5) n where n <> 4;
insert into app_private.onec_cash_desks(kassa_1c, desk_id, till_date) values
 ('Справочник.Кассы:k1','00000000-0000-0000-0000-00000000d001', current_date - 10), ('Справочник.Кассы:k2','00000000-0000-0000-0000-00000000d002', null),
 ('Справочник.Кассы:k3','00000000-0000-0000-0000-00000000d003', current_date - 10), ('Справочник.Кассы:k5','00000000-0000-0000-0000-00000000d005', null);
insert into public.expense_items(id, name_ru, name_uk, name_en, active) overriding system value values (1,'Сырьё','Сировина','Raw',true),(3,'Зарплата','Зарплата','Salary',true),(5,'Топливо','Пальне','Fuel',true),(7,'Ремонт','Ремонт','Repair',true) on conflict (id) do update set name_ru = excluded.name_ru;
insert into public.cash_points(id, name, desk_id) values ('00000000-0000-0000-0000-00000000e001','Ромашка',null);
insert into public.counterparties(id, code, name, kind) overriding system value values (9001,'30000001','Постачальник Синій','supplier'),(9002,'30000002','Покупець Зелений','buyer'),(9003,'30000003','Без один-ес','supplier'),
 (9004,'3000000004','Перевіркін Іван','person'),(9005,'30000005','Новий Постачальник','supplier'),(9006,'30000006','Два договори','supplier'),(9008,'30000008','Постачальник Жовтий','supplier');
insert into public.counterparties(id, code, name, kind, point_id) overriding system value values (9007,'30000007','Точка Ромашка','shop','00000000-0000-0000-0000-00000000e001');
insert into public.onec_partners(code_1c, code, name, counterparty_id) values ('p1','001','Постачальник Синій',9001),('p2','002','Покупець Зелений',9002),('p5','005','Новий Постачальник',9005),('p6','006','Два договори',9006),('p8','008','Постачальник Жовтий',9008);
insert into public.onec_contracts(code_1c, partner_1c, org_1c, code, name, kind, deleted) values ('c1','p1','org-1','Д1','Договір 1','С поставщиком',false),('c1b','p1','org-1','Д1б','Договір 1б','С поставщиком',false),('c1x','p1','org-1','Д1х','Видалений','С поставщиком',true),
 ('c1o','p1','org-2','Д1о','Чужа організація','С поставщиком',false),('c2','p2','org-1','Д2','Договір 2','С покупателем',false),('c5','p5','org-1','Д5','Договір 5','С поставщиком',false),
 ('c6a','p6','org-1','Д6а','Договір 6а','С поставщиком',false),('c6b','p6','org-1','Д6б','Договір 6б','С поставщиком',false),('c8','p8','org-1','Д8','Договір 8','С поставщиком',false);
insert into public.onec_raw(meta, id, kind, data) select 'Справочник.ДоговорыКонтрагентов', code_1c, 'ref', jsonb_build_object('Наименование', name, 'ВестиПоДокументамРасчетовСКонтрагентом', code_1c <> 'c8') from public.onec_contracts;
insert into public.onec_raw(meta, id, kind, data) values ('Справочник.СтатьиДвиженияДенежныхСредств','i1','ref','{"Наименование":"Оплата постачальнику"}'),('Справочник.СтатьиДвиженияДенежныхСредств','i2','ref','{"Наименование":"Пальне"}'),
 ('Справочник.СтатьиДвиженияДенежныхСредств','i3','ref','{"Наименование":"Інші витрати"}'),('Справочник.Подразделения','g1','ref','{"Наименование":"Роздріб"}'),('Справочник.Склады','w1','ref','{"Наименование":"ТТ Ромашка"}'),('Справочник.Склады','w2','ref','{"Наименование":"ТТ Нова"}'),
 ('Справочник.ФизическиеЛица','f1','ref','{"Наименование":"Перевіркін Іван"}'),('Справочник.Контрагенты','p1','ref','{"Наименование":"Постачальник Синій"}'),('Справочник.Контрагенты','p2','ref','{"Наименование":"Покупець Зелений"}');
insert into public.onec_warehouses(code_1c, no, name) values ('w1','1','ТТ Ромашка'),('w2','2','ТТ Нова');
insert into public.onec_persons(code_1c, code, name) values ('f1','1','Перевіркін Іван'),('f2','2','Інший Петро');
insert into app_private.settle_state(id) values (1) on conflict do nothing;
set session_replication_role = origin;
commit;

-- как обмен кладёт документ один-эс
create or replace function public.t_doc(p_meta text, p_id text, p_day timestamptz, d jsonb, p_removed boolean default false) returns void language sql as $f$
  insert into public.onec_raw(meta, id, kind, data, doc_at, removed, at) values ('Документ.' || p_meta, p_id, 'doc', d, p_day, p_removed, clock_timestamp())
  on conflict (meta, id) do update set data = excluded.data, doc_at = excluded.doc_at, removed = excluded.removed, at = excluded.at $f$;
create or replace function public.t_cash(p_in boolean, p_id text, p_day timestamptz, vo text, kassa text, cp text, ct text, amt numeric, extra jsonb default '{}') returns void language sql as $f$
  select public.t_doc(case when p_in then 'ПриходныйКассовыйОрдер' else 'РасходныйКассовыйОрдер' end, p_id, p_day, jsonb_strip_nulls(jsonb_build_object('Номер', 'МК-' || p_id, 'ВидОперации', 'Перечисление.В:' || vo, 'Касса', 'Справочник.Кассы:' || kassa,
    'Организация', 'Справочник.Организации:org-1', 'Контрагент', cp, 'СуммаДокумента', amt, 'Подразделение', 'Справочник.Подразделения:g1', 'ОтражатьВБухгалтерскомУчете', true,
    'ТЧ.РасшифровкаПлатежа', jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('НомерСтроки', 1, 'ДоговорКонтрагента', 'Справочник.ДоговорыКонтрагентов:' || ct, 'СуммаПлатежа', amt, 'СуммаВзаиморасчетов', amt, 'СтатьяДвиженияДенежныхСредств', 'Справочник.СтатьиДвиженияДенежныхСредств:i1'))))) || extra) $f$;
create or replace function public.t_move(p_id text, p_day timestamptz, a text, b text, amt numeric, p_removed boolean default false) returns void language sql as $f$
  select public.t_doc('ВнутреннееПеремещениеНаличныхДенежныхСредств', p_id, p_day, jsonb_build_object('Номер', 'МП-' || p_id, 'Касса', 'Справочник.Кассы:' || a, 'КассаПолучатель', 'Справочник.Кассы:' || b, 'СуммаДокумента', amt,
    'ОрганизацияОтправитель', 'Справочник.Организации:org-1', 'ОрганизацияПолучатель', 'Справочник.Организации:org-1', 'СтатьяДвиженияДенежныхСредств', 'Справочник.СтатьиДвиженияДенежныхСредств:i3'), p_removed) $f$;

-- до перехода: история один-эс, накладные поставщика и покупателя
select public.t_doc('ПоступлениеТоваровУслуг', 'n1', now() - interval '20 days', '{"Номер":"Н-1","Организация":"Справочник.Организации:org-1","Контрагент":"Справочник.Контрагенты:p1","ДоговорКонтрагента":"Справочник.ДоговорыКонтрагентов:c1","СуммаДокумента":1000,"ВидОперации":"Перечисление.В:Покупка"}');
select public.t_doc('ПоступлениеТоваровУслуг', 'n2', now() - interval '19 days', '{"Номер":"Н-2","Организация":"Справочник.Организации:org-1","Контрагент":"Справочник.Контрагенты:p1","ДоговорКонтрагента":"Справочник.ДоговорыКонтрагентов:c1","СуммаДокумента":500,"ВидОперации":"Перечисление.В:Покупка"}');
select public.t_doc('РеализацияТоваровУслуг', 'r1', now() - interval '18 days', '{"Номер":"Р-1","Организация":"Справочник.Организации:org-1","Контрагент":"Справочник.Контрагенты:p2","ДоговорКонтрагента":"Справочник.ДоговорыКонтрагентов:c2","СуммаДокумента":800}');
select public.t_cash(false, 's1', now() - interval '17 days', 'ОплатаПоставщику', 'k1', 'Справочник.Контрагенты:p1', 'c1', 100);
select public.t_cash(true, 'b1', now() - interval '17 days', 'ОплатаПокупателя', 'k1', 'Справочник.Контрагенты:p2', 'c2', 50);
select public.t_cash(true, 'rz1', now() - interval '16 days', 'ПриходДенежныхСредствРозничнаяВыручка', 'k1', 'Справочник.Склады:w1', null, 700);
select public.t_cash(false, 'ac1', now() - interval '16 days', 'ВыдачаДенежныхСредствПодотчетнику', 'k1', 'Справочник.ФизическиеЛица:f1', null, 300);
select public.t_cash(true, 'ar1', now() - interval '15 days', 'ВозвратДенежныхСредствПодотчетником', 'k1', 'Справочник.ФизическиеЛица:f1', null, 10);
select public.t_cash(false, 'oo1', now() - interval '15 days', 'РасходДенежныхСредствПрочее', 'k1', null, null, 20, '{"СтатьяДвиженияДенежныхСредств":"Справочник.СтатьиДвиженияДенежныхСредств:i1"}');
select public.t_move('m1', now() - interval '15 days', 'k1', 'k2', 60);
select app_private.onec_cash_sync(3000), app_private.settle_run();
