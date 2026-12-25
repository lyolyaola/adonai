-- Лишняя видимость: три замечания Дота (Оля 24.12.2026: «Да, исправь на копии»). В рабочую базу — только по её отдельному слову.
-- 1. Молоко: причина аннулирования — свободный текст, без права «Видит комментарии и назначения платежей» её не отдаём.
--    «Аннулировано» теперь отдельный признак (void = true/false), текст причины — в void_note.
-- 2. Погрузочный лист: накладная, которая человеку не открыта целиком, не отдаётся совсем (раньше скрывались только суммы),
--    вместо неё счётчик «к которым нет доступа». Водитель на маршруте своей смены видит то же, что и раньше: без сумм.
-- 3. Там же: пустое или нечисловое поле один-эс — это «неизвестно» (null), а не ошибка и не ноль.
-- Ещё три ошибки, найденные тестовым стендом (Оля 24.12.2026: «Исправить все три»):
-- 4. Рейсы: пустая «СуммаДокумента» из один-эс роняла запись накладных в путевой лист и открытие смены. Теперь накладная
--    записывается, сумма — «неизвестно»; сумма точки, где есть такая накладная, тоже неизвестна (не занижаем).
-- 5. Касса, отбор «Контрагент»: предлагаются только контрагенты, люди и точки из тех касс и организаций, которые человек видит
--    в журнале. У кого открыт справочник «Контрагенты» (он общий) — всё как раньше.
-- 6. Молоко, «Расхождений нет» без ответа о сверке — исправлено на сайте (assets/milk.js).
-- Таблицы и данные не меняются. Откат: supabase/ops/visibility_fix/rollback.sql

create or replace function app_private.onec_num(v text) returns numeric language sql immutable set search_path to '' as $f$
  select case when z.x ~ '^-?[0-9]+([.][0-9]+)?$' then z.x::numeric end from (select replace(regexp_replace(v, '[\s\u00a0]', '', 'g'), ',', '.') x) z $f$;
revoke all on function app_private.onec_num(text) from public, anon, authenticated;

do $do$
declare d text; o text; k text[] := app_private.out_mask_keys('free');
begin
  -- маска: дописываем ключи к тем, что уже есть (другая ветка могла добавить свои)
  if not k @> array['void_note', 'void'] then
    d := pg_get_functiondef('app_private.out_mask_keys(text)'::regprocedure); o := d;
    d := replace(d, '''bank_error'']', '''bank_error'',''void_note'',''void'']');
    if d = o then raise exception 'visibility_fix: out_mask_keys изменилась'; end if; execute d;
  end if;

  d := pg_get_functiondef('app_private.milk_doc_fn(jsonb)'::regprocedure);
  if position('''void'',m.void_at is not null' in d) = 0 then
    o := d; d := replace(d, '''void'',m.void_note,', '''void'',m.void_at is not null,''void_note'',m.void_note,');
    if d = o then raise exception 'visibility_fix: milk_doc_fn изменилась'; end if; execute d;
  end if;
  d := pg_get_functiondef('app_private.milk_register(jsonb)'::regprocedure);
  if position('''void'',e.void_at is not null' in d) = 0 then
    o := d; d := replace(d, '''void'',e.void_note,', '''void'',e.void_at is not null,''void_note'',e.void_note,');
    if d = o then raise exception 'visibility_fix: milk_register изменилась'; end if; execute d;
  end if;

  -- числа один-эс в погрузке
  foreach o in array array['app_private.fleet_load_rows(jsonb,jsonb)', 'app_private.fleet_pack_map()'] loop
    d := pg_get_functiondef(o::regprocedure);
    d := regexp_replace(d, '\(((?:t|[nux]\.data|u[nr]\.data)->>''[^'']+'')\)::(?:numeric|int)', 'app_private.onec_num(\1)', 'g');
    d := regexp_replace(d, 'nullif\(((?:t|[nux]\.data|u[nr]\.data)->>''[^'']+''), ''''\)::numeric', 'app_private.onec_num(\1)', 'g');
    if position('onec_num' in d) = 0 then raise exception 'visibility_fix: % изменилась', o; end if;
    execute d;
  end loop;

  -- погрузочный лист заменяем целиком, поэтому сначала убеждаемся, что его никто не поменял
  d := (select md5(regexp_replace(prosrc, '\s+', '', 'g')) from pg_proc where oid = 'app_private.fleet_load_sheet__raw(jsonb)'::regprocedure);
  if d not in ('c9267115c90a4cb494d6882b6c56ad44', '424d6cbbd776ba176af7e70d4f41e102') then raise exception 'visibility_fix: fleet_load_sheet__raw изменилась, сверить с автопарком'; end if;
end $do$;

create or replace function app_private.fleet_load_sheet__raw(p jsonb) returns jsonb
  language plpgsql stable security definer set search_path to '' as $f$
declare
  rid bigint := (p->>'route_id')::bigint;
  dy date := coalesce(nullif(p->>'day', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  d0 timestamptz := dy::timestamp at time zone 'Europe/Kyiv';
  r public.fleet_routes;
  me bigint := app_private.fleet_me();
  drv boolean;
  last_sale timestamptz; last_recv timestamptz;
  docs jsonb; v_hid int;
  pack jsonb := app_private.fleet_pack_map();
begin
  select * into r from public.fleet_routes where id = rid;
  if r.id is null then raise exception using message = 'not_found'; end if;
  if app_private.fleet_viewer() and app_private.acc_view('fleet') then
    drv := false;
  elsif me is not null and exists (select 1 from public.fleet_shifts s where s.driver_id = me and s.route_id = rid and s.day = dy) then
    drv := true;
  else
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  select max(doc_at), max(at) into last_sale, last_recv from public.onec_raw where meta = 'Документ.РеализацияТоваровУслуг' and kind = 'doc' and doc_at > now() - interval '30 days';

  with d as (
    select o.meta, o.id, o.doc_at, o.data,
           case o.meta when 'Документ.РеализацияТоваровУслуг' then 'sale' when 'Документ.ПеремещениеТоваров' then 'move' else 'ret' end kind,
           -- 'drv' — водитель на маршруте своей смены: клиент, адрес и товары без сумм; 'full' — документ открыт человеку; остальное не отдаём совсем.
           -- У перемещения своего права нет: нужны организация и оба склада (откуда и куда).
           case when drv then 'drv'
                when o.meta = 'Документ.ПеремещениеТоваров' then case
                  when app_private.co_ok_1c(split_part(o.data->>'Организация', ':', 2))
                       and app_private.wh_ok(coalesce(split_part(o.data->>'СкладОтправитель', ':', 2), ''))
                       and app_private.wh_ok(coalesce(split_part(o.data->>'СкладПолучатель', ':', 2), '')) then 'full' else 'none' end
                else app_private.onec_raw_access(o.meta, o.data) end acc
      from public.onec_raw o
     where o.meta in ('Документ.РеализацияТоваровУслуг', 'Документ.ПеремещениеТоваров', 'Документ.ВозвратТоваровОтПокупателя')
       and o.kind = 'doc' and o.doc_at >= d0 and o.doc_at < d0 + interval '1 day' and not o.removed
       and coalesce(o.data->>'ПометкаУдаления', 'false') <> 'true'
       and split_part(coalesce(app_private.onec_ref(o.data->>'PRO1C_Регион'), app_private.onec_ref(o.data->>'Регион')), ':', 2) = r.code_1c
  )
  select coalesce(jsonb_agg(x order by x->>'kind' desc, x->>'at') filter (where x is not null), '[]'), count(*) filter (where x is null) into docs, v_hid from (
    select case when d.acc in ('full', 'drv') then jsonb_build_object(
      'ref', d.meta || ':' || d.id, 'kind', d.kind, 'no', d.data->>'Номер', 'at', d.doc_at,
      'posted', coalesce(d.data->>'Проведен', 'true') = 'true',
      'org', app_private.onec_name(d.data->>'Организация'),
      'org_1c', split_part(d.data->>'Организация', ':', 2),
      'cp', case when d.kind = 'move' then app_private.onec_name(d.data->>'СкладПолучатель') else app_private.onec_name(d.data->>'Контрагент') end,
      'contract', app_private.onec_name(app_private.onec_ref(d.data->>'ДоговорКонтрагента')),
      'addr', nullif(btrim(concat_ws(' ', d.data->>'АдресДоставки', d.data->>'ДополнениеКАдресуДоставки')), ''),
      'wh', app_private.onec_name(app_private.onec_ref(coalesce(d.data->>'Склад', d.data->>'СкладОтправитель', d.data->'ТЧ.Товары'->0->>'Склад'))),
      'dept', app_private.onec_name(app_private.onec_ref(d.data->>'Подразделение')),
      'who', app_private.onec_name(app_private.onec_ref(d.data->>'Ответственный')),
      'sum_mode', case when d.kind = 'move' then 'none' when d.acc = 'full' then 'ok' else 'hidden' end,
      'sum_doc', case when d.kind <> 'move' and d.acc = 'full' then app_private.onec_num(d.data->>'СуммаДокумента') end,
      'rows', case when d.acc = 'full' and d.kind <> 'move' then app_private.fleet_load_rows(d.data, pack)
                   else (select coalesce(jsonb_agg(e - 'sum'), '[]') from jsonb_array_elements(app_private.fleet_load_rows(d.data, pack)) e) end
    ) end x
    from d
  ) q;

  return jsonb_build_object(
    'route', jsonb_build_object('id', r.id, 'name', r.name, 'code', r.code),
    'day', dy, 'driver_view', drv, 'docs', docs,
    'hidden_docs', case when drv then 0 else v_hid end,
    'last_sale', last_sale, 'last_recv', last_recv,
    'fresh', last_sale >= d0);
end $f$;

-- 4. рейсы: сумма, которой нет в один-эс, — «неизвестно», а не ошибка
do $do$
declare d text; o text;
begin
  d := pg_get_functiondef('app_private.fleet_shift_start__raw(jsonb)'::regprocedure);
  if position('onec_num' in d) = 0 then
    o := d; d := replace(d, 'sum((o.data->>''СуммаДокумента'')::numeric)',
      'case when count(*) = count(app_private.onec_num(o.data->>''СуммаДокумента'')) then sum(app_private.onec_num(o.data->>''СуммаДокумента'')) end');
    if d = o then raise exception 'visibility_fix: fleet_shift_start__raw изменилась, сверить с автопарком'; end if; execute d;
  end if;
  d := pg_get_functiondef('app_private.fleet_shift_docs_sync(bigint,boolean,boolean)'::regprocedure);
  if position('onec_num' in d) = 0 then
    o := d; d := replace(d, '(f.data->>''СуммаДокумента'')::numeric', 'app_private.onec_num(f.data->>''СуммаДокумента'')');
    d := replace(d, 'sum(x.sum_doc)', 'case when count(*) = count(x.sum_doc) then sum(x.sum_doc) end');
    if d = o or position('СуммаДокумента'')::numeric' in d) > 0 or position('count(x.sum_doc)' in d) = 0 then raise exception 'visibility_fix: fleet_shift_docs_sync изменилась, сверить с автопарком'; end if;
    execute d;
  end if;
  d := (select md5(regexp_replace(prosrc, '\s+', '', 'g')) from pg_proc where oid = 'app_private.cash_who(jsonb)'::regprocedure);
  if d <> 'a691853cbbc9f792580177a702b9ecc7' and position('v_all' in (select prosrc from pg_proc where oid = 'app_private.cash_who(jsonb)'::regprocedure)) = 0 then
    raise exception 'visibility_fix: cash_who изменилась'; end if;
end $do$;

-- 5. касса: подсказка отбора «Контрагент»
CREATE OR REPLACE FUNCTION app_private.cash_who(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v text := btrim(coalesce(p->>'q', '')); v_only text := nullif(p->>'only', ''); v_like text;
  v_all boolean := app_private.acc_view('ref.cps'); v_dk uuid[]; v_ck uuid[]; v_cp bigint[] := '{}'; v_nm text[] := '{}';
begin
  if not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  -- те же кассы и организации, что в app_private.cash_journal: чужих названий в подсказке нет
  v_dk := array(select k.id from public.cash_desks k where app_private.desk_ok(k.id));
  v_ck := array(select c.id from public.bank_companies c where app_private.co_ok(c.id));
  if not v_all then
    select coalesce(array_agg(distinct o.counterparty_id) filter (where o.counterparty_id is not null), '{}'),
           coalesce(array_agg(distinct o.counterparty_name) filter (where o.counterparty_id is null and o.counterparty_name <> ''), '{}')
      into v_cp, v_nm from public.cash_ops o where o.desk_id = any(v_dk) and (o.company_id is null or o.company_id = any(v_ck));
  end if;
  v_like := '%' || replace(replace(v, '%', ''), '_', '') || '%';
  return coalesce((select json_agg(z) from (
    (select 'cp' t, c.id::text id, c.name, c.code sub from public.counterparties c
      where c.kind <> 'bank' and (v_all or c.id = any(v_cp)) and (v = '' or c.name ilike v_like or c.code like v_like or exists (select 1 from unnest(c.names) n where n ilike v_like))
        and (v_only is null or v_only = 'cp')
        and (v_only <> 'head' or v_only is null or true)
      order by (c.name ilike v || '%') desc, c.last_op desc nulls last limit 15)
    union all
    (select 'cp' t, c.id::text, c.name, c.code from public.counterparties c
      where v_only = 'head' and c.kind <> 'bank' and (v_all or c.id = any(v_cp) or exists (select 1 from public.counterparties cv where cv.parent_id = c.id and cv.id = any(v_cp))) and (v = '' or c.name ilike v_like or c.code like v_like)
        and (exists (select 1 from public.counterparties ch where ch.parent_id = c.id) or v <> '')
      order by (c.name ilike v || '%') desc, c.last_op desc nulls last limit 15)
    union all
    (select 'user', u.user_id::text, u.full_name, null from public.app_users u
      where v_only is null and u.status = 'approved' and coalesce(u.full_name, '') <> '' and (v_all or u.full_name = any(v_nm)) and (v = '' or u.full_name ilike v_like)
      order by u.full_name limit 10)
    union all
    (select 'point', pt.id::text, pt.name, pt.city from public.cash_points pt
      where v_only is null and pt.active and (v_all or pt.desk_id = any(v_dk) and (pt.company_id is null or pt.company_id = any(v_ck))) and (v = '' or pt.name ilike v_like or pt.city ilike v_like or pt.terminal like v_like)
      order by pt.city, pt.name limit case when v = '' then 60 else 15 end)
    union all
    (select 'name', null, n.counterparty_name, null from (select distinct o.counterparty_name from public.cash_ops o
       where o.counterparty_id is null and coalesce(o.counterparty_name, '') <> ''
         and o.desk_id = any(v_dk) and (o.company_id is null or o.company_id = any(v_ck))) n
      where v_only is null and (v = '' or n.counterparty_name ilike v_like) order by 3 limit 10)
  ) z), '[]'::json);
end $function$;

notify pgrst, 'reload schema';
