-- Полностью выдуманные данные: карты, платёжки и покупки. Поверх данных стенда (adonai-qa, tests/seed_stand.sql). Настоящих выписок, сумм и номеров здесь нет.
begin;
set session_replication_role = replica;
insert into public.app_users(user_id, role, full_name, status, email, sections, is_director, is_admin, is_accountant, created_at, requested_sections) select ('00000000-0000-0000-0000-0000000000' || u)::uuid, 'member', n, st, u || '@test.invalid', '{}', d, a, b, now(), '{}'
 from (values ('d1','Тест Директор','active',true,false,false),('e1','Тест Адміністратор','active',false,true,false),('e2','Тест Бухгалтер','active',false,false,true),('e3','Тест Заблокований','disabled',false,true,true)) z(u,n,st,d,a,b) on conflict (user_id) do nothing;
insert into public.user_access(user_id, area, can_view, can_edit) select ('00000000-0000-0000-0000-0000000000' || u)::uuid, a, true, true from (values ('e2'),('b2')) z(u), (values ('bank.journal'),('bank.accounts'),('data.free_text'),('data.iban'),('ref.cps')) y(a) on conflict do nothing;
insert into public.user_scope(user_id, kind, ref) values ('00000000-0000-0000-0000-0000000000e2'::uuid, 'company', '*') on conflict do nothing;
insert into public.bank_companies(id, tax_id, name, active, token_secret_name) values ('00000000-0000-0000-0000-00000000c009','00000000','Тест-заглушка карт',false,'t9') on conflict do nothing;
insert into public.expense_items(id, name_ru, name_uk, name_en, sort, active, grp, in_costs) overriding system value values (107,'Топливо тест','Паливо','Fuel',1,true,'Т',true),(108,'Ремонт тест','Ремонт','Repair',2,true,'Т',true),(109,'Старая статья','Стара','Old',3,false,'Т',true) on conflict do nothing;
insert into public.onec_raw(meta, id, kind, data, removed) values
 ('Справочник.Организации','ORGM','ref','{"Наименование":"_"}',false),
 ('Справочник.Подразделения','G2','ref','{"Наименование":"Гараж Тест"}',false),
 ('Справочник.Контрагенты','P2','ref','{"Наименование":"АЗС Приклад"}',false),
 ('Справочник.БанковскиеСчета','CARD1','ref','{"Наименование":"Карта ОСНОВНАЯ ТЕСТ**11","Владелец":"Справочник.Организации:ORGM"}',false),
 ('Справочник.БанковскиеСчета','CARD2','ref','{"Наименование":"Карта РЕМОНТ-ТЕСТ**22","Владелец":"Справочник.Организации:ORGM"}',false),
 ('Справочник.БанковскиеСчета','ACC1','ref','{"Наименование":"Рахунок Тест","Владелец":"Справочник.Организации:ORG1"}',false),
 ('Справочник.БанковскиеСчета','CPCARD','ref','{"Наименование":"Поповнення карт","Владелец":"Справочник.Контрагенты:P2"}',false) on conflict do nothing;
create or replace function pg_temp.pay(i text, k text, no text, d text, amt text, acc text, posted text default 'true', op text default 'ВидыОперацийППИсходящее:ОплатаПоставщику') returns void language sql as $f$
 insert into public.onec_raw(meta, id, kind, doc_at, removed, data) values ('Документ.' || k, i, 'doc', (d || ' 12:00')::timestamp at time zone 'Europe/Kyiv', false, jsonb_build_object('Номер', no, 'Дата', d || 'T12:00:00', 'Проведен', posted::boolean, 'ПометкаУдаления', false,
  'СуммаДокумента', case when amt = '' then to_jsonb(''::text) else to_jsonb(amt::numeric) end, 'СчетОрганизации', case when acc is null then null else 'Справочник.БанковскиеСчета:' || acc end, 'Организация', 'Справочник.Организации:ORGM', 'Контрагент', 'Справочник.Контрагенты:P2', 'Подразделение', 'Справочник.Подразделения:G2', 'ВидОперации', 'Перечисление.' || op)) on conflict do nothing $f$;
select pg_temp.pay('PC1','ПлатежноеПоручениеИсходящее','К-1','2026-12-05','1200.50','CARD1');
select pg_temp.pay('PC2','ПлатежноеПоручениеИсходящее','К-2','2026-12-08','300','CARD1');         -- по выписке 07.12: только подсказка
select pg_temp.pay('PC3','ПлатежноеПоручениеИсходящее','К-3','2026-12-10','77','CARD1','false');   -- не проведён
select pg_temp.pay('PC4','ПлатежноеПоручениеИсходящее','К-4','2026-12-11','5000','CARD1','true','ВидыОперацийППИсходящее:ПереводНаДругойСчет');
select pg_temp.pay('PC5','ПлатежноеПоручениеИсходящее','К-5','2026-12-12','','CARD1');             -- пустая сумма один-эс
select pg_temp.pay('PC6','ПлатежноеПоручениеВходящее','К-6','2026-12-13','150','CARD1','true','ВидыОперацийПоступлениеБезналичныхДенежныхСредств:ВозвратДенежныхСредствПоставщиком');
select pg_temp.pay('PC7','ПлатежноеПоручениеИсходящее','К-7','2026-12-14','640','CARD2');           -- другая карта
select pg_temp.pay('PK1','РасходныйКассовыйОрдер','РКО-1','2026-12-15','910',null);                 -- та же трата проведена через кассу
insert into public.persons(id, full_name, tax_id) overriding system value values (9001,'Тест Власник','2222222222') on conflict do nothing;
update public.bank_companies set tax_id = '2222222222' where id = '00000000-0000-0000-0000-00000000c002';
update public.app_users set person_id = 9001 where user_id = '00000000-0000-0000-0000-0000000000a1';
commit;
