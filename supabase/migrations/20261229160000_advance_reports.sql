-- Настоящий «Авансовый отчёт» 1-в-1 как в 1С (Оля, 29.12.2026).
-- 5 вкладок как в 1С (без пустых бухгалтерских колонок и без оборудования, чтобы 100% совпадал с 1С):
--   1) Авансы (подбор выданных РКО подотчётнику из Кассы и «Ждёт 1С»)
--   2) Товары
--   3) Оплата (поставщикам)
--   4) Прочее (затраты и услуги с реальной иерархией папок подразделений из 1С)
--   5) Дополнительно (подразделение, ответственный, проект ТМЦ, приложение документов)
-- Поддерживает: создание/правку/проведение/отмену, полное удаление черновиков, просмотр и копирование
-- всех существующих авансовых отчётов из 1С, и живой учёт в «Подотчётные лица» и в карточке РКО.

begin;

-- 1. Таблица авансовых отчётов сайта + защита от двойного нажатия
create table if not exists public.advance_reports (
  id bigint generated always as identity primary key,
  doc_no text not null default '',
  doc_day date not null default ((now() at time zone 'Europe/Kyiv')::date),
  doc_at timestamptz not null default now(),
  status text not null default 'draft' check (status in ('draft', 'posted', 'cancelled')),
  org_name text not null default '',
  person_name text not null default '',
  person_1c text not null default '',
  warehouse_name text not null default '',
  purpose text not null default '',
  reflect_mgmt boolean not null default true,
  reflect_bux boolean not null default false,
  default_dept text not null default '',
  default_dept_1c text not null default '',
  responsible_name text not null default '',
  default_project text not null default '',
  docs_count int not null default 0,
  comment text not null default '',
  advance_lines jsonb not null default '[]'::jsonb,
  goods_lines jsonb not null default '[]'::jsonb,
  payment_lines jsonb not null default '[]'::jsonb,
  other_lines jsonb not null default '[]'::jsonb,
  advances_total numeric(14,2) not null default 0,
  goods_total numeric(14,2) not null default 0,
  payment_total numeric(14,2) not null default 0,
  other_total numeric(14,2) not null default 0,
  report_total numeric(14,2) not null default 0,
  diff_total numeric(14,2) not null default 0,
  created_by uuid,
  created_by_name text not null default '',
  updated_by uuid,
  updated_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancelled_by_name text not null default ''
);

create index if not exists idx_advance_reports_day on public.advance_reports (doc_day desc, id desc);
create index if not exists idx_advance_reports_person on public.advance_reports (person_1c, status);

alter table public.advance_reports enable row level security;
revoke all on public.advance_reports from public, anon, authenticated;

drop trigger if exists director_ro on public.advance_reports;
create trigger director_ro after insert or update or delete on public.advance_reports
  for each statement execute function app_private.director_ro();

create table if not exists app_private.advance_report_key (
  key uuid primary key,
  user_id uuid not null,
  doc_id bigint,
  body text not null,
  at timestamptz not null default now()
);
alter table app_private.advance_report_key enable row level security;
revoke all on app_private.advance_report_key from public, anon, authenticated;

-- 2. Справочники формы (включая настоящее дерево папок подразделений из 1С!)
create or replace function public.advance_report_refs()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_uid uuid := auth.uid();
  v_me text;
begin
  perform app_private.sec_gate();
  if v_uid is null or not app_private.expdoc_can_view() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  select coalesce(nullif(btrim(full_name), ''), '') into v_me from public.app_users where user_id = v_uid;

  return jsonb_build_object(
    'can_edit', app_private.expdoc_can_edit(),
    'is_owner', app_private.is_owner(),
    'me_name', coalesce(v_me, ''),
    'orgs', coalesce((
      select jsonb_agg(distinct btrim(name) order by btrim(name))
      from public.onec_orgs where not deleted and btrim(coalesce(name, '')) <> ''
    ), '[]'::jsonb),
    'dept_tree', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id,
        'name', btrim(r.data ->> 'Наименование'),
        'parent_id', nullif(split_part(coalesce(r.data ->> 'Родитель', ''), ':', 2), '')
      ) order by btrim(r.data ->> 'Наименование'))
      from public.onec_raw r
      where r.meta = 'Справочник.Подразделения'
        and not r.removed
        and btrim(coalesce(r.data ->> 'Наименование', '')) <> ''
    ), '[]'::jsonb),
    'persons', coalesce((
      select jsonb_agg(jsonb_build_object('code_1c', code_1c, 'name', name) order by name)
      from (
        select distinct on (lower(btrim(name))) code_1c, btrim(name) as name
        from public.onec_persons
        where not deleted and not is_group and btrim(coalesce(name, '')) <> ''
        order by lower(btrim(name)), code_1c
      ) p
    ), '[]'::jsonb),
    'warehouses', coalesce((
      select jsonb_agg(distinct btrim(name) order by btrim(name))
      from public.onec_warehouses where not deleted and btrim(coalesce(name, '')) <> ''
    ), '[]'::jsonb),
    'cost_items', coalesce((
      select jsonb_agg(distinct btrim(r.data ->> 'Наименование') order by btrim(r.data ->> 'Наименование'))
      from public.onec_raw r
      where r.meta = 'Справочник.СтатьиЗатрат' and not r.removed and btrim(coalesce(r.data ->> 'Наименование', '')) <> ''
    ), '[]'::jsonb),
    'nom_groups', coalesce((
      select jsonb_agg(distinct btrim(r.data ->> 'Наименование') order by btrim(r.data ->> 'Наименование'))
      from public.onec_raw r
      where r.meta = 'Справочник.НоменклатурныеГруппы' and not r.removed and btrim(coalesce(r.data ->> 'Наименование', '')) <> ''
    ), '[]'::jsonb),
    'projects', coalesce((
      select jsonb_agg(distinct btrim(r.data ->> 'Наименование') order by btrim(r.data ->> 'Наименование'))
      from public.onec_raw r
      where r.meta = 'Справочник.Проекты' and not r.removed and btrim(coalesce(r.data ->> 'Наименование', '')) <> ''
    ), '[]'::jsonb)
  );
end;
$$;

-- 3. Подбор выданных РКО подотчётнику (для вкладки «Авансы»)
create or replace function public.advance_report_open_advances(p jsonb DEFAULT '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_p1c text := btrim(coalesce(p ->> 'person_1c', ''));
  v_pnm text := lower(btrim(coalesce(p ->> 'person_name', '')));
  v_excl bigint := nullif(p ->> 'exclude_doc_id', '')::bigint;
  v_all boolean := coalesce((p ->> 'all')::boolean, false);
begin
  perform app_private.sec_gate();
  if auth.uid() is null or not app_private.expdoc_can_view() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if v_p1c = '' and v_pnm = '' then
    return '[]'::jsonb;
  end if;

  if v_p1c = '' and v_pnm <> '' then
    select p1.code_1c into v_p1c
    from public.onec_persons p1
    where not p1.deleted and not p1.is_group and lower(btrim(p1.name)) = v_pnm
    limit 1;
  end if;

  return coalesce((
    with ops as (
      select
        o.id as op_id,
        null::bigint as wait_id,
        o.onec_id,
        coalesce(nullif(o.onec_no, ''), case when o.doc_no is not null then 'РКО-' || o.doc_no::text else 'РКО #' || o.id::text end) as doc_no,
        app_private.kyiv_day(o.op_at) as doc_day,
        o.op_at,
        k.name as desk_name,
        coalesce(k.currency, 'UAH') as currency,
        o.amount as doc_amount,
        o.counterparty_name,
        o.purpose,
        'cash_op'::text as src
      from public.cash_ops o
      join public.cash_desks k on k.id = o.desk_id
      left join public.onec_raw r
        on o.onec_id is not null and r.meta = 'Документ.РасходныйКассовыйОрдер' and r.id = o.onec_id
      where o.kind = 'accountable'
        and o.direction = 'out'
        and o.cancelled_at is null
        and app_private.cash_ok(o.desk_id, o.company_id)
        and o.op_at >= now() - interval '365 days'
        and (
          (v_p1c <> '' and r.data ->> 'Контрагент' = 'Справочник.ФизическиеЛица:' || v_p1c)
          or (v_pnm <> '' and lower(btrim(coalesce(o.counterparty_name, ''))) = v_pnm)
        )
      union all
      select
        null::bigint as op_id,
        w.id as wait_id,
        null::text as onec_id,
        'Ждёт 1С #' || w.id::text as doc_no,
        app_private.kyiv_day(w.op_at) as doc_day,
        w.op_at,
        k.name as desk_name,
        coalesce(k.currency, 'UAH') as currency,
        w.amount as doc_amount,
        coalesce(w.counterparty_name, ''),
        w.purpose,
        'wait_1c'::text as src
      from app_private.cash_wait w
      join public.cash_desks k on k.id = w.desk_id
      where w.kind = 'accountable'
        and w.direction = 'out'
        and w.cancelled_at is null
        and w.op_id is null
        and app_private.cash_ok(w.desk_id, w.company_id)
        and w.op_at >= now() - interval '180 days'
        and v_pnm <> ''
        and lower(btrim(coalesce(w.counterparty_name, ''))) = v_pnm
    ),
    used_1c as (
      select l ->> 'op' as onec_id, sum((l ->> 'sum')::numeric) as s
      from app_private.onec_advances() a, jsonb_array_elements(a.links) l
      group by 1
    ),
    used_old as (
      select l.op_id, sum(l.amount) as s
      from public.cash_advance_lines l
      where l.cancelled_at is null
      group by 1
    ),
    used_site as (
      select
        nullif(x ->> 'op_id', '')::bigint as op_id,
        nullif(x ->> 'wait_id', '')::bigint as wait_id,
        nullif(x ->> 'onec_id', '') as onec_id,
        sum(coalesce((x ->> 'spent_amount')::numeric, 0)) as s
      from public.advance_reports ar, jsonb_array_elements(ar.advance_lines) x
      where ar.status = 'posted' and (v_excl is null or ar.id <> v_excl)
      group by 1, 2, 3
    ),
    calc as (
      select
        o.*,
        round(
          coalesce((select u.s from used_1c u where o.onec_id is not null and u.onec_id = o.onec_id), 0)
          + coalesce((select u.s from used_old u where o.op_id is not null and u.op_id = o.op_id), 0)
          + coalesce((select sum(u.s) from used_site u
                       where (o.op_id is not null and u.op_id = o.op_id)
                          or (o.wait_id is not null and u.wait_id = o.wait_id)
                          or (o.onec_id is not null and u.onec_id = o.onec_id)), 0),
          2
        ) as already_reported
      from ops o
    )
    select jsonb_agg(jsonb_build_object(
      'op_id', c.op_id,
      'wait_id', c.wait_id,
      'onec_id', c.onec_id,
      'doc_no', c.doc_no,
      'doc_day', c.doc_day,
      'doc_label', 'Расходный кассовый ордер ' || c.doc_no || ' от ' || to_char(c.doc_day, 'DD.MM.YYYY'),
      'desk_name', c.desk_name,
      'currency', c.currency,
      'doc_amount', c.doc_amount,
      'already_reported', c.already_reported,
      'remaining', greatest(0, round(c.doc_amount - c.already_reported, 2)),
      'purpose', c.purpose,
      'src', c.src
    ) order by c.op_at desc)
    from calc c
    where v_all or (c.doc_amount - c.already_reported) > 0.004
  ), '[]'::jsonb);
end;
$$;

-- 4. Журнал авансовых отчётов (сайт + 1С в одном списке)
create or replace function public.advance_reports_list(p jsonb DEFAULT '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_mon date := date_trunc('month', coalesce(nullif(p ->> 'month', '')::date, (now() at time zone 'Europe/Kyiv')::date))::date;
  v_next date := (v_mon + interval '1 month')::date;
  v_all boolean := coalesce((p ->> 'all')::boolean, false);
  v_src text := coalesce(nullif(p ->> 'source', ''), 'all'); -- all | site | 1c
  v_q text := lower(btrim(coalesce(p ->> 'q', '')));
begin
  perform app_private.sec_gate();
  if auth.uid() is null or not app_private.expdoc_can_view() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  return (
    with site_rows as (
      select
        'site'::text as source,
        d.id,
        null::text as onec_id,
        d.doc_no,
        d.doc_day,
        d.doc_at,
        d.status,
        d.org_name,
        d.person_name,
        d.person_1c,
        d.warehouse_name,
        d.default_dept,
        d.purpose,
        d.comment,
        d.advances_total,
        d.report_total,
        d.diff_total,
        jsonb_array_length(d.advance_lines) as adv_cnt,
        jsonb_array_length(d.goods_lines) as goods_cnt,
        jsonb_array_length(d.payment_lines) as pay_cnt,
        jsonb_array_length(d.other_lines) as other_cnt,
        d.created_by_name as author_name
      from public.advance_reports d
      where v_src in ('all', 'site')
        and (v_all or (d.doc_day >= v_mon and d.doc_day < v_next))
    ),
    onec_rows as (
      select
        '1c'::text as source,
        null::bigint as id,
        r.id as onec_id,
        coalesce(r.data ->> 'Номер', '') as doc_no,
        app_private.kyiv_day(r.doc_at) as doc_day,
        r.doc_at,
        case when coalesce((r.data ->> 'Проведен')::boolean, true) then 'posted' else 'draft' end as status,
        coalesce(app_private.onec_ref_name(r.data ->> 'Организация'), '') as org_name,
        coalesce(app_private.onec_ref_name(r.data ->> 'ФизЛицо'), '') as person_name,
        split_part(coalesce(r.data ->> 'ФизЛицо', ''), ':', 2) as person_1c,
        coalesce(app_private.onec_ref_name(r.data ->> 'СкладОрдер'), '') as warehouse_name,
        coalesce(app_private.onec_ref_name(r.data ->> 'Подразделение'), '') as default_dept,
        coalesce(r.data ->> 'НазначениеАванса', '') as purpose,
        coalesce(r.data ->> 'Комментарий', '') as comment,
        coalesce((
          select round(sum(coalesce(nullif(btrim(x ->> 'Сумма'), '')::numeric, 0)), 2)
          from jsonb_array_elements(case when jsonb_typeof(r.data -> 'ТЧ.ВыданныеАвансы') = 'array' then r.data -> 'ТЧ.ВыданныеАвансы' else '[]'::jsonb end) x
        ), 0) as advances_total,
        round(coalesce(nullif(btrim(r.data ->> 'СуммаДокумента'), '')::numeric, 0), 2) as report_total,
        round(
          coalesce((
            select sum(coalesce(nullif(btrim(x ->> 'Сумма'), '')::numeric, 0))
            from jsonb_array_elements(case when jsonb_typeof(r.data -> 'ТЧ.ВыданныеАвансы') = 'array' then r.data -> 'ТЧ.ВыданныеАвансы' else '[]'::jsonb end) x
          ), 0) - coalesce(nullif(btrim(r.data ->> 'СуммаДокумента'), '')::numeric, 0),
          2
        ) as diff_total,
        case when jsonb_typeof(r.data -> 'ТЧ.ВыданныеАвансы') = 'array' then jsonb_array_length(r.data -> 'ТЧ.ВыданныеАвансы') else 0 end as adv_cnt,
        case when jsonb_typeof(r.data -> 'ТЧ.Товары') = 'array' then jsonb_array_length(r.data -> 'ТЧ.Товары') else 0 end as goods_cnt,
        case when jsonb_typeof(r.data -> 'ТЧ.ОплатаПоставщикам') = 'array' then jsonb_array_length(r.data -> 'ТЧ.ОплатаПоставщикам') else 0 end as pay_cnt,
        case when jsonb_typeof(r.data -> 'ТЧ.Прочее') = 'array' then jsonb_array_length(r.data -> 'ТЧ.Прочее') else 0 end as other_cnt,
        coalesce(app_private.onec_ref_name(r.data ->> 'Ответственный'), '1С') as author_name
      from public.onec_raw r
      where v_src in ('all', '1c')
        and r.meta = 'Документ.АвансовыйОтчет'
        and not r.removed
        and (v_all or (r.doc_at >= (v_mon::timestamp at time zone 'Europe/Kyiv') and r.doc_at < (v_next::timestamp at time zone 'Europe/Kyiv')))
      order by r.doc_at desc
      limit case when v_all then 150 else 200 end
    ),
    uni as (
      select * from site_rows
      union all
      select * from onec_rows
    ),
    flt as (
      select * from uni
      where v_q = ''
         or lower(coalesce(doc_no, '') || ' ' || coalesce(person_name, '') || ' ' || coalesce(default_dept, '') || ' ' || coalesce(comment, '') || ' ' || coalesce(purpose, '')) like '%' || v_q || '%'
    )
    select jsonb_build_object(
      'month', v_mon,
      'can_edit', app_private.expdoc_can_edit(),
      'totals', jsonb_build_object(
        'site_count', (select count(*)::int from flt where source = 'site' and status <> 'cancelled'),
        'onec_count', (select count(*)::int from flt where source = '1c'),
        'advances_total', coalesce((select sum(advances_total) from flt where status = 'posted'), 0),
        'report_total', coalesce((select sum(report_total) from flt where status = 'posted'), 0)
      ),
      'docs', coalesce((
        select jsonb_agg(to_jsonb(f) order by f.doc_day desc, (f.source = 'site') desc, f.doc_at desc)
        from flt f
      ), '[]'::jsonb)
    )
  );
end;
$$;

-- 5. Открытие одного авансового отчёта (как созданного на сайте, так и из 1С — в одной структуре!)
create or replace function public.advance_report_get(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_id bigint := nullif(p ->> 'id', '')::bigint;
  v_onec text := nullif(btrim(coalesce(p ->> 'onec_id', '')), '');
  v_d public.advance_reports;
  v_r public.onec_raw;
  v_adv jsonb;
  v_gds jsonb;
  v_pay jsonb;
  v_oth jsonb;
  v_adv_sum numeric(14,2);
  v_gds_sum numeric(14,2);
  v_pay_sum numeric(14,2);
  v_oth_sum numeric(14,2);
begin
  perform app_private.sec_gate();
  if auth.uid() is null or not app_private.expdoc_can_view() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  if v_id is not null then
    select * into v_d from public.advance_reports where id = v_id;
    if v_d.id is null then return null; end if;
    return to_jsonb(v_d) || jsonb_build_object('source', 'site');
  end if;

  if v_onec is not null then
    select * into v_r from public.onec_raw where meta = 'Документ.АвансовыйОтчет' and id = v_onec;
    if v_r.id is null then return null; end if;

    select coalesce(jsonb_agg(jsonb_build_object(
      'onec_id', split_part(coalesce(x ->> 'ДокументАванса', ''), ':', 2),
      'doc_label', coalesce(app_private.onec_ref_name(x ->> 'ДокументАванса'), coalesce(x ->> 'ДокументАванса', 'Аванс')),
      'doc_day', '',
      'desk_name', '',
      'currency', coalesce(app_private.onec_ref_name(x ->> 'ВалютаДокумента'), 'грн'),
      'doc_amount', round(coalesce(nullif(btrim(x ->> 'СуммаДокумента'), '')::numeric, nullif(btrim(x ->> 'Сумма'), '')::numeric, 0), 2),
      'issued_amount', round(coalesce(nullif(btrim(x ->> 'Выдано'), '')::numeric, nullif(btrim(x ->> 'Сумма'), '')::numeric, 0), 2),
      'spent_amount', round(coalesce(nullif(btrim(x ->> 'Сумма'), '')::numeric, 0), 2)
    )), '[]'::jsonb),
    coalesce(round(sum(coalesce(nullif(btrim(x ->> 'Сумма'), '')::numeric, 0)), 2), 0)
    into v_adv, v_adv_sum
    from jsonb_array_elements(case when jsonb_typeof(v_r.data -> 'ТЧ.ВыданныеАвансы') = 'array' then v_r.data -> 'ТЧ.ВыданныеАвансы' else '[]'::jsonb end) x;

    select coalesce(jsonb_agg(jsonb_build_object(
      'supplier', coalesce(app_private.onec_ref_name(x ->> 'Поставщик'), ''),
      'contract', coalesce(app_private.onec_ref_name(x ->> 'ДоговорКонтрагента'), ''),
      'item', coalesce(app_private.onec_ref_name(x ->> 'Номенклатура'), ''),
      'warehouse', coalesce(app_private.onec_ref_name(x ->> 'Склад'), app_private.onec_ref_name(v_r.data ->> 'СкладОрдер'), ''),
      'qty', coalesce(nullif(btrim(x ->> 'Количество'), '')::numeric, 1),
      'unit', coalesce(app_private.onec_ref_name(x ->> 'ЕдиницаИзмерения'), 'шт'),
      'price', round(coalesce(nullif(btrim(x ->> 'Цена'), '')::numeric, 0), 2),
      'amount', round(coalesce(nullif(btrim(x ->> 'Сумма'), '')::numeric, 0), 2),
      'in_doc_type', coalesce(x ->> 'ВидВходящегоДокумента', ''),
      'in_doc_date', coalesce(x ->> 'ДатаВходящегоДокумента', ''),
      'in_doc_no', coalesce(x ->> 'НомерВходящегоДокумента', '')
    )), '[]'::jsonb),
    coalesce(round(sum(coalesce(nullif(btrim(x ->> 'Сумма'), '')::numeric, 0)), 2), 0)
    into v_gds, v_gds_sum
    from jsonb_array_elements(case when jsonb_typeof(v_r.data -> 'ТЧ.Товары') = 'array' then v_r.data -> 'ТЧ.Товары' else '[]'::jsonb end) x;

    select coalesce(jsonb_agg(jsonb_build_object(
      'counterparty', coalesce(app_private.onec_ref_name(x ->> 'Контрагент'), ''),
      'contract', coalesce(app_private.onec_ref_name(x ->> 'ДоговорКонтрагента'), ''),
      'settle_doc', coalesce(app_private.onec_ref_name(x ->> 'ДокументРасчетовСКонтрагентом'), ''),
      'project', coalesce(app_private.onec_ref_name(x ->> 'Проект'), ''),
      'amount', round(coalesce(nullif(btrim(x ->> 'Сумма'), '')::numeric, 0), 2),
      'content', coalesce(x ->> 'Содержание', ''),
      'in_doc_type', coalesce(x ->> 'ВидВходящегоДокумента', ''),
      'in_doc_date', coalesce(x ->> 'ДатаВходящегоДокумента', ''),
      'in_doc_no', coalesce(x ->> 'НомерВходящегоДокумента', '')
    )), '[]'::jsonb),
    coalesce(round(sum(coalesce(nullif(btrim(x ->> 'Сумма'), '')::numeric, 0)), 2), 0)
    into v_pay, v_pay_sum
    from jsonb_array_elements(case when jsonb_typeof(v_r.data -> 'ТЧ.ОплатаПоставщикам') = 'array' then v_r.data -> 'ТЧ.ОплатаПоставщикам' else '[]'::jsonb end) x;

    select coalesce(jsonb_agg(jsonb_build_object(
      'dept', coalesce(app_private.onec_ref_name(x ->> 'Подразделение'), ''),
      'dept_1c', split_part(coalesce(x ->> 'Подразделение', ''), ':', 2),
      'doc_name', coalesce(x ->> 'НаименованиеДокумента', ''),
      'doc_no', coalesce(x ->> 'НомерДокумента', ''),
      'doc_date', coalesce(x ->> 'ДатаДокумента', ''),
      'counterparty', coalesce(app_private.onec_ref_name(x ->> 'Поставщик'), app_private.onec_ref_name(x ->> 'Контрагент'), ''),
      'contract', coalesce(app_private.onec_ref_name(x ->> 'ДоговорКонтрагента'), ''),
      'item', coalesce(app_private.onec_ref_name(x ->> 'Номенклатура'), ''),
      'content', coalesce(x ->> 'Содержание', ''),
      'amount', round(coalesce(nullif(btrim(x ->> 'Сумма'), '')::numeric, 0), 2),
      'cost_item', coalesce(app_private.onec_ref_name(x ->> 'СтатьяЗатрат'), ''),
      'nature', coalesce(app_private.onec_ref_name(x ->> 'ХарактерЗатрат'), split_part(coalesce(x ->> 'ХарактерЗатрат', ''), ':', 2), ''),
      'analytics_kind', coalesce(x ->> 'ВидАналитики', ''),
      'analytics', coalesce(app_private.onec_ref_name(x ->> 'НоменклатурнаяГруппа'), app_private.onec_ref_name(x ->> 'Аналитика'), ''),
      'project', coalesce(app_private.onec_ref_name(x ->> 'Проект'), '')
    )), '[]'::jsonb),
    coalesce(round(sum(coalesce(nullif(btrim(x ->> 'Сумма'), '')::numeric, 0)), 2), 0)
    into v_oth, v_oth_sum
    from jsonb_array_elements(case when jsonb_typeof(v_r.data -> 'ТЧ.Прочее') = 'array' then v_r.data -> 'ТЧ.Прочее' else '[]'::jsonb end) x;

    return jsonb_build_object(
      'source', '1c',
      'id', null,
      'onec_id', v_r.id,
      'doc_no', coalesce(v_r.data ->> 'Номер', ''),
      'doc_day', app_private.kyiv_day(v_r.doc_at),
      'doc_at', v_r.doc_at,
      'status', case when coalesce((v_r.data ->> 'Проведен')::boolean, true) then 'posted' else 'draft' end,
      'org_name', coalesce(app_private.onec_ref_name(v_r.data ->> 'Организация'), ''),
      'person_name', coalesce(app_private.onec_ref_name(v_r.data ->> 'ФизЛицо'), ''),
      'person_1c', split_part(coalesce(v_r.data ->> 'ФизЛицо', ''), ':', 2),
      'warehouse_name', coalesce(app_private.onec_ref_name(v_r.data ->> 'СкладОрдер'), ''),
      'purpose', coalesce(v_r.data ->> 'НазначениеАванса', ''),
      'reflect_mgmt', coalesce((v_r.data ->> 'ОтражатьВУправленческомУчете')::boolean, true),
      'reflect_bux', coalesce((v_r.data ->> 'ОтражатьВБухгалтерскомУчете')::boolean, false),
      'default_dept', coalesce(app_private.onec_ref_name(v_r.data ->> 'Подразделение'), ''),
      'default_dept_1c', split_part(coalesce(v_r.data ->> 'Подразделение', ''), ':', 2),
      'responsible_name', coalesce(app_private.onec_ref_name(v_r.data ->> 'Ответственный'), ''),
      'default_project', coalesce(app_private.onec_ref_name(v_r.data ->> 'Проект'), ''),
      'docs_count', coalesce(case when btrim(coalesce(v_r.data ->> 'КоличествоДокументов', '')) ~ '^\d+$' then btrim(v_r.data ->> 'КоличествоДокументов')::int else 0 end, 0),
      'comment', coalesce(v_r.data ->> 'Комментарий', ''),
      'advance_lines', v_adv,
      'goods_lines', v_gds,
      'payment_lines', v_pay,
      'other_lines', v_oth,
      'advances_total', v_adv_sum,
      'goods_total', v_gds_sum,
      'payment_total', v_pay_sum,
      'other_total', v_oth_sum,
      'report_total', round(v_gds_sum + v_pay_sum + v_oth_sum, 2),
      'diff_total', round(v_adv_sum - (v_gds_sum + v_pay_sum + v_oth_sum), 2)
    );
  end if;

  return null;
end;
$$;

-- 6. Сохранение / проведение авансового отчёта (с идемпотентностью key, проверками дат и прав)
create or replace function public.advance_report_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_uid uuid := auth.uid();
  v_who text;
  v_id bigint := nullif(p ->> 'id', '')::bigint;
  v_today date := (now() at time zone 'Europe/Kyiv')::date;
  v_day date := coalesce(nullif(p ->> 'doc_day', '')::date, v_today);
  v_status text := case when (p ->> 'status') = 'posted' then 'posted' else 'draft' end;
  v_org text := left(btrim(coalesce(p ->> 'org_name', '')), 160);
  v_pnm text := left(btrim(coalesce(p ->> 'person_name', '')), 160);
  v_p1c text := left(btrim(coalesce(p ->> 'person_1c', '')), 80);
  v_wh text := left(btrim(coalesce(p ->> 'warehouse_name', '')), 160);
  v_purp text := left(btrim(coalesce(p ->> 'purpose', '')), 240);
  v_mgmt boolean := coalesce((p ->> 'reflect_mgmt')::boolean, true);
  v_bux boolean := coalesce((p ->> 'reflect_bux')::boolean, false);
  v_dept text := left(btrim(coalesce(p ->> 'default_dept', '')), 160);
  v_dept1c text := left(btrim(coalesce(p ->> 'default_dept_1c', '')), 80);
  v_resp text := left(btrim(coalesce(p ->> 'responsible_name', '')), 160);
  v_proj text := left(btrim(coalesce(p ->> 'default_project', '')), 160);
  v_dcnt int := greatest(0, least(9999, coalesce((p ->> 'docs_count')::int, 0)));
  v_comm text := left(btrim(coalesce(p ->> 'comment', '')), 500);

  v_adv jsonb := '[]'::jsonb;
  v_gds jsonb := '[]'::jsonb;
  v_pay jsonb := '[]'::jsonb;
  v_oth jsonb := '[]'::jsonb;
  v_adv_sum numeric(14,2) := 0;
  v_gds_sum numeric(14,2) := 0;
  v_pay_sum numeric(14,2) := 0;
  v_oth_sum numeric(14,2) := 0;
  v_rep_sum numeric(14,2) := 0;

  v_key uuid := nullif(p ->> 'key', '')::uuid;
  v_body text := md5((p - 'key')::text);
  v_was app_private.advance_report_key;
  v_prev public.advance_reports;
  v_doc public.advance_reports;
begin
  perform app_private.sec_gate();
  if v_uid is null or not app_private.expdoc_can_edit() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  select coalesce(nullif(btrim(full_name), ''), 'Сотрудник') into v_who from public.app_users where user_id = v_uid;

  if v_id is null then
    if v_key is null then raise exception 'need_key' using errcode = '22023'; end if;
    insert into app_private.advance_report_key (key, user_id, body) values (v_key, v_uid, v_body) on conflict (key) do nothing;
    if not found then
      select * into v_was from app_private.advance_report_key k where k.key = v_key and k.user_id = v_uid;
      if v_was.doc_id is null then raise exception 'not_found' using errcode = '22023'; end if;
      if v_was.body = v_body then
        select * into v_doc from public.advance_reports where id = v_was.doc_id;
        return jsonb_build_object('ok', true, 'id', v_doc.id, 'doc_no', v_doc.doc_no, 'doc', to_jsonb(v_doc) || jsonb_build_object('source', 'site'), 'repeat', true);
      end if;
      v_id := v_was.doc_id;
      update app_private.advance_report_key set body = v_body where key = v_key;
    end if;
  end if;

  if v_status = 'posted' and (v_day > v_today or v_day < date '2020-01-01') then
    raise exception 'bad_time' using errcode = '22023';
  end if;
  if v_status = 'posted' and v_pnm = '' then
    raise exception 'need_person' using errcode = '22023';
  end if;

  -- Автоподбор person_1c по имени физлица
  if v_p1c = '' and v_pnm <> '' then
    select coalesce(p1.code_1c, '') into v_p1c
    from public.onec_persons p1
    where not p1.deleted and not p1.is_group and lower(btrim(p1.name)) = lower(v_pnm)
    limit 1;
    v_p1c := coalesce(v_p1c, '');
  end if;

  -- Автоподбор default_dept_1c
  if v_dept1c = '' and v_dept <> '' then
    select coalesce(r.id, '') into v_dept1c
    from public.onec_raw r
    where r.meta = 'Справочник.Подразделения' and not r.removed
      and lower(btrim(coalesce(r.data ->> 'Наименование', ''))) = lower(v_dept)
    limit 1;
    v_dept1c := coalesce(v_dept1c, '');
  end if;

  -- Нормализация 4 табличных частей
  if jsonb_typeof(p -> 'advance_lines') = 'array' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'op_id', nullif(x ->> 'op_id', '')::bigint,
      'wait_id', nullif(x ->> 'wait_id', '')::bigint,
      'onec_id', left(btrim(coalesce(x ->> 'onec_id', '')), 80),
      'doc_label', left(btrim(coalesce(x ->> 'doc_label', '')), 200),
      'doc_day', left(btrim(coalesce(x ->> 'doc_day', '')), 20),
      'desk_name', left(btrim(coalesce(x ->> 'desk_name', '')), 120),
      'currency', left(btrim(coalesce(nullif(x ->> 'currency', ''), 'UAH')), 16),
      'doc_amount', round(greatest(0, coalesce((x ->> 'doc_amount')::numeric, 0)), 2),
      'issued_amount', round(greatest(0, coalesce((x ->> 'issued_amount')::numeric, (x ->> 'doc_amount')::numeric, 0)), 2),
      'spent_amount', round(greatest(0, coalesce((x ->> 'spent_amount')::numeric, 0)), 2)
    )), '[]'::jsonb),
    coalesce(sum(round(greatest(0, coalesce((x ->> 'spent_amount')::numeric, 0)), 2)), 0)
    into v_adv, v_adv_sum
    from jsonb_array_elements(p -> 'advance_lines') x
    where coalesce((x ->> 'spent_amount')::numeric, 0) > 0 or btrim(coalesce(x ->> 'doc_label', '')) <> '';
  end if;

  if jsonb_typeof(p -> 'goods_lines') = 'array' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'supplier', left(btrim(coalesce(x ->> 'supplier', '')), 180),
      'contract', left(btrim(coalesce(x ->> 'contract', '')), 160),
      'item', left(btrim(coalesce(x ->> 'item', '')), 200),
      'warehouse', left(btrim(coalesce(nullif(x ->> 'warehouse', ''), v_wh)), 160),
      'qty', round(greatest(0, coalesce((x ->> 'qty')::numeric, 1)), 3),
      'unit', left(btrim(coalesce(nullif(x ->> 'unit', ''), 'шт')), 30),
      'price', round(greatest(0, coalesce((x ->> 'price')::numeric, 0)), 2),
      'amount', round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2),
      'in_doc_type', left(btrim(coalesce(x ->> 'in_doc_type', '')), 80),
      'in_doc_date', left(btrim(coalesce(x ->> 'in_doc_date', '')), 20),
      'in_doc_no', left(btrim(coalesce(x ->> 'in_doc_no', '')), 60)
    )), '[]'::jsonb),
    coalesce(sum(round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2)), 0)
    into v_gds, v_gds_sum
    from jsonb_array_elements(p -> 'goods_lines') x
    where coalesce((x ->> 'amount')::numeric, 0) > 0 or btrim(coalesce(x ->> 'item', '')) <> '';
  end if;

  if jsonb_typeof(p -> 'payment_lines') = 'array' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'counterparty', left(btrim(coalesce(x ->> 'counterparty', '')), 180),
      'contract', left(btrim(coalesce(x ->> 'contract', '')), 160),
      'settle_doc', left(btrim(coalesce(x ->> 'settle_doc', '')), 180),
      'project', left(btrim(coalesce(nullif(x ->> 'project', ''), v_proj)), 160),
      'amount', round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2),
      'content', left(btrim(coalesce(x ->> 'content', '')), 240),
      'in_doc_type', left(btrim(coalesce(x ->> 'in_doc_type', '')), 80),
      'in_doc_date', left(btrim(coalesce(x ->> 'in_doc_date', '')), 20),
      'in_doc_no', left(btrim(coalesce(x ->> 'in_doc_no', '')), 60)
    )), '[]'::jsonb),
    coalesce(sum(round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2)), 0)
    into v_pay, v_pay_sum
    from jsonb_array_elements(p -> 'payment_lines') x
    where coalesce((x ->> 'amount')::numeric, 0) > 0 or btrim(coalesce(x ->> 'counterparty', '')) <> '';
  end if;

  if jsonb_typeof(p -> 'other_lines') = 'array' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'dept', left(btrim(coalesce(nullif(x ->> 'dept', ''), v_dept)), 160),
      'dept_1c', left(btrim(coalesce(nullif(x ->> 'dept_1c', ''), v_dept1c)), 80),
      'doc_name', left(btrim(coalesce(x ->> 'doc_name', '')), 120),
      'doc_no', left(btrim(coalesce(x ->> 'doc_no', '')), 60),
      'doc_date', left(btrim(coalesce(x ->> 'doc_date', '')), 20),
      'counterparty', left(btrim(coalesce(x ->> 'counterparty', '')), 180),
      'contract', left(btrim(coalesce(x ->> 'contract', '')), 160),
      'item', left(btrim(coalesce(x ->> 'item', '')), 200),
      'content', left(btrim(coalesce(x ->> 'content', '')), 240),
      'amount', round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2),
      'cost_item', left(btrim(coalesce(x ->> 'cost_item', '')), 160),
      'nature', left(btrim(coalesce(x ->> 'nature', '')), 100),
      'analytics_kind', left(btrim(coalesce(nullif(x ->> 'analytics_kind', ''), 'Номенклатурная группа')), 100),
      'analytics', left(btrim(coalesce(x ->> 'analytics', '')), 160),
      'project', left(btrim(coalesce(nullif(x ->> 'project', ''), v_proj)), 160)
    )), '[]'::jsonb),
    coalesce(sum(round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2)), 0)
    into v_oth, v_oth_sum
    from jsonb_array_elements(p -> 'other_lines') x
    where coalesce((x ->> 'amount')::numeric, 0) > 0 or btrim(coalesce(x ->> 'content', '')) <> '' or btrim(coalesce(x ->> 'item', '')) <> '';
  end if;

  v_rep_sum := round(v_gds_sum + v_pay_sum + v_oth_sum, 2);
  if v_status = 'posted' and v_rep_sum <= 0 then
    raise exception 'empty_doc' using errcode = '22023';
  end if;

  if v_id is not null then
    select * into v_prev from public.advance_reports where id = v_id for update;
    if v_prev.id is null then raise exception 'not_found' using errcode = '22023'; end if;
    if v_prev.status = 'cancelled' then raise exception 'cancelled' using errcode = '22023'; end if;

    update public.advance_reports
       set doc_day = v_day,
           status = v_status,
           org_name = v_org,
           person_name = v_pnm,
           person_1c = v_p1c,
           warehouse_name = v_wh,
           purpose = v_purp,
           reflect_mgmt = v_mgmt,
           reflect_bux = v_bux,
           default_dept = v_dept,
           default_dept_1c = v_dept1c,
           responsible_name = coalesce(nullif(v_resp, ''), v_who),
           default_project = v_proj,
           docs_count = v_dcnt,
           comment = v_comm,
           advance_lines = v_adv,
           goods_lines = v_gds,
           payment_lines = v_pay,
           other_lines = v_oth,
           advances_total = v_adv_sum,
           goods_total = v_gds_sum,
           payment_total = v_pay_sum,
           other_total = v_oth_sum,
           report_total = v_rep_sum,
           diff_total = round(v_adv_sum - v_rep_sum, 2),
           updated_by = v_uid,
           updated_by_name = v_who,
           updated_at = now()
     where id = v_id
     returning * into v_doc;
  else
    insert into public.advance_reports (
      doc_day, doc_at, status, org_name, person_name, person_1c, warehouse_name, purpose,
      reflect_mgmt, reflect_bux, default_dept, default_dept_1c, responsible_name, default_project,
      docs_count, comment, advance_lines, goods_lines, payment_lines, other_lines,
      advances_total, goods_total, payment_total, other_total, report_total, diff_total,
      created_by, created_by_name, updated_by, updated_by_name
    ) values (
      v_day, case when v_day = v_today then now() else (v_day + time '12:00') at time zone 'Europe/Kyiv' end,
      v_status, v_org, v_pnm, v_p1c, v_wh, v_purp,
      v_mgmt, v_bux, v_dept, v_dept1c, coalesce(nullif(v_resp, ''), v_who), v_proj,
      v_dcnt, v_comm, v_adv, v_gds, v_pay, v_oth,
      v_adv_sum, v_gds_sum, v_pay_sum, v_oth_sum, v_rep_sum, round(v_adv_sum - v_rep_sum, 2),
      v_uid, v_who, v_uid, v_who
    ) returning * into v_doc;

    update public.advance_reports set doc_no = 'АО-' || lpad(v_doc.id::text, 5, '0') where id = v_doc.id returning * into v_doc;
    update app_private.advance_report_key set doc_id = v_doc.id where key = v_key;
  end if;

  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
  values (v_uid, v_who, 'cash', 'advance_reports', v_doc.id::text, v_status,
          left(v_doc.doc_no || ' · ' || coalesce(nullif(v_pnm, ''), '—') || ': по отчёту ' || v_rep_sum::text || ' ₴', 160));

  return jsonb_build_object('ok', true, 'id', v_doc.id, 'doc_no', v_doc.doc_no, 'doc', to_jsonb(v_doc) || jsonb_build_object('source', 'site'));
end;
$$;

-- 7. Удаление черновика (полностью!) или отмена проведённого авансового отчёта
create or replace function public.advance_report_delete(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id bigint := nullif(p ->> 'id', '')::bigint;
  v_doc public.advance_reports;
  v_who text;
begin
  perform app_private.sec_gate();
  if v_uid is null or v_id is null or not app_private.expdoc_can_edit() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  select * into v_doc from public.advance_reports where id = v_id for update;
  if v_doc.id is null then raise exception 'not_found' using errcode = '22023'; end if;

  select coalesce(nullif(btrim(full_name), ''), 'Сотрудник') into v_who from public.app_users where user_id = v_uid;

  if v_doc.status = 'draft' then
    delete from app_private.advance_report_key where doc_id = v_id;
    delete from public.advance_reports where id = v_id;
    insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
    values (v_uid, v_who, 'cash', 'advance_reports', v_id::text, 'delete', 'Удалён черновик ' || v_doc.doc_no);
    return jsonb_build_object('ok', true, 'mode', 'deleted');
  end if;

  if v_doc.status = 'cancelled' then
    return jsonb_build_object('ok', true, 'mode', 'cancelled');
  end if;

  update public.advance_reports
     set status = 'cancelled', cancelled_at = now(), cancelled_by_name = v_who, updated_at = now()
   where id = v_id;

  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
  values (v_uid, v_who, 'cash', 'advance_reports', v_id::text, 'cancel', 'Отмена ' || v_doc.doc_no);

  return jsonb_build_object('ok', true, 'mode', 'cancelled');
end;
$$;

-- 8. Помощник: строки проведённого авансового отчёта сайта в формате cash_op_advance / report_accountable
create or replace function app_private.site_advance_lines(ar public.advance_reports)
returns jsonb
language sql
immutable
set search_path to ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('item_name', x.item, 'who', x.who, 'note', x.note, 'amount', x.s) order by x.t, x.n), '[]'::jsonb)
  from (
    select 1 t, n, nullif(l ->> 'cost_item', '') as item, nullif(l ->> 'counterparty', '') as who,
           coalesce(nullif(l ->> 'content', ''), nullif(l ->> 'item', '')) as note, coalesce((l ->> 'amount')::numeric, 0) as s
    from jsonb_array_elements(coalesce(ar.other_lines, '[]'::jsonb)) with ordinality a(l, n)
    union all
    select 2, n, null::text, nullif(l ->> 'counterparty', ''), coalesce(nullif(l ->> 'settle_doc', ''), nullif(l ->> 'content', '')), coalesce((l ->> 'amount')::numeric, 0)
    from jsonb_array_elements(coalesce(ar.payment_lines, '[]'::jsonb)) with ordinality a(l, n)
    union all
    select 3, n, null::text, nullif(l ->> 'supplier', ''), nullif(l ->> 'item', ''), coalesce((l ->> 'amount')::numeric, 0)
    from jsonb_array_elements(coalesce(ar.goods_lines, '[]'::jsonb)) with ordinality a(l, n)
  ) x
  where x.s > 0;
$$;
revoke all on function app_private.site_advance_lines(public.advance_reports) from public, anon, authenticated;

-- 9. Интеграция с карточкой РКО (cash_op_advance): теперь показывает И 1С-отчёты, И авансовые отчёты сайта!
create or replace function app_private.cash_op_advance(p jsonb)
returns json
language plpgsql
stable
security definer
set search_path to ''
as $$
declare o public.cash_ops;
begin
  if not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into o from public.cash_ops where id = (p ->> 'op')::bigint;
  if o.id is null or not app_private.cash_ok(o.desk_id, o.company_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if o.kind <> 'accountable' then return '{"sum":0,"reports":[]}'::json; end if;

  return (
    with a1c as (
      select r.no, r.at,
             (select sum((l ->> 'sum')::numeric) from jsonb_array_elements(r.links) l where l ->> 'op' = o.onec_id) as s,
             r.amount as total, r.note, app_private.onec_advance_lines(r.data) as lines,
             '1c'::text as source, null::bigint as site_id, r.id as onec_id
      from app_private.onec_advances() r
      where o.onec_id is not null and r.links @> jsonb_build_array(jsonb_build_object('op', o.onec_id))
    ),
    asite as (
      select ar.doc_no as no, ar.doc_at as at,
             (select sum(coalesce((l ->> 'spent_amount')::numeric, 0))
              from jsonb_array_elements(ar.advance_lines) l
              where nullif(l ->> 'op_id', '')::bigint = o.id
                 or (o.onec_id is not null and l ->> 'onec_id' = o.onec_id)) as s,
             ar.report_total as total, nullif(ar.comment, '') as note, app_private.site_advance_lines(ar) as lines,
             'site'::text as source, ar.id as site_id, null::text as onec_id
      from public.advance_reports ar
      where ar.status = 'posted'
        and exists (
          select 1 from jsonb_array_elements(ar.advance_lines) l
          where nullif(l ->> 'op_id', '')::bigint = o.id
             or (o.onec_id is not null and l ->> 'onec_id' = o.onec_id)
        )
    ),
    all_r as (
      select * from a1c where coalesce(s, 0) > 0
      union all
      select * from asite where coalesce(s, 0) > 0
    )
    select json_build_object(
      'sum', coalesce(sum(r.s), 0),
      'reports', coalesce(json_agg(json_build_object(
        'no', r.no, 'at', r.at, 'amount', r.s, 'total', r.total, 'note', r.note, 'lines', r.lines,
        'source', r.source, 'site_id', r.site_id, 'onec_id', r.onec_id
      ) order by r.at), '[]'::json)
    )
    from all_r r
  );
end;
$$;

-- 10. Интеграция с «Отчёты -> Подотчётные лица» (report_accountable): учитываем проведённые авансовые отчёты сайта!
create or replace function app_private.report_accountable(p jsonb)
returns json
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_from date := nullif(p ->> 'from', '')::date;
  v_to date := nullif(p ->> 'to', '')::date;
  v_person text := nullif(p ->> 'person', '');
  t_from timestamptz; t_to timestamptz; v_all boolean := app_private.cash_sees_all();
begin
  if not app_private.acc_view('acc.reports') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_person ~ '^[0-9]+$' then v_person := 'c:' || v_person; end if;
  t_from := coalesce(v_from, date '2020-01-01')::timestamp at time zone 'Europe/Kyiv';
  t_to := case when v_to is not null then (v_to + 1)::timestamp at time zone 'Europe/Kyiv' else now() + interval '1 day' end;
  return (with ops as materialized (
      select o.id, o.doc_no, o.onec_no, o.onec_id, o.op_at, o.direction, o.kind, o.amount, o.purpose, o.desk_id, o.counterparty_id, o.counterparty_name,
        coalesce((select 'f:' || split_part(r.data ->> 'Контрагент', ':', 2) from public.onec_raw r
            where o.onec_id is not null and r.meta = case when o.direction = 'out' then 'Документ.РасходныйКассовыйОрдер' else 'Документ.ПриходныйКассовыйОрдер' end
              and r.id = o.onec_id and r.data ->> 'Контрагент' like 'Справочник.ФизическиеЛица:%'),
          'c:' || o.counterparty_id, 'n:' || lower(nullif(btrim(o.counterparty_name), '')), 'n:') person
      from public.cash_ops o
      where o.kind in ('accountable', 'accountable_return') and o.cancelled_at is null and app_private.cash_ok(o.desk_id, o.company_id)
    ), links as materialized (
      select a.id rep, a.no, a.at, o.id op, (l ->> 'sum')::numeric s from app_private.onec_advances() a, jsonb_array_elements(a.links) l join ops o on o.onec_id = l ->> 'op'
    ), reps as materialized (
      select a.id, 'f:' || a.person person, a.at, a.no, a.note, a.data,
        case when v_all then a.amount else least(a.amount, coalesce((select sum(k.s) from links k where k.rep = a.id), 0)) end amount
      from app_private.onec_advances() a
    ), site_links as materialized (
      select ar.id rep, o.id op, coalesce((l ->> 'spent_amount')::numeric, 0) s
      from public.advance_reports ar, jsonb_array_elements(ar.advance_lines) l
      join ops o on nullif(l ->> 'op_id', '')::bigint = o.id or (o.onec_id is not null and l ->> 'onec_id' = o.onec_id)
      where ar.status = 'posted'
    ), site_reps as materialized (
      select ar.id,
        case when ar.person_1c <> '' then 'f:' || ar.person_1c else 'n:' || lower(btrim(ar.person_name)) end as person,
        ar.doc_at as at, ar.doc_no as no, nullif(ar.comment, '') as note, ar.person_name,
        case when v_all then ar.report_total else least(ar.report_total, coalesce((select sum(k.s) from site_links k where k.rep = ar.id), 0)) end as amount,
        app_private.site_advance_lines(ar) as lines
      from public.advance_reports ar
      where ar.status = 'posted' and ar.report_total > 0
    ), ev as (
      select o.person, o.op_at at, o.amount issued, 0::numeric reported, 0::numeric returned from ops o where o.kind = 'accountable'
      union all
      select o.person, l.report_at, 0, l.amount, 0 from public.cash_advance_lines l join ops o on o.id = l.op_id where l.cancelled_at is null
      union all
      select r.person, r.at, 0, r.amount, 0 from reps r where r.amount <> 0
      union all
      select sr.person, sr.at, 0, sr.amount, 0 from site_reps sr where sr.amount <> 0
      union all
      select o.person, o.op_at, 0, 0, o.amount from ops o where o.kind = 'accountable_return'
    ), agg as (
      select e.person,
        sum(e.issued - e.reported - e.returned) filter (where e.at < t_from) opening,
        coalesce(sum(e.issued) filter (where e.at >= t_from and e.at < t_to), 0) issued,
        coalesce(sum(e.reported) filter (where e.at >= t_from and e.at < t_to), 0) reported,
        coalesce(sum(e.returned) filter (where e.at >= t_from and e.at < t_to), 0) returned,
        sum(e.issued - e.reported - e.returned) filter (where e.at < t_to) closing
      from ev e group by e.person
    ), named as (
      select a.*, c.id cp, c.code, coalesce(c.name, (select f.name from public.onec_persons f where f.code_1c = substr(a.person, 3) and a.person like 'f:%'),
        (select o.counterparty_name from ops o where o.person = a.person and o.counterparty_name <> '' order by o.op_at desc limit 1),
        (select sr.person_name from site_reps sr where sr.person = a.person and sr.person_name <> '' order by sr.at desc limit 1), '—') name
      from agg a left join public.counterparties c on a.person = 'c:' || c.id
    )
    select json_build_object(
      'since_1c', (select case when count(*) > 0 then '2026-01-01' end from reps),
      'people', coalesce((select json_agg(json_build_object('id', a.person, 'cp', a.cp, 'name', a.name, 'code', a.code,
            'opening', coalesce(a.opening, 0), 'issued', a.issued, 'reported', a.reported, 'returned', a.returned, 'closing', coalesce(a.closing, 0))
          order by coalesce(a.closing, 0) desc, a.name)
        from named a
        where coalesce(a.opening, 0) <> 0 or a.issued <> 0 or a.reported <> 0 or a.returned <> 0 or coalesce(a.closing, 0) <> 0), '[]'::json),
      'docs', case when v_person is not null then coalesce((select json_agg(d order by d.at desc, d.id desc) from (
          select * from (
            select o.id::text id, o.doc_no, o.onec_no, o.op_at at, o.direction, o.kind, o.amount, o.desk_id, k.name desk, o.purpose, null::text note,
              case when o.kind = 'accountable' then coalesce((select sum(l.amount) from public.cash_advance_lines l where l.op_id = o.id and l.cancelled_at is null), 0)
                + coalesce((select sum(q.s) from links q where q.op = o.id), 0)
                + coalesce((select sum(q.s) from site_links q where q.op = o.id), 0) end advance_sum,
              case when o.kind = 'accountable' then (select json_agg(json_build_object('item_name', i.name_ru, 'amount', l.amount, 'note', l.note, 'at', l.report_at) order by l.id)
                from public.cash_advance_lines l join public.expense_items i on i.id = l.item_id where l.op_id = o.id and l.cancelled_at is null) end advance
            from ops o join public.cash_desks k on k.id = o.desk_id where o.person = v_person and o.op_at >= t_from and o.op_at < t_to
            union all
            select 'r:' || r.id, null, r.no, r.at, null, 'report_1c', r.amount, null, null, null, r.note, null, app_private.onec_advance_lines(r.data)::json
            from reps r where r.person = v_person and r.amount <> 0 and r.at >= t_from and r.at < t_to
            union all
            select 's:' || sr.id, null, sr.no, sr.at, null, 'report_site', sr.amount, null, null, null, sr.note, null, sr.lines::json
            from site_reps sr where sr.person = v_person and sr.amount <> 0 and sr.at >= t_from and sr.at < t_to) u
          order by u.at desc limit 300) d), '[]'::json) end));
end;
$$;

revoke all on function public.advance_report_refs(), public.advance_report_open_advances(jsonb), public.advance_reports_list(jsonb), public.advance_report_get(jsonb), public.advance_report_save(jsonb), public.advance_report_delete(jsonb) from public, anon;
grant execute on function public.advance_report_refs(), public.advance_report_open_advances(jsonb), public.advance_reports_list(jsonb), public.advance_report_get(jsonb), public.advance_report_save(jsonb), public.advance_report_delete(jsonb) to authenticated;

commit;
