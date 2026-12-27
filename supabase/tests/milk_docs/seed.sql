-- Выдуманные данные поверх копии устройства рабочей базы. Пользователи: владелец, молоко (все), молоко узкий (одна организация и склад),
-- молоко без права на поступления, смотрит без правки, директор, без прав, отключён.
begin;
set session_replication_role = replica;
insert into auth.users(id, email) select ('00000000-0000-0000-0000-0000000000' || x)::uuid, x || '@test' from unnest(array['a1','b1','b2','b3','b4','b5','b6','b7']) x;
insert into public.app_users(user_id, role, full_name, status, email, sections, is_director) values
 ('00000000-0000-0000-0000-0000000000a1','owner','Владелец','active','a1@test','{}',false),
 ('00000000-0000-0000-0000-0000000000b1','member','Молоко','active','b1@test','{}',false),
 ('00000000-0000-0000-0000-0000000000b2','member','Узкий','active','b2@test','{}',false),
 ('00000000-0000-0000-0000-0000000000b3','member','Без поступлений','active','b3@test','{}',false),
 ('00000000-0000-0000-0000-0000000000b4','member','Смотрит','active','b4@test','{}',false),
 ('00000000-0000-0000-0000-0000000000b5','member','Директор','active','b5@test','{}',true),
 ('00000000-0000-0000-0000-0000000000b6','member','Без прав','active','b6@test','{}',false),
 ('00000000-0000-0000-0000-0000000000b7','member','Отключён','disabled','b7@test','{}',false);
insert into public.user_access(user_id, area, can_view, can_edit)
 select ('00000000-0000-0000-0000-0000000000' || u)::uuid, ar, true, ed from (values
  ('b1','milk.docs',true),('b1','doc.receipt',false),('b2','milk.docs',true),('b2','doc.receipt',false),('b3','milk.docs',true),
  ('b4','milk.docs',false),('b4','doc.receipt',false),('b5','milk.docs',true),('b5','doc.receipt',false),('b6','doc.receipt',false),('b7','milk.docs',true),('b7','doc.receipt',false)) z(u, ar, ed);
insert into public.bank_companies(id, tax_id, name, active, token_secret_name) values
 ('00000000-0000-0000-0000-00000000c001','11111111','ТОВ Перша',true,'t1'),('00000000-0000-0000-0000-00000000c002','22222222','ТОВ Друга',true,'t2');
insert into public.user_scope(user_id, kind, ref) select ('00000000-0000-0000-0000-0000000000' || u)::uuid, k, r from (values
  ('b1','company','*'),('b1','warehouse','*'),('b2','company','00000000-0000-0000-0000-00000000c001'),('b2','warehouse','W1'),
  ('b3','company','*'),('b3','warehouse','*'),('b4','company','*'),('b4','warehouse','*'),('b5','company','*'),('b5','warehouse','*'),('b6','company','*'),('b6','warehouse','*'),('b7','company','*'),('b7','warehouse','*')) z(u, k, r);
insert into public.onec_orgs(code_1c, company_id, name, deleted) values ('ORG1','00000000-0000-0000-0000-00000000c001','ТОВ Перша',false),('ORG2','00000000-0000-0000-0000-00000000c002','ТОВ Друга',false);
insert into public.onec_warehouses(code_1c, name) values ('W1','Склад 1'),('W2','Склад 2');
insert into public.onec_partners(code_1c, code, name, deleted) values ('P1','0001','Ферма Тестова',false),('P2','0002','Маршрут Зразок',false),('P3','0003','Видалений',true);
insert into public.onec_contracts(code_1c, partner_1c, name, kind, deleted) values ('K1','P1','Молоко','С поставщиком',false),('K2','P2','Молоко 2','С поставщиком',false);
insert into public.onec_raw(meta, id, kind, data, removed) values
 ('Справочник.Организации','ORG1','ref','{"Наименование":"ТОВ Перша"}',false),('Справочник.Организации','ORG2','ref','{"Наименование":"ТОВ Друга"}',false),
 ('Справочник.Склады','W1','ref','{"Наименование":"Склад 1"}',false),('Справочник.Склады','W2','ref','{"Наименование":"Склад 2"}',false),
 ('Справочник.Контрагенты','P1','ref','{"Наименование":"Ферма Тестова"}',false),('Справочник.Контрагенты','P2','ref','{"Наименование":"Маршрут Зразок"}',false),
 ('Справочник.Подразделения','G1','ref','{"Наименование":"ГП тест"}',false),('Справочник.ДоговорыКонтрагентов','K1','ref','{"Наименование":"Молоко"}',false);
create function pg_temp.d(i text, no text, at timestamptz, org text, wh text, cp text, lines jsonb, posted boolean, del boolean, tot numeric, rem boolean) returns void language sql as $f$
 insert into public.onec_raw(meta, id, kind, doc_at, removed, data) values ('Документ.ПоступлениеТоваровУслуг', i, 'doc', at, rem, jsonb_build_object('Номер', no, 'Организация', 'Справочник.Организации:' || org,
  'Склад', '', 'СкладОрдер', 'Справочник.Склады:' || wh, 'Контрагент', 'Справочник.Контрагенты:' || cp, 'Подразделение', 'Справочник.Подразделения:G1', 'ДоговорКонтрагента', 'Справочник.ДоговорыКонтрагентов:K1',
  'Проведен', posted, 'ПометкаУдаления', del, 'СуммаДокумента', tot, 'ВидОперации', 'Перечисление.ВидыОперацийПоступлениеТоваровУслуг:ПокупкаКомиссия', 'ТЧ.Товары', '[]'::jsonb, 'ТЧ.Молоко', lines)) $f$;
select pg_temp.d('M1','Т-1','2026-12-15 08:00+02','ORG1','W1','P1','[{"НомерСтроки":1,"НатКГ":100,"Жирность":4,"СуммаМолоко":1400},{"НомерСтроки":2,"НатКГ":300,"Жирность":3.6,"СуммаМолоко":3600}]',true,false,5000,false);
select pg_temp.d('M2','Т-1','2026-12-15 09:00+02','ORG2','W1','P2','[{"НомерСтроки":1,"НатКГ":50,"Жирность":3.4,"СуммаМолоко":700}]',true,false,700,false);          -- тот же номер, другая организация
select pg_temp.d('M3','Т-3','2026-12-16 09:00+02','ORG1','W2','P2','[{"НомерСтроки":1,"НатКГ":70,"Жирность":3.4,"СуммаМолоко":900}]',true,false,900,false);          -- другой склад
select pg_temp.d('M4','Т-4','2026-12-16 10:00+02','ORG1','W1','P1','[{"НомерСтроки":1,"НатКГ":80,"Жирность":3.4,"СуммаМолоко":0}]',true,false,0,false);              -- нет суммы
select pg_temp.d('M5','Т-5','2026-12-17 10:00+02','ORG1','W1','P1','[{"НомерСтроки":1,"НатКГ":"","Жирность":"","СуммаМолоко":""}]',true,false,0,false);              -- пустые текстом
select pg_temp.d('M6','Т-6','2026-12-17 11:00+02','ORG1','W1','P1','[{"НомерСтроки":1,"НатКГ":90,"Жирность":3.4,"СуммаМолоко":1000}]',true,true,1000,false);        -- помечен на удаление
select pg_temp.d('M7','Т-7','2026-12-17 12:00+02','ORG1','W1','P1','[{"НомерСтроки":1,"НатКГ":91,"Жирность":3.4,"СуммаМолоко":1001}]',false,false,1001,false);      -- не проведён
select pg_temp.d('M8','Т-8','2026-12-17 13:00+02','ORG1','W1','P1','[{"НомерСтроки":1,"НатКГ":92,"Жирность":3.4,"СуммаМолоко":1002}]',true,false,1002,true);        -- исчез из один-эс
select pg_temp.d('M9','Т-9','2026-12-18 23:59:59+02','ORG1','W1','P3','[{"НомерСтроки":1,"НатКГ":10,"Жирность":3.4,"СуммаМолоко":100}]',true,false,250,false);     -- конец суток, итог документа больше суммы молока
select pg_temp.d('MA','Т-10','2026-03-05 10:00+02','ORG1','W1','P1','[{"НомерСтроки":1,"НатКГ":11,"Жирность":3.4,"СуммаМолоко":110}]',true,false,110,false);        -- старый период
select pg_temp.d('MB','Т-11','2026-12-15 10:00+02','ORG1','W1','P1','[]',true,false,500,false);                                                                      -- поступление без молока
-- пагинация: 230 накладных в июле
insert into public.onec_raw(meta, id, kind, doc_at, removed, data) select meta, 'J' || g, kind, '2026-07-01 06:00+03'::timestamptz + g * interval '1 hour', false, data || jsonb_build_object('Номер', 'И-' || g)
 from public.onec_raw, generate_series(1, 230) g where id = 'M1' and meta like 'Документ.%';
commit;
