-- Откат 20261224_journal_filters.sql: сначала сайт назад, потом этот файл. Документы не меняются, пропадают только окно отборов и история отборов.
-- Внимание: вместе с откатом поиск снова смотрит в назначение платежа и у тех, кому комментарии закрыты.
do $do$
declare d text; o text; x text[]; i int;
  jr constant text := $q$app_private.cash_jr(x.id, x.doc_no, x.op_at, x.direction, x.kind, x.desk_id, x.desk_name, (select k9.currency from public.cash_desks k9 where k9.id = x.desk_id), x.amount, x.counterparty_id, case when x.kind in ('from_desk','to_desk') then coalesce(x.peer_desk, x.counterparty) else x.counterparty end,
          x.onec_who, x.contract_1c, x.purpose, x.company_id, x.company, x.item_name, x.onec_dept, x.entered_by_name, x.acc, x.onec_no, x.bank_tx_id, x.bank_doc, x.cancelled_at is not null, v_free, v_iban)$q$;
  e text[][];
begin
  d := pg_get_functiondef('app_private.cash_journal(jsonb)'::regprocedure);
  if position('v_conds' in d) > 0 then
    e := array[
      array['  v_dk uuid[]; v_ck uuid[];', E'  v_dk uuid[]; v_ck uuid[];\n  v_conds jsonb; v_sort jsonb; v_free boolean := app_private.acc_view(''data.free_text''); v_iban boolean := app_private.see_iban();'],
      array['  v_filtered := v_who <> ''''', E'  v_conds := app_private.cash_conds(p); v_sort := app_private.cash_sort(p);\n  v_filtered := v_conds is not null or v_who <> '''''],
      array[E'      select x.* from x\n      where (t_from', E'      select x.*, j.jr from x left join lateral (select case when v_conds is not null or v_sort is not null then ' || jr || E' end jr) j on true\n      where (v_conds is null or app_private.jr_match(j.jr, v_conds)) and (t_from'],
      array['x.purpose ilike ''%'' || v_q || ''%''', 'v_free and (case when v_iban then x.purpose else app_private.mask_acc_text(x.purpose) end) ilike ''%'' || v_q || ''%'''],
      array['x.bank_account ilike ''%'' || v_q || ''%''', 'v_iban and x.bank_account ilike ''%'' || v_q || ''%'' or right(x.bank_account, 4) = v_q'],
      array['(to_jsonb(r) - ''onec'' - ''bank_osnd'')', '(to_jsonb(r) - ''onec'' - ''bank_osnd'' - ''jr'' - ''rn'')'],
      array['order by r.op_at desc, r.id desc) from (select * from f order by f.op_at desc, f.id desc limit 500) r)',
        E'order by r.rn) from (select f.*, row_number() over (order by s.n1 nulls last, s.a1 collate "uk-x-icu" nulls last, s.d1 collate "uk-x-icu" desc nulls last,\n            s.n2 nulls last, s.a2 collate "uk-x-icu" nulls last, s.d2 collate "uk-x-icu" desc nulls last, s.n3 nulls last, s.a3 collate "uk-x-icu" nulls last, s.d3 collate "uk-x-icu" desc nulls last,\n            f.op_at desc, f.id desc) rn from f left join lateral app_private.jr_keys(f.jr, v_sort) s on v_sort is not null order by rn limit 500) r)']];
    for i in reverse array_length(e, 1) .. 1 loop
      if (length(d) - length(replace(d, e[i][2], ''))) / length(e[i][2]) <> 1 then raise exception 'journal_filters: cash_journal изменилась после миграции (место %)', i; end if;
      d := replace(d, e[i][2], e[i][1]);
    end loop;
    execute d;
  end if;

  -- кассовая книга: те же условия; заодно отбор «Статья», который книга раньше молча не применяла
  d := pg_get_functiondef('app_private.cash_book(jsonb)'::regprocedure);
  if position('conds' in d) > 0 then
    e := array[
      array[E'jsonb_typeof(p->''whos'') = ''array'' then p->''whos'' else ''[]''::jsonb end) > 0;', E'jsonb_typeof(p->''whos'') = ''array'' then p->''whos'' else ''[]''::jsonb end) > 0\n                    or jsonb_array_length(case when jsonb_typeof(p->''items'') = ''array'' then p->''items'' else ''[]''::jsonb end) > 0;'],
      array[E'  v_byco := cardinality(v_cos) > 0;', E'  p := p || jsonb_build_object(''conds'', app_private.cash_conds(p), ''_free'', app_private.acc_view(''data.free_text''), ''_iban'', app_private.see_iban()); v_more := v_more or jsonb_typeof(p->''conds'') = ''array'';\n  v_byco := cardinality(v_cos) > 0;']];
    for i in reverse array_length(e, 1) .. 1 loop
      if (length(d) - length(replace(d, e[i][2], ''))) / length(e[i][2]) <> 1 then raise exception 'journal_filters: cash_book изменилась после миграции (место %)', i; end if;
      d := replace(d, e[i][2], e[i][1]);
    end loop;
    execute d;
  end if;

  d := pg_get_functiondef('app_private.cash_op_match(bigint,jsonb)'::regprocedure);
  if position('conds' in d) > 0 then
    e := array[
      array['  v_whos text[] := coalesce(', E'  v_items text[] := coalesce((select array_agg(e) from jsonb_array_elements_text(case when jsonb_typeof(p->''items'') = ''array'' then p->''items'' else ''[]''::jsonb end) e), ''{}'');\n  v_free boolean := coalesce((p->>''_free'')::boolean, false); v_iban boolean := coalesce((p->>''_iban'')::boolean, false);  -- права считает cash_book, один раз\n  v_whos text[] := coalesce('],
      array['  if v_q <> '''' then', E'  if cardinality(v_items) > 0 and (coalesce(x.onec->>''item'', (select i.name_ru from public.expense_items i where i.id = x.item_id)) = any(v_items)\n       or exists (select 1 from jsonb_array_elements(coalesce(x.onec->''pays'', ''[]''::jsonb)) z where z->>''item'' = any(v_items))) is not true then return false; end if;\n  if jsonb_typeof(p->''conds'') = ''array'' and not app_private.jr_match(app_private.cash_jr_row(x.id, v_free, v_iban), p->''conds'') then return false; end if;\n  if v_q <> '''' then'],
      array['x.purpose ilike ''%'' || v_q || ''%''', '(v_free and (case when v_iban then x.purpose else app_private.mask_acc_text(x.purpose) end) ilike ''%'' || v_q || ''%'')'],
      array['x.bank_account ilike ''%'' || v_q || ''%''', '(v_iban and x.bank_account ilike ''%'' || v_q || ''%'') or right(x.bank_account, 4) = v_q']];
    for i in reverse array_length(e, 1) .. 1 loop
      if (length(d) - length(replace(d, e[i][2], ''))) / length(e[i][2]) <> 1 then raise exception 'journal_filters: cash_op_match изменилась после миграции (место %)', i; end if;
      d := replace(d, e[i][2], e[i][1]);
    end loop;
    execute d;
  end if;
end $do$;
drop function if exists public.cash_flt(jsonb);
drop function if exists app_private.cash_flt_fn(jsonb);
drop function if exists app_private.cash_sort(jsonb);
drop function if exists app_private.cash_conds(jsonb);
drop function if exists app_private.cash_jr_row(bigint, boolean, boolean);
drop function if exists app_private.cash_jr(bigint, bigint, timestamptz, text, text, uuid, text, text, numeric, bigint, text, text, text, text, uuid, text, text, text, text, text, text, uuid, text, boolean, boolean, boolean);
drop function if exists app_private.cash_jr_spec();
drop function if exists app_private.jr_hist_fn(text, jsonb);
drop function if exists app_private.jr_rights();
drop function if exists app_private.jr_keys(jsonb, jsonb);
drop function if exists app_private.jr_sort(jsonb, jsonb);
drop function if exists app_private.jr_match(jsonb, jsonb);
drop function if exists app_private.jr_conds(jsonb, jsonb);
drop table if exists app_private.jr_hist;
notify pgrst, 'reload schema';
