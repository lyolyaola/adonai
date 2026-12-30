\set ON_ERROR_STOP 1
create temp table r(n int generated always as identity, name text, ok boolean, got text);
create or replace function pg_temp.t(p_name text, p_got anyelement, p_want anyelement) returns void language sql as $$ insert into r(name, ok, got) values (p_name, p_got is not distinct from p_want, p_got::text) $$;
create or replace function pg_temp.e(p_name text, q text, p_want text) returns void language plpgsql as $$ begin execute q; insert into r(name, ok, got) values (p_name, false, 'прошло'); exception when others then insert into r(name, ok, got) values (p_name, sqlerrm = p_want, sqlerrm); end $$;
grant all on r to authenticated;
\set own '00000000-0000-0000-0000-0000000000a1'
\set k '00000000-0000-0000-0000-0000000000b1'
\set o '00000000-0000-0000-0000-0000000000b2'
\set x '00000000-0000-0000-0000-0000000000b3'
insert into public.cash_ops(op_at,direction,amount,counterparty_id,counterparty_name,kind,onec_id,onec_no,onec) select now()-interval '10 days','in',10,1,'П','buyer','i'||g,'I'||g,'{"resp":"Каса1С"}' from generate_series(1,6) g;
-- права
select set_config('t.uid', :'k', false);
select pg_temp.e('сотрудник окно не открывает', $$select public.donai_team('{}')$$, 'owner_only');
select set_config('t.uid', '', false); select pg_temp.e('без входа нельзя', $$select public.donai_team('{}')$$, 'owner_only');
select pg_temp.t('напрямую функции закрыты', has_function_privilege('authenticated', 'app_private.donai_team_post(bigint,timestamptz)', 'execute') or has_function_privilege('anon', 'public.donai_team(jsonb)', 'execute') or has_table_privilege('authenticated', 'app_private.donai_talk', 'select'), false);
select set_config('t.uid', :'own', false);
select pg_temp.t('выключено: задание ничего не делает', app_private.donai_team_tick(), 'off');
update app_private.donai_team_cfg set enabled = true, docs = true;
-- знакомство: черновик, людям ничего
select public.donai_team(jsonb_build_object('action','start','user',:'k')); select public.donai_team(jsonb_build_object('action','start','user',:'k')); select public.donai_team(jsonb_build_object('action','start','user',:'o')); select public.donai_team(jsonb_build_object('action','start','user',:'x'));
select pg_temp.t('черновик один на человека', (select count(*) from app_private.donai_talk where user_id = :'k'), 1::bigint);
select pg_temp.t('людям не ушло ничего', (select count(*) from public.chat_msgs), 0::bigint);
select pg_temp.t('почта молчит до нажатия', app_private.donai_team_mail_next('2026-12-30 12:00+02'), null::jsonb);
select pg_temp.t('подсказка по документам без сумм', (select body like '%приход денег в кассу.%' and body !~ '₴' from app_private.donai_talk where user_id = :'k'), true);
select pg_temp.t('украинский', (select lang = 'uk' and body like '%Чому%' or body like 'Добрий день%' and body like '%Що входить у вашу роботу щодня?%' from app_private.donai_talk where user_id = :'o'), true);
select pg_temp.t('сказано, что программа', (select bool_and(body ~ '(программа, не человек|програма, не людина)') from app_private.donai_talk), true);
select pg_temp.e('закрытому человеку нельзя', $$select public.donai_team('{"action":"start","user":"00000000-0000-0000-0000-0000000000b4"}')$$, 'bad_user');
select pg_temp.e('владельцу нельзя', $$select public.donai_team('{"action":"start","user":"00000000-0000-0000-0000-0000000000a1"}')$$, 'bad_user');
-- отправка с правкой
select pg_temp.e('пустое не уходит', $$select public.donai_team(jsonb_build_object('action','send','id',(select min(id) from app_private.donai_talk),'text',' '))$$, 'text_required');
select public.donai_team(jsonb_build_object('action','send','id',(select min(id) from app_private.donai_talk where user_id = :'k'),'text','Правленый текст','channel','both'));
select pg_temp.t('в чат ушёл исправленный текст от Donai', (select text || '|' || author_name || '|' || ai from public.chat_msgs), 'Правленый текст|Donai|true');
select pg_temp.t('комната только с этим человеком', (select string_agg(user_id::text, ',') from public.chat_members), :'k');
select pg_temp.e('второй раз не уйдёт', $$select public.donai_team(jsonb_build_object('action','send','id',(select min(id) from app_private.donai_talk),'text','x'))$$, 'not_draft');
select pg_temp.t('ночью почта ждёт', app_private.donai_team_mail_next('2030-01-01 23:00+02'), null::jsonb);
create temp table ml as select app_private.donai_team_mail_next('2030-01-01 12:00+02') m;
select pg_temp.t('письмо этому человеку', (select m->>'to' from ml), 'kasa@test.invalid');
select pg_temp.t('подпись программы и ссылка', (select m->'mail'->>'text' like 'Правленый текст%программа, не человек%https://lyolyaola.github.io/adonai/' from ml), true);
select pg_temp.t('номер отрицательный', (select (m->>'id')::int < 0 from ml), true);
select pg_temp.t('итог письма', public.digest_send_result((select (m->>'id')::bigint from ml), 'sent'), 'sent');
select pg_temp.t('чужие письма идут прежним путём', public.digest_send_result(7, 'sent'), 'digest:7');
select pg_temp.t('очередь пуста: утренние письма как были', (public.digest_send_next()->>'id'), '7');
-- ответы
update app_private.donai_talk set sent_at = now() - interval '1 hour' where status = 'sent';
insert into app_private.mail_msgs(at,from_addr,subject,body,forged) values (now(),'kasa@test.invalid','Re: Donai: познакомимся',E'Да, верно. Ещё веду зарплату.\nУдобнее на почте\n\nср, 30 груд. 2026 р. о 22:00 Адонай <firm@test.invalid> пише:\n\n> Правленый текст',false),
 (now(),'kasa@test.invalid','Re: Donai: познакомимся','подделка',true), (now(),'other@test.invalid','Re: Donai: познакомимся','чужой',false), (now(),'kasa@test.invalid','Реестр','не про нас',false);
select pg_temp.t('задание', app_private.donai_team_tick(), 'ok'); select app_private.donai_team_tick();
select pg_temp.t('один ответ, без цитаты', (select string_agg(body, '#') from app_private.donai_talk where dir = 'in'), E'Да, верно. Ещё веду зарплату.\nУдобнее на почте');
select pg_temp.t('канал выбрал человек', (select channel || channel_by from app_private.donai_team_people where user_id = :'k'), 'mailself');
select pg_temp.t('следующий вопрос только черновик', (select string_agg(topic || ':' || status || ':' || channel, ',') from app_private.donai_talk where user_id = :'k' and topic = 'period'), 'period:draft:mail');
select pg_temp.t('владельцу одно сообщение об ответе', (select count(*) from public.chat_msgs where room_id = 1), 1::bigint);
select public.donai_team(jsonb_build_object('action','send','id',(select id from app_private.donai_talk where topic='period'),'text','В2'));
select pg_temp.t('по почте: в чат не дублируется', (select count(*) from public.chat_msgs where room_id <> 1), 1::bigint);
update app_private.donai_talk set sent_at = now() - interval '1 minute' where topic = 'period';
insert into public.chat_msgs(room_id,author_id,author_name,kind,text) select room_id, user_id, 'К','text','Раз в неделю сверка' from app_private.donai_note_rooms where user_id = :'k';
select app_private.donai_team_tick();
select pg_temp.t('ответ в чате тоже читается', (select body from app_private.donai_talk where dir='in' and topic='period'), 'Раз в неделю сверка');
-- обязанности
select pg_temp.t('сводка ответов', (select x->>'sum' from jsonb_array_elements(public.donai_team('{}')->'people') x where x->>'user' = :'k'), E'Каждый день: Да, верно. Ещё веду зарплату. Удобнее на почте\nРаз в неделю или месяц: Раз в неделю сверка');
select public.donai_team(jsonb_build_object('action','profile','user',:'k','text','Касса и сверка'));
select pg_temp.t('профиль записан нажатием', (select duties from public.employee_work_profiles where employee_id = 2), 'Касса и сверка');
select pg_temp.e('без карточки сотрудника профиль не пишется', $$select public.donai_team('{"action":"profile","user":"00000000-0000-0000-0000-0000000000b3","text":"x"}')$$, 'no_card');
-- документы
insert into public.cash_ops(op_at,direction,amount,counterparty_id,counterparty_name,kind,onec_id,onec_no,onec) values
 (now()-interval '1 day','out',5000,1,'Постачальник А','supplier','a','МК1','{"resp":"Каса1С","dept":"Розница","pays":[{"doc":null,"sum":5000}]}'),
 (now()-interval '1 day','out',700,1,'Постачальник А','supplier','b','МК2','{"resp":"Каса1С","dept":null,"pays":[{"doc":"Д:1","sum":700}]}'),
 (now()-interval '1 day','out',900,2,'Свій ФОП','supplier','c','МК3','{"resp":"Каса1С","dept":"Розница","pays":[]}'),
 (now()-interval '1 day','out',900,3,'Відомість на виплату','supplier','d','МК4','{"resp":"Каса1С","dept":"Розница","pays":[]}'),
 (now()-interval '1 day','out',100,1,'Постачальник А','supplier','e','МК5','{"resp":"Каса1С","dept":"Розница","pays":[{"doc":"Д:2","sum":100}]}'),
 (now()-interval '1 day','out',100,1,'Постачальник А','supplier','f','МК6','{"resp":"Опер1С","dept":"Розница","pays":[]}');
insert into app_private.onec_docs values ('Документ.ПоступлениеТоваровУслуг','1',now()-interval '26 hours','П1','К:Перевізник','дог',null,2400,'Справочник.Пользователи:u1',true,false,null,'груз'),('Документ.ПоступлениеТоваровУслуг','2',now()-interval '26 hours','П2','К:Перевізник','дог',null,2400,'Справочник.Пользователи:u1',true,false,null,'груз'),('Документ.ПоступлениеТоваровУслуг','3',now()-interval '26 hours','П3','К:Перевізник','дог2',null,2400,'Справочник.Пользователи:u1',true,false,null,'груз');
select app_private.donai_team_docs(); select app_private.donai_team_docs();
select pg_temp.t('вопросы по документам: три, свои и зарплата не спрошены', (select refs from app_private.donai_talk where topic='docs' and user_id = :'k'), array['rko:МК1','rko:МК2','dbl:П1']);
select pg_temp.t('до знакомства о документах не спрашивает', (select count(*) from app_private.donai_talk where topic='docs' and user_id = :'o'), 0::bigint);
select public.donai_team(jsonb_build_object('action','skip','id',(select id from app_private.donai_talk where topic='docs')));
select app_private.donai_team_docs();
select pg_temp.t('«Не надо»: о том же второй раз не спросит', (select count(*) from app_private.donai_talk where topic='docs'), 1::bigint);
-- вечер
select public.donai_team(jsonb_build_object('action','evening','user',:'k','on',true));
insert into public.workday_reports(day,user_id,done_text) values ('2030-01-02', :'k', 'Сама написала');
select app_private.donai_team_tick('2030-01-02 17:05+02'); select app_private.donai_team_tick('2030-01-02 17:10+02');
select pg_temp.t('вечерний вопрос один, только кому включён', (select string_agg(user_id::text || status, ',') from app_private.donai_talk where topic='evening'), :'k' || 'sent');
select app_private.donai_team_got(:'k', 'Ездила в банк', 999, null, '2030-01-02 18:00+02');
select pg_temp.t('ответ в «Итог дня», своё не стёрто', (select done_text from public.workday_reports where day='2030-01-02'), E'Сама написала\nЕздила в банк');
select app_private.donai_team_tick('2030-01-05 17:05+02'); select pg_temp.t('в субботу спрашивает, в воскресенье нет', (select count(*) from app_private.donai_talk where topic='evening' and dir='out'), 2::bigint);
select app_private.donai_team_tick('2030-01-06 17:05+02'); select pg_temp.t('воскресенье', (select count(*) from app_private.donai_talk where topic='evening' and dir='out'), 2::bigint);
select app_private.donai_team_tick(d) from unnest(array['2030-01-07 17:05+02','2030-01-08 17:05+02','2030-01-09 17:05+02','2030-01-10 17:05+02']::timestamptz[]) d;
select pg_temp.t('три вечера без ответа: больше не спрашивает', (select count(*) from app_private.donai_talk where topic='evening' and dir='out'), 4::bigint);
select pg_temp.t('журнал действий без текста сообщений', (select bool_and(note not like '%Правленый%') and count(*) > 3 from public.audit_log), true);
select case when ok then 'PASS' else 'FAIL' end || ' | ' || name || case when ok then '' else ' | ' || coalesce(got, 'null') end from r order by n;
select count(*) filter (where ok) || ' из ' || count(*) from r;
