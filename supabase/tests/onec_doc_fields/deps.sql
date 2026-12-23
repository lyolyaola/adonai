CREATE OR REPLACE FUNCTION app_private.has_section(p text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.app_users u
    where u.user_id = auth.uid() and u.status = 'active' and (u.role = 'owner' or u.is_admin or u.is_director or p = any(u.sections)))
    and app_private.aal_ok() $function$
;
CREATE OR REPLACE FUNCTION app_private.is_owner()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active' and u.role = 'owner')
    and app_private.aal_ok() $function$
;
CREATE OR REPLACE FUNCTION app_private.my_role()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select u.role from public.app_users u where u.user_id = auth.uid() and u.status = 'active' and app_private.aal_ok()
$function$
;
CREATE OR REPLACE FUNCTION app_private.onec_cp_del(v text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(v like 'Справочник.Контрагенты:%' and exists (
    select 1 from public.onec_partners op where op.code_1c = split_part(v, ':', 2) and op.deleted), false)
$function$
;
CREATE OR REPLACE FUNCTION app_private.onec_cp_name(v text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(app_private.onec_ref_name(v),
    case when v like 'Справочник.Контрагенты:%' then (select op.name from public.onec_partners op where op.code_1c = split_part(v, ':', 2)) end)
$function$
;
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
CREATE OR REPLACE FUNCTION app_private.receipts_ok()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select app_private.has_section('stock') or app_private.has_section('cash') or app_private.has_section('bank')
      or app_private.has_section('payments') or app_private.has_section('reports') or app_private.has_section('production')
$function$
;
CREATE OR REPLACE FUNCTION app_private.settle_doc_info(d text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('doc', x.other, 'kind', split_part(x.other, ':', 1), 'no', coalesce(r.data->>'Номер', case when x.other like 'Остаток:%' then 'Долг на 01.01.2026' end),
      'at', coalesce(r.doc_at, timestamptz '2026-01-01 00:00 Europe/Kyiv'), 'amt', x.amt, 'how', x.how,
      'desk', app_private.onec_ref_name(r.data->>'Касса'), 'cash_id', (select c.id from public.cash_ops c where c.onec_id = split_part(x.other, ':', 2) limit 1))
      order by r.doc_at nulls first), '[]')
  from (select l.b other, l.amt, l.how from app_private.settle_link l where l.a = d
        union all select l.a, l.amt, l.how from app_private.settle_link l where l.b = d) x
  left join public.onec_raw r on r.meta = split_part(x.other, ':', 1) and r.id = split_part(x.other, ':', 2)
$function$
;
CREATE OR REPLACE FUNCTION app_private.onec_row(e jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_object_agg(k, case when jsonb_typeof(v) = 'string' and v #>> '{}' like 'Справочник.%:%' then to_jsonb(coalesce(app_private.onec_ref_name(v #>> '{}'), ''))
                                          when jsonb_typeof(v) = 'string' and v #>> '{}' like 'Перечисление.%:%' then to_jsonb(coalesce(app_private.onec_enum_ru(v #>> '{}'), ''))
                                          when jsonb_typeof(v) = 'string' and v #>> '{}' like 'Документ.%:%' then to_jsonb(coalesce((select r.data->>'Номер' from public.onec_raw r where r.meta = split_part(v #>> '{}', ':', 1) and r.id = split_part(v #>> '{}', ':', 2)), ''))
                                          else v end), '{}')
  from jsonb_each(e) x(k, v)
  where v is not null and v <> 'null'::jsonb and v <> 'false'::jsonb and v <> '""'::jsonb and v <> '0'::jsonb
    and k !~ '^(УДАЛИТЬ|Удалить|КлючСвязи|СчетУчета|Счет|Субконто|Налоговое|ПланСчетов)' and not (jsonb_typeof(v) = 'string' and v #>> '{}' like 'ПланСчетов.%')
$function$
;
CREATE OR REPLACE FUNCTION app_private.onec_ref_name(v text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select r.data->>'Наименование' from public.onec_raw r
  where v like '%:%' and r.meta = split_part(v, ':', 1) and r.id = split_part(v, ':', 2)
$function$
;
CREATE OR REPLACE FUNCTION app_private.onec_enum_ru(v text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select case split_part(coalesce(v, ''), ':', 2)
    when 'ПокупкаКомиссия' then 'Покупка, комиссия' when 'ВПереработку' then 'В переработку' when 'Оборудование' then 'Оборудование'
    when 'ОбъектыСтроительства' then 'Объекты строительства' when 'БланкиСтрогогоУчета' then 'Бланки строгого учета'
    when 'ОтПоставщика' then 'От поставщика' when 'НаСклад' then 'На склад' when 'НаКомиссию' then 'На комиссию' when 'ПоОрдеру' then 'По ордеру'
    when 'БезНДС' then 'Без НДС' when 'НДС20' then '20%' when 'НДС7' then '7%' when 'НДС0' then '0%' when 'НеНДС' then 'Не НДС'
    when '' then null else regexp_replace(split_part(v, ':', 2), '([а-яё])([А-ЯЁ])', '\1 \2', 'g') end
$function$
;
