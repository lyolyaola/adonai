-- Выдуманные ФОП и банк к seed_stand.sql: оплаты по карте двух точек с 1 октября прошлого года и весь этот год
insert into public.bank_companies(id, tax_id, name, active, token_secret_name) values
 ('00000000-0000-0000-0000-00000000c003','3000000003','ФОП Приклад Ольга Іванівна',true,'t3'),('00000000-0000-0000-0000-00000000c004','3000000004','ФОП Приклад Олег Петрович',true,'t4'),('00000000-0000-0000-0000-00000000c005','3000000005','ФОП Без Терміналу Ганна',true,'t5');
update public.bank_companies set tax_group = 2, tax_group_confirmed = true where id::text like '%c00_' and tax_id like '30%';
insert into public.tax_limits(year, grp, limit_uah, min_wage, source) select y, 2, 1000000, 1, 'тест' from generate_series(2020, 2100) y on conflict (year, grp) do update set limit_uah = 1000000;
insert into public.user_access(user_id, area, can_view, can_edit) select ('00000000-0000-0000-0000-0000000000' || u)::uuid, a, true, e from (values ('b1','bank.journal',false),('b2','bank.journal',false),('b2','ref.companies',true),('c3','ref.companies',true)) z(u, a, e) on conflict do nothing;
delete from public.user_scope where user_id::text like '%b2' and kind = 'company';
insert into public.user_scope(user_id, kind, ref) values ('00000000-0000-0000-0000-0000000000b2','company','00000000-0000-0000-0000-00000000c003'),('00000000-0000-0000-0000-0000000000b2','company','00000000-0000-0000-0000-00000000c005');
insert into public.bank_connections(id, company_id, owner_tax_id, account, name) select ('00000000-0000-0000-0000-00000000e00' || n)::uuid, ('00000000-0000-0000-0000-00000000c00' || n)::uuid, '300000000' || n, 'UA00000000000000000000000000' || n, 'Тест' from generate_series(3, 5) n;
create function pg_temp.op(n int, d date, sum numeric, what text, who text, crf text, dir text default 'C') returns void language sql as $f$
 insert into public.bank_transactions(id, connection_id, owner_tax_id, account, currency, bank_ref, bank_ref_line, direction, amount, amount_uah, source_dat_od, source_osnd, source_aut_cntr_nam, source_aut_cntr_crf, source_aut_cntr_acc, imported_at, last_seen_at)
 values (gen_random_uuid(), ('00000000-0000-0000-0000-00000000e00' || n)::uuid, '300000000' || n, 'UA00000000000000000000000000' || n, 'UAH', gen_random_uuid()::text, '1', dir, sum, sum, to_char(d, 'DD.MM.YYYY'), what, who, crf, 'UA990000000000000000000000001', now(), now()) $f$;
do $$ declare y date := date_trunc('year', (now() at time zone 'Europe/Kyiv'))::date; begin
 perform set_config('fop.y', y::text, false); end $$;
select pg_temp.op(3, d::date, 100, 'cmps: 14    ,Ринок Приклад Кiльк тр 2шт. Вiдшк 100.00грн. Ком бан 1.30грн.', 'Розрахунки з еквайрингу', '14360570') from generate_series(current_setting('fop.y')::date, (now() at time zone 'Europe/Kyiv')::date, interval '10 days') d;
select pg_temp.op(3, current_setting('fop.y')::date, 50, 'cmps: 14    ,Лавка Кiльк тр 1шт. Вiдшк 50.00грн. Ком бан 0.65грн.', 'Розрахунки з еквайрингу', '14360570');
select pg_temp.op(4, current_setting('fop.y')::date, 900000, 'cmps: 65    ,Центр Кiльк тр 1шт. Вiдшк 900000.00грн. Ком бан 1.00грн.', 'Розрахунки з еквайрингу', '14360570');
select pg_temp.op(5, current_setting('fop.y')::date, 700, 'Оплата за товар', 'Покупець', '40000009');
select app_private.bank_daily_rebuild();
