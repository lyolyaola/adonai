-- JOURNALS-001 (24.12.2026). Документы из всех источников в своих журналах, с меткой «один-эс» или «Адонай».
-- Было: заказы, реализации, возвраты и перемещения из один-эс на сайт приходят, но ни в одном журнале их не видно.
-- Стало: один общий серверный журнал документов (docs_journal). Виды переключаются кнопками, новых пунктов меню нет.
-- Документы один-эс не копируются и не меняются: app_private.onec_docs — короткий указатель на onec_raw (шапка без строк),
-- его ведёт триггер, чтобы журнал за год не читал десятки тысяч тяжёлых документов. Проводок и взаиморасчётов он не касается.
-- Права: у каждого вида документа своя строка, плюс организация и все склады документа. Новая строка «Перемещение товаров»
-- никому не выдана (видит только владелец). Поиск и отбор не находят ничего по скрытым данным.
-- Нужна миграция 20261224_journal_filters.sql. Откат: supabase/ops/docs_journal/rollback.sql
do $$ begin if to_regprocedure('app_private.jr_conds(jsonb, jsonb)') is null then raise exception 'сначала 20261224_journal_filters.sql'; end if; end $$;

/* ---------- виды документов и права ---------- */
insert into public.access_areas (code, grp, name, ord, editable, critical, section)
  values ('doc.move', 'Документы один-эс', 'Перемещение товаров', 370, false, false, 'stock') on conflict (code) do nothing;

do $do$
declare d text;
begin
  d := pg_get_functiondef('app_private.receipt_meta(text)'::regprocedure);
  if position('ЗаказПокупателя' in d) = 0 then
    if (length(d) - length(replace(d, 'when ''retsup'' then', ''))) / length('when ''retsup'' then') <> 1 then raise exception 'docs_journal: receipt_meta изменилась'; end if;
    execute replace(d, 'when ''retsup'' then', E'when ''order'' then ''Документ.ЗаказПокупателя'' when ''move'' then ''Документ.ПеремещениеТоваров''\n    when ''retsup'' then');
  end if;
  d := pg_get_functiondef('app_private.onec_doc_area(text)'::regprocedure);
  if position('doc.move' in d) = 0 then
    if (length(d) - length(replace(d, 'when ''retsup'' then', ''))) / length('when ''retsup'' then') <> 1 then raise exception 'docs_journal: onec_doc_area изменилась'; end if;
    execute replace(d, 'when ''retsup'' then', E'when ''order'' then ''sales.orders'' when ''Документ.ЗаказПокупателя'' then ''sales.orders''\n    when ''move'' then ''doc.move'' when ''Документ.ПеремещениеТоваров'' then ''doc.move''\n    when ''retsup'' then');
  end if;
  -- все склады документа: у перемещения это отправитель и получатель, у заказа — «СкладГруппа»
  d := pg_get_functiondef('app_private.onec_wh_all_ok(jsonb)'::regprocedure);
  if position('СкладПолучатель' in d) = 0 then
    if (length(d) - length(replace(d, 'array[''Склад'', ''СкладОрдер'']', ''))) / length('array[''Склад'', ''СкладОрдер'']') <> 1 then raise exception 'docs_journal: onec_wh_all_ok изменилась'; end if;
    execute replace(d, 'array[''Склад'', ''СкладОрдер'']', 'array[''Склад'', ''СкладОрдер'', ''СкладОтправитель'', ''СкладПолучатель'', ''СкладГруппа'']');
  end if;
  d := pg_get_functiondef('app_private.receipts_ok()'::regprocedure);
  if position('doc.move' in d) = 0 then
    if position('''doc.retntt''' in d) = 0 then raise exception 'docs_journal: receipts_ok изменилась'; end if;
    execute replace(d, '''doc.retntt''', '''doc.retntt'',''doc.move'',''sales.orders''');
  end if;
  -- карточка документа: откуда и куда перемещение, склад заказа; торговому заказы один-эс не открываем (чей это заказ, проверить нельзя)
  d := pg_get_functiondef('public.receipt_doc(jsonb)'::regprocedure);
  if position('wh_to' in d) = 0 then
    if (length(d) - length(replace(d, '''wh'', coalesce(app_private.onec_ref_name(d->>''Склад''), app_private.onec_ref_name(d->>''СкладОрдер''),', ''))) = 0
       or (length(d) - length(replace(d, 'if r.id is null then return null; end if;', ''))) / length('if r.id is null then return null; end if;') <> 1 then raise exception 'docs_journal: receipt_doc изменилась'; end if;
    d := replace(d, '''wh'', coalesce(app_private.onec_ref_name(d->>''Склад''), app_private.onec_ref_name(d->>''СкладОрдер''),',
      '''wh_to'', app_private.onec_ref_name(d->>''СкладПолучатель''), ''wh'', coalesce(app_private.onec_ref_name(d->>''Склад''), app_private.onec_ref_name(d->>''СкладОрдер''), app_private.onec_ref_name(d->>''СкладОтправитель''), app_private.onec_ref_name(d->>''СкладГруппа''),');
    d := replace(d, 'if r.id is null then return null; end if;', E'if r.id is null then return null; end if;\n  if m = ''Документ.ЗаказПокупателя'' and app_private.my_agent() is not null then raise exception using errcode = ''42501'', message = ''not_allowed''; end if;');
    execute d;
  end if;
  -- прежний журнал поступлений находил документ по комментарию, даже если комментарии человеку закрыты
  d := pg_get_functiondef('app_private.receipt_journal__raw(jsonb)'::regprocedure);
  if position('data.free_text' in d) = 0 then
    if (length(d) - length(replace(d, 'or r.data->>''Комментарий'' ilike ''%'' || q || ''%''', ''))) / length('or r.data->>''Комментарий'' ilike ''%'' || q || ''%''') <> 1 then raise exception 'docs_journal: receipt_journal изменилась'; end if;
    execute replace(d, 'or r.data->>''Комментарий'' ilike ''%'' || q || ''%''', 'or (app_private.acc_view(''data.free_text'') and r.data->>''Комментарий'' ilike ''%'' || q || ''%'')');
  end if;
end $do$;

/* ---------- указатель документов один-эс ---------- */
create table if not exists app_private.onec_docs (
  meta text not null, id text not null, at timestamptz, no text, org text, cp text, contract text, whs text[] not null default '{}', wh text, wh2 text,
  op text, vp text, sum numeric, cur text, dept text, resp text, agent text, route text, u boolean, b boolean, posted boolean, deleted boolean,
  in_no text, in_at text, comment text, deal text, primary key (meta, id));
create index if not exists onec_docs_at on app_private.onec_docs (meta, at desc);
create index if not exists onec_docs_cp on app_private.onec_docs (meta, cp);
alter table app_private.onec_docs enable row level security;
revoke all on app_private.onec_docs from public, anon, authenticated;
comment on table app_private.onec_docs is 'Указатель документов один-эс для журналов: шапка без строк. Источник — public.onec_raw, ведёт триггер onec_docs_sync. Руками не менять.';

create or replace function app_private.onec_docs_metas() returns text[] language sql immutable set search_path to '' as $f$
  select array(select app_private.receipt_meta(k) from unnest(array['main','ntt','proc','retsup','retntt','order','sale','ret','move']) k) $f$;

create or replace function app_private.onec_docs_row(p_meta text, p_id text, p_at timestamptz, d jsonb) returns app_private.onec_docs language sql immutable set search_path to '' as $f$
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
    nullif(d->>'НомерВходящегоДокумента', ''), nullif(d->>'ДатаВходящегоДокумента', ''), nullif(btrim(d->>'Комментарий'), ''), nullif(d->>'Сделка', ''))::app_private.onec_docs $f$;

create or replace function app_private.onec_docs_sync() returns trigger language plpgsql security definer set search_path to '' as $f$
begin
  if tg_op <> 'INSERT' then
    if tg_op = 'DELETE' or new.removed or new.kind is distinct from 'doc' or (new.meta, new.id) is distinct from (old.meta, old.id) then
      delete from app_private.onec_docs where meta = old.meta and id = old.id; end if;
    if tg_op = 'DELETE' then return null; end if;
  end if;
  if new.kind = 'doc' and not new.removed and new.meta = any (app_private.onec_docs_metas()) then
    delete from app_private.onec_docs where meta = new.meta and id = new.id;
    insert into app_private.onec_docs select x.* from app_private.onec_docs_row(new.meta, new.id, new.doc_at, new.data) x;
  end if;
  return null;
exception when others then  -- указатель не должен мешать обмену: документ примется, а пропуск увидит onec_docs_check
  raise warning 'onec_docs_sync: % % не попал в указатель: %', coalesce(new.meta, old.meta), coalesce(new.id, old.id), sqlerrm;
  return null;
end $f$;
drop trigger if exists onec_docs_sync on public.onec_raw;
create trigger onec_docs_sync after insert or delete or update on public.onec_raw for each row execute function app_private.onec_docs_sync();

-- сверка указателя с источником: сколько не хватает и сколько лишних (должно быть 0 и 0); {fix: true} — заодно добрать недостающие порцией
create or replace function app_private.onec_docs_check(p_fix int default 0) returns jsonb language plpgsql security definer set search_path to '' as $f$
declare n int := 0;
begin
  if p_fix > 0 then
    insert into app_private.onec_docs select x.* from (select * from public.onec_raw r
      where r.kind = 'doc' and not r.removed and r.meta = any (app_private.onec_docs_metas()) and not exists (select 1 from app_private.onec_docs d where d.meta = r.meta and d.id = r.id) limit p_fix) r cross join lateral app_private.onec_docs_row(r.meta, r.id, r.doc_at, r.data) x
      on conflict do nothing;
    get diagnostics n = row_count;
  end if;
  return jsonb_build_object('added', n,
    'missing', (select count(*) from public.onec_raw r where r.kind = 'doc' and not r.removed and r.meta = any (app_private.onec_docs_metas()) and not exists (select 1 from app_private.onec_docs d where d.meta = r.meta and d.id = r.id)),
    'extra', (select count(*) from app_private.onec_docs d where not exists (select 1 from public.onec_raw r where r.meta = d.meta and r.id = d.id and r.kind = 'doc' and not r.removed)));
end $f$;
-- первое заполнение
do $$ declare i int := 0; begin loop i := i + 1; exit when (app_private.onec_docs_check(20000)->>'added')::int = 0 or i > 100; end loop; end $$;
analyze app_private.onec_docs;

/* ---------- журнал ---------- */
create or replace function app_private.docs_jr_spec() returns jsonb language sql immutable set search_path to '' as $f$
  select '{"tm":"date","no":"text","src":"id","op":"text","cp":"id","cp_t":"text","contract":"id","wh":"id","wh2":"id","org":"id","dept":"text","resp":"text","agent":"text","route":"text",
           "sum":"num","b":"id","paid":"id","in_no":"text","comment":"text","st":"id"}'::jsonb $f$;

create or replace function app_private.docs_kind_ok(k text) returns text language plpgsql stable security definer set search_path to '' as $f$
begin
  if k not in ('main','ntt','proc','retsup','retntt','order','sale','ret','move') then raise exception using errcode = '22023', message = 'bad_kind'; end if;
  if not app_private.acc_view(coalesce(app_private.onec_doc_area(k), '-')) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return app_private.receipt_meta(k);
end $f$;

-- документы вида k, которые человек вправе видеть: один-эс и, для заказов, свои заказы сайта
create or replace function app_private.docs_rows(k text, ta timestamptz, tb timestamptz) returns table (src text, d app_private.onec_docs, cp_id bigint, st text)
language plpgsql stable security definer set search_path to '' as $f$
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
end $f$;

create or replace function app_private.docs_journal_fn(p jsonb) returns jsonb language plpgsql stable security definer set search_path to '' as $f$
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
end $f$;
create or replace function public.docs_journal(p jsonb) returns jsonb language sql stable security definer set search_path to '' as $f$ select app_private.out_mask(app_private.docs_journal_fn(p)) $f$;

-- какие виды журнала человеку открыты, значения для окна «Отбор», история отборов
create or replace function app_private.docs_flt_fn(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $f$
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
end $f$;
create or replace function public.docs_flt(p jsonb) returns jsonb language sql security definer set search_path to '' as $f$ select app_private.out_mask(app_private.docs_flt_fn(p)) $f$;

revoke all on function app_private.onec_docs_metas(), app_private.onec_docs_row(text, text, timestamptz, jsonb), app_private.onec_docs_sync(), app_private.onec_docs_check(int), app_private.docs_jr_spec(), app_private.docs_kind_ok(text),
  app_private.docs_rows(text, timestamptz, timestamptz), app_private.docs_journal_fn(jsonb), app_private.docs_flt_fn(jsonb) from public, anon, authenticated;
revoke all on function public.docs_journal(jsonb), public.docs_flt(jsonb) from public, anon;
grant execute on function public.docs_journal(jsonb), public.docs_flt(jsonb) to authenticated;
notify pgrst, 'reload schema';
