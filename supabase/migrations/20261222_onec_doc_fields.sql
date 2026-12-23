-- v132 (Оля, 22.12.2026: маршрут, подразделение, номенклатурная группа; ревью Дота по 821ce85).
-- public.receipt_doc: + deleted (пометка удаления самого документа), склад и из «СкладОрдер», route (маршрут),
-- extra — реквизиты шапки ТОЛЬКО из явного списка (банковские счета — владельцу и разделу «Банк», номер скрыт),
-- в строках товаров ngroup (номенклатурная группа) и x — колонки ТОЛЬКО из явного списка; себестоимость не выдаётся нигде (и на прочих вкладках).
-- Номера счетов и карт маскируются в комментарии, адресе, «Получил», входящем номере, строках табличных частей и реквизитах шапки.
-- Права на вызов и проверка receipts_ok() не меняются. Откат: supabase/ops/onec_doc_fields/rollback.sql (прежний текст, md5 53aff51e…).
-- v132: маска номеров счетов и карт (ревью Дота 22.12, третья проверка).
-- 1) IBAN: две латинские буквы, две цифры и дальше цифры/буквы с пробелами или дефисами (у UA ровно 25 знаков после контрольных цифр,
--    сумма или номер после IBAN не захватываются). Вместо номера — код страны, «…» и последние 4 цифры: UA…4567.
-- 2) Цепочки цифр через пробелы (до 3 подряд), неразрывный пробел, табуляцию, дефис, тире, подчёркивание; точка и косая — только между группами по 4.
--    Если в куске 13+ цифр и в нём есть группа из 13+ цифр или все группы не длиннее 4 (карта, IBAN без кода) — скрывается весь кусок.
--    Иначе скрываются только ряды коротких групп, где всего 13+ цифр. Короче 13 цифр (телефоны, ЄДРПОУ, даты, суммы) не трогается.
-- 3) Слитный код с латинскими буквами без разделителей (ABC1234567890123456, артикул, серийный номер) — не номер счёта, не трогается.
create or replace function app_private.mask_acc_text(t text) returns text
  language plpgsql immutable set search_path to '' as $f$
declare
  ire constant text := '[A-Za-z]{2}[0-9]{2}(?:[ \t\u00a0-]{0,3}[0-9A-Za-z]){11,34}';
  cre constant text := '[0-9]+(?:(?:[ \t\u00a0]{1,3}|[./_\u2013\u2014-])[0-9]+)*';
  r text; gaps text[]; ch text[]; outp text; m text; tail text; dig text;
  i int; j int; k int; cut int; n int;
  dgs text[]; sps text[]; s0 int; s1 int; sd text; mx int; run text; rundig text; segout text; q int;
begin
  if t is null or t !~ '[0-9]' then return t; end if;
  r := t;
  -- 1. IBAN
  if r ~ ire then
    gaps := regexp_split_to_array(r, ire);
    select array_agg(y.x[1] order by y.o) into ch from regexp_matches(r, '(' || ire || ')', 'g') with ordinality y(x, o);
    outp := gaps[1];
    for i in 1 .. coalesce(array_length(ch, 1), 0) loop
      m := ch[i]; tail := '';
      if upper(left(m, 2)) = 'UA' then
        k := 0; cut := length(m);
        for j in 5 .. length(m) loop
          if substr(m, j, 1) ~ '[0-9A-Za-z]' then k := k + 1; if k = 25 then cut := j; exit; end if; end if;
        end loop;
        tail := substr(m, cut + 1); m := left(m, cut);
      else
        tail := coalesce(substring(m from '((?:[ \t\u00a0-]+[A-Za-z]+)+)$'), '');
        m := left(m, length(m) - length(tail));
      end if;
      dig := regexp_replace(m, '[^0-9]', '', 'g');
      if right(gaps[i], 1) ~ '[0-9A-Za-z]' or length(dig) < 12 then outp := outp || ch[i];
      else outp := outp || upper(left(m, 2)) || '…' || right(dig, 4) || tail; end if;
      outp := outp || gaps[i + 1];
    end loop;
    r := outp;
  end if;
  -- 2. Цепочки цифр
  gaps := regexp_split_to_array(r, cre);
  select array_agg(y.x[1] order by y.o) into ch from regexp_matches(r, '(' || cre || ')', 'g') with ordinality y(x, o);
  outp := gaps[1];
  for i in 1 .. coalesce(array_length(ch, 1), 0) loop
    m := ch[i];
    if length(regexp_replace(m, '[^0-9]', '', 'g')) < 13
       or (m ~ '^[0-9]+$' and (right(gaps[i], 1) ~ '[A-Za-z]' or left(gaps[i + 1], 1) ~ '[A-Za-z]')) then
      outp := outp || m;
    else
      select array_agg(y.x[1] order by y.o), array_agg(y.x[2] order by y.o) into dgs, sps
        from regexp_matches(m, '([0-9]+)([^0-9]*)', 'g') with ordinality y(x, o);
      n := array_length(dgs, 1); s0 := 1;
      for s1 in 1 .. n loop
        -- конец куска: последняя группа или точка/косая не между двумя группами по 4
        continue when s1 < n and not (sps[s1] in ('.', '/') and not (length(dgs[s1]) = 4 and length(dgs[s1 + 1]) = 4));
        sd := ''; mx := 0;
        for q in s0 .. s1 loop sd := sd || dgs[q]; mx := greatest(mx, length(dgs[q])); end loop;
        if length(sd) >= 13 and (mx >= 13 or mx <= 4) then
          outp := outp || '…' || right(sd, 4) || sps[s1];
        else
          segout := ''; run := ''; rundig := '';
          for q in s0 .. s1 loop
            if length(dgs[q]) <= 4 then
              run := run || dgs[q] || sps[q]; rundig := rundig || dgs[q];
            else
              segout := segout || case when length(rundig) >= 13 then '…' || right(rundig, 4) || coalesce(substring(run from '[^0-9]+$'), '') else run end;
              run := ''; rundig := '';
              segout := segout || dgs[q] || sps[q];
            end if;
          end loop;
          segout := segout || case when length(rundig) >= 13 then '…' || right(rundig, 4) || coalesce(substring(run from '[^0-9]+$'), '') else run end;
          outp := outp || segout;
        end if;
        s0 := s1 + 1;
      end loop;
    end if;
    outp := outp || gaps[i + 1];
  end loop;
  return outp;
end $f$;
-- Название банковского счёта: если в нём 6+ цифр — только буквенная подпись и последние 4 цифры, исходные цифры не остаются.
create or replace function app_private.mask_acc_label(t text) returns text
  language sql immutable set search_path to '' as $f$
  select case when t is null then null
    when length(regexp_replace(t, '[^0-9]', '', 'g')) >= 6
      then concat_ws(' ', nullif(btrim(regexp_replace(regexp_replace(t, '[0-9]', '', 'g'), '[^[:alpha:]]+', ' ', 'g')), ''), '…' || right(regexp_replace(t, '[^0-9]', '', 'g'), 4))
    else app_private.mask_acc_text(t) end
$f$;
-- Строковые значения объекта (строка табличной части) — через mask_acc_text.
create or replace function app_private.mask_acc_json(j jsonb) returns jsonb
  language sql immutable set search_path to '' as $f$
  select coalesce(jsonb_object_agg(k, case when jsonb_typeof(v) = 'string' then to_jsonb(app_private.mask_acc_text(v #>> '{}')) else v end), '{}')
  from jsonb_each(j) x(k, v)
$f$;
revoke all on function app_private.mask_acc_text(text), app_private.mask_acc_label(text), app_private.mask_acc_json(jsonb) from public, anon, authenticated;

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
      'name', app_private.mask_acc_text(coalesce(gr.data->>'Наименование', g.name)), 'supplier_name', app_private.mask_acc_text(nullif(e->>'НаименованиеПоставщика', '')),
      'unit_pl', app_private.onec_ref_name(e->>'ЕдиницаИзмеренияМест'), 'places', nullif((e->>'КоличествоМест')::numeric, 0),
      'qty', (e->>'Количество')::numeric, 'unit', app_private.onec_ref_name(e->>'ЕдиницаИзмерения'), 'coef', (e->>'Коэффициент')::numeric,
      'price', (e->>'Цена')::numeric, 'retail', nullif((e->>'ЦенаВРознице')::numeric, 0), 'sum', (e->>'Сумма')::numeric,
      'disc', nullif((e->>'ПроцентСкидкиНаценки')::numeric, 0),
      'vat_rate', app_private.onec_enum_ru(e->>'СтавкаНДС'), 'vat', nullif((e->>'СуммаНДС')::numeric, 0),
      'wh', app_private.onec_ref_name(e->>'Склад'), 'series', app_private.onec_ref_name(e->>'СерияНоменклатуры'),
      'char', app_private.onec_ref_name(e->>'ХарактеристикаНоменклатуры'),
      -- v132: номенклатурная группа из карточки товара и заполненные колонки строки — только из списка
      'ngroup', app_private.onec_ref_name(gr.data->>'НоменклатурнаяГруппа'),
      'x', app_private.mask_acc_json(app_private.onec_row((select coalesce(jsonb_object_agg(rk, e->rk), '{}') from unnest(array['Качество', 'ЗаказПокупателя', 'ЗаказПоставщику', 'Заказ', 'ДокументПартии', 'ПроцентРозничнойНаценки', 'СуммаВРознице', 'ПроцентАвтоматическихСкидок', 'УсловиеАвтоматическойСкидки', 'СпособСписанияОстаткаТоваров', 'СхемаРеализации']::text[]) rk where e ? rk)))) order by (e->>'НомерСтроки')::int), '[]')
    into goods
    from jsonb_array_elements(coalesce(d->'ТЧ.Товары', '[]')) e
    left join public.onec_raw gr on gr.meta = 'Справочник.Номенклатура' and gr.id = split_part(e->>'Номенклатура', ':', 2)
    left join public.goods g on g.code_1c = split_part(e->>'Номенклатура', ':', 2);
  for k in select key from jsonb_each(d) where key like 'ТЧ.%' and key not in ('ТЧ.Товары') loop
    tabs := tabs || jsonb_build_object(substr(k, 4), (select coalesce(jsonb_agg(app_private.mask_acc_json(app_private.onec_row(e - array['Себестоимость', 'СебестоимостьНУ']::text[])) order by (e->>'НомерСтроки')::int), '[]') from jsonb_array_elements(d->k) e));
  end loop;
  select coalesce(sum(amt), 0) into bal from app_private.settle_mov where contract = con;
  select * into op from app_private.settle_opening where contract = con;
  return jsonb_build_object('id', r.id, 'kind', coalesce(p->>'kind', 'main'), 'no', d->>'Номер', 'at', r.doc_at, 'posted', coalesce((d->>'Проведен')::boolean, false),
    'deleted', coalesce((d->>'ПометкаУдаления')::boolean, false),
    'u', coalesce((d->>'ОтражатьВУправленческомУчете')::boolean, false), 'b', coalesce((d->>'ОтражатьВБухгалтерскомУчете')::boolean, false),
    'op', app_private.onec_enum_ru(d->>'ВидОперации'), 'vp', app_private.onec_enum_ru(d->>'ВидПоступления'),
    'org', app_private.mask_acc_text(app_private.onec_ref_name(d->>'Организация')), 'org_id', (select o.company_id from public.onec_orgs o where o.code_1c = split_part(d->>'Организация', ':', 2)),
    'cp', app_private.mask_acc_text(app_private.onec_cp_name(d->>'Контрагент')), 'cp_del', app_private.onec_cp_del(d->>'Контрагент'), 'cp_id', (select o.counterparty_id from public.onec_partners o where o.code_1c = split_part(d->>'Контрагент', ':', 2)),
    'cp_code', (select o.code from public.onec_partners o where o.code_1c = split_part(d->>'Контрагент', ':', 2)),
    'contract', app_private.mask_acc_text(app_private.onec_ref_name(d->>'ДоговорКонтрагента')), 'contract_code', (select c.code from public.onec_contracts c where c.code_1c = con), 'contract_1c', con,
    'wh', coalesce(app_private.onec_ref_name(d->>'Склад'), app_private.onec_ref_name(d->>'СкладОрдер'), app_private.onec_ref_name(d->'ТЧ.Товары'->0->>'Склад')),
    -- v132: маршрут (у реализаций PRO1C_Регион, у возвратов от покупателя Регион); пустая ссылка не мешает второму
    'route', coalesce(app_private.onec_ref_name(d->>'PRO1C_Регион'), app_private.onec_ref_name(d->>'Регион')),
    -- v132: прочие реквизиты шапки — только из списка, по порядку; банковские счета только владельцу и разделу «Банк», номер скрыт
    'extra', (select coalesce(jsonb_agg(jsonb_build_object('k', w.fk, 'v', case when w.fk like 'БанковскийСчет%' then app_private.mask_acc_label(w.fv)
                 else app_private.mask_acc_text(w.fv) end) order by w.fn), '[]')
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
    'in_no', app_private.mask_acc_text(nullif(d->>'НомерВходящегоДокумента', '')), 'in_at', d->>'ДатаВходящегоДокумента',
    'dept', app_private.onec_ref_name(d->>'Подразделение'), 'resp', app_private.onec_ref_name(d->>'Ответственный'),
    'shipper', app_private.mask_acc_text(app_private.onec_ref_name(d->>'Грузоотправитель')), 'consignee', app_private.mask_acc_text(app_private.onec_ref_name(d->>'Грузополучатель')),
    'got', app_private.mask_acc_text(nullif(d->>'Получил', '')), 'addr', app_private.mask_acc_text(nullif(d->>'АдресДоставки', '')), 'agent', app_private.onec_ref_name(d->>'PRO1C_Агент'),
    'comment', app_private.mask_acc_text(nullif(d->>'Комментарий', '')),
    'goods', goods, 'tabs', tabs,
    'settle', jsonb_build_object('doc', (select jsonb_build_object('amt', sum(sd.amt), 'open', sum(sd.open)) from app_private.settle_doc sd where sd.doc = doc),
      'links', app_private.settle_doc_info(doc), 'balance', bal, 'opening', op.amt, 'opening_act', op.act_no, 'opening_from', op.act_from));
end $function$
;
