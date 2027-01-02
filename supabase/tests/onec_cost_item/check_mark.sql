-- Статья по пометке на выдуманных данных (после seed и миграций onec_cost_item, _year, onec_cost_contract, onec_cost_mark).
\set ON_ERROR_STOP 1
set session_replication_role = replica;
insert into public.expense_items(id, name_ru, name_uk, name_en, sort, active, grp, in_costs) overriding system value values (19,'Своё','С','С',190,true,'Г',false),(29,'Другая фирма','Д','Д',200,true,'Г',false),(30,'Выключена','В','В',210,false,'Г',false) on conflict do nothing;
insert into app_private.onec_cost_contract(contract, item_id) values ('k-1', 19) on conflict do nothing;
insert into app_private.onec_cost_mark(dept, words, item_id) values ('ПЗ', null, 29), (null, 'личн\S*\s+расход', 19), ('ВЫК', null, 30);
create function pg_temp.op(p_id bigint, p_dept text, p_purpose text default 'Договір: Основной', p_set smallint default null, p_cp bigint default 9001, p_k text default null, p_item text default 'Облік адміністративних витрат', p_at timestamptz default now(), p_kind text default 'supplier') returns void language sql as $f$
 insert into public.cash_ops(id, desk_id, op_at, direction, amount, kind, counterparty_id, purpose, item_id, onec) overriding system value
 values (p_id, 'dddddddd-0000-0000-0000-0000000000c1', p_at, 'out', 100, p_kind, p_cp, p_purpose, p_set, jsonb_build_object('dept', p_dept, 'pays', jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('item', p_item, 'sum', 100, 'contract', p_k)))));
$f$;
select pg_temp.op(201,'ПЗ'), pg_temp.op(202,'Сбыт'), pg_temp.op(203,'Сбыт','Договір: Основной · личные расходы АБ'), pg_temp.op(204,'Сбыт','Договір: Личные расходы АБ'), pg_temp.op(205,'Сбыт','Договір: Основной · через личную карту'),
 pg_temp.op(206,'ПЗ','Договір: Основной · кредит'), pg_temp.op(207,'ПЗ','Договір: Основной · личные расходы АБ'), pg_temp.op(208,'ПЗ',p_set=>7::smallint), pg_temp.op(209,'ПЗ',p_cp=>9002), pg_temp.op(210,'ПЗ',p_k=>'k-1'),
 pg_temp.op(211,'ПЗ',p_item=>'Оплата постачальникам за товар у власній роздрібній мережі'), pg_temp.op(212,'ПЗ 2'), pg_temp.op(213,'ВЫК'), pg_temp.op(214,'Сбыт',p_cp=>9002), pg_temp.op(215,'Сбыт'), pg_temp.op(216,'ПЗ'), pg_temp.op(217,null) \g /dev/null
insert into app_private.cash_onec_item(op_id, item_id, manual) values (215, 7, true), (216, 7, true);
-- банк: счёт, платежи и платёжки один-эс
insert into public.bank_connections(id, name, owner_tax_id, account) values ('cccccccc-0000-0000-0000-0000000000c1','Т','1000000001','UA000000000000000000000000001') on conflict do nothing;
insert into public.bank_companies(tax_id, name, token_secret_name) values ('1000000099','Своя','x') on conflict do nothing;
insert into public.onec_raw(meta, id, kind, data) values ('Справочник.БанковскиеСчета','a1','ref','{"НомерСчета":"UA000000000000000000000000001"}'),('Справочник.Подразделения','d1','ref','{"Наименование":"ПЗ"}'),('Справочник.Подразделения','d2','ref','{"Наименование":"Сбыт"}'),('Справочник.ДоговорыКонтрагентов','g1','ref','{"Наименование":"Личные расходы АБ"}');
create function pg_temp.tx(p_n int, p_sum numeric, p_day int default 0, p_crf text default '2000000001') returns void language sql as $f$
 insert into public.bank_transactions(id, connection_id, owner_tax_id, account, currency, bank_ref, bank_ref_line, direction, amount, source_dat_od, source_aut_cntr_crf, source_osnd, counterparty_id, source_num_doc)
 values (('eeeeeeee-0000-0000-0000-' || lpad(p_n::text, 12, '0'))::uuid, 'cccccccc-0000-0000-0000-0000000000c1','1000000001','UA000000000000000000000000001','UAH','r' || p_n,'1','D',p_sum,to_char((now() at time zone 'Europe/Kyiv')::date - p_day,'DD.MM.YYYY'),p_crf,'за товар',9001,p_n::text);
$f$;
create function pg_temp.pp(p_id text, p_sum numeric, p_dept text, p_c text default '', p_contract text default null, p_day int default 0, p_del text default 'false', p_meta text default 'Документ.ПлатежноеПоручениеИсходящее') returns void language sql as $f$
 insert into public.onec_raw(meta, id, kind, doc_at, data) values (p_meta, p_id, 'doc', now() - make_interval(days => p_day), jsonb_build_object('Дата', to_char((now() at time zone 'Europe/Kyiv')::date - p_day,'YYYY-MM-DD') || 'T10:00:00','СчетОрганизации','Справочник.БанковскиеСчета:a1','СуммаДокумента',p_sum::text,'Подразделение','Справочник.Подразделения:' || p_dept,'Комментарий',p_c,'ПометкаУдаления',p_del,
  'ТЧ.РасшифровкаПлатежа', case when p_contract is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('ДоговорКонтрагента','Справочник.ДоговорыКонтрагентов:' || p_contract)) end));
$f$;
select pg_temp.tx(1,1001), pg_temp.pp('p1',1001,'d1'), pg_temp.tx(2,1002), pg_temp.pp('p2',1002,'d2','личные расходы АБ'), pg_temp.tx(3,1003), pg_temp.pp('p3',1003,'d2','перевод на карту','g1'),
 pg_temp.tx(4,1004), pg_temp.pp('p4',1004,'d2'), pg_temp.tx(5,1005), pg_temp.tx(6,1005), pg_temp.pp('p5',1005,'d1'), pg_temp.tx(7,1007), pg_temp.pp('p7a',1007,'d1'), pg_temp.pp('p7b',1007,'d2'),
 pg_temp.tx(8,1008), pg_temp.pp('p8',1008,'d1',p_del=>'true'), pg_temp.tx(9,1009), pg_temp.pp('p9',1009,'d1'), pg_temp.tx(10,1010,0,'1000000099'), pg_temp.pp('p10',1010,'d1'),
 pg_temp.tx(11,1011,2), pg_temp.pp('p11',1011,'d1',p_meta=>'Документ.ПлатежныйОрдерСписаниеДенежныхСредств'), pg_temp.tx(12,1012,20), pg_temp.pp('p12',1012,'d1'), pg_temp.tx(13,1013), pg_temp.pp('p13',1013,'d1','через личную карту') \g /dev/null
insert into public.bank_tx_items(tx_id, item_id, manual, set_by_name) values ('eeeeeeee-0000-0000-0000-000000000009', 7, true, 'Людина');
set session_replication_role = origin;
create temp table was as select id, to_jsonb(o) j from public.cash_ops o;
select 'обновлено: ' || app_private.onec_cost_refresh();
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","session_id":"00000000-0000-0000-0000-0000000000c1","role":"authenticated","aal":"aal1"}', false) \g /dev/null
create temp table exp(id text, item smallint, note text);
insert into exp values ('201',29,'подразделение с пометкой'),('202',null,'другое подразделение'),('203',19,'личные расходы в комментарии'),('204',19,'личные расходы в названии договора'),('205',null,'через личную карту это не пометка'),('206',null,'кредит решает человек'),('207',null,'две разные пометки'),('208',7,'статья человека главнее'),('209',29,'пометка точнее правила контрагента'),('210',19,'выбранный договор главнее'),('211',29,'пометка главнее статьи один-эс'),('212',null,'похожее подразделение'),('213',null,'выключенная статья'),('214',14,'без пометки правило работает'),('215',7,'подсказка человека не стёрта'),('216',7,'подсказка человека не заменена'),('217',null,'подразделения нет'),
 ('tx1',29,'банк: подразделение'),('tx2',19,'банк: личные в комментарии'),('tx3',19,'банк: личные в договоре'),('tx4',null,'банк: без пометки'),('tx5',null,'банк: два одинаковых платежа'),('tx6',null,'банк: два одинаковых платежа, второй'),('tx7',null,'банк: рядом такая же платёжка без пометки'),('tx8',null,'банк: платёжка удалена'),('tx9',7,'банк: статья человека'),('tx11',29,'банк: дата отличается на 2 дня'),('tx12',null,'банк: дата отличается на 20 дней'),('tx13',29,'банк: подразделение, карта ни при чём');
create temp table got as select distinct case when x->>'src' = 'bank' then 'tx' || right(x->>'id', 12)::int else x->>'id' end id, (x->>'item_id')::smallint item from unnest(array['all','noncost']) t(i), lateral json_array_elements((select app_private.report_costs(jsonb_build_object('from',to_char((now() at time zone 'Europe/Kyiv')::date - 30,'YYYY-MM-DD'),'to',to_char(now() at time zone 'Europe/Kyiv','YYYY-MM-DD'),'item',t.i)))) x;
select case when g.id is not null and e.item is not distinct from g.item then 'ok   ' else 'FAIL ' end || e.id || ' ' || e.note || ' -> ' || coalesce(g.item::text,'-') from exp e left join got g using (id) order by length(e.id), e.id;
select case when not exists (select 1 from public.bank_tx_items where tx_id = 'eeeeeeee-0000-0000-0000-000000000010') then 'ok   ' else 'FAIL ' end || 'перевод своей фирме не тронут';
select case when (select count(*) from (select app_private.onec_cost_refresh() n) z where n <> 0) = 0 then 'ok   ' else 'FAIL ' end || 'при повторе ничего не меняется';
select case when not exists (select 1 from was w join public.cash_ops o using (id) where to_jsonb(o) <> w.j) then 'ok   ' else 'FAIL ' end || 'ордера не изменились';
-- пометку в один-эс сняли
update public.cash_ops set onec = onec || '{"dept":"Сбыт"}' where id = 201;
update public.onec_raw set data = data || '{"Подразделение":"Справочник.Подразделения:d2"}' where id = 'p1';
select app_private.onec_cost_refresh() \g /dev/null
select case when not exists (select 1 from app_private.cash_onec_item where op_id = 201) and not exists (select 1 from public.bank_tx_items where tx_id = 'eeeeeeee-0000-0000-0000-000000000001') then 'ok   ' else 'FAIL ' end || 'пометку сняли, статья ушла';
select case when (select item_id from public.bank_tx_items where tx_id = 'eeeeeeee-0000-0000-0000-000000000009') = 7 and (select count(*) from app_private.cash_onec_item where manual) = 2 then 'ok   ' else 'FAIL ' end || 'ручное на месте';
select case when not has_table_privilege('authenticated','app_private.onec_cost_mark','select') and not has_function_privilege('authenticated','app_private.onec_cost_mark_pick(text,text)','execute') and not has_function_privilege('authenticated','app_private.onec_cost_bank(integer)','execute') and not has_function_privilege('anon','app_private.onec_cost_refresh(integer)','execute') then 'ok   ' else 'FAIL ' end || 'людям прав не дано';
