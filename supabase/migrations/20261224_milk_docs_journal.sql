-- MILK-DOCS-001 (24.12.2026). Журнал «Накладные на молоко»: накладные один-эс и накладные сайта вместе.
-- Причина пустого журнала: он читал только app_private.milk_doc (накладные, внесённые на сайте), а накладные один-эс лежат в public.onec_raw.
-- Документы один-эс не копируются и не меняются: журнал их только показывает. milk_doc_fn (создание, просмотр, аннулирование на сайте) не тронута.
-- Одна и та же поставка в двух системах не склеивается сама: совпали поставщик и день — это подсказка «проверьте», связь ставит человек.
-- Откат: supabase/ops/milk_docs_journal/rollback.sql
do $$ begin
  if to_regprocedure('app_private.acc_view(text)') is null or to_regprocedure('app_private.onec_raw_access(text,jsonb)') is null
     or to_regprocedure('app_private.out_mask(jsonb)') is null then
    raise exception 'milk_docs_journal: сначала миграции прав (20261223_access_areas, 20261223_onec_doc_access)'; end if;
end $$;

create table if not exists app_private.milk_doc_link (
  id bigint generated always as identity primary key,
  doc_id bigint not null references app_private.milk_doc(id),
  onec_id text not null,
  linked_by uuid not null, linked_at timestamptz not null default now(),
  off_by uuid, off_at timestamptz);
create unique index if not exists milk_doc_link_doc on app_private.milk_doc_link(doc_id) where off_at is null;
create unique index if not exists milk_doc_link_onec on app_private.milk_doc_link(onec_id) where off_at is null;
alter table app_private.milk_doc_link enable row level security;
revoke all on app_private.milk_doc_link from public, anon, authenticated;
comment on table app_private.milk_doc_link is 'Связь накладной сайта с накладной один-эс (та же поставка). Ставит человек; снятая связь остаётся в истории (off_at).';

-- число из текста один-эс: пусто или не число -> null, а не ноль и не ошибка
create or replace function app_private.milk_num(v text) returns numeric language sql immutable set search_path to '' as $f$
  select case when btrim(v) ~ '^-?[0-9]+([.][0-9]+)?$' then btrim(v)::numeric end $f$;

-- причина аннулирования — свободный текст: общая маска ответа закрывает её без права на комментарии (Дот, 24.12.2026).
-- То же делает 20261224_visibility_fix.sql; порядок выпуска не важен.
do $do$
declare d text; o text;
begin
  if not app_private.out_mask_keys('free') @> array['void_note'] then
    o := pg_get_functiondef('app_private.out_mask_keys(text)'::regprocedure);
    d := replace(o, '''bank_error'']', '''bank_error'',''void_note'',''void'']');
    if d = o then raise exception 'milk_docs_journal: out_mask_keys изменилась'; end if; execute d;
  end if;
end $do$;

create or replace function app_private.milk_docs_fn(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare
  M constant text := 'Документ.ПоступлениеТоваровУслуг';
  uid uuid := auth.uid(); act text := coalesce(p->>'action', 'journal'); td date := (now() at time zone 'Europe/Kyiv')::date;
  a date; b date; q text := nullif(btrim(coalesce(p->>'q', '')), ''); src text := coalesce(nullif(p->>'src', ''), 'all');
  f_cp text := nullif(p->>'cp', ''); f_org text := nullif(p->>'org', ''); f_dept text := nullif(p->>'dept', ''); f_wh text := nullif(p->>'wh', '');
  lim int := least(greatest(coalesce((p->>'lim')::int, 100), 1), 200); off int := greatest(coalesce((p->>'off')::int, 0), 0);
  can_doc boolean; all_wh boolean; orgs text[]; cpq text[]; res jsonb; d app_private.milk_doc; r public.onec_raw;
begin
  if uid is null or not app_private.acc_view('milk.docs') then raise exception 'not_allowed' using errcode = '42501'; end if;
  can_doc := app_private.acc_view('doc.receipt');  -- то же право, что у «Поступления товаров и услуг»

  if act in ('link', 'unlink') then
    if not app_private.milk_can_edit() then raise exception 'read_only' using errcode = '42501'; end if;
    select * into d from app_private.milk_doc where id = (p->>'doc')::bigint for update;
    if not found then raise exception 'not_found'; end if;
    if act = 'unlink' then
      -- снять связь может только тот, кому открыта и накладная один-эс
      select o.* into r from app_private.milk_doc_link l join public.onec_raw o on o.meta = M and o.id = l.onec_id where l.doc_id = d.id and l.off_at is null;
      if r.id is not null and app_private.onec_raw_access(M, r.data) <> 'full' then raise exception 'not_allowed' using errcode = '42501'; end if;
      update app_private.milk_doc_link set off_at = now(), off_by = uid where doc_id = d.id and off_at is null;
      return jsonb_build_object('ok', found);
    end if;
    if d.void_at is not null then raise exception 'milk_void'; end if;
    select * into r from public.onec_raw o where o.meta = M and o.kind = 'doc' and o.id = p->>'onec' and not o.removed;
    if r.id is null then raise exception 'not_found'; end if;
    if app_private.onec_raw_access(M, r.data) <> 'full' then raise exception 'not_allowed' using errcode = '42501'; end if;
    if jsonb_typeof(r.data->'ТЧ.Молоко') is distinct from 'array' or r.data->'ТЧ.Молоко' = '[]'
       or not coalesce((r.data->>'Проведен')::boolean, false) or coalesce((r.data->>'ПометкаУдаления')::boolean, false) then raise exception 'milk_onec_state'; end if;
    if split_part(r.data->>'Контрагент', ':', 2) is distinct from d.partner_1c then raise exception 'milk_partner'; end if;
    begin
      insert into app_private.milk_doc_link(doc_id, onec_id, linked_by) values (d.id, r.id, uid);
    exception when unique_violation then raise exception 'milk_linked'; end;
    return jsonb_build_object('ok', true);
  end if;
  if act <> 'journal' then raise exception 'unknown_action'; end if;

  if src not in ('all', '1c', 'site') then raise exception 'bad_source'; end if;
  a := coalesce(nullif(p->>'a', '')::date, td - 10); b := coalesce(nullif(p->>'b', '')::date, td);
  if b < a or b - a > 366 then raise exception 'bad_period'; end if;
  orgs := app_private.my_orgs_1c(); all_wh := app_private.wh_ok('*');
  if q is not null then
    select coalesce(array_agg(code_1c), '{}') into cpq from (select code_1c from public.onec_partners
      where position(lower(q) in lower(name)) > 0 or code = q or edrpou = q or inn = q limit 500) z;
  end if;

  with c0 as materialized (  -- накладные один-эс с молоком; чужая организация или закрытый склад — строки нет, как в «Поступлениях»
    select o.id, o.doc_at, o.data, split_part(o.data->>'Организация', ':', 2) org, split_part(o.data->>'Контрагент', ':', 2) cp
      from public.onec_raw o
     where src <> 'site' and o.meta = M and o.kind = 'doc' and not o.removed
       and o.doc_at >= a::timestamp at time zone 'Europe/Kyiv' and o.doc_at < (b + 1)::timestamp at time zone 'Europe/Kyiv'
       and jsonb_typeof(o.data->'ТЧ.Молоко') = 'array' and o.data->'ТЧ.Молоко' <> '[]'
       and split_part(o.data->>'Организация', ':', 2) = any (orgs)
       and (all_wh or app_private.onec_wh_all_ok(o.data))),
  c as materialized (
    select '1c'::text s, c0.id, c0.data->>'Номер' no, c0.doc_at at, (c0.doc_at at time zone 'Europe/Kyiv')::date as day, c0.cp, c0.org,
           nullif(split_part(c0.data->>'Подразделение', ':', 2), '') dept,
           nullif(split_part(coalesce(nullif(c0.data->>'СкладОрдер', ''), c0.data->>'Склад'), ':', 2), '') wh,
           nullif(split_part(c0.data->>'ДоговорКонтрагента', ':', 2), '') contract,
           case when coalesce((c0.data->>'ПометкаУдаления')::boolean, false) then 'deleted' when not coalesce((c0.data->>'Проведен')::boolean, false) then 'unposted' else 'ok' end st,
           l.kg, l.sm, l.fat, l.n, l.miss, app_private.milk_num(c0.data->>'СуммаДокумента') doc_sum, null::text void, null::text tariff
      from c0 cross join lateral (
        select nullif(sum(x.kg), 0) kg, nullif(sum(x.sm), 0) sm, round(sum(x.kg * x.fat) / nullif(sum(x.kg) filter (where x.fat is not null), 0), 2) fat, count(*)::int n,
               bool_or(coalesce(x.kg, 0) = 0 or coalesce(x.sm, 0) = 0) miss
          from (select app_private.milk_num(e->>'НатКГ') kg, app_private.milk_num(e->>'СуммаМолоко') sm, app_private.milk_num(e->>'Жирность') fat
                  from jsonb_array_elements(c0.data->'ТЧ.Молоко') e) x) l),
  w as materialized (  -- накладные, внесённые на сайте
    select 'site'::text s, m.id::text id, m.no, m.at, m.day, m.partner_1c cp, null::text org, null::text dept, null::text wh, m.contract_1c contract,
           case when m.void_at is null then 'ok' else 'void' end st, l.kg, l.sm, l.fat, l.n, l.miss, null::numeric doc_sum, m.void_note void, m.tariff,
           m.partner_name, m.contract_name, m.warehouse
      from app_private.milk_doc m cross join lateral (
        select nullif(sum(x.kg), 0) kg, nullif(sum(x.sm), 0) sm, round(sum(x.kg * x.fat) / nullif(sum(x.kg) filter (where x.fat is not null), 0), 2) fat, count(*)::int n,
               bool_or(coalesce(x.kg, 0) = 0 or coalesce(x.sm, 0) = 0) miss
          from (select app_private.milk_num(e.cells->>5) kg, app_private.milk_num(e.cells->>15) sm, app_private.milk_num(e.cells->>6) fat
                  from app_private.milk_entry e where e.doc_id = m.id) x) l
     where src <> '1c' and m.day between a and b),
  u as materialized (
    select s, id, no, at, day, cp, org, dept, wh, contract, st, kg, sm, fat, n, miss, doc_sum, void, tariff, null::text pn, null::text cn, null::text wn from c
     where (f_cp is null or (can_doc and cp = f_cp)) and (f_org is null or (can_doc and org = f_org)) and (f_dept is null or (can_doc and dept = f_dept)) and (f_wh is null or (can_doc and wh = f_wh))
       and (q is null or position(lower(q) in lower(no)) > 0 or (can_doc and cp = any (cpq)))
    union all
    select s, id, no, at, day, cp, org, dept, wh, contract, st, kg, sm, fat, n, miss, doc_sum, void, tariff, partner_name, contract_name, warehouse from w
     where (f_cp is null or cp = f_cp) and f_org is null and f_dept is null and f_wh is null
       and (q is null or position(lower(q) in lower(no)) > 0 or position(lower(q) in lower(partner_name)) > 0)),
  pg as (select * from u order by at desc, s, id desc offset off limit lim)
  select jsonb_build_object('a', a, 'b', b, 'off', off, 'lim', lim, 'n', (select count(*) from u), 'can_doc', can_doc,
    -- итоги отдельно по источникам: общего итога нет, чтобы одну поставку не посчитать дважды
    'totals', (select coalesce(jsonb_object_agg(s, t), '{}') from (select s, case when s = '1c' and not can_doc then jsonb_build_object('n', count(*), 'locked', true)
        else jsonb_build_object('n', count(*) filter (where st = 'ok'), 'off', count(*) filter (where st <> 'ok'), 'kg', sum(kg) filter (where st = 'ok'), 'sum', sum(sm) filter (where st = 'ok'),
          'miss', count(*) filter (where st = 'ok' and miss)) end t from u group by s) z),
    'linked', (select count(*) from u join app_private.milk_doc_link k on k.off_at is null and u.s = 'site' and k.doc_id = u.id::bigint),
    'facets', case when can_doc then jsonb_build_object(
      'org', (select coalesce(jsonb_agg(jsonb_build_object('id', v, 'name', app_private.onec_ref_name('Справочник.Организации:' || v)) order by v), '[]') from (select distinct org v from c) z),
      'dept', (select coalesce(jsonb_agg(jsonb_build_object('id', v, 'name', app_private.onec_ref_name(k || ':' || v)) order by v), '[]') from (select distinct split_part(data->>'Подразделение', ':', 1) k, split_part(data->>'Подразделение', ':', 2) v from c0) z where v <> ''),
      'wh', (select coalesce(jsonb_agg(jsonb_build_object('id', v, 'name', coalesce(app_private.onec_ref_name('Справочник.Склады:' || v), (select h.name from public.onec_warehouses h where h.code_1c = v limit 1))) order by v), '[]') from (select distinct wh v from c where wh is not null) z)) end,
    'rows', (select coalesce(jsonb_agg(case when pg.s = '1c' and not can_doc
        then jsonb_build_object('src', '1c', 'id', pg.id, 'no', pg.no, 'at', pg.at, 'locked', true)
        else jsonb_strip_nulls(jsonb_build_object('src', pg.s, 'id', pg.id, 'no', pg.no, 'at', pg.at, 'status', pg.st, 'void_note', pg.void, 'lines', pg.n, 'miss', nullif(pg.miss, false),
          'partner', coalesce(pg.pn, app_private.onec_cp_name('Справочник.Контрагенты:' || pg.cp)), 'cp_del', nullif(pg.s = '1c' and app_private.onec_cp_del('Справочник.Контрагенты:' || pg.cp), false),
          'org', app_private.onec_ref_name('Справочник.Организации:' || pg.org),
          'dept', (select app_private.onec_ref_name(z.data->>'Подразделение') from c0 z where pg.s = '1c' and z.id = pg.id),
          'wh', coalesce(pg.wn, app_private.onec_ref_name('Справочник.Склады:' || pg.wh), (select h.name from public.onec_warehouses h where h.code_1c = pg.wh limit 1)),
          'contract', coalesce(nullif(pg.cn, ''), app_private.onec_ref_name('Справочник.ДоговорыКонтрагентов:' || pg.contract)), 'tariff', pg.tariff,
          'kg', pg.kg, 'fat', pg.fat, 'sum', pg.sm, 'doc_sum', case when abs(pg.doc_sum - pg.sm) > 0.05 then pg.doc_sum end,
          -- подтверждённая человеком связь: вторая накладная той же поставки
          'link', case when pg.s = '1c'
            then (select jsonb_build_object('src', 'site', 'id', m.id::text, 'no', m.no, 'status', case when m.void_at is null then 'ok' else 'void' end,
                    'kg', (select nullif(sum(app_private.milk_num(e.cells->>5)), 0) from app_private.milk_entry e where e.doc_id = m.id), 'sum', m.total)
                    from app_private.milk_doc_link k join app_private.milk_doc m on m.id = k.doc_id where k.onec_id = pg.id and k.off_at is null)
            else (select case when o.id is null or o.removed then jsonb_build_object('src', '1c', 'gone', true)
                      when app_private.onec_raw_access(M, o.data) <> 'full' then jsonb_build_object('src', '1c', 'locked', true)
                      else jsonb_build_object('src', '1c', 'id', o.id, 'no', o.data->>'Номер',
                        'status', case when coalesce((o.data->>'ПометкаУдаления')::boolean, false) then 'deleted' when not coalesce((o.data->>'Проведен')::boolean, false) then 'unposted' else 'ok' end,
                        'kg', (select nullif(sum(app_private.milk_num(e->>'НатКГ')), 0) from jsonb_array_elements(o.data->'ТЧ.Молоко') e),
                        'sum', (select nullif(sum(app_private.milk_num(e->>'СуммаМолоко')), 0) from jsonb_array_elements(o.data->'ТЧ.Молоко') e)) end
                    from app_private.milk_doc_link k left join public.onec_raw o on o.meta = M and o.id = k.onec_id where k.doc_id = pg.id::bigint and k.off_at is null) end,
          -- подсказка: тот же поставщик и тот же день, связи нет. Ничего не склеивает
          'maybe', case when can_doc and pg.s = 'site' and pg.st = 'ok' and not exists (select 1 from app_private.milk_doc_link k where k.doc_id = pg.id::bigint and k.off_at is null)
            then (select jsonb_agg(jsonb_build_object('id', o.id, 'no', o.data->>'Номер',
                      'kg', (select nullif(sum(app_private.milk_num(e->>'НатКГ')), 0) from jsonb_array_elements(o.data->'ТЧ.Молоко') e),
                      'sum', (select nullif(sum(app_private.milk_num(e->>'СуммаМолоко')), 0) from jsonb_array_elements(o.data->'ТЧ.Молоко') e)) order by o.doc_at)
                    from public.onec_raw o where o.meta = M and o.kind = 'doc' and not o.removed
                     and o.doc_at >= pg.day::timestamp at time zone 'Europe/Kyiv' and o.doc_at < (pg.day + 1)::timestamp at time zone 'Europe/Kyiv'
                     and split_part(o.data->>'Контрагент', ':', 2) = pg.cp and jsonb_typeof(o.data->'ТЧ.Молоко') = 'array' and o.data->'ТЧ.Молоко' <> '[]'
                     and coalesce((o.data->>'Проведен')::boolean, false) and not coalesce((o.data->>'ПометкаУдаления')::boolean, false)
                     and app_private.onec_raw_access(M, o.data) = 'full'
                     and not exists (select 1 from app_private.milk_doc_link k where k.onec_id = o.id and k.off_at is null)) end)) end
        order by pg.at desc, pg.s, pg.id desc), '[]') from pg)) into res;
  return res;
end $f$;
revoke all on function app_private.milk_docs_fn(jsonb), app_private.milk_num(text) from public, anon;
grant execute on function app_private.milk_docs_fn(jsonb) to authenticated;

create or replace function public.milk_docs(p jsonb default '{}'::jsonb) returns jsonb
language sql set search_path to '' as $f$ select app_private.out_mask(app_private.milk_docs_fn(p)) $f$;
revoke all on function public.milk_docs(jsonb) from public, anon;
grant execute on function public.milk_docs(jsonb) to authenticated;
notify pgrst, 'reload schema';
