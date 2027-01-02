-- Откат act_mail_same. Сначала вернуть прежние сайт (act-mail.js) и функцию act-mail. Таблицы и отметки об отправке не трогаются.
begin;
create or replace function public.cp_act_doc(p jsonb) returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin perform app_private.mail_me(); return app_private.cp_act_json((p ->> 'cp')::bigint, p ->> 'act'); end $$;
do $m$
declare src text := pg_get_functiondef('public.cp_act_take(jsonb)'::regprocedure);
  b text := $b$
  if p ->> 'ver' is distinct from md5(d::text) and not exists (select 1 from app_private.cp_act_sends where key = (p ->> 'key')::uuid) then raise exception 'act_changed' using errcode = '22023'; end if;$b$;
begin
  if position('act_changed' in src) = 0 then return; end if;
  if position(b in src) = 0 then raise exception 'act_mail_same rollback: правка в cp_act_take другая'; end if;
  execute replace(src, b, '');
end $m$;
commit;
