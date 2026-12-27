-- MILK-SYNC-001, замечание Дота 27.12.2026: две разные поставки одного поставщика за день не должны сливаться в одну.
-- Было: строка таблицы и накладная сайта с тем же поставщиком и днём считались одной поставкой, строку таблицы молча пропускали.
-- Номера накладной в таблице «Молоко» нет, а вес, жир и сумма у двух рейсов бывают одинаковые, поэтому по цифрам решать нельзя.
-- Стало: одной поставкой пара становится, только когда это отметил человек. До отметки обе поставки посчитаны, а итог, сверка
-- и день прямо говорят, что возможен повтор. Права, источники, формулы и цены не меняются. Зависит от 20261224_milk_sync.sql.

do $$ begin
  if to_regprocedure('app_private.milk_overlap_refresh()') is null then raise exception 'Сначала 20261224_milk_sync.sql'; end if;
end $$;
insert into app_private.fn_snapshot(tag, fn, def)
  select 'milk_pair_20261227', f, pg_get_functiondef(f)
  from unnest(array['app_private.milk_overlap_refresh()', 'app_private.milk_sync_health()', 'app_private.milk_sync_fn(jsonb)', 'app_private.milk_check_refresh()', 'app_private.milk_register(jsonb)', 'app_private.milk_report_fn(jsonb)']::regprocedure[]) f
  on conflict (tag, fn) do nothing;

-- Решение человека. Накладная сайта — по своему постоянному номеру (правка накладной = аннулирование и новая), строка таблицы — по отпечатку
-- содержимого: номер строки меняется, когда в таблицу вставляют строки. Строку исправили — решение больше не действует, пара спросит снова.
create table if not exists app_private.milk_pair (
  entry_id bigint not null references app_private.milk_entry(id), tab smallint not null, t_key text not null,
  verdict text not null check (verdict in ('same', 'other')), by_user uuid, at timestamptz not null default now(), primary key (entry_id, t_key));
create unique index if not exists milk_pair_one on app_private.milk_pair(entry_id) where verdict = 'same';   -- накладная — это не больше одной строки таблицы
alter table app_private.milk_pair enable row level security;
revoke all on app_private.milk_pair from public, anon, authenticated;

create or replace function app_private.milk_pair_key(p_tab smallint, p_day date, p_cells jsonb) returns text language sql stable security definer set search_path to '' as $f$
  select md5(p_tab || '|' || p_day || '|' || app_private.milk_sync_key(p_cells, t.cols)) from app_private.milk_sync_tab t where t.tab = p_tab $f$;

-- milk_overlap: skip — человек отметил одну поставку, строку таблицы не считаем; не skip — возможный повтор, посчитаны обе.
create or replace function app_private.milk_overlap_refresh() returns void language plpgsql security definer set search_path to '' as $f$
declare d0 date; r record;
begin
  select min(day) - 2 into d0 from app_private.milk_entry where void_at is null and tab <= 3;
  if d0 is null then delete from app_private.milk_overlap where true; return; end if;
  perform pg_advisory_xact_lock(hashtextextended('milk.overlap', 0));
  delete from app_private.milk_overlap where true;
  -- отмечено человеком. Одинаковых строк в таблице может быть несколько: каждой накладной — своя
  insert into app_private.milk_overlap(tab, rn, entry_id, kind, skip)
  with s as (select z.*, row_number() over (partition by z.tab, z.key order by z.rn) k from (
         select x.*, app_private.milk_pair_key(x.tab, x.day, m.cells) key from app_private.milk_sync_side('t', d0) x join app_private.milk_source m on m.tab = x.tab and m.rn = x.rn) z),
       e as (select x.*, p.t_key key, row_number() over (partition by x.tab, p.t_key order by x.rn) k
         from app_private.milk_sync_side('e', d0) x join app_private.milk_pair p on p.entry_id = x.rn and p.tab = x.tab and p.verdict = 'same')
  select s.tab, s.rn, e.rn, case when s.day = e.day and coalesce(round(s.kg, 1), -1) = coalesce(round(e.kg, 1), -1) and abs(coalesce(s.sm, 0) - coalesce(e.sm, 0)) <= 1 then 'same' else 'diff' end, true
  from s join e using (tab, key, k);
  -- возможный повтор: тот же поставщик и день; или тот же вес через 1–2 дня, если в каждом из дней есть только одна сторона.
  -- Каждая строка и каждая накладная — в одной паре, сначала самые похожие. Ответили «разные» — предложим следующую похожую, если она есть.
  for r in
    with s as (select x.*, app_private.milk_pair_key(x.tab, x.day, m.cells) key from app_private.milk_sync_side('t', d0) x join app_private.milk_source m on m.tab = x.tab and m.rn = x.rn
                 where not exists (select 1 from app_private.milk_overlap o where o.tab = x.tab and o.rn = x.rn)),
         e as (select x.* from app_private.milk_sync_side('e', d0) x where not exists (select 1 from app_private.milk_overlap o where o.tab = x.tab and o.entry_id = x.rn))
    select s.tab, s.rn, e.rn entry_id, case when s.day <> e.day then 'date' when round(s.kg, 1) = round(e.kg, 1) and abs(coalesce(s.sm, 0) - coalesce(e.sm, 0)) <= 1 then 'same' else 'diff' end kind
    from s join e on e.tab = s.tab and e.who = s.who
    where not exists (select 1 from app_private.milk_pair p where p.entry_id = e.rn and p.t_key = s.key and p.verdict = 'other')
      and (e.day = s.day or round(e.kg, 1) = round(s.kg, 1) and abs(e.day - s.day) between 1 and 2
        and not exists (select 1 from app_private.milk_sync_side('e', d0) x where x.tab = s.tab and x.who = s.who and x.day = s.day)
        and not exists (select 1 from app_private.milk_sync_side('t', d0) x where x.tab = s.tab and x.who = s.who and x.day = e.day))
    order by abs(e.day - s.day), abs(coalesce(s.kg, 0) - coalesce(e.kg, 0)), abs(coalesce(s.sm, 0) - coalesce(e.sm, 0)), s.tab, s.rn, e.rn
  loop
    insert into app_private.milk_overlap(tab, rn, entry_id, kind, skip) select r.tab, r.rn, r.entry_id, r.kind, false
      where not exists (select 1 from app_private.milk_overlap o where o.tab = r.tab and (o.rn = r.rn or o.entry_id = r.entry_id));
  end loop;
end $f$;

-- Отметить пару: same — одна поставка, other — разные, undo — вернуть на разбор. Кто вносит молоко и видит сверку, тот и отмечает.
create or replace function app_private.milk_pair_set(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $f$
declare uid uuid := auth.uid(); v text := p ->> 'verdict'; k text := p ->> 'k'; e app_private.milk_entry; s record;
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
  if not found then raise exception 'pair_gone'; end if;
  if v = 'undo' then
    delete from app_private.milk_pair where entry_id = e.id and t_key = k;
  else
    if v = 'same' then
      if exists (select 1 from app_private.milk_pair where entry_id = e.id and verdict = 'same' and t_key <> k) then raise exception 'pair_taken'; end if;
      -- одинаковых строк меньше, чем накладных, отмеченных на них: лишняя накладная осталась бы без строки
      if (select count(*) from app_private.milk_pair q join app_private.milk_entry z on z.id = q.entry_id and z.void_at is null where q.t_key = k and q.verdict = 'same' and q.entry_id <> e.id)
        >= (select count(*) from app_private.milk_source m where m.tab = e.tab and m.day = s.day and app_private.milk_pair_key(m.tab, m.day, m.cells) = k) then raise exception 'pair_taken'; end if;
    end if;
    insert into app_private.milk_pair as q (entry_id, tab, t_key, verdict, by_user) values (e.id, e.tab, k, v, uid)
      on conflict (entry_id, t_key) do update set verdict = excluded.verdict, by_user = excluded.by_user, at = now();
  end if;
  insert into public.audit_log(user_id, user_name, section, action, note)
    select uid, u.full_name, 'milk', 'update', case v when 'same' then 'Одна поставка' when 'other' then 'Разные поставки' else 'Снова на разбор' end
      || ': строка ' || s.rn || ' таблицы «Молоко» за ' || to_char(s.day, 'DD.MM.YYYY') || ' и ' || coalesce(e.doc, 'накладная сайта') from public.app_users u where u.user_id = uid;
  perform app_private.milk_overlap_refresh();
  if e.tab = 0 then perform app_private.milk_check_refresh(); end if;
  return jsonb_build_object('ok', true);
end $f$;

do $do$
declare d text; o text; x record;
begin
  for x in select * from (values
    -- состояние сверки: неразобранная пара — не «ок»
    ('app_private.milk_sync_health()', 'where tab = 0 and kind <> ''same'';
  if n > 0', 'where tab = 0 and not skip;
  if n > 0 then r := array_append(r, ''в таблице и на сайте могут быть одни и те же поставки, посчитаны обе, итог не окончательный: '' || n); end if;
  select count(*) into n from app_private.milk_overlap where tab = 0 and skip and kind <> ''same'';
  if n > 0'),
    ('app_private.milk_sync_health()', '''conflicts'', n,', '''conflicts'', n, ''maybe'', (select count(*) from app_private.milk_overlap where not skip),'),
    -- список пар для разбора и уже решённые
    ('app_private.milk_sync_fn(jsonb)', '''rn'', o.rn, ''kind'', o.kind,', '''rn'', o.rn, ''kind'', o.kind, ''skip'', o.skip, ''entry'', o.entry_id, ''k'', app_private.milk_pair_key(s.tab, s.day, s.cells),'),
    ('app_private.milk_sync_fn(jsonb)', 'where o.kind <> ''same'' limit 200) z),', 'where not o.skip or o.kind <> ''same'' order by o.skip, s.day desc limit 200) z),
      ''can'', app_private.milk_can_edit(),
      ''decided'', (select coalesce(jsonb_agg(z.j order by z.at desc), ''[]'') from (select q.at, jsonb_build_object(''entry'', q.entry_id, ''k'', q.t_key, ''verdict'', q.verdict, ''at'', q.at, ''who'', u.full_name, ''day'', s.day, ''rn'', s.rn,
          ''partner'', btrim(s.cells ->> t.who_col), ''doc'', e.doc, ''t_kg'', app_private.milk_sync_num(s.cells -> t.kg_col), ''s_kg'', app_private.milk_sync_num(e.cells -> t.kg_col)) j
        from app_private.milk_pair q join app_private.milk_entry e on e.id = q.entry_id and e.void_at is null join app_private.milk_sync_tab t on t.tab = q.tab
          join lateral (select m.* from app_private.milk_source m where m.tab = q.tab and m.day between e.day - 2 and e.day + 2 and app_private.milk_pair_key(m.tab, m.day, m.cells) = q.t_key order by m.rn limit 1) s on true
          left join public.app_users u on u.user_id = q.by_user order by q.at desc limit 100) z),'),
    ('app_private.milk_sync_fn(jsonb)', 'own := app_private.is_owner();', 'own := app_private.is_owner();
  if act = ''pair'' then return app_private.milk_pair_set(p); end if;'),
    -- сверка с один-эс: день с возможным повтором — отдельный вид, а не «сошлось» и не «вес не сходится» (заводу о нём не пишем)
    ('app_private.milk_check_refresh()', ' as miss,
      min(btrim(s.cells->>2)) as nm', ' as miss,
      bool_or(exists (select 1 from app_private.milk_overlap ov where ov.tab=0 and ov.rn=s.rn and not ov.skip)) as maybe,
      min(btrim(s.cells->>2)) as nm'),
    ('app_private.milk_check_refresh()', ' as miss,
      min(coalesce(md.partner_name, btrim(e.cells->>2))) as nm', ' as miss,
      bool_or(exists (select 1 from app_private.milk_overlap ov where ov.tab=0 and ov.entry_id=e.id and not ov.skip)) as maybe,
      min(coalesce(md.partner_name, btrim(e.cells->>2))) as nm'),
    ('app_private.milk_check_refresh()', 'bool_or(miss) miss
    from (select p, d, kg, sm, src, nm, miss from ta union all select p, d, kg, sm, src, nm, miss from ts) u', 'bool_or(miss) miss, bool_or(maybe) maybe
    from (select p, d, kg, sm, src, nm, miss, maybe from ta union all select p, d, kg, sm, src, nm, miss, maybe from ts) u'),
    ('app_private.milk_check_refresh()', 'c.p is null c_none, t.p is null t_none', 'c.p is null c_none, t.p is null t_none, coalesce(t.maybe, false) maybe'),
    ('app_private.milk_check_refresh()', 'when j.c_none then ''нет в один-эс''', 'when j.maybe then ''возможный повтор''
      when j.c_none then ''нет в один-эс'''),
    -- журнал листа и день
    ('app_private.milk_register(jsonb)', '(select ov.kind from app_private.milk_overlap ov where not pg.fresh', '(select case when ov.skip then ov.kind when ov.kind = ''date'' then ''date'' else ''maybe'' end from app_private.milk_overlap ov where not pg.fresh'),
    ('app_private.milk_register(jsonb)', '''fresh'',fresh,''nflags'',nflags)', '''fresh'',fresh,''nflags'',nflags,''maybe'',maybe)'),
    ('app_private.milk_register(jsonb)', 'where fl.tab=s.tab and fl.rn=s.rn) nflags from', 'where fl.tab=s.tab and fl.rn=s.rn) nflags,exists(select 1 from app_private.milk_overlap mv where mv.tab=s.tab and mv.rn=s.rn and not mv.skip) maybe from'),
    ('app_private.milk_register(jsonb)', 'select tab,cells,day,false,true,0 from app_private.milk_entry', 'select tab,cells,day,false,true,0,false from app_private.milk_entry'),
    -- отчёт по месяцам и годам
    ('app_private.milk_report_fn(jsonb)', '''archive_to'',', '''maybe'',(select jsonb_agg(jsonb_build_object(''m'',z.mo,''n'',z.cnt,''kg'',round(z.kg)) order by z.mo) from (select date_trunc(''month'',s.day)::date mo, count(*) cnt,
        sum(app_private.milk_sync_num(s.cells->t.kg_col)) filter (where s.tab=0) kg from app_private.milk_overlap ov join app_private.milk_source s on s.tab=ov.tab and s.rn=ov.rn join app_private.milk_sync_tab t on t.tab=ov.tab where not ov.skip group by 1) z),
    ''archive_to'',')) v(f, a, b)
  loop
    d := pg_get_functiondef(x.f::regprocedure);
    if position(x.b in d) > 0 then continue; end if;   -- повтор миграции
    o := d; d := replace(d, x.a, x.b);
    if (length(o) - length(replace(o, x.a, ''))) / length(x.a) <> 1 then raise exception 'milk_pair: % изменилась: %', x.f, left(x.a, 60); end if;
    execute d;
  end loop;
end $do$;

revoke all on function app_private.milk_pair_key(smallint, date, jsonb), app_private.milk_pair_set(jsonb), app_private.milk_overlap_refresh() from public, anon, authenticated;
select app_private.milk_overlap_refresh();
notify pgrst, 'reload schema';
