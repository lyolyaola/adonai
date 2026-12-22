-- v130 (Dec 22, Оля): директор пишет в переписке.
-- Причина: триггер director_ro («директор только смотрит») стоял и на таблицах переписки.
-- Открыть чат = отметка «прочитано» в chat_reads, база отказывала (read_only),
-- поэтому директор не мог ни открыть, ни написать. То же было в «Замечаниях» (feedback_msgs, feedback_reads).
-- Исправление: переписка (чат и «Замечания») выведена из-под запрета. Документы, справочники,
-- деньги, кассы, банк и всё остальное по-прежнему только просмотр.
-- Писать напрямую в эти таблицы с сайта нельзя никому (у authenticated нет прав на запись),
-- пишут только функции chat_* / feedback_* со своими проверками.

begin;

-- 1. Сторож больше не ставит запрет на таблицы переписки (иначе cron adonai-ro-guard вернёт его в :41).
create or replace function app_private.ro_guard_all()
 returns integer
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare r record; n int := 0;
begin
  for r in select c.relname from pg_class c join pg_namespace s on s.oid = c.relnamespace
    where s.nspname = 'public' and c.relkind in ('r','p') and not c.relispartition
      and c.relname not in ('app_users','audit_log','user_activity','user_home','user_photos','feedback','password_reset_requests','tasks',
                            -- переписка: директор читает и пишет (Оля, 22.12)
                            'chat_rooms','chat_members','chat_msgs','chat_reads','chat_push_subs','feedback_msgs','feedback_reads')
      and not exists (select 1 from pg_trigger t where t.tgrelid = c.oid and t.tgname = 'director_ro')
  loop
    execute format('create trigger director_ro before insert or update or delete or truncate on public.%I for each statement execute function app_private.director_ro()', r.relname);
    n := n + 1;
  end loop;
  return n;
end $function$;

-- 2. Снять запрет с таблиц переписки.
drop trigger if exists director_ro on public.chat_rooms;
drop trigger if exists director_ro on public.chat_members;
drop trigger if exists director_ro on public.chat_msgs;
drop trigger if exists director_ro on public.chat_reads;
drop trigger if exists director_ro on public.chat_push_subs;
drop trigger if exists director_ro on public.feedback_msgs;
drop trigger if exists director_ro on public.feedback_reads;

commit;
