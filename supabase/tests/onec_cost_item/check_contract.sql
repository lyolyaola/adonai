-- Статья по договору на выдуманных данных (после seed и миграций onec_cost_item, _year, onec_cost_contract).
\set ON_ERROR_STOP 1
set session_replication_role = replica;
insert into public.expense_items(id, name_ru, name_uk, name_en, sort, active, grp, in_costs) overriding system value values (19,'Выбранная','В','В',190,true,'Г',false);
insert into app_private.onec_cost_contract(contract, item_id) values ('k-1', 19);
create function pg_temp.op(p_id bigint, p_k text, p_purpose text default 'Договір: Л', p_set smallint default null, p_cp bigint default 9001, p_k2 text default null, p_item text default 'Облік адміністративних витрат', p_doc text default null, p_dir text default 'out', p_at timestamptz default now()) returns void language sql as $f$
 insert into public.cash_ops(id, desk_id, op_at, direction, amount, kind, counterparty_id, purpose, item_id, onec) overriding system value
 values (p_id, 'dddddddd-0000-0000-0000-0000000000c1', p_at, p_dir, 100, 'supplier', p_cp, p_purpose, p_set, jsonb_build_object('pays', jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('item', p_item, 'sum', 100, 'contract', p_k, 'doc', 'Документ.П:' || p_doc)))
  || case when p_k2 is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('item', p_item, 'sum', 1, 'contract', p_k2)) end));
$f$;
select pg_temp.op(101,'k-1'), pg_temp.op(102,'k-1','Договір: Л · кредит'), pg_temp.op(103,'k-1','Договір: Л · Л КРЕДИТ банк'), pg_temp.op(104,'k-2'), pg_temp.op(105,null),
 pg_temp.op(106,'k-1',p_set=>7::smallint), pg_temp.op(107,'k-1',p_cp=>9002), pg_temp.op(108,'k-1',p_k2=>'k-2'), pg_temp.op(109,'k-1',p_k2=>'k-1'), pg_temp.op(110,'k-1',p_doc=>'credit'),
 pg_temp.op(111,'k-1','Договір: Л · лично'), pg_temp.op(112,'k-1',p_item=>'Оплата постачальникам за товар у власній роздрібній мережі'), pg_temp.op(113,'k-1','Договір: Л · займ'),
 pg_temp.op(114,'k-2','Договір: Основной',p_item=>'Оплата постачальникам за товар у власній роздрібній мережі') \g /dev/null
set session_replication_role = origin;
select 'обновлено: ' || app_private.onec_cost_refresh();
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","session_id":"00000000-0000-0000-0000-0000000000c1","role":"authenticated","aal":"aal1"}', false) \g /dev/null
create temp table exp(id bigint, item smallint, note text);
insert into exp values (101,19,'новый платёж по договору'),(102,null,'кредит'),(103,null,'кредит большими буквами'),(104,null,'другой договор с тем же именем'),(105,null,'договора нет'),(106,7,'статья человека главнее'),(107,14,'правило контрагента главнее'),(108,null,'две строки, второй договор другой'),(109,19,'две строки, один договор'),(110,null,'кредит в приходе'),(111,19,'личное по этому договору'),(112,19,'договор главнее статьи один-эс'),(113,null,'займ'),(114,2,'другие ордера как раньше');
create temp table got as select (x->>'op_id')::bigint id, (x->>'item_id')::smallint item from unnest(array['all','noncost']) t(i), lateral json_array_elements((select app_private.report_costs(jsonb_build_object('from',to_char(now() at time zone 'Europe/Kyiv','YYYY-MM-DD'),'to',to_char(now() at time zone 'Europe/Kyiv','YYYY-MM-DD'),'item',t.i)))) x;
select case when g.id is not null and e.item is not distinct from g.item then 'ok   ' else 'FAIL ' end || e.id || ' ' || e.note || ' -> ' || coalesce(g.item::text,'-') from exp e left join (select distinct * from got) g using (id) order by e.id;
select case when count(*) = 0 then 'ok   ' else 'FAIL ' end || 'при повторе ничего не меняется' from (select app_private.onec_cost_refresh() n) z where n <> 0;
select case when not has_table_privilege('authenticated','app_private.onec_cost_contract','select') and not has_function_privilege('authenticated','app_private.onec_cost_contract_pick(jsonb,text)','execute') and not has_function_privilege('anon','app_private.onec_cost_refresh(integer)','execute') then 'ok   ' else 'FAIL ' end || 'людям прав не дано';
