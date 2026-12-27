-- Выдуманные данные поверх копии устройства рабочей базы. Дни считаются от сегодняшнего, чтобы проверки не устаревали.
begin;
set session_replication_role = replica;
insert into auth.users(id, email) select ('00000000-0000-0000-0000-0000000000' || x)::uuid, x || '@test' from unnest(array['a1','b1','b5','b6']) x;
insert into public.app_users(user_id, role, full_name, status, email, sections, is_director) values
 ('00000000-0000-0000-0000-0000000000a1','owner','Владелец','active','a1@test','{}',false),('00000000-0000-0000-0000-0000000000b1','member','Молоко','active','b1@test','{}',false),
 ('00000000-0000-0000-0000-0000000000b5','member','Директор','active','b5@test','{}',true),('00000000-0000-0000-0000-0000000000b6','member','Без прав','active','b6@test','{}',false);
insert into public.user_access(user_id, area, can_view, can_edit) select ('00000000-0000-0000-0000-0000000000b1')::uuid, ar, true, true from unnest(array['milk.docs','milk.check','milk.report','doc.receipt']) ar;
insert into public.user_scope(user_id, kind, ref) values ('00000000-0000-0000-0000-0000000000b1','company','*'),('00000000-0000-0000-0000-0000000000b1','warehouse','*');
insert into public.onec_partners(code_1c, code, name, deleted) values ('P1','0001','Ферма Тестова',false),('P2','0002','Маршрут Зразок',false);
insert into app_private.milk_sheet(tab, source_file, source_gid, source_at, title, formulas, expected, verified)
 select g, 'ТЕСТ-ТАБЛИЦА', 1000 + g, now() - interval '3 days', (array['Молоко','ОБРАТ','Реализация молока','Производство','Жиробаланс','Обрат баланс'])[g + 1], '["=J{0}/3,4","=F{0}*G{0}"]', 0, true from generate_series(0, 5) g;
insert into app_private.milk_name_map(name, partner_1c, how) values ('Ферма','P1','тест'),('Маршрут','P2','тест');
create temp table dd as select (now() at time zone 'Europe/Kyiv')::date t;
-- прежняя копия: 40 дней по две поставки, последний день — позавчера
insert into app_private.milk_source(tab, rn, day, cells, fx) values (0, 1, null, '[null,"Дата","Поставщик","Сорт","Форма","Масса, натур. кг","Жирность","Белок","Цена для В.Г.","Жироединицы","Базис по жиру","Базис по ж/б\n\n","Тип цен за молоко","База по типу цен","Цена","Сумма","комент","комент2"]', '{}');
insert into app_private.milk_source(tab, rn, day, cells, fx)
 select 0, 1 + n, d, jsonb_build_array('місяць', d - date '1899-12-30', who, 'I сорт', 'Вторая', kg, 3.4, 3, 10, kg * 3.4, kg, kg, 'По жиру', kg, 10, kg * 10, null, 'Водій ' || n), '{"10":0,"15":1}'
 from (select n, (select t from dd) - 42 + (n + 1) / 2 d, case when n % 2 = 1 then 'Ферма' else 'Маршрут' end who, 1000 + n kg from generate_series(1, 80) n) z;
insert into app_private.milk_flags(tab, rn, col, reason, calc) values (0, 10, 5, 'diff', 7), (0, 20, 5, 'diff', 8), (0, 81, 7, 'pair', null);
select setval(pg_get_serial_sequence('app_private.milk_entry', 'id'), 100);
-- те же поставки в один-эс, плюс вчерашние (в копии их ещё нет)
insert into public.onec_raw(meta, id, kind, doc_at, removed, at, data)
 select 'Документ.ПоступлениеТоваровУслуг', 'M' || n, 'doc', d, false, now(), jsonb_build_object('Номер', 'Т-' || n, 'Дата', d::text, 'Контрагент', 'Справочник.Контрагенты:' || case when n % 2 = 1 then 'P1' else 'P2' end,
  'Проведен', true, 'ПометкаУдаления', false, 'ТЧ.Молоко', jsonb_build_array(jsonb_build_object('НатКГ', 1000 + n, 'СуммаМолоко', (1000 + n) * 10)))
 from (select n, (select t from dd) - 42 + (n + 1) / 2 d from generate_series(1, 82) n) z where d <= (select t from dd) - 1 and d >= '2026-01-01';
commit;
set session_replication_role = origin;
select app_private.milk_sync_defaults();
