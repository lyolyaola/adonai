-- Оля 21.12: «за раз всё выгрузили, настроили выгрузку» — обработка шлёт из один-эс всё как есть:
-- все справочники со всеми полями и вкладками, все документы (касса, банк, накладные на молоко, взаимозачёты…),
-- выбранные регистры сведений и, если включить, проводки. Что и с какой даты брать — настройка на Адонае,
-- в Конфигуратор второй раз идти не нужно. Хранится отдельно (onec_raw) и ничего в учёте Адоная само не меняет:
-- касса, банк и сотрудники Адоная не задваиваются, перенос в них — отдельным шагом по слову Оли.

alter table app_private.exchange_1c_settings
  add column if not exists raw_docs_from date not null default date '2026-12-01',
  add column if not exists raw_regs text[] not null default array['РегистрСведений.ЗначенияСвойствОбъектов','РегистрСведений.КатегорииОбъектов',
    'РегистрСведений.КонтактнаяИнформация','РегистрСведений.КурсыВалют','РегистрСведений.ЦеныНоменклатуры','РегистрСведений.ЦеныНоменклатурыКонтрагентов'],
  add column if not exists raw_skip text[] not null default array['Справочник.ХранилищеДополнительнойИнформации','Справочник.Файлы','Справочник.ВерсииФайлов'],
  add column if not exists raw_buh text[] not null default '{}';

create table if not exists public.onec_raw (
  meta text not null, id text not null, kind text not null, data jsonb not null, doc_at timestamptz,
  removed boolean not null default false, at timestamptz not null default now(), primary key (meta, id));
create index if not exists onec_raw_doc on public.onec_raw (meta, doc_at) where kind = 'doc';
create table if not exists public.onec_raw_buh (
  meta text not null, rec text not null, line int not null, period timestamptz, data jsonb not null,
  at timestamptz not null default now(), primary key (meta, rec, line));
create index if not exists onec_raw_buh_period on public.onec_raw_buh (meta, period);

alter table public.onec_raw enable row level security;
alter table public.onec_raw_buh enable row level security;
drop policy if exists onec_raw_read on public.onec_raw;
create policy onec_raw_read on public.onec_raw for select to authenticated using (app_private.is_boss());
drop policy if exists onec_raw_buh_read on public.onec_raw_buh;
create policy onec_raw_buh_read on public.onec_raw_buh for select to authenticated using (app_private.is_boss());
drop policy if exists mfa_gate on public.onec_raw;
create policy mfa_gate on public.onec_raw as restrictive for all to authenticated using ((select app_private.aal_ok())) with check ((select app_private.aal_ok()));
drop policy if exists mfa_gate on public.onec_raw_buh;
create policy mfa_gate on public.onec_raw_buh as restrictive for all to authenticated using ((select app_private.aal_ok())) with check ((select app_private.aal_ok()));
revoke insert, update, delete on public.onec_raw, public.onec_raw_buh from anon, authenticated;

-- Время из один-эс (без пояса, киевское).
create or replace function app_private.ts1c(t text) returns timestamptz language sql immutable set search_path to '' as $$
  select case when t ~ '^\d{4}-\d{2}-\d{2}' and left(t, 4) > '1900' then (replace(left(t, 19), 'T', ' ')::timestamp at time zone 'Europe/Kyiv') end $$;

-- Что брать: обработка спрашивает это у Адоная при каждом запуске.
create or replace function public.exchange_1c_config() returns text language sql stable security definer set search_path to '' as $$
  select 'docs_from=' || to_char(s.raw_docs_from, 'YYYY-MM-DD') || chr(10)
    || coalesce((select string_agg('reg=' || x, chr(10)) from unnest(s.raw_regs) x) || chr(10), '')
    || coalesce((select string_agg('skip=' || x, chr(10)) from unnest(s.raw_skip) x) || chr(10), '')
    || coalesce((select string_agg('buh=' || x, chr(10)) from unnest(s.raw_buh) x) || chr(10), '')
    || 'end=1'
  from app_private.exchange_1c_settings s where s.id = 1 $$;
revoke all on function public.exchange_1c_config() from public, anon, authenticated;
grant execute on function public.exchange_1c_config() to service_role;

create or replace function app_private.exchange_1c_apply_raw(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare n int := 0; m text; k text; ids text[]; a timestamptz; b timestamptz;
begin
  k := coalesce(p->>'kind', p->>'raw_final', '');
  a := (nullif(p->>'from', '')::date)::timestamp at time zone 'Europe/Kyiv';
  b := (nullif(p->>'to', '')::date + 1)::timestamp at time zone 'Europe/Kyiv';
  if p ? 'raw' then
    m := p->>'raw';
    insert into public.onec_raw (meta, id, kind, data, doc_at, removed, at)
    select m, case when k = 'reg' then md5(x->>'id') else x->>'id' end, k, x->'d',
      case k when 'doc' then app_private.ts1c(x->'d'->>'Дата') when 'reg' then app_private.ts1c(x->'d'->>'Период') end, false, now()
    from jsonb_array_elements(coalesce(p->'rows', '[]')) x where coalesce(x->>'id', '') <> ''
    on conflict (meta, id) do update set data = excluded.data, doc_at = excluded.doc_at, kind = excluded.kind, removed = false, at = now()
    where public.onec_raw.data is distinct from excluded.data or public.onec_raw.removed;
    get diagnostics n = row_count;
    return jsonb_build_object('rows', jsonb_array_length(coalesce(p->'rows', '[]')), 'changed', n,
      'note', format('%s: %s, изменено %s', left(m, 80), jsonb_array_length(coalesce(p->'rows', '[]')), n));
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
      update public.onec_raw r set removed = true, at = now() where r.kind = 'doc' and not r.removed and r.doc_at >= a and r.doc_at < b and not (r.meta = any(ids));
    else
      update public.onec_raw r set removed = true, at = now() where r.kind = k and not r.removed and not (r.meta = any(ids));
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
end $$;
revoke all on function app_private.exchange_1c_apply_raw(jsonb) from public, anon, authenticated;

do $$ declare d text; begin
  d := pg_get_functiondef('public.exchange_1c_apply(jsonb)'::regprocedure);
  if position('exchange_1c_apply_raw' in d) = 0 then
    d := replace(d, '  if p ? ''persons'' or p ? ''staff'' then',
      '  if p ? ''raw'' or p ? ''raw_seen'' or p ? ''raw_final'' or p ? ''raw_buh'' or p ? ''raw_buh_seen'' or p ? ''raw_stats'' then' || chr(10)
      || '    return app_private.exchange_1c_apply_raw(p);' || chr(10) || '  end if;' || chr(10) || '  if p ? ''persons'' or p ? ''staff'' then');
    if position('exchange_1c_apply_raw' in d) = 0 then raise exception 'route not patched'; end if;
    execute d;
  end if;
end $$;
