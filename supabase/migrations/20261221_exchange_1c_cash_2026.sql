-- Касса с 1 января 2026 (Оля Dec 21): пока тариф бесплатный, старые документы (до raw_hold_before)
-- берём только по кассам из raw_hold_desks; при базе > 345 МБ старые не пишем вовсе.
-- raw_final по документам не снимает виды из raw_skip (иначе пропущенные виды помечались бы удалёнными).
alter table app_private.exchange_1c_settings
  add column if not exists raw_hold_before date,
  add column if not exists raw_hold_desks text[];

create or replace function app_private.exchange_1c_apply_raw(p jsonb)
 returns jsonb language plpgsql security definer set search_path to ''
as $function$
declare n int := 0; m text; k text; ids text[]; a timestamptz; b timestamptz;
  hb timestamptz; hd text[]; skip text[]; full_db boolean; held int := 0;
begin
  k := coalesce(p->>'kind', p->>'raw_final', '');
  a := (nullif(p->>'from', '')::date)::timestamp at time zone 'Europe/Kyiv';
  b := (nullif(p->>'to', '')::date + 1)::timestamp at time zone 'Europe/Kyiv';
  select s.raw_hold_before::timestamp at time zone 'Europe/Kyiv', s.raw_hold_desks, coalesce(s.raw_skip, '{}')
    into hb, hd, skip from app_private.exchange_1c_settings s where s.id = 1;
  if p ? 'raw' then
    m := p->>'raw';
    full_db := hb is not null and pg_database_size(current_database()) > 345 * 1024 * 1024;
    with x as (
      select case when k = 'reg' then md5(x->>'id') else x->>'id' end id, x->'d' d,
        case k when 'doc' then app_private.ts1c(x->'d'->>'Дата') when 'reg' then app_private.ts1c(x->'d'->>'Период') end t
      from jsonb_array_elements(coalesce(p->'rows', '[]')) x where coalesce(x->>'id', '') <> ''
    ), ok as (
      select * from x
      where not (k = 'doc' and hb is not null and x.t < hb
                 and (full_db or hd is null or coalesce(x.d->>'Касса', '') <> all(hd)))
    ), ins as (
      insert into public.onec_raw (meta, id, kind, data, doc_at, removed, at)
      select m, ok.id, k, ok.d, ok.t, false, now() from ok
      on conflict (meta, id) do update set data = excluded.data, doc_at = excluded.doc_at, kind = excluded.kind, removed = false, at = now()
      where public.onec_raw.data is distinct from excluded.data or public.onec_raw.removed
      returning 1
    )
    select (select count(*) from ins), (select count(*) from x) - (select count(*) from ok) into n, held;
    return jsonb_build_object('rows', jsonb_array_length(coalesce(p->'rows', '[]')), 'changed', n, 'held', held,
      'note', format('%s: %s, изменено %s%s', left(m, 80), jsonb_array_length(coalesce(p->'rows', '[]')), n,
        case when held > 0 then format(', отложено %s%s', held, case when full_db then ' (база почти полна)' else '' end) else '' end));
  elsif p ? 'raw_seen' then
    m := p->>'raw_seen';
    select array_agg(case when k = 'reg' then md5(v) else v end) into ids from jsonb_array_elements_text(coalesce(p->'ids', '[]')) v;
    ids := coalesce(ids, '{}');
    if k = 'reg' then
      delete from public.onec_raw r where r.meta = m and not (r.id = any(ids));
    elsif k = 'doc' then
      update public.onec_raw r set removed = true, at = now() where r.meta = m and not r.removed and r.doc_at >= a and r.doc_at < b and not (r.id = any(ids));
    else
      update public.onec_raw r set removed = true, at = now() where r.meta = m and not r.removed and not (r.id = any(ids));
    end if;
    get diagnostics n = row_count;
    return jsonb_build_object('removed', n, 'note', format('%s: всего %s, снято %s', left(m, 80), coalesce(array_length(ids, 1), 0), n));
  elsif p ? 'raw_final' then
    select array_agg(v) into ids from jsonb_array_elements_text(coalesce(p->'seen', '[]')) v;
    ids := coalesce(ids, '{}');
    if k = 'reg' then
      delete from public.onec_raw r where r.kind = 'reg' and not (r.meta = any(ids));
    elsif k = 'doc' then
      update public.onec_raw r set removed = true, at = now() where r.kind = 'doc' and not r.removed and r.doc_at >= a and r.doc_at < b
        and not (r.meta = any(ids)) and not (r.meta = any(skip));
    else
      update public.onec_raw r set removed = true, at = now() where r.kind = k and not r.removed and not (r.meta = any(ids)) and not (r.meta = any(skip));
    end if;
    get diagnostics n = row_count;
    return jsonb_build_object('removed', n, 'note', format('Итог (%s): видов с данными %s, снято %s', k, coalesce(array_length(ids, 1), 0), n));
  elsif p ? 'raw_buh' then
    m := p->>'raw_buh';
    delete from public.onec_raw_buh r where r.meta = m and r.rec in (select distinct x->>'rec' from jsonb_array_elements(coalesce(p->'rows', '[]')) x);
    insert into public.onec_raw_buh (meta, rec, line, period, data)
    select m, x->>'rec', coalesce((x->>'line')::int, 0), app_private.ts1c(x->'d'->>'Период'), x->'d'
    from jsonb_array_elements(coalesce(p->'rows', '[]')) x where coalesce(x->>'rec', '') <> ''
    on conflict (meta, rec, line) do update set period = excluded.period, data = excluded.data, at = now();
    get diagnostics n = row_count;
    return jsonb_build_object('rows', n, 'note', format('%s: проводок %s', left(m, 80), n));
  elsif p ? 'raw_buh_seen' then
    m := p->>'raw_buh_seen';
    select array_agg(v) into ids from jsonb_array_elements_text(coalesce(p->'recs', '[]')) v;
    delete from public.onec_raw_buh r where r.meta = m and r.period >= a and r.period < b and not (r.rec = any(coalesce(ids, '{}')));
    get diagnostics n = row_count;
    return jsonb_build_object('removed', n, 'note', format('%s: документов с проводками %s, снято проводок %s', left(m, 80), coalesce(array_length(ids, 1), 0), n));
  elsif p ? 'raw_stats' then
    insert into public.onec_doc_stats (name, title, n, since, at)
    select left(x->>'name', 120), left(x->>'title', 200), coalesce((x->>'n')::int, 0), null, now()
    from jsonb_array_elements(p->'raw_stats') x where coalesce(x->>'name', '') <> ''
    on conflict (name) do update set title = excluded.title, n = excluded.n, since = null, at = now();
    return jsonb_build_object('note', format('Сколько всего документов в один-эс: видов %s, документов %s',
      (select count(*) from public.onec_doc_stats s where s.n > 0), (select coalesce(sum(s.n), 0) from public.onec_doc_stats s)));
  end if;
  return jsonb_build_object('note', 'Нечего записывать');
end $function$;

-- Разовая выгрузка (после перехода на Pro, Оля Dec 21): документы с 01.01.2026, только ПКО и РКО, без ограничения по кассам.
-- Применено отдельным запросом; после загрузки вернуть raw_skip = '{}' и добавить остальные документы.
update app_private.exchange_1c_settings set
  raw_docs_from = date '2026-01-01', raw_hold_before = null, raw_hold_desks = null,
  raw_skip = (select array_agg(name order by name) from public.onec_doc_stats
              where name like 'Документ.%' and name not in ('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер')),
  updated_at = now()
where id = 1;
