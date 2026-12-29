-- Подбор людей, база. psql -d <копия с миграцией> -f base.sql; всё откатывается. Люди выдуманные.
\set ON_ERROR_STOP 1
begin;
set local session_replication_role = replica;
create temp table res(n serial, name text, ok boolean, got text); grant all on res, res_n_seq to public;
insert into auth.users(id, email) select ('00000000-0000-0000-0000-0000000000' || x)::uuid, x || '@test.invalid' from unnest(array['b1','b2','b3','b4']) x on conflict do nothing;
insert into public.app_users(user_id, role, full_name, status, email, sections, is_director) values
 ('00000000-0000-0000-0000-0000000000b1','owner','Власниця','active','b1@test.invalid','{}',false),('00000000-0000-0000-0000-0000000000b2','member','Бухгалтер','active','b2@test.invalid','{}',false),
 ('00000000-0000-0000-0000-0000000000b3','member','Директор','active','b3@test.invalid','{}',true),('00000000-0000-0000-0000-0000000000b4','member','Вимкнений','disabled','b4@test.invalid','{}',false)
 on conflict (user_id) do update set role = excluded.role, status = excluded.status, is_director = excluded.is_director;
insert into auth.sessions(id, user_id, aal, created_at, updated_at, refreshed_at) select ('00000000-0000-0000-0000-0000000000' || x || '')::uuid, ('00000000-0000-0000-0000-0000000000' || x)::uuid, 'aal1', now(), now(), now() from unnest(array['b1','b2','b3','b4']) x on conflict do nothing;
delete from app_private.sec_state where key = 'code_required';
create function pg_temp.me(u text) returns void language plpgsql as $$ begin
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-0000000000' || u, 'role', 'authenticated', 'session_id', '00000000-0000-0000-0000-0000000000' || u, 'aal', 'aal1', 'amr', json_build_array(json_build_object('method','password','timestamp', extract(epoch from now())::bigint)))::text, true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000' || u, true); end $$;
create function pg_temp.t(name text, got text, want text) returns void language sql as $$ insert into res(name, ok, got) values (name, got is not distinct from want, got) $$;
create function pg_temp.e(q text) returns text language plpgsql as $$ begin execute q; return 'ок'; exception when others then return sqlstate || ' ' || sqlerrm; end $$;
insert into public.user_access(user_id, area, can_view, can_edit) values ('00000000-0000-0000-0000-0000000000b2','cash.journal',true,true),('00000000-0000-0000-0000-0000000000b3','sys.users',true,true) on conflict do nothing;
insert into public.user_scope(user_id, kind, ref) values ('00000000-0000-0000-0000-0000000000b2','company','*') on conflict do nothing;
create function pg_temp.l(p text) returns jsonb language sql as $$ select public.staff_link(p::jsonb) $$;
insert into public.onec_orgs(code_1c, code, name) values ('orgA','1','ТОВ Перша'),('orgB','2','ТОВ Друга') on conflict do nothing;
insert into public.persons(id, full_name, tax_id) overriding system value values (9001,'Лісова Марія Петрівна','1111111111'),(9002,'Дубова Олена Іванівна','2222222222'),(9003,'Сосновий Петро Ілліч','3333333333'),(9004,'Кленова Ганна Юріївна','4444444444');
insert into public.onec_persons(code_1c, code, name, inn, person_id, deleted, is_group) values
 ('p1','000101','Лісова Марія Петрівна','1111111111',9001,false,false),('p1b','000102','Лісова Марія Петрівна','1111111111',9001,false,false),
 ('p2','000103','Дубова Олена Іванівна','2222222222',9002,false,false),('p2x','000104','Дубова Олена Сергіївна',null,null,false,false),
 ('p3','000105','Сосновий Петро Ілліч','3333333333',9003,false,false),('p4','000106','Вербова Інна Олегівна',null,null,false,false),
 ('p5','000107','Калинова Ніна Василівна',null,null,false,false),('pdel','000108','Видалений Іван Іванович',null,null,true,false),('pg','000109','Продавці',null,null,false,true),('p6','000110','Горіхова Тамара Львівна',null,null,false,false),('p7','000111','Самослов',null,null,false,false);
insert into public.onec_staff(code_1c, name, person_1c, org_1c, position, dept, hired, fired, deleted) values
 ('s1','Лісова','p1','orgA','Бухгалтер','Офіс','2024-01-01',null,false),('s2','Лісова','p1','orgB','Касир','Офіс','2025-01-01',null,false),('s3','Лісова','p1','orgB','Комірник',null,'2020-01-01','2021-01-01',false),
 ('s4','Дубова','p2','orgA','Менеджер',null,'2023-01-01',null,false),('s5','Дубова','p2x','orgB','Продавець',null,'2023-05-01',null,false),
 ('s6','Сосновий','p3','orgA','Водій',null,'2020-01-01','2025-05-05',false),('s7','Вербова','p4','orgA','Оператор',null,'2025-01-01',null,false),('s8','Калинова','p5','orgA','Оператор',null,'2025-01-01',null,false),('sdel','Калинова','p5','orgB','Помилка',null,'2025-01-01',null,true);
insert into public.employees(id, full_name, position, dept, company_id, person_id, fired_on) overriding system value values
 (8001,'Лісова Марія Петрівна','Бухгалтер','Офіс',null,9001,null),(8002,'Дубова Олена Іванівна','Менеджер','Офіс',null,9002,null),(8003,'Сосновий Петро Ілліч','Водій','Офіс',null,9003,'2025-05-05'),
 (8005,'Калинова Ніна В.','Оператор','Офіс',null,null,null),(8007,'Тільки Сайтова Людина','Кур''єр','Офіс',null,null,null);
insert into public.employee_rates(employee_id, from_month, rate) values (8001,'2026-01-01',100),(8005,'2026-01-01',90);
insert into public.onec_raw(meta, id, kind, data) values ('Справочник.Пользователи','u1','ref','{"Наименование":"Лісова М"}'),('Справочник.Пользователи','u2','ref','{"Наименование":"Олена"}'),('Справочник.Пользователи','u3','ref','{"Наименование":"Вербова"}');
create temp table was as select (select jsonb_agg(to_jsonb(e) order by id) from public.employees e) emp, (select jsonb_agg(to_jsonb(r)) from public.employee_rates r) rates, (select jsonb_agg(to_jsonb(a)) from public.user_access a) acc, (select count(*) from public.persons) prs; grant all on was to public;
create function pg_temp.f(q text, k text) returns jsonb language sql as $$ select x from jsonb_array_elements(pg_temp.l(jsonb_build_object('op','find','q',q)::text)->'rows') x where x->>'key' = k $$;
create function pg_temp.lk(p jsonb) returns text language sql as $$ select pg_temp.e(format('select public.staff_link(%L::jsonb)', p || jsonb_build_object('op','link','token', public.staff_link(p || '{"op":"preview"}')->>'token'))) $$;

set local role authenticated; select pg_temp.me('b1');
-- один человек, несколько трудоустройств и две записи в 1С
select pg_temp.t('один человек в двух организациях: работы отдельно', (select string_agg(concat_ws('/', j->>'org', j->>'position', j->>'works'), '; ') from jsonb_array_elements(pg_temp.f('лісова марія','o:p1')->'jobs') j), 'ТОВ Друга/Касир/true; ТОВ Перша/Бухгалтер/true; ТОВ Друга/Комірник/false');
select pg_temp.t('две записи в 1С не склеены, но видны', (pg_temp.f('лисова','o:p1')->>'twins') || ' ' || (pg_temp.f('лисова','o:p1b')->>'twins'), '["000102"] ["000101"]');
select pg_temp.t('он уже в списке', pg_temp.f('лісова','o:p1')->>'why', 'in_list');
select pg_temp.t('поиск по-русски и по коду', (select count(*)::text from jsonb_array_elements(pg_temp.l('{"op":"find","q":"Дубова Елена"}')->'rows')) || (pg_temp.f('000103','o:p2')->>'name'), '2Дубова Олена Іванівна');
-- однофамильцы
select pg_temp.t('однофамилец: видно сколько ещё таких', (pg_temp.f('дубова','o:p2')->>'same') || (pg_temp.f('дубова','o:p2x')->>'why'), '1no_card');
-- причины
select pg_temp.t('уволен: карточка закрыта', (pg_temp.f('сосновий','o:p3')->>'why') || (pg_temp.f('сосновий','o:p3')->>'fired'), 'card_fired2025-05-05');
select pg_temp.t('карточки нет', pg_temp.f('вербова','o:p4')->>'why', 'no_card');
select pg_temp.t('карточка есть, но с 1С не связана', (pg_temp.f('калинова','o:p5')->>'why') || (pg_temp.f('калинова','o:p5')->'maybe'->0->>'id'), 'card_not_joined8005');
select pg_temp.t('без единого трудоустройства', (pg_temp.f('горіхова','o:p6')->>'works') || jsonb_array_length(pg_temp.f('горіхова','o:p6')->'jobs'), 'false0');
select pg_temp.t('помеченная на удаление работа не видна', jsonb_array_length(pg_temp.f('калинова','o:p5')->'jobs')::text, '1');
select pg_temp.t('помеченных на удаление и папок нет', (select count(*)::text from jsonb_array_elements(pg_temp.l('{"op":"find","q":"видалений"}')->'rows')) || (select count(*) from jsonb_array_elements(pg_temp.l('{"op":"find","q":"продавці"}')->'rows')), '00');
select pg_temp.t('запись из одного слова: не лезет в чужой поиск', (select string_agg(x->>'key', ',') from jsonb_array_elements(pg_temp.l('{"op":"find","q":"Вербова Інна"}')->'rows') x), 'o:p4');
select pg_temp.t('запись из одного слова: не лезет и с похожими', (select count(*)::text from jsonb_array_elements(pg_temp.l('{"op":"find","q":"Вербова Інна","near":true}')->'rows') x where x->>'key' = 'o:p7'), '0');
select pg_temp.t('запись из одного слова: сама находится', pg_temp.f('самослов','o:p7')->>'why', 'no_card');
select pg_temp.t('карточка только на сайте', pg_temp.f('сайтова','e:8007')->>'src', 'site');
select pg_temp.t('пустой поиск', pg_temp.e($q$select public.staff_link('{"op":"find","q":" "}')$q$), '22023 short');
insert into res(name, ok) select 'ІПН, рождение и счета не отдаются', (pg_temp.l('{"op":"find","q":"лісова"}')::text || pg_temp.l('{"op":"preview","login":"u1","to":"o:p1"}')::text) !~ '1111111111|birth|inn|iban';
select pg_temp.t('логины: сначала непривязанные', (select count(*)::text from jsonb_array_elements(pg_temp.l('{"op":"subjects","q":""}')->'logins') x where not x ? 'linked' or x->>'linked' is null), '3');
-- просмотр и связь
select pg_temp.t('просмотр: можно, работ больше одной', (pg_temp.l('{"op":"preview","login":"u1","to":"o:p1"}')->>'can') || (pg_temp.l('{"op":"preview","login":"u1","to":"o:p1"}')->>'warn'), 'true["many_jobs"]');
select pg_temp.t('просмотр ничего не пишет', (select count(*)::text from public.audit_log where tbl = 'employee_1c_links'), '0');
select pg_temp.t('без просмотра связать нельзя', pg_temp.e($q$select public.staff_link('{"op":"link","login":"u1","to":"o:p1"}')$q$), '40001 changed');
select pg_temp.t('связали', pg_temp.lk('{"login":"u1","to":"o:p1"}'), 'ок');
reset role; select pg_temp.t('связь записана на карточку', (select employee_id::text from public.employee_1c_links where onec_user_id = 'u1'), '8001');
select pg_temp.t('строка в журнале', (select concat_ws('|', action, new_data->>'связан', note) from public.audit_log where tbl = 'employee_1c_links'), 'link|Лісова Марія Петрівна|Логин 1С «Лісова М» связан с карточкой сотрудника'); set local role authenticated;
select pg_temp.t('повторная связь с тем же', pg_temp.lk('{"login":"u1","to":"o:p1"}'), '42501 already');
select pg_temp.t('перепривязка без явного согласия', pg_temp.lk('{"login":"u1","to":"o:p2"}'), '23505 already_linked');
insert into res(name, ok, got) select 'просмотр говорит, с кем связан сейчас', j->'warn' ? 'relink' and j#>>'{subject,now,name}' = 'Лісова Марія Петрівна', j::text from (select pg_temp.l('{"op":"preview","login":"u1","to":"o:p2"}') j) z;
select pg_temp.t('старая кнопка тоже не перепривязывает', pg_temp.e($q$select public.workday_link_1c('{"onec_user_id":"u1","employee_id":8002}')$q$), '23505 already_linked');
select pg_temp.t('перепривязка с согласием', pg_temp.lk('{"login":"u1","to":"o:p2","replace":true}'), 'ок');
select pg_temp.t('старая кнопка снимает связь', pg_temp.e($q$select public.workday_link_1c('{"onec_user_id":"u1","employee_id":null}')$q$), 'ок');
select pg_temp.t('старая кнопка привязывает свободный логин', pg_temp.e($q$select public.workday_link_1c('{"onec_user_id":"u1","employee_id":8001}')$q$), 'ок');
select pg_temp.t('карточки нет: связать нельзя', pg_temp.lk('{"login":"u3","to":"o:p4"}'), '42501 no_card');
select pg_temp.t('похожая карточка: сама не берётся', pg_temp.lk('{"login":"u3","to":"o:p5"}'), '42501 pick_card');
insert into res(name, ok, got) select 'похожую карточку выбрал человек: предупреждение', (j->>'can')::boolean and j->'warn' ? 'by_name', j::text from (select pg_temp.l('{"op":"preview","login":"u3","to":"o:p5","card":8005}') j) z;
select pg_temp.t('чужая карточка вместо похожей не проходит', pg_temp.lk('{"login":"u3","to":"o:p5","card":8001}'), '42501 pick_card');
insert into res(name, ok, got) select 'уволенный: предупреждение', j->'warn' ? 'fired' and j->'warn' ? 'card_fired', j::text from (select pg_temp.l('{"op":"preview","login":"u3","to":"o:p3"}') j) z;
insert into res(name, ok, got) select 'однофамильцы: предупреждение', j->'warn' ? 'same_name', j::text from (select pg_temp.l('{"op":"preview","login":"u2","to":"o:p2"}') j) z;
-- между просмотром и нажатием карточку закрыли
create temp table tk as select pg_temp.l('{"op":"preview","login":"u2","to":"o:p2"}')->>'token' t; reset role; update public.employees set fired_on = '2026-01-01' where id = 8002; set local role authenticated;
select pg_temp.t('за это время данные изменились: не связываем', pg_temp.e(format('select public.staff_link(%L)', jsonb_build_object('op','link','login','u2','to','o:p2','token',(select t from tk)))), '40001 changed'); reset role; update public.employees set fired_on = null where id = 8002; set local role authenticated;
-- вход на сайт
insert into res(name, ok, got) select 'вход на сайт: сказано про «Мой кабинет»', j->'warn' ? 'cabinet' and (j->>'can')::boolean, j::text from (select pg_temp.l('{"op":"preview","user":"00000000-0000-0000-0000-0000000000b2","to":"o:p2"}') j) z;
select pg_temp.t('вход связан', pg_temp.lk('{"user":"00000000-0000-0000-0000-0000000000b2","to":"o:p2"}'), 'ок');
select pg_temp.t('старая кнопка вход не перепривязывает', pg_temp.e($q$select public.workday_link_1c('{"user_id":"00000000-0000-0000-0000-0000000000b2","employee_id":8001}')$q$), '23505 already_linked');
select pg_temp.t('перепривязка входа без согласия', pg_temp.lk('{"user":"00000000-0000-0000-0000-0000000000b2","to":"o:p1"}'), '23505 already_linked');
insert into res(name, ok, got) select 'у человека уже есть другой вход: названо кем', j->>'other_user' = 'Бухгалтер', j::text from (select pg_temp.l('{"op":"preview","user":"00000000-0000-0000-0000-0000000000b1","to":"o:p2"}') j) z;
select pg_temp.t('нет такого логина', pg_temp.e($q$select public.staff_link('{"op":"preview","login":"нет","to":"o:p1"}')$q$), 'P0002 no_login');
select pg_temp.t('нет такого человека', pg_temp.e($q$select public.staff_link('{"op":"preview","login":"u2","to":"o:pdel"}')$q$), 'P0002 no_person');
-- карточки, ставки, доступы, число людей не тронуты
reset role;
insert into res(name, ok) select 'карточки, ставки, доступы и физлица не изменились', w.emp = (select jsonb_agg(to_jsonb(e) order by id) from public.employees e) and w.rates = (select jsonb_agg(to_jsonb(r)) from public.employee_rates r) and w.acc = (select jsonb_agg(to_jsonb(a)) from public.user_access a) and w.prs = (select count(*) from public.persons) from was w;
set local role authenticated;
-- вход с карточкой, выбранной по имени: у входа и карточки одно физлицо, ставка та же
reset role; insert into public.employees(id, full_name, position, dept) overriding system value values (8006,'Горіхова Тамара Львівна','Кухар','Офіс'); insert into public.persons(id, full_name, tax_id) overriding system value values (9006,'Горіхова Тамара Львівна','6666666666'); update public.onec_persons set person_id = 9006 where code_1c = 'p6'; set local role authenticated; select pg_temp.me('b1');
select pg_temp.t('вход по карточке, выбранной по имени', pg_temp.lk('{"user":"00000000-0000-0000-0000-0000000000b4","to":"o:p6","card":8006}'), 'ок'); reset role;
select pg_temp.t('вход и карточка на одном физлице', (select u.person_id || ' ' || e.person_id from public.app_users u, public.employees e where u.user_id = '00000000-0000-0000-0000-0000000000b4' and e.id = 8006), '9006 9006');
set local role authenticated; select pg_temp.me('b1'); select pg_temp.t('вход к карточке, которой нет в 1С', pg_temp.lk('{"user":"00000000-0000-0000-0000-0000000000b3","to":"e:8007"}'), 'ок'); reset role;
select pg_temp.t('у карточки появилось физлицо, то же, что у входа', (select (u.person_id = e.person_id)::text from public.app_users u, public.employees e where u.user_id = '00000000-0000-0000-0000-0000000000b3' and e.id = 8007), 'true'); set local role authenticated;
-- вход уже на физлице, а карточки нет: завести карточку и присоединить
reset role; insert into public.persons(id, full_name, tax_id) overriding system value values (9008,'Ялинова Віра Петрівна','8888888888'); insert into public.onec_persons(code_1c, code, name, inn, person_id, deleted, is_group) values ('p8','000112','Ялинова Віра Петрівна','8888888888',9008,false,false);
update public.app_users set person_id = 9008 where user_id = '00000000-0000-0000-0000-0000000000b1'; set local role authenticated; select pg_temp.me('b1');
select pg_temp.t('вход на физлице без карточки: сказано, что карточки нет', pg_temp.lk('{"user":"00000000-0000-0000-0000-0000000000b1","to":"o:p8"}'), '42501 no_card');
reset role; insert into public.employees(id, full_name, position, dept) overriding system value values (8008,'Ялинова Віра Петрівна','Касир','Офіс'); set local role authenticated; select pg_temp.me('b1');
select pg_temp.t('карточку завели: сама не берётся', pg_temp.lk('{"user":"00000000-0000-0000-0000-0000000000b1","to":"o:p8"}'), '42501 pick_card');
insert into res(name, ok, got) select 'карточку выбрали: замены связи нет', (j->>'can')::boolean and not j->'warn' ? 'relink' and j->'warn' ? 'by_name', j::text from (select pg_temp.l('{"op":"preview","user":"00000000-0000-0000-0000-0000000000b1","to":"o:p8","card":8008}') j) z;
select pg_temp.t('карточка присоединена', pg_temp.lk('{"user":"00000000-0000-0000-0000-0000000000b1","to":"o:p8","card":8008}'), 'ок'); reset role;
select pg_temp.t('вход остался на своём физлице, карточка там же', (select u.person_id || ' ' || e.person_id from public.app_users u, public.employees e where u.user_id = '00000000-0000-0000-0000-0000000000b1' and e.id = 8008), '9008 9008'); set local role authenticated; select pg_temp.me('b1');
select pg_temp.t('теперь уже связан', pg_temp.lk('{"user":"00000000-0000-0000-0000-0000000000b1","to":"o:p8"}'), '42501 already');
-- права
select pg_temp.me('b2'); select pg_temp.t('бухгалтер только с кассой: закрыто', left(pg_temp.e($q$select public.staff_link('{"op":"find","q":"лісова"}')$q$), 5), '42501');
reset role; insert into public.user_access(user_id, area, can_view, can_edit) values ('00000000-0000-0000-0000-0000000000b2','ref.staff',true,false) on conflict (user_id, area) do update set can_view = true, can_edit = excluded.can_edit; set local role authenticated; select pg_temp.me('b2');
insert into res(name, ok, got) select '«Сотрудники» открыты: логины видны, входы на сайт нет', x->>'users' = '[]' and jsonb_array_length(x->'logins') = 3, x::text from (select case when pg_temp.e($q$select public.staff_link('{"op":"subjects"}')$q$) = 'ок' then pg_temp.l('{"op":"subjects"}') end x) z;
insert into res(name, ok, got) select '«Сотрудники» открыты: поиск есть, вход на сайт связать нельзя', pg_temp.e($q$select public.staff_link('{"op":"find","q":"лісова"}')$q$) = 'ок' and pg_temp.lk('{"user":"00000000-0000-0000-0000-0000000000b1","to":"o:p1"}') = '42501 no_right', pg_temp.e($q$select public.staff_link('{"op":"find","q":"лісова"}')$q$) || pg_temp.lk('{"user":"00000000-0000-0000-0000-0000000000b1","to":"o:p1"}');
reset role; delete from public.user_access where user_id = '00000000-0000-0000-0000-0000000000b2' and area = 'ref.staff'; set local role authenticated; select pg_temp.me('b2');
select pg_temp.t('право забрали: сразу закрыто', left(pg_temp.e($q$select public.staff_link('{"op":"find","q":"лісова"}')$q$), 5), '42501');
select pg_temp.me('b3'); select pg_temp.t('директор «Фотографию дня» не ведёт: закрыто', left(pg_temp.e($q$select public.staff_link('{"op":"find","q":"лісова"}')$q$), 5), '42501');
select pg_temp.me('b4'); select pg_temp.t('отключённый человек', left(pg_temp.e($q$select public.staff_link('{"op":"find","q":"лісова"}')$q$), 5), '42501');
reset role; set local role anon; select pg_temp.t('без входа нельзя', left(pg_temp.e($q$select public.staff_link('{"op":"find","q":"лісова"}')$q$), 5), '42501');
reset role;
\pset tuples_only on
\pset format unaligned
select case when ok then 'PASS' else 'FAIL' end || ' | ' || name || case when ok then '' else ' | ' || coalesce(got, '') end from res order by n;
select 'ИТОГО: ' || count(*) filter (where ok) || ' из ' || count(*) from res;
rollback;
