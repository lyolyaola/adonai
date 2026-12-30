-- Маленькая копия нужных таблиц с выдуманными людьми. Устройство столбцов как в рабочей базе, данных фирмы нет.
create schema if not exists auth; create schema if not exists app_private; create schema if not exists extensions; create schema if not exists net; create schema if not exists vault; create schema if not exists cron;
do $$ begin create role anon; exception when duplicate_object then null; end $$; do $$ begin create role authenticated; exception when duplicate_object then null; end $$; do $$ begin create role service_role; exception when duplicate_object then null; end $$;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$;
create table public.app_users(user_id uuid primary key, role text, full_name text, status text, lang text, email text, person_id bigint);
create table public.employees(id bigint primary key, full_name text, position text, person_id bigint, fired_on date);
create table public.employee_1c_links(onec_user_id text primary key, onec_user_name text, employee_id bigint, user_id uuid);
create table public.employee_work_profiles(employee_id bigint primary key references public.employees, purpose text, duties text, work_mode text, offsite_cats text[], route_plan text, track_gps boolean, updated_by uuid, updated_role text check (updated_role in ('manager','self')), updated_at timestamptz, shift_prompt_exempt boolean not null default false);
create table public.workday_reports(id bigint generated always as identity primary key, day date, user_id uuid, employee_id bigint, done_text text, updated_at timestamptz default now(), unique (user_id, day));
create table public.audit_log(id bigint generated always as identity, at timestamptz default now(), user_id uuid, user_name text, section text, tbl text, row_id text, action text, note text);
create table public.counterparties(id bigint primary key, name text, kind text);
create table public.cash_ops(id bigint generated always as identity primary key, op_at timestamptz, direction text, amount numeric, counterparty_id bigint, counterparty_name text, kind text, onec_id text, onec_no text, onec jsonb, cancelled_at timestamptz);
create table app_private.onec_docs(meta text, id text, at timestamptz, no text, cp text, contract text, whs text[], sum numeric, resp text, posted boolean, deleted boolean, in_no text, comment text);
create table public.chat_rooms(id bigint generated always as identity primary key, kind text, title text, created_by uuid, last_msg_id bigint, last_msg_at timestamptz);
create table public.chat_members(room_id bigint, user_id uuid);
create table public.chat_msgs(id bigint generated always as identity primary key, room_id bigint, author_id uuid, author_name text, kind text, text text, ai boolean default false, created_at timestamptz default now());
create table app_private.donai_note_rooms(user_id uuid primary key, room_id bigint, last_hash text, last_day date);
create table app_private.mail_msgs(id bigint generated always as identity primary key, at timestamptz, from_addr text, subject text, body text, is_out boolean default false, auto boolean default false, bulk boolean default false, forged boolean default false);
create table app_private.digest_settings(id int primary key, enabled boolean, mail_user text, send_url text); insert into app_private.digest_settings values (1, true, 'firm@test.invalid', 'http://127.0.0.1:1/');
create table vault.decrypted_secrets(name text, decrypted_secret text); insert into vault.decrypted_secrets values ('adonai_digest_key', repeat('a', 64));
create table net.calls(url text); create or replace function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds int) returns bigint language sql as $$ insert into net.calls values (url); select 1::bigint $$;
create or replace function app_private.sec_gate() returns boolean language sql as $$ select true $$;
create or replace function app_private.is_owner() returns boolean language sql stable security definer as $$ select exists (select 1 from public.app_users where user_id = auth.uid() and role = 'owner' and status = 'active') $$;
create or replace function app_private.my_name() returns text language sql stable security definer as $$ select full_name from public.app_users where user_id = auth.uid() $$;
create or replace function app_private.onec_cp_name(v text) returns text language sql as $$ select split_part(v, ':', 2) $$;
create or replace function app_private.milk_note_num(v numeric, d int default 2) returns text language sql immutable as $$ select replace(replace(to_char(v, 'FM999G999G999G990D00'), ',', ' '), '.', ',') $$;
create or replace function app_private.digest_next(p_now timestamptz default now()) returns jsonb language sql as $$ select '{"id":7,"data":{}}'::jsonb $$;
create or replace function app_private.digest_result(p_id bigint, p_result text, p_provider_id text default null, p_code text default null, p_now timestamptz default now()) returns text language sql as $$ select 'digest:' || p_id $$;
create or replace function public.digest_send_next() returns jsonb language sql as $$ select app_private.digest_next() $$;
create or replace function public.digest_send_result(p_id bigint, p_result text, p_provider_id text default null, p_code text default null) returns text language sql as $$ select app_private.digest_result(p_id, p_result) $$;
insert into public.app_users values
 ('00000000-0000-0000-0000-0000000000a1','owner','Власниця Тестова','active','ru','own@test.invalid',1),
 ('00000000-0000-0000-0000-0000000000b1','member','Касир Тестова','active','ru','kasa@test.invalid',2),
 ('00000000-0000-0000-0000-0000000000b2','member','Оператор Тестова','active','uk','oper@test.invalid',3),
 ('00000000-0000-0000-0000-0000000000b3','member','Без Картки','active','ru','nocard@test.invalid',null),
 ('00000000-0000-0000-0000-0000000000b4','member','Закритий','blocked','ru','x@test.invalid',null);
insert into public.employees values (1,'В',null,1,null),(2,'К',null,2,null),(3,'О',null,3,null);
insert into public.employee_1c_links values ('u1','Каса1С',null,'00000000-0000-0000-0000-0000000000b1'),('u2','Опер1С',3,'00000000-0000-0000-0000-0000000000b2');
insert into public.counterparties values (1,'Постачальник А','supplier'),(2,'Свій ФОП','own'),(3,'Відомість на виплату','supplier');
insert into public.chat_rooms(kind,title) values ('group','Донай: мои дела'); insert into app_private.donai_note_rooms values ('00000000-0000-0000-0000-0000000000a1',1);
