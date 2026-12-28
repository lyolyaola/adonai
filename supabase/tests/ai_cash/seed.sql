-- Выдуманные данные: 2 организации, 4 кассы, 60 покупателей, 12 точек, 8 недель; люди с разными правами. Только для копии.
select setseed(0.42);
create or replace function pg_temp.u(n int) returns uuid language sql as $$ select ('00000000-0000-0000-0000-0000000000a'||n)::uuid $$;
insert into public.app_users(user_id, role, full_name, status) values (pg_temp.u(1),'owner','Власник','active'),(pg_temp.u(2),'member','Касир','active'),(pg_temp.u(3),'member','Комірник','active'),(pg_temp.u(4),'member','Вимкнений','disabled'),
  (pg_temp.u(5),'member','Бухгалтер однієї','active'),(pg_temp.u(6),'member','Без приміток','active'),(pg_temp.u(7),'member','Лише книга','active');
insert into public.access_areas(code, section) values ('cash.journal','cash'),('cash.book','cash'),('doc.receipt','stock');
insert into public.user_access select pg_temp.u(n), a, true, false from (values (2,'cash.journal'),(2,'data.free_text'),(2,'data.iban_full'),(3,'doc.receipt'),(4,'cash.journal'),(5,'cash.journal'),(5,'data.free_text'),(5,'data.iban_full'),(6,'cash.journal'),(7,'cash.book')) v(n, a);
insert into public.bank_companies values ('00000000-0000-0000-0000-00000000c001','11111111','ТОВ Перша',true),('00000000-0000-0000-0000-00000000c002','22222222','ТОВ Друга',true);
insert into public.cash_desks(id, name, currency, balance, active, kind) values ('00000000-0000-0000-0000-00000000d001','Каса Північ','UAH',0,true,'main'),('00000000-0000-0000-0000-00000000d002','Каса Південь','UAH',0,true,'main'),
  ('00000000-0000-0000-0000-00000000d003','Каса інкасатора','UAH',0,true,'collector'),('00000000-0000-0000-0000-00000000d004','Стара каса','UAH',0,false,'main');
insert into public.user_scope values (pg_temp.u(2),'company','*'),(pg_temp.u(2),'desk','00000000-0000-0000-0000-00000000d001'),(pg_temp.u(4),'company','*'),(pg_temp.u(4),'desk','*'),
  (pg_temp.u(5),'company','00000000-0000-0000-0000-00000000c001'),(pg_temp.u(5),'desk','*'),(pg_temp.u(6),'company','*'),(pg_temp.u(6),'desk','*'),(pg_temp.u(7),'company','*'),(pg_temp.u(7),'desk','*');
insert into public.counterparties(id, name, kind) overriding system value select 9000 + g, 'Покупець ' || g, 'buyer' from generate_series(1, 60) g;
insert into public.onec_partners(code_1c, name, counterparty_id) select 'e' || g, 'Покупець ' || g, 9000 + g from generate_series(1, 60) g;
insert into public.onec_raw(meta, id, kind, data) select 'Справочник.Подразделения', 't' || g, 'ref', jsonb_build_object('Наименование', 'тт Точка ' || g) from generate_series(1, 12) g;
create temp table d as select g n, app_private.kyiv_day(now()) + g as day from generate_series(-60, 0) g;
create temp table s as select d.n, d.day, g cp, round((100 + random() * 900)::numeric, 2) amt from d, generate_series(1, 60) g where (extract(dow from d.day)::int + g) % 3 = 0 and random() < 0.85 and extract(dow from d.day) <> 0;
insert into app_private.settle_mov(doc, line, at, cp, amt) select 'Документ.РеализацияТоваровУслуг:' || row_number() over (), 1, (day + time '14:00') at time zone 'Europe/Kyiv', 'e' || cp, amt from s;
insert into app_private.settle_mov(doc, line, at, cp, amt) select 'Документ.ВозвратТоваровОтПокупателя:' || row_number() over (), 1, (day + time '15:00') at time zone 'Europe/Kyiv', 'e' || cp, -round(amt / 10, 2) from s where random() < 0.1;
-- платят: первые 30 при отгрузке, следующие — иногда; половина в каждую кассу; сегодня пока немногие
insert into public.cash_ops(desk_id, op_at, direction, kind, amount, counterparty_id, counterparty_name, company_id, purpose, entered_by_name)
  select ('00000000-0000-0000-0000-00000000d00' || 1 + cp % 2)::uuid, (day + time '15:30') at time zone 'Europe/Kyiv', 'in', 'buyer', amt, 9000 + cp, 'Покупець ' || cp,
    case cp % 5 when 0 then null when 1 then '00000000-0000-0000-0000-00000000c002'::uuid else '00000000-0000-0000-0000-00000000c001'::uuid end, 'оплата UA213223130000026007233566001', 'Касир' from s where random() < case when cp <= 30 then 0.9 else 0.35 end * case when n = 0 then 0.3 else 1 end;
insert into public.cash_ops(desk_id, op_at, direction, kind, amount, counterparty_name, company_id, purpose, entered_by_name, dept_1c, onec)
  select ('00000000-0000-0000-0000-00000000d00' || 1 + g % 2)::uuid, (day + time '18:00') at time zone 'Europe/Kyiv', 'in', 'retail', round((1000 + random() * 500)::numeric), 'ТТ Точка ' || g, null, 'виручка', 'Касир', 't' || g, case when g % 2 = 0 then jsonb_build_object('dept', 'тт Точка ' || g) end
  from d, generate_series(1, 12) g where random() < 0.8 and n < 0;
insert into public.cash_ops(desk_id, op_at, direction, kind, amount, counterparty_name, company_id, purpose, entered_by_name, dept_1c)
  select ('00000000-0000-0000-0000-00000000d00' || 1 + g % 2)::uuid, (day + time '18:10') at time zone 'Europe/Kyiv', 'out', 'salary', round((100 + random() * 1300)::numeric), 'Продавець ' || g, null, 'ТАЄМНО', 'Касир', 't' || g from d, generate_series(1, 12) g where random() < 0.4 and n < 0;
-- внутренние перемещения, отменённый ордер, касса инкассатора и закрытая касса
insert into public.cash_ops(desk_id, op_at, direction, kind, amount, counterparty_name, purpose, entered_by_name, cancelled_at) values
  ('00000000-0000-0000-0000-00000000d001', now() - interval '2 days', 'in', 'from_bank', 7000000, null, '', 'Касир', null), ('00000000-0000-0000-0000-00000000d001', now() - interval '2 days', 'in', 'buyer', 8000000, 'Скасований', '', 'Касир', now()),
  ('00000000-0000-0000-0000-00000000d003', now() - interval '2 days', 'in', 'buyer', 500, 'Інкасаторський', '', 'Касир', null), ('00000000-0000-0000-0000-00000000d004', now() - interval '2 days', 'in', 'buyer', 600, 'Старий', '', 'Касир', null);
insert into app_private.cash_wait(desk_id, op_at, direction, kind, amount, counterparty_id, counterparty_name) values ('00000000-0000-0000-0000-00000000d001', now(), 'in', 'buyer', 77, 9002, 'Покупець 2'), ('00000000-0000-0000-0000-00000000d002', now() - interval '1 day', 'in', 'retail', 900, null, 'ТТ Точка 3');
analyze;
