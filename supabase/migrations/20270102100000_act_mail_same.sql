-- Акт сверки контрагенту: уходит только тот акт, который человек видел (проверка Дота 01.01.2027).
-- Раньше, если акт в один-эс менялся при открытом окне, письмо уходило с новым файлом и старым текстом.
-- cp_act_doc отдаёт метку показанного акта (ver), cp_act_take сверяет её перед строкой «отправляется»: акт другой — отказ act_changed, письма нет.
-- Повтор того же нажатия (тот же ключ) по-прежнему возвращает прежний итог. Откат: supabase/ops/act_mail_same/rollback.sql
begin;
create or replace function public.cp_act_doc(p jsonb) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare d jsonb;
begin perform app_private.mail_me(); d := app_private.cp_act_json((p ->> 'cp')::bigint, p ->> 'act'); return d || jsonb_build_object('ver', md5(d::text)); end $$;
do $m$
declare src text := pg_get_functiondef('public.cp_act_take(jsonb)'::regprocedure); a text := $a$if d is null then raise exception 'no_act' using errcode = '22023'; end if;$a$;
  b text := $b$
  if p ->> 'ver' is distinct from md5(d::text) and not exists (select 1 from app_private.cp_act_sends where key = (p ->> 'key')::uuid) then raise exception 'act_changed' using errcode = '22023'; end if;$b$;
begin
  if position('act_changed' in src) > 0 then return; end if;
  if (length(src) - length(replace(src, a, ''))) <> length(a) then raise exception 'act_mail_same: в cp_act_take нет места для правки'; end if;
  execute replace(src, a, a || b);
end $m$;
commit;
