-- Откат: язык сообщений снова берётся из языка сайта у человека, строчки про Telegram в письмах нет. Переведённый черновик и названия комнат остаются.
do $do$
declare r record; src text; n int;
begin
  for r in select * from (values
    (1, 'public.tg_srv(text, jsonb)', $a$v_lang := app_private.staff_lang(coalesce(a.user_id, (select l.user_id from app_private.tg_links l where l.chat_id = v_chat)));$a$, $a$v_lang := case when a.lang = 'uk' then 'uk' else 'ru' end;$a$),
    (2, 'app_private.tg_pick(jsonb)', $a$app_private.staff_lang((select l.user_id from app_private.tg_links l where l.chat_id = v_chat))$a$, $a$(select case when a.lang = 'uk' then 'uk' else 'ru' end from app_private.tg_links l join public.app_users a on a.user_id = l.user_id where l.chat_id = v_chat)$a$),
    (3, 'app_private.tg_pick(jsonb)', $a$select app_private.staff_lang(l.user_id) into lg$a$, $a$select case when a.lang = 'uk' then 'uk' else 'ru' end into lg$a$),
    (4, 'app_private.tg_take(jsonb)', $a$coalesce(lg, 'uk')$a$, $a$coalesce(lg, 'ru')$a$),
    (5, 'app_private.tg_take(jsonb)', $a$select l.user_id, app_private.staff_lang(l.user_id) into$a$, $a$select l.user_id, case when a.lang = 'uk' then 'uk' else 'ru' end into$a$),
    (6, 'app_private.tg_next(timestamptz)', $a$uk := app_private.staff_lang(r.user_id) = 'uk';$a$, $a$uk := (select lang = 'uk' from public.app_users where user_id = r.user_id);$a$),
    (7, 'app_private.tg_next(timestamptz)', $a$when app_private.staff_lang(t.user_id) = 'uk'$a$, $a$when t.lang = 'uk'$a$),
    (8, 'app_private.donai_team_mail_next(timestamptz)', $a$программа, не человек.'$a$, $a$программа, не человек.\n\nСайт Адонай: https://lyolyaola.github.io/adonai/'$a$),
    (9, 'app_private.donai_team_mail_next(timestamptz)', $a$програма, не людина.'$a$, $a$програма, не людина.\n\nСайт Адонай: https://lyolyaola.github.io/adonai/'$a$),
    (10, 'app_private.donai_team_mail_next(timestamptz)', $a$'lang', app_private.staff_lang(t.user_id), 'tip', app_private.staff_tip(t.user_id), 'mail', jsonb_build_object('side', true, 'subject', t.subject, 'text', t.body || case when app_private.staff_lang(t.user_id) = 'uk'$a$, $a$'lang', t.lang, 'mail', jsonb_build_object('subject', t.subject, 'text', t.body || case when t.lang = 'uk'$a$),
    (11, 'app_private.donai_team_post(bigint, timestamptz)', $a$case when app_private.staff_lang(a.user_id) = 'uk' then$a$, $a$case when a.lang = 'uk' then$a$),
    (12, 'app_private.donai_team_docs(timestamptz)', $a$select x.user_id, app_private.staff_lang(x.user_id) lang, string_agg(x.nn || '. ' || case when app_private.staff_lang(x.user_id) = 'uk' then$a$, $a$select x.user_id, a.lang, string_agg(x.nn || '. ' || case when a.lang = 'uk' then$a$),
    (13, 'app_private.donai_team_draft(uuid, text, text, text[], timestamptz)', $a$uk := app_private.staff_lang(u) = 'uk';$a$, $a$uk := a.lang = 'uk';$a$),
    (14, 'app_private.donai_note_send(timestamptz)', $a$case when app_private.staff_lang(a.user_id) = 'uk' then$a$, $a$case when a.lang = 'uk' then$a$),
    (15, 'app_private.donai_note_text(uuid, timestamptz)', $a$uk := app_private.staff_lang(u) = 'uk';$a$, $a$uk := a.lang = 'uk';$a$),
    (16, 'app_private.digest_next(timestamptz)', $a$'lang', v_lang, 'tip', app_private.staff_tip(b.user_id), 'data', d);$a$, $a$'lang', v_lang, 'data', d);$a$),
    (17, 'app_private.digest_next(timestamptz)', $a$select app_private.staff_lang(a.user_id), btrim(a.email) into$a$, $a$select coalesce(nullif(a.lang, ''), 'ru'), btrim(a.email) into$a$)) v(i, f, a, b) order by i loop
    src := pg_get_functiondef(r.f::regprocedure); n := (length(src) - length(replace(src, r.a, ''))) / length(r.a);
    if n <> 1 then raise exception 'staff_uk, откат: в % место правки найдено % раз: %', r.f, n, r.a; end if;
    execute replace(src, r.a, r.b);
  end loop;
end $do$;
drop function app_private.staff_tip(uuid); drop function app_private.staff_lang(uuid);
