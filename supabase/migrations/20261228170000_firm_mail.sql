-- FIRM-MAIL-001 (Оля, 28.12.2026: «почту фирмы нужно добавить в Adonai… и это Adonai должен все проверять»).
-- Раздел «Почта»: сервер сам забирает письма ящика фирмы (Edge Function firm-mail, только чтение), отделяет заказы, возвраты, документы и письма людей от рассылок.
-- Видит только владелец; заказы из писем сами в учёт не попадают, в один-эс ничего не пишется. Адресов в этом файле нет: они в рабочей базе (mail_rules).
-- После миграции чтение выключено (enabled=false), расписания нет: их включает ops/firm_mail/enable.sql. Откат: ops/firm_mail/rollback.sql.
begin;
create table app_private.mail_settings (
  id int primary key default 1 check (id = 1), enabled boolean not null default false, mail_user text, func_url text, days int not null default 30 check (days between 1 and 120),
  uidvalidity bigint, last_uid bigint not null default 0, last_run_at timestamptz, last_ok_at timestamptz, last_stop text, busy_until timestamptz);
insert into app_private.mail_settings (id) values (1);
create table app_private.mail_msgs (
  id bigint generated always as identity primary key, gm_id text not null unique check (gm_id ~ '^\d{1,20}$'), uid bigint, at timestamptz not null,
  from_addr text not null default '', from_name text not null default '', reply_to text, to_addrs text[] not null default '{}', subject text not null default '', body text not null default '',
  files jsonb not null default '[]', bulk boolean not null default false, auto boolean not null default false, promo boolean not null default false, forged boolean not null default false,
  kind text not null default 'letter' check (kind in ('order', 'ret', 'doc', 'tender', 'letter', 'safe', 'offer', 'auto', 'news')), warn text[] not null default '{}',
  counterparty_id bigint references public.counterparties(id) on delete set null, gm_read boolean not null default false, seen_at timestamptz, created_at timestamptz not null default now());
create index mail_msgs_at on app_private.mail_msgs (at desc, id desc);
create index mail_msgs_from on app_private.mail_msgs (from_addr);
create index mail_msgs_cp on app_private.mail_msgs (counterparty_id) where counterparty_id is not null;
-- правило по отправителю: адрес целиком или «@домен»; force: news/auto — не показывать среди важных, keep — никогда не считать рассылкой, doc/tender — всегда такой вид
create table app_private.mail_rules (
  pattern text primary key check (pattern = lower(pattern) and pattern ~ '^[^@\s]*@[^@\s]+$'), force text check (force in ('news', 'auto', 'keep', 'doc', 'tender')),
  counterparty_id bigint references public.counterparties(id) on delete cascade, by_user uuid, at timestamptz not null default now(), check (force is not null or counterparty_id is not null));
alter table app_private.mail_settings enable row level security; alter table app_private.mail_msgs enable row level security; alter table app_private.mail_rules enable row level security;
revoke all on app_private.mail_settings, app_private.mail_msgs, app_private.mail_rules from public, anon, authenticated;

create function app_private.mail_rule(p_from text) returns app_private.mail_rules language sql stable set search_path to '' as $$
  -- force и контрагент берутся по отдельности: точный адрес главнее домена
  select row(p_from, (select force from app_private.mail_rules where force is not null and pattern in (p_from, '@' || split_part(p_from, '@', 2)) order by pattern like '@%' limit 1),
    (select counterparty_id from app_private.mail_rules where counterparty_id is not null and pattern in (p_from, '@' || split_part(p_from, '@', 2)) order by pattern like '@%' limit 1), null, null)::app_private.mail_rules $$;

-- Вид письма. Слова ищутся в теме и названиях файлов; в рассылках слова не ищутся: там «замовлення» и «рахунок» — реклама
create function app_private.mail_kind(p_from text, p_subject text, p_files text, p_body text, p_bulk boolean, p_auto boolean, p_promo boolean, p_force text, p_cp boolean) returns text language sql immutable set search_path to '' as $$
  with x as (select coalesce(p_subject, '') || ' ' || coalesce(p_files, '') as s, coalesce(p_subject, '') as t, p_force is not distinct from 'keep' or p_cp as known)
  select case
    when p_force in ('news', 'auto', 'doc', 'tender') then p_force
    when p_from in ('no-reply@accounts.google.com', 'google-noreply@google.com') then 'safe'
    when (p_bulk or p_promo) and t ~* '(запрошен|приглаш).{0,40}(участ|закуп|торг|тендер)' then 'tender'
    when (p_bulk or p_promo) and not known then 'news'
    when not known and t ~* '(веб[іи]нар|сем[іи]нар|знижк|скидк|розпродаж|распродаж|промокод|кешб[еэ]к|передплат|дайджест|(з|із|с) (різдв|рождеств|нов)|новини)' then 'news'
    when s ~* '(повернен|возврат)' then 'ret'
    when s ~* '(замовлен|\mзаказ|\mзаявк)' then 'order'
    when t ~* '(тендер|\mторг(и|ах|ів|ов)\M|(запрошен|приглаш).{0,40}(участ|закуп)|закупівл|закупк)' then 'tender'
    when s ~* '(рахун[ок]|\mсч[её]т|\mакт(и|у|а|ів|ом|ы|ов|ів)?\M|зв[іи]р|сверк|догов[оі]р|\mугод|накладн|дов[іе]рен|тариф|специф[іи]кац|\mдодат(ок|к)|реквізит|реквизит|\mзв[іи]т|податков|налогов|л[іи]ценз|обсяг|(організаційно|организационно)-прав)' then 'doc'
    when t ~* '(ком\.?ерц|коммерч)\w* *(проп|предл)' then 'offer'
    when coalesce(p_body, '') ~* '(рахунок на оплату|счет на оплату|акт звір|акт свер|видаткова накладна|расходная накладная)' then 'doc'
    when p_auto and not known then 'auto'
    when (p_bulk or p_promo) and not coalesce(p_force = 'keep', false) then 'news'
    else 'letter' end from x $$;

-- Контрагент: правило -> прошлые письма с того же адреса -> адрес из один-эс -> код ЄДРПОУ/ІПН в тексте (если он один и не наш)
create function app_private.mail_cp(p_from text, p_text text, p_bulk boolean) returns bigint language plpgsql stable set search_path to '' as $$
declare c bigint; n int;
begin
  c := (app_private.mail_rule(p_from)).counterparty_id; if c is not null then return c; end if;
  if p_from = '' or p_bulk then return null; end if;
  select counterparty_id into c from app_private.mail_msgs where from_addr = p_from and counterparty_id is not null order by at desc limit 1; if c is not null then return c; end if;
  select min(p.counterparty_id), count(distinct p.counterparty_id) into c, n from app_private.recon_cp_email e join public.onec_partners p on p.code_1c = e.partner_1c where lower(e.email) = p_from;
  if n = 1 then return c; end if;
  select min(k.id), count(distinct k.id) into c, n from public.counterparties k where k.kind <> 'own' and k.code in (select m[1] from regexp_matches(left(coalesce(p_text, ''), 12000), '(?<!\d)(\d{8}|\d{10})(?!\d)', 'g') m);
  return case when n = 1 then c end;
end $$;

-- Предупреждения: req — в письме просят учесть новые реквизиты; iban — счёт, которого нет у этого контрагента; forged — почта не подтвердила отправителя
create function app_private.mail_warn(p_subject text, p_body text, p_cp bigint, p_forged boolean, p_kind text) returns text[] language sql stable set search_path to '' as $$
  select case when p_kind = 'news' then '{}'::text[] else array_remove(array[
    case when coalesce(p_subject, '') || ' ' || coalesce(p_body, '') ~* '(зм[іи]н|нов[іиыа]|оновлен|обновл|измен|смен)\w*[^.!?\n]{0,60}(рекв[іи]зит|\miban\M|розрахунков\w+ рахунк|расч[её]тн\w+ сч[её]т|банк[іо]вськ\w+ рахунк)|(рекв[іи]зит|розрахунков\w+ рахунк|расч[её]тн\w+ сч[её]т)[^.!?\n]{0,60}(зм[іи]н|измен|оновлен|обновл)' then 'req' end,
    case when p_cp is not null and exists (select 1 from (select distinct m[1] i from regexp_matches(upper(regexp_replace(coalesce(p_body, ''), '\s', '', 'g')), '(UA\d{27})', 'g') m) z
      where not exists (select 1 from public.counterparty_accounts a left join public.counterparties k on k.id = a.counterparty_id where upper(a.iban) = z.i and (a.counterparty_id = p_cp or k.kind = 'own'))) then 'iban' end,
    case when p_forged then 'forged' end], null) end $$;

create function app_private.mail_names(p_files jsonb) returns text language sql immutable set search_path to '' as $$ select coalesce(string_agg(x ->> 'n', ' ' order by o), '') from jsonb_array_elements(case when jsonb_typeof(p_files) = 'array' then p_files else '[]' end) with ordinality y(x, o) $$;

-- пересчитать вид, контрагента и предупреждения: одно письмо или все письма отправителя
create function app_private.mail_sort(p_ids bigint[]) returns void language plpgsql set search_path to '' as $$
declare m app_private.mail_msgs; r app_private.mail_rules; c bigint; k text;
begin
  for m in select * from app_private.mail_msgs where id = any (p_ids) order by at loop
    r := app_private.mail_rule(m.from_addr); c := app_private.mail_cp(m.from_addr, m.subject || ' ' || app_private.mail_names(m.files) || ' ' || m.body, m.bulk or m.promo);
    k := app_private.mail_kind(m.from_addr, m.subject, app_private.mail_names(m.files), m.body, m.bulk, m.auto, m.promo, r.force, c is not null);
    update app_private.mail_msgs set counterparty_id = c, kind = k, warn = app_private.mail_warn(subject, body, c, forged, k), body = case when k = 'news' then left(body, 1500) else body end where id = m.id;
  end loop;
end $$;

/* ---------- сервер: только служебный ключ ---------- */
create function public.mail_sync_open(p_key text) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare k text;
begin
  select decrypted_secret into k from vault.decrypted_secrets where name = 'adonai_digest_key';
  if k is null or p_key is distinct from k then return null; end if;
  return (select jsonb_build_object('enabled', enabled, 'user', mail_user, 'days', days, 'uidvalidity', uidvalidity, 'last_uid', last_uid) from app_private.mail_settings where id = 1);
end $$;
create function public.mail_sync_put(p jsonb) returns int language plpgsql security definer set search_path to '' as $$
declare x jsonb; i bigint; a bigint[] := '{}'; n int := 0; fresh boolean;
begin
  for x in select * from jsonb_array_elements(coalesce(p -> 'items', '[]')) loop
    if coalesce(x ->> 'gm', '') !~ '^\d{1,20}$' then continue; end if;
    insert into app_private.mail_msgs as m (gm_id, uid, at, from_addr, from_name, reply_to, to_addrs, subject, body, files, bulk, auto, promo, forged, gm_read)
    values (x ->> 'gm', (x ->> 'uid')::bigint, coalesce((x ->> 'at')::timestamptz, now()), lower(left(coalesce(x ->> 'from', ''), 254)), left(coalesce(x ->> 'name', ''), 200), lower(left(x ->> 'reply', 254)),
      coalesce((select array_agg(left(t, 254)) from jsonb_array_elements_text(case when jsonb_typeof(x -> 'to') = 'array' then x -> 'to' else '[]' end) t), '{}'), left(coalesce(x ->> 'subject', ''), 500), left(coalesce(x ->> 'body', ''), 12000),
      coalesce(x -> 'files', '[]'), coalesce((x ->> 'bulk')::boolean, false), coalesce((x ->> 'auto')::boolean, false), coalesce((x ->> 'promo')::boolean, false), coalesce((x ->> 'forged')::boolean, false), coalesce((x ->> 'read')::boolean, false))
    on conflict (gm_id) do update set uid = coalesce(excluded.uid, m.uid), files = case when excluded.uid is null then m.files else excluded.files end, body = case when length(excluded.body) > length(m.body) then excluded.body else m.body end, reply_to = coalesce(excluded.reply_to, m.reply_to),
      to_addrs = excluded.to_addrs, bulk = excluded.bulk or m.bulk, auto = excluded.auto, promo = excluded.promo or m.promo, forged = excluded.forged, gm_read = excluded.gm_read or m.gm_read
    returning id, xmax = 0 into i, fresh; a := a || i; n := n + fresh::int;
  end loop;
  perform app_private.mail_sort(a);
  if p ? 'last_uid' then update app_private.mail_settings set last_uid = case when uidvalidity is distinct from (p ->> 'uidvalidity')::bigint then (p ->> 'last_uid')::bigint else greatest(last_uid, (p ->> 'last_uid')::bigint) end, uidvalidity = (p ->> 'uidvalidity')::bigint where id = 1; end if;
  return n;
end $$;
create function public.mail_sync_flags(p jsonb) returns void language sql security definer set search_path to '' as $$
  update app_private.mail_msgs m set gm_read = not (m.uid = any (u.a)) from (select coalesce(array_agg(v::bigint), '{}') a from jsonb_array_elements_text(coalesce(p -> 'unseen', '[]')) v) u
   where m.uid is not null and m.at > now() - make_interval(days => greatest(1, coalesce((p ->> 'days')::int, 30)) - 1) and m.gm_read is distinct from not (m.uid = any (u.a)) $$;
create function public.mail_sync_done(p_stop text default null) returns void language plpgsql security definer set search_path to '' as $$
begin
  update app_private.mail_settings set last_run_at = now(), busy_until = null, last_stop = left(regexp_replace(p_stop, '[^a-zA-Z0-9_.-]', '', 'g'), 60), last_ok_at = case when p_stop is null then now() else last_ok_at end where id = 1;
  delete from app_private.mail_msgs where kind in ('news', 'auto') and at < now() - interval '60 days';   -- рассылки не копятся
end $$;
create function app_private.mail_tick() returns text language plpgsql security definer set search_path to '' as $$
declare s app_private.mail_settings; k text;
begin
  select * into s from app_private.mail_settings where id = 1 for update;
  if not s.enabled or s.func_url is null then return 'off'; end if;
  if s.busy_until > now() then return 'busy'; end if;
  select decrypted_secret into k from vault.decrypted_secrets where name = 'adonai_digest_key'; if k is null then return 'no_key'; end if;
  update app_private.mail_settings set busy_until = now() + interval '150 seconds' where id = 1;
  perform net.http_post(url := s.func_url, body := '{}'::jsonb, headers := jsonb_build_object('Content-Type', 'application/json', 'x-adonai-digest', k), timeout_milliseconds := 140000);
  return 'sent';
end $$;

/* ---------- владелец ---------- */
create function app_private.mail_me() returns void language plpgsql stable set search_path to '' as $$ begin if not app_private.is_owner() then raise exception 'not_allowed' using errcode = '42501'; end if; end $$;
create function app_private.mail_row(m app_private.mail_msgs) returns jsonb language sql stable set search_path to '' as $$
  select jsonb_build_object('id', m.id, 'at', m.at, 'from', m.from_addr, 'name', m.from_name, 'subject', m.subject, 'kind', m.kind, 'warn', m.warn, 'new', m.seen_at is null and not m.gm_read, 'seen', m.seen_at is not null,
    'text', left(regexp_replace(m.body, '\s+', ' ', 'g'), 160), 'files', (select coalesce(jsonb_agg(jsonb_build_object('n', x ->> 'n', 't', x ->> 't', 's', x -> 's') order by o), '[]') from jsonb_array_elements(m.files) with ordinality y(x, o)),
    'cp', (select jsonb_build_object('id', c.id, 'name', c.name) from public.counterparties c where c.id = m.counterparty_id)) $$;
create function public.mail_list(p jsonb default '{}') returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare tab text := coalesce(p ->> 'tab', 'main'); q text := nullif(btrim(left(p ->> 'q', 100)), ''); lk text; lim int := least(100, greatest(1, coalesce((p ->> 'lim')::int, 50))); r jsonb; ks text[];
begin
  perform app_private.mail_me();
  ks := case tab when 'main' then '{order,ret,doc,tender,letter,safe}' when 'order' then '{order,ret}' when 'doc' then '{doc}' when 'tender' then '{tender}' when 'letter' then '{letter,safe}' when 'rest' then '{offer,auto}' when 'news' then '{news}' end;
  if ks is null then raise exception 'bad_tab'; end if;
  lk := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  select coalesce(jsonb_agg(app_private.mail_row(m) order by m.at desc, m.id desc), '[]') into r from (
    select x.* from app_private.mail_msgs x left join public.counterparties c on c.id = x.counterparty_id
     where (q is not null or x.kind = any (ks)) and (q is null or x.subject ilike lk or x.from_addr ilike lk or x.from_name ilike lk or c.name ilike lk or x.body ilike lk or app_private.mail_names(x.files) ilike lk)
       and (p ->> 'before' is null or (x.at, x.id) < ((p ->> 'before')::timestamptz, coalesce((p ->> 'before_id')::bigint, 0)))
     order by x.at desc, x.id desc limit lim + 1) m;
  return jsonb_build_object('rows', case when jsonb_array_length(r) > lim then r - lim else r end, 'more', jsonb_array_length(r) > lim,
    'n', (select jsonb_build_object('main', count(*) filter (where kind in ('order', 'ret', 'doc', 'tender', 'letter', 'safe')), 'order', count(*) filter (where kind in ('order', 'ret')), 'doc', count(*) filter (where kind = 'doc'),
        'tender', count(*) filter (where kind = 'tender'), 'letter', count(*) filter (where kind in ('letter', 'safe'))) from app_private.mail_msgs where seen_at is null and not gm_read and at > now() - interval '7 days'),
    'state', (select jsonb_build_object('on', enabled, 'user', mail_user, 'ok', last_ok_at, 'run', last_run_at, 'stop', last_stop, 'busy', coalesce(busy_until > now(), false)) from app_private.mail_settings where id = 1));
end $$;
create function public.mail_get(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare m app_private.mail_msgs;
begin
  perform app_private.mail_me();
  update app_private.mail_msgs set seen_at = coalesce(seen_at, now()) where id = (p ->> 'id')::bigint returning * into m; if m.id is null then return null; end if;
  return app_private.mail_row(m) || jsonb_build_object('body', m.body, 'to', m.to_addrs, 'reply', m.reply_to, 'force', (app_private.mail_rule(m.from_addr)).force);
end $$;
create function public.mail_new() returns int language sql stable security definer set search_path to '' as $$
  select case when app_private.is_owner() then (select count(*)::int from app_private.mail_msgs where kind in ('order', 'ret', 'doc', 'tender', 'letter', 'safe') and seen_at is null and not gm_read and at > now() - interval '7 days') else 0 end $$;
-- «Это реклама» / «Это важное» и контрагент: запоминается по адресу отправителя и действует на все его письма
create function public.mail_rule_set(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare m app_private.mail_msgs; f text := p ->> 'force'; c bigint := (p ->> 'cp')::bigint; o app_private.mail_rules;
begin
  perform app_private.mail_me();
  select * into m from app_private.mail_msgs where id = (p ->> 'id')::bigint; if m.id is null or m.from_addr !~ '^[^@\s]+@[^@\s]+$' then return null; end if;
  if p ? 'force' and f is distinct from 'news' and f is distinct from 'keep' then raise exception 'bad_force'; end if;
  if p ? 'cp' and c is not null and not exists (select 1 from public.counterparties where id = c) then raise exception 'bad_cp'; end if;
  select * into o from app_private.mail_rules where pattern = m.from_addr;
  if p ? 'force' then o.force := f; end if; if p ? 'cp' then o.counterparty_id := c; end if;
  if p ? 'cp' and c is null then update app_private.mail_msgs set counterparty_id = null where from_addr = m.from_addr; end if;
  delete from app_private.mail_rules where pattern = m.from_addr;
  if o.force is not null or o.counterparty_id is not null then insert into app_private.mail_rules (pattern, force, counterparty_id, by_user) values (m.from_addr, o.force, o.counterparty_id, auth.uid()); end if;
  perform app_private.mail_sort(array(select id from app_private.mail_msgs where from_addr = m.from_addr));
  return public.mail_get(p);
end $$;
create function public.mail_refresh() returns text language plpgsql security definer set search_path to '' as $$ begin perform app_private.mail_me(); return app_private.mail_tick(); end $$;
create function public.mail_file_open(p jsonb) returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  perform app_private.mail_me();
  return (select jsonb_build_object('gm', m.gm_id, 'uid', m.uid, 'n', (p ->> 'n')::int, 'name', x ->> 'n', 'part', x ->> 'p', 'enc', x ->> 'e', 'size', coalesce((x ->> 's')::bigint, 0), 'user', s.mail_user)
    from app_private.mail_msgs m cross join app_private.mail_settings s cross join lateral (select m.files -> (p ->> 'n')::int x) y where m.id = (p ->> 'id')::bigint and x is not null and (p ->> 'n')::int >= 0);
end $$;

do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app_private') and p.proname like 'mail\_%' loop execute format('revoke all on function %s from public, anon, authenticated', f); end loop;
end $$;
grant execute on function public.mail_sync_open(text), public.mail_sync_put(jsonb), public.mail_sync_flags(jsonb), public.mail_sync_done(text) to service_role;
grant execute on function public.mail_list(jsonb), public.mail_get(jsonb), public.mail_new(), public.mail_rule_set(jsonb), public.mail_refresh(), public.mail_file_open(jsonb) to authenticated;
commit;
