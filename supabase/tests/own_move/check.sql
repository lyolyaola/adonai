-- Переводы между своими на выдуманных данных (после tests/onec_cost_item/seed.sql, миграций onec_cost_* и own_move).
\set ON_ERROR_STOP 1
set session_replication_role = replica;
insert into public.expense_items(id, name_ru, name_uk, name_en, sort, active, grp, in_costs) overriding system value values (30,'Перевод','П','П',210,true,'Г',false);
insert into app_private.own_move_item(item_id) values (30);
insert into public.cash_desks(id, name) values ('dddddddd-0000-0000-0000-0000000000c2','Каса Два') on conflict do nothing;
insert into public.bank_companies(id, tax_id, name, token_secret_name, tax_group) values ('bbbbbbbb-0000-0000-0000-000000000001','1000000001','ФОП Тестєнко Людмила Іванівна','x1',2),('bbbbbbbb-0000-0000-0000-000000000002','1000000002','ФОП Приклад Олег Петрович','x2',2),('bbbbbbbb-0000-0000-0000-000000000003','1000000003','ТОВ Тестєнко Людмила','x3',null);
insert into public.bank_connections(id, name, owner_tax_id, account, company_id) values ('cccccccc-0000-0000-0000-000000000001','1','1000000001','UA000000000000000000000000011','bbbbbbbb-0000-0000-0000-000000000001'),('cccccccc-0000-0000-0000-000000000002','2','1000000002','UA000000000000000000000000012','bbbbbbbb-0000-0000-0000-000000000002'),('cccccccc-0000-0000-0000-000000000003','3','1000000003','UA000000000000000000000000013','bbbbbbbb-0000-0000-0000-000000000003');
create function pg_temp.c(p_id bigint, p_dir text, p_desk int, p_sum numeric, p_purpose text, p_day int default 5, p_kind text default null, p_item smallint default null, p_cp text default null) returns void language sql as $f$
 insert into public.cash_ops(id, desk_id, op_at, direction, amount, kind, counterparty_id, counterparty_name, purpose, item_id, onec) overriding system value
 values (p_id, ('dddddddd-0000-0000-0000-0000000000c' || p_desk)::uuid, ((now() at time zone 'Europe/Kyiv')::date - p_day + time '12:00') at time zone 'Europe/Kyiv', p_dir, p_sum, coalesce(p_kind, case p_dir when 'out' then 'other_out' else 'other_in' end), null, p_cp, p_purpose, p_item, '{}');
$f$;
create function pg_temp.t(p_n int, p_c int, p_sum numeric, p_day int, p_text text default 'Переказ власних коштів.') returns void language sql as $f$
 insert into public.bank_transactions(id, connection_id, owner_tax_id, account, currency, bank_ref, bank_ref_line, direction, amount, source_dat_od, source_aut_cntr_crf, source_osnd, counterparty_id, source_num_doc)
 values (('eeeeeeee-0000-0000-0000-' || lpad(p_n::text, 12, '0'))::uuid, ('cccccccc-0000-0000-0000-00000000000' || p_c)::uuid,'100000000' || p_c,'UA00000000000000000000000001' || p_c,'UAH','r' || p_n,'1','D',p_sum,to_char((now() at time zone 'Europe/Kyiv')::date - p_day,'DD.MM.YYYY'),'14360570',p_text,null,p_n::text);
$f$;
select pg_temp.c(501,'out',1,5000,'оплата за ящики в другую кассу'), pg_temp.c(601,'in',2,5000,'оплата за ящики (из первой)',4),
 pg_temp.c(502,'out',1,5100,'сверка'), pg_temp.c(602,'in',2,5100,'выручка'),
 pg_temp.c(503,'out',1,5200,'ящики'), pg_temp.c(603,'in',2,5200,'ящики'), pg_temp.c(613,'in',2,5200,'ящики',4),
 pg_temp.c(504,'out',1,5300,'ящики'), pg_temp.c(604,'in',1,5300,'ящики'),
 pg_temp.c(505,'out',1,5400,'ящики',p_item=>7::smallint), pg_temp.c(605,'in',2,5400,'ящики'),
 pg_temp.c(506,'out',1,5500,'ящики',9), pg_temp.c(606,'in',2,5500,'ящики',2),
 pg_temp.c(507,'out',1,5600,'ящики'), pg_temp.c(607,'in',2,5600,'ящики'),
 pg_temp.c(508,'out',1,5700,'коррекция кассы'), pg_temp.c(608,'in',2,5700,'коррекция кассы'),
 pg_temp.c(509,'out',1,5800,'ящики',p_kind=>'supplier'), pg_temp.c(609,'in',2,5800,'ящики'),
 pg_temp.c(510,'out',1,5900,'ящики'), pg_temp.c(610,'in',2,5900,'ящики'),
 pg_temp.t(1,1,100050,9), pg_temp.c(701,'in',2,100000,'Договір: Между организациями · фоп Тестенко Л',8,'supplier_return',null,'Внутреннее перемещение денежных средств'),
 pg_temp.t(2,1,100050,6), pg_temp.c(702,'in',2,100000,'Договір: Между организациями · ФОП Тестенко',6,'supplier_return',null,'Внутреннее перемещение денежных средств'),
 pg_temp.t(3,2,100050,6), pg_temp.t(4,2,20000,20), pg_temp.c(704,'in',2,20000,'Договір: Между организациями · фоп Приклад П',20,'supplier_return',null,'Внутреннее перемещение денежных средств'),
 pg_temp.t(5,2,30000,15), pg_temp.c(705,'in',2,30000,'Договір: Оплаты · Приклад',15,'buyer',null,'Покупець'),
 pg_temp.t(6,2,40000,15,'за товар'), pg_temp.c(706,'in',2,40000,'Между организациями · фоп Приклад',15,'supplier_return'),
 pg_temp.t(7,3,50000,15), pg_temp.c(707,'in',2,50000,'Между организациями · Тестенко',15,'supplier_return'),
 pg_temp.t(8,2,60000,15), pg_temp.c(708,'in',2,60000,'Между организациями · фоп Приклад О',15,'supplier_return'),
 pg_temp.t(9,2,70000,15), pg_temp.c(709,'in',2,70000,'Между организациями · фоп Приклад',9,'supplier_return'),
 pg_temp.t(10,2,200,15), pg_temp.t(11,2,80000,60), pg_temp.c(711,'in',2,80000,'Между организациями · фоп Приклад',60,'supplier_return'),
 pg_temp.t(12,2,90000,12), pg_temp.c(712,'in',2,90000,'внутреннее перемещение · с ФОПа',12,'buyer',null,'ФОП Приклад Олег') \g /dev/null
insert into app_private.cash_onec_item(op_id, item_id, manual) values (507, 14, true), (510, 14, false);
insert into public.bank_tx_items(tx_id, item_id, manual, set_by_name) values ('eeeeeeee-0000-0000-0000-000000000008', 7, true, 'Людина');
set session_replication_role = origin;
create temp table was as select id, to_jsonb(o) j from public.cash_ops o;
create temp table wast as select id, to_jsonb(o) j from public.bank_transactions o;
select 'обновлено: ' || app_private.own_move_refresh();
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","session_id":"00000000-0000-0000-0000-0000000000c1","role":"authenticated","aal":"aal1"}', false) \g /dev/null
create temp table exp(id text, item smallint, note text);
insert into exp values ('501',30,'касса → касса, пара есть'),('502',null,'сумма та же, пометки разные'),('503',null,'два прихода на ту же сумму'),('504',null,'приход в той же кассе'),('505',7,'статья человека на ордере'),('506',null,'приход через неделю'),('507',14,'статья, поставленная руками, не заменена'),('508',null,'коррекция кассы это не перевод'),('509',null,'оплата поставщику это не перевод'),('510',30,'пара точнее подсказки'),
 ('tx1',30,'банк: комиссия 50 и русская фамилия'),('tx2',30,'банк: второй перевод берёт свой приход'),('tx3',null,'банк: чужой приход не берёт'),('tx4',null,'банк: другое имя при той же фамилии'),('tx5',null,'банк: приход от покупателя'),('tx6',null,'банк: другое назначение'),('tx7',null,'банк: это не ФОП'),('tx8',7,'банк: статья человека'),('tx9',null,'банк: приход через 6 дней'),('tx10',null,'банк: пары нет'),('tx11',null,'банк: старше срока'),('tx12',30,'банк: фамилия в контрагенте');
create function pg_temp.got() returns table(id text, item smallint) language sql as $f$
 select distinct case when x->>'src' = 'bank' then 'tx' || right(x->>'id', 12)::int else x->>'id' end, (x->>'item_id')::smallint from unnest(array['all','noncost']) t(i), lateral json_array_elements((select app_private.report_costs(jsonb_build_object('from',to_char((now() at time zone 'Europe/Kyiv')::date - 70,'YYYY-MM-DD'),'to',to_char(now() at time zone 'Europe/Kyiv','YYYY-MM-DD'),'item',t.i)))) x $f$;
select case when g.id is not null and e.item is not distinct from g.item then 'ok   ' else 'FAIL ' end || e.id || ' ' || e.note || ' -> ' || coalesce(g.item::text,'-') from exp e left join pg_temp.got() g using (id) order by length(e.id), e.id;
select case when (select count(*) from (select app_private.own_move_refresh() n) z where n <> 0) = 0 then 'ok   ' else 'FAIL ' end || 'при повторе ничего не меняется';
select app_private.onec_cost_refresh() \g /dev/null
select case when (select count(*) from app_private.cash_onec_item where item_id = 30) = 2 then 'ok   ' else 'FAIL ' end || 'обновление статей один-эс переводы не стирает';
select case when not exists (select 1 from was w join public.cash_ops o using (id) where to_jsonb(o) <> w.j) and not exists (select 1 from wast w join public.bank_transactions o using (id) where to_jsonb(o) <> w.j) then 'ok   ' else 'FAIL ' end || 'ордера и банк не изменились';
select app_private.own_move_refresh(70) \g /dev/null
select case when (select item_id from public.bank_tx_items where tx_id = 'eeeeeeee-0000-0000-0000-000000000011') = 30 then 'ok   ' else 'FAIL ' end || 'за больший срок берётся и старый';
-- вторую сторону отменили, сумму исправили, статью сменил человек
set session_replication_role = replica;
update public.cash_ops set cancelled_at = now() where id in (601, 701, 712);
update public.cash_ops set amount = 5901 where id = 610;
update public.bank_tx_items set item_id = 7, manual = true, set_by_name = 'Людина' where tx_id = 'eeeeeeee-0000-0000-0000-000000000012';
set session_replication_role = origin;
select app_private.own_move_refresh() \g /dev/null
select case when g.item is not distinct from e.item then 'ok   ' else 'FAIL ' end || e.id || ' ' || e.note from (values ('501',null::smallint,'приход отменён, статья ушла'),('510',null,'сумма разошлась, статья ушла'),('tx1',null,'банк: приход отменён, статья ушла'),('tx2',30,'банк: другая пара на месте'),('tx12',7,'банк: статью сменил человек, она осталась')) e(id, item, note) left join pg_temp.got() g using (id);
select case when not has_table_privilege('authenticated','app_private.own_move','select') and not has_table_privilege('anon','app_private.own_move_item','select') and not has_function_privilege('authenticated','app_private.own_move_refresh(integer)','execute') and not has_function_privilege('anon','app_private.own_move_key(text)','execute') then 'ok   ' else 'FAIL ' end || 'людям прав не дано';
