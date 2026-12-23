-- Упрощённые заглушки рабочей базы для проверки сверки молока (вымышленные данные, без Supabase).
do $$ begin create role anon; exception when duplicate_object then null; end $$; do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
create schema if not exists auth; create schema if not exists app_private;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create or replace function app_private.has_section(s text) returns boolean language sql stable as $$ select coalesce(current_setting('test.sec', true), '') = 'on' $$;
create or replace function app_private.is_owner() returns boolean language sql stable as $$ select coalesce(current_setting('test.owner', true), '') = 'on' $$;
create or replace function app_private.milk_can_edit() returns boolean language sql stable as $$ select true $$;
create table public.onec_raw(meta text, id text, kind text, data jsonb, doc_at timestamptz, removed bool default false, at timestamptz default now());
create table public.onec_partners(id bigserial, code_1c text, name text, main_contract_1c text);
create table public.app_users(user_id uuid, full_name text);
create table app_private.milk_source(tab int2, rn int4, day date, cells jsonb, fx jsonb);
create table app_private.milk_doc(id bigserial primary key, partner_1c text, partner_name text);
create table app_private.milk_entry(id bigserial, tab int2, day date, cells jsonb, void_at timestamptz, doc_id int8, created_at timestamptz default now());
create table app_private.milk_name_map(name text, partner_1c text);
create table app_private.recon_eff(contract text, resp uuid);
create table app_private.milk_check(key text primary key, partner_1c text, partner_name text, day date, docs text, contract_1c text,
  c_kg numeric, c_sum numeric, t_kg numeric, t_sum numeric, t_src text, kind text, sig text,
  status text not null default 'open' check (status in ('open','ok','gone')), verdict text, note text, resolved_by uuid,
  resolved_at timestamptz, found_at timestamptz default now(), updated_at timestamptz default now());
-- Заглушка проверки права из миграции прав: журнал «Сверка молока» виден при test.sec = on.
create or replace function app_private.acc_view(p_area text) returns boolean language sql stable as $$ select coalesce(nullif(current_setting('test.acc', true), ''), current_setting('test.sec', true), '') = 'on' and p_area = 'milk.check' $$;
