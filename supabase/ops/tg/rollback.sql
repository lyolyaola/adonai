-- Откат доставки в Telegram. Сначала вернуть прежний сайт и удалить функцию tg. Кто был подключён, забывается; неотправленное уходит письмом.
begin;
do $$ begin perform cron.unschedule(jobname) from cron.job where jobname = 'adonai-tg'; end $$;
do $$ declare r record; begin for r in select id from app_private.donai_talk where tg_status = 'queued' loop perform app_private.tg_to_mail(r.id, now()); end loop; end $$;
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
do $m$
declare src text := pg_get_functiondef('public.donai_team(jsonb)'::regprocedure); neu text;
begin
  neu := replace(replace(replace(src, $a$ 'tg', app_private.tg_chat(d.user_id) is not null,$a$, ''), $a$ 'tg', app_private.tg_chat(u.user_id) is not null,$a$, ''), $a$, 'tg', x.tg_status$a$, '');
  if neu = src then raise exception 'tg rollback: в donai_team нет правки'; end if; execute neu;
end $m$;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('app_private', 'public') and p.proname like 'tg\_%' loop execute format('drop function %s', f); end loop; end $$;
drop table app_private.tg_codes, app_private.tg_links, app_private.tg_cfg;
alter table app_private.donai_talk drop column tg_status, drop column tg_tries, drop column tg_next, drop column tg_lease;
delete from vault.secrets where name = 'adonai_tg_hook';
commit;
