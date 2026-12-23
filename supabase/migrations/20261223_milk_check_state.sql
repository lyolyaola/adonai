-- Сверка молока: не показывать «расхождений нет», когда данных нет или они устарели (замечание Дота 22.12).
-- Только для тестовой копии и ветки claude/access-milk. В рабочую базу — только после «да» Оли.
-- Ревью Дота 23.12: права (20261223_access_areas.sql) и эта миграция меняют одну функцию app_private.milk_check_fn,
-- поэтому они переносятся только вместе, одной веткой, и строго по порядку: сначала права, потом молоко.
-- Проверка права здесь та же, что в миграции прав (acc_view('milk.check')). Перед заменой тела функций
-- milk_check_fn и milk_check_refresh сохраняются в app_private.fn_snapshot — откат вернёт ровно их.
-- 1) app_private.milk_check_state: когда сверка реально выполнялась и сколько данных она видела.
-- 2) milk_check_refresh: пишет состояние; если одна из сторон пуста, ничего не закрывает (раньше все
--    открытые расхождения уходили в 'gone' и список становился пустым = «расхождений нет»).
-- 3) milk_check_fn: list и count отдают health; «проверено» = время последнего запуска, а не последнего изменения.

do $$ begin
  if to_regprocedure('app_private.acc_view(text)') is null then
    raise exception 'Сначала миграция прав 20261223_access_areas.sql: без неё эта миграция вернула бы старую проверку права';
  end if;
end $$;

create table if not exists app_private.fn_snapshot (
  tag text not null, fn regprocedure not null, def text not null, taken_at timestamptz not null default now(),
  primary key (tag, fn));
revoke all on app_private.fn_snapshot from public, anon, authenticated;
insert into app_private.fn_snapshot(tag, fn, def)
  select 'milk_check_state_20261223', f, pg_get_functiondef(f)
  from unnest(array['app_private.milk_check_fn(jsonb)', 'app_private.milk_check_refresh()']::regprocedure[]) f
  on conflict (tag, fn) do nothing;   -- повторный запуск не затирает снимок

create table if not exists app_private.milk_check_state (
  id int primary key default 1 check (id = 1),
  ran_at timestamptz not null,
  onec_docs int not null,          -- документов один-эс с молоком с 01.01.2026
  onec_last_at timestamptz,        -- когда один-эс последний раз присылал такие документы
  onec_last_day date,              -- последняя дата документа один-эс
  src_rows int not null,           -- строк таблицы «Молоко»
  src_last_day date,
  entry_rows int not null,         -- строк накладных сайта
  entry_last_day date,
  skipped boolean not null default false, -- true: одна из сторон пуста, список не менялся
  incomplete int not null default 0       -- поставок, где у одной из сторон нет веса или суммы
);
alter table app_private.milk_check_state add column if not exists incomplete int not null default 0;
revoke all on app_private.milk_check_state from public, anon, authenticated;

create or replace function app_private.milk_check_health() returns jsonb
language plpgsql stable security definer set search_path to 'public', 'app_private' as $$
declare s app_private.milk_check_state; r text[] := '{}'; last_day date;
begin
  select * into s from app_private.milk_check_state where id = 1;
  if not found then
    return jsonb_build_object('state', 'never', 'reasons', jsonb_build_array('сверка ещё ни разу не выполнялась'), 'ran_at', null);
  end if;
  if s.ran_at < now() - interval '2 hours' then r := array_append(r, 'сверка не запускалась больше 2 часов'); end if;
  if s.onec_docs = 0 then r := array_append(r, 'нет документов один-эс с молоком'); end if;
  if s.src_rows + s.entry_rows = 0 then r := array_append(r, 'нет данных таблицы «Молоко» и накладных сайта'); end if;
  if s.onec_docs > 0 and (s.onec_last_at is null or s.onec_last_at < now() - interval '2 days') then
    r := array_append(r, 'один-эс не присылал документы больше 2 дней'); end if;
  -- Ревью Дота 23.12: свежая загрузка старых документов не делает один-эс свежим — смотрим даты самих документов.
  if s.onec_docs > 0 and s.onec_last_day < (now() at time zone 'Europe/Kyiv')::date - 3 then
    r := array_append(r, 'последний документ один-эс старше 3 дней'); end if;
  last_day := greatest(s.src_last_day, s.entry_last_day);
  if s.src_rows + s.entry_rows > 0 and last_day < (now() at time zone 'Europe/Kyiv')::date - 3 then
    r := array_append(r, 'последние данные таблицы и сайта старше 3 дней'); end if;
  -- Покрытие: стороны должны доходить примерно до одной даты, иначе свежие дни одной стороны сравнивать не с чем.
  if s.onec_docs > 0 and s.src_rows + s.entry_rows > 0 and abs(s.onec_last_day - last_day) > 2 then
    r := array_append(r, 'один-эс и таблица/сайт заполнены по разные даты'); end if;
  if s.incomplete > 0 then
    r := array_append(r, 'есть поставки без веса или суммы'); end if;
  return jsonb_build_object(
    'state', case when s.onec_docs = 0 or s.src_rows + s.entry_rows = 0 then 'empty'
                  when cardinality(r) > 0 then 'stale' else 'ok' end,
    'reasons', to_jsonb(r), 'ran_at', s.ran_at,
    'onec_last_day', s.onec_last_day, 'data_last_day', last_day);
end $$;
revoke all on function app_private.milk_check_health() from public, anon, authenticated;

create or replace function app_private.milk_check_refresh() returns integer
language plpgsql security definer set search_path to 'public', 'app_private' as $function$
declare arch date; n int; v_onec int; v_onec_at timestamptz; v_onec_day date; v_src int; v_src_day date; v_ent int; v_ent_day date;
begin
  select count(*), max(r.at), max((r.data->>'Дата')::date) into v_onec, v_onec_at, v_onec_day
    from public.onec_raw r
    where r.meta='Документ.ПоступлениеТоваровУслуг' and not r.removed and r.data ? 'ТЧ.Молоко'
      and jsonb_array_length(coalesce(r.data->'ТЧ.Молоко','[]'::jsonb)) > 0
      and coalesce((r.data->>'Проведен')::boolean,false) and not coalesce((r.data->>'ПометкаУдаления')::boolean,false)
      and (r.data->>'Дата')::date >= '2026-01-01';
  select count(*), max(day) into v_src, v_src_day from app_private.milk_source
    where tab=0 and day>='2026-01-01' and coalesce(btrim(cells->>2),'')<>'';
  select count(*), max(day) into v_ent, v_ent_day from app_private.milk_entry
    where tab=0 and void_at is null and day>='2026-01-01';

  insert into app_private.milk_check_state as st(id, ran_at, onec_docs, onec_last_at, onec_last_day, src_rows, src_last_day, entry_rows, entry_last_day, skipped)
  values (1, now(), v_onec, v_onec_at, v_onec_day, v_src, v_src_day, v_ent, v_ent_day, v_onec = 0 or v_src + v_ent = 0)
  on conflict (id) do update set ran_at=excluded.ran_at, onec_docs=excluded.onec_docs, onec_last_at=excluded.onec_last_at,
    onec_last_day=excluded.onec_last_day, src_rows=excluded.src_rows, src_last_day=excluded.src_last_day,
    entry_rows=excluded.entry_rows, entry_last_day=excluded.entry_last_day, skipped=excluded.skipped, incomplete=0;

  -- Одна из сторон пуста (обмен не дошёл, таблица не загрузилась): сравнивать не с чем, список не трогаем.
  if v_onec = 0 or v_src + v_ent = 0 then
    select count(*) into n from app_private.milk_check where status='open';
    return n;
  end if;

  select max(day) into arch from app_private.milk_source where tab=0;
  create temp table _mc on commit drop as
  with c as (
    select split_part(r.data->>'Контрагент',':',2) as p, (r.data->>'Дата')::date as d,
      string_agg(distinct r.data->>'Номер', ', ') as docs,
      min(split_part(r.data->>'ДоговорКонтрагента',':',2)) as contract,
      round(sum(nullif(l->>'НатКГ','')::numeric),3) as kg, round(sum(nullif(l->>'СуммаМолоко','')::numeric),2) as sm,
      bool_or(coalesce(l->>'НатКГ','')='' or coalesce(l->>'СуммаМолоко','')='') as miss
    from public.onec_raw r, jsonb_array_elements(r.data->'ТЧ.Молоко') l
    where r.meta='Документ.ПоступлениеТоваровУслуг' and not r.removed
      and coalesce((r.data->>'Проведен')::boolean,false) and not coalesce((r.data->>'ПометкаУдаления')::boolean,false)
      and (r.data->>'Дата')::date >= '2026-01-01'
    group by 1,2),
  ta as (
    select coalesce(m.partner_1c, 'nm:'||btrim(s.cells->>2)) as p, s.day as d,
      round(sum(nullif(s.cells->>5,'')::numeric),3) as kg, round(sum(nullif(s.cells->>15,'')::numeric),2) as sm, 'таблица' as src,
      bool_or(coalesce(s.cells->>5,'')='' or coalesce(s.cells->>15,'')='') as miss,
      min(btrim(s.cells->>2)) as nm
    from app_private.milk_source s left join app_private.milk_name_map m on m.name=btrim(s.cells->>2)
    where s.tab=0 and s.day>='2026-01-01' and coalesce(btrim(s.cells->>2),'')<>''
    group by 1,2),
  ts as (
    select coalesce(md.partner_1c, m.partner_1c, 'nm:'||btrim(e.cells->>2)) as p, e.day as d,
      round(sum(nullif(e.cells->>5,'')::numeric),3) as kg, round(sum(nullif(e.cells->>15,'')::numeric),2) as sm, 'сайт' as src,
      bool_or(coalesce(e.cells->>5,'')='' or coalesce(e.cells->>15,'')='') as miss,
      min(coalesce(md.partner_name, btrim(e.cells->>2))) as nm
    from app_private.milk_entry e
      left join app_private.milk_doc md on md.id=e.doc_id
      left join app_private.milk_name_map m on m.name=btrim(e.cells->>2)
    where e.tab=0 and e.void_at is null and e.day>='2026-01-01'
    group by 1,2),
  t as (
    select p, d, sum(kg) kg, sum(sm) sm, string_agg(distinct src, '+') src, min(nm) nm, bool_or(miss) miss
    from (select p, d, kg, sm, src, nm, miss from ta union all select p, d, kg, sm, src, nm, miss from ts) u group by 1,2),
  j as (
    select coalesce(c.p,t.p) p, coalesce(c.d,t.d) d, c.docs, c.contract, c.kg c_kg, c.sm c_sum, t.kg t_kg, t.sm t_sum, coalesce(t.src,'') src, t.nm,
      c.p is not null and t.p is not null and (coalesce(c.miss,false) or coalesce(t.miss,false)) miss, c.p is null c_none, t.p is null t_none
    from c full join t on t.p=c.p and t.d=c.d)
  select j.p, j.d, j.docs, j.contract, j.c_kg, j.c_sum, j.t_kg, j.t_sum, j.src, j.nm,
    case
      when j.miss then 'неполные данные'   -- ревью Дота 23.12: пустые вес или сумма — не «сходится»
      when j.c_none then 'нет в один-эс'
      when j.t_none then case when arch is null or j.d>arch then 'нет на сайте' else 'нет в таблице' end
      when abs(j.c_kg-j.t_kg)>0.5 then 'вес'
      when abs(j.c_sum-j.t_sum)>1 then 'цена'
    end kind
  from j;

  delete from _mc where kind is null or (kind='нет в один-эс' and d > current_date-2);
  update app_private.milk_check_state set incomplete = (select count(*) from _mc where kind='неполные данные') where id = 1;

  insert into app_private.milk_check as k(key,partner_1c,partner_name,day,docs,contract_1c,c_kg,c_sum,t_kg,t_sum,t_src,kind,sig)
  select x.p||'|'||x.d, case when x.p like 'nm:%' then null else x.p end,
    coalesce(op.name, x.nm, substr(x.p,4)), x.d, coalesce(x.docs,''),
    coalesce(x.contract, op.main_contract_1c), x.c_kg, x.c_sum, x.t_kg, x.t_sum, x.src, x.kind,
    md5(concat_ws('|',x.kind,x.c_kg,x.c_sum,x.t_kg,x.t_sum))
  from _mc x left join public.onec_partners op on op.code_1c=x.p
  on conflict (key) do update set
    partner_name=excluded.partner_name, docs=excluded.docs, contract_1c=excluded.contract_1c,
    c_kg=excluded.c_kg, c_sum=excluded.c_sum, t_kg=excluded.t_kg, t_sum=excluded.t_sum, t_src=excluded.t_src,
    kind=excluded.kind, sig=excluded.sig, updated_at=now(),
    status=case when k.sig<>excluded.sig or k.status='gone' then 'open' else k.status end,
    verdict=case when k.sig<>excluded.sig or k.status='gone' then null else k.verdict end,
    resolved_by=case when k.sig<>excluded.sig or k.status='gone' then null else k.resolved_by end,
    resolved_at=case when k.sig<>excluded.sig or k.status='gone' then null else k.resolved_at end
  where k.sig<>excluded.sig or k.status='gone' or k.docs<>excluded.docs;

  update app_private.milk_check k set status='gone', updated_at=now()
  where k.status<>'gone' and not exists (select 1 from _mc x where x.p||'|'||x.d=k.key);

  select count(*) into n from app_private.milk_check where status='open';
  return n;
end $function$;

create or replace function app_private.milk_check_fn(p jsonb) returns jsonb
language plpgsql security definer set search_path to 'public', 'app_private' as $function$
declare uid uuid := auth.uid(); a text := coalesce(p->>'action','list'); r app_private.milk_check; resp uuid; h jsonb;
begin
  if uid is null or not app_private.acc_view('milk.check') then raise exception 'forbidden'; end if;   -- как в миграции прав
  h := app_private.milk_check_health();
  if a='count' then
    return jsonb_build_object('open',(select count(*) from app_private.milk_check where status='open'),
      'mine',(select count(*) from app_private.milk_check k left join app_private.recon_eff e on e.contract=k.contract_1c
              where k.status='open' and e.resp=uid),
      'health', h);
  elsif a='list' then
    return jsonb_build_object('rows', coalesce((select jsonb_agg(jsonb_build_object(
        'key',k.key,'day',k.day,'partner',k.partner_name,'docs',k.docs,'c_kg',k.c_kg,'c_sum',k.c_sum,
        't_kg',k.t_kg,'t_sum',k.t_sum,'src',k.t_src,'kind',k.kind,'status',k.status,'verdict',k.verdict,'note',k.note,
        'resolved_at',k.resolved_at,'mine',coalesce(e.resp=uid,false),
        'resp',case when app_private.is_owner() then (select u.full_name from public.app_users u where u.user_id=e.resp) end,
        'can',(app_private.milk_can_edit() and (e.resp is null or e.resp=uid or app_private.is_owner())))
        order by (k.status='open') desc, k.day desc, k.partner_name)
      from app_private.milk_check k left join app_private.recon_eff e on e.contract=k.contract_1c
      where k.status<>'gone' and (coalesce((p->>'all')::boolean,false) or k.status='open')), '[]'::jsonb),
      'checked_at', h->'ran_at',            -- время последнего запуска сверки (раньше — последнего изменения строки)
      'health', h);
  elsif a='resolve' then
    if not app_private.milk_can_edit() then raise exception 'forbidden'; end if;
    select * into r from app_private.milk_check where key=p->>'key' and status='open' for update;
    if not found then raise exception 'not_found'; end if;
    select e.resp into resp from app_private.recon_eff e where e.contract=r.contract_1c;
    if resp is not null and resp<>uid and not app_private.is_owner() then raise exception 'not_responsible'; end if;
    if coalesce(p->>'verdict','') not in ('Верно в один-эс','Верно в таблице','Исправлено') then raise exception 'bad_verdict'; end if;
    if length(btrim(coalesce(p->>'note','')))<3 then raise exception 'note_required'; end if;
    update app_private.milk_check set status='ok', verdict=p->>'verdict', note=btrim(p->>'note'),
      resolved_by=uid, resolved_at=now() where key=r.key;
    return jsonb_build_object('ok',true);
  end if;
  raise exception 'unknown_action';
end $function$;
