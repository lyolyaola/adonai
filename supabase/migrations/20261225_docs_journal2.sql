-- JOURNALS-001, вторая часть. Из один-эс в те же журналы: списания, оприходования, инвентаризации, выпуск продукции, счета покупателям,
-- заявки на расходование и авансовые отчёты. Только просмотр, документы не копируются и не проводятся второй раз.
-- Права: у каждого вида своя строка, никому не выдана (видит только владелец). Зарплатные заявки — только с правом «Зарплата».
-- Цены и суммы складских документов — себестоимость: без права «Себестоимость» их нет ни в строках, ни в отборе, ни в карточке.
-- Нужна миграция 20261224_docs_journal.sql. Откат: supabase/ops/docs_journal2/rollback.sql
do $$ begin if to_regclass('app_private.onec_docs') is null then raise exception 'сначала 20261224_docs_journal.sql'; end if; end $$;

insert into public.access_areas (code, grp, name, ord, editable, critical, section) values
  ('doc.writeoff', 'Документы один-эс', 'Списание товаров', 371, false, false, 'stock'), ('doc.gain', 'Документы один-эс', 'Оприходование товаров', 372, false, false, 'stock'),
  ('doc.count', 'Документы один-эс', 'Инвентаризация товаров', 373, false, false, 'stock'), ('doc.prod', 'Документы один-эс', 'Выпуск продукции за смену', 374, false, false, 'stock'),
  ('doc.invoice', 'Документы один-эс', 'Счёт на оплату покупателю', 375, false, false, 'sales'), ('doc.spend', 'Документы один-эс', 'Заявка на расходование', 376, false, false, 'requests'),
  ('doc.advance', 'Документы один-эс', 'Авансовый отчёт', 377, false, false, 'requests') on conflict (code) do nothing;

-- себестоимость прячется прямо в документе, до любых расчётов
create or replace function app_private.doc_no_cost(d jsonb) returns jsonb language sql immutable set search_path to '' as $f$
  select coalesce(jsonb_object_agg(t.k, case when t.k like 'ТЧ.%' and jsonb_typeof(t.v) = 'array' then
      (select coalesce(jsonb_agg(case when jsonb_typeof(e) = 'object' then (select coalesce(jsonb_object_agg(x.k, x.v), '{}') from jsonb_each(e) x(k, v) where x.k !~ '^(Цена|Сумма|Себестоимость)') else e end order by n), '[]')
         from jsonb_array_elements(t.v) with ordinality z(e, n)) else t.v end) filter (where t.k !~ '^Сумма'), '{}') from jsonb_each(d) t(k, v) $f$;
create or replace function app_private.doc_is_cost(m text) returns boolean language sql immutable set search_path to '' as $f$
  select m in ('Документ.СписаниеТоваров', 'Документ.ОприходованиеТоваров', 'Документ.ИнвентаризацияТоваровНаСкладе', 'Документ.ОтчетПроизводстваЗаСмену') $f$;
create or replace function app_private.doc_is_pay(m text, d jsonb) returns boolean language sql immutable set search_path to '' as $f$
  select m = 'Документ.ЗаявкаНаРасходованиеСредств' and coalesce(d->>'ВидОперации', '') like '%:ПеречислениеЗП' $f$;
revoke all on function app_private.doc_no_cost(jsonb), app_private.doc_is_cost(text), app_private.doc_is_pay(text, jsonb) from public, anon, authenticated;

-- точечные правки прежних функций: если текст рядом изменился, миграция останавливается
create or replace function pg_temp.patch(fn text, mark text, was text, becomes text) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(fn::regprocedure);
begin
  if position(mark in d) > 0 then return; end if;
  if (length(d) - length(replace(d, was, ''))) / length(was) <> 1 then raise exception 'docs_journal2: % изменилась', fn; end if;
  execute replace(d, was, becomes);
end $f$;
do $do$
declare l text := ',''writeoff'',''gain'',''count'',''prod'',''invoice'',''spend'',''advance''';
begin
  perform pg_temp.patch('app_private.receipt_meta(text)', '''writeoff''', 'when ''retsup'' then', E'when ''writeoff'' then ''Документ.СписаниеТоваров'' when ''gain'' then ''Документ.ОприходованиеТоваров'' when ''count'' then ''Документ.ИнвентаризацияТоваровНаСкладе''
    when ''prod'' then ''Документ.ОтчетПроизводстваЗаСмену'' when ''invoice'' then ''Документ.СчетНаОплатуПокупателю'' when ''spend'' then ''Документ.ЗаявкаНаРасходованиеСредств'' when ''advance'' then ''Документ.АвансовыйОтчет''\n    when ''retsup'' then');
  perform pg_temp.patch('app_private.onec_doc_area(text)', '''writeoff''', 'when ''retsup'' then', E'when ''writeoff'' then ''doc.writeoff'' when ''Документ.СписаниеТоваров'' then ''doc.writeoff'' when ''gain'' then ''doc.gain'' when ''Документ.ОприходованиеТоваров'' then ''doc.gain''
    when ''count'' then ''doc.count'' when ''Документ.ИнвентаризацияТоваровНаСкладе'' then ''doc.count'' when ''prod'' then ''doc.prod'' when ''Документ.ОтчетПроизводстваЗаСмену'' then ''doc.prod''
    when ''invoice'' then ''doc.invoice'' when ''Документ.СчетНаОплатуПокупателю'' then ''doc.invoice'' when ''spend'' then ''doc.spend'' when ''Документ.ЗаявкаНаРасходованиеСредств'' then ''doc.spend''
    when ''advance'' then ''doc.advance'' when ''Документ.АвансовыйОтчет'' then ''doc.advance''\n    when ''retsup'' then');
  perform pg_temp.patch('app_private.receipts_ok()', '''doc.writeoff''', '''doc.move''', '''doc.move'',''doc.writeoff'',''doc.gain'',''doc.count'',''doc.prod'',''doc.invoice'',''doc.spend'',''doc.advance''');
  perform pg_temp.patch('app_private.onec_docs_metas()', '''writeoff''', '''ret'',''move''', '''ret'',''move''' || l);
  perform pg_temp.patch('app_private.docs_kind_ok(text)', '''writeoff''', '''ret'',''move''', '''ret'',''move''' || l);
  perform pg_temp.patch('app_private.docs_flt_fn(jsonb)', '''writeoff''', '''ret'',''move''', '''ret'',''move''' || l);
  -- человек документа (подотчётное лицо, получатель денег), подразделение заявки (ЦФО), дата расхода
  perform pg_temp.patch('app_private.onec_docs_row(text, text, timestamptz, jsonb)', 'ФизЛицо', 'nullif(d->>''PRO1C_Агент'', '''')', 'coalesce(nullif(d->>''PRO1C_Агент'', ''''), nullif(d->>''ФизЛицо'', ''''), nullif(d->>''Получатель'', ''''))');
  perform pg_temp.patch('app_private.onec_docs_row(text, text, timestamptz, jsonb)', 'ЦФО', 'nullif(d->>''Подразделение'', '''')', 'coalesce(nullif(d->>''Подразделение'', ''''), nullif(d->>''ЦФО'', ''''))');
  perform pg_temp.patch('app_private.onec_docs_row(text, text, timestamptz, jsonb)', 'ДатаРасхода', 'nullif(d->>''ДатаВходящегоДокумента'', '''')', 'coalesce(nullif(d->>''ДатаВходящегоДокумента'', ''''), case when d->>''ДатаРасхода'' not like ''0001%'' then d->>''ДатаРасхода'' end)');
  -- строки журнала: зарплатные заявки по праву, себестоимость по праву; инвентаризация и счёт в один-эс не проводятся, это не «черновик»
  perform pg_temp.patch('app_private.docs_rows(text, timestamptz, timestamptz)', 'doc_is_cost', 'return query select ''1c''::text, o, p.counterparty_id, case when o.deleted then ''del'' when o.posted then',
    'return query select ''1c''::text, case when app_private.doc_is_cost(m) and not app_private.see_cost() then jsonb_populate_record(o, ''{"sum":null}'') else o end, p.counterparty_id, case when o.deleted then ''del'' when o.posted or k in (''count'',''invoice'') then');
  perform pg_temp.patch('app_private.docs_rows(text, timestamptz, timestamptz)', 'salary.sheet', 'and o.org = any (orgs)', 'and o.org = any (orgs)
       and (k <> ''spend'' or app_private.acc_view(''salary.sheet'') or o.op is distinct from app_private.onec_enum_ru(''Перечисление.ВидыОперацийЗаявкиНаРасходование:ПеречислениеЗП''))');
  -- у заявки на расходование склада нет: ограничение по складам к ней не относится
  perform pg_temp.patch('app_private.docs_rows(text, timestamptz, timestamptz)', '(wa or k = ''spend''', '(wa or (o.whs', '(wa or k = ''spend'' or (o.whs');
  perform pg_temp.patch('app_private.docs_jr_spec()', '"due"', '"in_no":"text"', '"in_no":"text","due":"date"');
  perform pg_temp.patch('app_private.docs_journal_fn(jsonb)', '''due''', '''st'', y.st,', '''st'', y.st, ''due'', left(y.in_at, 10),');
  -- карточка документа
  perform pg_temp.patch('app_private.onec_raw_access(text, jsonb)', 'doc_is_pay', 'and app_private.onec_wh_all_ok(p_data)', 'and (p_meta = ''Документ.ЗаявкаНаРасходованиеСредств'' or app_private.onec_wh_all_ok(p_data)) and (not app_private.doc_is_pay(p_meta, p_data) or app_private.acc_view(''salary.sheet''))');
  perform pg_temp.patch('public.receipt_doc(jsonb)', 'doc_no_cost', 'd := r.data; doc :=', 'd := case when app_private.doc_is_cost(m) and not cost then app_private.doc_no_cost(r.data) else r.data end; doc :=');
  perform pg_temp.patch('public.receipt_doc(jsonb)', '''person''', '''dept'', app_private.onec_ref_name(d->>''Подразделение'')', '''person'', app_private.onec_ref_name(coalesce(nullif(d->>''ФизЛицо'', ''''), nullif(d->>''Получатель'', ''''))),
    ''due'', case when d->>''ДатаРасхода'' not like ''0001%'' then left(d->>''ДатаРасхода'', 10) end, ''state'', app_private.onec_enum_ru(d->>''Состояние''), ''payform'', app_private.onec_enum_ru(d->>''ФормаОплаты''),
    ''from'', case when d->>''БанковскийСчетКасса'' like ''Справочник.Кассы:%'' or bank then case when iban then app_private.onec_ref_name(d->>''БанковскийСчетКасса'') else app_private.mask_acc_text(app_private.onec_ref_name(d->>''БанковскийСчетКасса'')) end end,
    ''dept'', app_private.onec_ref_name(coalesce(nullif(d->>''Подразделение'', ''''), nullif(d->>''ЦФО'', '''')))');
end $do$;

-- указатель: добрать новые виды. Повтор обновляет строки, а не пропускает их
insert into app_private.onec_docs select x.* from public.onec_raw r cross join lateral app_private.onec_docs_row(r.meta, r.id, r.doc_at, r.data) x
 where r.kind = 'doc' and not r.removed and r.meta = any (select app_private.receipt_meta(k) from unnest(array['writeoff','gain','count','prod','invoice','spend','advance']) k)
on conflict (meta, id) do update set (at, no, org, cp, contract, whs, wh, wh2, op, vp, sum, cur, dept, resp, agent, route, u, b, posted, deleted, in_no, in_at, comment, deal) =
  (excluded.at, excluded.no, excluded.org, excluded.cp, excluded.contract, excluded.whs, excluded.wh, excluded.wh2, excluded.op, excluded.vp, excluded.sum, excluded.cur, excluded.dept, excluded.resp, excluded.agent, excluded.route,
   excluded.u, excluded.b, excluded.posted, excluded.deleted, excluded.in_no, excluded.in_at, excluded.comment, excluded.deal);
analyze app_private.onec_docs;
notify pgrst, 'reload schema';
