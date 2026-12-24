-- Выдуманные данные поверх копии устройства рабочей базы.
-- w1 молоко с правом на комментарии; w2 молоко без него; w3 комментарии есть, полных номеров нет;
-- f1 автопарк и все документы; f2 автопарк, реализации закрыты, открыт один склад; f3 автопарк, одна организация; d1 водитель на своём маршруте.
begin;
set session_replication_role = replica;
create temp table u(x text, n text) on commit drop; insert into u values ('a1','Власниця'),('w1','Молоко'),('w2','Молоко без коментарів'),('w3','Молоко без номерів'),('f1','Диспетчер'),('f2','Диспетчер вузький'),('f3','Диспетчер однієї'),('d1','Водій');
insert into auth.users(id, email) select ('00000000-0000-0000-0000-0000000000' || translate(x, 'wfd', 'bce'))::uuid, x || '@test' from u;
insert into public.app_users(user_id, role, full_name, status, email, sections, is_director) select ('00000000-0000-0000-0000-0000000000' || translate(x, 'wfd', 'bce'))::uuid, case x when 'a1' then 'owner' else 'member' end, n, 'active', x || '@test', '{}', false from u;
insert into public.user_access(user_id, area, can_view, can_edit) select ('00000000-0000-0000-0000-0000000000' || z.u)::uuid, a, true, e from (values
 ('b1','milk.docs',true),('b1','data.free_text',false),('b1','data.iban_full',false),('b2','milk.docs',true),('b3','milk.docs',true),('b3','data.free_text',false),
 ('c1','fleet',false),('c1','doc.sale',false),('c1','doc.ret',false),('c2','fleet',false),('c2','doc.ret',false),('c3','fleet',false),('c3','doc.sale',false),('c3','doc.ret',false),('e1','fleet',false)) z(u, a, e);
insert into public.bank_companies(id, tax_id, name, active, token_secret_name) values ('00000000-0000-0000-0000-00000000c001','11111111','ТОВ Перша',true,'t1'),('00000000-0000-0000-0000-00000000c002','22222222','ТОВ Друга',true,'t2');
insert into public.onec_orgs(code_1c, company_id, name, deleted) values ('ORG1','00000000-0000-0000-0000-00000000c001','ТОВ Перша',false),('ORG2','00000000-0000-0000-0000-00000000c002','ТОВ Друга',false);
insert into public.user_scope(user_id, kind, ref) select ('00000000-0000-0000-0000-0000000000' || z.u)::uuid, k, r from (values
 ('b1','company','*'),('b1','warehouse','*'),('b2','company','*'),('b2','warehouse','*'),('b3','company','*'),('b3','warehouse','*'),('c1','company','*'),('c1','warehouse','*'),
 ('c2','company','*'),('c2','warehouse','W1'),('c3','company','00000000-0000-0000-0000-00000000c001'),('c3','warehouse','*'),('e1','company','*')) z(u, k, r);
insert into public.onec_raw(meta, id, kind, data, removed) select m, i, 'ref', d::jsonb, false from (values
 ('Справочник.Организации','ORG1','{"Наименование":"ТОВ Перша"}'),('Справочник.Организации','ORG2','{"Наименование":"ТОВ Друга"}'),
 ('Справочник.Склады','W1','{"Наименование":"Склад 1"}'),('Справочник.Склады','W2','{"Наименование":"Склад 2"}'),
 ('Справочник.Контрагенты','P1','{"Наименование":"Магазин Секрет"}'),('Справочник.ДоговорыКонтрагентов','K1','{"Наименование":"Договір Секрет"}'),
 ('Справочник.Номенклатура','N1','{"Наименование":"Сир тестовий","Код":"0001","Весовой":"false","ЕдиницаИзмеренияМест":"Справочник.ЕдиницыИзмерения:U2"}'),
 ('Справочник.ЕдиницыИзмерения','U1','{"Наименование":"шт","Коэффициент":"1","Вес":"0.5","Владелец":"Справочник.Номенклатура:N1"}'),
 ('Справочник.ЕдиницыИзмерения','U2','{"Наименование":"ящ","Коэффициент":"10","Вес":"","Владелец":"Справочник.Номенклатура:N1"}')) z(m, i, d);
create function pg_temp.d(m text, i text, no text, org text, wh text, wh2 text, tot text, lines jsonb) returns void language sql as $f$
 insert into public.onec_raw(meta, id, kind, doc_at, removed, data) values ('Документ.' || m, i, 'doc', '2026-12-23 09:00+02', false, jsonb_strip_nulls(jsonb_build_object('Номер', no, 'Проведен', 'true', 'ПометкаУдаления', 'false',
  'Организация', 'Справочник.Организации:' || org, 'PRO1C_Регион', 'Справочник.Регионы:R1', 'Контрагент', case when m <> 'ПеремещениеТоваров' then 'Справочник.Контрагенты:P1' end, 'ДоговорКонтрагента', 'Справочник.ДоговорыКонтрагентов:K1',
  'АдресДоставки', 'вул. Секретна 1', 'Склад', case when m <> 'ПеремещениеТоваров' then 'Справочник.Склады:' || wh end, 'СкладОтправитель', case when m = 'ПеремещениеТоваров' then 'Справочник.Склады:' || wh end,
  'СкладПолучатель', 'Справочник.Склады:' || wh2, 'СуммаДокумента', tot, 'ТЧ.Товары', lines))) $f$;
create function pg_temp.l(q text, pl text, s text) returns jsonb language sql as $f$ select jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('НомерСтроки', '1', 'Номенклатура', 'Справочник.Номенклатура:N1', 'ЕдиницаИзмерения', 'Справочник.ЕдиницыИзмерения:U1', 'Количество', q, 'КоличествоМест', pl, 'Сумма', s, 'СуммаНДС', '0'))) $f$;
select pg_temp.d('РеализацияТоваровУслуг','S1','Р-1','ORG1','W1',null,'600',pg_temp.l('20','2','600'));
select pg_temp.d('РеализацияТоваровУслуг','S2','Р-2','ORG2','W1',null,'300',pg_temp.l('10','1','300'));
select pg_temp.d('ВозвратТоваровОтПокупателя','V1','В-1','ORG1','W1',null,'30',pg_temp.l('1','0','30'));
select pg_temp.d('ПеремещениеТоваров','T1','П-1','ORG1','W1','W1',null,pg_temp.l('30','3','777'));
select pg_temp.d('ПеремещениеТоваров','T2','П-2','ORG1','W1','W2',null,pg_temp.l('40','4','888'));
insert into public.fleet_routes(id, code_1c, code, name) overriding system value values (1,'R1','01','Маршрут 1'),(2,'R2','02','Маршрут 2');
insert into public.fleet_drivers(id, name, user_id) overriding system value values (1,'Водій','00000000-0000-0000-0000-0000000000e1');
insert into public.fleet_shifts(id, no, day, driver_id, route_id, status) overriding system value values (1,'ПЛ-1','2026-12-23',1,1,'closed');
-- маршрут 2: пустые и нечисловые поля один-эс
insert into public.onec_raw(meta, id, kind, doc_at, removed, data) select meta, 'E' || n, kind, doc_at, false, data || jsonb_build_object('Номер', 'Е-' || n, 'PRO1C_Регион', 'Справочник.Регионы:R2', 'СуммаДокумента', tot, 'ТЧ.Товары', pg_temp.l(q, pl, s))
 from public.onec_raw, (values (1,'','20','','600'),(2,'300','','','')
  ,(3,'100','10',' ','100')) z(n, tot, q, pl, s) where id = 'S1';
-- рейс сегодня, маршрут 3: у одной накладной клиента Мара сумма пустая, у клиента Зоря всё заполнено
insert into public.fleet_routes(id, code_1c, code, name) overriding system value values (3,'R3','03','Маршрут 3');
insert into public.counterparties(id, code, name, kind, last_op) overriding system value values (8001,'30000001','Клієнт Мара','buyer','2026-12-20'),(8002,'30000002','Клієнт Зоря','buyer','2026-12-20'),
 (8003,'30000003','Свій постачальник','supplier','2026-12-20'),(8004,'44444444','Чужий постачальник','supplier','2026-12-21'),(8005,'30000005','Головний свій','supplier','2026-12-20'),(8006,'30000006','Головний чужий','supplier','2026-12-20'),
 (8007,'30000007','Чужа організація своя каса','supplier','2026-12-20');
update public.counterparties set parent_id = 8005 where id = 8003; update public.counterparties set parent_id = 8006 where id = 8004;
insert into public.onec_partners(code_1c, code, name, counterparty_id, deleted) values ('Q1','1','Клієнт Мара',8001,false),('Q2','2','Клієнт Зоря',8002,false);
insert into public.onec_raw(meta, id, kind, doc_at, removed, data) select meta, 'T' || n, kind, now(), false, data || jsonb_build_object('Номер', 'Т-' || n, 'PRO1C_Регион', 'Справочник.Регионы:R3', 'Контрагент', 'Справочник.Контрагенты:' || q, 'СуммаДокумента', tot)
 from public.onec_raw, (values (1,'Q1',''),(2,'Q1','100'),(3,'Q2','250')) z(n, q, tot) where id = 'S1';
-- касса: a2 кассир (одна касса, одна организация), a3 то же и открыт справочник «Контрагенты»
insert into auth.users(id, email) select ('00000000-0000-0000-0000-0000000000' || x)::uuid, x || '@test' from unnest(array['a2','a3']) x;
insert into public.app_users(user_id, role, full_name, status, email, sections, is_director) values ('00000000-0000-0000-0000-0000000000a2','member','Касирка','active','a2@test','{}',false),('00000000-0000-0000-0000-0000000000a3','member','Касирка з довідником','active','a3@test','{}',false);
insert into public.user_access(user_id, area, can_view, can_edit) select ('00000000-0000-0000-0000-0000000000' || z.u)::uuid, a, true, false from (values ('a2','cash.journal'),('a3','cash.journal'),('a3','ref.cps')) z(u, a);
insert into public.cash_desks(id, name, currency, balance, active, company_id) values ('00000000-0000-0000-0000-00000000d001','Каса 1','UAH',0,true,null),('00000000-0000-0000-0000-00000000d002','Каса 2','UAH',0,true,null);
insert into public.user_scope(user_id, kind, ref) select ('00000000-0000-0000-0000-0000000000' || z.u)::uuid, k, r from (values ('a2','desk','00000000-0000-0000-0000-00000000d001'),('a2','company','00000000-0000-0000-0000-00000000c001'),
 ('a3','desk','00000000-0000-0000-0000-00000000d001'),('a3','company','00000000-0000-0000-0000-00000000c001')) z(u, k, r);
insert into public.cash_points(id, name, city, desk_id, active) values ('00000000-0000-0000-0000-00000000e001','Точка своя','Місто','00000000-0000-0000-0000-00000000d001',true),('00000000-0000-0000-0000-00000000e002','Точка чужа','Місто','00000000-0000-0000-0000-00000000d002',true);
insert into public.cash_ops(id, desk_id, op_at, direction, kind, amount, counterparty_id, counterparty_name, company_id, entered_by_name) overriding system value values
 (7001,'00000000-0000-0000-0000-00000000d001','2026-12-20 10:00+02','out','supplier',10,8003,null,'00000000-0000-0000-0000-00000000c001','т'),(7002,'00000000-0000-0000-0000-00000000d002','2026-12-20 10:00+02','out','supplier',10,8004,null,'00000000-0000-0000-0000-00000000c002','т'),
 (7003,'00000000-0000-0000-0000-00000000d001','2026-12-20 10:00+02','out','supplier',10,8007,null,'00000000-0000-0000-0000-00000000c002','т'),
 (7004,'00000000-0000-0000-0000-00000000d001','2026-12-20 10:00+02','out','other_out',10,null,'Отримувач свій',null,'т'),(7005,'00000000-0000-0000-0000-00000000d002','2026-12-20 10:00+02','out','other_out',10,null,'Отримувач чужий',null,'т');
select setval(pg_get_serial_sequence('public.fleet_shifts', 'id'), 100);
-- молоко: действующая и аннулированная накладная, в причине номер карты
insert into app_private.milk_sheet(tab, source_file, source_gid, source_at, title, formulas, expected, verified) select g, 'тест', g, now(), (array['Приёмка','Обрат','Реализация','Производство','Жиробаланс','Баланс обрата','Масло','Отчёт','Отчёт 2','ТМЦ'])[g + 1], '[]', 0, true from generate_series(0, 9) g;
insert into app_private.milk_doc(id, no, at, day, partner_1c, partner_name, tariff, grade, form, comment, total, author, token, void_at, void_by, void_note) values
 (1,'ПМ-000001', now() - interval '1 day', (now() at time zone 'Europe/Kyiv')::date - 1, 'P1','Ферма','ЗаНатуру','I сорт','Первая','коментар секрет',1000,'00000000-0000-0000-0000-0000000000b1',gen_random_uuid(),null,null,null),
 (2,'ПМ-000002', now() - interval '1 day', (now() at time zone 'Europe/Kyiv')::date - 1, 'P1','Ферма','ЗаНатуру','I сорт','Первая','',7000,'00000000-0000-0000-0000-0000000000b1',gen_random_uuid(),now(),'00000000-0000-0000-0000-0000000000b1','причина секрет UA213223130000026007233566001');
insert into app_private.milk_entry(id, token, tab, day, author, fields, cells, doc, doc_id, void_at, void_note) overriding system value
 select i, gen_random_uuid(), 0, (now() at time zone 'Europe/Kyiv')::date - 1, '00000000-0000-0000-0000-0000000000b1', jsonb_build_object('who','Ферма','kg',k,'note','нотатка секрет'),
  jsonb_build_array(null,null,'Ферма',null,null,k,3.6,3.1,null,null,null,null,'I сорт',k,10,k * 10), 'ПМ-00000' || i, i, case when i = 2 then now() end, case when i = 2 then 'причина секрет UA213223130000026007233566001' end from (values (1, 100), (2, 700)) z(i, k);
commit;
