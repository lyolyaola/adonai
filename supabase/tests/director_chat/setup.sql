create schema auth; create schema app_private;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create table public.app_users (user_id uuid primary key, is_director bool default false, status text default 'active', role text default 'member');
create function app_private.is_director() returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status='active' and u.is_director and u.role is distinct from 'owner') $$;
-- director_ro точно как в рабочей базе
CREATE OR REPLACE FUNCTION app_private.director_ro() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
begin
  if auth.uid() is not null and app_private.is_director() then
    raise exception using errcode = '42501', message = 'read_only', hint = 'Директор только смотрит';
  end if;
  return null;
end $function$;
create table public.chat_rooms (id bigserial primary key, kind text);
create table public.chat_members (room_id bigint, user_id uuid);
create table public.chat_msgs (id bigserial primary key, room_id bigint, author_id uuid, text text);
create table public.chat_reads (room_id bigint, user_id uuid, last_id bigint, primary key (room_id, user_id));
create table public.chat_push_subs (endpoint text primary key, user_id uuid);
create table public.feedback (id bigserial primary key, text text);
create table public.feedback_msgs (id bigserial primary key, fb_id bigint, text text);
create table public.feedback_reads (user_id uuid, fb_id bigint, last_id bigint, primary key (user_id, fb_id));
create table public.cash_ops (id bigserial primary key, amount numeric);
create table public.counterparties (id bigserial primary key, name text);
create table public.audit_log (id bigserial primary key); create table public.user_activity (id bigserial primary key);
create table public.user_home (id bigserial primary key); create table public.user_photos (id bigserial primary key);
create table public.password_reset_requests (id bigserial primary key); create table public.tasks (id bigserial primary key);
insert into public.app_users values ('00000000-0000-0000-0000-00000000000d', true), ('00000000-0000-0000-0000-00000000000a', false);
insert into public.chat_rooms(kind) values ('all'); insert into public.counterparties(name) values ('X');
-- как chat_thread / chat_send / feedback_*: функции security definer, auth.uid() остаётся пользователем
create function app_private.t_open_chat() returns void language sql security definer set search_path to '' as $$
  insert into public.chat_reads values (1, auth.uid(), 1) on conflict (room_id, user_id) do update set last_id = excluded.last_id $$;
create function app_private.t_send_chat() returns void language sql security definer set search_path to '' as $$
  insert into public.chat_msgs(room_id, author_id, text) values (1, auth.uid(), 'Привет') $$;
create function app_private.t_fb() returns void language sql security definer set search_path to '' as $$
  insert into public.feedback_msgs(fb_id, text) values (1, 'Замечание'); insert into public.feedback_reads values (auth.uid(), 1, 1) on conflict do nothing $$;
create function app_private.t_cash() returns void language sql security definer set search_path to '' as $$ insert into public.cash_ops(amount) values (100) $$;
create function app_private.t_cp() returns void language sql security definer set search_path to '' as $$ update public.counterparties set name='Y' where true $$;
-- помощник: попробовать действие и вернуть 'ok' или текст ошибки
create function public.try(f text) returns text language plpgsql as $$ begin execute 'select app_private.'||f||'()'; return 'ok'; exception when others then return sqlerrm; end $$;
