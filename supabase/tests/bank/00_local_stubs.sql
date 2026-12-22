-- ТОЛЬКО ДЛЯ ЛОКАЛЬНОГО PostgreSQL (без Supabase): заглушки того, что в Supabase есть само.
-- На копии Supabase этот файл не нужен.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
end $$;
create schema if not exists extensions;
create schema if not exists vault;
create schema if not exists auth;
create type extensions.http_header as (field text, value text);
create type extensions.http_request as (method text, uri text, headers extensions.http_header[], content_type text, content text);
create type extensions.http_response as (status integer, content_type text, headers extensions.http_header[], content text);
create function extensions.http_header(text, text) returns extensions.http_header language sql as $$ select row($1, $2)::extensions.http_header $$;
-- Настоящий банк в тестах вызываться не должен.
create function extensions.http(extensions.http_request) returns extensions.http_response language plpgsql as $$
begin raise exception 'В тестах настоящий HTTP запрещён'; end $$;
create function extensions.urlencode(text) returns text language sql immutable as $$
  select string_agg(case when ch ~ '[A-Za-z0-9._~-]' then ch else upper(encode(convert_to(ch, 'UTF8'), 'hex')) end, '' order by n)
    from regexp_split_to_table($1, '') with ordinality as t(ch, n) $$;
create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, description text, secret text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create view vault.decrypted_secrets as select id, name, description, secret as decrypted_secret, created_at, updated_at from vault.secrets;
create function vault.create_secret(p_secret text, p_name text) returns uuid language sql as $$
  insert into vault.secrets(name, secret) values (p_name, p_secret) returning id $$;
create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
