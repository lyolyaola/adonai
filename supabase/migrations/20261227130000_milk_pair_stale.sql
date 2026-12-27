-- MILK-SYNC-001, второе замечание Дота 27.12.2026: отметка «Одна поставка» устаревает, когда строку таблицы исправили.
-- Было: новую отметку поставить нельзя (pair_taken), старую снять нельзя (pair_gone), и её не видно.
-- Стало: отметка, которая уже ни одной строки не держит, уступает новой и уходит в историю; её видно и можно убрать.
-- Действующая отметка по-прежнему одна на накладную. Сама собой ни одна пара не объединяется. Зависит от 20261227100000_milk_pair.sql.

do $$ begin
  if to_regprocedure('app_private.milk_pair_set(jsonb)') is null then raise exception 'Сначала 20261227100000_milk_pair.sql'; end if;
end $$;
insert into app_private.fn_snapshot(tag, fn, def)
  select 'milk_pair_stale_20261227', f, pg_get_functiondef(f)
  from unnest(array['app_private.milk_pair_set(jsonb)', 'app_private.milk_sync_fn(jsonb)']::regprocedure[]) f
  on conflict (tag, fn) do nothing;

-- История: каждая снятая или заменённая отметка. why: undo — вернули на разбор, again — ответили иначе, stale — строка изменилась, отметили заново.
create table if not exists app_private.milk_pair_past (
  id bigint generated always as identity primary key, entry_id bigint not null references app_private.milk_entry(id), tab smallint not null, t_key text not null,
  verdict text not null, by_user uuid, at timestamptz not null, why text not null check (why in ('undo', 'again', 'stale')), ended_by uuid, ended_at timestamptz not null default now());
create index if not exists milk_pair_past_entry on app_private.milk_pair_past(entry_id);
alter table app_private.milk_pair_past enable row level security;
revoke all on app_private.milk_pair_past from public, anon, authenticated;

create or replace function app_private.milk_pair_set(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $f$
declare uid uuid := auth.uid(); v text := p ->> 'verdict'; k text := p ->> 'k'; e app_private.milk_entry; s record; q app_private.milk_pair; old int := 0;
begin
  if uid is null or not app_private.acc_view('milk.check') or not app_private.milk_can_edit() then raise exception 'not_allowed' using errcode = '42501'; end if;
  if v is null or v not in ('same', 'other', 'undo') or k is null then raise exception 'milk_invalid'; end if;
  perform pg_advisory_xact_lock(hashtextextended('milk.overlap', 0));
  select * into e from app_private.milk_entry where id = (p ->> 'entry')::bigint and void_at is null;
  if not found or e.tab > 3 then raise exception 'pair_gone'; end if;
  -- строка таблицы должна быть той, которую человек видел, и того же поставщика
  select x.rn, x.day, x.kg into s from app_private.milk_sync_side('t', e.day - 2) x join app_private.milk_source m on m.tab = x.tab and m.rn = x.rn
    join app_private.milk_sync_side('e', e.day) y on y.tab = e.tab and y.rn = e.id and y.who = x.who
    where x.tab = e.tab and x.day <= e.day + 2 and app_private.milk_pair_key(x.tab, x.day, m.cells) = k order by x.rn limit 1;
  if not found and v <> 'undo' then raise exception 'pair_gone'; end if;
  select * into q from app_private.milk_pair where entry_id = e.id and t_key = k;
  if v = 'undo' then
    if q.entry_id is null then raise exception 'pair_gone'; end if;   -- снять можно и ту отметку, чьей строки уже нет
    with g as (delete from app_private.milk_pair where entry_id = e.id and t_key = k returning *)
      insert into app_private.milk_pair_past(entry_id, tab, t_key, verdict, by_user, at, why, ended_by) select g.entry_id, g.tab, g.t_key, g.verdict, g.by_user, g.at, 'undo', uid from g;
  else
    if q.verdict = v then return jsonb_build_object('ok', true); end if;   -- нажали второй раз
    if q.verdict <> v and q.by_user is distinct from uid then raise exception 'pair_gone'; end if;   -- пока экран был открыт, ответил другой человек
    if exists (select 1 from app_private.milk_pair where entry_id = e.id and verdict = 'same' and t_key <> k) then
      perform app_private.milk_overlap_refresh();
      if not exists (select 1 from app_private.milk_overlap where tab = e.tab and entry_id = e.id and skip) then
        with g as (delete from app_private.milk_pair where entry_id = e.id and verdict = 'same' and t_key <> k returning *)
          insert into app_private.milk_pair_past(entry_id, tab, t_key, verdict, by_user, at, why, ended_by) select g.entry_id, g.tab, g.t_key, g.verdict, g.by_user, g.at, 'stale', uid from g;
        get diagnostics old = row_count;
      elsif v = 'same' then raise exception 'pair_taken';
      end if;
    end if;
    if v = 'same' then
      -- одинаковых строк меньше, чем накладных, отмеченных на них: лишняя накладная осталась бы без строки
      if (select count(*) from app_private.milk_pair w join app_private.milk_entry z on z.id = w.entry_id and z.void_at is null where w.t_key = k and w.verdict = 'same' and w.entry_id <> e.id)
        >= (select count(*) from app_private.milk_source m where m.tab = e.tab and m.day = s.day and app_private.milk_pair_key(m.tab, m.day, m.cells) = k) then raise exception 'pair_taken'; end if;
    end if;
    if q.entry_id is not null then
      insert into app_private.milk_pair_past(entry_id, tab, t_key, verdict, by_user, at, why, ended_by) values (q.entry_id, q.tab, q.t_key, q.verdict, q.by_user, q.at, 'again', uid);
    end if;
    insert into app_private.milk_pair as w (entry_id, tab, t_key, verdict, by_user) values (e.id, e.tab, k, v, uid)
      on conflict (entry_id, t_key) do update set verdict = excluded.verdict, by_user = excluded.by_user, at = now();
  end if;
  insert into public.audit_log(user_id, user_name, section, action, note)
    select uid, u.full_name, 'milk', 'update', case v when 'same' then 'Одна поставка' when 'other' then 'Разные поставки' else 'Снова на разбор' end
      || ': ' || case when s.rn is null then 'исправленная строка таблицы «Молоко»' else 'строка ' || s.rn || ' таблицы «Молоко» за ' || to_char(s.day, 'DD.MM.YYYY') end || ' и ' || coalesce(e.doc, 'накладная сайта')
      || case when old > 0 then ', вместо отметки до правки строки' else '' end from public.app_users u where u.user_id = uid;
  perform app_private.milk_overlap_refresh();
  if e.tab = 0 then perform app_private.milk_check_refresh(); end if;
  return jsonb_build_object('ok', true);
end $f$;

-- В списке решённых видно и отметку, которая больше не действует (off): строку исправили, или одинаковых строк стало меньше.
do $do$
declare d text; o text; x record;
begin
  for x in select * from (values
    ('''verdict'', q.verdict, ''at'', q.at, ''who'', u.full_name, ''day'', s.day, ''rn'', s.rn,
          ''partner'', btrim(s.cells ->> t.who_col),', '''verdict'', q.verdict, ''at'', q.at, ''who'', u.full_name, ''day'', coalesce(s.day, e.day), ''rn'', s.rn,
          ''off'', q.verdict = ''same'' and not exists (select 1 from app_private.milk_overlap ov where ov.tab = q.tab and ov.entry_id = q.entry_id and ov.skip),
          ''partner'', btrim(coalesce(s.cells, e.cells) ->> t.who_col),'),
    ('app_private.milk_pair_key(m.tab, m.day, m.cells) = q.t_key order by m.rn limit 1) s on true
          left join public.app_users u on u.user_id = q.by_user order by q.at desc limit 100) z)', 'app_private.milk_pair_key(m.tab, m.day, m.cells) = q.t_key order by m.rn limit 1) s on true
          left join public.app_users u on u.user_id = q.by_user where s.rn is not null or q.verdict = ''same'' order by q.at desc limit 100) z)'),
    ('join lateral (select m.* from app_private.milk_source m where m.tab = q.tab and m.day between', 'left join lateral (select m.* from app_private.milk_source m where m.tab = q.tab and m.day between')) v(a, b)
  loop
    d := pg_get_functiondef('app_private.milk_sync_fn(jsonb)'::regprocedure);
    if position(x.b in d) > 0 then continue; end if;   -- повтор миграции
    o := d; d := replace(d, x.a, x.b);
    if (length(o) - length(replace(o, x.a, ''))) / length(x.a) <> 1 then raise exception 'milk_pair_stale: milk_sync_fn изменилась: %', left(x.a, 60); end if;
    execute d;
  end loop;
end $do$;

revoke all on function app_private.milk_pair_set(jsonb) from public, anon, authenticated;
notify pgrst, 'reload schema';
