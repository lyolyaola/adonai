-- Погрузочный лист маршрута за день (как в один-эс «Выбор документов для печати» → «Погрузочный лист»).
-- Только чтение из загрузки один-эс. Реализации и перемещения с этим маршрутом (Регион) за день по Киеву,
-- возвраты отдельно. Места: сначала из строки накладной (КоличествоМест), иначе по единице мест товара
-- (Количество × коэффициент единицы строки / коэффициент единицы мест), дробное не округляем.
-- Вес: Количество × вес единицы строки; неизвестный вес не превращается в 0.
-- Сумма: сумма строк накладной (+НДС, если сумма без НДС). У перемещения суммы нет («не предусмотрена»).
-- Права: кто смотрит «Автопарк» — документы своих организаций, суммы — только при праве на реализации;
-- водитель — только маршрут своего путевого листа этого дня, без сумм.

-- Упаковка товара, когда «единица мест» в товаре не задана: единица товара с коэффициентом больше 1
-- (не кг/л/шт); берём, только если у товара она одна или все такие единицы одинаковые. Карта на весь вызов.
create or replace function app_private.fleet_pack_map() returns jsonb
  language sql stable security definer set search_path to '' as $f$
  select coalesce(jsonb_object_agg(g, jsonb_build_object('k', k, 'name', name)) filter (where k is not null), '{}') from (
    select split_part(x.data->>'Владелец', ':', 2) g,
           case when min(nullif(x.data->>'Коэффициент', '')::numeric) = max(nullif(x.data->>'Коэффициент', '')::numeric)
                then min(nullif(x.data->>'Коэффициент', '')::numeric) end k,
           min(x.data->>'Наименование') name
      from public.onec_raw x
     where x.meta = 'Справочник.ЕдиницыИзмерения' and not x.removed
       and x.data->>'Владелец' like 'Справочник.Номенклатура:%'
       and nullif(x.data->>'Коэффициент', '')::numeric > 1
       and btrim(x.data->>'Наименование') !~* '^(кг|г|гр|л|литр|літр|мл|шт|т)\.?$'
     group by 1) z
$f$;
revoke all on function app_private.fleet_pack_map() from public, anon, authenticated;

create or replace function app_private.fleet_load_rows(p_data jsonb, p_pack jsonb) returns jsonb
  language sql stable security definer set search_path to '' as $f$
  select coalesce(jsonb_agg(jsonb_build_object(
      'g', split_part(t->>'Номенклатура', ':', 2),
      'code', n.data->>'Код',
      'name', coalesce(n.data->>'Наименование', '?'),
      'qty', (t->>'Количество')::numeric,
      'unit', u.data->>'Наименование',
      'pl_unit', coalesce(case when coalesce((t->>'КоличествоМест')::numeric, 0) > 0 then ur.data->>'Наименование' end, un.data->>'Наименование', pk.name),
      'places', case
          when coalesce((t->>'КоличествоМест')::numeric, 0) > 0 then (t->>'КоличествоМест')::numeric
          when nullif(un.data->>'Коэффициент', '')::numeric > 0 and coalesce(nullif(u.data->>'Коэффициент', '')::numeric, 0) > 0
            then round((t->>'Количество')::numeric * (u.data->>'Коэффициент')::numeric / (un.data->>'Коэффициент')::numeric, 3)
          when pk.k > 0 and coalesce(nullif(u.data->>'Коэффициент', '')::numeric, 0) > 0
            then round((t->>'Количество')::numeric * (u.data->>'Коэффициент')::numeric / pk.k, 3)
        end,
      'pl_k', case when coalesce((t->>'КоличествоМест')::numeric, 0) > 0 then null
                   else coalesce(nullif(un.data->>'Коэффициент', '')::numeric, pk.k) end,
      'pl_src', case when coalesce((t->>'КоличествоМест')::numeric, 0) > 0 then 'row'
                     when nullif(un.data->>'Коэффициент', '')::numeric > 0 then 'coef'
                     when pk.k > 0 then 'pack' end,
      'weight', case
          when nullif(u.data->>'Вес', '')::numeric > 0 then round((t->>'Количество')::numeric * (u.data->>'Вес')::numeric, 3)
          when (n.data->>'Весовой') = 'true' and coalesce(nullif(u.data->>'Коэффициент', '')::numeric, 0) > 0
            then round((t->>'Количество')::numeric * (u.data->>'Коэффициент')::numeric, 3)
        end,
      'sum', case when t ? 'Сумма' then round((t->>'Сумма')::numeric
               + case when coalesce(p_data->>'СуммаВключаетНДС', 'true') = 'false' then coalesce((t->>'СуммаНДС')::numeric, 0) else 0 end, 2) end
    ) order by (t->>'НомерСтроки')::int), '[]')
  from jsonb_array_elements(coalesce(p_data->'ТЧ.Товары', '[]')) t
  left join public.onec_raw n on n.meta = 'Справочник.Номенклатура' and n.id = split_part(t->>'Номенклатура', ':', 2)
  left join public.onec_raw u on u.meta = 'Справочник.ЕдиницыИзмерения' and u.id = split_part(app_private.onec_ref(t->>'ЕдиницаИзмерения'), ':', 2)
  left join public.onec_raw ur on ur.meta = 'Справочник.ЕдиницыИзмерения' and ur.id = split_part(app_private.onec_ref(t->>'ЕдиницаИзмеренияМест'), ':', 2)
  left join public.onec_raw un on un.meta = 'Справочник.ЕдиницыИзмерения' and un.id = split_part(app_private.onec_ref(n.data->>'ЕдиницаИзмеренияМест'), ':', 2)
  left join lateral (
    select (p_pack->n.id->>'k')::numeric k, p_pack->n.id->>'name' name
     where un.id is null and coalesce((t->>'КоличествоМест')::numeric, 0) = 0
  ) pk on true
$f$;
revoke all on function app_private.fleet_load_rows(jsonb, jsonb) from public, anon, authenticated;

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
  docs jsonb;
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
           case when drv then 'row' else app_private.onec_raw_access(o.meta, o.data) end acc
      from public.onec_raw o
     where o.meta in ('Документ.РеализацияТоваровУслуг', 'Документ.ПеремещениеТоваров', 'Документ.ВозвратТоваровОтПокупателя')
       and o.kind = 'doc' and o.doc_at >= d0 and o.doc_at < d0 + interval '1 day' and not o.removed
       and coalesce(o.data->>'ПометкаУдаления', 'false') <> 'true'
       and split_part(coalesce(app_private.onec_ref(o.data->>'PRO1C_Регион'), app_private.onec_ref(o.data->>'Регион')), ':', 2) = r.code_1c
  )
  select coalesce(jsonb_agg(x order by x->>'kind' desc, x->>'at'), '[]') into docs from (
    select jsonb_build_object(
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
      'sum_doc', case when d.kind <> 'move' and d.acc = 'full' then (d.data->>'СуммаДокумента')::numeric end,
      'rows', case when d.acc = 'full' then app_private.fleet_load_rows(d.data, pack)
                   else (select coalesce(jsonb_agg(e - 'sum'), '[]') from jsonb_array_elements(app_private.fleet_load_rows(d.data, pack)) e) end
    ) x
    from d where d.acc <> 'none'
  ) q;

  return jsonb_build_object(
    'route', jsonb_build_object('id', r.id, 'name', r.name, 'code', r.code),
    'day', dy, 'driver_view', drv, 'docs', docs,
    'hidden_docs', (select count(*) from public.onec_raw o
        where not drv and o.meta in ('Документ.РеализацияТоваровУслуг', 'Документ.ПеремещениеТоваров', 'Документ.ВозвратТоваровОтПокупателя')
          and o.kind = 'doc' and o.doc_at >= d0 and o.doc_at < d0 + interval '1 day' and not o.removed
          and split_part(coalesce(app_private.onec_ref(o.data->>'PRO1C_Регион'), app_private.onec_ref(o.data->>'Регион')), ':', 2) = r.code_1c
          and app_private.onec_raw_access(o.meta, o.data) = 'none'),
    'last_sale', last_sale, 'last_recv', last_recv,
    'fresh', last_sale >= d0);
end $f$;
revoke all on function app_private.fleet_load_sheet__raw(jsonb) from public, anon;
grant execute on function app_private.fleet_load_sheet__raw(jsonb) to authenticated;

create or replace function public.fleet_load_sheet(p jsonb) returns jsonb
  language sql stable security definer set search_path to '' as
$f$ select app_private.out_mask(app_private.fleet_load_sheet__raw(p)::jsonb)::jsonb $f$;
revoke all on function public.fleet_load_sheet(jsonb) from public, anon;
grant execute on function public.fleet_load_sheet(jsonb) to authenticated, service_role;
