-- Акт сверки контрагенту прямо с сайта и контакты контрагента (замечание № 6 «Почта», Оля 28.12.2026; «Начни с № 6» 01.01.2027).
-- Видит и отправляет только владелец (app_private.mail_me), как и «Почту фирмы». Сайт акт не сочиняет: берёт документ один-эс и ничего в один-эс не пишет.
-- Само ничего не уходит: письмо отправляет функция act-mail после нажатия «Отправить», строка в cp_act_sends появляется до отправки. Откат: supabase/ops/act_mail/rollback.sql
do $$ begin if to_regclass('app_private.mail_msgs') is null or to_regprocedure('app_private.settle_acts(text[])') is null then raise exception 'act_mail: сначала почта фирмы и взаиморасчёты'; end if; end $$;

create table app_private.cp_contacts (
  id bigint generated always as identity primary key,
  counterparty_id bigint not null references public.counterparties(id) on delete cascade,
  kind text not null check (kind in ('email', 'phone')), value text not null check (length(value) between 5 and 254),
  who text not null default '', source text not null default '', by_user uuid, at timestamptz not null default now(),
  unique (counterparty_id, kind, value));
create index cp_contacts_value on app_private.cp_contacts(value) where kind = 'email';
create table app_private.cp_act_sends (
  id bigint generated always as identity primary key, key uuid not null unique,
  counterparty_id bigint not null references public.counterparties(id), act_id text not null, act_no text not null default '', act_to date, act_end numeric,
  to_addr text not null, subject text not null, body text not null, file_name text not null, doc jsonb not null,   -- что именно ушло: документ мог потом измениться в один-эс
  status text not null default 'sending' check (status in ('sending', 'sent', 'failed', 'unknown')), code text, message_id text,
  by_user uuid, at timestamptz not null default now(), done_at timestamptz);
create index cp_act_sends_cp on app_private.cp_act_sends(counterparty_id, act_id);
alter table app_private.cp_contacts enable row level security; alter table app_private.cp_act_sends enable row level security;
revoke all on app_private.cp_contacts, app_private.cp_act_sends from public, anon, authenticated;

-- на какое время данные один-эс (последняя удачная загрузка из обработки)
create function app_private.onec_loaded_at() returns timestamptz language sql stable security definer set search_path to '' as $$
  select max(at) from public.exchange_1c_log where ok and filename = 'обработка Адонай' $$;

-- телефон из строки один-эс вида «050-305-34-80 Елена»: номер и чей он; внутренние «12-15» не берём
create function app_private.cp_phone(p text) returns table(value text, who text) language sql immutable set search_path to '' as $$
  select v, btrim(regexp_replace(replace(p, raw, ' '), '\s+', ' ', 'g'), ' ,;.()-') from (
    select raw, case when d ~ '^0\d{9}$' then '+38' || d when d ~ '^80\d{9}$' then '+3' || d when d ~ '^[1-9]\d{10,14}$' then '+' || d end v
    from (select raw, regexp_replace(raw, '\D', '', 'g') d from (select substring(coalesce(p, '') from '\+?\d[\d\s()\-]{7,}\d') raw) a) b) c where v is not null $$;

create function app_private.cp_contact_json(c app_private.cp_contacts) returns jsonb language sql stable set search_path to '' as $$
  select jsonb_build_object('id', c.id, 'kind', c.kind, 'value', c.value, 'who', c.who, 'source', c.source, 'at', c.at) $$;

-- что уже известно про контрагента, но в карточку ещё не сохранено: один-эс, переписка почты фирмы, карточка физлица
create function app_private.cp_contact_hints(p_cp bigint) returns jsonb language sql stable security definer set search_path to '' as $$
  with pa as (select 'Справочник.Контрагенты:' || code_1c ref, code_1c from public.onec_partners where counterparty_id = p_cp),
  raw as (
    select 'email' kind, lower(btrim(e.email)) value, '' who, 'onec' src, null::timestamptz at from app_private.recon_cp_email e join pa on pa.code_1c = e.partner_1c
    union all select 'email', lower(btrim(r.data ->> 'Представление')), '', 'onec', null from public.onec_raw r join pa on r.data ->> 'Объект' = pa.ref
      where r.meta = 'РегистрСведений.КонтактнаяИнформация' and not coalesce(r.removed, false) and r.data ->> 'Тип' like '%:АдресЭлектроннойПочты'
    union all select 'phone', f.value, f.who, 'onec', null from public.onec_raw r join pa on r.data ->> 'Объект' = pa.ref cross join lateral app_private.cp_phone(r.data ->> 'Представление') f
      where r.meta = 'РегистрСведений.КонтактнаяИнформация' and not coalesce(r.removed, false) and r.data ->> 'Тип' like '%:Телефон'
    union all select 'email', m.from_addr, m.from_name, 'mail', m.at from app_private.mail_msgs m where m.counterparty_id = p_cp and not m.is_out and not m.bulk and not m.auto and not m.forged
    union all select 'email', lower(t.a), '', 'mail', m.at from app_private.mail_msgs m cross join lateral unnest(m.to_addrs) t(a) where m.counterparty_id = p_cp and m.is_out
    union all select k.kind, k.value, '', 'person', null from public.counterparties c join public.person_contacts k on k.person_id = c.person_id where c.id = p_cp),
  one as (select distinct on (kind, value) kind, value, who, src, max(at) over (partition by kind, value) at from raw
    where value ~ case kind when 'email' then '^[^@\s<>,;"]+@[^@\s<>,;"]+\.[^@\s<>,;"]+$' else '^\+\d{10,15}$' end
      and value <> coalesce((select lower(mail_user) from app_private.mail_settings), '')
      and not exists (select 1 from app_private.cp_contacts c where c.counterparty_id = p_cp and c.kind = raw.kind and c.value = raw.value)
    order by kind, value, (src = 'mail') desc, at desc nulls last, who desc)
  select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'value', value, 'who', who, 'src', src, 'at', at) order by kind, at desc nulls last, value), '[]') from (select * from one order by at desc nulls last limit 12) z $$;

create function app_private.cp_act_send_json(s app_private.cp_act_sends) returns jsonb language sql stable set search_path to '' as $$
  select jsonb_build_object('id', s.id, 'at', s.at, 'to', s.to_addr, 'code', s.code,
    'status', case when s.status = 'sending' and s.at < now() - interval '3 minutes' then 'unknown' else s.status end,
    'by', (select coalesce(nullif(btrim(u.full_name), ''), 'Владелец') from public.app_users u where u.user_id = s.by_user)) $$;

-- контакты, подсказки, акты один-эс этого контрагента и что из них уже отправлено с сайта
create function public.cp_mail_card(p jsonb) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_cp bigint := (p ->> 'cp')::bigint; cps text[];
begin
  perform app_private.mail_me();
  if not exists (select 1 from public.counterparties where id = v_cp) then return null; end if;
  select coalesce(array_agg(code_1c), '{}') into cps from public.onec_partners where counterparty_id = v_cp;
  return jsonb_build_object('cp', v_cp, 'in_1c', cardinality(cps) > 0, 'at_1c', app_private.onec_loaded_at(),
    'contacts', (select coalesce(jsonb_agg(app_private.cp_contact_json(c) order by c.kind, c.at desc), '[]') from app_private.cp_contacts c where c.counterparty_id = v_cp),
    'hints', app_private.cp_contact_hints(v_cp),
    'acts', (select coalesce(jsonb_agg((a - 'comment') || jsonb_build_object('later', l.n, 'bal', l.bal,
          'sends', (select coalesce(jsonb_agg(app_private.cp_act_send_json(s) order by s.id desc), '[]') from app_private.cp_act_sends s where s.counterparty_id = v_cp and s.act_id = a ->> 'id')) order by o), '[]')
      from jsonb_array_elements(app_private.settle_acts(cps)) with ordinality x(a, o)
      -- сколько документов прошло после даты акта и какой долг сейчас: чтобы не послать устаревший
      cross join lateral (select count(distinct m.doc) filter (where m.at >= (((a ->> 'to')::date + 1)::timestamp at time zone 'Europe/Kyiv')) n, coalesce(sum(m.amt), 0) bal
        from app_private.settle_mov m join public.onec_contracts c on c.code_1c = m.contract join public.onec_raw r on r.meta = 'Документ.АктСверкиВзаиморасчетов' and r.id = a ->> 'id'
        where c.partner_1c = any (cps) and (c.code_1c = a ->> 'contract' or a ->> 'contract' is null and c.org_1c = split_part(r.data ->> 'Организация', ':', 2))) l));
end $$;

create function public.cp_contact_save(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_kind text; v text := btrim(coalesce(p ->> 'value', '')); w text := left(btrim(coalesce(p ->> 'who', '')), 120); c app_private.cp_contacts;
begin
  perform app_private.mail_me();
  if v like '%@%' then v_kind := 'email'; v := lower(v); if v !~ '^[a-z0-9.!#$%&''*+/=?^_`{|}~-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$' then raise exception 'bad_email' using errcode = '22023'; end if;
  else v_kind := 'phone'; select f.value, coalesce(nullif(w, ''), left(f.who, 120)) into v, w from app_private.cp_phone(v) f; if v is null then raise exception 'bad_phone' using errcode = '22023'; end if; end if;
  insert into app_private.cp_contacts as k (counterparty_id, kind, value, who, source, by_user) values ((p ->> 'cp')::bigint, v_kind, v, w, left(coalesce(p ->> 'source', ''), 60), auth.uid())
  on conflict (counterparty_id, kind, value) do update set who = coalesce(nullif(excluded.who, ''), k.who) returning * into c;
  return app_private.cp_contact_json(c);
end $$;

create function public.cp_contact_del(p jsonb) returns boolean language plpgsql security definer set search_path to '' as $$
begin perform app_private.mail_me(); delete from app_private.cp_contacts where id = (p ->> 'id')::bigint; return found; end $$;

create function app_private.cp_act_rows(p jsonb) returns jsonb language sql immutable set search_path to '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('at', left(e ->> 'Дата', 10), 'name', coalesce(e ->> 'Представление', ''), 'd', coalesce((e ->> 'Дебет')::numeric, 0), 'c', coalesce((e ->> 'Кредит')::numeric, 0))
    order by coalesce((e ->> 'НомерСтроки')::int, o::int), o), '[]') from jsonb_array_elements(case when jsonb_typeof(p) = 'array' then p else '[]' end) with ordinality x(e, o) $$;
-- документ для файла: строки обеих сторон из один-эс, как в печатной форме. Внутренний комментарий один-эс контрагенту не уходит.
create function app_private.cp_act_json(p_cp bigint, p_act text) returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('id', a.id, 'no', coalesce(a.data ->> 'Номер', ''), 'from', left(a.data ->> 'ДатаНачала', 10), 'to', left(a.data ->> 'ДатаОкончания', 10),
    'org', btrim(coalesce(nullif(b.name, ''), nullif(o.our_name, ''), o.name, app_private.onec_ref_name(a.data ->> 'Организация'), '')), 'org_code', case when b.tax_id ~ '^\d{8}$' and b.tax_id !~ '^0+$' then b.tax_id end,
    'cp', btrim(coalesce(nullif(pa.full_name, ''), pa.name, '')), 'cp_code', case when pa.edrpou ~ '^\d{8}$' and pa.edrpou !~ '^0+$' then pa.edrpou end,
    'contract', app_private.onec_ref_name(a.data ->> 'ДоговорКонтрагента'), 'start', coalesce((a.data ->> 'ОстатокНаНачало')::numeric, 0),
    'upr', coalesce((a.data ->> 'ПоДаннымУправленческогоУчета')::boolean, false), 'agreed', coalesce((a.data ->> 'СверкаСогласована')::boolean, false),
    'ours', app_private.cp_act_rows(a.data -> 'ТЧ.ПоДаннымОрганизации'), 'theirs', app_private.cp_act_rows(a.data -> 'ТЧ.ПоДаннымКонтрагента'))
  from public.onec_raw a join public.onec_partners pa on pa.code_1c = split_part(a.data ->> 'Контрагент', ':', 2)
  left join public.onec_orgs o on o.code_1c = split_part(a.data ->> 'Организация', ':', 2) left join public.bank_companies b on b.id = o.company_id
  where a.meta = 'Документ.АктСверкиВзаиморасчетов' and a.id = p_act and not coalesce(a.removed, false) and pa.counterparty_id = p_cp limit 1 $$;

create function public.cp_act_doc(p jsonb) returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin perform app_private.mail_me(); return app_private.cp_act_json((p ->> 'cp')::bigint, p ->> 'act'); end $$;

-- перед самой отправкой: строка «отправляется» и снимок акта. Тот же ключ второй раз письма не даёт.
create function public.cp_act_take(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare d jsonb; s app_private.cp_act_sends; v_to text := lower(btrim(coalesce(p ->> 'to', ''))); v_sub text := btrim(regexp_replace(coalesce(p ->> 'subject', ''), '\s+', ' ', 'g')); v_body text := btrim(coalesce(p ->> 'body', ''));
begin
  perform app_private.mail_me();
  if v_to !~ '^[a-z0-9.!#$%&''*+/=?^_`{|}~-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$' then raise exception 'bad_email' using errcode = '22023'; end if;
  if length(v_sub) not between 1 and 200 or length(v_body) not between 1 and 5000 then raise exception 'bad_text' using errcode = '22023'; end if;
  d := app_private.cp_act_json((p ->> 'cp')::bigint, p ->> 'act'); if d is null then raise exception 'no_act' using errcode = '22023'; end if;
  insert into app_private.cp_act_sends(key, counterparty_id, act_id, act_no, act_to, act_end, to_addr, subject, body, file_name, doc, by_user)
  values ((p ->> 'key')::uuid, (p ->> 'cp')::bigint, d ->> 'id', d ->> 'no', (d ->> 'to')::date,
    (d ->> 'start')::numeric + (select coalesce(sum((e ->> 'd')::numeric - (e ->> 'c')::numeric), 0) from jsonb_array_elements(d -> 'ours') e), v_to, v_sub, v_body, left(coalesce(p ->> 'file', 'act.xlsx'), 200), d, auth.uid())
  on conflict (key) do nothing returning * into s;
  if s.id is null then select * into s from app_private.cp_act_sends where key = (p ->> 'key')::uuid; return app_private.cp_act_send_json(s) || '{"again": true}'; end if;
  return jsonb_build_object('id', s.id, 'key', s.key, 'to', s.to_addr, 'subject', s.subject, 'body', s.body, 'doc', s.doc);
end $$;

-- с какого ящика отправлять (служебный вызов функции act-mail)
create function public.act_mail_from() returns jsonb language sql stable security definer set search_path to '' as $$ select jsonb_build_object('user', mail_user) from app_private.mail_settings where id = 1 $$;

-- итог отправки пишет только сервер; адрес, на который акт ушёл, сам становится контактом контрагента
create function public.cp_act_done(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare s app_private.cp_act_sends;
begin
  update app_private.cp_act_sends set status = p ->> 'status', code = left(p ->> 'code', 60), message_id = left(p ->> 'message_id', 200), done_at = now() where id = (p ->> 'id')::bigint and status = 'sending' returning * into s;
  if s.id is null then return null; end if;
  if s.status = 'sent' then insert into app_private.cp_contacts(counterparty_id, kind, value, source, by_user) values (s.counterparty_id, 'email', s.to_addr, 'act', s.by_user) on conflict do nothing; end if;
  return app_private.cp_act_send_json(s);
end $$;

-- письмо в «Почте», которое ушло с сайта
create function app_private.mail_site(m app_private.mail_msgs) returns boolean language sql stable security definer set search_path to '' as $$
  select m.is_out and exists (select 1 from app_private.cp_act_sends s where s.status <> 'failed' and s.to_addr = any (select lower(x) from unnest(m.to_addrs) x) and s.subject = m.subject and m.at between s.at - interval '2 minutes' and s.at + interval '15 minutes') $$;

-- две правки живых функций: метка «с сайта» в строке письма; письмо с сохранённого адреса само относится к контрагенту (если адрес только у него)
do $m$
declare r record; src text; neu text;
begin
  for r in select * from (values
    ('app_private.mail_row(app_private.mail_msgs)', $a$'text', app_private.mail_snip(m.body),$a$, $b$'text', app_private.mail_snip(m.body), 'site', app_private.mail_site(m),$b$),
    ('app_private.mail_cp(text, text, boolean)', $a$if p_from = '' or p_bulk then return null; end if;$a$, $b$if p_from = '' or p_bulk then return null; end if;
  select min(k.counterparty_id), count(distinct k.counterparty_id) into c, n from app_private.cp_contacts k where k.kind = 'email' and k.value = lower(p_from); if n = 1 then return c; end if; c := null;$b$)) v(f, a, b) loop
    src := pg_get_functiondef(r.f::regprocedure); neu := replace(src, r.a, r.b);
    if neu = src or length(src) - length(replace(src, r.a, '')) <> length(r.a) then raise exception 'act_mail: в % нет места для правки', r.f; end if;
    execute neu;
  end loop;
end $m$;

do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app_private') and p.proname in ('onec_loaded_at', 'cp_phone', 'cp_contact_json', 'cp_contact_hints', 'cp_act_send_json', 'cp_mail_card', 'cp_contact_save', 'cp_contact_del', 'cp_act_json', 'cp_act_rows', 'cp_act_doc', 'cp_act_take', 'cp_act_done', 'mail_site', 'act_mail_from')
  loop execute format('revoke all on function %s from public, anon, authenticated', f); end loop; end $$;
grant execute on function public.cp_mail_card(jsonb), public.cp_contact_save(jsonb), public.cp_contact_del(jsonb), public.cp_act_doc(jsonb), public.cp_act_take(jsonb) to authenticated;
grant execute on function public.cp_act_done(jsonb), public.act_mail_from() to service_role;
