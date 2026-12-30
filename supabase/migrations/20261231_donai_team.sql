-- Donai разговаривает с сотрудниками (Оля, 30.12.2026: «просто должен задавать вопросы по работе, спрашивать, какие обязанности входят в его работу… отправлять ему
-- в сообщение и на почту. И спрашивать, где ему удобнее общаться»; «Сначала мне»).
-- Каждое сообщение сначала черновик: человеку оно уходит только после нажатия владельца (public.donai_team). Ответы берутся из личной комнаты «Донай: мои дела»
-- и из почты фирмы (app_private.mail_msgs). Обязанности попадают в профиль должности тоже по нажатию. Зарплату и документы ничего здесь не меняет.
create table if not exists app_private.donai_team_cfg (
  id int primary key default 1 check (id = 1), enabled boolean not null default false,          -- выключено: черновики не готовятся, ответы не читаются, почта не уходит
  docs boolean not null default false, docs_day date, mail_from time not null default '08:00', mail_to time not null default '21:00');
insert into app_private.donai_team_cfg(id) values (1) on conflict do nothing;
create table if not exists app_private.donai_team_people (
  user_id uuid primary key references public.app_users(user_id) on delete cascade, hello text, channel text not null default 'both' check (channel in ('chat', 'mail', 'both')),
  channel_by text check (channel_by in ('self', 'owner')), step int not null default 0, evening boolean not null default false, last_chat bigint not null default 0, last_mail bigint not null default 0);
create table if not exists app_private.donai_talk (
  id bigint generated always as identity primary key, user_id uuid not null references public.app_users(user_id) on delete cascade, dir text not null check (dir in ('out', 'in')),
  topic text not null, status text not null check (status in ('draft', 'sent', 'skipped', 'got')), channel text check (channel in ('chat', 'mail', 'both')), lang text not null default 'ru',
  subject text, body text not null, answer_to bigint references app_private.donai_talk(id) on delete set null, day date, refs text[] not null default '{}',
  chat_msg_id bigint, mail_id bigint, mail_status text check (mail_status in ('queued', 'sending', 'sent', 'failed', 'unknown')), mail_tries int not null default 0, mail_next timestamptz, mail_lease timestamptz,
  told boolean not null default false, created_at timestamptz not null default now(), sent_at timestamptz);
create index if not exists donai_talk_user on app_private.donai_talk(user_id, id);
create index if not exists donai_talk_mail on app_private.donai_talk(mail_next) where mail_status in ('queued', 'sending');
create unique index if not exists donai_talk_in_chat on app_private.donai_talk(chat_msg_id) where dir = 'in' and chat_msg_id is not null;
create unique index if not exists donai_talk_in_mail on app_private.donai_talk(mail_id) where dir = 'in' and mail_id is not null;
alter table app_private.donai_team_cfg enable row level security; alter table app_private.donai_team_people enable row level security; alter table app_private.donai_talk enable row level security;
revoke all on app_private.donai_team_cfg, app_private.donai_team_people, app_private.donai_talk from public, anon, authenticated, service_role;

-- что видно по документам один-эс за 30 дней: подсказка к первому вопросу, только виды документов, без сумм
create or replace function app_private.donai_team_hint(u uuid, uk boolean, p_now timestamptz default now()) returns text
language sql stable security definer set search_path to '' as $f$
  with l as (select k.onec_user_id i, k.onec_user_name nm from public.employee_1c_links k where k.user_id = u),
  d as (select d.meta, count(*) n from app_private.onec_docs d join l on d.resp = 'Справочник.Пользователи:' || l.i where d.at >= p_now - interval '30 days' and d.at <= p_now + interval '1 day' and not coalesce(d.deleted, false) group by 1),
  c as (select 'касса ' || c.direction meta, count(*) n from public.cash_ops c where c.onec_id is not null and c.cancelled_at is null and c.op_at >= p_now - interval '30 days' and c.onec->>'resp' in (select nm from l) group by 1),
  m(meta, ru, ua, o) as (values
    ('касса in', 'приход денег в кассу', 'прихід грошей у касу', 1), ('касса out', 'выдача денег из кассы', 'видача грошей із каси', 2),
    ('Документ.ЗаказПокупателя', 'заказы покупателей', 'замовлення покупців', 3), ('Документ.РеализацияТоваровУслуг', 'накладные покупателям', 'накладні покупцям', 4),
    ('Документ.СчетНаОплатуПокупателю', 'счета покупателям', 'рахунки покупцям', 5), ('Документ.ВозвратТоваровОтПокупателя', 'возвраты от покупателей', 'повернення від покупців', 6),
    ('Документ.ПоступлениеТоваровУслуг', 'накладные от поставщиков', 'накладні від постачальників', 7), ('Документ.ПоступлениеТоваровУслугВНТТ', 'поступления в магазины', 'надходження в магазини', 8),
    ('Документ.ПеремещениеТоваров', 'перемещения товара', 'переміщення товару', 9), ('Документ.ЗаявкаНаРасходованиеСредств', 'заявки на оплату', 'заявки на оплату', 10),
    ('Документ.АвансовыйОтчет', 'авансовые отчёты', 'авансові звіти', 11), ('Документ.ОтчетПроизводстваЗаСмену', 'отчёты производства', 'звіти виробництва', 12),
    ('Документ.ИнвентаризацияТоваровНаСкладе', 'инвентаризации', 'інвентаризації', 13), ('Документ.СписаниеТоваров', 'списания', 'списання', 14))
  select string_agg(case when uk then m.ua else m.ru end, ', ' order by m.o) from m join (select * from d union all select * from c) x using (meta) where x.n >= 5 $f$;

-- вопросы знакомства по порядку: один за раз
create or replace function app_private.donai_team_ask(p_topic text, uk boolean, p_hello text, p_hint text) returns text
language sql immutable set search_path to '' as $f$
  select case p_topic
    when 'intro' then case when uk then
      'Добрий день' || coalesce(', ' || p_hello, '') || E'!\n\nЯ Donai, ШІ-помічник сайту Адонай (програма, не людина). Ольга попросила мене познайомитися з кожним, хто працює у фірмі, і дізнатися, з чого складається його робота. Відповіді потрібні, щоб правильно враховувати ваш робочий день і зарплату. Це не перевірка.\n'
      || case when p_hint is null then E'\n1. Що входить у вашу роботу щодня?' else E'\nЗа документами в 1С бачу: ' || p_hint || E'.\n\n1. Чи все правильно і що ще ви робите щодня?' end
      || E'\n2. Де вам зручніше зі мною спілкуватися: у чаті сайту чи поштою?\n\nВідповідайте звичайними словами. Відповіді побачить Ольга.'
      else
      'Добрый день' || coalesce(', ' || p_hello, '') || E'!\n\nЯ Donai, ИИ-помощник сайта Адонай (программа, не человек). Ольга попросила меня познакомиться с каждым, кто работает в фирме, и узнать, из чего складывается его работа. Ответы нужны, чтобы правильно учитывать ваш рабочий день и зарплату. Это не проверка.\n'
      || case when p_hint is null then E'\n1. Что входит в вашу работу каждый день?' else E'\nПо документам в 1С вижу: ' || p_hint || E'.\n\n1. Всё ли верно и что ещё вы делаете каждый день?' end
      || E'\n2. Где вам удобнее со мной общаться: в чате сайта или по почте?\n\nОтветьте обычными словами. Ответы увидит Ольга.' end
    when 'period' then case when uk then 'Дякую! А що ви робите не щодня: раз на тиждень, на декаду, наприкінці місяця? Наприклад, звірки, звіти, інвентаризації.' else 'Спасибо! А что вы делаете не каждый день: раз в неделю, в декаду, в конце месяца? Например, сверки, отчёты, инвентаризации.' end
    when 'offsite' then case when uk then 'Дякую! Що ви робите поза 1С і сайтом: дзвінки, поїздки, папери, зустрічі? Скільки приблизно часу на день це займає?' else 'Спасибо! Что вы делаете вне 1С и сайта: звонки, поездки, бумаги, встречи? Сколько примерно времени в день это занимает?' end
    when 'hours' then case when uk then 'Дякую! У які дні та години ви зазвичай працюєте? Чи буває робота ввечері або у вихідні?' else 'Спасибо! В какие дни и часы вы обычно работаете? Бывает ли работа вечером или в выходные?' end
    when 'links' then case when uk then 'Дякую! Від кого ви чекаєте документи чи відповіді, а хто чекає їх від вас?' else 'Спасибо! От кого вы ждёте документы или ответы, а кто ждёт их от вас?' end
    when 'help' then case when uk then 'Дякую! Останнє запитання: що у вашій роботі забирає найбільше часу і що я міг би робити за вас?' else 'Спасибо! Последний вопрос: что в вашей работе отнимает больше всего времени и что я мог бы делать за вас?' end
    when 'evening' then case when uk then 'Добрий вечір! Що сьогодні зробили, крім документів у 1С? Одна-дві фрази, я додам їх до вашого робочого дня.' else 'Добрый вечер! Что сегодня сделали, кроме документов в 1С? Одна-две фразы, я добавлю их в ваш рабочий день.' end
  end $f$;
create or replace function app_private.donai_team_steps() returns text[] language sql immutable set search_path to '' as $f$ select array['intro', 'period', 'offsite', 'hours', 'links', 'help'] $f$;
create or replace function app_private.donai_team_label(p_topic text) returns text language sql immutable set search_path to '' as $f$
  select case p_topic when 'intro' then 'Каждый день' when 'period' then 'Раз в неделю или месяц' when 'offsite' then 'Вне 1С и сайта' when 'hours' then 'Дни и часы' when 'links' then 'С кем связана работа' when 'help' then 'Что отнимает время' end $f$;

create or replace function app_private.donai_team_draft(u uuid, p_topic text, p_text text default null, p_refs text[] default '{}', p_now timestamptz default now()) returns bigint
language plpgsql security definer set search_path to '' as $f$
declare a public.app_users; g app_private.donai_team_people; uk boolean; t text; i bigint;
begin
  select * into a from public.app_users where user_id = u and status = 'active' and role is distinct from 'owner'; if not found then return null; end if;
  insert into app_private.donai_team_people(user_id) values (u) on conflict do nothing;
  select * into g from app_private.donai_team_people where user_id = u; uk := a.lang = 'uk';
  t := coalesce(p_text, app_private.donai_team_ask(p_topic, uk, g.hello, case when p_topic = 'intro' then app_private.donai_team_hint(u, uk, p_now) end));
  if t is null then return null; end if;
  insert into app_private.donai_talk(user_id, dir, topic, status, channel, lang, subject, body, day, refs)
    values (u, 'out', p_topic, 'draft', g.channel, case when uk then 'uk' else 'ru' end, case when p_topic = 'intro' then case when uk then 'Donai: познайомимося' else 'Donai: познакомимся' end else case when uk then 'Donai: запитання про роботу' else 'Donai: вопрос о работе' end end,
      t, (p_now at time zone 'Europe/Kyiv')::date, p_refs) returning id into i;
  return i;
end $f$;

-- отправка: чат сразу, почта в очередь. Зовут только владелец (donai_team) и вечерний вопрос, который владелец включил этому человеку
create or replace function app_private.donai_team_post(p_id bigint, p_now timestamptz default now()) returns void
language plpgsql security definer set search_path to '' as $f$
declare t app_private.donai_talk; a public.app_users; rid bigint; mid bigint;
begin
  select * into t from app_private.donai_talk where id = p_id and dir = 'out' and status = 'draft' for update; if not found then raise exception using errcode = '22023', message = 'not_draft'; end if;
  select * into a from public.app_users where user_id = t.user_id and status = 'active'; if not found then raise exception using errcode = '22023', message = 'not_active'; end if;
  if t.channel in ('chat', 'both') then
    perform pg_advisory_xact_lock(hashtext('adonai_donai_note'));                    -- комната одна с утренними сообщениями
    select room_id into rid from app_private.donai_note_rooms where user_id = t.user_id;
    if rid is null then
      insert into public.chat_rooms (kind, title, created_by) values ('group', case when a.lang = 'uk' then 'Донай: мої справи' else 'Донай: мои дела' end, a.user_id) returning id into rid;
      insert into public.chat_members (room_id, user_id) values (rid, a.user_id);
      insert into app_private.donai_note_rooms (user_id, room_id) values (a.user_id, rid);
    end if;
    insert into public.chat_msgs (room_id, author_id, author_name, kind, text, ai) values (rid, '00000000-0000-4000-8000-000000000003', 'Donai', 'text', t.body, true) returning id into mid;
    update public.chat_rooms set last_msg_id = mid, last_msg_at = now() where id = rid;
  end if;
  update app_private.donai_talk set status = 'sent', sent_at = p_now, chat_msg_id = mid,
    mail_status = case when t.channel in ('mail', 'both') and nullif(btrim(a.email), '') is not null then 'queued' end, mail_next = p_now where id = p_id;
end $f$;

-- письмо без цитаты прежней переписки
create or replace function app_private.donai_team_clean(p text) returns text
language plpgsql stable security definer set search_path to '' as $f$
declare l text; o text := ''; me text := (select lower(mail_user) from app_private.digest_settings where id = 1);
begin
  foreach l in array string_to_array(replace(coalesce(p, ''), E'\r', ''), E'\n') loop
    exit when l ~ '^\s*>' or l ~* '(wrote|пише|пишет|написал\S*)\s*:\s*$' or l ~* '^\s*-{2,}\s*(original|исходн|оригінал|перес)' or l ~* '^\s*(from|от|від|від кого)\s*:\s' or (me is not null and position(me in lower(l)) > 0);
    o := o || l || E'\n';
  end loop;
  return left(btrim(regexp_replace(o, E'\n{3,}', E'\n\n', 'g'), E' \n\t'), 3000);
end $f$;

create or replace function app_private.donai_team_got(u uuid, p_text text, p_chat bigint, p_mail bigint, p_at timestamptz) returns void
language plpgsql security definer set search_path to '' as $f$
declare q app_private.donai_talk; s text[] := app_private.donai_team_steps(); n int; v_day date; v_emp bigint;
begin
  if nullif(btrim(p_text), '') is null then return; end if;
  select * into q from app_private.donai_talk where user_id = u and dir = 'out' and status = 'sent' and sent_at <= p_at order by sent_at desc, id desc limit 1;
  if q.id is null then return; end if;                                                 -- Donai ещё ничего не спрашивал: это не ответ
  insert into app_private.donai_talk(user_id, dir, topic, status, channel, lang, body, answer_to, day, chat_msg_id, mail_id, created_at)
    values (u, 'in', q.topic, 'got', case when p_mail is null then 'chat' else 'mail' end, q.lang, left(p_text, 3000), q.id, (p_at at time zone 'Europe/Kyiv')::date, p_chat, p_mail, p_at) on conflict do nothing;
  if not found then return; end if;
  if q.topic = 'intro' then                                                            -- где удобнее: только если названо одно
    update app_private.donai_team_people set channel_by = 'self', channel = case when p_text ~* '(пошт|почт|e-?mail|имейл|мейл)' then 'mail' else 'chat' end
     where user_id = u and channel_by is distinct from 'owner' and (p_text ~* '(пошт|почт|e-?mail|имейл|мейл)') <> (p_text ~* '(\mчат|на сайт)');
  end if;
  if q.topic = 'evening' then                                                          -- ответ человека идёт в его «Итог дня», написанное им самим не стирается
    v_day := q.day; select e.id into v_emp from public.app_users a join public.employees e on e.person_id = a.person_id where a.user_id = u and e.fired_on is null order by e.id limit 1;
    insert into public.workday_reports as w (day, user_id, employee_id, done_text) values (v_day, u, v_emp, left(p_text, 2000))
      on conflict (user_id, day) do update set done_text = left(concat_ws(E'\n', nullif(w.done_text, ''), excluded.done_text), 2000), updated_at = now() where position(excluded.done_text in coalesce(w.done_text, '')) = 0;
  end if;
  n := array_position(s, q.topic);
  if n is not null then
    update app_private.donai_team_people set step = greatest(step, n) where user_id = u;
    if n < cardinality(s) and not exists (select 1 from app_private.donai_talk where user_id = u and dir = 'out' and topic = s[n + 1]) then perform app_private.donai_team_draft(u, s[n + 1], null, '{}', p_at); end if;
  end if;
end $f$;

create or replace function app_private.donai_team_collect(p_now timestamptz default now()) returns int
language plpgsql security definer set search_path to '' as $f$
declare g record; m record; k int := 0;
begin
  for g in select p.*, r.room_id, lower(btrim(a.email)) mail, (select min(t.sent_at) from app_private.donai_talk t where t.user_id = p.user_id and t.dir = 'out' and t.status = 'sent') first_at
             from app_private.donai_team_people p join public.app_users a on a.user_id = p.user_id and a.status = 'active' left join app_private.donai_note_rooms r on r.user_id = p.user_id loop
    continue when g.first_at is null;
    for m in select c.id, c.kind, c.text, c.created_at from public.chat_msgs c where c.room_id = g.room_id and c.author_id = g.user_id and not coalesce(c.ai, false) and c.id > g.last_chat and c.created_at >= g.first_at order by c.id limit 50 loop
      perform app_private.donai_team_got(g.user_id, case m.kind when 'text' then m.text when 'voice' then '[голосовое сообщение]' when 'photo' then '[фото] ' || m.text else '[файл] ' || m.text end, m.id, null, m.created_at);
      update app_private.donai_team_people set last_chat = m.id where user_id = g.user_id; k := k + 1;
    end loop;
    -- письмо считается ответом, только если пришло с адреса этого человека, подлинное, не автоматическое и на письмо Donai
    for m in select c.id, c.body, c.at from app_private.mail_msgs c where c.from_addr = g.mail and not c.is_out and not c.auto and not c.bulk and not c.forged and c.subject ~* 'donai' and c.id > g.last_mail and c.at >= g.first_at order by c.id limit 50 loop
      perform app_private.donai_team_got(g.user_id, app_private.donai_team_clean(m.body), null, m.id, m.at);
      update app_private.donai_team_people set last_mail = m.id where user_id = g.user_id; k := k + 1;
    end loop;
  end loop;
  return k;
end $f$;

-- вопросы по документам один-эс за три дня: спрашиваем о документе, не о человеке. О каждом документе один раз, до трёх в одном сообщении
create or replace function app_private.donai_team_doc_rows(p_now timestamptz default now()) returns table(user_id uuid, ref text, ru text, ua text, o int)
language sql stable security definer set search_path to '' as $f$
  with l as (select k.user_id, k.onec_user_id i, k.onec_user_name nm from public.employee_1c_links k where k.user_id is not null),
  c as (select l.user_id, c.onec_no no, to_char(c.op_at at time zone 'Europe/Kyiv', 'DD.MM') d, c.counterparty_name cp, app_private.milk_note_num(c.amount) s, nullif(c.onec->>'dept', '') dept,
          exists (select 1 from jsonb_array_elements(case when jsonb_typeof(c.onec->'pays') = 'array' then c.onec->'pays' else '[]' end) x where nullif(x->>'doc', '') is not null) has_doc
        from public.cash_ops c join l on l.nm = c.onec->>'resp' left join public.counterparties p on p.id = c.counterparty_id
       where c.onec_id is not null and c.cancelled_at is null and c.kind = 'supplier' and c.direction = 'out' and c.op_at >= p_now - interval '3 days' and c.op_at <= p_now and p.kind is distinct from 'own' and c.counterparty_name !~* '(в[іе]дом[іо]ст|зарплат|заробітн)'),
  t as (select l.user_id, min(d.no) no, count(*) n, string_agg(d.no, ', ' order by d.no) nos, to_char(min(d.at) at time zone 'Europe/Kyiv', 'DD.MM') d, app_private.milk_note_num(d.sum) s, app_private.onec_cp_name(d.cp) cp
        from app_private.onec_docs d join l on d.resp = 'Справочник.Пользователи:' || l.i
       where d.meta = 'Документ.ПоступлениеТоваровУслуг' and d.posted and not d.deleted and d.sum > 0 and d.cp is not null and d.in_no is null and d.at >= p_now - interval '3 days' and d.at <= p_now
       group by l.user_id, d.cp, d.sum, d.contract, d.whs, coalesce(d.comment, ''), (d.at at time zone 'Europe/Kyiv')::date having count(*) > 1)
  select user_id, 'rko:' || no, 'Ордер ' || no || ' от ' || d || ', ' || cp || ', ' || s || ' ₴: накладная не указана. Это предоплата или накладная ещё не внесена?',
      'Ордер ' || no || ' від ' || d || ', ' || cp || ', ' || s || ' ₴: накладну не вказано. Це передоплата чи накладну ще не внесли?', 1 from c where not has_doc
  union all select user_id, 'rko:' || no, 'Ордер ' || no || ' от ' || d || ', ' || cp || ', ' || s || ' ₴: не указано подразделение. К какому отнести?', 'Ордер ' || no || ' від ' || d || ', ' || cp || ', ' || s || ' ₴: не вказано підрозділ. До якого віднести?', 2 from c where has_doc and dept is null
  union all select user_id, 'dbl:' || no, 'Поступления ' || nos || ' от ' || d || coalesce(', ' || cp, '') || ', по ' || s || ' ₴: они одинаковые. Это ' || case when n = 2 then 'две разные накладные' else 'разные накладные' end || ' или повтор?',
      'Надходження ' || nos || ' від ' || d || coalesce(', ' || cp, '') || ', по ' || s || ' ₴: вони однакові. Це ' || case when n = 2 then 'дві різні накладні' else 'різні накладні' end || ' чи повтор?', 3 from t $f$;

create or replace function app_private.donai_team_docs(p_now timestamptz default now()) returns int
language plpgsql security definer set search_path to '' as $f$
declare r record; k int := 0;
begin
  for r in select x.user_id, a.lang, string_agg(x.nn || '. ' || case when a.lang = 'uk' then x.ua else x.ru end, E'\n' order by x.nn) b, array_agg(x.ref) refs
             from (select z.*, row_number() over (partition by z.user_id order by z.o, z.ref) nn from app_private.donai_team_doc_rows(p_now) z
                    where not exists (select 1 from app_private.donai_talk t where t.user_id = z.user_id and z.ref = any (t.refs))) x
             join public.app_users a on a.user_id = x.user_id and a.status = 'active' and a.role is distinct from 'owner'
            where x.nn <= 3 and exists (select 1 from app_private.donai_talk t where t.user_id = x.user_id and t.topic = 'intro' and t.status = 'sent')      -- сначала знакомство
              and not exists (select 1 from app_private.donai_talk t where t.user_id = x.user_id and t.topic = 'docs' and t.status = 'draft') group by 1, 2 loop
    perform app_private.donai_team_draft(r.user_id, 'docs', case when r.lang = 'uk' then E'Добрий день! Допоможіть, будь ласка, розібратися з документами 1С:\n\n' || r.b || E'\n\nЯкщо все правильно, так і напишіть.'
      else E'Добрый день! Помогите, пожалуйста, разобраться с документами 1С:\n\n' || r.b || E'\n\nЕсли всё верно, так и напишите.' end, r.refs, p_now); k := k + 1;
  end loop;
  return k;
end $f$;

-- почта: тот же отправитель, что у утренних писем. Номера писем Donai отрицательные, чтобы не спутать с очередью сводок
create or replace function app_private.donai_team_mail_next(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare c app_private.donai_team_cfg; t app_private.donai_talk; tm time := (p_now at time zone 'Europe/Kyiv')::time; v_to text;
begin
  select * into c from app_private.donai_team_cfg where id = 1;
  update app_private.donai_talk set mail_status = 'unknown', mail_lease = null where mail_status = 'sending' and mail_lease < p_now;                 -- ответа не было: второй раз не слать
  if not c.enabled or tm < c.mail_from or tm >= c.mail_to then return null; end if;
  select x.* into t from app_private.donai_talk x join public.app_users a on a.user_id = x.user_id and a.status = 'active' where x.mail_status = 'queued' and x.mail_next <= p_now order by x.mail_next, x.id limit 1 for update of x skip locked;
  if t.id is null then return null; end if;
  select lower(btrim(email)) into v_to from public.app_users where user_id = t.user_id;
  update app_private.donai_talk set mail_status = 'sending', mail_tries = mail_tries + 1, mail_lease = p_now + interval '10 minutes' where id = t.id;
  return jsonb_build_object('id', -t.id, 'key', 'donai-' || t.id, 'to', v_to, 'lang', t.lang, 'mail', jsonb_build_object('subject', t.subject, 'text', t.body || case when t.lang = 'uk'
    then E'\n\nВідповісти можна просто на цей лист.\n\nDonai, ШІ-помічник фірми «Адонай»\nЛист підготувала програма, не людина.\n\nСайт Адонай: https://lyolyaola.github.io/adonai/'
    else E'\n\nОтветить можно прямо на это письмо.\n\nDonai, ИИ-помощник фирмы «Адонай»\nПисьмо подготовила программа, не человек.\n\nСайт Адонай: https://lyolyaola.github.io/adonai/' end));
end $f$;
create or replace function app_private.donai_team_mail_result(p_id bigint, p_result text, p_now timestamptz default now()) returns text
language plpgsql security definer set search_path to '' as $f$
declare t app_private.donai_talk; st text;
begin
  select * into t from app_private.donai_talk where id = p_id for update;
  if t.id is null or p_result not in ('sent', 'temp', 'perm', 'wait', 'unknown') then raise exception using errcode = '22023', message = 'bad_result'; end if;
  if not (t.mail_status = 'sending' or t.mail_status = 'unknown' and p_result = 'sent') then return t.mail_status; end if;
  st := case p_result when 'sent' then 'sent' when 'perm' then 'failed' when 'unknown' then 'unknown' when 'wait' then 'queued' else case when t.mail_tries < 3 then 'queued' else 'failed' end end;
  update app_private.donai_talk set mail_status = st, mail_lease = null, mail_tries = case when p_result = 'wait' then t.mail_tries - 1 else t.mail_tries end,
    mail_next = case when p_result = 'wait' then p_now + interval '1 hour' else p_now + make_interval(mins => 10 * greatest(t.mail_tries, 1)) end where id = p_id;
  return st;
end $f$;
create or replace function public.digest_send_next() returns jsonb language plpgsql security definer set search_path to '' as $f$
declare d jsonb;
begin
  begin d := app_private.donai_team_mail_next(); exception when others then d := null; raise warning 'donai_team_mail: %', sqlstate; end;    -- сбой здесь не держит утренние письма
  return coalesce(d, app_private.digest_next());
end $f$;
create or replace function public.digest_send_result(p_id bigint, p_result text, p_provider_id text default null, p_code text default null) returns text language sql security definer set search_path to '' as $f$
  select case when p_id < 0 then app_private.donai_team_mail_result(-p_id, p_result) else app_private.digest_result(p_id, p_result, p_provider_id, p_code) end $f$;

create or replace function app_private.donai_team_tick(p_now timestamptz default now()) returns text
language plpgsql security definer set search_path to '' as $f$
declare c app_private.donai_team_cfg; tl timestamp := p_now at time zone 'Europe/Kyiv'; r record; i bigint; n int; q int; own uuid; rid bigint; mid bigint; k text; u text;
begin
  if not pg_try_advisory_xact_lock(hashtext('adonai_donai_team')) then return 'busy'; end if;
  select * into c from app_private.donai_team_cfg where id = 1; if not c.enabled then return 'off'; end if;
  begin perform app_private.donai_team_collect(p_now); exception when others then raise warning 'donai_team_collect: %', sqlstate; end;
  if c.docs and c.docs_day is distinct from tl::date and tl::time >= '08:30' then
    begin perform app_private.donai_team_docs(p_now); exception when others then raise warning 'donai_team_docs: %', sqlstate; end;
    update app_private.donai_team_cfg set docs_day = tl::date where id = 1;
  end if;
  if tl::time >= '17:00' and tl::time < '19:00' and extract(isodow from tl) < 7 then
    for r in select p.user_id from app_private.donai_team_people p where p.evening and not exists (select 1 from app_private.donai_talk t where t.user_id = p.user_id and t.dir = 'out' and t.topic = 'evening' and t.day = tl::date)
              -- три вечера без ответа: больше не беспокоим, пока человек сам не напишет
              and 3 > (select count(*) from app_private.donai_talk t where t.user_id = p.user_id and t.dir = 'out' and t.topic = 'evening' and t.status = 'sent' and t.id > coalesce((select max(z.id) from app_private.donai_talk z where z.user_id = p.user_id and z.dir = 'in'), 0)) loop
      i := app_private.donai_team_draft(r.user_id, 'evening', null, '{}', p_now); if i is not null then perform app_private.donai_team_post(i, p_now); end if;
    end loop;
  end if;
  -- владельцу: одно сообщение, когда пришли новые ответы
  select count(*), string_agg(distinct coalesce(nullif(btrim(a.full_name), ''), 'сотрудник'), ', ') into n, u from app_private.donai_talk t join public.app_users a on a.user_id = t.user_id where t.dir = 'in' and not t.told;
  if n > 0 then
    select g.user_id, g.room_id into own, rid from app_private.donai_note_rooms g join public.app_users a on a.user_id = g.user_id where a.role = 'owner' and a.status = 'active' limit 1;
    if rid is not null then
      select count(*) into q from app_private.donai_talk where status = 'draft';
      insert into public.chat_msgs (room_id, author_id, author_name, kind, text, ai) values (rid, '00000000-0000-4000-8000-000000000003', 'Donai', 'text', 'Мне ответили: ' || u || '.' || case when q > 0 then ' Ждут твоей проверки, сообщений: ' || q || '.' else '' end || E'\nhttps://lyolyaola.github.io/adonai/#/workday?donai=1', true) returning id into mid;
      update public.chat_rooms set last_msg_id = mid, last_msg_at = now() where id = rid;
    end if;
    update app_private.donai_talk set told = true where dir = 'in' and not told;
  end if;
  return 'ok';
end $f$;
-- письма: отдельным заданием, вызов отправителя без ожидания (net.http_post)
create or replace function app_private.donai_team_mail_tick() returns text
language plpgsql security definer set search_path to '' as $f$
declare s app_private.digest_settings; c app_private.donai_team_cfg; k text; tm time := (now() at time zone 'Europe/Kyiv')::time;
begin
  select * into c from app_private.donai_team_cfg where id = 1; select * into s from app_private.digest_settings where id = 1;
  if not c.enabled or not s.enabled or s.send_url is null or tm < c.mail_from or tm >= c.mail_to then return 'off'; end if;
  if not exists (select 1 from app_private.donai_talk where mail_status = 'queued' and mail_next <= now()) then return 'empty'; end if;
  select decrypted_secret into k from vault.decrypted_secrets where name = 'adonai_digest_key'; if k is null then return 'no_key'; end if;
  perform net.http_post(url := s.send_url, body := '{}'::jsonb, headers := jsonb_build_object('Content-Type', 'application/json', 'x-adonai-digest', k), timeout_milliseconds := 100000);
  return 'sent';
end $f$;

-- окно владельца: одно действие за вызов, в ответ всегда новое состояние
create or replace function public.donai_team(p jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare a text := coalesce(p->>'action', 'state'); t app_private.donai_talk; v_text text := btrim(coalesce(p->>'text', '')); v_user uuid := nullif(p->>'user', '')::uuid; v_ch text := p->>'channel'; i bigint; v_emp bigint; note text;
begin
  perform app_private.sec_gate();
  if not app_private.is_owner() then raise exception using errcode = '42501', message = 'owner_only'; end if;
  if v_ch is not null and v_ch not in ('chat', 'mail', 'both') then raise exception using errcode = '22023', message = 'bad_channel'; end if;
  if length(v_text) > 3500 then raise exception using errcode = '22023', message = 'text_too_long'; end if;
  if v_user is not null and not exists (select 1 from public.app_users where user_id = v_user and status = 'active' and role is distinct from 'owner') then raise exception using errcode = '22023', message = 'bad_user'; end if;
  if a in ('ask', 'channel', 'evening', 'profile', 'start') then if v_user is null then raise exception using errcode = '22023', message = 'bad_user'; end if; insert into app_private.donai_team_people(user_id) values (v_user) on conflict do nothing; end if;
  if a in ('send', 'skip') then
    select * into t from app_private.donai_talk where id = (p->>'id')::bigint and dir = 'out' and status = 'draft' for update; if not found then raise exception using errcode = '22023', message = 'not_draft'; end if;
    if a = 'skip' then update app_private.donai_talk set status = 'skipped' where id = t.id; note := 'не отправлено';
    else
      if v_text = '' then raise exception using errcode = '22023', message = 'text_required'; end if;
      update app_private.donai_talk set body = v_text, channel = coalesce(v_ch, channel) where id = t.id;
      perform app_private.donai_team_post(t.id); note := 'сообщение сотруднику';
    end if; v_user := t.user_id;
  elsif a = 'ask' then
    if v_text = '' then raise exception using errcode = '22023', message = 'text_required'; end if;
    i := app_private.donai_team_draft(v_user, 'free', v_text); if v_ch is not null then update app_private.donai_talk set channel = v_ch where id = i; end if;
    perform app_private.donai_team_post(i); note := 'вопрос владельца';
  elsif a = 'start' then
    if not exists (select 1 from app_private.donai_talk where user_id = v_user and topic = 'intro' and status <> 'skipped') then perform app_private.donai_team_draft(v_user, 'intro'); end if;
  elsif a = 'channel' then update app_private.donai_team_people set channel = coalesce(v_ch, channel), channel_by = 'owner' where user_id = v_user; update app_private.donai_talk set channel = coalesce(v_ch, channel) where user_id = v_user and status = 'draft';
  elsif a = 'evening' then update app_private.donai_team_people set evening = coalesce((p->>'on')::boolean, false) where user_id = v_user; note := case when (p->>'on')::boolean then 'вечерний вопрос включён' else 'вечерний вопрос выключен' end;
  elsif a = 'profile' then
    if v_text = '' then raise exception using errcode = '22023', message = 'text_required'; end if;
    select e.id into v_emp from public.app_users u join public.employees e on e.person_id = u.person_id where u.user_id = v_user order by (e.fired_on is null) desc, e.id limit 1;
    if v_emp is null then raise exception using errcode = '22023', message = 'no_card'; end if;
    insert into public.employee_work_profiles as w (employee_id, purpose, duties, work_mode, offsite_cats, route_plan, track_gps, updated_by, updated_role, updated_at)
      values (v_emp, '', left(v_text, 1500), 'office', '{}', '', false, auth.uid(), 'manager', now())
      on conflict (employee_id) do update set duties = excluded.duties, updated_by = excluded.updated_by, updated_role = excluded.updated_role, updated_at = now();
    note := 'обязанности записаны в профиль';
  elsif a <> 'state' then raise exception using errcode = '22023', message = 'bad_action'; end if;
  if note is not null then insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note) values (auth.uid(), app_private.my_name(), 'workday', 'donai_talk', v_user::text, 'donai_' || a, note); end if;
  return jsonb_build_object('enabled', (select enabled from app_private.donai_team_cfg where id = 1),
    'drafts', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'user', d.user_id, 'name', u.full_name, 'topic', d.topic, 'channel', d.channel, 'body', d.body, 'answer',
        (select left(x.body, 600) from app_private.donai_talk x where x.user_id = d.user_id and x.dir = 'in' and x.id < d.id order by x.id desc limit 1)) order by g.step desc, (select max(l.at) from public.audit_log l where l.user_id = d.user_id) desc nulls last, d.id)
      from app_private.donai_talk d join public.app_users u on u.user_id = d.user_id and u.status = 'active' join app_private.donai_team_people g on g.user_id = d.user_id where d.status = 'draft'), '[]'),
    'people', coalesce((select jsonb_agg(jsonb_build_object('user', u.user_id, 'name', u.full_name, 'mail', nullif(btrim(u.email), '') is not null, 'channel', coalesce(g.channel, 'both'), 'by', g.channel_by, 'evening', coalesce(g.evening, false),
        'step', coalesce(g.step, 0), 'steps', cardinality(app_private.donai_team_steps()), 'asked', exists (select 1 from app_private.donai_talk x where x.user_id = u.user_id and x.dir = 'out' and x.status in ('sent', 'draft')),
        'duties', (select w.duties from public.employees e join public.employee_work_profiles w on w.employee_id = e.id where e.person_id = u.person_id order by (e.fired_on is null) desc, e.id limit 1),
        'sum', (select string_agg(app_private.donai_team_label(z.topic) || ': ' || z.b, E'\n' order by array_position(app_private.donai_team_steps(), z.topic)) from (select x.topic, string_agg(regexp_replace(x.body, '\s+', ' ', 'g'), ' ' order by x.id) b from app_private.donai_talk x where x.user_id = u.user_id and x.dir = 'in' and x.topic = any (app_private.donai_team_steps()) group by 1) z),
        'log', coalesce((select jsonb_agg(jsonb_build_object('dir', x.dir, 'topic', x.topic, 'channel', x.channel, 'body', x.body, 'at', coalesce(x.sent_at, x.created_at), 'mail', x.mail_status) order by x.id) from (select * from app_private.donai_talk y where y.user_id = u.user_id and y.status in ('sent', 'got') order by y.id desc limit 40) x), '[]')) order by u.full_name)
      from public.app_users u left join app_private.donai_team_people g on g.user_id = u.user_id where u.status = 'active' and u.role is distinct from 'owner'), '[]'));
end $f$;

do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('app_private', 'public') and p.proname like 'donai\_team%' loop execute format('revoke all on function %s from public, anon, authenticated, service_role', f); end loop; end $$;
grant execute on function public.donai_team(jsonb) to authenticated;
