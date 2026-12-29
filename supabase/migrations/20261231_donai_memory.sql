-- DONAI-001, часть 2: память Donai. Разговор и короткие заметки человека живут на сервере и открываются на любом его устройстве.
-- Видит, правит и удаляет их только он сам: таблицы закрыты, вход один, функция donai_mem, и она знает только auth.uid().
-- Ни владелец, ни директор, ни администратор чужой разговор через сайт не прочтут. Права людей не меняются.
-- Ответ помнит, какие права были у человека в ту минуту: если какое-то право забрали, такой ответ больше не показывается и в модель не уходит.
-- Откат: supabase/ops/donai_memory/rollback.sql.
begin;

create table if not exists app_private.donai_msgs (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.app_users(user_id) on delete cascade,
  conv int not null,
  role text not null check (role in ('user', 'assistant')),
  body text not null check (length(body) between 1 and 8000),
  extra jsonb not null default '{}'::jsonb,
  rights text[],
  at timestamptz not null default now());
create index if not exists donai_msgs_own on app_private.donai_msgs (user_id, conv, id);
create table if not exists app_private.donai_notes (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.app_users(user_id) on delete cascade,
  body text not null check (length(body) between 1 and 300),
  by_donai boolean not null default false,
  rights text[],
  at timestamptz not null default now(),
  edited_at timestamptz);
create index if not exists donai_notes_own on app_private.donai_notes (user_id, id);
create table if not exists app_private.donai_conv (user_id uuid primary key references public.app_users(user_id) on delete cascade, conv int not null);
alter table app_private.donai_msgs enable row level security;
alter table app_private.donai_notes enable row level security;
alter table app_private.donai_conv enable row level security;
revoke all on app_private.donai_msgs, app_private.donai_notes, app_private.donai_conv from public, anon, authenticated;
comment on table app_private.donai_msgs is 'Разговор человека с Donai. rights: права человека в момент ответа; пусто — вопрос или ответ из справочника. Хранится год.';
comment on table app_private.donai_notes is 'Короткие заметки «Что помню»: правит и удаляет сам человек.';

-- Что человеку открыто сейчас. Владельцу всё: одна метка «*».
create or replace function app_private.donai_rights() returns text[] language sql stable security definer set search_path to '' as $$
  select case when u.role = 'owner' then array['*'] else coalesce((
    select array_agg(x order by x) from (
      select 'a:' || a.area x from public.user_access a where a.user_id = u.user_id and (a.can_view or a.can_edit)
      union select 's:' || s.kind || ':' || s.ref from public.user_scope s where s.user_id = u.user_id
      union select 'f:cost' where app_private.see_cost() union select 'f:iban' where app_private.see_iban()
      union select 'f:director' where u.is_director) z), '{}') end
  from public.app_users u where u.user_id = auth.uid() $$;
-- Всё ли, что было открыто тогда, открыто и сейчас. Прав прибавилось — старые ответы остаются.
create or replace function app_private.donai_open(p_then text[], p_now text[]) returns boolean language sql immutable set search_path to '' as $$
  select p_then is null or '*' = any (p_now) or not exists (
    select 1 from unnest(p_then) t where not (t = any (p_now) or (t like 's:%' and (split_part(t, ':', 1) || ':' || split_part(t, ':', 2) || ':*') = any (p_now)))) $$;
-- Номера карт и счетов в памяти не держим: остаются последние четыре цифры.
create or replace function app_private.donai_clean(p text, n int) returns text language sql immutable set search_path to '' as $$
  select left(btrim(regexp_replace(regexp_replace(coalesce(p, ''), '\mUA[ ]?(?:\d[ ]?){23}((?:\d[ ]?){4})(?!\d)', 'UA••••\1', 'gi'), '(?<!\d)(?:\d{9,15}|\d{4}([ -])\d{4}\1\d{4}\1)(\d{4})(?!\d)', '••••\2', 'g')), n) $$;
create or replace function app_private.donai_words(p text) returns text[] language sql immutable set search_path to '' as $$
  select coalesce(array_agg(distinct left(w, greatest(4, length(w) - 2))), '{}') from regexp_split_to_table(lower(left(coalesce(p, ''), 600)), '[^[:alnum:]]+') w
  where length(w) >= 4 and w not in ('сколько','какой','какая','какие','какое','когда','можно','нужно','покажи','скажи','этот','этого','была','было','были','есть','почему','чтобы','меня','тебя','такой','такое','скільки','який','яка','коли','можна','треба','чому','щоб','what','when','which','show','have','that','this','with','проверка') $$;
revoke all on function app_private.donai_rights(), app_private.donai_open(text[], text[]), app_private.donai_clean(text, int), app_private.donai_words(text) from public, anon, authenticated;

create or replace function public.donai_mem(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  me uuid := auth.uid(); op text := p ->> 'op'; now_r text[]; c int; x jsonb; r jsonb := '[]'; v_id bigint; v text; w text[]; n int;
begin
  perform app_private.sec_gate();
  if me is null or not app_private.me_active() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  now_r := app_private.donai_rights();
  select d.conv into c from app_private.donai_conv d where d.user_id = me;
  if c is null then c := coalesce((select max(m.conv) from app_private.donai_msgs m where m.user_id = me), 1); end if;

  if op = 'load' then
    return jsonb_build_object('conv', c, 'msgs', coalesce((select jsonb_agg(z.j order by z.id) from (
        select m.id, jsonb_build_object('id', m.id, 'role', m.role, 'at', m.at) || case when app_private.donai_open(m.rights, now_r) then jsonb_build_object('text', m.body) || m.extra else jsonb_build_object('text', '', 'hid', true) end j
        from app_private.donai_msgs m where m.user_id = me and m.conv = c order by m.id desc limit 60) z), '[]'),
      'notes', (select count(*) from app_private.donai_notes t where t.user_id = me),
      'convs', (select count(distinct m.conv) from app_private.donai_msgs m where m.user_id = me));

  elsif op = 'say' then
    -- conv: разговор, который открыт у человека; другое устройство могло уже начать новый
    if (p ->> 'conv') ~ '^\d{1,6}$' and exists (select 1 from app_private.donai_msgs m where m.user_id = me and m.conv = (p ->> 'conv')::int) then c := (p ->> 'conv')::int; end if;
    if jsonb_typeof(p -> 'msgs') is distinct from 'array' or jsonb_array_length(p -> 'msgs') > 40 then raise exception using errcode = '22023', message = 'bad'; end if;
    if (select count(*) from app_private.donai_msgs m where m.user_id = me and m.at > now() - interval '1 day') > 2000 then raise exception using errcode = '54000', message = 'too_many'; end if;
    -- перенос разговора из браузера: только пока на сервере пусто
    if coalesce((p ->> 'first')::boolean, false) then
      perform pg_advisory_xact_lock(hashtextextended('donai:' || me, 0));
      if exists (select 1 from app_private.donai_msgs m where m.user_id = me) then return jsonb_build_object('conv', c, 'ids', '[]'::jsonb, 'had', true); end if;
    end if;
    for x in select e from jsonb_array_elements(p -> 'msgs') e loop
      v := app_private.donai_clean(x ->> 'text', 8000);
      continue when v = '' or x ->> 'role' not in ('user', 'assistant');
      insert into app_private.donai_msgs(user_id, conv, role, body, extra, rights) values (me, c, x ->> 'role', v,
        jsonb_strip_nulls(jsonb_build_object(
          'go', case when jsonb_typeof(x -> 'go') = 'array' and length((x -> 'go')::text) < 600 then x -> 'go' end,
          'about', nullif(app_private.donai_clean(x ->> 'about', 200), ''), 'lead', nullif(app_private.donai_clean(x ->> 'lead', 600), ''),
          'wd', case when x ->> 'wd' ~ '^\d{4}-\d\d-\d\d$' then x ->> 'wd' end, 'pics', case when x ->> 'pics' ~ '^[1-4]$' then (x ->> 'pics')::int end)),
        case when x ->> 'role' = 'assistant' and not coalesce((x ->> 'map')::boolean, false) then now_r end) returning id into v_id;
      r := r || to_jsonb(v_id);
    end loop;
    insert into app_private.donai_conv values (me, c) on conflict (user_id) do nothing;
    delete from app_private.donai_msgs m where m.user_id = me and m.at < now() - interval '1 year';
    return jsonb_build_object('conv', c, 'ids', r);

  elsif op = 'new' then
    c := coalesce((select max(m.conv) from app_private.donai_msgs m where m.user_id = me), 0) + 1;
    insert into app_private.donai_conv as d values (me, c) on conflict (user_id) do update set conv = excluded.conv;
    return jsonb_build_object('conv', c);

  elsif op = 'convs' then
    return jsonb_build_object('conv', c, 'rows', coalesce((select jsonb_agg(to_jsonb(z) order by z.at desc) from (
      select m.conv, max(m.at) at, count(*) n, left((array_agg(m.body order by m.id) filter (where m.role = 'user'))[1], 90) title
      from app_private.donai_msgs m where m.user_id = me group by m.conv order by max(m.id) desc limit 40) z), '[]'));

  elsif op = 'open' then
    if not exists (select 1 from app_private.donai_msgs m where m.user_id = me and m.conv = (p ->> 'conv')::int) then raise exception using errcode = 'P0002', message = 'not_found'; end if;
    insert into app_private.donai_conv as d values (me, (p ->> 'conv')::int) on conflict (user_id) do update set conv = excluded.conv;
    return jsonb_build_object('conv', (p ->> 'conv')::int);

  elsif op = 'forget' then
    if coalesce((p ->> 'all')::boolean, false) then
      delete from app_private.donai_msgs m where m.user_id = me; get diagnostics n = row_count;
      delete from app_private.donai_conv d where d.user_id = me;
    else
      delete from app_private.donai_msgs m where m.user_id = me and m.conv = (p ->> 'conv')::int; get diagnostics n = row_count;
      delete from app_private.donai_conv d where d.user_id = me and d.conv = (p ->> 'conv')::int;
    end if;
    return jsonb_build_object('deleted', n);

  elsif op = 'notes' then
    return jsonb_build_object('rows', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'at', coalesce(t.edited_at, t.at), 'donai', t.by_donai)
      || case when app_private.donai_open(t.rights, now_r) then jsonb_build_object('text', t.body) else jsonb_build_object('text', '', 'hid', true) end order by t.id) from app_private.donai_notes t where t.user_id = me), '[]'));

  elsif op = 'note_save' then
    v := app_private.donai_clean(regexp_replace(coalesce(p ->> 'text', ''), '\s+', ' ', 'g'), 300);
    if v = '' then raise exception using errcode = '22023', message = 'empty'; end if;
    if p ->> 'id' is not null then
      -- правит человек: заметка становится его словами
      update app_private.donai_notes t set body = v, edited_at = now(), by_donai = coalesce((p ->> 'donai')::boolean, false), rights = case when coalesce((p ->> 'donai')::boolean, false) then now_r end
        where t.user_id = me and t.id = (p ->> 'id')::bigint and app_private.donai_open(t.rights, now_r) returning t.id into v_id;
      if v_id is null then raise exception using errcode = 'P0002', message = 'not_found'; end if;
    else
      select t.id into v_id from app_private.donai_notes t where t.user_id = me and lower(t.body) = lower(v) limit 1;
      if v_id is null then
        if (select count(*) from app_private.donai_notes t where t.user_id = me) >= 50 then raise exception using errcode = '54000', message = 'notes_full'; end if;
        insert into app_private.donai_notes(user_id, body, by_donai, rights) values (me, v, coalesce((p ->> 'donai')::boolean, false), case when coalesce((p ->> 'donai')::boolean, false) then now_r end) returning id into v_id;
      end if;
    end if;
    return jsonb_build_object('id', v_id, 'text', v);

  elsif op = 'note_del' then
    delete from app_private.donai_notes t where t.user_id = me and t.id = (p ->> 'id')::bigint; get diagnostics n = row_count;
    return jsonb_build_object('deleted', n);

  -- То, что уходит в модель вместе с вопросом: последние сообщения, заметки и до трёх старых мест по словам вопроса. Закрытое не уходит.
  elsif op = 'ctx' then
    if (p ->> 'conv') ~ '^\d{1,6}$' and exists (select 1 from app_private.donai_msgs m where m.user_id = me and m.conv = (p ->> 'conv')::int) then c := (p ->> 'conv')::int; end if;
    w := app_private.donai_words(p ->> 'q');
    return (with last as (select m.id, m.role, m.body, m.extra, m.at, app_private.donai_open(m.rights, now_r) ok from app_private.donai_msgs m where m.user_id = me and m.conv = c order by m.id desc limit 12),
      old as (select m.id, m.role, m.body, m.at, (select count(*) from unnest(w) y where position(y in lower(m.body)) > 0) hit from app_private.donai_msgs m
        where m.user_id = me and not exists (select 1 from last l where l.id = m.id) and app_private.donai_open(m.rights, now_r) and cardinality(w) > 0)
      select jsonb_build_object('conv', c,
        'msgs', coalesce((select jsonb_agg(jsonb_build_object('role', l.role, 'at', l.at, 'text', case when l.ok then left(l.body, 1500) end, 'lead', l.extra ->> 'lead') order by l.id) from last l), '[]'),
        'old', coalesce((select jsonb_agg(jsonb_build_object('role', o.role, 'at', o.at, 'text', left(o.body, 300)) order by o.id) from (select * from old where hit >= least(2, cardinality(w)) order by hit desc, id desc limit 3) o), '[]'),
        'more', (select count(*) from old),
        'notes', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'text', t.body) order by t.id) from app_private.donai_notes t where t.user_id = me and app_private.donai_open(t.rights, now_r)), '[]')));

  elsif op = 'recall' then
    w := app_private.donai_words(p ->> 'q');
    return (with mine as (select m.id, m.role, m.at, m.body, (select count(*) from unnest(w) y where position(y in lower(m.body)) > 0) hit from app_private.donai_msgs m
        where m.user_id = me and app_private.donai_open(m.rights, now_r)
          and (p ->> 'from' is null or m.at >= ((p ->> 'from')::date)::timestamp at time zone 'Europe/Kyiv') and (p ->> 'to' is null or m.at < ((p ->> 'to')::date + 1)::timestamp at time zone 'Europe/Kyiv')),
      best as (select * from mine where cardinality(w) = 0 or hit > 0 order by hit desc, id desc limit 12)
      select jsonb_build_object('rows', coalesce((select jsonb_agg(jsonb_build_object('role', b.role, 'at', b.at, 'text', left(b.body, 700)) order by b.id) from best b), '[]'),
        'hidden', (select count(*) from app_private.donai_msgs m where m.user_id = me and not app_private.donai_open(m.rights, now_r))));
  end if;
  raise exception using errcode = '22023', message = 'bad';
end $$;
comment on function public.donai_mem(jsonb) is 'Память Donai: только своя, всегда по auth.uid(). Чужой номер разговора или заметки не находится.';
revoke all on function public.donai_mem(jsonb) from public, anon;
grant execute on function public.donai_mem(jsonb) to authenticated;
commit;
