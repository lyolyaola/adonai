-- Адонай — раздел «Безопасность» (Оля, 20.12.2026: «хочу свою систему безопасности, чтоб охраняла наши данные»).
-- Журнал входов с тревогой (новое устройство, другая страна, программа вместо браузера),
-- журнал обращений в Приват с тревогой при всплеске, ночная проверка базы и GitHub, список тревог.
-- Всё хранится в app_private (через API недоступно); видит только владелец через функции security_*.
-- Тревоги приходят владельцу на телефон (Edge Function security-push, web push как в чате) и на страницу «Безопасность».

create table if not exists app_private.sec_logins (
  id bigserial primary key,
  session_id uuid unique,
  user_id uuid,
  at timestamptz not null default now(),
  ip inet,
  user_agent text,
  browser text, os text, device text,
  country text,
  source text not null default 'auth',  -- auth: найден в сессиях входа; site: сайт сообщил сам
  evaluated boolean not null default false,
  new_device boolean,
  alert_id bigint
);
create index if not exists sec_logins_at on app_private.sec_logins (at desc);

create table if not exists app_private.sec_devices (
  user_id uuid not null,
  device text not null,
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  primary key (user_id, device)
);

create table if not exists app_private.sec_alerts (
  id bigserial primary key,
  at timestamptz not null default now(),
  kind text not null,
  ref_key text,
  level text not null default 'red',  -- red: тревога, yellow: обратить внимание
  title text not null,
  body text,
  seen_at timestamptz,
  pushed_at timestamptz,
  push_tries int not null default 0,
  push_note text
);
create index if not exists sec_alerts_at on app_private.sec_alerts (at desc);

create table if not exists app_private.sec_checks (
  id bigserial primary key,
  at timestamptz not null default now(),
  ok boolean not null,
  items jsonb not null
);

create table if not exists app_private.sec_bank_calls (
  id bigserial primary key,
  at timestamptz not null default clock_timestamp(),
  company_id uuid,
  connection_id uuid,
  uid uuid,
  what text
);
create index if not exists sec_bank_calls_at on app_private.sec_bank_calls (at desc);

create table if not exists app_private.sec_state (key text primary key, val jsonb, at timestamptz default now());

alter table app_private.sec_logins enable row level security;
alter table app_private.sec_devices enable row level security;
alter table app_private.sec_alerts enable row level security;
alter table app_private.sec_checks enable row level security;
alter table app_private.sec_bank_calls enable row level security;
alter table app_private.sec_state enable row level security;
revoke all on app_private.sec_logins, app_private.sec_devices, app_private.sec_alerts, app_private.sec_checks,
  app_private.sec_bank_calls, app_private.sec_state from public, anon, authenticated;

-- ---------- helpers ----------
create or replace function app_private.sec_ua(p_ua text) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'bot', coalesce(p_ua, '') = '' or p_ua ~* '(curl|wget|python|node-fetch|axios|go-http|okhttp|postman|insomnia|java/|libwww|httpie|headless|phantom|bot\b|spider|crawler|Claude-Agent|deno|supabase-js|undici)',
    'os', case
      when p_ua ~* 'iphone' then 'iPhone' when p_ua ~* 'ipad' then 'iPad' when p_ua ~* 'android' then 'Android'
      when p_ua ~* 'windows' then 'Windows' when p_ua ~* 'macintosh|mac os x' then 'Mac' when p_ua ~* 'cros' then 'Chromebook'
      when p_ua ~* 'linux' then 'Linux' else 'другая система' end,
    'browser', case
      when p_ua ~* 'Claude-Agent' then 'Claude'
      when p_ua ~* 'edg(e|a|ios)?/' then 'Edge' when p_ua ~* 'opr/|opera' then 'Opera' when p_ua ~* 'yabrowser' then 'Яндекс'
      when p_ua ~* 'samsungbrowser' then 'Samsung' when p_ua ~* 'firefox|fxios' then 'Firefox'
      when p_ua ~* 'crios' then 'Chrome' when p_ua ~* 'chrome/' then 'Chrome'
      when p_ua ~* 'version/[0-9.]+ .*safari|mobile/[0-9a-z]+$' then 'Safari'
      when p_ua ~* 'safari' then 'Safari' else 'программа' end)
$$;

create or replace function app_private.sec_country_name(c text) returns text
language sql immutable set search_path = '' as $$
  select case upper(coalesce(c, ''))
    when '' then null when 'UA' then 'Украина' when 'PL' then 'Польша' when 'HU' then 'Венгрия' when 'DE' then 'Германия'
    when 'RO' then 'Румыния' when 'MD' then 'Молдова' when 'SK' then 'Словакия' when 'CZ' then 'Чехия' when 'LT' then 'Литва'
    when 'LV' then 'Латвия' when 'EE' then 'Эстония' when 'NL' then 'Нидерланды' when 'GB' then 'Великобритания'
    when 'US' then 'США' when 'FR' then 'Франция' when 'IT' then 'Италия' when 'ES' then 'Испания' when 'TR' then 'Турция'
    when 'RU' then 'Россия' when 'BY' then 'Беларусь' when 'KZ' then 'Казахстан' when 'GE' then 'Грузия' when 'AT' then 'Австрия'
    when 'CH' then 'Швейцария' when 'SE' then 'Швеция' when 'FI' then 'Финляндия' when 'IL' then 'Израиль' when 'AE' then 'ОАЭ'
    when 'CN' then 'Китай' when 'IN' then 'Индия' when 'SG' then 'Сингапур' when 'CA' then 'Канада'
    when 'XX' then null when 'T1' then 'сеть Tor'
    else upper(c) end
$$;

create or replace function app_private.sec_user_name(p_uid uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(btrim(u.full_name), ''), u.email, (select a.email from auth.users a where a.id = p_uid), 'неизвестный пользователь')
  from (select 1) x left join public.app_users u on u.user_id = p_uid
$$;

create or replace function app_private.sec_kyiv(ts timestamptz) returns text
language sql immutable set search_path = '' as $$ select to_char(ts at time zone 'Europe/Kyiv', 'DD.MM HH24:MI') $$;

-- One alert per kind and subject within 12 hours, so a repeat does not ring again and again.
create or replace function app_private.sec_alert(p_kind text, p_ref text, p_level text, p_title text, p_body text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v bigint;
begin
  select id into v from app_private.sec_alerts
   where kind = p_kind and ref_key is not distinct from p_ref and at > now() - interval '12 hours' order by at desc limit 1;
  if v is not null then return v; end if;
  insert into app_private.sec_alerts (kind, ref_key, level, title, body) values (p_kind, p_ref, coalesce(p_level, 'red'), p_title, p_body)
  returning id into v;
  return v;
end $$;

-- ---------- logins ----------
create or replace function app_private.sec_eval_login(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare l app_private.sec_logins; u jsonb; dk text; known boolean; who text; a bigint; place text;
begin
  select * into l from app_private.sec_logins where id = p_id for update;
  if not found or l.evaluated or l.user_id is null then return; end if;
  u := app_private.sec_ua(l.user_agent);
  dk := (u->>'browser') || ' · ' || (u->>'os');
  who := app_private.sec_user_name(l.user_id);
  place := coalesce(app_private.sec_country_name(l.country), 'страна не известна') || coalesce(', ' || host(l.ip), '');
  known := exists (select 1 from app_private.sec_devices d where d.user_id = l.user_id and d.device = dk);
  if known then
    update app_private.sec_devices set last_at = greatest(last_at, l.at) where user_id = l.user_id and device = dk;
  else
    insert into app_private.sec_devices (user_id, device, first_at, last_at) values (l.user_id, dk, l.at, l.at) on conflict do nothing;
  end if;
  if (u->>'bot')::boolean then
    a := app_private.sec_alert('login_bot', l.user_id::text || '|' || dk, 'red',
      'Вход не из браузера: ' || who,
      app_private.sec_kyiv(l.at) || ' — вход в учётную запись «' || who || '» программой (' || left(coalesce(l.user_agent, 'без названия'), 80) || '), ' || place || '. Если это не вы и не ' || who || ', смените пароль этой учётной записи.');
  elsif not known then
    a := app_private.sec_alert('login_new_device', l.user_id::text || '|' || dk, 'yellow',
      'Вход с нового устройства: ' || who,
      app_private.sec_kyiv(l.at) || ' — вход в учётную запись «' || who || '» с нового устройства «' || dk || '», ' || place || '. Если это не ' || who || ', смените пароль этой учётной записи.');
  end if;
  if l.country is not null and upper(l.country) not in ('UA', 'XX') then
    a := coalesce(app_private.sec_alert('login_country', l.user_id::text || '|' || upper(l.country), 'red',
      'Вход из другой страны: ' || who,
      app_private.sec_kyiv(l.at) || ' — вход в учётную запись «' || who || '» из страны «' || app_private.sec_country_name(l.country) || '» (' || dk || coalesce(', ' || host(l.ip), '') || '). Если ' || who || ' сейчас не там, смените пароль этой учётной записи.'), a);
  end if;
  update app_private.sec_logins set evaluated = true, browser = u->>'browser', os = u->>'os', device = dk, new_device = not known, alert_id = a where id = p_id;
end $$;

-- Every 2 minutes: new sign-ins from Supabase's own list of sessions. This sees every sign-in, also one made past the site.
create or replace function app_private.sec_scan_logins() returns int
language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  insert into app_private.sec_logins (session_id, user_id, at, ip, user_agent, source)
  select s.id, s.user_id, s.created_at, s.ip, s.user_agent, 'auth' from auth.sessions s
   where s.created_at > now() - interval '2 days'
  on conflict (session_id) do nothing;
  for r in select id from app_private.sec_logins where not evaluated and (source = 'site' or at < now() - interval '90 seconds') order by at loop
    perform app_private.sec_eval_login(r.id); n := n + 1;
  end loop;
  return n;
end $$;

-- The site says «I just signed in» with its own login: the country comes from the request (Cloudflare), the device from the browser.
create or replace function app_private.sec_hello(p jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare h jsonb; sid uuid; v_ip inet; v_c text; v_id bigint; was record; who text;
begin
  if auth.uid() is null then return false; end if;
  begin h := current_setting('request.headers', true)::jsonb; exception when others then h := '{}'; end;
  h := coalesce(h, '{}');
  begin sid := (auth.jwt()->>'session_id')::uuid; exception when others then sid := null; end;
  begin v_ip := coalesce(nullif(h->>'cf-connecting-ip', ''), nullif(btrim(split_part(h->>'x-forwarded-for', ',', 1)), ''))::inet; exception when others then v_ip := null; end;
  v_c := nullif(upper(coalesce(h->>'cf-ipcountry', h->>'x-country', '')), '');
  if not exists (select 1 from app_private.sec_state where key = 'hello_headers') then
    insert into app_private.sec_state (key, val) values ('hello_headers', (select coalesce(jsonb_agg(k order by k), '[]') from jsonb_object_keys(h) k)) on conflict do nothing;
  end if;
  if sid is null then return false; end if;
  select id, evaluated, country into was from app_private.sec_logins where session_id = sid;
  if was.id is null then
    insert into app_private.sec_logins (session_id, user_id, at, ip, user_agent, country, source)
    select sid, auth.uid(), coalesce(s.created_at, now()), coalesce(v_ip, s.ip), coalesce(s.user_agent, h->>'user-agent'), v_c, 'site'
      from (select 1) x left join auth.sessions s on s.id = sid
    on conflict (session_id) do update set country = coalesce(excluded.country, app_private.sec_logins.country)
    returning id into v_id;
    perform app_private.sec_eval_login(v_id);
  else
    update app_private.sec_logins set country = coalesce(country, v_c), ip = coalesce(ip, v_ip), source = 'site' where id = was.id;
    if was.evaluated and was.country is null and v_c is not null and v_c not in ('UA', 'XX') then
      who := app_private.sec_user_name(auth.uid());
      perform app_private.sec_alert('login_country', auth.uid()::text || '|' || v_c, 'red', 'Вход из другой страны: ' || who,
        app_private.sec_kyiv(now()) || ' — вход в учётную запись «' || who || '» из страны «' || app_private.sec_country_name(v_c) || '»' || coalesce(' (' || host(v_ip) || ')', '') || '. Если ' || who || ' сейчас не там, смените пароль этой учётной записи.');
    elsif not was.evaluated then
      perform app_private.sec_eval_login(was.id);
    end if;
  end if;
  return true;
end $$;

-- ---------- bank (Приват) ----------
-- bank_private.throttle runs right before every request to the bank, so it also writes the request into the journal.
create or replace function bank_private.throttle(p_company uuid, p_connection uuid)
 returns void
 language plpgsql
 set search_path to ''
as $function$
declare last_at timestamptz; wait_s double precision; q text;
begin
  if p_company is not null then
    select last_request_at into last_at from public.bank_companies where id = p_company;
  else
    select last_request_at into last_at from public.bank_connections where id = p_connection;
  end if;
  wait_s := greatest(0, 1.1 - extract(epoch from clock_timestamp() - coalesce(last_at, '-infinity'::timestamptz)));
  if wait_s > 0 then perform pg_sleep(wait_s); end if;
  if p_company is not null then
    update public.bank_companies set last_request_at = clock_timestamp() where id = p_company;
  end if;
  if p_connection is not null then
    update public.bank_connections set last_request_at = clock_timestamp() where id = p_connection;
  end if;
  -- Security journal (20.12.2026). Never lets a failure here stop the bank request.
  begin
    q := lower(coalesce(current_query(), ''));
    insert into app_private.sec_bank_calls (company_id, connection_id, uid, what)
    values (coalesce(p_company, (select c.company_id from public.bank_connections c where c.id = p_connection)), p_connection, auth.uid(),
      case when q like '%spend_send_to_bank%' then 'pay'
           when q like '%spend_bank_status%' then 'pay_status'
           when q like '%recheck_balance%' then 'balance'
           when q like '%scheduled_sync%' then 'schedule'
           when q like '%refresh%' then 'refresh'
           when q like '%discover%' or q like '%sync_companies%' then 'accounts'
           else 'other' end);
  exception when others then null;
  end;
end $function$;

create or replace function app_private.sec_bank_watch() returns int
language plpgsql security definer set search_path = '' as $$
declare n int; base numeric; lim numeric; other int;
begin
  select count(*) into n from app_private.sec_bank_calls where at > now() - interval '1 hour';
  select coalesce(percentile_cont(0.95) within group (order by c), 0) into base from (
    select date_trunc('hour', fetched_at) h, count(*) c from public.bank_api_pages
     where fetched_at > now() - interval '7 days' and fetched_at < now() - interval '1 hour' group by 1) x;
  lim := greatest(1000, base * 2);
  if n > lim then
    perform app_private.sec_alert('bank_spike', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD HH24'), 'red',
      'Слишком много обращений в Приват',
      app_private.sec_kyiv(now()) || ' — за последний час сайт обратился в Приват ' || n || ' раз, обычно не больше ' || round(base) || '. Загрузка выписок работает дальше; посмотрите журнал банка на странице «Безопасность».');
  end if;
  select count(*) into other from app_private.sec_bank_calls where at > now() - interval '15 minutes' and what = 'other';
  if other > 0 then
    perform app_private.sec_alert('bank_unknown', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD HH24'), 'yellow',
      'Непонятное обращение в Приват',
      app_private.sec_kyiv(now()) || ' — ' || other || ' обращений в Приват пришли не от загрузки выписок и не от платежей. Посмотрите журнал банка на странице «Безопасность».');
  end if;
  delete from app_private.sec_bank_calls where at < now() - interval '35 days';
  delete from app_private.sec_logins where at < now() - interval '400 days';
  return n;
end $$;

-- ---------- nightly check ----------
create or replace function app_private.sec_github_scan() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r extensions.http_response; tree jsonb; e jsonb; files int := 0; found jsonb := '[]'; body text; p text;
  pats text[][] := array[
    ['sk-ant-[A-Za-z0-9_-]{20,}', 'ключ Anthropic'],
    ['sb_secret_[A-Za-z0-9_-]{10,}', 'секретный ключ базы'],
    ['eyJhbGciOi[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}', 'ключ входа (JWT)'],
    ['-----BEGIN ([A-Z]+ )?PRIVATE KEY-----', 'закрытый ключ'],
    ['gh[pousr]_[A-Za-z0-9]{30,}', 'ключ GitHub'],
    ['github_pat_[A-Za-z0-9_]{30,}', 'ключ GitHub'],
    ['AKIA[0-9A-Z]{16}', 'ключ Amazon'],
    ['xox[abpr]-[A-Za-z0-9-]{20,}', 'ключ Slack'],
    ['AIza[0-9A-Za-z_-]{35}', 'ключ Google'],
    ['(service_role|SERVICE_ROLE_KEY)["'' ]*[:=][ ]*["''][A-Za-z0-9._-]{30,}', 'служебный ключ базы']];
  i int;
begin
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT', '30');
  begin
    r := extensions.http(('GET', 'https://api.github.com/repos/lyolyaola/adonai/git/trees/main?recursive=1',
      array[extensions.http_header('User-Agent', 'adonai-security'), extensions.http_header('Accept', 'application/vnd.github+json')], null, null)::extensions.http_request);
  exception when others then
    return jsonb_build_object('ok', null, 'note', 'GitHub не ответил');
  end;
  if r.status <> 200 then return jsonb_build_object('ok', null, 'note', 'GitHub не ответил (' || r.status || ')'); end if;
  tree := r.content::jsonb;
  for e in select * from jsonb_array_elements(coalesce(tree->'tree', '[]')) loop
    p := e->>'path';
    continue when e->>'type' <> 'blob' or coalesce((e->>'size')::int, 0) > 3000000
      or p !~* '\.(js|mjs|cjs|ts|html|json|sql|md|txt|ya?ml|webmanifest|env|sh|py|bsl|xml|ini|cfg|conf|toml)$|(^|/)\.env';
    begin
      r := extensions.http(('GET', 'https://raw.githubusercontent.com/lyolyaola/adonai/main/' || replace(replace(p, '%', '%25'), ' ', '%20'),
        array[extensions.http_header('User-Agent', 'adonai-security')], null, null)::extensions.http_request);
    exception when others then continue;
    end;
    continue when r.status <> 200;
    body := r.content; files := files + 1;
    for i in 1 .. array_length(pats, 1) loop
      if body ~ pats[i][1] then found := found || jsonb_build_array(p || ': ' || pats[i][2]); end if;
    end loop;
  end loop;
  return jsonb_build_object('ok', jsonb_array_length(found) = 0, 'files', files, 'found', found);
end $$;

create or replace function app_private.sec_nightly(p_github boolean default true) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare items jsonb := '[]'; x text; g jsonb; ok boolean; bad boolean := false; n int; prev jsonb;
begin
  -- 1. tables without row protection
  select string_agg(c.relname, ', ' order by c.relname) into x from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity;
  items := items || jsonb_build_object('k', 'rls', 'name', 'Все таблицы защищены входом', 'ok', x is null, 'note', coalesce('без защиты: ' || x, 'без входа строки не видны'));
  -- 2. what can be opened without a login
  select string_agg(c.relname, ', ' order by c.relname) into x from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f')
     and (has_table_privilege('anon', c.oid, 'SELECT') or has_table_privilege('anon', c.oid, 'INSERT')
       or has_table_privilege('anon', c.oid, 'UPDATE') or has_table_privilege('anon', c.oid, 'DELETE'));
  items := items || jsonb_build_object('k', 'anon_tables', 'name', 'Без входа таблицы не открываются', 'ok', x is null, 'note', coalesce('открыто без входа: ' || x, 'ни одной'));
  select string_agg(p.proname, ', ' order by p.proname) into x from pg_proc p
   where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'EXECUTE');
  items := items || jsonb_build_object('k', 'anon_fn', 'name', 'Без входа функции не запускаются', 'ok', x is null, 'note', coalesce('доступны без входа: ' || x, 'ни одной'));
  select string_agg(n2.nspname, ', ') into x from pg_namespace n2
   where n2.nspname in ('app_private', 'bank_private', 'adonai_dev', 'vault') and has_schema_privilege('anon', n2.oid, 'USAGE');
  items := items || jsonb_build_object('k', 'anon_schema', 'name', 'Закрытые части базы закрыты', 'ok', x is null, 'note', coalesce('открыто: ' || x, 'закрыты'));
  -- 3. file storage
  select string_agg(id, ', ') into x from storage.buckets where public;
  items := items || jsonb_build_object('k', 'buckets', 'name', 'Файлы закрыты', 'ok', x is null, 'note', coalesce('открыты всем: ' || x, (select count(*) from storage.buckets) || ' хранилищ, все закрыты'));
  -- 4. users
  select count(*) into n from public.app_users where created_at > now() - interval '1 day';
  items := items || jsonb_build_object('k', 'new_users', 'name', 'Новые пользователи за сутки', 'ok', n = 0, 'level', 'yellow',
    'note', case when n = 0 then 'нет' else n || ': ' || (select string_agg(coalesce(nullif(full_name, ''), email), ', ') from public.app_users where created_at > now() - interval '1 day') end);
  select string_agg(coalesce(nullif(full_name, ''), email) || case when role = 'owner' then ' (владелец)' else ' (админ)' end, ', ' order by role desc, full_name) into x
    from public.app_users where status = 'active' and (role = 'owner' or is_admin);
  prev := (select val from app_private.sec_state where key = 'bosses');
  ok := prev is null or prev = to_jsonb(coalesce(x, ''));
  items := items || jsonb_build_object('k', 'bosses', 'name', 'Владелец и администраторы', 'ok', ok, 'note', coalesce(x, 'нет') || case when ok then '' else ' — список изменился' end);
  insert into app_private.sec_state (key, val, at) values ('bosses', to_jsonb(coalesce(x, '')), now())
    on conflict (key) do update set val = excluded.val, at = now();
  select count(*) into n from auth.users a where not exists (select 1 from public.app_users u where u.user_id = a.id);
  items := items || jsonb_build_object('k', 'orphans', 'name', 'Нет входов без карточки пользователя', 'ok', n = 0, 'note', case when n = 0 then 'все входы в списке «Пользователи»' else n || ' входов без карточки' end);
  -- 5. jobs that keep the data safe
  select string_agg(jobname, ', ') into x from cron.job where jobname like 'adonai-%' and not active;
  items := items || jsonb_build_object('k', 'jobs', 'name', 'Расписания работают', 'ok', x is null, 'level', 'yellow', 'note', coalesce('выключены: ' || x, 'все включены'));
  -- 6. GitHub
  if p_github then
    g := app_private.sec_github_scan();
    items := items || jsonb_build_object('k', 'github', 'name', 'В коде на GitHub нет ключей и паролей', 'ok', g->'ok',
      'note', case when jsonb_typeof(g->'ok') is distinct from 'boolean' then coalesce(g->>'note', 'не проверено')
                   when (g->>'ok')::boolean then 'проверено файлов: ' || (g->>'files')
                   else 'найдено: ' || (select string_agg(v, '; ') from jsonb_array_elements_text(g->'found') v) end);
  end if;
  -- verdict
  select bool_or(coalesce(i->>'level', 'red') = 'red' and jsonb_typeof(i->'ok') = 'boolean' and not (i->>'ok')::boolean) into bad from jsonb_array_elements(items) i;
  insert into app_private.sec_checks (ok, items) values (not coalesce(bad, false), items);
  delete from app_private.sec_checks where at < now() - interval '120 days';
  if coalesce(bad, false) then
    perform app_private.sec_alert('night_check', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD'), 'red', 'Ночная проверка нашла проблему',
      (select string_agg(i->>'name' || ': ' || (i->>'note'), '; ') from jsonb_array_elements(items) i
        where coalesce(i->>'level', 'red') = 'red' and jsonb_typeof(i->'ok') = 'boolean' and not (i->>'ok')::boolean));
  end if;
  return jsonb_build_object('ok', not coalesce(bad, false), 'items', items);
end $$;

-- «Проверить сейчас» on the page asks; the job picks it up within two minutes (a check of GitHub takes longer than a page waits).
create or replace function app_private.sec_tick() returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.sec_scan_logins();
  if exists (select 1 from app_private.sec_state where key = 'check_now') then
    delete from app_private.sec_state where key = 'check_now';
    perform app_private.sec_nightly(true);
  end if;
end $$;

-- ---------- push to the owner's phone (its own job, so new alerts are already saved when the function reads them) ----------
create or replace function app_private.sec_push() returns void
language plpgsql security definer set search_path = '' as $$
declare k text; r extensions.http_response;
begin
  if not exists (select 1 from app_private.sec_alerts where pushed_at is null and push_tries < 5 and at > now() - interval '2 days') then return; end if;
  select decrypted_secret into k from vault.decrypted_secrets where name = 'adonai_sec_push_key';
  if k is null then return; end if;
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT', '20');
  begin
    r := extensions.http(('POST', 'https://vfsjrwdxrcvdwgfvktla.supabase.co/functions/v1/security-push',
      array[extensions.http_header('x-adonai-sec', k)], 'application/json', '{}')::extensions.http_request);
  exception when others then null;
  end;
  -- counted after the call, so this job never holds the rows the push function marks
  update app_private.sec_alerts set push_tries = push_tries + 1 where pushed_at is null and push_tries < 5 and at > now() - interval '2 days';
end $$;

-- For the Edge Function only: checks its key, hands back the owner's phones and the new alerts, marks them sent.
create or replace function public.security_push_take(p_key text) returns json
language plpgsql security definer set search_path = '' as $$
declare k text; a jsonb; s jsonb;
begin
  select decrypted_secret into k from vault.decrypted_secrets where name = 'adonai_sec_push_key';
  if k is null or p_key is distinct from k then return null; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'title', title, 'body', body, 'level', level) order by at), '[]') into a
    from app_private.sec_alerts where pushed_at is null and push_tries <= 5 and at > now() - interval '2 days';
  select coalesce(jsonb_agg(jsonb_build_object('endpoint', s2.endpoint, 'keys', jsonb_build_object('p256dh', s2.p256dh, 'auth', s2.auth))), '[]') into s
    from public.chat_push_subs s2 join public.app_users u on u.user_id = s2.user_id and u.status = 'active' and u.role = 'owner';
  update app_private.sec_alerts set pushed_at = now(), push_note = case when jsonb_array_length(s) = 0 then 'нет телефона с уведомлениями' else 'отправлено' end
   where id in (select (x->>'id')::bigint from jsonb_array_elements(a) x);
  return json_build_object('alerts', a, 'subs', s);
end $$;
revoke all on function public.security_push_take(text) from public, anon, authenticated;
grant execute on function public.security_push_take(text) to service_role;

-- ---------- what the owner sees ----------
create or replace function app_private.sec_overview(p jsonb) returns json
language plpgsql security definer set search_path = '' as $$
declare v_days int := least(greatest(coalesce((p->>'days')::int, 7), 1), 90);
begin
  if not app_private.is_owner() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return json_build_object(
    'alerts', (select coalesce(json_agg(json_build_object('id', id, 'at', at, 'kind', kind, 'level', level, 'title', title, 'body', body, 'seen', seen_at is not null, 'push', push_note) order by at desc), '[]')
                 from (select * from app_private.sec_alerts order by at desc limit 100) a),
    'unseen', (select count(*) from app_private.sec_alerts where seen_at is null),
    'logins', (select coalesce(json_agg(json_build_object('at', l.at, 'who', app_private.sec_user_name(l.user_id), 'device', coalesce(l.device, (app_private.sec_ua(l.user_agent)->>'browser') || ' · ' || (app_private.sec_ua(l.user_agent)->>'os')),
                 'country', app_private.sec_country_name(l.country), 'cc', l.country, 'ip', host(l.ip), 'new', l.new_device, 'alert', l.alert_id is not null, 'site', l.source = 'site') order by l.at desc), '[]')
                 from (select * from app_private.sec_logins where at > now() - make_interval(days => v_days) order by at desc limit 300) l),
    'devices', (select coalesce(json_agg(json_build_object('who', app_private.sec_user_name(d.user_id), 'device', d.device, 'first', d.first_at, 'last', d.last_at) order by d.last_at desc), '[]') from app_private.sec_devices d),
    'bank_hours', (select coalesce(json_agg(json_build_object('h', h, 'n', n) order by h), '[]') from (
                 select date_trunc('hour', at) h, count(*) n from app_private.sec_bank_calls where at > now() - interval '24 hours' group by 1) b),
    'bank_kinds', (select coalesce(json_object_agg(what, n), '{}') from (select what, count(*) n from app_private.sec_bank_calls where at > now() - interval '24 hours' group by 1) b),
    'bank_day', (select count(*) from app_private.sec_bank_calls where at > now() - interval '24 hours'),
    'bank_hour', (select count(*) from app_private.sec_bank_calls where at > now() - interval '1 hour'),
    'bank_since', (select min(at) from app_private.sec_bank_calls),
    'bank_last', (select coalesce(json_agg(json_build_object('at', b.at, 'org', coalesce(c.name, '—'), 'what', b.what, 'who', case when b.uid is null then null else app_private.sec_user_name(b.uid) end) order by b.at desc), '[]')
                 from (select * from app_private.sec_bank_calls where what <> 'schedule' or at > now() - interval '20 minutes' order by at desc limit 80) b
                 left join public.bank_companies c on c.id = b.company_id),
    'bank_errors', (select coalesce(json_agg(json_build_object('at', r.last_attempt_at, 'org', coalesce(c.name, '—'), 'error', r.error_code, 'tries', r.attempts) order by r.last_attempt_at desc), '[]')
                 from (select * from public.bank_import_runs where error_code is not null and last_attempt_at > now() - interval '24 hours' order by last_attempt_at desc limit 30) r
                 left join public.bank_connections bc on bc.id = r.connection_id left join public.bank_companies c on c.id = bc.company_id),
    'check', (select json_build_object('at', at, 'ok', ok, 'items', items) from app_private.sec_checks order by at desc limit 1),
    'check_waiting', exists (select 1 from app_private.sec_state where key = 'check_now'),
    'mfa', (select coalesce(json_agg(json_build_object('who', coalesce(nullif(u.full_name, ''), u.email), 'on', exists (select 1 from auth.mfa_factors f where f.user_id = u.user_id and f.status = 'verified')) order by u.full_name), '[]')
              from public.app_users u where u.status = 'active'),
    'owner_push', exists (select 1 from public.chat_push_subs s join public.app_users u on u.user_id = s.user_id where u.role = 'owner'));
end $$;

create or replace function app_private.sec_seen(p jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not app_private.is_owner() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  update app_private.sec_alerts set seen_at = now()
   where seen_at is null and (p->>'id' is null or id = (p->>'id')::bigint);
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function app_private.sec_check_now() returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not app_private.is_owner() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  insert into app_private.sec_state (key, val) values ('check_now', 'true') on conflict (key) do update set at = now();
  return true;
end $$;

create or replace function app_private.sec_badge() returns int
language sql stable security definer set search_path = '' as $$
  select case when app_private.is_owner() then (select count(*)::int from app_private.sec_alerts where seen_at is null) else 0 end
$$;

create or replace function public.security_hello(p jsonb) returns boolean language sql set search_path = '' as $$ select app_private.sec_hello(p) $$;
create or replace function public.security_overview(p jsonb) returns json language sql set search_path = '' as $$ select app_private.sec_overview(p) $$;
create or replace function public.security_seen(p jsonb) returns int language sql set search_path = '' as $$ select app_private.sec_seen(p) $$;
create or replace function public.security_check_now() returns boolean language sql set search_path = '' as $$ select app_private.sec_check_now() $$;
create or replace function public.security_badge() returns int language sql set search_path = '' as $$ select app_private.sec_badge() $$;
revoke all on function public.security_hello(jsonb), public.security_overview(jsonb), public.security_seen(jsonb), public.security_check_now(), public.security_badge() from public, anon;
grant execute on function public.security_hello(jsonb), public.security_overview(jsonb), public.security_seen(jsonb), public.security_check_now(), public.security_badge() to authenticated;

-- app_private functions are reachable only through the public wrappers above and the jobs below.
revoke all on function app_private.sec_hello(jsonb), app_private.sec_overview(jsonb), app_private.sec_seen(jsonb), app_private.sec_check_now(),
  app_private.sec_badge(), app_private.sec_alert(text, text, text, text, text), app_private.sec_eval_login(bigint), app_private.sec_scan_logins(),
  app_private.sec_bank_watch(), app_private.sec_github_scan(), app_private.sec_nightly(boolean), app_private.sec_tick(), app_private.sec_push(),
  app_private.sec_user_name(uuid) from public, anon;
grant execute on function app_private.sec_hello(jsonb), app_private.sec_overview(jsonb), app_private.sec_seen(jsonb), app_private.sec_check_now(),
  app_private.sec_badge() to authenticated;

-- ---------- start: what is already there counts as known, so the first run does not ring for every old sign-in ----------
insert into app_private.sec_logins (session_id, user_id, at, ip, user_agent, source, evaluated)
select s.id, s.user_id, s.created_at, s.ip, s.user_agent, 'auth', true from auth.sessions s on conflict (session_id) do nothing;
update app_private.sec_logins l set browser = app_private.sec_ua(l.user_agent)->>'browser', os = app_private.sec_ua(l.user_agent)->>'os',
  device = (app_private.sec_ua(l.user_agent)->>'browser') || ' · ' || (app_private.sec_ua(l.user_agent)->>'os'), new_device = false where device is null;
insert into app_private.sec_devices (user_id, device, first_at, last_at)
select user_id, device, min(at), max(at) from app_private.sec_logins where user_id is not null group by 1, 2 on conflict do nothing;

-- the key between the database and the push function (made here, kept in Vault, never shown)
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'adonai_sec_push_key') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'adonai_sec_push_key', 'Адонай: ключ между базой и функцией security-push');
  end if;
end $$;

-- ---------- schedules (Kyiv: the night check at 03:40) ----------
select cron.schedule('adonai-sec-tick', '*/2 * * * *', $$set statement_timeout = '280s'; select app_private.sec_tick();$$);
select cron.schedule('adonai-sec-bank', '*/10 * * * *', $$set statement_timeout = '60s'; select app_private.sec_bank_watch();$$);
select cron.schedule('adonai-sec-night', '40 1 * * *', $$set statement_timeout = '600s'; select app_private.sec_nightly(true);$$);
select cron.schedule('adonai-sec-push', '1-59/2 * * * *', $$set statement_timeout = '60s'; select app_private.sec_push();$$);

-- the profile writes «Включил(а)/Выключил(а) код с телефона» into «Журнал регистрации»
create or replace function app_private.audit_auth(p_kind text)
 returns void language plpgsql security definer set search_path to '' as $function$
begin
  if auth.uid() is null then return; end if;
  if p_kind not in ('logout', 'auto_logout', 'logout_all', 'password', 'mfa_on', 'mfa_off') then
    raise exception using errcode = '22023', message = 'bad_kind'; end if;
  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, old_data, new_data, note)
  values (auth.uid(), app_private.my_name(), 'login', null, null, p_kind, null, null, null);
end $function$;

-- also 20.12.2026: the exchange check with один-эс needs a login (it was callable without one; it showed nothing to strangers, but now it is closed)
revoke execute on function public.exchange_1c_match() from public, anon;
grant execute on function public.exchange_1c_match() to authenticated, service_role;
