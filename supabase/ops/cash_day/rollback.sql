-- Откат 20261229_cash_day.sql: сначала сайт назад, потом этот файл. Таблицы и столбцы с внесёнными данными остаются.
do $do$
declare z record; d text;
begin
  for z in select * from (values
    (1, 'app_private.cash_wait_add(uuid,jsonb)', $q$  v_no bigint[] :=$q$, $q$  v_via text := nullif(btrim(coalesce(p->>'via', '')), ''); v_point boolean := coalesce(p->>'point', '') in ('1', 'true');
  v_ct text := nullif(p->>'contract_1c', ''); v_it1 text := nullif(p->>'item_1c', '');
  v_no bigint[] :=$q$),
    (2, 'app_private.cash_wait_add(uuid,jsonb)', $q$  if length(v_pur) > 500 or$q$, $q$  if v_point and (v_dir <> 'out' or v_kind <> 'other_out' or v_dept is null or v_cp is not null or v_nm is not null) then raise exception using errcode = '22023', message = 'bad_point'; end if;
  if length(v_pur) > 500 or length(coalesce(v_via, '')) > 200 or$q$),
    (3, 'app_private.cash_wait_add(uuid,jsonb)', $q$elsif v_nm is null and v_kind <> 'retail' then$q$, $q$elsif v_nm is null and v_kind <> 'retail' and not v_point then$q$),
    (4, 'app_private.cash_wait_add(uuid,jsonb)', $q$  insert into app_private.cash_wait ($q$, $q$  -- договор и статья, как в один-эс: выбранные человеком, а если он не выбирал, то договор по умолчанию и его статья
  if v_cp is not null and exists (select 1 from app_private.cash_1c_kind(v_kind) k where k.who = 'contract') then
    if v_ct is not null and not exists (select 1 from public.onec_contracts c join public.onec_partners t on t.code_1c = c.partner_1c where c.code_1c = v_ct and t.counterparty_id = v_cp and not c.deleted) then raise exception using errcode = '22023', message = 'bad_contract'; end if;
    if v_ct is null and not (p ? 'contract_1c') then v_ct := app_private.cash_1c_contract(v_cp, v_kind, app_private.cash_1c_org(v_desk, v_co)); end if;
    if v_it1 is not null and not app_private.cash_item_1c_ok(v_it1) then raise exception using errcode = '22023', message = 'bad_item'; end if;
    if v_it1 is null and not (p ? 'item_1c') and v_item is null and v_ct is not null then v_it1 := app_private.cash_contract_info(v_ct)->>'item'; end if;
  else v_ct := null; v_it1 := null; end if;
  insert into app_private.cash_wait (via_name, point, contract_1c, item_1c, $q$),
    (5, 'app_private.cash_wait_add(uuid,jsonb)', $q$  values (p_key, v_desk,$q$, $q$  values (v_via, v_point, v_ct, v_it1, p_key, v_desk,$q$),
    (6, 'app_private.cash_fast_fn(jsonb)', $q$if v_cp is null and x->>'kind' <> 'retail' and v_nm is null then$q$, $q$if v_cp is null and x->>'kind' <> 'retail' and v_nm is null and coalesce(x->>'pt', '') not in ('1', 'true') then$q$),
    (7, 'app_private.cash_fast_fn(jsonb)', $q$'src', x->>'src'));$q$, $q$'src', x->>'src', 'via', x->>'via', 'point', x->>'pt'));$q$),
    (8, 'app_private.cash_draft_clean(jsonb)', $q$'cmt', 'cpn')$q$, $q$'cmt', 'cpn', 'via')$q$),
    (9, 'app_private.cash_draft_clean(jsonb)', $q$('b', 'okorg')$q$, $q$('b', 'okorg', 'pt')$q$),
    (10, 'app_private.cash_wait_fn(jsonb)', $q$  if act = 'cancel' then$q$, $q$  if act = 'sign' then
    if w.cancelled_at is not null then raise exception using errcode = '22023', message = 'cancelled'; end if;
    if w.op_id is not null then raise exception using errcode = '22023', message = 'wait_paired'; end if;
    if coalesce(p->>'role', '') not in ('party', 'cashier') then raise exception using errcode = '22023', message = 'bad_role'; end if;
    if coalesce(p->>'image', '') !~ '^data:image/png;base64,[A-Za-z0-9+/=]+$' or length(p->>'image') > 300000 then raise exception using errcode = '22023', message = 'bad_image'; end if;
    update app_private.cash_wait_signs set voided_at = now() where wait_id = w.id and role = p->>'role' and voided_at is null;
    insert into app_private.cash_wait_signs (wait_id, role, image, signed_by_name) values (w.id, p->>'role', p->>'image', app_private.my_name());
    return jsonb_build_object('ok', true, 'at', now(), 'by', app_private.my_name());
  end if;
  if act = 'cancel' and w.cancelled_at is null and exists (select 1 from app_private.cash_person_costs c where c.wait_id = w.id and c.cancelled_at is null) then
    raise exception using errcode = '22023', message = 'wait_costs'; end if;

  if act = 'cancel' then$q$),
    (11, 'app_private.cash_wait_fn(jsonb)', $q$    return app_private.cash_wait_row(w) || jsonb_build_object('cands',$q$, $q$    return app_private.cash_wait_row(w) || jsonb_build_object('sign_images', (select jsonb_agg(jsonb_build_object('role', z.role, 'image', z.image)) from app_private.cash_wait_signs z where z.wait_id = w.id and z.voided_at is null), 'cands',$q$),
    (12, 'app_private.audit_row_ok(text,jsonb)', $q$('cash_ops', 'cash_wait', 'cash_counts',$q$, $q$('cash_ops', 'cash_wait', 'cash_person_costs', 'cash_counts',$q$)) v(n, f, a, b) order by n desc
  loop
    d := pg_get_functiondef(z.f::regprocedure);
    if position(z.b in d) > 0 then execute replace(d, z.b, z.a); end if;
  end loop;
end $do$;
drop trigger if exists sign_move on app_private.cash_wait;
drop function if exists public.cash_day(jsonb);
drop function if exists app_private.cash_day_fn(jsonb);
drop function if exists app_private.cash_person_report(date, date, text);
drop function if exists app_private.cash_person_ops();
drop function if exists app_private.cash_person_key(text);
drop function if exists app_private.cash_person_map();
drop function if exists app_private.cash_ok_set();
drop index if exists public.cash_ops_advances;
drop function if exists app_private.cash_wait_sign_move();
create or replace function app_private.cash_wait_who(w app_private.cash_wait, o public.cash_ops) returns boolean language sql stable set search_path to '' as $$
  select coalesce(case when w.counterparty_id is not null and (o.counterparty_id is not null or nullif(o.own_1c->'who'->>'id', '') is not null)
      then w.counterparty_id = o.counterparty_id or w.counterparty_id::text = o.own_1c->'who'->>'id'
    else app_private.cash_wait_nm(w.counterparty_name) <> ''
      and app_private.cash_wait_nm(w.counterparty_name) in (app_private.cash_wait_nm(o.counterparty_name), app_private.cash_wait_nm(o.own_1c->'who'->>'name')) end, false) $$;
create or replace function app_private.cash_wait_row(w app_private.cash_wait) returns jsonb language sql stable set search_path to '' as $$
  select jsonb_build_object('wait', w.id, 'op_at', w.op_at, 'direction', w.direction, 'kind', w.kind, 'amount', w.amount, 'desk_id', w.desk_id,
    'desk_name', (select k.name from public.cash_desks k where k.id = w.desk_id), 'counterparty_id', w.counterparty_id,
    'counterparty', coalesce((select c.name from public.counterparties c where c.id = w.counterparty_id), w.counterparty_name),
    'company_id', w.company_id, 'company', (select b.name from public.bank_companies b where b.id = w.company_id),
    'item_id', w.item_id, 'item_name', (select i.name_ru from public.expense_items i where i.id = w.item_id),
    'dept_1c', w.dept_1c, 'onec_dept', case when w.dept_1c is not null then app_private.onec_ref_name('Справочник.Подразделения:' || w.dept_1c) end,
    'purpose', w.purpose, 'comment', w.comment, 'entered_at', w.entered_at, 'entered_by_name', w.entered_by_name,
    'cancelled_at', w.cancelled_at, 'cancelled_by_name', w.cancelled_by_name, 'lost', w.lost, 'op', w.op_id, 'matched_at', w.matched_at, 'matched_by', w.matched_by_name) $$;
notify pgrst, 'reload schema';
