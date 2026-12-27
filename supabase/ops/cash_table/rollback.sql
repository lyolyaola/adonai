-- откат 20261230_cash_table.sql: прежние функции кассы. Таблица app_private.cash_op_day и заведённые карточки остаются: это данные
drop trigger if exists costs_guard on public.cash_ops;
do $do$
declare z record; d text; n int;
begin
  for z in select * from (values
    -- черновик помнит выбранные договор и статью
    (1, 'app_private.cash_draft_clean(jsonb)', 1, $q$'cpn', 'via')$q$, $q$'cpn', 'via', 'ct', 'it1', 'pj')$q$),
    (2, 'app_private.cash_fast_fn(jsonb)', 1, $q$'via', x->>'via', 'point', x->>'pt'));$q$, $q$'via', x->>'via', 'point', x->>'pt')
          || case when coalesce(x->>'ct', '') <> '' then jsonb_build_object('contract_1c', x->>'ct') else '{}'::jsonb end || case when coalesce(x->>'it1', '') <> '' then jsonb_build_object('item_1c', nullif(x->>'it1', '-')) else '{}'::jsonb end);$q$),
    (3, 'app_private.cash_wait_add(uuid,jsonb)', 1, $q$v_it1 := app_private.cash_contract_info(v_ct)->>'item'; end if;$q$, $q$v_it1 := app_private.cash_item_default(v_cp, v_kind, v_ct); end if;$q$),
    -- хватает ли денег: день до перехода кассы на Адонай в её остаток не идёт
    (4, 'app_private.cash_fast_fn(jsonb)', 1, $q$app_private.desk_ledger(v_desk, td) = '1c' then continue$q$, $q$app_private.desk_ledger(v_desk, case when r.data->>'dt' ~ '^\d{4}-\d\d-\d\d$' then (r.data->>'dt')::date else td end) = '1c' or r.data->>'kind' = 'salary' and app_private.cash_1c_kassa(v_desk) is not null then continue$q$),
    -- зарплату выдают ведомостью в один-эс, оттуда она приходит и в кассу Адоная (cash_1c_guard): внесённая на сайте ждёт её и сливается, а не считается второй раз
    (9, 'app_private.cash_fast_fn(jsonb)', 1, $q$      if app_private.desk_ledger(v_desk, v_dt) = '1c' then  -- кассу$q$, $q$      if app_private.desk_ledger(v_desk, v_dt) = '1c' or x->>'kind' = 'salary' and app_private.cash_1c_kassa(v_desk) is not null then  -- кассу$q$),
    (10, 'app_private.cash_wait_add(uuid,jsonb)', 1, $q$  if app_private.desk_ledger(v_desk, app_private.kyiv_day(v_at)) <> '1c' then raise$q$, $q$  if app_private.desk_ledger(v_desk, app_private.kyiv_day(v_at)) <> '1c' and not (v_kind is not distinct from 'salary' and app_private.cash_1c_kassa(v_desk) is not null) then raise$q$),
    -- касса Адоная: точка, прочие — по названию; подотчётному нужна карточка, её находим или заводим
    (5, 'app_private.cash_fast_fn(jsonb)', 1, $q$      if v_nm is not null then raise exception using errcode = '22023', message = 'need_cp'; end if;
$q$, $q$      if coalesce(x->>'pt', '') in ('1', 'true') and (v_dir <> 'out' or x->>'kind' <> 'other_out' or nullif(x->>'dept', '') is null or v_cp is not null or v_nm is not null) then raise exception using errcode = '22023', message = 'bad_point'; end if;
      if v_nm is not null and x->>'kind' in ('accountable', 'accountable_return') then v_cp := app_private.cash_person_cp(v_nm); v_nm := null;
      elsif v_nm is not null and x->>'kind' not in ('retail', 'salary', 'other_in', 'other_out') then raise exception using errcode = '22023', message = 'need_cp'; end if;
$q$),
    (6, 'app_private.cash_fast_fn(jsonb)', 1, $q$        'counterparty_id', v_cp, 'company_id', v_co, 'purpose', coalesce(x->>'purp', ''), 'item', x->>'item',
$q$, $q$        'counterparty_id', v_cp, 'counterparty_name', v_nm, 'company_id', v_co, 'purpose', coalesce(x->>'purp', ''), 'item', x->>'item',
$q$),
    (7, 'app_private.cash_fast_fn(jsonb)', 1, $q$then 'both' else 'mgmt' end));$q$, $q$then 'both' else 'mgmt' end)
        || case when x->>'kind' = 'retail' and v_nm is not null then jsonb_build_object('shop_1c', app_private.cash_shop_1c(v_nm)) else '{}'::jsonb end
        || case when coalesce(x->>'ct', '') <> '' then jsonb_build_object('contract_1c', x->>'ct') else '{}'::jsonb end || case when coalesce(x->>'it1', '') not in ('', '-') then jsonb_build_object('item_1c', x->>'it1') else '{}'::jsonb end);
      if coalesce(x->>'it1', '') = '' then  -- статью не выбирали: основная из договора, иначе как в прошлом ордере
        update public.cash_ops q set item_1c = app_private.cash_item_default(q.counterparty_id, q.kind, q.contract_1c) where q.id = v_id and q.item_1c is null and q.item_id is null and q.contract_1c is not null and app_private.cash_item_default(q.counterparty_id, q.kind, q.contract_1c) is not null; end if;$q$),
    (8, 'app_private.cash_fast_fn(jsonb)', 1, $q$      update app_private.cash_draft set op_id = v_id, posted_at$q$, $q$      if coalesce(x->>'pt', '') in ('1', 'true') or nullif(btrim(coalesce(x->>'via', '')), '') is not null or nullif(x->>'pj', '') is not null then
        insert into app_private.cash_op_day (op_id, point, via_name, project_1c) values (v_id, coalesce(x->>'pt', '') in ('1', 'true'), nullif(left(btrim(coalesce(x->>'via', '')), 200), ''), app_private.cash_project_ok(x->>'pj')); end if;
      update app_private.cash_draft set op_id = v_id, posted_at$q$),
    (11, 'app_private.cash_fast_fn(jsonb)', 1, $q$        update app_private.cash_draft set dropped_at = now(), data = '{}'::jsonb where id = r.rid;
        v_w := v_w || v_id;$q$, $q$        if nullif(x->>'pj', '') is not null then update app_private.cash_wait set project_1c = app_private.cash_project_ok(x->>'pj') where id = v_id; end if;
        update app_private.cash_draft set dropped_at = now(), data = '{}'::jsonb where id = r.rid;
        v_w := v_w || v_id;$q$),
    -- проект виден в открытом ордере
    (12, 'app_private.cash_wait_row(app_private.cash_wait)', 1, $q$'purpose', w.purpose, 'comment', w.comment,$q$, $q$'purpose', w.purpose, 'project', app_private.onec_ref_name('Справочник.Проекты:' || w.project_1c), 'comment', w.comment,$q$),
    (13, 'app_private.cash_journal(jsonb)', 1, $q$        o.acc, o.comment, o.dept_1c,$q$, $q$        o.acc, app_private.onec_ref_name('Справочник.Проекты:' || coalesce((select e.project_1c from app_private.cash_op_day e where e.op_id = o.id), (select z.project_1c from app_private.cash_wait z where z.op_id = o.id and z.cancelled_at is null))) project, o.comment, o.dept_1c,$q$),

    -- водитель: ордер сайта узнаём по имени, как и ждущий; оплата поставщику через него; отчёт один-эс к ордеру, который отправил сайт
    (20, 'app_private.cash_person_ops()', 1, $q$like 'Справочник.ФизическиеЛица:%'), 'n:' || app_private.cash_wait_nm(o.counterparty_name)) person,$q$,
      $q$like 'Справочник.ФизическиеЛица:%'), (select m.person from m where o.onec_id is null and m.nm = app_private.cash_wait_nm(o.counterparty_name) limit 1), 'n:' || app_private.cash_wait_nm(o.counterparty_name)) person,$q$),
    (21, 'app_private.cash_person_ops()', 1, $q$o.kind, o.amount, false via, o.onec_id
      from$q$, $q$o.kind, o.amount, false via, coalesce(o.onec_id, (select y.uid from app_private.cash_1c y where y.op_id = o.id)) onec_id
      from$q$),
    (22, 'app_private.cash_person_ops()', 1, $q$    union all
    -- ждут один-эс$q$, $q$    union all
    select coalesce(m.person, 'n:' || app_private.cash_wait_nm(e.via_name)), e.via_name, o.id, null::bigint, o.desk_id, o.op_at, coalesce(o.onec_no, o.doc_no::text), o.direction, o.kind, o.amount, true, null
      from app_private.cash_op_day e join public.cash_ops o on o.id = e.op_id left join m on m.nm = app_private.cash_wait_nm(e.via_name)
     where e.via_name is not null and o.cancelled_at is null and exists (select 1 from ok where ok.desk_id = o.desk_id and ok.company_id is not distinct from o.company_id)
    union all
    -- ждут один-эс$q$),
    (23, 'app_private.cash_person_report(date,date,text)', 3, $q$join public.cash_ops q on q.onec_id = l.onec$q$, $q$join lateral app_private.cash_by_1c(l.onec) q on true$q$),
    (24, 'app_private.cash_person_report(date,date,text)', 1, $q$where w.id = o.wait), '')$q$, $q$where w.id = o.wait), (select coalesce(k.name, w.counterparty_name) from public.cash_ops w left join public.counterparties k on k.id = w.counterparty_id where w.id = o.op), '')$q$),

    -- день: ордера, внесённые в кассу Адоная
    (30, 'app_private.cash_day_fn(jsonb)', 1, $q$select o.direction dir, o.kind, coalesce(o.counterparty_id::text, 'n:' || o.counterparty_name) key,$q$, $q$select o.direction dir, o.kind, case when o.kind = 'accountable' then 'n:' || o.counterparty_name else coalesce(o.counterparty_id::text, 'n:' || o.counterparty_name) end key,$q$),
    (31, 'app_private.cash_day_fn(jsonb)', 1, $q$o.op_at < t1 and o.cancelled_at is null and exists$q$, $q$o.op_at < t1 and (o.cancelled_at is null or o.onec_id is null and o.bank_tx_id is null) and exists$q$),
    (32, 'app_private.cash_day_fn(jsonb)', 1, $q$'via', coalesce(x.via_name, o.onec->>'who'), 'point', coalesce(x.point, false) or$q$, $q$'cancelled_at', o.cancelled_at, 'cancelled_by_name', o.cancelled_by_name, 'via', coalesce(x.via_name, e.via_name, o.onec->>'who'), 'point', coalesce(x.point, e.point, false) or$q$),
    (33, 'app_private.cash_day_fn(jsonb)', 1, $q$from ops o left join app_private.cash_wait x on x.op_id = o.id and x.cancelled_at is null$q$, $q$from ops o left join app_private.cash_wait x on x.op_id = o.id and x.cancelled_at is null left join app_private.cash_op_day e on e.op_id = o.id$q$),
    (34, 'app_private.cash_day_fn(jsonb)', 1, $q$from (select o.onec->>'dept' dn, o.counterparty_name nm,$q$, $q$from (select coalesce(o.onec->>'dept', app_private.onec_ref_name(D || ':' || o.dept_1c)) dn, o.counterparty_name nm,$q$),
    (35, 'app_private.cash_day_fn(jsonb)', 1, $q$and coalesce(o.counterparty_name, '') <> '' and o.onec->>'dept' <> '' and exists$q$, $q$and coalesce(o.counterparty_name, '') <> '' and (o.onec->>'dept' <> '' or o.onec_id is null and o.dept_1c is not null) and exists$q$),
    -- на что точка тратила в прошлый раз: выбор подставится сам
    (36, 'app_private.cash_day_fn(jsonb)', 1, $q$        'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id,$q$, $q$        'projects', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'name', q.data->>'Наименование') order by q.data->>'Наименование') from public.onec_raw q where q.meta = 'Справочник.Проекты' and not q.removed
            and coalesce((q.data->>'ЭтоГруппа')::boolean, false) is false and coalesce((q.data->>'ПометкаУдаления')::boolean, false) is false and coalesce(nullif(q.data->>'ДатаОкончания', '')::timestamp::date, v_day) >= v_day and coalesce(q.data->>'Наименование', '') <> ''), '[]'::jsonb),
        'spent', coalesce((select jsonb_agg(jsonb_build_object('dept', q.dn, 'k', q.k, 'name', q.nm, 'key', q.key)) from (select distinct on (q.dn) q.* from (
            select coalesce(o.onec->>'dept', app_private.onec_ref_name(D || ':' || o.dept_1c)) dn, case when o.kind = 'salary' then 'salary' when coalesce(e.point, false) or coalesce(o.purpose, '') ~* '(затрат|расход|витрат)' then 'point' else 'supplier' end k, o.counterparty_name nm, coalesce(o.counterparty_id::text, 'n:' || o.counterparty_name) key, o.op_at at
              from public.cash_ops o left join app_private.cash_op_day e on e.op_id = o.id where o.desk_id = v_desk and o.direction = 'out' and (o.kind in ('salary', 'supplier') or e.point) and e.via_name is null and o.cancelled_at is null and o.op_at > t0 - interval '60 days' and o.op_at < t1 and exists (select 1 from ok where ok.desk_id = o.desk_id and ok.company_id is not distinct from o.company_id)
            union all select app_private.onec_ref_name(D || ':' || z.dept_1c), case when z.kind = 'salary' then 'salary' when z.point then 'point' else 'supplier' end, z.counterparty_name, coalesce(z.counterparty_id::text, 'n:' || z.counterparty_name), z.op_at
              from app_private.cash_wait z where z.desk_id = v_desk and z.direction = 'out' and (z.kind in ('salary', 'supplier') or z.point) and z.via_name is null and z.cancelled_at is null and z.op_at < t1 and exists (select 1 from ok where ok.desk_id = z.desk_id and ok.company_id is not distinct from z.company_id)) q
            where q.dn like 'тт %' order by q.dn, q.at desc) q), '[]'::jsonb),
        'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id,$q$),
    (37, 'app_private.cash_day_fn(jsonb)', 1, $q$'items', app_private.cash_1c_options('item'))$q$, $q$'item', app_private.cash_item_default(nullif(p->>'cp', '')::bigint, p->>'kind', app_private.cash_1c_contract(nullif(p->>'cp', '')::bigint, p->>'kind', q.org)), 'items', app_private.cash_1c_options('item'))$q$)
    ,(38, 'app_private.cash_day_fn(jsonb)', 1, $q$'left', coalesce(pp.left_, 0), 'open',$q$, $q$'dept', y.dept, 'dept_name', app_private.onec_ref_name('Справочник.Подразделения:' || y.dept), 'left', coalesce(pp.left_, 0), 'open',$q$),
    (39, 'app_private.cash_day_fn(jsonb)', 1, $q$q order by q.pk, q.id) d on d.pk = pp.person) u(z)), '[]'::jsonb),$q$, $q$q order by q.pk, q.id) d on d.pk = pp.person
              left join lateral (select l.dept from last l where l.side = 'adv' and app_private.cash_wait_nm(substr(l.key, 3)) = app_private.cash_wait_nm(coalesce(pp.name, d.name)) limit 1) y on true) u(z)), '[]'::jsonb),$q$)
  ) v(n, f, cnt, a, b) order by n desc
  loop
    d := pg_get_functiondef(z.f::regprocedure); n := (length(d) - length(replace(d, z.b, ''))) / length(z.b);
    if n = 0 then continue; end if;
    if n <> z.cnt then raise exception 'cash_table откат: место % в % найдено % раз, ждали %', z.n, z.f, n, z.cnt; end if;
    execute replace(d, z.b, z.a);
  end loop;
end $do$;
create or replace function app_private.cash_1c_contract(p_cp bigint, p_kind text, p_org text) returns text language sql stable security definer set search_path to '' as $f$
  with c as (select c.code_1c, c.kind from public.onec_contracts c join public.onec_partners p on p.code_1c = c.partner_1c
              where p.counterparty_id = p_cp and not p.deleted and not c.deleted and (p_org is null or c.org_1c = p_org))
  select coalesce(
    (select c.code_1c from public.cash_ops q join c on c.code_1c = coalesce(q.contract_1c, q.onec->'pays'->0->>'contract')
      where q.counterparty_id = p_cp and q.kind = p_kind and q.cancelled_at is null order by q.op_at desc, q.id desc limit 1),
    (select min(code_1c) from c where p_kind like 'loan%' or c.kind ilike case when p_kind in ('supplier', 'supplier_return') then '%поставщик%' else '%покупател%' end having count(*) = 1)) $f$;
drop trigger if exists touch_1c on app_private.cash_op_day;
drop function if exists app_private.cash_op_day_trg();
drop function if exists app_private.cash_item_default(bigint, text, text);
drop function if exists app_private.cash_shop_1c(text);
drop function if exists app_private.cash_person_cp(text);
drop function if exists app_private.cash_by_1c(text);
drop function if exists app_private.cash_costs_guard();
drop function if exists app_private.cash_project_ok(text);
notify pgrst, 'reload schema';
