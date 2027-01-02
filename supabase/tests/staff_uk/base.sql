-- Поверх tg/base.sql и обеих миграций Telegram: очередь утренних писем и утреннее сообщение Donai. Настоящую digest_next run.mjs берёт из 20261227190000_digest_three_kinds.sql.
alter table app_private.digest_settings add column if not exists send_from time default '00:00', add column if not exists send_to time default '24:00', add column if not exists daily_limit int default 50, add column if not exists send_empty boolean default true;
create table app_private.digest_outbox(id bigint generated always as identity primary key, kind text default 'digest', user_id uuid, day date, status text default 'queued', reason text, tries int default 0, next_try_at timestamptz default '2000-01-01', lease_until timestamptz, addr_hash text, rights_hash text, lang text, items int, updated_at timestamptz);
create table app_private.digest_events(outbox_id bigint, at timestamptz, ev text, note text);
create function app_private.digest_ev(a bigint, b text, c text default null) returns bigint language sql as $$ insert into app_private.digest_events values (a, now(), b, c); select a $$;
create function app_private.digest_fault(a text, b text, c text, d timestamptz) returns void language plpgsql as $$ begin raise exception 'fault % % %', a, b, c; end $$;
create function app_private.milk_note_on() returns boolean language sql as $$ select false $$; create function app_private.buh_audit_digest_next(a timestamptz) returns jsonb language sql as $$ select null::jsonb $$;
create function app_private.digest_block(u uuid) returns text language sql as $$ select null::text $$; create function app_private.dg_addr_hash(u uuid) returns text language sql as $$ select null::text $$; create function app_private.dg_rights_hash(u uuid) returns text language sql as $$ select ''::text $$;
create function app_private.digest_data(u uuid, d date, n timestamptz default now()) returns jsonb language sql as $$ select jsonb_build_object('day', d, 'y', '[{"k":"tasks_new","n":2}]'::jsonb, 'a', '[{"k":"tasks","n":1,"late":1}]'::jsonb, 'n', '[{"ru":"Новость","uk":"Новина","en":"News"}]'::jsonb) $$;
-- утреннее сообщение Donai: сокращённо, те же места, где выбирается язык
create function app_private.donai_note_text(u uuid, p_now timestamptz default now()) returns text language plpgsql as $$
declare a public.app_users; uk boolean;
begin
  select * into a from public.app_users where user_id = u and status = 'active';
  uk := a.lang = 'uk';
  return case when uk then 'Доброго ранку! Ось що чекає на вас.' else 'Доброе утро! Вот что вас ждёт.' end;
end $$;
create function app_private.donai_note_send(p_now timestamptz default now()) returns int language plpgsql as $$
declare a record; rid bigint; k int := 0;
begin
  for a in select user_id, lang from public.app_users where status = 'active' loop
    select room_id into rid from app_private.donai_note_rooms where user_id = a.user_id;
    if rid is null then
      insert into public.chat_rooms (kind, title, created_by) values ('group', case when a.lang = 'uk' then 'Донай: мої справи' else 'Донай: мои дела' end, a.user_id) returning id into rid;
      insert into public.chat_members (room_id, user_id) values (rid, a.user_id); insert into app_private.donai_note_rooms (user_id, room_id) values (a.user_id, rid);
    end if;
    insert into public.chat_msgs (room_id, author_id, author_name, kind, text, ai) values (rid, '00000000-0000-4000-8000-000000000003', 'Donai', 'text', app_private.donai_note_text(a.user_id, p_now), true); k := k + 1;
  end loop; return k;
end $$;
