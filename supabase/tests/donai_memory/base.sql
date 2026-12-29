-- Память Donai, база. psql -d <копия с миграцией> -f base.sql; всё откатывается. Люди выдуманные.
\set ON_ERROR_STOP 1
begin;
set local session_replication_role = replica;
create temp table res(n serial, name text, ok boolean, got text); grant all on res, res_n_seq to public;
insert into auth.users(id, email) select ('00000000-0000-0000-0000-0000000000' || x)::uuid, x || '@test.invalid' from unnest(array['b1','b2','b3','b4']) x on conflict do nothing;
insert into public.app_users(user_id, role, full_name, status, email, sections, is_director) values
 ('00000000-0000-0000-0000-0000000000b1','owner','Власниця','active','b1@test.invalid','{}',false),('00000000-0000-0000-0000-0000000000b2','member','Бухгалтер','active','b2@test.invalid','{}',false),
 ('00000000-0000-0000-0000-0000000000b3','member','Директор','active','b3@test.invalid','{}',true),('00000000-0000-0000-0000-0000000000b4','member','Вимкнений','disabled','b4@test.invalid','{}',false)
 on conflict (user_id) do update set role = excluded.role, status = excluded.status, is_director = excluded.is_director;
insert into public.user_access(user_id, area, can_view, can_edit) values ('00000000-0000-0000-0000-0000000000b2','cash.journal',true,true),('00000000-0000-0000-0000-0000000000b2','bank.journal',true,false),('00000000-0000-0000-0000-0000000000b3','sys.users',true,true) on conflict do nothing;
insert into public.user_scope(user_id, kind, ref) values ('00000000-0000-0000-0000-0000000000b2','company','*') on conflict do nothing;
insert into auth.sessions(id, user_id, aal, created_at, updated_at, refreshed_at) select ('00000000-0000-0000-0000-0000000000' || x || '')::uuid, ('00000000-0000-0000-0000-0000000000' || x)::uuid, 'aal1', now(), now(), now() from unnest(array['b1','b2','b3','b4']) x on conflict do nothing;
delete from app_private.sec_state where key = 'code_required';
create function pg_temp.me(u text) returns void language plpgsql as $$ begin
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-0000000000' || u, 'role', 'authenticated', 'session_id', '00000000-0000-0000-0000-0000000000' || u, 'aal', 'aal1', 'amr', json_build_array(json_build_object('method','password','timestamp', extract(epoch from now())::bigint)))::text, true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000' || u, true); end $$;
create function pg_temp.t(name text, got text, want text) returns void language sql as $$ insert into res(name, ok, got) values (name, got is not distinct from want, got) $$;
create function pg_temp.e(q text) returns text language plpgsql as $$ begin execute q; return 'ок'; exception when others then return sqlstate || ' ' || sqlerrm; end $$;
create function pg_temp.m(p text) returns jsonb language sql as $$ select public.donai_mem(p::jsonb) $$;
create function pg_temp.say(q text, a text, extra text default '') returns jsonb language sql as $$ select public.donai_mem(jsonb_build_object('op','say','msgs', jsonb_build_array(jsonb_build_object('role','user','text',q), jsonb_build_object('role','assistant','text',a)))) $$;
set local role authenticated;
-- бухгалтер ведёт разговор
select pg_temp.me('b2');
select pg_temp.t('пустая память', pg_temp.m('{"op":"load","v":2}')->>'msgs', '[]');
select pg_temp.say('Сколько денег в кассе Полтава?', 'В кассе Полтава 12 345 ₴.');
select pg_temp.t('перезагрузка: разговор на месте', (select string_agg(x->>'text', ' / ') from jsonb_array_elements(pg_temp.m('{"op":"load","v":2}')->'msgs') x), 'Сколько денег в кассе Полтава? / В кассе Полтава 12 345 ₴.');
select count(*) from (select pg_temp.say('Вопрос номер ' || g, 'Ответ номер ' || g) from generate_series(1, 14) g) z;
select pg_temp.t('30 сообщений: все видны человеку', jsonb_array_length(pg_temp.m('{"op":"load","v":2}')->'msgs')::text, '30');
select pg_temp.t('в модель уходит не больше 12', jsonb_array_length(pg_temp.m('{"op":"ctx","q":"привет"}')->'msgs')::text, '12');
insert into res(name, ok, got) select 'старое место находится по словам вопроса', j->>'old' ~ '12 345', j->>'old' from (select pg_temp.m('{"op":"ctx","q":"а что там было в кассе Полтава"}') j) z;
select pg_temp.t('не относящееся к вопросу не подгружается', pg_temp.m('{"op":"ctx","q":"молоко и жирность"}')->>'old', '[]');
insert into res(name, ok, got) select 'поиск по просьбе', (j->>'rows') ~ 'Полтава', j->>'rows' from (select pg_temp.m('{"op":"recall","q":"Полтава"}') j) z;
select pg_temp.t('поиск за другой день пуст', pg_temp.m('{"op":"recall","q":"Полтава","from":"2020-01-01","to":"2020-01-02"}')->>'rows', '[]');
-- заметки
insert into res(name, ok) select 'заметка записана', (pg_temp.m('{"op":"note_save","text":"  Отвечать   коротко "}')->>'text') = 'Отвечать коротко';
insert into res(name, ok) select 'повтор не создаёт вторую', (select count(*) from (select pg_temp.m('{"op":"note_save","text":"отвечать коротко"}')) z) = 1 and jsonb_array_length(pg_temp.m('{"op":"notes"}')->'rows') = 1;
select pg_temp.t('правка заметки', pg_temp.m(jsonb_build_object('op','note_save','id',pg_temp.m('{"op":"notes"}')->'rows'->0->'id','text','Отвечать одной фразой')::text)->>'text', 'Отвечать одной фразой');
select pg_temp.t('заметка уходит в модель', pg_temp.m('{"op":"ctx","q":"x"}')->'notes'->0->>'text', 'Отвечать одной фразой');
select pg_temp.m('{"op":"note_save","text":"В январе считаем по дням","donai":true}');
select pg_temp.t('пустая заметка', pg_temp.e($q$select public.donai_mem('{"op":"note_save","text":"  "}')$q$), '22023 empty');
-- номера карт и счетов
select pg_temp.say('карта 4444 3333 2222 1111 и 5555444433332222, счёт UA213223130000026007233566001, телефон 380671234567, сумма 25 497 283 26 058 034', 'понял');
select pg_temp.t('карты и счета замаскированы, телефон и суммы целы', (select x->>'text' from jsonb_array_elements(pg_temp.m('{"op":"load","v":2}')->'msgs') x where x->>'text' ~ '^карта'), 'карта ••••1111 и ••••2222, счёт UA••••6001, телефон 380671234567, сумма 25 497 283 26 058 034');
-- чужой человек
reset role; create temp table ids as select (select max(id) from app_private.donai_notes) note; grant all on ids to public; set local role authenticated;
select pg_temp.me('b1');
select pg_temp.t('владелец не видит чужой разговор', pg_temp.m('{"op":"load","v":2}')->>'msgs', '[]');
select pg_temp.t('владелец не видит чужие заметки', pg_temp.m('{"op":"notes"}')->>'rows', '[]');
select pg_temp.t('чужой номер разговора не открывается', pg_temp.e($q$select public.donai_mem('{"op":"open","conv":1}')$q$), 'P0002 not_found');
select pg_temp.t('чужая заметка не удаляется', pg_temp.m(jsonb_build_object('op','note_del','id',(select note from ids))::text)->>'deleted', '0');
select pg_temp.t('чужая заметка не правится', pg_temp.e(format($q$select public.donai_mem('{"op":"note_save","id":%s,"text":"взлом"}')$q$, (select note from ids))), 'P0002 not_found');
select pg_temp.t('чужое не находится поиском', pg_temp.m('{"op":"recall","q":"Полтава"}')->>'rows', '[]');
select pg_temp.t('таблица закрыта', left(pg_temp.e('select * from app_private.donai_msgs'), 5), '42501');
select pg_temp.me('b3');
select pg_temp.t('директор и администратор не видят чужое', pg_temp.m('{"op":"load","v":2}')->>'msgs', '[]');
select pg_temp.say('Мой вопрос', 'Мой ответ');
select pg_temp.t('директор ведёт свой разговор', jsonb_array_length(pg_temp.m('{"op":"load","v":2}')->'msgs')::text, '2');
select pg_temp.me('b4');
select pg_temp.t('отключённый человек', left(pg_temp.e($q$select public.donai_mem('{"op":"load","v":2}')$q$), 5), '42501');
-- отзыв прав
reset role; delete from public.user_access where user_id = '00000000-0000-0000-0000-0000000000b2' and area = 'bank.journal'; set local role authenticated; select pg_temp.me('b2');
insert into res(name, ok, got) select 'право забрали: ответы скрыты, вопросы остались', (select bool_and((x->>'role' = 'user') = (not x ? 'hid')) from jsonb_array_elements(j->'msgs') x) and j::text !~ '12 345', left(j::text, 300) from (select pg_temp.m('{"op":"load","v":2}') j) z;
insert into res(name, ok, got) select 'право забрали: в модель старые ответы не уходят', j::text !~ '12 345|Ответ номер' and j::text !~ 'В январе', left(j::text, 300) from (select pg_temp.m('{"op":"ctx","q":"в кассе Полтава"}') j) z;
insert into res(name, ok, got) select 'право забрали: поиском не найти', (j->>'rows') !~ '12 345' and (j->>'hidden')::int > 0, left(j::text, 300) from (select pg_temp.m('{"op":"recall","q":"Полтава"}') j) z;
insert into res(name, ok) select 'скрытую заметку можно удалить', (pg_temp.m(jsonb_build_object('op','note_del','id',(select x->'id' from jsonb_array_elements(pg_temp.m('{"op":"notes"}')->'rows') x where x ? 'hid' limit 1))::text)->>'deleted') = '1';
reset role; insert into public.user_access(user_id, area, can_view, can_edit) values ('00000000-0000-0000-0000-0000000000b2','bank.journal',true,false),('00000000-0000-0000-0000-0000000000b2','acc.reports',true,false) on conflict do nothing; set local role authenticated; select pg_temp.me('b2');
insert into res(name, ok) select 'права вернули и добавили: ответы снова видны', pg_temp.m('{"op":"load","v":2}')::text ~ '12 345';
reset role; update public.user_scope set ref = '00000000-0000-0000-0000-00000000c001' where user_id = '00000000-0000-0000-0000-0000000000b2' and kind = 'company'; set local role authenticated; select pg_temp.me('b2');
insert into res(name, ok) select 'оставили одну организацию из всех: ответы скрыты', pg_temp.m('{"op":"load","v":2}')::text !~ '12 345';
select pg_temp.say('Вопрос по одной организации', 'Ответ по одной 777');
reset role; update public.user_scope set ref = '*' where user_id = '00000000-0000-0000-0000-0000000000b2' and kind = 'company'; set local role authenticated; select pg_temp.me('b2');
insert into res(name, ok) select 'открыли все организации: видно и то, и другое', j ~ '12 345' and j ~ '777' from (select pg_temp.m('{"op":"load","v":2}')::text j) z;
-- новый разговор, список, удаление
select pg_temp.t('новый разговор пуст', pg_temp.m('{"op":"new"}')->>'conv', '2');
select pg_temp.t('новый разговор пуст и после перезагрузки', pg_temp.m('{"op":"load","v":2}')->>'msgs', '[]');
select pg_temp.say('Второй разговор', 'Да');
insert into res(name, ok, got) select 'список разговоров', jsonb_array_length(j->'rows') = 2 and j->'rows'->1->>'title' = 'Сколько денег в кассе Полтава?', j::text from (select pg_temp.m('{"op":"convs"}') j) z;
insert into res(name, ok) select 'второе устройство дописывает в свой разговор', (pg_temp.m('{"op":"say","conv":1,"msgs":[{"role":"user","text":"с телефона"}]}')->>'conv') = '1';
insert into res(name, ok) select 'прошлый разговор открывается', (pg_temp.m('{"op":"open","conv":1}')->>'conv') = '1' and pg_temp.m('{"op":"load","v":2}')::text ~ 'с телефона';
select pg_temp.t('страница до исправления памяти не берёт и своё не стирает', pg_temp.e($q$select public.donai_mem('{"op":"load"}')$q$), '22023 old_page');
insert into res(name, ok, got) select 'перенос со второго устройства: отдельный разговор, остальные целы', j->>'conv' = '3' and not j ? 'had' and pg_temp.m('{"op":"load","v":2}')->'msgs'->0->>'text' = 'старое' and jsonb_array_length(pg_temp.m('{"op":"convs"}')->'rows') = 3, j::text from (select pg_temp.m('{"op":"say","first":true,"msgs":[{"role":"user","text":"старое"},{"role":"assistant","text":"и ответ"}]}') j) z;
select pg_temp.m('{"op":"open","conv":1}');
insert into res(name, ok, got) select 'тот же перенос из второй вкладки: не дублируется, открыт он же', j->>'had' = 'true' and j->>'conv' = '3' and jsonb_array_length(pg_temp.m('{"op":"convs"}')->'rows') = 3, j::text from (select pg_temp.m('{"op":"say","first":true,"msgs":[{"role":"user","text":"старое"},{"role":"assistant","text":"и ответ"}]}') j) z;
insert into res(name, ok) select 'перенесённый разговор удаляется один', (pg_temp.m('{"op":"forget","conv":3}')->>'deleted')::int = 2;
insert into res(name, ok) select 'удалить один разговор', (pg_temp.m('{"op":"forget","conv":1}')->>'deleted')::int > 30 and jsonb_array_length(pg_temp.m('{"op":"convs"}')->'rows') = 1;
insert into res(name, ok) select 'удалить всё, заметки остаются', (pg_temp.m('{"op":"forget","all":true}')->>'deleted')::int > 0 and pg_temp.m('{"op":"load","v":2}')->>'msgs' = '[]' and jsonb_array_length(pg_temp.m('{"op":"notes"}')->'rows') = 1;
insert into res(name, ok) select 'перенос из браузера на пустое', jsonb_array_length(pg_temp.m('{"op":"say","first":true,"msgs":[{"role":"user","text":"старое"},{"role":"assistant","text":"ответ"}]}')->'ids') = 2;
select pg_temp.t('неизвестная команда', pg_temp.e($q$select public.donai_mem('{"op":"sql"}')$q$), '22023 bad');
select pg_temp.t('команда без op', pg_temp.e($q$select public.donai_mem('{}')$q$), '22023 bad');
reset role; select set_config('request.jwt.claims', '{"role":"anon"}', true), set_config('request.jwt.claim.sub', '', true); set local role anon;
select pg_temp.t('без входа нельзя', left(pg_temp.e($q$select public.donai_mem('{"op":"load","v":2}')$q$), 5), '42501');
reset role;
select pg_temp.t('у чужого разговор директора цел', (select count(*)::text from app_private.donai_msgs where user_id = '00000000-0000-0000-0000-0000000000b3'), '2');
\pset tuples_only on
\pset format unaligned
select case when ok then 'PASS' else 'FAIL' end || ' | ' || name || case when ok then '' else ' | ' || coalesce(got, '') end from res order by n;
select 'ИТОГО: ' || count(*) filter (where ok) || ' из ' || count(*) from res;
rollback;
