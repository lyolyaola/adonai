-- «Универсальный расход» (Оля, 31.12.2026: «Исправь ты»): одна выдача денег — один расходный ордер в один-эс.
-- Было: ордер по строке кассы уходил из очереди кассы, ещё раз в пакете документа, и третий раз по вкладкам «Поставщику» и «Физлица».
-- 1) Ордера в один-эс отправляет только касса: в пакете документа их больше нет (остались поступления и оборудование). Пустой пакет в очередь не ставится.
-- 2) Вкладки «Поставщику» и «Физлица» говорят кассе, кому выданы деньги: контрагент, договор, вид, подразделение. Несколько получателей — касса делит выдачу
--    на ордера той же общей суммой, один получатель в одной кассе — один ордер (app_private.expdoc_cash_plan).
-- 3) Касса и вкладки сходятся до копейки. Документ совсем без кассы можно, если согласились (diff_ok) и в нём нет оплат поставщикам и физлицам.
-- Данные не меняются, повторять можно. Откат: supabase/ops/expdoc_one_order/rollback.sql
begin;

-- кому и сколько выдаёт касса: строки кассы + вкладки «Поставщику» и «Физлица» -> ордера
create or replace function app_private.expdoc_cash_plan(p_rko jsonb, p_sup jsonb, p_pers jsonb) returns jsonb
language plpgsql immutable security definer set search_path to '' as $f$
declare
  L jsonb := '[]'; G jsonb := '[]'; R jsonb := '[]'; x jsonb; k int; i int; j int; s int; a numeric; lft numeric; nm text; fit boolean; au boolean;
begin
  -- строки кассы; у тех, что раньше поделил сам сайт (auto), помним прежнего получателя (own), а вписанное человеком лежит в via
  for x in select e from jsonb_array_elements(coalesce(p_rko, '[]')) e loop
    au := coalesce((x->>'auto')::boolean, false);
    L := L || jsonb_build_array((x - array['via', 'contract', 'doc_ref', 'dept', 'cash_op_id', 'cash_wait_id', 'cash_mode']) || jsonb_build_object('left', (x->>'amount')::numeric, 'auto', au,
      'own', coalesce(x->>'receiver', ''), 'own2', case when au then coalesce(nullif(x->>'contract', ''), x->>'dept', '') end,
      'receiver', case when au then coalesce(x->>'via', '') else coalesce(x->>'receiver', '') end, 'op_kind', case when au then 'other_out' else x->>'op_kind' end));
  end loop;
  -- получатели: поставщик с договором; человек с подразделением
  select coalesce(jsonb_agg(z.g order by z.t, z.n), '[]') into G from (
    select 1 t, min(n) n, jsonb_build_object('kind', 'supplier', 'name', (array_agg(e->>'supplier' order by n))[1], 'contract', (array_agg(coalesce(e->>'contract', '') order by n))[1], 'doc_ref', left(coalesce(string_agg(nullif(concat_ws(' ', nullif(e->>'doc_ref', ''), nullif(e->>'content', '')), ''), ', ' order by n), ''), 200), 'dept', '', 'left', sum((e->>'amount')::numeric)) g
      from jsonb_array_elements(coalesce(p_sup, '[]')) with ordinality z(e, n) group by lower(btrim(coalesce(e->>'supplier', ''))), lower(btrim(coalesce(e->>'contract', '')))
    union all
    select 2, min(n), jsonb_build_object('kind', 'salary', 'name', (array_agg(e->>'person_name' order by n))[1], 'contract', '', 'doc_ref', left(coalesce(string_agg(nullif(concat_ws(' ', nullif(e->>'item', ''), nullif(e->>'route', ''), nullif(e->>'note', '')), ''), ', ' order by n), ''), 200), 'dept', (array_agg(coalesce(e->>'dept', '') order by n))[1], 'left', sum((e->>'amount')::numeric))
      from jsonb_array_elements(coalesce(p_pers, '[]')) with ordinality z(e, n) group by lower(btrim(coalesce(e->>'person_name', ''))), lower(btrim(coalesce(e->>'dept', '')))) z;
  -- кому какая строка: 1) названа тем же именем (для поделённых сайтом: и тем же договором или подразделением), 2) уже делил сайт, 3) того же вида, 4) ровно такая сумма, 5) получатель не вписан, 6) любая
  for s in 1..6 loop
    for i in 0..jsonb_array_length(L) - 1 loop
      for j in 0..jsonb_array_length(G) - 1 loop
        lft := (L->i->>'left')::numeric; a := (G->j->>'left')::numeric; continue when lft <= 0 or a <= 0;
        nm := lower(btrim(coalesce(L->i->>'receiver', '')));
        fit := case s when 1 then btrim(L->i->>'own') <> '' and lower(btrim(L->i->>'own')) = lower(btrim(G->j->>'name')) and coalesce(lower(btrim(L->i->>'own2')) = lower(btrim(coalesce(nullif(G->j->>'contract', ''), G->j->>'dept'))), true)
          when 2 then (L->i->>'auto')::boolean when 3 then L->i->>'op_kind' = G->j->>'kind' and nm = '' when 4 then nm = '' and lft = a when 5 then nm = '' else true end;
        continue when not coalesce(fit, false);
        a := least(lft, a);
        L := jsonb_set(L, array[i::text, 'left'], to_jsonb(lft - a)); G := jsonb_set(G, array[j::text, 'left'], to_jsonb((G->j->>'left')::numeric - a));
        select n - 1 into k from jsonb_array_elements(R) with ordinality z(e, n) where (e->>'g')::int = j and e->>'desk_id' is not distinct from L->i->>'desk_id' limit 1;
        if k is not null then R := jsonb_set(R, array[k::text, 'amount'], to_jsonb((R->k->>'amount')::numeric + a));
        else R := R || jsonb_build_array((L->i) - array['left', 'own', 'own2'] || jsonb_build_object('g', j, 'i', i, 'amount', a, 'op_kind', G->j->>'kind', 'receiver', G->j->>'name', 'auto', true,
          'via', case when nm = lower(btrim(G->j->>'name')) then '' else coalesce(L->i->>'receiver', '') end, 'contract', G->j->>'contract', 'doc_ref', G->j->>'doc_ref', 'dept', G->j->>'dept')); end if;
      end loop;
    end loop;
  end loop;
  -- остальное (затраты, товары, оборудование) — как вписал человек
  for i in 0..jsonb_array_length(L) - 1 loop
    lft := (L->i->>'left')::numeric; continue when lft <= 0; k := null;
    if (L->i->>'auto')::boolean then  -- остаток поделённых строк снова одной строкой
      select n - 1 into k from jsonb_array_elements(R) with ordinality z(e, n) where not (e ? 'g') and e->>'desk_id' is not distinct from L->i->>'desk_id' and e->>'note' = L->i->>'note' and e->>'receiver' = L->i->>'receiver' and e->>'op_kind' = 'other_out' limit 1; end if;
    if k is not null then R := jsonb_set(R, array[k::text, 'amount'], to_jsonb((R->k->>'amount')::numeric + lft));
    else R := R || jsonb_build_array((L->i) - array['left', 'own', 'own2'] || jsonb_build_object('i', i, 'amount', lft, 'auto', false)); end if;
  end loop;
  return coalesce((select jsonb_agg(e - array['g', 'i'] order by (e->>'i')::int, coalesce((e->>'g')::int, 1e6)) from jsonb_array_elements(R) e), '[]');
end $f$;

-- контрагент по названию: сначала справочник один-эс, иначе единственный с таким названием
create or replace function app_private.expdoc_cp(p_name text) returns bigint language sql stable security definer set search_path to '' as $f$
  select coalesce(
    (select min(p.counterparty_id) from public.onec_partners p where not p.deleted and p.counterparty_id is not null and lower(btrim(p.name)) = lower(btrim(p_name)) having count(distinct p.counterparty_id) = 1),
    (select min(c.id) from public.counterparties c where lower(btrim(c.name)) = lower(btrim(p_name)) having count(*) = 1)) where btrim(coalesce(p_name, '')) <> '' $f$;

-- договор этого контрагента по названию или коду; не нашёлся или их два — пусто, касса попросит выбрать
create or replace function app_private.expdoc_contract(p_cp bigint, p_name text) returns text language sql stable security definer set search_path to '' as $f$
  select min(c.code_1c) from public.onec_contracts c join public.onec_partners p on p.code_1c = c.partner_1c
   where p.counterparty_id = p_cp and not p.deleted and not c.deleted and lower(btrim(p_name)) in (lower(btrim(c.name)), lower(btrim(c.code))) having count(*) = 1 $f$;

create or replace function app_private.expdoc_dept(p_name text) returns text language sql stable security definer set search_path to '' as $f$
  select min(r.id) from public.onec_raw r where r.meta = 'Справочник.Подразделения' and not r.removed and btrim(coalesce(p_name, '')) <> '' and lower(btrim(coalesce(r.data->>'Наименование', ''))) = lower(btrim(p_name)) having count(*) = 1 $f$;
revoke all on function app_private.expdoc_cash_plan(jsonb, jsonb, jsonb), app_private.expdoc_cp(text), app_private.expdoc_contract(bigint, text), app_private.expdoc_dept(text) from public, anon, authenticated;

do $do$
declare e record; d text; n int; a int; b int;
begin
  -- 1. Пакет без ордеров: вырезаем три места целиком
  d := pg_get_functiondef('app_private.expdoc_build_1c_packet(public.expense_docs)'::regprocedure);
  for e in select * from (values
    ('  -- 2.1. Строки РКО', '  -- 2.2. Затраты', '  -- 2.1, 2.3, 2.5. Расходных ордеров в пакете нет: их отправляет касса, один ордер на одну выдачу' || chr(10)),
    ('  -- 2.3. Оплата поставщику', '  -- 2.4. Оборудование', ''),
    ('  -- 2.5. Физлица', '  return v_pkt;', '')) v(f, t, r)
  loop
    a := position(e.f in d); continue when a = 0; b := position(e.t in d);
    if b <= a then raise exception 'expdoc_one_order: в пакете не найдено «%»', e.t; end if;
    d := left(d, a - 1) || e.r || substr(d, b);
  end loop;
  if d ~ 'РасходныйКассовыйОрдер' then raise exception 'expdoc_one_order: в пакете остался ордер'; end if;
  if d is distinct from pg_get_functiondef('app_private.expdoc_build_1c_packet(public.expense_docs)'::regprocedure) then execute d; end if;

  -- 2. Проведение и показ
  for e in select * from (values
    ('public.expense_doc_save(jsonb)', $a$      'note', left(btrim(coalesce(x ->> 'note', '')), 240)
    )), '[]'::jsonb),
    coalesce(sum(round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2)), 0)
    into v_rko, v_rko_sum$a$, $b$      'note', left(btrim(coalesce(x ->> 'note', '')), 240),
      'auto', (x ->> 'auto') is not distinct from 'true',
      'via', left(btrim(coalesce(x ->> 'via', '')), 160),
      'contract', left(btrim(coalesce(x ->> 'contract', '')), 160),
      'dept', left(btrim(coalesce(x ->> 'dept', '')), 160)
    )), '[]'::jsonb),
    coalesce(sum(round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2)), 0)
    into v_rko, v_rko_sum$b$),
    ('public.expense_doc_save(jsonb)', $a$v_rko_sum <> v_debit_sum and not coalesce((p ->> 'diff_ok')::boolean, false) then$a$,
      $b$v_rko_sum <> v_debit_sum and not (v_rko_sum = 0 and v_sup_sum + v_pers_sum = 0 and coalesce((p ->> 'diff_ok')::boolean, false)) then$b$),
    ('public.expense_doc_save(jsonb)', $a$  if v_status = 'posted' then
    for v_line in select * from jsonb_array_elements(v_rko)
    loop$a$, $b$  if v_status = 'posted' then
    if exists (select 1 from jsonb_array_elements(v_sup) x where x ->> 'supplier' = '') or exists (select 1 from jsonb_array_elements(v_pers) x where x ->> 'person_name' = '') then
      raise exception 'need_receiver' using errcode = '22023';
    end if;
    for v_line in select * from jsonb_array_elements(app_private.expdoc_cash_plan(v_rko, v_sup, v_pers))
    loop$b$),
    ('public.expense_doc_save(jsonb)', $a$        || case when coalesce(v_line ->> 'note', '') <> ''$a$, $b$        || coalesce(' · ' || nullif(v_line ->> 'doc_ref', ''), '') || coalesce(' · ' || nullif(v_line ->> 'via', ''), '')
        || case when coalesce(v_line ->> 'note', '') <> ''$b$),
    ('public.expense_doc_save(jsonb)', $a$        nullif(v_line ->> 'receiver', ''),
        nullif(v_sup -> 0 ->> 'supplier', ''),
        nullif(v_pers -> 0 ->> 'person_name', ''),
        nullif(v_dept, ''),$a$, $b$        nullif(v_line ->> 'receiver', ''),
        nullif(v_dept, ''),$b$),
    ('public.expense_doc_save(jsonb)', $a$        v_cp_id := null;
        select min(c.id) into v_cp_id
        from public.counterparties c
        where lower(btrim(c.name)) = lower(btrim(v_cp_name))
        having count(*) = 1;
$a$, $b$        v_cp_id := app_private.expdoc_cp(v_cp_name);
$b$),
    ('public.expense_doc_save(jsonb)', $a$            'dept', v_dept_1c,
            'purpose', left(v_purpose, 300),
            'comment', left('Расходный документ ' || v_doc.doc_no, 200)
          )$a$, $b$            'dept', coalesce(app_private.expdoc_dept(v_line ->> 'dept'), v_dept_1c),
            'purpose', left(v_purpose, 300),
            'comment', left('Расходный документ ' || v_doc.doc_no, 200)
          ) || case when coalesce(v_line ->> 'contract', '') <> '' then jsonb_build_object('contract_1c', coalesce(app_private.expdoc_contract(v_cp_id, v_line ->> 'contract'), '')) else '{}'::jsonb end$b$),
    ('public.expense_doc_save(jsonb)', $a$          'counterparty_name', v_cp_name,
          'purpose', left(v_purpose, 300)));
        update public.cash_ops set comment = left('Расходный документ ' || v_doc.doc_no, 200) where id = v_op_id;$a$, $b$          'counterparty_id', case when v_op_kind = 'supplier' then app_private.expdoc_cp(v_cp_name) end,
          'counterparty_name', v_cp_name,
          'purpose', left(v_purpose, 300))
          || case when v_op_kind = 'supplier' and coalesce(v_line ->> 'contract', '') <> '' then jsonb_build_object('contract_1c', coalesce(app_private.expdoc_contract(app_private.expdoc_cp(v_cp_name), v_line ->> 'contract'), '')) else '{}'::jsonb end);
        update public.cash_ops set comment = left('Расходный документ ' || v_doc.doc_no, 200), dept_1c = coalesce(app_private.expdoc_dept(v_line ->> 'dept'), v_dept_1c, dept_1c) where id = v_op_id;$b$),
    ('public.expense_doc_save(jsonb)', $a$    v_pkt := app_private.expdoc_build_1c_packet(v_doc);
    insert into app_private.expdoc_1c_outbox (doc_id, ver, del, status, packet, err, updated_at)
    values (v_doc.id, 1, false, 'ready', v_pkt, '', now())
    on conflict (doc_id) do update
      set ver = app_private.expdoc_1c_outbox.ver + 1,
          del = false,
          status = 'ready',
          packet = excluded.packet,
          err = '',
          updated_at = now();
$a$, $b$    v_pkt := app_private.expdoc_build_1c_packet(v_doc);
    if v_pkt = '[]'::jsonb then  -- только выдачи: их отправит касса, а прежний пакет, если был, снимаем
      update app_private.expdoc_1c_outbox set ver = ver + 1, del = true, status = 'cancelled', updated_at = now() where doc_id = v_doc.id and not del;
    else
    insert into app_private.expdoc_1c_outbox (doc_id, ver, del, status, packet, err, updated_at)
    values (v_doc.id, 1, false, 'ready', v_pkt, '', now())
    on conflict (doc_id) do update
      set ver = app_private.expdoc_1c_outbox.ver + 1,
          del = false,
          status = 'ready',
          packet = excluded.packet,
          err = '',
          updated_at = now();
    end if;
$b$),
    ('app_private.expdoc_enrich_doc(public.expense_docs)', $a$case when v_out.doc_id is not null then v_out.packet else$a$, $b$case when v_out.doc_id is not null and not v_out.del then v_out.packet else$b$),
    ('app_private.expdoc_enrich_doc(public.expense_docs)', $a$      'outbox_status', coalesce(v_out.status, case when d.status = 'cancelled' then 'cancelled' else 'draft' end),$a$,
      $b$      'outbox_status', case when d.status = 'posted' and (v_out.doc_id is null or v_out.del) then 'none' else coalesce(v_out.status, case when d.status = 'cancelled' then 'cancelled' else 'new' end) end,$b$),
    ('public.expense_docs_list(jsonb)', $a$        'outbox_status', coalesce(o.status, case when d.status = 'cancelled' then 'cancelled' else 'draft' end),
        'packet_count', coalesce(jsonb_array_length(o.packet), 0),$a$,
      $b$        'outbox_status', case when d.status = 'posted' and (o.doc_id is null or o.del) then 'none' else coalesce(o.status, case when d.status = 'cancelled' then 'cancelled' else 'new' end) end,
        'packet_count', case when coalesce(o.del, true) then 0 else jsonb_array_length(o.packet) end,$b$)
  ) v(f, a, b) loop
    d := pg_get_functiondef(e.f::regprocedure);
    continue when position(e.b in d) > 0;
    n := (length(d) - length(replace(d, e.a, ''))) / length(e.a);
    if n <> 1 then raise exception 'expdoc_one_order: в % место найдено % раз: %', e.f, n, left(e.a, 80); end if;
    execute replace(d, e.a, e.b);
  end loop;
end $do$;
commit;
