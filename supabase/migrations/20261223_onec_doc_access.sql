-- v133 (ветка claude/onec-doc-form): public.receipt_doc с правами по журналам (задача «Права доступа», ветка claude/access-areas).
-- Идёт ПОСЛЕ 20261223_access_areas.sql: нужны app_private.onec_raw_access, acc_free, acc_text, acc_num, see_cost, acc_view.
-- Отличия от v132 (20261222_onec_doc_fields.sql):
--  * документ по ID: чужая организация — not_allowed; своя организация без вида документа или склада — только {id, kind, no, at, locked}, без сумм;
--  * комментарий, «Получил», адрес доставки, «Содержание» в строках — только с правом «Видит комментарии» (иначе пусто), номера в них скрыты;
--  * названия, номера, реквизиты — маска, полный номер только с правом «полный номер счёта»;
--  * банковские счета в шапке — только с журналом «Банк»; себестоимость на вкладках — только с правом «себестоимость».
--  * ревью Дота 23.12: проверяются все склады документа (onec_doc_whs_ok); оплаты и зачёты — каждый связанный документ по своим правам
--    (onec_link_access: чужая организация — ничего, своя без прав — строка без суммы и ссылки); долг по договору и «оплачено» — только с «Контрагенты».
-- Откат к v132: функция из 20261222_onec_doc_fields.sql; к рабочей: supabase/ops/onec_doc_fields/rollback.sql.

-- строки табличных частей: маска номеров (полностью — с правом), «Содержание» — свободный текст
create or replace function app_private.acc_json(j jsonb) returns jsonb
  language sql stable security definer set search_path to '' as $f$
  select case when j is null then null else
    (select coalesce(jsonb_object_agg(k, case when k = 'Содержание' and jsonb_typeof(v) = 'string' then to_jsonb(app_private.acc_free(v #>> '{}'))
                                             when jsonb_typeof(v) = 'string' then to_jsonb(app_private.acc_text(v #>> '{}')) else v end), '{}')
       from jsonb_each(j) x(k, v)) end
$f$;
revoke all on function app_private.acc_json(jsonb) from public, anon, authenticated;

-- v133, ревью Дота 23.12 (блокер 1): все склады документа — шапка «Склад», «Склад (ордер)» и склад каждой строки всех табличных частей.
-- Документ открывается целиком, только если открыт каждый из них; документ без склада — только тому, у кого «все склады».
create or replace function app_private.onec_doc_whs_ok(p_data jsonb) returns boolean
  language sql stable security definer set search_path to '' as $f$
  with w as (
    select distinct split_part(v, ':', 2) c from (
      select p_data->>'Склад' v union all select p_data->>'СкладОрдер'
      union all select e->>'Склад' from jsonb_each(p_data) t(k, tv), jsonb_array_elements(case when t.k like 'ТЧ.%' and jsonb_typeof(t.tv) = 'array' then t.tv else '[]' end) e) x
    where nullif(split_part(v, ':', 2), '') is not null and split_part(v, ':', 2) <> '00000000-0000-0000-0000-000000000000')
  select case when not exists (select 1 from w) then app_private.wh_ok('') else not exists (select 1 from w where not app_private.wh_ok(w.c)) end
$f$;
revoke all on function app_private.onec_doc_whs_ok(jsonb) from public, anon, authenticated;

-- v133, ревью Дота 23.12 (блокер 2): связанный документ взаиморасчётов — что можно показать этому человеку.
-- 'none' — чужая или неизвестная организация (ничего); 'row' — своя, но нет права на журнал, кассу или склад (вид, номер, дата — без суммы и ссылки);
-- 'full' — касса: «Касса» + своя касса и организация; банк: «Банк»; документы один-эс: вид документа и все склады; корректировки: «Контрагенты».
create or replace function app_private.onec_link_access(p_doc text) returns text
  language plpgsql stable security definer set search_path to '' as $f$
declare r public.onec_raw; mt text := split_part(p_doc, ':', 1);
begin
  select * into r from public.onec_raw where meta = mt and id = split_part(p_doc, ':', 2);
  if r.id is null or not app_private.co_ok_1c(split_part(r.data->>'Организация', ':', 2)) then return 'none'; end if;
  if mt in ('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер') then
    return case when app_private.acc_view('cash.journal') and exists (select 1 from public.cash_ops c where c.onec_id = r.id and app_private.cash_ok(c.desk_id, c.company_id))
      then 'full' else 'row' end;
  elsif mt like 'Документ.ПлатежноеПоручение%' or mt like 'Документ.ПлатежныйОрдер%' then
    return case when app_private.acc_view('bank.journal') then 'full' else 'row' end;
  elsif app_private.onec_doc_area(mt) is not null then
    return case when app_private.onec_raw_access(r.meta, r.data) = 'full' and app_private.onec_doc_whs_ok(r.data) then 'full' else 'row' end;
  else
    return case when app_private.acc_view('ref.cps') then 'full' else 'row' end;
  end if;
end $f$;
revoke all on function app_private.onec_link_access(text) from public, anon, authenticated;

-- Оплаты и зачёты документа по правам: чужое — не показывается, без прав — строка без суммы и ссылки.
-- «Долг на 01.01.2026» (Остаток) — только тому, кому видны взаиморасчёты договора (p_settle).
create or replace function app_private.settle_doc_links(p_doc text, p_settle boolean) returns jsonb
  language sql stable security definer set search_path to '' as $f$
  select coalesce(jsonb_agg(case when a.acc = 'full' then l.e else jsonb_build_object('kind', l.e->>'kind', 'no', l.e->'no', 'at', l.e->'at', 'locked', true) end
           order by l.o), '[]')
  from jsonb_array_elements(app_private.settle_doc_info(p_doc)) with ordinality l(e, o)
  cross join lateral (select case when l.e->>'kind' = 'Остаток' then case when p_settle then 'full' else 'none' end
                                  else app_private.onec_link_access(l.e->>'doc') end acc) a
  where a.acc <> 'none'
$f$;
revoke all on function app_private.settle_doc_links(text, boolean) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.receipt_doc(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare m text := app_private.receipt_meta(p->>'kind'); r public.onec_raw; acc text; sok boolean; d jsonb; goods jsonb; tabs jsonb := '{}'; k text; doc text; con text; bal numeric; op record;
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
  acc := app_private.onec_raw_access(r.meta, r.data);
  -- все склады документа, не только шапки и первой строки (ревью Дота 23.12)
  if acc = 'full' and not app_private.onec_doc_whs_ok(r.data) then acc := 'row'; end if;
  case acc
    when 'none' then raise exception using errcode = '42501', message = 'not_allowed';
    when 'row' then return jsonb_build_object('id', r.id, 'kind', coalesce(p->>'kind', 'main'), 'no', r.data->>'Номер', 'at', r.doc_at, 'locked', true);
    else null;
  end case;
  d := r.data; doc := m || ':' || r.id; con := split_part(d->>'ДоговорКонтрагента', ':', 2);
  -- Товары: артикул и код из номенклатуры, единица мест и обычная единица
  select coalesce(jsonb_agg(jsonb_build_object('n', (e->>'НомерСтроки')::int,
      'article', coalesce(nullif(g.article, ''), nullif(gr.data->>'Артикул', '')), 'code', coalesce(g.no_1c, gr.data->>'Код'), 'goods_id', g.id,
      'name', app_private.acc_text(coalesce(gr.data->>'Наименование', g.name)), 'supplier_name', app_private.acc_text(nullif(e->>'НаименованиеПоставщика', '')),
      'unit_pl', app_private.onec_ref_name(e->>'ЕдиницаИзмеренияМест'), 'places', nullif((e->>'КоличествоМест')::numeric, 0),
      'qty', (e->>'Количество')::numeric, 'unit', app_private.onec_ref_name(e->>'ЕдиницаИзмерения'), 'coef', (e->>'Коэффициент')::numeric,
      'price', (e->>'Цена')::numeric, 'retail', nullif((e->>'ЦенаВРознице')::numeric, 0), 'sum', (e->>'Сумма')::numeric,
      'disc', nullif((e->>'ПроцентСкидкиНаценки')::numeric, 0),
      'vat_rate', app_private.onec_enum_ru(e->>'СтавкаНДС'), 'vat', nullif((e->>'СуммаНДС')::numeric, 0),
      'wh', app_private.onec_ref_name(e->>'Склад'), 'series', app_private.onec_ref_name(e->>'СерияНоменклатуры'),
      'char', app_private.onec_ref_name(e->>'ХарактеристикаНоменклатуры'),
      -- v132: номенклатурная группа из карточки товара и заполненные колонки строки — только из списка
      'ngroup', app_private.onec_ref_name(gr.data->>'НоменклатурнаяГруппа'),
      'x', app_private.acc_json(app_private.onec_row((select coalesce(jsonb_object_agg(rk, e->rk), '{}') from unnest(array['Качество', 'ЗаказПокупателя', 'ЗаказПоставщику', 'Заказ', 'ДокументПартии', 'ПроцентРозничнойНаценки', 'СуммаВРознице', 'ПроцентАвтоматическихСкидок', 'УсловиеАвтоматическойСкидки', 'СпособСписанияОстаткаТоваров', 'СхемаРеализации']::text[]) rk where e ? rk)))) order by (e->>'НомерСтроки')::int), '[]')
    into goods
    from jsonb_array_elements(coalesce(d->'ТЧ.Товары', '[]')) e
    left join public.onec_raw gr on gr.meta = 'Справочник.Номенклатура' and gr.id = split_part(e->>'Номенклатура', ':', 2)
    left join public.goods g on g.code_1c = split_part(e->>'Номенклатура', ':', 2);
  for k in select key from jsonb_each(d) where key like 'ТЧ.%' and key not in ('ТЧ.Товары') loop
    tabs := tabs || jsonb_build_object(substr(k, 4), (select coalesce(jsonb_agg(app_private.acc_json(app_private.onec_row(e - case when app_private.see_cost() then '{}'::text[] else array['Себестоимость', 'СебестоимостьНУ']::text[] end)) order by (e->>'НомерСтроки')::int), '[]') from jsonb_array_elements(d->k) e));
  end loop;
  -- взаиморасчёты договора (долг, оплачено ли) — как в карточке контрагента: «Контрагенты» и своя организация договора
  sok := app_private.acc_view('ref.cps') and app_private.co_ok_1c(coalesce((select c.org_1c from public.onec_contracts c where c.code_1c = con), split_part(d->>'Организация', ':', 2)));
  select coalesce(sum(amt), 0) into bal from app_private.settle_mov where contract = con;
  select * into op from app_private.settle_opening where contract = con;
  return jsonb_build_object('id', r.id, 'kind', coalesce(p->>'kind', 'main'), 'no', d->>'Номер', 'at', r.doc_at, 'posted', coalesce((d->>'Проведен')::boolean, false),
    'deleted', coalesce((d->>'ПометкаУдаления')::boolean, false),
    'u', coalesce((d->>'ОтражатьВУправленческомУчете')::boolean, false), 'b', coalesce((d->>'ОтражатьВБухгалтерскомУчете')::boolean, false),
    'op', app_private.onec_enum_ru(d->>'ВидОперации'), 'vp', app_private.onec_enum_ru(d->>'ВидПоступления'),
    'org', app_private.acc_text(app_private.onec_ref_name(d->>'Организация')), 'org_id', (select o.company_id from public.onec_orgs o where o.code_1c = split_part(d->>'Организация', ':', 2)),
    'cp', app_private.acc_text(app_private.onec_cp_name(d->>'Контрагент')), 'cp_del', app_private.onec_cp_del(d->>'Контрагент'), 'cp_id', (select o.counterparty_id from public.onec_partners o where o.code_1c = split_part(d->>'Контрагент', ':', 2)),
    'cp_code', (select o.code from public.onec_partners o where o.code_1c = split_part(d->>'Контрагент', ':', 2)),
    'contract', app_private.acc_text(app_private.onec_ref_name(d->>'ДоговорКонтрагента')), 'contract_code', (select c.code from public.onec_contracts c where c.code_1c = con), 'contract_1c', con,
    'wh', coalesce(app_private.onec_ref_name(d->>'Склад'), app_private.onec_ref_name(d->>'СкладОрдер'), app_private.onec_ref_name(d->'ТЧ.Товары'->0->>'Склад')),
    -- v132: маршрут (у реализаций PRO1C_Регион, у возвратов от покупателя Регион); пустая ссылка не мешает второму
    'route', coalesce(app_private.onec_ref_name(d->>'PRO1C_Регион'), app_private.onec_ref_name(d->>'Регион')),
    -- v132: прочие реквизиты шапки — только из списка, по порядку; банковские счета только владельцу и разделу «Банк», номер скрыт
    'extra', (select coalesce(jsonb_agg(jsonb_build_object('k', w.fk, 'v', case when w.fk like 'БанковскийСчет%' then app_private.acc_num(w.fv)
                 else app_private.acc_text(w.fv) end) order by w.fn), '[]')
      from (select u.fn, u.fk, app_private.onec_row(jsonb_build_object(u.fk, d->u.fk))->>u.fk fv
            from unnest(array['ВидПередачи', 'PRO1C_ВидВзаиморасчетов', 'УсловиеПродаж', 'МестоСоставленияДокумента', 'ПредставительОрганизации', 'Проект', 'ТипЦенЗаМолоко', 'БанковскийСчетОрганизации', 'БанковскийСчетКонтрагента']::text[]) with ordinality u(fk, fn)
            where d ? u.fk and (u.fk not like 'БанковскийСчет%' or app_private.acc_view('bank.journal'))
              and not (u.fk = 'ТипЦенЗаМолоко' and nullif(d->>'ТипЦен', '') is null)) w
      where nullif(btrim(w.fv), '') is not null),
    'order', (select x.data->>'Номер' from public.onec_raw x where x.meta = split_part(d->>'Сделка', ':', 1) and x.id = split_part(d->>'Сделка', ':', 2)),
    'sum', (d->>'СуммаДокумента')::numeric, 'cur', coalesce(app_private.onec_ref_name(d->>'ВалютаДокумента'), 'грн'),
    'vat_on', coalesce((d->>'УчитыватьНДС')::boolean, false), 'vat_in', coalesce((d->>'СуммаВключаетНДС')::boolean, false),
    'vat', (select sum((e->>'СуммаНДС')::numeric) from jsonb_each(d) t(k, v), jsonb_array_elements(case when t.k like 'ТЧ.%' and jsonb_typeof(t.v) = 'array' then t.v else '[]' end) e),
    'price_type', app_private.onec_ref_name(coalesce(d->>'ТипЦен', d->>'ТипЦенЗаМолоко')),
    'in_no', app_private.acc_text(nullif(d->>'НомерВходящегоДокумента', '')), 'in_at', d->>'ДатаВходящегоДокумента',
    'dept', app_private.onec_ref_name(d->>'Подразделение'), 'resp', app_private.onec_ref_name(d->>'Ответственный'),
    'shipper', app_private.acc_text(app_private.onec_ref_name(d->>'Грузоотправитель')), 'consignee', app_private.acc_text(app_private.onec_ref_name(d->>'Грузополучатель')),
    'got', app_private.acc_free(nullif(d->>'Получил', '')), 'addr', app_private.acc_free(nullif(d->>'АдресДоставки', '')), 'agent', app_private.onec_ref_name(d->>'PRO1C_Агент'),
    'comment', app_private.acc_free(nullif(d->>'Комментарий', '')),
    'goods', goods, 'tabs', tabs,
    'settle', case when sok then jsonb_build_object('doc', (select jsonb_build_object('amt', sum(sd.amt), 'open', sum(sd.open)) from app_private.settle_doc sd where sd.doc = doc),
        'links', app_private.settle_doc_links(doc, true), 'balance', bal, 'opening', op.amt, 'opening_act', op.act_no, 'opening_from', op.act_from)
      else jsonb_build_object('locked', true, 'doc', jsonb_build_object('amt', null, 'open', null), 'links', app_private.settle_doc_links(doc, false)) end);
end $function$
;
