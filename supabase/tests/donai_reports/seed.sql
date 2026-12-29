-- Выдуманные данные для проверки отчётов Donai. Ставится на отдельную копию базы.
set session_replication_role = replica;
insert into auth.users(id, email, email_confirmed_at) select ('00000000-0000-0000-0000-0000000000' || x)::uuid, x || '@test.invalid', now() from unnest(array['b1','b2','b3','b4']) x on conflict do nothing;
insert into public.app_users(user_id, role, full_name, status, email, sections, is_director) values
 ('00000000-0000-0000-0000-0000000000b1','owner','Власниця','active','b1@test.invalid','{}',false),('00000000-0000-0000-0000-0000000000b2','member','Комірник','active','b2@test.invalid','{}',false),
 ('00000000-0000-0000-0000-0000000000b3','member','Без доступу','active','b3@test.invalid','{}',false),('00000000-0000-0000-0000-0000000000b4','member','Бухгалтер одної','active','b4@test.invalid','{}',false)
 on conflict (user_id) do update set role = excluded.role, status = excluded.status;
insert into auth.sessions(id, user_id, aal, created_at, updated_at, refreshed_at) select ('00000000-0000-0000-0000-0000000000' || x)::uuid, ('00000000-0000-0000-0000-0000000000' || x)::uuid, 'aal1', now(), now(), now() from unnest(array['b1','b2','b3','b4']) x on conflict do nothing;
delete from app_private.sec_state where key = 'code_required';
insert into public.user_access(user_id, area, can_view, can_edit) values ('00000000-0000-0000-0000-0000000000b2','doc.move',true,false),('00000000-0000-0000-0000-0000000000b4','acc.ledger',true,false),('00000000-0000-0000-0000-0000000000b4','acc.reports',true,false),('00000000-0000-0000-0000-0000000000b4','salary.sheet',true,false),('00000000-0000-0000-0000-0000000000b4','salary.bank',true,false),('00000000-0000-0000-0000-0000000000b4','spend.all',true,false) on conflict do nothing;
insert into public.bank_companies(id, tax_id, name, token_secret_name) values ('aaaaaaaa-0000-0000-0000-000000000001','1111111111','ФОП Перший','x1'),('aaaaaaaa-0000-0000-0000-000000000002','2222222222','ТОВ Другий','x2') on conflict do nothing;
insert into public.user_scope(user_id, kind, ref) values ('00000000-0000-0000-0000-0000000000b4','company','aaaaaaaa-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-0000000000b2','warehouse','*'),('00000000-0000-0000-0000-0000000000b2','company','*') on conflict do nothing;
insert into public.gl_accounts(code, name_uk, name_ru, name_en, kind, sort) values ('311','Рахунок','Счёт в банке','Account','A',1),('301','Каса','Касса','Cash','A',2),('631','Постачальники','Поставщики','Suppliers','P',3) on conflict do nothing;
insert into app_private.gl_lines(d, dt, ct, amount, company_id) values ('2026-11-20','311','631',500,'aaaaaaaa-0000-0000-0000-000000000001'),('2026-12-05','631','311',300,'aaaaaaaa-0000-0000-0000-000000000001'),('2026-12-06','311','301',100,'aaaaaaaa-0000-0000-0000-000000000001'),('2026-12-07','631','311',7000,'aaaaaaaa-0000-0000-0000-000000000002');
insert into public.cash_desks(id, name) values ('dddddddd-0000-0000-0000-000000000001','Каса Тест') on conflict do nothing;
insert into public.cash_ops(desk_id, op_at, direction, amount, kind, counterparty_name, purpose) values
 ('dddddddd-0000-0000-0000-000000000001','2026-12-03 10:00+02','out',1000,'accountable','Дубова Олена','на папір'),('dddddddd-0000-0000-0000-000000000001','2026-12-10 10:00+02','in',400,'accountable_return','Дубова Олена',''),('dddddddd-0000-0000-0000-000000000001','2026-12-04 10:00+02','out',50,'accountable','Лісовий Іван','');
insert into public.crews(id, driver_name, default_loader_name) overriding system value values (901,'Водій Перший','Вантажник Один'),(902,'Водій Другий','');
insert into public.crew_days(crew_id, day, route_name, loader_name, loader_pay, paid_at) values (901,'2026-12-28','Маршрут А','Вантажник Один',600,now()),(902,'2026-12-28','Маршрут Б','Вантажник Два',700,null);
insert into public.crew_days(crew_id, day, loader_mode, loader_pay, loader_hours) values (902,'2026-12-27','none',0,0);
insert into public.expense_docs(doc_no, doc_day, org_name, cost_total, debit_total, rko_total, comment) values ('УР-1','2026-12-10','ФОП Перший',250,250,250,'папір');
insert into public.fixed_assets(name, dept, initial_cost, useful_months, monthly_depr, start_date) values ('Холодильник','Склад',3600,36,100,'2026-10-15');
insert into public.fleet_vehicles(id, code_1c, name, plate) overriding system value values (801,'v1','Машина Біла','АА0001ВВ'),(802,'v2','Машина Синя','АА0002ВВ');
insert into public.fleet_drivers(id, code_1c, name) overriding system value values (701,'d1','Водій Перший');
insert into public.fleet_shifts(id, day, driver_id, vehicle_id, status, start_odo, end_odo, ended_at) overriding system value values (601,'2026-12-28',701,801,'closed',100,180,now()),(602,'2026-12-27',701,802,'accepted',10,30,now());
insert into public.fleet_shift_costs(shift_id, vehicle_id, kind, amount, liters, pay) values (601,801,'fuel',400,8,'cash');
insert into public.spend_requests(source_account, status, source_kind, company_id, amount, recipient_name, purpose, pay_by) values ('UA000000000000000000000000001','approved','bank','aaaaaaaa-0000-0000-0000-000000000001',900,'Постачальник А','товар',(now() at time zone 'Europe/Kyiv')::date + 2),('UA000000000000000000000000002','pending','bank','aaaaaaaa-0000-0000-0000-000000000002',8000,'Постачальник Б','товар',(now() at time zone 'Europe/Kyiv')::date - 3);
insert into public.bank_connections(name, owner_tax_id, account, company_id) values ('Рахунок', '1111111111', 'UA000000000000000000000000001','aaaaaaaa-0000-0000-0000-000000000001');
insert into public.payroll_rules(valid_from, mzp, mzp_hour, pdfo, vz, esv, esv_max_mzp, night_k, source) values ('2026-01-01',8647,52,18,5,22,20,1.2,'тест');
insert into public.employees(id, full_name, position, in_timesheet) overriding system value values (8001,'Лісова Марія Петрівна','Оператор',true),(8002,'Дубова Олена Іванівна','Мийниця',true);
insert into public.employee_rates(employee_id, from_month, rate) values (8001,'2026-01-01',100);
insert into public.timesheet(employee_id, day, hours, night) values (8001,'2026-12-01',8,0),(8001,'2026-12-02',8,2),(8002,'2026-12-02',5,0);
insert into public.bank_payroll_packets(reference, company_id, created_at, name, record_count, record_amount) values ('r1','aaaaaaaa-0000-0000-0000-000000000001','2026-12-10 12:00+02','ЗП',2,3000),('r2','aaaaaaaa-0000-0000-0000-000000000002','2026-12-11 12:00+02','ЗП 2',1,999);
insert into public.bank_payroll_records(reference, ref, fio, amount, error_code) values ('r1','1','Лісова Марія',2000,null),('r1','2','Дубова Олена',1000,'E1'),('r2','3','Чужа Людина',999,null);
insert into public.reconciliation_acts(doc_number, company_name, counterparty_name, period_from, period_to, closing_our_kop, closing_ext_kop, diff_kop, created_by) values ('АС-1','ФОП Перший','Постачальник А','2026-11-01','2026-11-30',10000,9000,1000,'00000000-0000-0000-0000-0000000000b1');
insert into public.onec_orgs(code_1c, code, name, company_id) values ('orgA','1','ФОП Перший','aaaaaaaa-0000-0000-0000-000000000001') on conflict do nothing;
insert into app_private.onec_docs(meta, id, at, no, org, whs, sum, posted, deleted, u, b) values ('Документ.ПеремещениеТоваров','m1','2026-12-10 12:00+02','П-1','orgA','{}',100,true,false,true,false),('Документ.ПеремещениеТоваров','m2','2026-12-11 12:00+02','П-2','orgA','{}',50,true,false,true,false);
set session_replication_role = origin;
