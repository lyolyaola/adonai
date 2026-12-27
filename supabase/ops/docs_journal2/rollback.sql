-- Откат 20261225_docs_journal2.sql: функции возвращаются к виду после 20261224_docs_journal.sql.
-- Строки прав новых видов и строки указателя остаются: без этих функций их ничто не читает, документы один-эс не тронуты.
begin;
CREATE OR REPLACE FUNCTION app_private.receipt_meta(k text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select case coalesce(k, 'main')
    when 'ntt' then 'Документ.ПоступлениеТоваровУслугВНТТ' when 'proc' then 'Документ.ПоступлениеИзПереработки'
    when 'sale' then 'Документ.РеализацияТоваровУслуг' when 'ret' then 'Документ.ВозвратТоваровОтПокупателя'
    when 'order' then 'Документ.ЗаказПокупателя' when 'move' then 'Документ.ПеремещениеТоваров'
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
    when 'order' then 'sales.orders' when 'Документ.ЗаказПокупателя' then 'sales.orders'
    when 'move' then 'doc.move' when 'Документ.ПеремещениеТоваров' then 'doc.move'
    when 'retsup' then 'doc.retsup' when 'Документ.ВозвратТоваровПоставщику' then 'doc.retsup'
    when 'retntt' then 'doc.retntt' when 'Документ.ВозвратТоваровПоставщикуИзНТТ' then 'doc.retntt' end $function$
;

CREATE OR REPLACE FUNCTION app_private.receipts_ok()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select app_private.acc_view_any(array['doc.receipt','doc.receipt_ntt','doc.receipt_proc','doc.sale','doc.ret','doc.retsup','doc.retntt','doc.move','sales.orders']) $function$
;

CREATE OR REPLACE FUNCTION app_private.onec_docs_metas()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select array(select app_private.receipt_meta(k) from unnest(array['main','ntt','proc','retsup','retntt','order','sale','ret','move']) k) $function$
;

CREATE OR REPLACE FUNCTION app_private.docs_kind_ok(k text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if k not in ('main','ntt','proc','retsup','retntt','order','sale','ret','move') then raise exception using errcode = '22023', message = 'bad_kind'; end if;
  if not app_private.acc_view(coalesce(app_private.onec_doc_area(k), '-')) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return app_private.receipt_meta(k);
end $function$
;

CREATE OR REPLACE FUNCTION app_private.docs_flt_fn(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare act text := p->>'action'; k text := coalesce(nullif(p->>'kind', ''), 'main'); fl text := p->>'field'; q text := left(btrim(coalesce(p->>'q', '')), 80); lk text; m text; v_iban boolean := app_private.see_iban();
begin
  if act = 'kinds' then
    if not app_private.me_active() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    return coalesce((select jsonb_agg(z order by n) from unnest(array['main','ntt','proc','retsup','retntt','order','sale','ret','move']) with ordinality u(z, n) where app_private.acc_view(coalesce(app_private.onec_doc_area(z), '-'))), '[]'::jsonb);
  end if;
  m := app_private.docs_kind_ok(k);
  if act in ('hist', 'hist_save') then return app_private.jr_hist_fn('docs:' || k, p); end if;
  if act = 'orgs' then
    return coalesce((select jsonb_agg(jsonb_build_object('id', o.code_1c, 'name', coalesce(nullif(o.our_name, ''), o.name)) order by coalesce(nullif(o.our_name, ''), o.name)) from public.onec_orgs o where not o.deleted and app_private.co_ok(o.company_id)), '[]'::jsonb);
  end if;
  if act is distinct from 'values' or fl is null or fl not in ('cp', 'contract', 'wh', 'wh2', 'dept', 'resp', 'agent', 'route', 'op') then raise exception using errcode = '22023', message = 'bad_action'; end if;
  lk := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return coalesce((with x as (select z.cp_id, (z.d).* from app_private.docs_rows(k, '2000-01-01', '2100-01-01') z),
    g as (select v, max(at) last from (select case fl when 'cp' then coalesce(x.cp_id::text, 'c:' || x.cp) when 'contract' then x.contract when 'wh' then x.wh when 'wh2' then x.wh2 when 'dept' then x.dept when 'resp' then x.resp when 'agent' then x.agent when 'route' then x.route else x.op end v, x.at from x) y where v is not null group by v),
    n as (select g.v, g.last, case fl when 'cp' then coalesce((select c.name from public.counterparties c where g.v ~ '^\d{1,18}$' and c.id = case when g.v ~ '^\d{1,18}$' then g.v::bigint end), (select p1.name from public.onec_partners p1 where 'c:' || p1.code_1c = g.v))
             when 'contract' then (select concat_ws(' · ', c.code, c.name) from public.onec_contracts c where c.code_1c = g.v) else coalesce(app_private.onec_ref_name(g.v), g.v) end nm,
            case fl when 'cp' then (select c.code from public.counterparties c where c.id = case when g.v ~ '^\d{1,18}$' then g.v::bigint end) when 'contract' then (select p1.name from public.onec_contracts c join public.onec_partners p1 on p1.code_1c = c.partner_1c where c.code_1c = g.v) end sub from g),
    w as (select n.v, n.last, case when v_iban then n.nm else app_private.mask_acc_text(n.nm) end nm, case when v_iban then n.sub else app_private.mask_acc_text(n.sub) end sub from n)
    -- подразделение, ответственный, агент, маршрут и вид операции отбираются по названию, остальное — по ключу
    select jsonb_agg(jsonb_build_object('v', case when fl in ('dept', 'resp', 'agent', 'route', 'op') then z.nm else z.v end, 'n', coalesce(z.nm, z.v), 'sub', z.sub) order by z.pr, z.last desc)
      from (select w.*, not coalesce(w.nm ilike substr(lk, 2), false) pr from w where q = '' or w.nm ilike lk or w.sub ilike lk order by 5, w.last desc limit 60) z), '[]'::jsonb);
end $function$
;

CREATE OR REPLACE FUNCTION app_private.onec_docs_row(p_meta text, p_id text, p_at timestamp with time zone, d jsonb)
 RETURNS app_private.onec_docs
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select row(p_meta, p_id, p_at, d->>'Номер', split_part(d->>'Организация', ':', 2), nullif(split_part(d->>'Контрагент', ':', 2), ''), nullif(split_part(d->>'ДоговорКонтрагента', ':', 2), ''),
    -- то же правило, что в onec_wh_all_ok: все склады шапки и строк
    coalesce((select array_agg(distinct w) from (
        select split_part(d->>k, ':', 2) w from unnest(array['Склад', 'СкладОрдер', 'СкладОтправитель', 'СкладПолучатель', 'СкладГруппа']) k where nullif(d->>k, '') is not null
        union select split_part(e->>'Склад', ':', 2) from jsonb_each(d) t, jsonb_array_elements(case when jsonb_typeof(t.value) = 'array' then t.value else '[]' end) e
         where t.key like 'ТЧ.%' and jsonb_typeof(e) = 'object' and nullif(e->>'Склад', '') is not null) z), '{}'),
    nullif(coalesce(nullif(d->>'Склад', ''), nullif(d->>'СкладОрдер', ''), nullif(d->>'СкладОтправитель', ''), nullif(d->>'СкладГруппа', ''), d->'ТЧ.Товары'->0->>'Склад'), ''), nullif(d->>'СкладПолучатель', ''),
    app_private.onec_enum_ru(d->>'ВидОперации'), app_private.onec_enum_ru(d->>'ВидПоступления'), case when d->>'СуммаДокумента' ~ '^\s*-?\d+(\.\d+)?\s*$' then (d->>'СуммаДокумента')::numeric end, nullif(d->>'ВалютаДокумента', ''),
    nullif(d->>'Подразделение', ''), nullif(d->>'Ответственный', ''), nullif(d->>'PRO1C_Агент', ''), coalesce(nullif(d->>'PRO1C_Регион', ''), nullif(d->>'Регион', '')),
    coalesce(lower(d->>'ОтражатьВУправленческомУчете') = 'true', false), coalesce(lower(d->>'ОтражатьВБухгалтерскомУчете') = 'true', false),
    coalesce(lower(d->>'Проведен') = 'true', false), coalesce(lower(d->>'ПометкаУдаления') = 'true', false),
    nullif(d->>'НомерВходящегоДокумента', ''), nullif(d->>'ДатаВходящегоДокумента', ''), nullif(btrim(d->>'Комментарий'), ''), nullif(d->>'Сделка', ''))::app_private.onec_docs $function$
;

CREATE OR REPLACE FUNCTION app_private.docs_rows(k text, ta timestamp with time zone, tb timestamp with time zone)
 RETURNS TABLE(src text, d app_private.onec_docs, cp_id bigint, st text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m text := app_private.docs_kind_ok(k); orgs text[] := app_private.my_orgs_1c(); wa boolean := app_private.wh_ok(''); ws text[]; ag bigint := app_private.my_agent();
begin
  ws := array(select s.ref from public.user_scope s where s.user_id = auth.uid() and s.kind = 'warehouse');
  -- торговому — только его заказы с сайта: в один-эс нет надёжной связи «этот вход — этот агент»
  if k <> 'order' or ag is null then
    return query select '1c'::text, o, p.counterparty_id, case when o.deleted then 'del' when o.posted then 'ok' else 'draft' end
      from app_private.onec_docs o left join public.onec_partners p on p.code_1c = o.cp
     where o.meta = m and o.at >= ta and o.at < tb and o.org = any (orgs) and (wa or (o.whs <> '{}' and o.whs <@ ws));
  end if;
  if k = 'order' then
    return query select 'site'::text, row('Адонай', s.id::text, s.created_at, s.no, null, null, null, '{}'::text[], null, null, null, null, s.total, null, null, g.name, g.name, r.name, true, false, s.status <> 'cancelled', false,
        null, null, s.comment, null)::app_private.onec_docs, s.counterparty_id, s.status
      from public.sales_orders s left join public.sales_agents g on g.id = s.agent_id left join public.sales_routes r on r.id = s.route_id
     where s.order_date >= (ta at time zone 'Europe/Kyiv')::date and s.order_date < (tb at time zone 'Europe/Kyiv')::date and (ag is null or s.agent_id = ag);
  end if;
end $function$
;

CREATE OR REPLACE FUNCTION app_private.docs_jr_spec()
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select '{"tm":"date","no":"text","src":"id","op":"text","cp":"id","cp_t":"text","contract":"id","wh":"id","wh2":"id","org":"id","dept":"text","resp":"text","agent":"text","route":"text",
           "sum":"num","b":"id","paid":"id","in_no":"text","comment":"text","st":"id"}'::jsonb $function$
;

CREATE OR REPLACE FUNCTION app_private.docs_journal_fn(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare k text := coalesce(nullif(p->>'kind', ''), 'main'); m text := app_private.docs_kind_ok(k); ta timestamptz; tb timestamptz; q text := nullif(left(btrim(coalesce(p->>'q', '')), 100), ''); lk text;
  v_free boolean := app_private.acc_view('data.free_text'); v_iban boolean := app_private.see_iban(); cn jsonb; sr jsonb; lim int := greatest(1, least(coalesce((p->>'lim')::int, 300), 500)); off int := greatest(0, coalesce((p->>'off')::int, 0)); r jsonb;
begin
  cn := app_private.jr_conds(p->'conds', app_private.docs_jr_spec()); sr := app_private.jr_sort(p->'sort', app_private.docs_jr_spec() - 'cp_t' - 'contract');
  if (cn @> '[{"f":"comment"}]' or sr @> '[{"f":"comment"}]') and not v_free then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if cn @> '[{"f":"cp_t"}]' then raise exception using errcode = '22023', message = 'bad_filter'; end if;
  ta := coalesce(nullif(p->>'from', '')::date, '2000-01-01')::timestamp at time zone 'Europe/Kyiv'; tb := (coalesce(nullif(p->>'to', '')::date, '2100-01-01') + 1)::timestamp at time zone 'Europe/Kyiv';
  lk := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  with x as materialized (select z.src, (z.d).*, z.cp_id, z.st from app_private.docs_rows(k, ta, tb) z),
    -- названия нужны только отбору и порядку: каждое читаем один раз
    nm as materialized (select v, case when v_iban then n else app_private.mask_acc_text(n) end n from (select v, coalesce(app_private.onec_ref_name(v), case when v not like '%:%' then v end) n
        from (select distinct unnest(array[x.wh, x.wh2, x.dept, x.resp, x.agent, x.route]) v from x where cn is not null or sr is not null) y where v is not null) w),
    cps as materialized (select c.id, c.code, case when v_iban then c.name else app_private.mask_acc_text(c.name) end n from public.counterparties c where c.id in (select cp_id from x where src = 'site')),
    y as (select x.*, sd.amt samt, sd.open sopen, case when x.src = '1c' then case when v_iban then p1.name else app_private.mask_acc_text(p1.name) end else cps.n end cp_n, coalesce(p1.code, cps.code) cp_code, coalesce(p1.deleted, false) cp_del, p1.edrpou, p1.inn
        from x left join public.onec_partners p1 on p1.code_1c = x.cp left join cps on x.src = 'site' and cps.id = x.cp_id
        left join lateral (select sum(s.amt) amt, sum(s.open) open from app_private.settle_doc s where x.src = '1c' and s.doc = m || ':' || x.id) sd on true),
    f as (select y.*, j.jr from y left join lateral (select case when cn is not null or sr is not null then jsonb_build_object(
          'tm', ((y.at at time zone 'Europe/Kyiv')::date)::text, 'tm_o', extract(epoch from y.at), 'no', y.no, 'src', y.src, 'op', y.op, 'cp', coalesce(y.cp_id::text, 'c:' || y.cp), 'cp_t', y.cp_n, 'contract', y.contract,
          'wh', y.wh, 'wh_o', (select n from nm where v = y.wh), 'wh2', y.wh2, 'wh2_o', (select n from nm where v = y.wh2), 'org', y.org, 'org_o', (select coalesce(nullif(o.our_name, ''), o.name) from public.onec_orgs o where o.code_1c = y.org),
          'dept', (select n from nm where v = y.dept), 'resp', (select n from nm where v = y.resp), 'agent', (select n from nm where v = y.agent), 'route', (select n from nm where v = y.route), 'sum', y.sum,
          'b', case when y.u and y.b then 'both' when y.b then 'buh' else 'mgmt' end, 'paid', case when y.samt is null then null when abs(coalesce(y.sopen, 0)) < 0.005 then 'yes' when abs(y.sopen) >= abs(y.samt) - 0.005 then 'no' else 'part' end,
          'in_no', case when v_iban then y.in_no else app_private.mask_acc_text(y.in_no) end, 'st', y.st,
          'comment', case when v_free then case when v_iban then y.comment else app_private.mask_acc_text(y.comment) end end) end jr) j on true
       where (cn is null or app_private.jr_match(j.jr, cn))
         and (not coalesce((p->>'unpaid')::boolean, false) or abs(coalesce(y.sopen, 0)) >= 0.005)
         and (q is null or y.no ilike lk or y.cp_n ilike lk or y.cp_code = q or y.edrpou = q or y.inn = q or (case when v_iban then y.in_no else app_private.mask_acc_text(y.in_no) end) ilike lk
              or (v_free and (case when v_iban then y.comment else app_private.mask_acc_text(y.comment) end) ilike lk))),
    o as (select f.*, row_number() over (order by s.n1 nulls last, s.a1 collate "uk-x-icu" nulls last, s.d1 collate "uk-x-icu" desc nulls last, s.n2 nulls last, s.a2 collate "uk-x-icu" nulls last, s.d2 collate "uk-x-icu" desc nulls last,
            s.n3 nulls last, s.a3 collate "uk-x-icu" nulls last, s.d3 collate "uk-x-icu" desc nulls last, f.at desc, f.no desc, f.src, f.id) rn from f left join lateral app_private.jr_keys(f.jr, sr) s on sr is not null)
  select jsonb_build_object('kind', k, 'total', (select jsonb_build_object('n', count(*), 'sum', coalesce(sum(o.sum) filter (where o.st not in ('del', 'draft', 'cancelled')), 0), 'off', count(*) filter (where o.st in ('del', 'draft', 'cancelled')),
        'open', coalesce(sum(o.sopen), 0), 'site', count(*) filter (where o.src = 'site')) from o), 'has_more', (select count(*) from o) > off + lim,
    'rows', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'src', g.src, 'no', g.no, 'at', g.at, 'u', g.u, 'b', g.b, 'st', g.st, 'op', g.op, 'vp', g.vp, 'sum', g.sum, 'cur', coalesce(app_private.onec_ref_name(g.cur), 'грн'),
        'cp', g.cp_n, 'cp_id', g.cp_id, 'cp_key', coalesce(g.cp_id::text, 'c:' || g.cp), 'cp_del', g.cp_del, 'cp_code', g.cp_code, 'contract', app_private.onec_ref_name('Справочник.ДоговорыКонтрагентов:' || g.contract), 'contract_1c', g.contract,
        'wh', app_private.onec_ref_name(g.wh), 'wh_1c', g.wh, 'wh2', app_private.onec_ref_name(g.wh2), 'wh2_1c', g.wh2, 'org', (select coalesce(nullif(o1.our_name, ''), o1.name) from public.onec_orgs o1 where o1.code_1c = g.org), 'org_1c', nullif(g.org, ''),
        'dept', app_private.onec_ref_name(g.dept), 'resp', coalesce(app_private.onec_ref_name(g.resp), case when g.src = 'site' then g.resp end), 'agent', coalesce(app_private.onec_ref_name(g.agent), case when g.src = 'site' then g.agent end),
        'route', coalesce(app_private.onec_ref_name(g.route), case when g.src = 'site' then g.route end), 'in_no', g.in_no, 'in_at', g.in_at, 'comment', g.comment,
        'settle', g.samt is not null, 'open', coalesce(g.sopen, 0)) order by g.rn) from (select * from o where rn > off and rn <= off + lim) g), '[]'::jsonb)) into r;
  return r;
end $function$
;

CREATE OR REPLACE FUNCTION app_private.onec_raw_access(p_meta text, p_data jsonb)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when not app_private.co_ok_1c(split_part(p_data->>'Организация', ':', 2)) then 'none'
    when app_private.acc_view(coalesce(app_private.onec_doc_area(p_meta), '-'))
         and app_private.onec_wh_all_ok(p_data) then 'full'
    else 'row' end $function$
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
  if m = 'Документ.ЗаказПокупателя' and app_private.my_agent() is not null then raise exception using errcode = '42501', message = 'not_allowed'; end if;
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
    'wh_to', app_private.onec_ref_name(d->>'СкладПолучатель'), 'wh', coalesce(app_private.onec_ref_name(d->>'Склад'), app_private.onec_ref_name(d->>'СкладОрдер'), app_private.onec_ref_name(d->>'СкладОтправитель'), app_private.onec_ref_name(d->>'СкладГруппа'), app_private.onec_ref_name(d->'ТЧ.Товары'->0->>'Склад')),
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

drop function if exists app_private.doc_no_cost(jsonb), app_private.doc_is_cost(text), app_private.doc_is_pay(text, jsonb);
notify pgrst, 'reload schema';
commit;
