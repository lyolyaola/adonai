-- v132 (Оля, 22.12.2026: маршрут, подразделение, номенклатурная группа; ревью Дота по 821ce85).
-- public.receipt_doc: + deleted (пометка удаления самого документа), склад и из «СкладОрдер», route (маршрут),
-- extra — реквизиты шапки ТОЛЬКО из явного списка (банковские счета — владельцу и разделу «Банк», номер скрыт),
-- в строках товаров ngroup (номенклатурная группа) и x — колонки ТОЛЬКО из явного списка; себестоимость не выдаётся нигде (и на прочих вкладках).
-- Права на вызов и проверка receipts_ok() не меняются. Откат: supabase/ops/onec_doc_fields/rollback.sql (прежний текст, md5 53aff51e…).
CREATE OR REPLACE FUNCTION public.receipt_doc(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare m text := app_private.receipt_meta(p->>'kind'); r public.onec_raw; d jsonb; goods jsonb; tabs jsonb := '{}'; k text; doc text; con text; bal numeric; op record;
  day date := nullif(left(p->>'at', 10), '')::date;
begin
  if not app_private.receipts_ok() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if p->>'id' is not null then
    select * into r from public.onec_raw where meta = m and id = p->>'id';
  elsif day is not null then
    -- номер и дата из ордера: ищем только среди документов тех дней (быстро)
    select * into r from public.onec_raw where meta = m and kind = 'doc'
       and doc_at >= (day - 1)::timestamp at time zone 'Europe/Kyiv' and doc_at < (day + 2)::timestamp at time zone 'Europe/Kyiv'
       and data->>'Номер' = p->>'no' order by doc_at desc limit 1;
  end if;
  if r.id is null and p->>'id' is null then
    select * into r from public.onec_raw where meta = m and data->>'Номер' = p->>'no' order by doc_at desc limit 1;
  end if;
  if r.id is null then return null; end if;
  d := r.data; doc := m || ':' || r.id; con := split_part(d->>'ДоговорКонтрагента', ':', 2);
  -- Товары: артикул и код из номенклатуры, единица мест и обычная единица
  select coalesce(jsonb_agg(jsonb_build_object('n', (e->>'НомерСтроки')::int,
      'article', coalesce(nullif(g.article, ''), nullif(gr.data->>'Артикул', '')), 'code', coalesce(g.no_1c, gr.data->>'Код'), 'goods_id', g.id,
      'name', coalesce(gr.data->>'Наименование', g.name), 'supplier_name', nullif(e->>'НаименованиеПоставщика', ''),
      'unit_pl', app_private.onec_ref_name(e->>'ЕдиницаИзмеренияМест'), 'places', nullif((e->>'КоличествоМест')::numeric, 0),
      'qty', (e->>'Количество')::numeric, 'unit', app_private.onec_ref_name(e->>'ЕдиницаИзмерения'), 'coef', (e->>'Коэффициент')::numeric,
      'price', (e->>'Цена')::numeric, 'retail', nullif((e->>'ЦенаВРознице')::numeric, 0), 'sum', (e->>'Сумма')::numeric,
      'disc', nullif((e->>'ПроцентСкидкиНаценки')::numeric, 0),
      'vat_rate', app_private.onec_enum_ru(e->>'СтавкаНДС'), 'vat', nullif((e->>'СуммаНДС')::numeric, 0),
      'wh', app_private.onec_ref_name(e->>'Склад'), 'series', app_private.onec_ref_name(e->>'СерияНоменклатуры'),
      'char', app_private.onec_ref_name(e->>'ХарактеристикаНоменклатуры'),
      -- v132: номенклатурная группа из карточки товара и заполненные колонки строки — только из списка
      'ngroup', app_private.onec_ref_name(gr.data->>'НоменклатурнаяГруппа'),
      'x', app_private.onec_row((select coalesce(jsonb_object_agg(rk, e->rk), '{}') from unnest(array['Качество', 'ЗаказПокупателя', 'ЗаказПоставщику', 'Заказ', 'ДокументПартии', 'ПроцентРозничнойНаценки', 'СуммаВРознице', 'ПроцентАвтоматическихСкидок', 'УсловиеАвтоматическойСкидки', 'СпособСписанияОстаткаТоваров', 'СхемаРеализации']::text[]) rk where e ? rk))) order by (e->>'НомерСтроки')::int), '[]')
    into goods
    from jsonb_array_elements(coalesce(d->'ТЧ.Товары', '[]')) e
    left join public.onec_raw gr on gr.meta = 'Справочник.Номенклатура' and gr.id = split_part(e->>'Номенклатура', ':', 2)
    left join public.goods g on g.code_1c = split_part(e->>'Номенклатура', ':', 2);
  for k in select key from jsonb_each(d) where key like 'ТЧ.%' and key not in ('ТЧ.Товары') loop
    tabs := tabs || jsonb_build_object(substr(k, 4), (select coalesce(jsonb_agg(app_private.onec_row(e - array['Себестоимость', 'СебестоимостьНУ']::text[]) order by (e->>'НомерСтроки')::int), '[]') from jsonb_array_elements(d->k) e));
  end loop;
  select coalesce(sum(amt), 0) into bal from app_private.settle_mov where contract = con;
  select * into op from app_private.settle_opening where contract = con;
  return jsonb_build_object('id', r.id, 'kind', coalesce(p->>'kind', 'main'), 'no', d->>'Номер', 'at', r.doc_at, 'posted', coalesce((d->>'Проведен')::boolean, false),
    'deleted', coalesce((d->>'ПометкаУдаления')::boolean, false),
    'u', coalesce((d->>'ОтражатьВУправленческомУчете')::boolean, false), 'b', coalesce((d->>'ОтражатьВБухгалтерскомУчете')::boolean, false),
    'op', app_private.onec_enum_ru(d->>'ВидОперации'), 'vp', app_private.onec_enum_ru(d->>'ВидПоступления'),
    'org', app_private.onec_ref_name(d->>'Организация'), 'org_id', (select o.company_id from public.onec_orgs o where o.code_1c = split_part(d->>'Организация', ':', 2)),
    'cp', app_private.onec_cp_name(d->>'Контрагент'), 'cp_del', app_private.onec_cp_del(d->>'Контрагент'), 'cp_id', (select o.counterparty_id from public.onec_partners o where o.code_1c = split_part(d->>'Контрагент', ':', 2)),
    'cp_code', (select o.code from public.onec_partners o where o.code_1c = split_part(d->>'Контрагент', ':', 2)),
    'contract', app_private.onec_ref_name(d->>'ДоговорКонтрагента'), 'contract_code', (select c.code from public.onec_contracts c where c.code_1c = con), 'contract_1c', con,
    'wh', coalesce(app_private.onec_ref_name(d->>'Склад'), app_private.onec_ref_name(d->>'СкладОрдер'), app_private.onec_ref_name(d->'ТЧ.Товары'->0->>'Склад')),
    -- v132: маршрут (у реализаций PRO1C_Регион, у возвратов от покупателя Регион); пустая ссылка не мешает второму
    'route', coalesce(app_private.onec_ref_name(d->>'PRO1C_Регион'), app_private.onec_ref_name(d->>'Регион')),
    -- v132: прочие реквизиты шапки — только из списка, по порядку; банковские счета только владельцу и разделу «Банк», номер скрыт
    'extra', (select coalesce(jsonb_agg(jsonb_build_object('k', w.fk, 'v', case when w.fk like 'БанковскийСчет%' and length(regexp_replace(w.fv, '\D', '', 'g')) >= 8
                 then btrim(regexp_replace(regexp_replace(w.fv, '[0-9][0-9 ]*[0-9]', '', 'g'), '\s+', ' ', 'g')) || ' …' || right(regexp_replace(w.fv, '\D', '', 'g'), 4) else w.fv end) order by w.fn), '[]')
      from (select u.fn, u.fk, app_private.onec_row(jsonb_build_object(u.fk, d->u.fk))->>u.fk fv
            from unnest(array['ВидПередачи', 'PRO1C_ВидВзаиморасчетов', 'УсловиеПродаж', 'МестоСоставленияДокумента', 'ПредставительОрганизации', 'Проект', 'ТипЦенЗаМолоко', 'БанковскийСчетОрганизации', 'БанковскийСчетКонтрагента']::text[]) with ordinality u(fk, fn)
            where d ? u.fk and (u.fk not like 'БанковскийСчет%' or app_private.is_owner() or app_private.has_section('bank'))
              and not (u.fk = 'ТипЦенЗаМолоко' and nullif(d->>'ТипЦен', '') is null)) w
      where nullif(btrim(w.fv), '') is not null),
    'order', (select x.data->>'Номер' from public.onec_raw x where x.meta = split_part(d->>'Сделка', ':', 1) and x.id = split_part(d->>'Сделка', ':', 2)),
    'sum', (d->>'СуммаДокумента')::numeric, 'cur', coalesce(app_private.onec_ref_name(d->>'ВалютаДокумента'), 'грн'),
    'vat_on', coalesce((d->>'УчитыватьНДС')::boolean, false), 'vat_in', coalesce((d->>'СуммаВключаетНДС')::boolean, false),
    'vat', (select sum((e->>'СуммаНДС')::numeric) from jsonb_each(d) t(k, v), jsonb_array_elements(case when t.k like 'ТЧ.%' and jsonb_typeof(t.v) = 'array' then t.v else '[]' end) e),
    'price_type', app_private.onec_ref_name(coalesce(d->>'ТипЦен', d->>'ТипЦенЗаМолоко')),
    'in_no', nullif(d->>'НомерВходящегоДокумента', ''), 'in_at', d->>'ДатаВходящегоДокумента',
    'dept', app_private.onec_ref_name(d->>'Подразделение'), 'resp', app_private.onec_ref_name(d->>'Ответственный'),
    'shipper', app_private.onec_ref_name(d->>'Грузоотправитель'), 'consignee', app_private.onec_ref_name(d->>'Грузополучатель'),
    'got', nullif(d->>'Получил', ''), 'addr', nullif(d->>'АдресДоставки', ''), 'agent', app_private.onec_ref_name(d->>'PRO1C_Агент'),
    'comment', nullif(d->>'Комментарий', ''),
    'goods', goods, 'tabs', tabs,
    'settle', jsonb_build_object('doc', (select jsonb_build_object('amt', sum(sd.amt), 'open', sum(sd.open)) from app_private.settle_doc sd where sd.doc = doc),
      'links', app_private.settle_doc_info(doc), 'balance', bal, 'opening', op.amt, 'opening_act', op.act_no, 'opening_from', op.act_from));
end $function$
;
