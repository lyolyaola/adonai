do $$ begin create role anon nologin; exception when others then null; end $$; do $$ begin create role authenticated nologin; exception when others then null; end $$;
create schema auth; create schema app_private;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claims', true)::json->>'sub', '')::uuid $$;
-- MFA не проверяется в тестовой базе: aal_ok всегда true (проверяем только права разделов)
create function app_private.aal_ok() returns boolean language sql stable as $$ select true $$;
create table public.app_users(user_id uuid primary key, status text, role text, is_admin boolean default false, is_director boolean default false, sections text[] default '{}');
create table public.onec_raw(meta text, id text, kind text, doc_at timestamptz, data jsonb, primary key(meta, id));
create table public.onec_orgs(code_1c text, company_id uuid);
create table public.onec_partners(code_1c text, counterparty_id bigint, code text, name text, deleted boolean default false);
create table public.onec_contracts(code_1c text, code text);
create table public.goods(id bigint, code_1c text, article text, no_1c text, name text);
create table public.cash_ops(id bigint, onec_id text);
create table app_private.settle_mov(contract text, amt numeric);
create table app_private.settle_opening(contract text, amt numeric, act_no text, act_from date);
create table app_private.settle_doc(doc text, amt numeric, open numeric);
create table app_private.settle_link(a text, b text, amt numeric, how text);
