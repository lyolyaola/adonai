-- Выдуманная история точек поверх cash_to_1c/seed.sql: выручка, расходы двумя документами, зарплата по заявкам.
set session_replication_role = replica;
insert into public.onec_raw(meta, id, kind, data) values ('Справочник.Подразделения','d1','ref','{"Наименование":"тт Ромашка"}'),('Справочник.Подразделения','d2','ref','{"Наименование":"тт Липа"}'),('Справочник.Подразделения','d3','ref','{"Наименование":"тт Нова"}'),('Справочник.Подразделения','d4','ref','{"Наименование":"тт Без складу"}'),
 ('Справочник.Склады','w3','ref','{"Наименование":"ТТ Липа"}'),
 ('Справочник.Номенклатура','n1x','ref','{"Наименование":"Хоз. нужди"}'),('Справочник.Номенклатура','n2x','ref','{"Наименование":"ЗП общая"}'),('Справочник.Номенклатура','n3x','ref','{"Наименование":"Проездные"}'),('Справочник.Номенклатура','n4x','ref','{"Наименование":"ГСМ ф2"}'),
 ('Справочник.СтатьиЗатрат','z1','ref','{"Наименование":"Хоз нужды"}'),('Справочник.СтатьиЗатрат','z2','ref','{"Наименование":"Інші витрати"}'),('Справочник.СтатьиЗатрат','z3','ref','{"Наименование":"ГСМ"}'),
 ('Справочник.Контрагенты','pz','ref','{"Наименование":"Витрати Марія"}'),('Справочник.Контрагенты','pf','ref','{"Наименование":"Витрати Ольга"}'),
 ('Справочник.ДоговорыКонтрагентов','cz','ref','{"Наименование":"Затраты подразделения Розница","ВестиПоДокументамРасчетовСКонтрагентом":true}'),('Справочник.ДоговорыКонтрагентов','cf','ref','{"Наименование":"Расходы фирми","ВестиПоДокументамРасчетовСКонтрагентом":true}');
insert into public.counterparties(id, code, name, kind) overriding system value values (9020,'30000020','Витрати Марія','supplier'),(9021,'30000021','Витрати Ольга','supplier');
insert into public.onec_partners(code_1c, code, name, counterparty_id) values ('pz','020','Витрати Марія',9020),('pf','021','Витрати Ольга',9021);
insert into public.onec_contracts(code_1c, partner_1c, org_1c, code, name, kind, deleted) values ('cz','pz','org-1','Дз','Затраты подразделения Розница','С поставщиком',false),('cf','pf','org-1','Дф','Расходы фирми','С поставщиком',false);
insert into public.onec_warehouses(code_1c, no, name) values ('w3','3','ТТ Липа');
insert into public.onec_persons(code_1c, code, name) values ('s1','11','Козак Таня'),('s2','12','Мельник Оля'),('s3','13','Козак Таня');
set session_replication_role = origin;

create or replace function public.t_vn(p_id text, p_day timestamptz, dep text, skl text, ct text, cp text, nom text, st text, txt text, amt numeric, p_removed boolean default false) returns void language sql as $f$
  select public.t_doc('ПоступлениеТоваровУслугВНТТ', p_id, p_day, jsonb_build_object('Номер', 'У-' || p_id, 'ВидОперации', 'Перечисление.В:ОтПоставщика', 'Организация', 'Справочник.Организации:org-1', 'Подразделение', 'Справочник.Подразделения:' || dep, 'Склад', 'Справочник.Склады:' || skl,
    'Контрагент', 'Справочник.Контрагенты:' || cp, 'ДоговорКонтрагента', 'Справочник.ДоговорыКонтрагентов:' || ct, 'СуммаДокумента', amt,
    'ТЧ.Услуги', jsonb_build_array(jsonb_build_object('НомерСтроки', 1, 'Номенклатура', 'Справочник.Номенклатура:' || nom, 'СтатьяЗатрат', 'Справочник.СтатьиЗатрат:' || st, 'Содержание', txt, 'Подразделение', 'Справочник.Подразделения:' || dep, 'Количество', 1, 'Цена', amt, 'Сумма', amt))), p_removed) $f$;
create or replace function public.t_cost(p_id text, p_day timestamptz, dep text, skl text, ct text, cp text, nom text, st text, txt text, amt numeric, dds text default 'i3') returns void language sql as $f$
  select public.t_vn('v' || p_id, p_day - interval '1 minute', dep, skl, ct, cp, nom, st, txt, amt),
    public.t_cash(false, p_id, p_day, 'ОплатаПоставщику', 'k1', 'Справочник.Контрагенты:' || cp, ct, amt, jsonb_build_object('Подразделение', 'Справочник.Подразделения:' || dep, 'Основание', 'Договір: ' || (select c.name from public.onec_contracts c where c.code_1c = ct),
      'ТЧ.РасшифровкаПлатежа', jsonb_build_array(jsonb_build_object('НомерСтроки', 1, 'ДоговорКонтрагента', 'Справочник.ДоговорыКонтрагентов:' || ct, 'СуммаПлатежа', amt, 'СуммаВзаиморасчетов', amt, 'ДокументРасчетовСКонтрагентом', 'Документ.ПоступлениеТоваровУслугВНТТ:v' || p_id, 'СтатьяДвиженияДенежныхСредств', 'Справочник.СтатьиДвиженияДенежныхСредств:' || dds)))) $f$;
create or replace function public.t_req(p_id text, p_day timestamptz, dep text, fiz text, amt numeric, ok boolean default true) returns void language sql as $f$
  select public.t_doc('ЗаявкаНаРасходованиеСредств', p_id, p_day, jsonb_build_object('Номер', 'ЗР-' || p_id, 'ВидОперации', 'Перечисление.В:ПеречислениеЗП', 'Проведен', ok, 'ЦФО', 'Справочник.Подразделения:' || dep, 'Получатель', 'Справочник.ФизическиеЛица:' || fiz, 'СуммаДокумента', amt)) $f$;
create or replace function public.t_pay(p_id text, p_day timestamptz, dep text, fiz text, nm text, amt numeric, req text, p_removed boolean default false) returns void language sql as $f$
  select public.t_doc('ВыплатаЗарплатыВРознице', p_id, p_day, jsonb_strip_nulls(jsonb_build_object('Номер', 'ЗП-' || p_id, 'БанковскийСчетКасса', 'Справочник.Кассы:k1', 'Организация', 'Справочник.Организации:org-1', 'Подразделение', 'Справочник.Подразделения:' || dep, 'СуммаДокумента', amt, 'КраткийСоставДокумента', nm,
    'ДокументОснование', 'Документ.ЗаявкаНаРасходованиеСредств:' || req, 'СтатьяДвиженияДенежныхСредств', 'Справочник.СтатьиДвиженияДенежныхСредств:i2',
    'ТЧ.РаботникиОрганизации', jsonb_build_array(jsonb_build_object('НомерСтроки', 1, 'ФизЛицо', 'Справочник.ФизическиеЛица:' || fiz, 'Сумма', amt)))), p_removed) $f$;

select public.t_cash(true, 'rv1', now() - interval '14 days', 'ПриходДенежныхСредствРозничнаяВыручка', 'k1', 'Справочник.Склады:w1', null, 700, '{"Подразделение":"Справочник.Подразделения:d1"}'),
  public.t_cash(true, 'rv3', now() - interval '14 days', 'ПриходДенежныхСредствРозничнаяВыручка', 'k1', 'Справочник.Склады:w2', null, 700, '{"Подразделение":"Справочник.Подразделения:d3"}');
-- Ромашка: хозяйственное и помощница; Липа: проезд на другого подставного и хозяйственное
select public.t_cost('e1', now() - interval '14 days', 'd1', 'w1', 'cz', 'pz', 'n1x', 'z1', 'Хоз. нужди  тряпка', 50), public.t_cost('e2', now() - interval '13 days', 'd1', 'w1', 'cz', 'pz', 'n2x', 'z2', 'ЗП общая помощница', 200),
  public.t_cost('e3', now() - interval '12 days', 'd2', 'w3', 'cf', 'pf', 'n3x', 'z2', 'Проездные', 40, 'i1'), public.t_cost('e4', now() - interval '11 days', 'd2', 'w3', 'cf', 'pf', 'n1x', 'z2', 'хоз товари', 60, 'i1');
select public.t_req('q0', now() - interval '13 days', 'd1', 's1', 900), public.t_pay('zp0', now() - interval '12 days', 'd1', 's1', 'Козак Т.В.', 900, 'q0'), public.t_req('q1', now() - interval '2 days', 'd1', 's1', 1000), public.t_req('q9', now() - interval '3 days', 'd2', 's1', 1000), public.t_req('q8', now() - interval '3 days', 'd1', 's2', 1000);
select app_private.onec_cash_sync(3000), app_private.settle_run();
