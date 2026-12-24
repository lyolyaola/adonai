-- MILK-SYNC-001: свежая копия Google-таблицы «Молоко» без ручного переноса. НЕ перенесено в рабочую базу — только после «да» Оли.
-- Зависит от 20261223_milk_check_state.sql. С 20261224_visibility_fix.sql и 20261224_milk_docs_journal.sql можно ставить в любом порядке.
-- Почему копия отставала: приёма из Google не было вовсе, milk_source 21.12 загрузили руками; ежечасный adonai-milk-check
-- запускает только сверку по этой копии. Поэтому «сверка прошла» ничего не говорило о том, свежая ли сама таблица.
-- Как теперь: скрипт в Google-аккаунте владельца раз в час читает таблицу (право только на чтение) и присылает номер версии листа;
-- если лист изменился — присылает его целиком, только разрешённые столбцы. Приём: Edge Function milk-sheet -> public.milk_sheet_push.
-- Копия листа заменяется строка в строку: повтор ничего не удваивает, вставка строки в середину не ломает пометки «На проверку».
-- Приёмка сайта (milk_entry) не меняется никогда. Если поставка есть и в таблице, и на сайте, считается один раз — по сайту.

do $$ begin
  if to_regclass('app_private.milk_check_state') is null or to_regprocedure('app_private.acc_view(text)') is null then
    raise exception 'Сначала 20261223_access_areas.sql и 20261223_milk_check_state.sql';
  end if;
end $$;

insert into app_private.fn_snapshot(tag, fn, def)
  select 'milk_sync_20261224', f, pg_get_functiondef(f)
  from unnest(array['app_private.milk_check_health()', 'app_private.milk_check_refresh()', 'app_private.milk_register(jsonb)', 'app_private.milk_report_fn(jsonb)']::regprocedure[]) f
  on conflict (tag, fn) do nothing;

-- 1. Настройка и состояние приёма
create table if not exists app_private.milk_sync (
  id int primary key default 1 check (id = 1),
  mode text not null default 'manual' check (mode in ('manual', 'auto', 'closed')),  -- manual: копию грузили руками; closed: таблицу больше не ведут
  key_hash text, key_at timestamptz, key_by uuid,
  seen_at timestamptz,             -- когда скрипт последний раз прочитал живую таблицу
  err text, err_at timestamptz,    -- последняя неудача (сбрасывается удачным чтением)
  closed_at date
);
insert into app_private.milk_sync(id) values (1) on conflict do nothing;

-- Строгий список: какие листы и какие столбцы можно принимать. Примечания и водители (Q–S листа «Молоко») не берём.
create table if not exists app_private.milk_sync_tab (
  tab smallint primary key references app_private.milk_sheet(tab) deferrable initially deferred,
  cols int[] not null, head_rn int not null, who_col int, kg_col int, sum_col int, logged boolean not null,
  live_rows int, live_day date, live_digest text, live_at timestamptz,  -- что сейчас в живой таблице
  ok_at timestamptz, ok_rows int, ok_day date, ok_digest text,          -- что загружено в копию и когда
  bad_cells int not null default 0,                                     -- вес или сумма не числом
  hold text, accept boolean not null default false                      -- почему версия не принята; владелец разрешил
);

create table if not exists app_private.milk_sync_run (
  id bigint generated always as identity primary key, at timestamptz not null default now(), tab smallint not null,
  status text not null check (status in ('ok', 'hold', 'error')), rows int, day date, added int, changed int, removed int, moved int, note text);
create index if not exists milk_sync_run_tab on app_private.milk_sync_run(tab, id desc);
create table if not exists app_private.milk_sync_change (
  run bigint not null references app_private.milk_sync_run(id), tab smallint not null, rn int not null, kind text not null check (kind in ('added', 'changed', 'removed')),
  day date, who text, was jsonb, now jsonb);
create index if not exists milk_sync_change_run on app_private.milk_sync_change(run);

-- Одна и та же поставка в таблице и на сайте. skip: строку таблицы не считаем, считаем сайт.
create table if not exists app_private.milk_overlap (
  tab smallint not null, rn int not null, entry_id bigint not null, kind text not null check (kind in ('same', 'diff', 'date')), skip boolean not null, primary key (tab, rn));
do $$ declare x text; begin
  foreach x in array array['milk_sync', 'milk_sync_tab', 'milk_sync_run', 'milk_sync_change', 'milk_overlap'] loop
    execute format('alter table app_private.%I enable row level security', x);
    execute format('revoke all on app_private.%I from public, anon, authenticated', x);
  end loop;
end $$;

create or replace function app_private.milk_sync_defaults() returns void language sql security definer set search_path to '' as $f$
  insert into app_private.milk_sync_tab(tab, cols, head_rn, who_col, kg_col, sum_col, logged)
  select v.* from (values
    (0::smallint, array[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15], 1, 2, 5, 15, true),
    (1::smallint, array[0,1,2,3,4,5,6,7], 1, 3, 5, 7, true),
    (2::smallint, array[0,1,2,3,6,7,8,9,10,11,12,13,14], 1, 2, 6, 14, true),
    (3::smallint, array[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18], 2, 9, 8, null::int, true),
    (4::smallint, array[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20], 2, null::int, 2, null::int, false),
    (5::smallint, array[0,1,2,3,4,5,6], 1, null::int, 2, null::int, false)) v(tab, cols, head_rn, who_col, kg_col, sum_col, logged)
  where exists (select 1 from app_private.milk_sheet m where m.tab = v.tab)
  on conflict (tab) do nothing $f$;
select app_private.milk_sync_defaults();

-- 2. Помощники
create or replace function app_private.milk_sync_num(v jsonb) returns numeric language sql immutable set search_path to '' as $f$
  select case jsonb_typeof(v) when 'number' then (v #>> '{}')::numeric
    when 'string' then case when replace(regexp_replace(v #>> '{}', '\s', '', 'g'), ',', '.') ~ '^-?[0-9]{1,12}([.][0-9]{1,12})?$'
      then replace(regexp_replace(v #>> '{}', '\s', '', 'g'), ',', '.')::numeric end end $f$;

-- Отпечаток строки по разрешённым столбцам. Числа до тысячных: Google и копия по-разному хранят хвосты дробей.
create or replace function app_private.milk_sync_key(cells jsonb, cols int[]) returns text language sql immutable set search_path to '' as $f$
  select string_agg(case jsonb_typeof(cells -> c) when 'number' then trim_scale(round((cells ->> c)::numeric, 3))::text
    when 'null' then '' else btrim(coalesce(cells ->> c, '')) end, '|' order by o) from unnest(cols) with ordinality u(c, o) $f$;
-- Та же строка с точностью до округления
create or replace function app_private.milk_sync_same(a jsonb, b jsonb, cols int[]) returns boolean language sql immutable set search_path to '' as $f$
  select coalesce(bool_and(case when jsonb_typeof(a -> c) = 'number' and jsonb_typeof(b -> c) = 'number'
    then abs((a ->> c)::numeric - (b ->> c)::numeric) <= 0.002
    else btrim(coalesce(a ->> c, '')) = btrim(coalesce(b ->> c, '')) end), true) from unnest(cols) c $f$;
create or replace function app_private.milk_sync_day(v jsonb) returns date language sql immutable set search_path to '' as $f$
  select case when jsonb_typeof(v) = 'number' and (v #>> '{}')::numeric between 40000 and 60000 then date '1899-12-30' + floor((v #>> '{}')::numeric)::int end $f$;

-- 3. Поставка и в таблице, и на сайте
create or replace function app_private.milk_overlap_refresh() returns void language plpgsql security definer set search_path to '' as $f$
declare d0 date;
begin
  select min(day) - 2 into d0 from app_private.milk_entry where void_at is null and tab <= 3;
  if d0 is null then delete from app_private.milk_overlap where true; return; end if;
  perform pg_advisory_xact_lock(hashtextextended('milk.overlap', 0));
  delete from app_private.milk_overlap where true;
  -- одинаковый вес: это одна поставка (сумма разошлась — показать)
  insert into app_private.milk_overlap(tab, rn, entry_id, kind, skip)
  with s as (select z.*, row_number() over (partition by tab, day, who, round(kg, 1) order by rn) k from app_private.milk_sync_side('t', d0) z where kg is not null),
       e as (select z.*, row_number() over (partition by tab, day, who, round(kg, 1) order by rn) k from app_private.milk_sync_side('e', d0) z where kg is not null)
  select s.tab, s.rn, e.rn, case when abs(coalesce(s.sm, 0) - coalesce(e.sm, 0)) > 1 then 'diff' else 'same' end, true
  from s join e using (tab, day, who, k) where round(s.kg, 1) = round(e.kg, 1);
  -- тот же поставщик и день, но вес другой: по одной строке с каждой стороны, считаем сайт, показываем расхождение
  insert into app_private.milk_overlap(tab, rn, entry_id, kind, skip)
  with s as (select z.*, row_number() over (partition by tab, day, who order by rn) k from app_private.milk_sync_side('t', d0) z
               where not exists (select 1 from app_private.milk_overlap o where o.tab = z.tab and o.rn = z.rn)),
       e as (select z.*, row_number() over (partition by tab, day, who order by rn) k from app_private.milk_sync_side('e', d0) z
               where not exists (select 1 from app_private.milk_overlap o where o.tab = z.tab and o.entry_id = z.rn))
  select s.tab, s.rn, e.rn, 'diff', true from s join e using (tab, day, who, k);
  -- тот же поставщик и вес, соседний день, и в каждом дне только одна сторона: возможно, разная дата. Не склеиваем, только показываем
  insert into app_private.milk_overlap(tab, rn, entry_id, kind, skip)
  select distinct on (s.tab, s.rn) s.tab, s.rn, e.rn, 'date', false
  from app_private.milk_sync_side('t', d0) s join app_private.milk_sync_side('e', d0) e
    on e.tab = s.tab and e.who = s.who and round(e.kg, 1) = round(s.kg, 1) and abs(e.day - s.day) between 1 and 2
  where not exists (select 1 from app_private.milk_sync_side('e', d0) x where x.tab = s.tab and x.who = s.who and x.day = s.day)
    and not exists (select 1 from app_private.milk_sync_side('t', d0) x where x.tab = s.tab and x.who = s.who and x.day = e.day)
  order by s.tab, s.rn, abs(e.day - s.day), e.rn
  on conflict do nothing;
end $f$;

-- Строки одной стороны в одинаковом виде: t — таблица, e — сайт. Поставщик молока узнаётся по карточке один-эс, остальное по названию.
create or replace function app_private.milk_sync_side(side text, d0 date) returns table(tab smallint, rn bigint, day date, who text, kg numeric, sm numeric)
language sql stable security definer set search_path to '' as $f$
  select s.tab, s.rn::bigint, s.day, case when s.tab = 0 then coalesce(m.partner_1c, 'nm:' || lower(btrim(s.cells ->> t.who_col))) else lower(btrim(s.cells ->> t.who_col)) end,
    app_private.milk_sync_num(s.cells -> t.kg_col), app_private.milk_sync_num(s.cells -> t.sum_col)
  from app_private.milk_source s join app_private.milk_sync_tab t on t.tab = s.tab
    left join app_private.milk_name_map m on s.tab = 0 and m.name = btrim(s.cells ->> t.who_col)
  where side = 't' and s.tab <= 3 and s.day >= d0 and s.day <= (now() at time zone 'Europe/Kyiv')::date and btrim(coalesce(s.cells ->> t.who_col, '')) <> ''
  union all
  select e.tab, e.id, e.day, case when e.tab = 0 then coalesce(md.partner_1c, m.partner_1c, 'nm:' || lower(btrim(e.cells ->> t.who_col))) else lower(btrim(e.cells ->> t.who_col)) end,
    app_private.milk_sync_num(e.cells -> t.kg_col), app_private.milk_sync_num(e.cells -> t.sum_col)
  from app_private.milk_entry e join app_private.milk_sync_tab t on t.tab = e.tab left join app_private.milk_doc md on md.id = e.doc_id
    left join app_private.milk_name_map m on e.tab = 0 and m.name = btrim(e.cells ->> t.who_col)
  where side = 'e' and e.tab <= 3 and e.void_at is null and e.day >= d0 and btrim(coalesce(e.cells ->> t.who_col, '')) <> '' $f$;

create or replace function app_private.milk_overlap_trg() returns trigger language plpgsql security definer set search_path to '' as $f$
begin
  perform app_private.milk_overlap_refresh(); return null;
exception when others then
  raise warning 'milk_overlap: %', sqlerrm; return null;  -- подсказка о повторе не должна мешать внести накладную; час спустя пересчитает сверка
end $f$;
drop trigger if exists milk_overlap_sync on app_private.milk_entry;
create trigger milk_overlap_sync after insert or update or delete on app_private.milk_entry for each statement execute function app_private.milk_overlap_trg();

-- 4. Приём версии листа
create or replace function app_private.milk_sync_load(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $f$
declare
  t app_private.milk_sync_tab; tn smallint; n int := (p ->> 'rows')::int; v_run bigint; v_note text; old_n int; bad int; lastd date;
  a int := 0; c int := 0; r int := 0; mv int := 0; ncols int;
begin
  select m.tab into tn from app_private.milk_sheet m where m.source_gid = (p ->> 'gid')::bigint;
  select * into t from app_private.milk_sync_tab x where x.tab = tn for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'sheet_not_allowed'); end if;
  if (select array_agg(v::int order by o) from jsonb_array_elements_text(p -> 'cols') with ordinality u(v, o)) is distinct from t.cols then
    return jsonb_build_object('ok', false, 'error', 'columns_not_allowed'); end if;
  ncols := cardinality(t.cols);

  drop table if exists pg_temp.ms_n, pg_temp.ms_o, pg_temp.ms_m, pg_temp.ms_f;
  -- строка: [номер, маска формул, значения разрешённых столбцов по порядку]
  create temp table ms_n on commit drop as
    select (x.v ->> 0)::int rn, coalesce((x.v ->> 1)::bigint, 0) mask,
      (select jsonb_agg(case when jsonb_typeof(x.v -> (k.o::int + 1)) = 'number' then x.v -> (k.o::int + 1)
          when jsonb_typeof(x.v -> (k.o::int + 1)) = 'string' and btrim(x.v ->> (k.o::int + 1)) <> '' and left(btrim(x.v ->> (k.o::int + 1)), 1) <> '#'
            then case when k.col in (t.kg_col, t.sum_col) and (x.v ->> 0)::int > t.head_rn
              then coalesce(to_jsonb(app_private.milk_sync_num(x.v -> (k.o::int + 1))), 'null') else to_jsonb(left(x.v ->> (k.o::int + 1), 300)) end
          else 'null'::jsonb end order by k.i)
        from (select g.i, g.i col, array_position(t.cols, g.i) o from generate_series(0, t.cols[ncols]) g(i)) k) cells,
      -- вес или сумма написаны текстом, который не читается как число, или ошибка формулы
      exists (select 1 from unnest(t.cols) with ordinality q(col, o) where q.col in (t.kg_col, t.sum_col) and jsonb_typeof(x.v -> (q.o::int + 1)) = 'string'
        and btrim(x.v ->> (q.o::int + 1)) <> '' and app_private.milk_sync_num(x.v -> (q.o::int + 1)) is null) bad,
      case when (x.v ->> 0)::int > t.head_rn and jsonb_typeof(x.v -> (array_position(t.cols, t.kg_col) + 1)) = 'number' then (x.v ->> (array_position(t.cols, t.kg_col) + 1))::numeric end kg
    from jsonb_array_elements(p -> 'data') x(v);
  alter table pg_temp.ms_n add column day date, add column key text, add column blank boolean, add column dup int;
  update pg_temp.ms_n set day = case when rn > t.head_rn then app_private.milk_sync_day(cells -> 1) end, key = app_private.milk_sync_key(cells, t.cols) where true;
  update pg_temp.ms_n set blank = rn <= t.head_rn or (day is null and btrim(coalesce(cells ->> t.who_col, '')) = '' and coalesce(app_private.milk_sync_num(cells -> t.kg_col), 0) = 0) where true;
  update pg_temp.ms_n x set dup = z.k from (select rn, row_number() over (partition by key order by rn) k from pg_temp.ms_n where not blank) z where z.rn = x.rn;
  create unique index on pg_temp.ms_n(rn);

  -- контроль количества: сколько строк обещали, столько и пришло, без повторов и пропусков номеров
  if n is null or n < t.head_rn or (select count(*) from pg_temp.ms_n) <> n or (select max(rn) from pg_temp.ms_n) <> n or (select min(rn) from pg_temp.ms_n) <> 1 then
    return app_private.milk_sync_fail(tn, 'error', 'пришло строк: ' || (select count(*) from pg_temp.ms_n) || ', в таблице: ' || coalesce(n::text, '?'), p); end if;
  if t.kg_col is not null and abs(coalesce((p ->> 'kg')::numeric, 0) - coalesce((select sum(kg) from pg_temp.ms_n), 0)) > 1 then
    return app_private.milk_sync_fail(tn, 'error', 'сумма веса не совпала с таблицей', p); end if;

  create temp table ms_o on commit drop as
    select s.rn, s.day, s.cells, s.fx, app_private.milk_sync_key(s.cells, t.cols) key,
      s.rn <= t.head_rn or (s.day is null and btrim(coalesce(s.cells ->> t.who_col, '')) = '' and coalesce(app_private.milk_sync_num(s.cells -> t.kg_col), 0) = 0) blank, null::int dup
    from app_private.milk_source s where s.tab = tn;
  update pg_temp.ms_o x set dup = z.k from (select rn, row_number() over (partition by key order by rn) k from pg_temp.ms_o where not blank) z where z.rn = x.rn;
  create unique index on pg_temp.ms_o(rn);
  -- столбцы не переставляли: сравниваем заголовки
  if exists (select 1 from pg_temp.ms_o o join pg_temp.ms_n w on w.rn = o.rn, unnest(t.cols) k where o.rn = t.head_rn and jsonb_typeof(o.cells -> k) = 'string'
      and lower(regexp_replace(o.cells ->> k, '\s+', '', 'g')) <> lower(regexp_replace(coalesce(w.cells ->> k, ''), '\s+', '', 'g'))) then
    return app_private.milk_sync_fail(tn, 'hold', 'в таблице поменялись названия или порядок столбцов', p); end if;

  -- какая строка новой версии — какая строка копии: сначала полное совпадение, потом правка на том же месте
  create temp table ms_m(nrn int primary key, orn int unique, same boolean) on commit drop;
  insert into pg_temp.ms_m select w.rn, o.rn, true from pg_temp.ms_n w join pg_temp.ms_o o on o.key = w.key and o.dup = w.dup where not w.blank and not o.blank;
  insert into pg_temp.ms_m
    select distinct on (z.orn) z.rn, z.orn, app_private.milk_sync_same(z.nc, z.oc, t.cols) from (
      select w.rn, o.rn orn, w.cells nc, o.cells oc
      from pg_temp.ms_n w cross join lateral (select w.rn - coalesce((select m.nrn - m.orn from pg_temp.ms_m m where m.nrn < w.rn order by m.nrn desc limit 1), 0) g) x
        join pg_temp.ms_o o on o.rn = x.g
      where not w.blank and not o.blank and not exists (select 1 from pg_temp.ms_m m where m.nrn = w.rn) and not exists (select 1 from pg_temp.ms_m m where m.orn = o.rn)
        and (w.day = o.day or t.who_col is null or lower(btrim(w.cells ->> t.who_col)) = lower(btrim(o.cells ->> t.who_col)))) z
    order by z.orn, z.rn;

  select count(*) into a from pg_temp.ms_n w where not blank and not exists (select 1 from pg_temp.ms_m m where m.nrn = w.rn);
  select count(*) filter (where not same), count(*) filter (where same and nrn <> orn) into c, mv from pg_temp.ms_m;
  select count(*) into r from pg_temp.ms_o o where not blank and not exists (select 1 from pg_temp.ms_m m where m.orn = o.rn);
  select count(*) into old_n from pg_temp.ms_o where not blank;
  -- массовая пропажа или правка — скорее ошибка в таблице, чем работа: старую копию не трогаем, ждём владельца
  if t.logged and not t.accept and (r > greatest(20, old_n / 50) or c > greatest(300, old_n / 20)) then
    return app_private.milk_sync_fail(tn, 'hold', 'из таблицы пропало строк: ' || r || ', изменено: ' || c, p); end if;

  select count(*) into bad from pg_temp.ms_n x where x.bad and x.rn > t.head_rn and x.day is not null;
  select max(day) into lastd from pg_temp.ms_n where day <= (now() at time zone 'Europe/Kyiv')::date and not blank;
  insert into app_private.milk_sync_run(tab, status, rows, day, added, changed, removed, moved) values (tn, 'ok', n, lastd, a, c, r, mv) returning id into v_run;
  if t.logged then
    insert into app_private.milk_sync_change(run, tab, rn, kind, day, who, was, now)
    select v_run, tn, q.rn, q.kind, q.day, q.who, q.was, q.now from (
      select w.rn, 'added' kind, w.day, btrim(w.cells ->> t.who_col) who, null::jsonb was, jsonb_build_object('kg', w.cells -> t.kg_col, 'sum', w.cells -> t.sum_col) now
        from pg_temp.ms_n w where not blank and not exists (select 1 from pg_temp.ms_m m where m.nrn = w.rn)
      union all select w.rn, 'changed', w.day, btrim(w.cells ->> t.who_col),
          jsonb_build_object('day', o.day, 'who', btrim(o.cells ->> t.who_col), 'kg', o.cells -> t.kg_col, 'sum', o.cells -> t.sum_col),
          jsonb_build_object('day', w.day, 'who', btrim(w.cells ->> t.who_col), 'kg', w.cells -> t.kg_col, 'sum', w.cells -> t.sum_col)
        from pg_temp.ms_m m join pg_temp.ms_n w on w.rn = m.nrn join pg_temp.ms_o o on o.rn = m.orn where not m.same
      union all select o.rn, 'removed', o.day, btrim(o.cells ->> t.who_col), jsonb_build_object('kg', o.cells -> t.kg_col, 'sum', o.cells -> t.sum_col), null
        from pg_temp.ms_o o where not blank and not exists (select 1 from pg_temp.ms_m m where m.orn = o.rn)) q
    order by q.kind = 'added', q.rn desc limit 500;
  end if;

  -- пометки «На проверку» едут вместе со своей строкой; у исправленной ячейки пометка снимается
  create temp table ms_f on commit drop as
    select m.nrn rn, f.col, f.reason, f.calc from app_private.milk_flags f join pg_temp.ms_m m on m.orn = f.rn
      join pg_temp.ms_n w on w.rn = m.nrn join pg_temp.ms_o o on o.rn = m.orn
      where f.tab = tn and (m.same or app_private.milk_sync_same(o.cells, w.cells, array[f.col]))
    union select f.rn, f.col, f.reason, f.calc from app_private.milk_flags f join pg_temp.ms_o o on o.rn = f.rn
      join pg_temp.ms_n w on w.rn = f.rn where f.tab = tn and o.blank and w.blank;
  delete from app_private.milk_flags where tab = tn;
  delete from app_private.milk_source s where s.tab = tn and s.rn > n;
  insert into app_private.milk_source as s (tab, rn, day, cells, fx)
  with tmpl as (  -- образец формулы столбца: из последней строки, где она есть
    select distinct on (e.key) e.key, e.value from pg_temp.ms_o o, jsonb_each(o.fx) e where o.rn > t.head_rn and not o.blank order by e.key, o.rn desc)
  select tn, w.rn, w.day,
    case when m.same or w.rn <= t.head_rn and o.rn is not null then o.cells else
      (select jsonb_agg(case when g.i = any(t.cols) then coalesce(w.cells -> g.i, 'null') else coalesce(o.cells -> g.i, 'null') end order by g.i)
       from generate_series(0, greatest(t.cols[ncols], coalesce(jsonb_array_length(o.cells), 0) - 1)) g(i)) end,
    case when m.same or w.rn <= t.head_rn and o.rn is not null then o.fx else
      coalesce((select jsonb_object_agg(k::text, coalesce(o.fx -> k::text, tmpl.value)) from unnest(t.cols) k left join tmpl on tmpl.key = k::text
        where (w.mask >> k) & 1 = 1 and coalesce(o.fx -> k::text, tmpl.value) is not null), '{}') end
  from pg_temp.ms_n w left join pg_temp.ms_m m on m.nrn = w.rn
    left join pg_temp.ms_o o on o.rn = case when w.blank then (select b.rn from pg_temp.ms_o b where b.rn = w.rn and b.blank) else m.orn end
  on conflict (tab, rn) do update set day = excluded.day, cells = excluded.cells, fx = excluded.fx
    where (s.day, s.cells, s.fx) is distinct from (excluded.day, excluded.cells, excluded.fx);
  insert into app_private.milk_flags(tab, rn, col, reason, calc) select tn, rn, col, reason, calc from pg_temp.ms_f on conflict do nothing;

  update app_private.milk_sheet set expected = n, source_at = now() where tab = tn;
  update app_private.milk_sync_tab set live_rows = n, live_day = lastd, live_digest = p ->> 'digest', live_at = now(),
    ok_at = now(), ok_rows = n, ok_day = lastd, ok_digest = p ->> 'digest', bad_cells = bad, hold = null, accept = false where tab = tn;
  perform app_private.milk_overlap_refresh();
  if tn = 0 then perform app_private.milk_check_refresh(); end if;
  return jsonb_build_object('ok', true, 'rows', n, 'added', a, 'changed', c, 'removed', r);
end $f$;

create or replace function app_private.milk_sync_fail(tn smallint, st text, msg text, p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $f$
begin
  -- одна и та же задержанная версия — одна запись в журнале
  if not exists (select 1 from app_private.milk_sync_tab where tab = tn and hold = msg and live_digest = p ->> 'digest') then
    insert into app_private.milk_sync_run(tab, status, rows, note) values (tn, st, (p ->> 'rows')::int, msg); end if;
  -- сбой передачи повторим при следующем чтении, спорную версию — только когда она изменится или владелец её примет
  update app_private.milk_sync_tab set hold = msg, live_digest = case when st = 'hold' then p ->> 'digest' end, live_rows = (p ->> 'rows')::int, live_at = now() where tab = tn;
  return jsonb_build_object('ok', false, 'error', st, 'note', msg);
end $f$;

-- 5. Вход для Edge Function. Ключ хранится только отпечатком.
create or replace function app_private.milk_sync_push(p_key text, p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $f$
declare s app_private.milk_sync; need jsonb; x jsonb; r jsonb; v_msg text;
begin
  select * into s from app_private.milk_sync where id = 1 for update;
  if s.key_hash is null or length(coalesce(p_key, '')) <> 48 or encode(sha256(convert_to(p_key, 'UTF8')), 'hex') <> s.key_hash then return jsonb_build_object('ok', false, 'error', 'bad_key'); end if;
  if s.mode <> 'auto' then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  if p ->> 'mode' = 'fail' then  -- скрипт не смог прочитать таблицу
    update app_private.milk_sync set err = left(coalesce(p ->> 'note', 'скрипт не прочитал таблицу'), 200), err_at = now() where id = 1;
    return jsonb_build_object('ok', true);
  end if;
  if not exists (select 1 from app_private.milk_sheet m join app_private.milk_sync_tab t on t.tab = m.tab where m.source_file = p ->> 'file') then
    return jsonb_build_object('ok', false, 'error', 'file_not_allowed'); end if;
  if p ->> 'mode' = 'check' then
    for x in select * from jsonb_array_elements(p -> 'tabs') loop
      update app_private.milk_sync_tab t set live_rows = (x ->> 'rows')::int, live_digest = x ->> 'digest', live_at = now(),
          live_day = least(app_private.milk_sync_day(x -> 'last'), (now() at time zone 'Europe/Kyiv')::date), hold = case when t.live_digest is distinct from x ->> 'digest' then null else t.hold end
        from app_private.milk_sheet m where m.tab = t.tab and m.source_gid = (x ->> 'gid')::bigint;
    end loop;
    update app_private.milk_sync set seen_at = now(), err = null where id = 1;
    select coalesce(jsonb_agg(m.source_gid order by t.tab), '[]') into need from app_private.milk_sync_tab t join app_private.milk_sheet m on m.tab = t.tab
      where t.live_at = now() and t.live_digest is distinct from t.ok_digest and (t.hold is null or t.accept);
    return jsonb_build_object('ok', true, 'need', need);
  end if;
  if p ->> 'mode' = 'load' then
    begin
      r := app_private.milk_sync_load(p);
    exception when others then   -- прежняя копия цела: откатывается вся загрузка
      get stacked diagnostics v_msg = message_text;
      raise log 'milk_sync_load: %', v_msg;
      r := app_private.milk_sync_fail((select m.tab from app_private.milk_sheet m where m.source_gid = (p ->> 'gid')::bigint), 'error', 'версию листа не удалось разобрать', jsonb_build_object('digest', p -> 'digest', 'rows', p -> 'rows'));
    end;
    return r;
  end if;
  return jsonb_build_object('ok', false, 'error', 'bad_mode');
end $f$;
create or replace function public.milk_sheet_push(p_key text, p jsonb) returns jsonb language sql security definer set search_path to '' as $f$ select app_private.milk_sync_push(p_key, p) $f$;

-- 6. Здоровье: сначала свежесть самой таблицы, потом сверка. «ок» только когда живая таблица прочитана недавно и копия с ней совпадает.
create or replace function app_private.milk_sync_health() returns jsonb language plpgsql stable security definer set search_path to '' as $f$
declare s app_private.milk_sync; t app_private.milk_sync_tab; r text[] := '{}'; n int; src_at timestamptz;
begin
  select * into s from app_private.milk_sync where id = 1;
  select * into t from app_private.milk_sync_tab where tab = 0;
  if s.mode = 'manual' then
    select source_at into src_at from app_private.milk_sheet where tab = 0;
    if exists (select 1 from app_private.milk_source where tab = 0) then
      r := array_append(r, 'таблица «Молоко» скопирована вручную' || coalesce(' ' || to_char(src_at at time zone 'Europe/Kyiv', 'DD.MM'), '') || ', новые строки из неё сами не приходят'); end if;
  elsif s.mode = 'auto' then
    if s.err is not null then r := array_append(r, 'таблицу «Молоко» не удалось прочитать: ' || s.err);
    elsif s.seen_at is null then r := array_append(r, 'таблица «Молоко» ещё ни разу не прочитана');
    elsif s.seen_at < now() - interval '3 hours' then r := array_append(r, 'таблицу «Молоко» не проверяли с ' || to_char(s.seen_at at time zone 'Europe/Kyiv', 'DD.MM HH24:MI')); end if;
    if t.hold is not null then r := array_append(r, 'новая версия таблицы не принята: ' || t.hold);
    elsif t.live_digest is distinct from t.ok_digest then
      r := array_append(r, 'живая таблица новее копии' || case when t.live_day is distinct from t.ok_day then ': в таблице по ' || to_char(t.live_day, 'DD.MM') || ', в копии по ' || coalesce(to_char(t.ok_day, 'DD.MM'), '—') else '' end); end if;
    if t.bad_cells > 0 then r := array_append(r, 'в таблице вес или сумма не числом, строк: ' || t.bad_cells); end if;
  end if;
  select count(*) into n from app_private.milk_overlap where tab = 0 and kind <> 'same';
  if n > 0 then r := array_append(r, 'поставки записаны в таблице и на сайте по-разному: ' || n); end if;
  return jsonb_build_object('mode', s.mode, 'reasons', to_jsonb(r), 'seen_at', s.seen_at, 'ok_at', t.ok_at, 'rows', t.ok_rows, 'day', t.ok_day, 'live_day', t.live_day, 'conflicts', n,
    'fresh', s.mode = 'closed' or (s.mode = 'auto' and s.err is null and s.seen_at >= now() - interval '3 hours' and t.hold is null and t.live_digest is not distinct from t.ok_digest));
end $f$;

do $do$
declare d text; o text;
begin
  d := pg_get_functiondef('app_private.milk_check_health()'::regprocedure);
  if position('milk_sync_health' in d) = 0 then
    o := d; d := replace(d, 'last_day date;', 'last_day date; y jsonb := app_private.milk_sync_health();');
    -- нет новых поставок — не ошибка, если живую таблицу только что прочитали
    d := replace(d, 'last_day < (now() at time zone ''Europe/Kyiv'')::date - 3 then', 'last_day < (now() at time zone ''Europe/Kyiv'')::date - 3 and not (y->>''fresh'')::boolean then');
    d := replace(d, 'return jsonb_build_object(
    ''state'', case', 'r := r || array(select jsonb_array_elements_text(y->''reasons''));
  return jsonb_build_object(
    ''sheet'', y - ''reasons'',
    ''state'', case');
    if (length(d) - length(o)) < 150 or position('''sheet'', y' in d) = 0 or position('not (y->>' in d) = 0 then raise exception 'milk_sync: milk_check_health изменилась'; end if; execute d;
  end if;
  d := pg_get_functiondef('app_private.milk_check_refresh()'::regprocedure);
  if position('milk_overlap' in d) = 0 then
    o := d; d := replace(d, 'where s.tab=0 and s.day>=''2026-01-01''', 'where s.tab=0 and not exists (select 1 from app_private.milk_overlap ov where ov.tab=s.tab and ov.rn=s.rn and ov.skip) and s.day>=''2026-01-01''');
    if d = o then raise exception 'milk_sync: milk_check_refresh изменилась'; end if;
    o := d; d := regexp_replace(d, '\nbegin\n', E'\nbegin\n  perform app_private.milk_overlap_refresh();\n  drop table if exists pg_temp._mc;\n');
    if d = o then raise exception 'milk_sync: milk_check_refresh изменилась'; end if; execute d;
  end if;
  d := pg_get_functiondef('app_private.milk_report_fn(jsonb)'::regprocedure);
  if position('milk_overlap' in d) = 0 then
    o := d; d := replace(d, 'from app_private.milk_source where day is not null and day', 'from app_private.milk_source s where not exists (select 1 from app_private.milk_overlap ov where ov.tab=s.tab and ov.rn=s.rn and ov.skip) and day is not null and day');
    if d = o then raise exception 'milk_sync: milk_report_fn изменилась'; end if; execute d;
  end if;
  d := pg_get_functiondef('app_private.milk_register(jsonb)'::regprocedure);
  if position('milk_overlap' in d) = 0 then
    o := d; d := replace(d, 'from app_private.milk_source s where (day=d and tab<=5)', 'from app_private.milk_source s where not exists (select 1 from app_private.milk_overlap ov where ov.tab=s.tab and ov.rn=s.rn and ov.skip) and (day=d and tab<=5)');
    if d = o then raise exception 'milk_sync: milk_register изменилась'; end if;
    d := replace(d, 'and (day=d and tab<=5) or(day=d+1 and tab in(4,5))', 'and ((day=d and tab<=5) or (day=d+1 and tab in(4,5)))');
    o := d; d := replace(d, '''fresh'',pg.fresh,''doc'',e.doc,', '''fresh'',pg.fresh,''over'',(select ov.kind from app_private.milk_overlap ov where not pg.fresh and ov.tab=t and ov.rn=pg.id),''doc'',e.doc,');
    if d = o then raise exception 'milk_sync: milk_register изменилась'; end if; execute d;
  end if;
end $do$;

-- 7. Сайт: состояние для тех, кто видит сверку; ключ и режим — только владелец.
create or replace function app_private.milk_sync_fn(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $f$
declare uid uuid := auth.uid(); act text := coalesce(p ->> 'action', 'state'); own boolean; k text;
begin
  if uid is null or not app_private.acc_view('milk.check') then raise exception 'not_allowed' using errcode = '42501'; end if;
  own := app_private.is_owner();
  if act = 'state' then
    return jsonb_build_object('health', app_private.milk_sync_health() - 'reasons', 'owner', own,
      'key_at', case when own then (select key_at from app_private.milk_sync) end,
      'tabs', (select jsonb_agg(jsonb_build_object('tab', t.tab, 'name', m.title, 'rows', t.ok_rows, 'day', t.ok_day, 'at', t.ok_at, 'hold', t.hold, 'stale', t.live_digest is distinct from t.ok_digest, 'bad', t.bad_cells,
          'last', (select jsonb_build_object('at', r.at, 'added', r.added, 'changed', r.changed, 'removed', r.removed) from app_private.milk_sync_run r where r.tab = t.tab and r.status = 'ok' order by r.id desc limit 1)) order by t.tab)
        from app_private.milk_sync_tab t join app_private.milk_sheet m on m.tab = t.tab),
      'conflicts', (select coalesce(jsonb_agg(x order by x ->> 'day' desc, x ->> 'rn'), '[]') from (select jsonb_build_object('tab', o.tab, 'rn', o.rn, 'kind', o.kind, 'day', s.day, 'site_day', e.day,
          'partner', btrim(s.cells ->> t.who_col), 'doc', e.doc, 't_kg', app_private.milk_sync_num(s.cells -> t.kg_col), 't_sum', app_private.milk_sync_num(s.cells -> t.sum_col),
          's_kg', app_private.milk_sync_num(e.cells -> t.kg_col), 's_sum', app_private.milk_sync_num(e.cells -> t.sum_col)) x
        from app_private.milk_overlap o join app_private.milk_sync_tab t on t.tab = o.tab join app_private.milk_source s on s.tab = o.tab and s.rn = o.rn join app_private.milk_entry e on e.id = o.entry_id
        where o.kind <> 'same' limit 200) z),
      -- свежие правки старых строк и удаления: новое добавление видно и так
      'changes', (select coalesce(jsonb_agg(x), '[]') from (select jsonb_build_object('at', r.at, 'tab', c.tab, 'rn', c.rn, 'kind', c.kind, 'day', c.day, 'partner', c.who, 'was', c.was, 'now', c.now) x
        from app_private.milk_sync_change c join app_private.milk_sync_run r on r.id = c.run where c.kind <> 'added' and r.at > now() - interval '30 days' order by r.id desc, c.rn desc limit 50) z));
  end if;
  if not own then raise exception 'not_allowed' using errcode = '42501'; end if;
  if act = 'key' then
    k := encode(extensions.gen_random_bytes(24), 'hex');
    update app_private.milk_sync set key_hash = encode(sha256(convert_to(k, 'UTF8')), 'hex'), key_at = now(), key_by = uid, mode = 'auto', err = null, seen_at = null, closed_at = null where id = 1;
    return jsonb_build_object('key', k, 'file', (select source_file from app_private.milk_sheet where tab = 0),
      'tabs', (select jsonb_agg(jsonb_build_object('gid', m.source_gid, 'cols', t.cols, 'kg', t.kg_col, 'head', t.head_rn) order by t.tab) from app_private.milk_sync_tab t join app_private.milk_sheet m on m.tab = t.tab));
  elsif act = 'mode' and p ->> 'mode' in ('closed', 'manual') then
    update app_private.milk_sync set mode = p ->> 'mode', key_hash = null, err = null, closed_at = case when p ->> 'mode' = 'closed' then (now() at time zone 'Europe/Kyiv')::date end where id = 1;
    return jsonb_build_object('ok', true);
  elsif act = 'accept' then
    update app_private.milk_sync_tab set accept = true where tab = (p ->> 'tab')::int and hold is not null;
    if not found then raise exception 'not_found'; end if;
    return jsonb_build_object('ok', true);
  end if;
  raise exception 'unknown_action';
end $f$;
create or replace function public.milk_sync(p jsonb default '{}'::jsonb) returns jsonb language sql set search_path to '' as $f$ select app_private.out_mask(app_private.milk_sync_fn(p)) $f$;

revoke all on function app_private.milk_sync_defaults(), app_private.milk_sync_num(jsonb), app_private.milk_sync_key(jsonb, int[]), app_private.milk_sync_same(jsonb, jsonb, int[]), app_private.milk_sync_day(jsonb),
  app_private.milk_overlap_refresh(), app_private.milk_sync_side(text, date), app_private.milk_overlap_trg(), app_private.milk_sync_load(jsonb), app_private.milk_sync_fail(smallint, text, text, jsonb),
  app_private.milk_sync_push(text, jsonb), public.milk_sheet_push(text, jsonb), app_private.milk_sync_health(), app_private.milk_sync_fn(jsonb), public.milk_sync(jsonb) from public, anon, authenticated;
grant execute on function public.milk_sheet_push(text, jsonb) to service_role;
grant execute on function app_private.milk_sync_fn(jsonb), public.milk_sync(jsonb) to authenticated;
notify pgrst, 'reload schema';
