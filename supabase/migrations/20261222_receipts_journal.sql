-- Журнал «Поступление товаров и услуг» как в один-эс (Оля, 22.12.2026) и взаиморасчёты по договорам.
-- черновик функции убран из открытого доступа
alter function public.receipt_journal_old(jsonb) set schema app_private;

create or replace function public.receipt_journal(p jsonb default '{}')
returns jsonb language plpgsql security definer set search_path to '' as $$
declare m text := app_private.receipt_meta(p->>'kind'); a timestamptz; b timestamptz; q text := nullif(btrim(p->>'q'), '');
  cps text[]; cpq text[]; lim int := least(coalesce((p->>'lim')::int, 200), 1000); off int := coalesce((p->>'off')::int, 0); res jsonb; tot jsonb;
  cp_id bigint := nullif(p->>'cp', '')::bigint; op text := nullif(p->>'op', ''); org text := nullif(p->>'org', ''); unpaid boolean := coalesce((p->>'unpaid')::boolean, false);
begin
  if not app_private.receipts_ok() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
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
      'cp', app_private.onec_ref_name(f.data->>'Контрагент'), 'cp_code', (select op2.code from public.onec_partners op2 where op2.code_1c = split_part(f.data->>'Контрагент', ':', 2)),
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
end $$;
grant execute on function public.receipt_journal(jsonb) to authenticated;

-- Отборы журнала: виды операций (все из один-эс, даже если документов ещё нет) и организации
create or replace function public.receipt_filters(p jsonb default '{}')
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare m text := app_private.receipt_meta(p->>'kind');
begin
  if not app_private.receipts_ok() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return jsonb_build_object(
    'ops', case when m = 'Документ.ПоступлениеТоваровУслуг' then
       '[{"id":"ПокупкаКомиссия","name":"Покупка, комиссия"},{"id":"ВПереработку","name":"В переработку"},{"id":"Оборудование","name":"Оборудование"},{"id":"ОбъектыСтроительства","name":"Объекты строительства"},{"id":"БланкиСтрогогоУчета","name":"Бланки строгого учета"}]'::jsonb
      when m = 'Документ.ПоступлениеТоваровУслугВНТТ' then '[{"id":"ОтПоставщика","name":"От поставщика"}]'::jsonb else '[]'::jsonb end,
    'orgs', (select coalesce(jsonb_agg(jsonb_build_object('id', o.code_1c, 'name', coalesce(nullif(o.our_name, ''), o.name)) order by coalesce(nullif(o.our_name, ''), o.name)), '[]')
             from public.onec_orgs o where not o.deleted));
end $$;
grant execute on function public.receipt_filters(jsonb) to authenticated;

-- Документ, как форма один-эс: шапка, вкладки Товары / Молоко / Услуги / Тара / Дополнительно / Предоплата и его оплаты
create or replace function app_private.settle_doc_info(d text)
returns jsonb language sql stable security definer set search_path to '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('doc', x.other, 'kind', split_part(x.other, ':', 1), 'no', coalesce(r.data->>'Номер', case when x.other like 'Остаток:%' then 'Долг на 01.01.2026' end),
      'at', coalesce(r.doc_at, timestamptz '2026-01-01 00:00 Europe/Kyiv'), 'amt', x.amt, 'how', x.how,
      'desk', app_private.onec_ref_name(r.data->>'Касса'), 'cash_id', (select c.id from public.cash_ops c where c.onec_id = split_part(x.other, ':', 2) limit 1))
      order by r.doc_at nulls first), '[]')
  from (select l.b other, l.amt, l.how from app_private.settle_link l where l.a = d
        union all select l.a, l.amt, l.how from app_private.settle_link l where l.b = d) x
  left join public.onec_raw r on r.meta = split_part(x.other, ':', 1) and r.id = split_part(x.other, ':', 2)
$$;

create or replace function app_private.onec_row(e jsonb)
returns jsonb language sql stable security definer set search_path to '' as $$
  -- строка табличной части: ссылки заменены названиями, служебные поля убраны
  select coalesce(jsonb_object_agg(k, case when jsonb_typeof(v) = 'string' and v #>> '{}' like 'Справочник.%:%' then to_jsonb(coalesce(app_private.onec_ref_name(v #>> '{}'), ''))
                                          when jsonb_typeof(v) = 'string' and v #>> '{}' like 'Перечисление.%:%' then to_jsonb(coalesce(app_private.onec_enum_ru(v #>> '{}'), ''))
                                          when jsonb_typeof(v) = 'string' and v #>> '{}' like 'Документ.%:%' then to_jsonb(coalesce((select r.data->>'Номер' from public.onec_raw r where r.meta = split_part(v #>> '{}', ':', 1) and r.id = split_part(v #>> '{}', ':', 2)), ''))
                                          else v end), '{}')
  from jsonb_each(e) x(k, v)
  where v is not null and v <> 'null'::jsonb and v <> 'false'::jsonb and v <> '""'::jsonb and v <> '0'::jsonb
    and k !~ '^(УДАЛИТЬ|Удалить|КлючСвязи|СчетУчета|Счет|Субконто|Налоговое|ПланСчетов)' and not (jsonb_typeof(v) = 'string' and v #>> '{}' like 'ПланСчетов.%')
$$;

create or replace function public.receipt_doc(p jsonb default '{}')
returns jsonb language plpgsql stable security definer set search_path to '' as $$
#variable_conflict use_variable
declare m text := app_private.receipt_meta(p->>'kind'); r public.onec_raw; d jsonb; goods jsonb; tabs jsonb := '{}'; k text; doc text; con text; bal numeric; op record;
begin
  if not app_private.receipts_ok() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into r from public.onec_raw where meta = m and (id = p->>'id' or (p->>'id' is null and data->>'Номер' = p->>'no')) order by doc_at desc limit 1;
  if r.id is null then return null; end if;
  d := r.data; doc := m || ':' || r.id; con := split_part(d->>'ДоговорКонтрагента', ':', 2);
  -- Товары: артикул и код из номенклатуры, единица мест и обычная единица
  select coalesce(jsonb_agg(jsonb_build_object('n', (e->>'НомерСтроки')::int,
      'article', coalesce(nullif(g.article, ''), nullif(gr.data->>'Артикул', '')), 'code', coalesce(g.no_1c, gr.data->>'Код'), 'goods_id', g.id,
      'name', coalesce(gr.data->>'Наименование', g.name), 'supplier_name', nullif(e->>'НаименованиеПоставщика', ''),
      'unit_pl', app_private.onec_ref_name(e->>'ЕдиницаИзмеренияМест'), 'places', nullif((e->>'КоличествоМест')::numeric, 0),
      'qty', (e->>'Количество')::numeric, 'unit', app_private.onec_ref_name(e->>'ЕдиницаИзмерения'), 'coef', (e->>'Коэффициент')::numeric,
      'price', (e->>'Цена')::numeric, 'retail', nullif((e->>'ЦенаВРознице')::numeric, 0), 'sum', (e->>'Сумма')::numeric,
      'vat_rate', app_private.onec_enum_ru(e->>'СтавкаНДС'), 'vat', nullif((e->>'СуммаНДС')::numeric, 0),
      'wh', app_private.onec_ref_name(e->>'Склад'), 'series', app_private.onec_ref_name(e->>'СерияНоменклатуры'),
      'char', app_private.onec_ref_name(e->>'ХарактеристикаНоменклатуры')) order by (e->>'НомерСтроки')::int), '[]')
    into goods
    from jsonb_array_elements(coalesce(d->'ТЧ.Товары', '[]')) e
    left join public.onec_raw gr on gr.meta = 'Справочник.Номенклатура' and gr.id = split_part(e->>'Номенклатура', ':', 2)
    left join public.goods g on g.code_1c = split_part(e->>'Номенклатура', ':', 2);
  for k in select key from jsonb_each(d) where key like 'ТЧ.%' and key not in ('ТЧ.Товары') loop
    tabs := tabs || jsonb_build_object(substr(k, 4), (select coalesce(jsonb_agg(app_private.onec_row(e) order by (e->>'НомерСтроки')::int), '[]') from jsonb_array_elements(d->k) e));
  end loop;
  select coalesce(sum(amt), 0) into bal from app_private.settle_mov where contract = con;
  select * into op from app_private.settle_opening where contract = con;
  return jsonb_build_object('id', r.id, 'kind', coalesce(p->>'kind', 'main'), 'no', d->>'Номер', 'at', r.doc_at, 'posted', coalesce((d->>'Проведен')::boolean, false),
    'u', coalesce((d->>'ОтражатьВУправленческомУчете')::boolean, false), 'b', coalesce((d->>'ОтражатьВБухгалтерскомУчете')::boolean, false),
    'op', app_private.onec_enum_ru(d->>'ВидОперации'), 'vp', app_private.onec_enum_ru(d->>'ВидПоступления'),
    'org', app_private.onec_ref_name(d->>'Организация'), 'org_id', (select o.company_id from public.onec_orgs o where o.code_1c = split_part(d->>'Организация', ':', 2)),
    'cp', app_private.onec_ref_name(d->>'Контрагент'), 'cp_id', (select o.counterparty_id from public.onec_partners o where o.code_1c = split_part(d->>'Контрагент', ':', 2)),
    'cp_code', (select o.code from public.onec_partners o where o.code_1c = split_part(d->>'Контрагент', ':', 2)),
    'contract', app_private.onec_ref_name(d->>'ДоговорКонтрагента'), 'contract_code', (select c.code from public.onec_contracts c where c.code_1c = con), 'contract_1c', con,
    'wh', app_private.onec_ref_name(coalesce(d->>'Склад', d->'ТЧ.Товары'->0->>'Склад')),
    'order', (select x.data->>'Номер' from public.onec_raw x where x.meta = split_part(d->>'Сделка', ':', 1) and x.id = split_part(d->>'Сделка', ':', 2)),
    'sum', (d->>'СуммаДокумента')::numeric, 'cur', coalesce(app_private.onec_ref_name(d->>'ВалютаДокумента'), 'грн'),
    'vat_on', coalesce((d->>'УчитыватьНДС')::boolean, false), 'vat_in', coalesce((d->>'СуммаВключаетНДС')::boolean, false),
    'vat', (select sum((e->>'СуммаНДС')::numeric) from jsonb_each(d) t(k, v), jsonb_array_elements(case when t.k like 'ТЧ.%' and jsonb_typeof(t.v) = 'array' then t.v else '[]' end) e),
    'price_type', app_private.onec_ref_name(coalesce(d->>'ТипЦен', d->>'ТипЦенЗаМолоко')),
    'in_no', nullif(d->>'НомерВходящегоДокумента', ''), 'in_at', d->>'ДатаВходящегоДокумента',
    'dept', app_private.onec_ref_name(d->>'Подразделение'), 'resp', app_private.onec_ref_name(d->>'Ответственный'),
    'shipper', app_private.onec_ref_name(d->>'Грузоотправитель'), 'consignee', app_private.onec_ref_name(d->>'Грузополучатель'),
    'comment', nullif(d->>'Комментарий', ''),
    'goods', goods, 'tabs', tabs,
    'settle', jsonb_build_object('doc', (select jsonb_build_object('amt', sum(sd.amt), 'open', sum(sd.open)) from app_private.settle_doc sd where sd.doc = doc),
      'links', app_private.settle_doc_info(doc), 'balance', bal, 'opening', op.amt, 'opening_act', op.act_no, 'opening_from', op.act_from));
end $$;
grant execute on function public.receipt_doc(jsonb) to authenticated;

-- Взаиморасчёты контрагента по договорам: долг и незакрытые документы (как «Ведомость по взаиморасчётам» один-эс)
create or replace function public.cp_settle(p jsonb default '{}')
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare cps text[];
begin
  if not app_private.receipts_ok() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select coalesce(array_agg(code_1c), '{}') into cps from public.onec_partners where counterparty_id = (p->>'cp')::bigint;
  return (select coalesce(jsonb_agg(jsonb_build_object('contract', c.code_1c, 'name', c.name, 'code', c.code, 'kind', c.kind,
      'org', (select coalesce(nullif(o.our_name, ''), o.name) from public.onec_orgs o where o.code_1c = c.org_1c),
      'balance', s.bal, 'opening', op.amt, 'opening_act', op.act_no, 'opening_from', op.act_from, 'last', s.last,
      'open', (select coalesce(jsonb_agg(jsonb_build_object('doc', sd.doc, 'kind', split_part(sd.doc, ':', 1), 'id', split_part(sd.doc, ':', 2),
                 'no', coalesce(r.data->>'Номер', case when sd.doc like 'Остаток:%' then 'Долг на 01.01.2026' end), 'at', sd.at, 'amt', sd.amt, 'open', sd.open,
                 'comment', nullif(r.data->>'Комментарий', '')) order by sd.at), '[]')
               from app_private.settle_doc sd left join public.onec_raw r on r.meta = split_part(sd.doc, ':', 1) and r.id = split_part(sd.doc, ':', 2)
               where sd.contract = c.code_1c and sd.open <> 0)) order by s.last desc nulls last), '[]')
    from public.onec_contracts c
    join lateral (select sum(m.amt) bal, max(m.at) last from app_private.settle_mov m where m.contract = c.code_1c) s on s.last is not null
    left join app_private.settle_opening op on op.contract = c.code_1c
    where c.partner_1c = any(cps));
end $$;
grant execute on function public.cp_settle(jsonb) to authenticated;


select cron.schedule('adonai-settle', '3-59/10 * * * *', $c$set statement_timeout = '60s'; select app_private.settle_run(20000, 2000)$c$);
