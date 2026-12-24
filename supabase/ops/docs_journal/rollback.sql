-- Откат 20261224_docs_journal.sql. Документы один-эс не трогает: удаляется только указатель. Выданные права «Перемещение товаров» снимаются вместе со строкой.
begin;
drop trigger if exists onec_docs_sync on public.onec_raw;
drop function if exists public.docs_journal(jsonb), public.docs_flt(jsonb), app_private.docs_journal_fn(jsonb), app_private.docs_flt_fn(jsonb), app_private.docs_rows(text, timestamptz, timestamptz), app_private.docs_kind_ok(text), app_private.docs_jr_spec(), app_private.onec_docs_check(int), app_private.onec_docs_sync(), app_private.onec_docs_row(text, text, timestamptz, jsonb), app_private.onec_docs_metas();
drop table if exists app_private.onec_docs;
delete from app_private.jr_hist where journal like 'docs:%';
delete from public.user_access where area = 'doc.move';
delete from public.access_areas where code = 'doc.move';
CREATE OR REPLACE FUNCTION app_private.receipt_meta(k text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select case coalesce(k, 'main')
    when 'ntt' then 'Документ.ПоступлениеТоваровУслугВНТТ' when 'proc' then 'Документ.ПоступлениеИзПереработки'
    when 'sale' then 'Документ.РеализацияТоваровУслуг' when 'ret' then 'Документ.ВозвратТоваровОтПокупателя'
    when 'retsup' then 'Документ.ВозвратТоваровПоставщику' when 'retntt' then 'Документ.ВозвратТоваровПоставщикуИзНТТ'
    else 'Документ.ПоступлениеТоваровУслуг' end
$function$

;
CREATE OR REPLACE FUNCTION app_private.onec_doc_area(p_kind text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case p_kind
    when 'main' then 'doc.receipt' when 'Документ.ПоступлениеТоваровУслуг' then 'doc.receipt'
    when 'ntt' then 'doc.receipt_ntt' when 'Документ.ПоступлениеТоваровУслугВНТТ' then 'doc.receipt_ntt'
    when 'proc' then 'doc.receipt_proc' when 'Документ.ПоступлениеИзПереработки' then 'doc.receipt_proc'
    when 'sale' then 'doc.sale' when 'Документ.РеализацияТоваровУслуг' then 'doc.sale'
    when 'ret' then 'doc.ret' when 'Документ.ВозвратТоваровОтПокупателя' then 'doc.ret'
    when 'retsup' then 'doc.retsup' when 'Документ.ВозвратТоваровПоставщику' then 'doc.retsup'
    when 'retntt' then 'doc.retntt' when 'Документ.ВозвратТоваровПоставщикуИзНТТ' then 'doc.retntt' end $function$

;
CREATE OR REPLACE FUNCTION app_private.onec_wh_all_ok(p_data jsonb)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- все склады документа: «Склад» и «СкладОрдер» шапки (оба, если заполнены оба) и «Склад» строк всех табличных частей (ТЧ.*)
  with w as (
    select split_part(p_data->>k, ':', 2) wh from unnest(array['Склад', 'СкладОрдер']) k where nullif(p_data->>k, '') is not null
    union select split_part(e->>'Склад', ':', 2) from jsonb_each(p_data) t, jsonb_array_elements(case when jsonb_typeof(t.value) = 'array' then t.value else '[]' end) e
     where t.key like 'ТЧ.%' and jsonb_typeof(e) = 'object' and nullif(e->>'Склад', '') is not null)
  select case when exists (select 1 from w) then not exists (select 1 from w where not app_private.wh_ok(w.wh)) else app_private.wh_ok('') end $function$

;
CREATE OR REPLACE FUNCTION app_private.receipts_ok()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select app_private.acc_view_any(array['doc.receipt','doc.receipt_ntt','doc.receipt_proc','doc.sale','doc.ret','doc.retsup','doc.retntt']) $function$

;
CREATE OR REPLACE FUNCTION public.receipt_doc(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare m text := app_private.receipt_meta(p->>'kind'); r public.onec_raw; acc text; sok boolean; iban boolean; free boolean; cost boolean; bank boolean; d jsonb; goods jsonb; tabs jsonb := '{}'; k text; doc text; con text; bal numeric; op record;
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
  -- v133: права по документу (задача «Права доступа»): чужая организация — отказ; своя, но нет вида документа или склада — только строка без сумм
  -- все склады документа проверяет onec_raw_access (onec_wh_all_ok, задача «Права доступа», ревью Дота 23.12)
  acc := app_private.onec_raw_access(r.meta, r.data);
  case acc
    when 'none' then raise exception using errcode = '42501', message = 'not_allowed';
    when 'row' then return jsonb_build_object('id', r.id, 'kind', coalesce(p->>'kind', 'main'), 'no', r.data->>'Номер', 'at', r.doc_at, 'locked', true);
    else null;
  end case;
  -- права один раз на документ (как acc_text / acc_free / see_cost из миграции прав)
  iban := app_private.see_iban(); free := app_private.acc_view('data.free_text'); cost := app_private.see_cost(); bank := app_private.acc_view('bank.journal');
  d := r.data; doc := m || ':' || r.id; con := split_part(d->>'ДоговорКонтрагента', ':', 2);
  -- Товары: артикул и код из номенклатуры, единица мест и обычная единица
  select coalesce(jsonb_agg(jsonb_build_object('n', (e->>'НомерСтроки')::int,
      'article', coalesce(nullif(g.article, ''), nullif(gr.data->>'Артикул', '')), 'code', coalesce(g.no_1c, gr.data->>'Код'), 'goods_id', g.id,
      'name', case when iban then coalesce(gr.data->>'Наименование', g.name) else app_private.mask_acc_text(coalesce(gr.data->>'Наименование', g.name)) end, 'supplier_name', case when iban then nullif(e->>'НаименованиеПоставщика', '') else app_private.mask_acc_text(nullif(e->>'НаименованиеПоставщика', '')) end,
      'unit_pl', app_private.onec_ref_name(e->>'ЕдиницаИзмеренияМест'), 'places', nullif((e->>'КоличествоМест')::numeric, 0),
      'qty', (e->>'Количество')::numeric, 'unit', app_private.onec_ref_name(e->>'ЕдиницаИзмерения'), 'coef', (e->>'Коэффициент')::numeric,
      'price', (e->>'Цена')::numeric, 'retail', nullif((e->>'ЦенаВРознице')::numeric, 0), 'sum', (e->>'Сумма')::numeric,
      'disc', nullif((e->>'ПроцентСкидкиНаценки')::numeric, 0),
      'vat_rate', app_private.onec_enum_ru(e->>'СтавкаНДС'), 'vat', nullif((e->>'СуммаНДС')::numeric, 0),
      'wh', app_private.onec_ref_name(e->>'Склад'), 'series', app_private.onec_ref_name(e->>'СерияНоменклатуры'),
      'char', app_private.onec_ref_name(e->>'ХарактеристикаНоменклатуры'),
      -- v132: номенклатурная группа из карточки товара и заполненные колонки строки — только из списка
      'ngroup', app_private.onec_ref_name(gr.data->>'НоменклатурнаяГруппа'),
      'x', app_private.acc_json(app_private.onec_row((select coalesce(jsonb_object_agg(rk, e->rk), '{}') from unnest(array['Качество', 'ЗаказПокупателя', 'ЗаказПоставщику', 'Заказ', 'ДокументПартии', 'ПроцентРозничнойНаценки', 'СуммаВРознице', 'ПроцентАвтоматическихСкидок', 'УсловиеАвтоматическойСкидки', 'СпособСписанияОстаткаТоваров', 'СхемаРеализации']::text[]) rk where e ? rk)), iban, free)) order by (e->>'НомерСтроки')::int), '[]')
    into goods
    from jsonb_array_elements(coalesce(d->'ТЧ.Товары', '[]')) e
    left join public.onec_raw gr on gr.meta = 'Справочник.Номенклатура' and gr.id = split_part(e->>'Номенклатура', ':', 2)
    left join public.goods g on g.code_1c = split_part(e->>'Номенклатура', ':', 2);
  for k in select key from jsonb_each(d) where key like 'ТЧ.%' and key not in ('ТЧ.Товары') loop
    tabs := tabs || jsonb_build_object(substr(k, 4), (select coalesce(jsonb_agg(app_private.acc_json(app_private.onec_row(e - case when cost then '{}'::text[] else array['Себестоимость', 'СебестоимостьНУ']::text[] end), iban, free) order by (e->>'НомерСтроки')::int), '[]') from jsonb_array_elements(d->k) e));
  end loop;
  -- взаиморасчёты договора (долг, оплачено ли) — как в карточке контрагента: «Контрагенты» и своя организация договора
  sok := app_private.acc_view('ref.cps') and app_private.co_ok_1c(coalesce((select c.org_1c from public.onec_contracts c where c.code_1c = con), split_part(d->>'Организация', ':', 2)));
  select coalesce(sum(amt), 0) into bal from app_private.settle_mov where contract = con;
  select * into op from app_private.settle_opening where contract = con;
  return jsonb_build_object('id', r.id, 'kind', coalesce(p->>'kind', 'main'), 'no', d->>'Номер', 'at', r.doc_at, 'posted', coalesce((d->>'Проведен')::boolean, false),
    'deleted', coalesce((d->>'ПометкаУдаления')::boolean, false),
    'u', coalesce((d->>'ОтражатьВУправленческомУчете')::boolean, false), 'b', coalesce((d->>'ОтражатьВБухгалтерскомУчете')::boolean, false),
    'op', app_private.onec_enum_ru(d->>'ВидОперации'), 'vp', app_private.onec_enum_ru(d->>'ВидПоступления'),
    'org', case when iban then app_private.onec_ref_name(d->>'Организация') else app_private.mask_acc_text(app_private.onec_ref_name(d->>'Организация')) end, 'org_id', (select o.company_id from public.onec_orgs o where o.code_1c = split_part(d->>'Организация', ':', 2)),
    'cp', case when iban then app_private.onec_cp_name(d->>'Контрагент') else app_private.mask_acc_text(app_private.onec_cp_name(d->>'Контрагент')) end, 'cp_del', app_private.onec_cp_del(d->>'Контрагент'), 'cp_id', (select o.counterparty_id from public.onec_partners o where o.code_1c = split_part(d->>'Контрагент', ':', 2)),
    'cp_code', (select o.code from public.onec_partners o where o.code_1c = split_part(d->>'Контрагент', ':', 2)),
    'contract', case when iban then app_private.onec_ref_name(d->>'ДоговорКонтрагента') else app_private.mask_acc_text(app_private.onec_ref_name(d->>'ДоговорКонтрагента')) end, 'contract_code', (select c.code from public.onec_contracts c where c.code_1c = con), 'contract_1c', con,
    'wh', coalesce(app_private.onec_ref_name(d->>'Склад'), app_private.onec_ref_name(d->>'СкладОрдер'), app_private.onec_ref_name(d->'ТЧ.Товары'->0->>'Склад')),
    -- v132: маршрут (у реализаций PRO1C_Регион, у возвратов от покупателя Регион); пустая ссылка не мешает второму
    'route', coalesce(app_private.onec_ref_name(d->>'PRO1C_Регион'), app_private.onec_ref_name(d->>'Регион')),
    -- v132: прочие реквизиты шапки — только из списка, по порядку; банковские счета только владельцу и разделу «Банк», номер скрыт
    'extra', (select coalesce(jsonb_agg(jsonb_build_object('k', w.fk, 'v', case when w.fk like 'БанковскийСчет%' then case when iban then w.fv else app_private.mask_acc_label(w.fv) end
                 else case when iban then w.fv else app_private.mask_acc_text(w.fv) end end) order by w.fn), '[]')
      from (select u.fn, u.fk, app_private.onec_row(jsonb_build_object(u.fk, d->u.fk))->>u.fk fv
            from unnest(array['ВидПередачи', 'PRO1C_ВидВзаиморасчетов', 'УсловиеПродаж', 'МестоСоставленияДокумента', 'ПредставительОрганизации', 'Проект', 'ТипЦенЗаМолоко', 'БанковскийСчетОрганизации', 'БанковскийСчетКонтрагента']::text[]) with ordinality u(fk, fn)
            where d ? u.fk and (u.fk not like 'БанковскийСчет%' or bank)
              and not (u.fk = 'ТипЦенЗаМолоко' and nullif(d->>'ТипЦен', '') is null)) w
      where nullif(btrim(w.fv), '') is not null),
    'order', (select x.data->>'Номер' from public.onec_raw x where x.meta = split_part(d->>'Сделка', ':', 1) and x.id = split_part(d->>'Сделка', ':', 2)),
    'sum', (d->>'СуммаДокумента')::numeric, 'cur', coalesce(app_private.onec_ref_name(d->>'ВалютаДокумента'), 'грн'),
    'vat_on', coalesce((d->>'УчитыватьНДС')::boolean, false), 'vat_in', coalesce((d->>'СуммаВключаетНДС')::boolean, false),
    'vat', (select sum((e->>'СуммаНДС')::numeric) from jsonb_each(d) t(k, v), jsonb_array_elements(case when t.k like 'ТЧ.%' and jsonb_typeof(t.v) = 'array' then t.v else '[]' end) e),
    'price_type', app_private.onec_ref_name(coalesce(d->>'ТипЦен', d->>'ТипЦенЗаМолоко')),
    'in_no', case when iban then nullif(d->>'НомерВходящегоДокумента', '') else app_private.mask_acc_text(nullif(d->>'НомерВходящегоДокумента', '')) end, 'in_at', d->>'ДатаВходящегоДокумента',
    'dept', app_private.onec_ref_name(d->>'Подразделение'), 'resp', app_private.onec_ref_name(d->>'Ответственный'),
    'shipper', case when iban then app_private.onec_ref_name(d->>'Грузоотправитель') else app_private.mask_acc_text(app_private.onec_ref_name(d->>'Грузоотправитель')) end, 'consignee', case when iban then app_private.onec_ref_name(d->>'Грузополучатель') else app_private.mask_acc_text(app_private.onec_ref_name(d->>'Грузополучатель')) end,
    'got', case when not free then null when iban then nullif(d->>'Получил', '') else app_private.mask_acc_text(nullif(d->>'Получил', '')) end, 'addr', case when not free then null when iban then nullif(d->>'АдресДоставки', '') else app_private.mask_acc_text(nullif(d->>'АдресДоставки', '')) end, 'agent', app_private.onec_ref_name(d->>'PRO1C_Агент'),
    'comment', case when not free then null when iban then nullif(d->>'Комментарий', '') else app_private.mask_acc_text(nullif(d->>'Комментарий', '')) end,
    'goods', goods, 'tabs', tabs,
    'settle', case when sok then jsonb_build_object('doc', (select jsonb_build_object('amt', sum(sd.amt), 'open', sum(sd.open)) from app_private.settle_doc sd where sd.doc = doc),
        'links', app_private.settle_doc_links(doc, true), 'balance', bal, 'opening', op.amt, 'opening_act', op.act_no, 'opening_from', op.act_from)
      else jsonb_build_object('locked', true, 'doc', jsonb_build_object('amt', null, 'open', null), 'links', app_private.settle_doc_links(doc, false)) end);
end $function$

;
CREATE OR REPLACE FUNCTION app_private.receipt_journal__raw(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m text := app_private.receipt_meta(p->>'kind'); a timestamptz; b timestamptz; q text := nullif(btrim(p->>'q'), '');
  cps text[]; cpq text[]; lim int := least(coalesce((p->>'lim')::int, 200), 1000); off int := coalesce((p->>'off')::int, 0); res jsonb; tot jsonb;
  cp_id bigint := nullif(p->>'cp', '')::bigint; op text := nullif(p->>'op', ''); org text := nullif(p->>'org', ''); unpaid boolean := coalesce((p->>'unpaid')::boolean, false);
begin
  if not app_private.acc_view(coalesce(app_private.onec_doc_area(m), '-')) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  a := coalesce(nullif(p->>'from', '')::date, '2000-01-01')::timestamp at time zone 'Europe/Kyiv';
  b := (coalesce(nullif(p->>'to', '')::date, '2100-01-01') + 1)::timestamp at time zone 'Europe/Kyiv';
  if cp_id is not null then select coalesce(array_agg(code_1c), '{-}') into cps from public.onec_partners where counterparty_id = cp_id; end if;
  if q is not null then
    select coalesce(array_agg(code_1c), '{}') into cpq from (select code_1c from public.onec_partners
      where name ilike '%' || q || '%' or code = q or edrpou = q or inn = q limit 500) x;
  end if;
  create temp table if not exists _rj (id text, doc_at timestamptz, data jsonb, samt numeric, sopen numeric) on commit drop;
  truncate _rj;
  insert into _rj
  select r.id, r.doc_at, r.data,
         (select sum(sd.amt) from app_private.settle_doc sd where sd.doc = m || ':' || r.id),
         (select sum(sd.open) from app_private.settle_doc sd where sd.doc = m || ':' || r.id)
    from public.onec_raw r
   where r.meta = m and r.kind = 'doc' and not r.removed and r.doc_at >= a and r.doc_at < b
     and (cps is null or split_part(r.data->>'Контрагент', ':', 2) = any(cps))
     and (op is null or split_part(r.data->>'ВидОперации', ':', 2) = op)
     and (org is null or split_part(r.data->>'Организация', ':', 2) = org)
     and split_part(r.data->>'Организация', ':', 2) = any (app_private.my_orgs_1c())
     and app_private.onec_wh_all_ok(r.data)
     and (q is null or r.data->>'Номер' ilike '%' || q || '%' or r.data->>'Комментарий' ilike '%' || q || '%'
          or r.data->>'НомерВходящегоДокумента' ilike '%' || q || '%' or split_part(r.data->>'Контрагент', ':', 2) = any(cpq));
  if unpaid then delete from _rj where coalesce(sopen, 0) = 0; end if;
  select jsonb_build_object('n', count(*), 'sum', coalesce(sum((data->>'СуммаДокумента')::numeric), 0), 'open', coalesce(sum(sopen), 0)) into tot from _rj;
  select coalesce(jsonb_agg(x order by ord), '[]') into res from (
    select row_number() over (order by f.doc_at desc, f.data->>'Номер' desc) ord, jsonb_build_object(
      'id', f.id, 'no', f.data->>'Номер', 'at', f.doc_at, 'u', coalesce((f.data->>'ОтражатьВУправленческомУчете')::boolean, false),
      'b', coalesce((f.data->>'ОтражатьВБухгалтерскомУчете')::boolean, false),
      'op', app_private.onec_enum_ru(f.data->>'ВидОперации'), 'vp', app_private.onec_enum_ru(f.data->>'ВидПоступления'),
      'sum', (f.data->>'СуммаДокумента')::numeric, 'cur', coalesce(app_private.onec_ref_name(f.data->>'ВалютаДокумента'), 'грн'),
      'cp', app_private.onec_cp_name(f.data->>'Контрагент'), 'cp_del', app_private.onec_cp_del(f.data->>'Контрагент'), 'cp_code', (select op2.code from public.onec_partners op2 where op2.code_1c = split_part(f.data->>'Контрагент', ':', 2)),
      'cp_id', (select op2.counterparty_id from public.onec_partners op2 where op2.code_1c = split_part(f.data->>'Контрагент', ':', 2)),
      'contract', app_private.onec_ref_name(f.data->>'ДоговорКонтрагента'),
      'wh', app_private.onec_ref_name(coalesce(f.data->>'Склад', f.data->'ТЧ.Товары'->0->>'Склад')),
      'in_no', nullif(f.data->>'НомерВходящегоДокумента', ''), 'in_at', f.data->>'ДатаВходящегоДокумента',
      'org', app_private.onec_ref_name(f.data->>'Организация'), 'dept', app_private.onec_ref_name(f.data->>'Подразделение'),
      'resp', app_private.onec_ref_name(f.data->>'Ответственный'), 'comment', nullif(f.data->>'Комментарий', ''),
      'items', (select string_agg(distinct app_private.onec_ref_name(e->>'СтатьяЗатрат'), ', ') from jsonb_array_elements(coalesce(f.data->'ТЧ.Услуги', '[]')) e),
      'settle', f.samt is not null, 'open', coalesce(f.sopen, 0)) x
    from (select * from _rj order by doc_at desc, data->>'Номер' desc offset off limit lim) f) y;
  return jsonb_build_object('total', tot, 'rows', res, 'kind', coalesce(p->>'kind', 'main'), 'has_more', (tot->>'n')::int > off + lim);
end $function$

;
notify pgrst, 'reload schema';
commit;
