-- Выдуманные данные: статья из один-эс для новых ордеров.
set session_replication_role = replica;
insert into auth.users(id, email) values ('00000000-0000-0000-0000-0000000000c1','c1@test.invalid'),('00000000-0000-0000-0000-0000000000c2','c2@test.invalid') on conflict do nothing;
insert into public.app_users(user_id, role, full_name, status, email) values ('00000000-0000-0000-0000-0000000000c1','owner','Власниця','active','c1@test.invalid'),('00000000-0000-0000-0000-0000000000c2','member','Без доступу','active','c2@test.invalid')
 on conflict (user_id) do update set role = excluded.role, status = excluded.status;
insert into auth.sessions(id, user_id, aal, created_at, updated_at, refreshed_at) select x, x, 'aal1', now(), now(), now() from unnest(array['00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000c2']::uuid[]) x on conflict do nothing;
delete from app_private.sec_state where key = 'code_required';
delete from public.expense_items;
insert into public.expense_items(id, name_ru, name_uk, name_en, sort, active, grp, in_costs) overriding system value
 select v.id, v.n, v.n, v.n, v.id * 10, true, 'Г', v.id not in (1, 2) from (values (1,'Сырьё и материалы'),(2,'Товары для продажи'),(3,'Зарплата'),(5,'Аренда'),(7,'Топливо'),(8,'Ремонт и обслуживание'),(9,'Транспорт и доставка'),(12,'Реклама'),(13,'Банковские услуги'),(14,'Хозяйственные расходы'),(21,'Плата за ФОП')) v(id, n);
insert into public.cash_desks(id, name) values ('dddddddd-0000-0000-0000-0000000000c1','Каса Тест') on conflict do nothing;
insert into public.counterparties(id, name) overriding system value values (9001,'Постачальник А'),(9002,'Постачальник Б') on conflict do nothing;
insert into public.item_rules(key, item_id) values ('cp:9002', 14);
insert into public.onec_raw(meta, id, kind, data, doc_at) select 'Документ.П', v.id, 'doc', jsonb_build_object('Комментарий', v.c, 'ТЧ', jsonb_build_object('Услуги', case when v.s is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('Содержание', v.s)) end)), now()
 from (values ('empty','',null),('help','помощница',null),('lab','лаборатория',null),('gen','помощник+генератор',null),('days','21-25',null),('car','доп машина 29,12',null),('guard','охорона',null),('svc','','послуги пакування'),('credit','кредит банк',null),('memo','служебка',null),('tech','технолог',null)) v(id, c, s);
create function pg_temp.op(p_id bigint, p_at timestamptz, p_item text, p_doc text, p_purpose text default 'Договір: Основной', p_cp bigint default 9001, p_set smallint default null, p_kind text default 'supplier', p_item2 text default null) returns void language sql as $f$
 insert into public.cash_ops(id, desk_id, op_at, direction, amount, kind, counterparty_id, purpose, item_id, onec) overriding system value
 values (p_id, 'dddddddd-0000-0000-0000-0000000000c1', p_at, 'out', 100, p_kind, p_cp, p_purpose, p_set, jsonb_build_object('pays', jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('item', p_item, 'sum', 100, 'doc', 'Документ.П:' || p_doc)))
   || case when p_item2 is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('item', p_item2, 'sum', 1, 'doc', 'Документ.П:empty')) end));
$f$;
\set zp '''Витрати на оплату прапці роздрібного відділу'''
\set tr '''Облік транспортних витрат роздрібного видділу'''
\set gd '''Оплата постачальникам за товар у власній роздрібній мережі'''
\set n '''2026-12-29 12:00+02'''
select pg_temp.op(1, :n, :zp, 'empty'), pg_temp.op(2, :n, :zp, 'help'), pg_temp.op(3, :n, :zp, 'lab'), pg_temp.op(4, :n, :tr, 'gen'), pg_temp.op(5, :n, :tr, 'days'), pg_temp.op(6, :n, :tr, 'car'), pg_temp.op(7, :n, :tr, 'guard'),
 pg_temp.op(8, :n, :gd, 'empty'), pg_temp.op(9, :n, :gd, 'svc'), pg_temp.op(10, :n, :gd, 'empty', 'Договір: Договор хоз.товаров'),
 pg_temp.op(11, :n, 'Облік адміністративних витрат', 'empty'), pg_temp.op(12, :n, :gd, 'credit'), pg_temp.op(13, :n, :gd, 'memo'), pg_temp.op(14, :n, :gd, 'empty', 'Договір: Л'),
 pg_temp.op(15, :n, :gd, 'missing'), pg_temp.op(16, :n, :gd, null), pg_temp.op(17, :n, '  Оплата   поставщикам СЫРЬЯ ', 'empty'),
 pg_temp.op(18, :n, :zp, 'empty', p_cp => 9002), pg_temp.op(19, :n, :zp, 'empty', p_set => 7::smallint),
 pg_temp.op(20, '2026-12-27 23:59+02', :zp, 'empty'), pg_temp.op(21, '2026-12-28 00:01+02', :zp, 'empty'),
 pg_temp.op(22, :n, :zp, 'empty', p_item2 => 'Оплата поставщикам сырья'), pg_temp.op(23, :n, :zp, 'empty', p_item2 => 'Витрати на оплату праці адміністративного відділу'), pg_temp.op(24, :n, :zp, 'empty', p_item2 => 'Інше'),
 pg_temp.op(25, :n, 'Витрати обслуговування устаткування', 'tech'), pg_temp.op(26, :n, :zp, 'empty', 'Договір: Розница · за фоп'), pg_temp.op(27, :n, :zp, 'empty', 'Договір: Розница · таксі'), pg_temp.op(28, :n, 'Витрати обслуговування устаткування', 'empty', 'Договір: Ліва');
set session_replication_role = origin;
