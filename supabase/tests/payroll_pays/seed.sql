-- Выдуманные люди, номера и суммы. Ведомость за листопад 2026 на 1000 (аванс 300), за жовтень на 700, за вересень на 555.
set session_replication_role = replica;
insert into public.cash_desks(id, name, currency, balance, active) values ('00000000-0000-0000-0000-00000000dd01','Каса Завод Тест','UAH',5000,true) on conflict do nothing;
insert into public.employees(id, full_name, position, dept, hired_on, in_timesheet) overriding system value values
 (900301,'Тест Робітник Перший','оператор','Производство','2026-09-01',true),(900302,'Тест Робітник Другий','оператор','Производство','2026-09-01',true) on conflict do nothing;
insert into public.payroll_settings(id, updated_at) values (1, now()) on conflict do nothing;
update public.payroll_settings set pay_contract_1c = 'dg-zavod' where id = 1;
insert into public.payroll_sheets(id, month, status, calc) overriding system value values (900011,'2026-11-01','draft','file'),(900010,'2026-10-01','draft','file'),(900009,'2026-09-01','draft','file'),(900008,'2026-08-01','draft','file'),(900007,'2026-07-01','draft','file'),(900006,'2026-06-01','draft','file');
insert into public.payroll_lines(sheet_id, employee_id, bonus, adv, paid_req) values
 (900011,900301,700,200,500),(900011,900302,600,100,500),(900010,900301,700,0,700),(900009,900301,555,0,555),(900008,900301,500,250,250),(900007,900301,900,185,715),(900006,900301,800,185,615);
insert into public.onec_raw(meta, id, kind, data, removed) values
 ('Справочник.ДоговорыКонтрагентов','dg-zavod','ref','{"Наименование":"Договір Завод Тест"}',false),('Справочник.Контрагенты','cp-vid','ref','{"Наименование":"Відомість Тест "}',false),
 ('Справочник.Кассы','ks1','ref','{"Наименование":"каса Завод Тест"}',false),('Справочник.Пользователи','us1','ref','{"Наименование":"Тест Бухгалтер"}',false) on conflict do nothing;
create or replace function public.zz_req(i text, no text, at timestamptz, amt numeric, note text, dg text default 'dg-zavod', ok boolean default true, due text default '2026-12-20') returns void language sql as $f$
 insert into public.onec_raw(meta, id, kind, doc_at, removed, data) values ('Документ.ЗаявкаНаРасходованиеСредств', i, 'doc', at, false, jsonb_build_object('Номер', no, 'Проведен', ok, 'ПометкаУдаления', false, 'СуммаДокумента', amt, 'Комментарий', note,
  'ДатаРасхода', due || 'T00:00:00', 'Состояние', 'Перечисление.СостоянияОбъектов:Подготовлен', 'БанковскийСчетКасса', 'Справочник.Кассы:ks1', 'Контрагент', 'Справочник.Контрагенты:cp-vid', 'Ответственный', 'Справочник.Пользователи:us1',
  'ТЧ.РасшифровкаПлатежа', jsonb_build_array(jsonb_build_object('СуммаПлатежа', amt, 'ДоговорКонтрагента', 'Справочник.ДоговорыКонтрагентов:' || dg)))) $f$;
-- lines: [{"r": заявка, "a": сумма}] — строки расшифровки; base — заявка в шапке
create or replace function public.zz_rko(i text, no text, at timestamptz, amt numeric, base text, lines jsonb default '[]') returns void language sql as $f$
 insert into public.onec_raw(meta, id, kind, doc_at, removed, data) values ('Документ.РасходныйКассовыйОрдер', i, 'doc', at, false, jsonb_build_object('Номер', no, 'Проведен', true, 'СуммаДокумента', amt, 'ДокументОснование', case when base is not null then 'Документ.ЗаявкаНаРасходованиеСредств:' || base end,
  'ТЧ.РасшифровкаПлатежа', (select coalesce(jsonb_agg(jsonb_build_object('СуммаПлатежа', (l->>'a')::numeric, 'ДокументПланированияПлатежа', 'Документ.ЗаявкаНаРасходованиеСредств:' || (l->>'r'))), '[]') from jsonb_array_elements(lines) l)));
 insert into public.cash_ops(desk_id, op_at, direction, kind, amount, purpose, onec_id, onec_no, onec_op, contract_1c, doc_no, entered_by_name) values ('00000000-0000-0000-0000-00000000dd01', at, 'out', 'supplier', amt, 'Договір: Завод Тест', i, no, 'ОплатаПоставщику', 'dg-zavod', abs(hashtext(i)), 'один-эс') $f$;
select public.zz_req('q-adv','З-АВ','2026-12-08 10:00+02',300,'аванс за листопад 2026р.'), public.zz_req('q-main','З-11','2026-12-24 13:40+02',1000,'11','dg-zavod',true,'2026-09-15');
select public.zz_req('q-foreign','З-ЧУЖ','2026-12-20 10:00+02',1000,'11','dg-other'), public.zz_req('q-off','З-НЕПР','2026-12-21 10:00+02',1000,'11','dg-zavod',false), public.zz_req('q-misc','З-ПРОЧ','2026-12-11 10:00+02',17,'');
select public.zz_rko('k-adv','РК-АВ','2026-12-07 20:00+02',300,'q-adv');
-- жовтень: в комментарии нет месяца, сумма ровно как в ведомости; выплата двумя ордерами, второй — вместе с чужой заявкой
select public.zz_req('q-oct','З-10','2026-11-24 10:00+02',700,'зарплата завод');
select public.zz_rko('k-o1','РК-1','2026-11-24 12:00+02',200,'q-oct'), public.zz_rko('k-o2','РК-2','2026-11-25 12:00+02',510,null,'[{"r":"q-oct","a":500},{"r":"q-foreign","a":10}]');
-- вересень: заявки не было, ордер ровно на сумму
select public.zz_rko('k-s','РК-9','2026-10-20 12:00+02',555,null);
