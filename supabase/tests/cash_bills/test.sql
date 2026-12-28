insert into cash_desks(id, name) values ('00000000-0000-0000-0000-00000000d001', 'перша'), ('00000000-0000-0000-0000-00000000d002', 'друга'), ('00000000-0000-0000-0000-00000000d003', 'наша');
insert into counterparties values (1, 'Покупець', 'buyer'), (2, 'Чужий', 'buyer'); insert into onec_partners values ('p1', 1), ('p2', 2);
insert into onec_contracts values ('c1', 'Основний', '01', 'o1', 'p1', 'СПокупателем'), ('c2', 'Другий', '02', 'o1', 'p1', 'СПокупателем'), ('c9', 'Чужий', '09', 'o1', 'p2', 'СПокупателем');
insert into onec_raw(meta, id, doc_at, data) select 'Документ.РеализацияТоваровУслуг', x, now() - (n || ' days')::interval, jsonb_build_object('Номер', 'МК0000' || x) from (values ('101', 9), ('102', 5), ('103', 1), ('104', 90), ('105', 100), ('закрыта', 1), ('901', 1)) t(x, n);
insert into app_private.settle_doc select c, 'Документ.РеализацияТоваровУслуг:' || x, now() - (n || ' days')::interval, a, o from (values ('c1','101',9,300,300), ('c1','102',5,550,508.5), ('c2','103',1,200,200), ('c1','104',90,70,70), ('c1','105',100,80,0), ('c1','закрыта',1,10,10), ('c9','901',1,50,50)) t(c, x, n, a, o);
create function pg_temp.t(n text, ok boolean, got anyelement) returns void language plpgsql as $$ begin raise info '% | %', case when ok then 'PASS' else 'FAIL' end, n || case when ok then '' else ': ' || coalesce(got::text, 'null') end; end $$;
create function pg_temp.err(q text) returns text language plpgsql as $$ begin execute q; return 'ok'; exception when others then return sqlerrm; end $$;
create function pg_temp.d(x text) returns text language sql as $$ select 'Документ.РеализацияТоваровУслуг:' || x $$;
create function pg_temp.add(cp int, amt numeric, sp jsonb, more jsonb default '{}') returns text language sql as $$ select format('select public.cash_wait(%L)', jsonb_build_object('action', 'add', 'desk_id', '00000000-0000-0000-0000-00000000d001', 'direction', 'in', 'kind', 'buyer', 'amount', amt, 'counterparty_id', cp, 'split', sp) || more) $$;
create function pg_temp.l(c text, x text, a numeric) returns jsonb language sql as $$ select jsonb_build_object('contract', c, 'doc', case when x is not null then pg_temp.d(x) end, 'amt', a) $$;
set t.u = '00000000-0000-0000-0000-0000000000a1'; set t.view = 'cash.journal data.free_text'; set t.edit = 'cash.journal'; set t.desk = '00000000-0000-0000-0000-00000000d001,00000000-0000-0000-0000-00000000d003';
create temp table z(v text); create function pg_temp.go(q text) returns void language plpgsql as $$ begin delete from z where true; insert into z values (pg_temp.err(q)); end $$;
create temp table r(k text, j jsonb); grant all on r to authenticated;
-- выбор
insert into r select 'docs', public.cash_bills('{"desk":"00000000-0000-0000-0000-00000000d001","cp":1}');
select pg_temp.t('накладные: новые сверху, старая непогашенная есть, старой погашенной нет, закрытая без номера', (select string_agg(right(e->>'no', 3), ',') from r, jsonb_array_elements(j->'docs') e) = '103,102,101,104' and (select j->>'hidden' = '1' and jsonb_array_length(j->'contracts') = 2 from r), (select j from r));
select pg_temp.t('чужая касса', pg_temp.err($$select public.cash_bills('{"desk":"00000000-0000-0000-0000-00000000d002","cp":1}')$$) = 'not_allowed', 0);
-- запись
select pg_temp.go(pg_temp.add(1, 910, jsonb_build_array(pg_temp.l('c1', '102', 550), pg_temp.l('c2', '103', 200), pg_temp.l('c1', null, 160))));
select pg_temp.t('две накладные разных договоров и аванс', v = 'ok', v) from z;
select pg_temp.t('договор и статья — где денег больше; накладная оплачена целиком, хотя долг меньше', (select contract_1c = 'c1' and item_1c = 'ст c1' and split->0->>'amt' = '550' and jsonb_array_length(split) = 3 and split->2->>'doc' is null from app_private.cash_wait where id = 1), (select to_jsonb(w) from app_private.cash_wait w where id = 1));
select pg_temp.t('список: номера и суммы', (select j->'rows'->0->'pays'->0->>'no' = 'МК0000102' and j->'rows'->0->'pays'->2->>'adv' = 'true' and (j->'rows'->0->'pays'->1->>'sum')::numeric = 200 from (select public.cash_wait('{"action":"list"}') j) q), (select public.cash_wait('{"action":"list"}')));
select pg_temp.t('в выборе видно, что накладная уже в ждущем ордере', (select (e->>'held')::numeric = 550 and e->>'held_no' = 'А-1' from jsonb_array_elements(public.cash_bills('{"desk":"00000000-0000-0000-0000-00000000d001","cp":1}')->'docs') e where e->>'no' = 'МК0000102') and not (select bool_or(e ? 'held') from jsonb_array_elements(public.cash_bills('{"desk":"00000000-0000-0000-0000-00000000d001","cp":1,"wait":1}')->'docs') e), 0);
select pg_temp.go(pg_temp.add(1, 350, jsonb_build_array(pg_temp.l('c1', '101', 350))));
select pg_temp.t('больше самой накладной — лишнее авансом', (select v from z) = 'ok' and (select split = jsonb_build_array(pg_temp.l('c1', '101', 300), pg_temp.l('c1', null, 50)) from app_private.cash_wait order by id desc limit 1), (select split from app_private.cash_wait order by id desc limit 1));
select pg_temp.go(pg_temp.add(1, 10, '[]')); select pg_temp.go(pg_temp.add(1, 11, null));
select pg_temp.t('без накладных как раньше', (select v from z) = 'ok' and (select split is null and contract_1c = 'c1' from app_private.cash_wait order by id desc limit 1), 0);
select pg_temp.t('отказы', array[pg_temp.err(pg_temp.add(1, 50, jsonb_build_array(pg_temp.l('c9', '901', 50)))), pg_temp.err(pg_temp.add(1, 50, jsonb_build_array(pg_temp.l('c1', '901', 50)))), pg_temp.err(pg_temp.add(1, 10, jsonb_build_array(pg_temp.l('c1', 'закрыта', 10)))), pg_temp.err(pg_temp.add(1, 20, jsonb_build_array(pg_temp.l('c1', '101', 10), pg_temp.l('c1', '101', 10)))), pg_temp.err(pg_temp.add(1, 20, jsonb_build_array(pg_temp.l('c1', '101', 10)))),
  pg_temp.err(pg_temp.add(1, 20, '[{"contract":"c1","amt":"x"}]')), pg_temp.err(pg_temp.add(1, 20, '{"a":1}')), pg_temp.err(pg_temp.add(1, 20, '[5]')), pg_temp.err(pg_temp.add(1, 20, jsonb_build_array(pg_temp.l('c1', '101', 20)), '{"kind":"other_in"}'))] = array['bad_contract','split_doc','split_doc','split_dup','split_sum','bad_split','bad_split','bad_split','bad_split'], 0);
-- дописать к ордеру, который ждёт
select pg_temp.go(format('select public.cash_wait(%L)', jsonb_build_object('action', 'bills', 'id', 1, 'split', jsonb_build_array(pg_temp.l('c2', '103', 200), pg_temp.l('c2', null, 710)))));
select pg_temp.t('дописать накладные', (select v from z) = 'ok' and (select contract_1c = 'c2' and jsonb_array_length(split) = 2 from app_private.cash_wait where id = 1), 0);
select pg_temp.go($$select public.cash_wait('{"action":"bills","id":1,"split":[]}')$$);
select pg_temp.t('снять накладные', (select v from z) = 'ok' and (select split is null and contract_1c = 'c2' from app_private.cash_wait where id = 1), 0);
select pg_temp.t('сумма не сходится — не пишем', pg_temp.err(format('select public.cash_wait(%L)', jsonb_build_object('action', 'bills', 'id', 1, 'split', jsonb_build_array(pg_temp.l('c2', '103', 200))))) = 'split_sum', 0);
-- пара: накладные остаются
insert into cash_ops(id, onec_id, onec_no, desk_id, op_at, direction, kind, amount, counterparty_id, counterparty_name) values (70, 'x', '0001', '00000000-0000-0000-0000-00000000d001', now(), 'in', 'buyer', 350, 1, 'Покупець');
select app_private.cash_wait_check();
select pg_temp.t('пара сошлась, накладные остались и видны рядом с парой', (select op_id = 70 and split is not null from app_private.cash_wait where id = 2) and (select j->'pairs'->0->'pays'->0->>'no' = 'МК0000101' from (select public.cash_wait('{"action":"list"}') j) q), (select public.cash_wait('{"action":"list"}')));
select pg_temp.t('к сошедшемуся ордеру не дописать', pg_temp.err($$select public.cash_wait('{"action":"bills","id":2,"split":[]}')$$) = 'wait_paired', 0);
-- из черновиков дня
create function public.cf(p jsonb) returns jsonb language sql as $$ select app_private.cash_fast_fn(p) $$;
create function pg_temp.f(d text, k text, a numeric, sp jsonb) returns jsonb language sql as $$ select public.cf(jsonb_build_object('action', 'post', 'rows', jsonb_build_array(jsonb_build_object('id', k, 'data', jsonb_build_object('desk', d, 'dt', app_private.kyiv_day(now())::text, 'in', a, 'cp', 1, 'kind', 'buyer', 'co', 'none', 'split', sp))))) $$;
delete from r where k = 'f'; insert into r select 'f', pg_temp.f('00000000-0000-0000-0000-00000000d001', '10000000-0000-0000-0000-000000000001', 550, jsonb_build_array(pg_temp.l('c1', '102', 550)));
select pg_temp.t('черновики: накладная ушла с ордером', ((select j from r where k = 'f')->'rows'->0) ? 'wait' and (select split->0->>'doc' = pg_temp.d('102') from app_private.cash_wait order by id desc limit 1), (select to_jsonb(w) from app_private.cash_wait w order by id desc limit 1));
delete from r where k = 'f'; insert into r select 'f', pg_temp.f('00000000-0000-0000-0000-00000000d001', '10000000-0000-0000-0000-000000000001', 550, jsonb_build_array(pg_temp.l('c1', '102', 550)));
select pg_temp.t('повтор того же нажатия второго ордера не делает', ((select j from r where k = 'f')->'rows'->0->>'again') = 'true' and (select count(*) = 1 from app_private.cash_wait where draft_id = '10000000-0000-0000-0000-000000000001'), 0);
select pg_temp.t('ошибка накладной приходит в строку, остальное живо', (pg_temp.f('00000000-0000-0000-0000-00000000d001', '10000000-0000-0000-0000-000000000002', 5, jsonb_build_array(pg_temp.l('c1', '102', 4)))->'rows'->0->>'err') = 'split_sum', 0);
delete from r where k = 'f'; insert into r select 'f', pg_temp.f('00000000-0000-0000-0000-00000000d003', '10000000-0000-0000-0000-000000000003', 550, jsonb_build_array(pg_temp.l('c1', '102', 550)));
select pg_temp.t('касса сайта: расшифровка уходит прежней дорогой', ((select j from r where k = 'f')->'rows'->0) ? 'op' and (select p->'split'->0->>'doc' = pg_temp.d('102') and p->>'split_over' = 'true' from saved), (select p from saved));
-- права
set t.edit = ''; select pg_temp.t('кто только смотрит, выбирать и дописывать не может', pg_temp.err($$select public.cash_bills('{"desk":"00000000-0000-0000-0000-00000000d001","cp":1}')$$) = 'not_allowed' and pg_temp.err($$select public.cash_wait('{"action":"bills","id":1,"split":[]}')$$) = 'not_allowed', 0);
select pg_temp.t('права на функции', not has_function_privilege('anon', 'public.cash_bills(jsonb)', 'execute') and has_function_privilege('authenticated', 'public.cash_bills(jsonb)', 'execute') and not has_function_privilege('authenticated', 'app_private.cash_bills_clean(uuid,uuid,text,bigint,numeric,jsonb)', 'execute') and not has_function_privilege('authenticated', 'app_private.cash_wait_bills(jsonb)', 'execute'), 0);
