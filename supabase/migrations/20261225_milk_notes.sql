-- Замечания заводу: письмо о расхождениях «Молока» (таблица или сайт) с один-эс. Просьба Оли 24.12.2026. НЕ перенесено в рабочую базу.
-- Ставить после 20261224_milk_sync.sql и 20261224_morning_digest.sql: письма уходят тем же отправителем и из той же очереди, что утренняя сводка.
-- После установки ничего не рассылается: enabled = false, адреса завода нет. Адрес вписывает владелец на сайте, в репозитории его нет.
-- Об одном расхождении пишем один раз; если цифры изменились и всё ещё не сходятся — ещё раз. Данные не исправляются: только замечание.
-- Откат: supabase/ops/milk_notes/rollback.sql

do $$ begin
  if to_regprocedure('app_private.milk_sync_health()') is null or to_regclass('app_private.digest_outbox') is null then raise exception 'Сначала 20261224_milk_sync.sql и 20261224_morning_digest.sql'; end if;
end $$;

create table if not exists app_private.milk_note_settings (
  id int primary key default 1 check (id = 1),
  enabled boolean not null default false,
  mail_to text, from_day date,                       -- кому и с какого дня поставки считать
  kinds text[] not null default '{вес,цена}',        -- что писать; можно добавить «нет в один-эс», «нет в таблице», «неполные данные»
  wait_hours int not null default 12 check (wait_hours between 0 and 72),   -- дать людям время дописать накладную
  last_err text, updated_by uuid, updated_at timestamptz
);
insert into app_private.milk_note_settings default values on conflict do nothing;

alter table app_private.digest_outbox add column if not exists kind text not null default 'digest';
alter table app_private.digest_outbox alter column user_id drop not null;
alter table app_private.digest_outbox drop constraint if exists digest_outbox_kind;
alter table app_private.digest_outbox add constraint digest_outbox_kind check (kind = 'digest' and user_id is not null or kind = 'milk' and user_id is null);
create unique index if not exists digest_outbox_milk_day on app_private.digest_outbox(day) where kind = 'milk';   -- не больше одного письма в день

create table if not exists app_private.milk_note_item (   -- о чём уже написано; самих цифр здесь нет
  outbox_id bigint not null references app_private.digest_outbox(id) on delete cascade,
  key text not null, sig text not null, primary key (outbox_id, key)
);
create index if not exists milk_note_item_key on app_private.milk_note_item(key, sig);
alter table app_private.milk_note_settings enable row level security;
alter table app_private.milk_note_item enable row level security;
revoke all on app_private.milk_note_settings, app_private.milk_note_item from public, anon, authenticated;

create or replace function app_private.milk_note_on() returns boolean language sql stable security definer set search_path to '' as $$
  select enabled and mail_to is not null from app_private.milk_note_settings where id = 1 $$;

-- Новые расхождения, о которых ещё не писали
create or replace function app_private.milk_note_rows(p_now timestamptz default now()) returns setof app_private.milk_check language sql stable security definer set search_path to '' as $$
  select k.* from app_private.milk_check k, app_private.milk_note_settings s
   where s.id = 1 and k.status = 'open' and k.kind = any (s.kinds) and k.day >= coalesce(s.from_day, (p_now at time zone 'Europe/Kyiv')::date)
     and k.updated_at <= p_now - make_interval(hours => s.wait_hours)
     and not exists (select 1 from app_private.milk_note_item i join app_private.digest_outbox o on o.id = i.outbox_id
                      where i.key = k.key and i.sig = k.sig and o.status in ('sending', 'sent', 'delivered', 'unknown')) $$;

-- Почему писать рано: по старой копии таблицы или без свежих документов один-эс замечание может быть ложным (null — можно)
create or replace function app_private.milk_note_hold() returns text language sql stable security definer set search_path to '' as $$
  select case when s.id is null or s.ran_at < now() - interval '2 hours' or s.skipped then 'check_old'
              when s.onec_last_at is null or s.onec_last_at < now() - interval '2 days' then 'onec_old'
              when not coalesce((app_private.milk_sync_health()->>'fresh')::boolean, false) then 'sheet_old' end
    from (select 1) z left join app_private.milk_check_state s on s.id = 1 $$;

create or replace function app_private.milk_note_num(v numeric, d int default 2) returns text language sql immutable set search_path to '' as $$
  select replace(replace(to_char(v, case d when 0 then 'FM999G999G999G990' when 1 then 'FM999G999G999G990D0' else 'FM999G999G999G990D00' end), ',', E'\u00a0'), '.', ',') $$;

-- Письмо обычным текстом, по-украински: одна строка на поставщика, вес — по каждой поставке
create or replace function app_private.milk_note_mail(p_now timestamptz default now()) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare r record; t text := ''; i int := 0; n int := 0; d1 date; d2 date; src text; v_cap int := 60;
begin
  for r in
    select 0 o, k.partner_name p, k.kind, k.t_src, min(k.day) a, max(k.day) b, count(*)::int c, sum(k.t_kg) tk, sum(k.c_kg) ck, sum(k.t_sum) ts, sum(k.c_sum) cs, null::text docs
      from app_private.milk_note_rows(p_now) k where k.kind = 'цена' group by 2, 3, 4
    union all
    select 1, k.partner_name, k.kind, k.t_src, k.day, k.day, 1, k.t_kg, k.c_kg, k.t_sum, k.c_sum, nullif(k.docs, '') from app_private.milk_note_rows(p_now) k where k.kind <> 'цена'
    order by 1, 2, 5
  loop
    i := i + 1; n := n + r.c; d1 := least(d1, r.a); d2 := greatest(d2, r.b); continue when i > v_cap;
    src := case when r.t_src = 'сайт' then 'на сайті' when r.t_src like '%+%' then 'у таблиці та на сайті' else 'у таблиці' end;
    t := t || i || '. ' || regexp_replace(r.p, '[[:cntrl:]]+', ' ', 'g') || ', ' || case when r.a = r.b then to_char(r.a, 'DD.MM') else to_char(r.a, 'DD.MM') || '–' || to_char(r.b, 'DD.MM') || ', поставок: ' || r.c end || '. '
      || case r.kind
        when 'цена' then case when round(r.ts / nullif(r.tk, 0), 2) is distinct from round(r.cs / nullif(r.ck, 0), 2) then 'Ціна за кг' || case when r.c > 1 then ' у середньому' else '' end || ': ' || src || ' ' || coalesce(app_private.milk_note_num(r.ts / nullif(r.tk, 0)), '—') || ' ₴, в 1С ' || coalesce(app_private.milk_note_num(r.cs / nullif(r.ck, 0)), '—') || ' ₴. ' else '' end
          || 'Сума: ' || src || ' ' || app_private.milk_note_num(r.ts) || ' ₴, в 1С ' || app_private.milk_note_num(r.cs) || ' ₴, різниця ' || app_private.milk_note_num(abs(r.cs - r.ts)) || ' ₴.'
        when 'вес' then 'Вага: ' || src || ' ' || app_private.milk_note_num(r.tk, 1) || ' кг, в 1С ' || app_private.milk_note_num(r.ck, 1) || ' кг.'
        when 'нет в один-эс' then 'В 1С немає документа, ' || src || ' ' || app_private.milk_note_num(r.tk, 1) || ' кг.'
        when 'неполные данные' then 'Не заповнена вага або сума.'
        else 'В 1С ' || app_private.milk_note_num(r.ck, 1) || ' кг, у таблиці немає.' end
      || case when r.docs is not null then ' Документ 1С: ' || r.docs || '.' else '' end || E'\n';
  end loop;
  if n = 0 then return null; end if;
  if i > v_cap then t := t || 'І ще рядків: ' || (i - v_cap) || E'.\n'; end if;
  return jsonb_build_object('n', n, 'subject', 'Молоко: таблиця і 1С не збігаються, ' || case when d1 = d2 then to_char(d1, 'DD.MM.YYYY') else to_char(d1, 'DD.MM') || '–' || to_char(d2, 'DD.MM.YYYY') end,
    'text', E'Доброго дня!\n\nУ таблиці «Молоко» і в 1С не збігаються дані. Перевірте, будь ласка, за договором або накладною і виправте там, де помилка.\n\n' || t
      || E'\nЗ повагою,\nТОВ Адонай\n\nЛист підготував ШІ-агент Claude');
end $$;

-- Утром, вместе с подготовкой сводки: одна строка в очередь, если есть о чём писать
create or replace function app_private.milk_note_prepare(p_now timestamptz default now()) returns int language plpgsql security definer set search_path to '' as $$
declare s app_private.digest_settings; tm time := (p_now at time zone 'Europe/Kyiv')::time; n int;
begin
  select * into s from app_private.digest_settings where id = 1;
  if not app_private.milk_note_on() or tm < s.send_from or tm >= s.send_to or app_private.milk_note_hold() is not null or not exists (select 1 from app_private.milk_note_rows(p_now)) then return 0; end if;
  with x as (insert into app_private.digest_outbox(kind, day, addr_hash, rights_hash, next_try_at)
    select 'milk', (p_now at time zone 'Europe/Kyiv')::date, md5(m.mail_to), '', p_now from app_private.milk_note_settings m where m.id = 1
    on conflict (day) where kind = 'milk' do nothing returning id)
  select count(app_private.digest_ev(id, 'queued')) into n from x;
  return n;
end $$;

-- Следующее письмо заводу: текст считается в момент отправки, поэтому исправленное за ночь в него не попадёт
create or replace function app_private.milk_note_next(p_now timestamptz default now()) returns jsonb language plpgsql security definer set search_path to '' as $$
declare s app_private.digest_settings; b app_private.digest_outbox; k date := (p_now at time zone 'Europe/Kyiv')::date; tm time := (p_now at time zone 'Europe/Kyiv')::time; m jsonb; why text; v_to text; n int;
begin
  select * into s from app_private.digest_settings where id = 1;
  with x as (update app_private.digest_outbox set status = case when tries > 0 then 'failed' else 'skipped' end, reason = 'too_late', updated_at = p_now
              where kind = 'milk' and status = 'queued' and (day < k or tm >= s.send_to) returning id)
  select count(app_private.digest_ev(id, 'stopped', 'too_late')) into n from x;
  if not app_private.milk_note_on() or tm < s.send_from or tm >= s.send_to
     or (select count(*) from app_private.digest_events e where e.ev = 'sending' and e.at >= k::timestamp at time zone 'Europe/Kyiv') >= s.daily_limit then return null; end if;
  select * into b from app_private.digest_outbox where kind = 'milk' and status = 'queued' and next_try_at <= p_now and day = k for update skip locked;
  if b.id is null then return null; end if;
  why := app_private.milk_note_hold();
  if why is not null then return null; end if;          -- подождём свежих данных до конца окна
  delete from app_private.milk_note_item where outbox_id = b.id;
  m := app_private.milk_note_mail(p_now);
  if m is null then update app_private.digest_outbox set status = 'skipped', reason = 'empty', updated_at = p_now where id = b.id; perform app_private.digest_ev(b.id, 'skipped', 'empty'); return null; end if;
  insert into app_private.milk_note_item(outbox_id, key, sig) select b.id, r.key, r.sig from app_private.milk_note_rows(p_now) r;
  select mail_to into v_to from app_private.milk_note_settings where id = 1;
  update app_private.digest_outbox set status = 'sending', tries = tries + 1, lease_until = p_now + interval '10 minutes', addr_hash = md5(v_to), lang = 'uk', items = (m->>'n')::int, updated_at = p_now where id = b.id;
  insert into app_private.digest_events(outbox_id, at, ev) values (b.id, p_now, 'sending');
  return jsonb_build_object('id', b.id, 'key', 'milk-' || b.id, 'to', v_to, 'lang', 'uk', 'mail', m - 'n');
end $$;

-- Настройка: только владелец. state | save {to, from, enabled}
create or replace function app_private.milk_notes_fn(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare a text := coalesce(p->>'action', 'state'); s app_private.milk_note_settings; v_to text; v_from date; v_on boolean;
begin
  if not app_private.is_owner() then raise exception using errcode = '42501', message = 'owner_only'; end if;
  select * into s from app_private.milk_note_settings where id = 1 for update;
  if a = 'save' then
    v_to := lower(nullif(btrim(p->>'to'), '')); v_on := coalesce((p->>'enabled')::boolean, false); v_from := coalesce((p->>'from')::date, s.from_day, (now() at time zone 'Europe/Kyiv')::date);
    if v_to is not null and v_to !~ '^[a-z0-9._%+-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$' then raise exception using errcode = '22023', message = 'bad_mail'; end if;
    if v_on and v_to is null then raise exception using errcode = '22023', message = 'need_mail'; end if;
    update app_private.milk_note_settings set mail_to = v_to, from_day = v_from, enabled = v_on, last_err = null, updated_by = auth.uid(), updated_at = now() where id = 1 returning * into s;
    insert into public.audit_log(user_id, user_name, section, action, note)
      select auth.uid(), u.full_name, 'milk', case when v_on then 'milk_notes_on' else 'milk_notes_off' end, 'с ' || to_char(v_from, 'DD.MM.YYYY') from public.app_users u where u.user_id = auth.uid();
  elsif a <> 'state' then raise exception using errcode = '22023', message = 'bad_action'; end if;
  return jsonb_build_object('enabled', s.enabled, 'to', s.mail_to, 'from', coalesce(s.from_day, (now() at time zone 'Europe/Kyiv')::date), 'err', s.last_err,
    'ready', (select d.mail_user is not null and d.send_url is not null from app_private.digest_settings d where d.id = 1), 'hold', app_private.milk_note_hold(),
    'mail', app_private.milk_note_mail(),
    'sent', coalesce((select jsonb_agg(jsonb_build_object('day', o.day, 'status', o.status, 'n', o.items, 'at', coalesce(o.sent_at, o.updated_at)) order by o.day desc)
      from (select * from app_private.digest_outbox where kind = 'milk' and status not in ('skipped', 'queued') order by day desc limit 5) o), '[]'));
end $$;
create or replace function public.milk_notes(p jsonb default '{}') returns jsonb language sql security definer set search_path to '' as $$ select app_private.out_mask(app_private.milk_notes_fn(p)) $$;

-- Общий отправитель: те же функции, письмо заводу идёт первым, выключатели у сводки и у замечаний раздельные
do $do$
declare x record; d text; o text;
begin
  for x in select * from (values
    ('app_private.digest_next(timestamptz)', 'if not s.enabled then return null; end if;', 'if app_private.milk_note_on() then d := app_private.milk_note_next(p_now); if d is not null then return d; end if; end if;
  if not s.enabled then return null; end if;'),
    ('app_private.digest_next(timestamptz)', 'where status = ''queued'' and (day', 'where kind = ''digest'' and status = ''queued'' and (day'),
    ('app_private.digest_next(timestamptz)', 'where status = ''queued'' and next_try_at', 'where kind = ''digest'' and status = ''queued'' and next_try_at'),
    ('app_private.digest_prepare(timestamptz)', 'select * into s from app_private.digest_settings where id = 1;', 'perform app_private.milk_note_prepare(p_now);
  select * into s from app_private.digest_settings where id = 1;'),
    ('app_private.digest_tick()', 'if not s.enabled or', 'if not (s.enabled or app_private.milk_note_on()) or'),
    ('public.digest_send_open(text)', '''enabled'', enabled', '''enabled'', enabled or app_private.milk_note_on()'),
    ('app_private.digest_delivery(text,text,timestamptz)', 'if p_event = ''bounced'' then', 'if b.user_id is null then
    if p_event <> ''delivered'' then update app_private.milk_note_settings set enabled = false, last_err = p_event where id = 1; end if;
  elsif p_event = ''bounced'' then')) v(f, a, b)
  loop
    d := pg_get_functiondef(x.f::regprocedure); if position(x.b in d) > 0 then continue; end if;
    o := d; d := replace(d, x.a, x.b);
    if length(d) - length(o) <> length(x.b) - length(x.a) then raise exception 'milk_notes: изменилась %', x.f; end if;
    execute d;
  end loop;
end $do$;

do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('app_private', 'public') and p.proname like 'milk\_note%' loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f); end loop;
end $$;
grant execute on function public.milk_notes(jsonb) to authenticated;
