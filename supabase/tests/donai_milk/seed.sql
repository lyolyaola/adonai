-- Выдуманные данные: шесть листов таблицы «Молоко» за два дня и запись сайта. Ставится после donai_reports/seed.sql на копию с миграциями milk_*.
set session_replication_role = replica;
insert into auth.users(id, email, email_confirmed_at) values ('00000000-0000-0000-0000-0000000000c1','c1@test.invalid',now()),('00000000-0000-0000-0000-0000000000c2','c2@test.invalid',now()) on conflict do nothing;
insert into public.app_users(user_id, role, full_name, status, email, sections, is_director) values ('00000000-0000-0000-0000-0000000000c1','member','Приймальниця','active','c1@test.invalid','{}',false),('00000000-0000-0000-0000-0000000000c2','member','Річний звіт','active','c2@test.invalid','{}',false) on conflict do nothing;
insert into auth.sessions(id, user_id, aal, created_at, updated_at, refreshed_at) select ('00000000-0000-0000-0000-0000000000' || x)::uuid, ('00000000-0000-0000-0000-0000000000' || x)::uuid, 'aal1', now(), now(), now() from unnest(array['c1','c2']) x on conflict do nothing;
insert into public.user_access(user_id, area, can_view, can_edit) values ('00000000-0000-0000-0000-0000000000c1','milk.docs',true,false),('00000000-0000-0000-0000-0000000000c2','milk.report',true,false);
insert into app_private.milk_sheet(tab, source_file, source_gid, source_at, title, formulas, expected, verified)
 select g, 'ТЕСТ', 1000 + g, '2026-12-22 10:00+02', (array['Молоко','ОБРАТ','Реализация молока','Производство','Жиробаланс','Обрат баланс'])[g + 1], '[]', 0, true from generate_series(0, 5) g on conflict do nothing;
insert into app_private.milk_source(tab, rn, day, cells, fx) values
 (0, 2, '2026-12-20', '["м",1,"Ферма Тестова","I","В",1000,3.5,3,10,3500,1029,1000,"По жиру",1029,10,10290]', '{}'),
 (0, 3, '2026-12-20', '["м",1,"Маршрут Зразок","I","В","500,5",4,3,10,2002,588.8,500,"По жиру",588.8,10,5888]', '{}'),
 (0, 4, '2026-12-19', '["м",1,"Ферма Тестова","I","В",700,3.5,3,10,2450,720,700,"По жиру",720,10,7200]', '{}'),
 (1, 2, '2026-12-20', '["м",1,"Оприбуткування","Завод Б","В",200,2,400]', '{}'),
 (1, 3, '2026-12-20', '["м",1,"Відвантаження","Свиноферма","В",150,3,450]', '{}'),
 (2, 2, '2026-12-20', '["м",1,"Покупець Один","I",null,null,300,3.6,1080,317,3,310,"По жиру",12,3804]', '{}'),
 (2, 3, '2026-12-19', '["м",1,"Покупець Два","I",null,null,100,3.6,360,105,3,103,"По жиру",12,1260]', '{}'),
 (3, 3, '2026-12-20', '["м",1,900,800,250,5,3.5,2.5,600,"Кефір 2,5%",null,2.5,600,600,0,0,0,0,0]', '{}'),
 (3, 4, '2026-12-20', '["м",1,1500,200,100,0,3.5,15,90,"Сметана 15%",null,15,90,90,0,0,0,0,0]', '{}'),
 (4, 3, '2026-12-20', '["м",1,400,3.5,1400]', '{}'), (4, 4, '2026-12-21', '["м",1,590,3.4,2006]', '{}'),
 (5, 2, '2026-12-20', '["м",1,50,200,150,350,0]', '{}'), (5, 3, '2026-12-21', '["м",1,440,0,0,0,0]', '{}');
select app_private.milk_sync_defaults();
set session_replication_role = origin;
