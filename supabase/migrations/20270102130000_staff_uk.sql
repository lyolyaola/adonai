-- Оля, 02.01.2027: сотрудникам сайт, Donai и бот пишут по-украински; владельцу — на её языке. Язык самого сайта у человека не меняется.
-- Второе: в письмах сотрудникам мелкая строчка справа внизу, что в «Профілі» можно подключить Telegram. У кого подключён, её нет; отдельных приглашений нет.
create or replace function app_private.staff_lang(u uuid) returns text language sql stable security definer set search_path to '' as $f$
  select coalesce((select coalesce(nullif(a.lang, ''), 'ru') from public.app_users a where a.user_id = u and a.role = 'owner'), 'uk') $f$;
create or replace function app_private.staff_tip(u uuid) returns boolean language sql stable security definer set search_path to '' as $f$
  select app_private.tg_allowed(u) and app_private.tg_chat(u) is null and exists (select 1 from public.app_users a where a.user_id = u and a.status = 'active' and a.role is distinct from 'owner') $f$;
revoke all on function app_private.staff_lang(uuid), app_private.staff_tip(uuid) from public, anon, authenticated, service_role;

do $do$
declare r record; src text; n int;
begin
  for r in select * from (values
    (1, 'app_private.digest_next(timestamptz)', $a$select coalesce(nullif(a.lang, ''), 'ru'), btrim(a.email) into$a$, $a$select app_private.staff_lang(a.user_id), btrim(a.email) into$a$),
    (2, 'app_private.digest_next(timestamptz)', $a$'lang', v_lang, 'data', d);$a$, $a$'lang', v_lang, 'tip', app_private.staff_tip(b.user_id), 'data', d);$a$),
    (3, 'app_private.donai_note_text(uuid, timestamptz)', $a$uk := a.lang = 'uk';$a$, $a$uk := app_private.staff_lang(u) = 'uk';$a$),
    (4, 'app_private.donai_note_send(timestamptz)', $a$case when a.lang = 'uk' then$a$, $a$case when app_private.staff_lang(a.user_id) = 'uk' then$a$),
    (5, 'app_private.donai_team_draft(uuid, text, text, text[], timestamptz)', $a$uk := a.lang = 'uk';$a$, $a$uk := app_private.staff_lang(u) = 'uk';$a$),
    (6, 'app_private.donai_team_docs(timestamptz)', $a$select x.user_id, a.lang, string_agg(x.nn || '. ' || case when a.lang = 'uk' then$a$, $a$select x.user_id, app_private.staff_lang(x.user_id) lang, string_agg(x.nn || '. ' || case when app_private.staff_lang(x.user_id) = 'uk' then$a$),
    (7, 'app_private.donai_team_post(bigint, timestamptz)', $a$case when a.lang = 'uk' then$a$, $a$case when app_private.staff_lang(a.user_id) = 'uk' then$a$),
    (8, 'app_private.donai_team_mail_next(timestamptz)', $a$'lang', t.lang, 'mail', jsonb_build_object('subject', t.subject, 'text', t.body || case when t.lang = 'uk'$a$, $a$'lang', app_private.staff_lang(t.user_id), 'tip', app_private.staff_tip(t.user_id), 'mail', jsonb_build_object('side', true, 'subject', t.subject, 'text', t.body || case when app_private.staff_lang(t.user_id) = 'uk'$a$),
    (9, 'app_private.donai_team_mail_next(timestamptz)', $a$програма, не людина.\n\nСайт Адонай: https://lyolyaola.github.io/adonai/'$a$, $a$програма, не людина.'$a$),
    (10, 'app_private.donai_team_mail_next(timestamptz)', $a$программа, не человек.\n\nСайт Адонай: https://lyolyaola.github.io/adonai/'$a$, $a$программа, не человек.'$a$),
    (11, 'app_private.tg_next(timestamptz)', $a$when t.lang = 'uk'$a$, $a$when app_private.staff_lang(t.user_id) = 'uk'$a$),
    (12, 'app_private.tg_next(timestamptz)', $a$uk := (select lang = 'uk' from public.app_users where user_id = r.user_id);$a$, $a$uk := app_private.staff_lang(r.user_id) = 'uk';$a$),
    (13, 'app_private.tg_take(jsonb)', $a$select l.user_id, case when a.lang = 'uk' then 'uk' else 'ru' end into$a$, $a$select l.user_id, app_private.staff_lang(l.user_id) into$a$),
    (14, 'app_private.tg_take(jsonb)', $a$coalesce(lg, 'ru')$a$, $a$coalesce(lg, 'uk')$a$),
    (15, 'app_private.tg_pick(jsonb)', $a$select case when a.lang = 'uk' then 'uk' else 'ru' end into lg$a$, $a$select app_private.staff_lang(l.user_id) into lg$a$),
    (16, 'app_private.tg_pick(jsonb)', $a$(select case when a.lang = 'uk' then 'uk' else 'ru' end from app_private.tg_links l join public.app_users a on a.user_id = l.user_id where l.chat_id = v_chat)$a$, $a$app_private.staff_lang((select l.user_id from app_private.tg_links l where l.chat_id = v_chat))$a$),
    (17, 'public.tg_srv(text, jsonb)', $a$v_lang := case when a.lang = 'uk' then 'uk' else 'ru' end;$a$, $a$v_lang := app_private.staff_lang(coalesce(a.user_id, (select l.user_id from app_private.tg_links l where l.chat_id = v_chat)));$a$)) v(i, f, a, b) order by i loop
    src := pg_get_functiondef(r.f::regprocedure); n := (length(src) - length(replace(src, r.a, ''))) / length(r.a);
    if n <> 1 then raise exception 'staff_uk: в % место правки найдено % раз: %', r.f, n, r.a; end if;
    execute replace(src, r.a, r.b);
  end loop;
end $do$;

-- комнаты сотрудников с Donai: название тоже по-украински
update public.chat_rooms r set title = 'Донай: мої справи' from app_private.donai_note_rooms g where g.room_id = r.id and r.title = 'Донай: мои дела' and app_private.staff_lang(g.user_id) = 'uk';
-- готовое знакомство, которое ещё не отправлено: тот же вопрос по-украински, остаётся черновиком
update app_private.donai_talk t set lang = 'uk', subject = 'Donai: познайомимося', body = app_private.donai_team_ask('intro', true, g.hello, app_private.donai_team_hint(t.user_id, true))
  from app_private.donai_team_people g where g.user_id = t.user_id and t.dir = 'out' and t.status = 'draft' and t.topic = 'intro' and t.lang = 'ru' and t.body like 'Добрый день%Я Donai, ИИ-помощник%' and app_private.staff_lang(t.user_id) = 'uk';
