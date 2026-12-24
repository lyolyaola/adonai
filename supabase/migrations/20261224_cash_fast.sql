-- CASH-FAST-001 (24.12.2026). Касса: ввод приходов и расходов прямо в строках журнала.
-- Черновики строк лежат отдельно (app_private.cash_draft): в остатки, кассовую книгу и проводки они не входят.
-- «Провести» создаёт обычный ПКО/РКО через app_private.cash_op_save_gl: те же права, проверки, номера, проводки и журнал регистрации.
-- Ключ повтора — id строки: повторное нажатие, вторая вкладка или обрыв связи второй ордер не создадут.
-- Касса, которая на эту дату ведётся в один-эс, строками не проводится: документ придёт оттуда, и вышло бы два одинаковых.
-- Откат: supabase/ops/cash_fast/rollback.sql
do $$ begin
  if to_regprocedure('app_private.cash_op_save_gl(jsonb)') is null or to_regprocedure('app_private.desk_ledger(uuid,date)') is null
     or to_regprocedure('app_private.acc_edit(text)') is null then
    raise exception 'cash_fast: сначала миграции прав и 20261223_fleet_cash'; end if;
end $$;

create table if not exists app_private.cash_draft (
  id uuid primary key,                       -- выдаёт браузер; он же ключ повтора
  user_id uuid not null,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  dropped_at timestamptz,                    -- человек удалил строку; второй раз она не проведётся
  op_id bigint references public.cash_ops(id),
  posted_at timestamptz
);
create index if not exists cash_draft_mine on app_private.cash_draft (user_id, created_at) where op_id is null and dropped_at is null;
alter table app_private.cash_draft enable row level security;
revoke all on app_private.cash_draft from public, anon, authenticated;
comment on table app_private.cash_draft is 'Строки кассы, которые ещё не проведены (у каждого свои), и ключ повтора: op_id — ордер, сделанный из строки.';

-- Подразделение у ордера, внесённого на сайте (код справочника один-эс). У ордеров из один-эс оно, как и раньше, в onec->>'dept'.
alter table public.cash_ops add column if not exists dept_1c text;

do $do$
declare d text := pg_get_functiondef('app_private.cash_journal(jsonb)'::regprocedure); a text := $q$o.onec->>'dept' onec_dept$q$; b text := $q$'totals', (select json_build_object($q$;
begin
  if position('o.dept_1c' in d) > 0 then return; end if;
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 or (length(d) - length(replace(d, b, ''))) / length(b) <> 1 then
    raise exception 'cash_fast: cash_journal изменилась, место для подразделения и остатка дня не найдено'; end if;
  d := replace(d, a, $q$coalesce(o.onec->>'dept', case when o.dept_1c is not null then app_private.onec_ref_name('Справочник.Подразделения:' || o.dept_1c) end) onec_dept$q$);
  -- остаток на конец каждого дня (Оля, 24.12.2026). Он по кассам целиком, поэтому при отборе по контрагенту, виду, организации и т. п. пуст
  execute replace(d, b, $days$'days', case when v_from is null and v_to is null then null else (select json_agg(json_build_object('d', g.d, 'in', g.i, 'out', g.o, 'mi', g.mi, 'mo', g.mo, 'end', case
          when v_co is not null or v_cp <> '' or v_dir is not null or v_q <> '' or v_kind is not null or v_point is not null or v_head is not null or v_acc is not null or v_amin is not null or v_amax is not null
            or v_who <> '' or cardinality(v_kinds) + cardinality(v_cos) + cardinality(v_whos) + cardinality(v_items) > 0 or e.cur > 1 then null else v_open + e.s end) order by g.d desc)
        from (select (f.op_at at time zone 'Europe/Kyiv')::date d, coalesce(sum(f.amount) filter (where f.direction = 'in' and not f.internal and f.cancelled_at is null), 0) i,
                coalesce(sum(f.amount) filter (where f.direction = 'out' and not f.internal and f.cancelled_at is null), 0) o,
                coalesce(sum(f.amount) filter (where f.direction = 'in' and f.internal and f.cancelled_at is null), 0) mi, coalesce(sum(f.amount) filter (where f.direction = 'out' and f.internal and f.cancelled_at is null), 0) mo from f group by 1) g
        join (select h.d, sum(sum(h.v)) over (order by h.d) s, (select count(distinct k5.currency) from public.cash_desks k5 where ((v_desk is null and app_private.desk_ok(k5.id)) or k5.id = v_desk) and (cardinality(v_desks) = 0 or k5.id = any(v_desks))) cur
                from (select (y.op_at at time zone 'Europe/Kyiv')::date d, case when y.cancelled_at is not null then 0 when y.direction = 'in' then y.amount else -y.amount end v from public.cash_ops y
                       where y.desk_id in (select k6.id from public.cash_desks k6 where ((v_desk is null and app_private.desk_ok(k6.id)) or k6.id = v_desk) and (cardinality(v_desks) = 0 or k6.id = any(v_desks)))
                         and (t_from is null or y.op_at >= t_from) and (t_to is null or y.op_at < t_to)) h group by h.d) e on e.d = g.d) end,
      $days$ || b);
end $do$;

-- только известные поля и разумная длина: остальное, что прислал браузер, не хранится
create or replace function app_private.cash_draft_clean(p jsonb) returns jsonb language sql immutable set search_path to '' as $f$
  select coalesce(jsonb_object_agg(e.key, case when jsonb_typeof(e.value) = 'string' then to_jsonb(left(e.value #>> '{}', 500)) else e.value end), '{}'::jsonb)
  from jsonb_each(case when jsonb_typeof(p) = 'object' then p else '{}'::jsonb end) e
  where (e.key in ('dt', 'desk', 'kind', 'co', 'dept', 'purp', 'cpn') and jsonb_typeof(e.value) = 'string')
     or (e.key in ('in', 'out', 'cp', 'item') and jsonb_typeof(e.value) in ('number', 'string'))
     or (e.key in ('b', 'okorg') and jsonb_typeof(e.value) in ('number', 'boolean'))
     or (e.key = 'auto' and jsonb_typeof(e.value) = 'object' and length(e.value::text) < 400) $f$;

create or replace function app_private.cash_fast_fn(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare
  D constant text := 'Справочник.Подразделения';
  uid uuid := auth.uid(); act text := p->>'action'; td date := (now() at time zone 'Europe/Kyiv')::date;
  r record; x jsonb; dr app_private.cash_draft; o public.cash_ops; res jsonb := '[]'; low jsonb := '[]'; bal jsonb := '{}';
  v_in numeric; v_out numeric; v_amt numeric; v_dir text; v_desk uuid; v_dt date; v_cp bigint; v_co uuid; v_err text; v_det text; v_b numeric; v_id bigint; n int;
begin
  if uid is null or not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;

  if act = 'refs' then
    return jsonb_build_object(
      'depts', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'name', q.data->>'Наименование') order by q.data->>'Наименование') from public.onec_raw q
         where q.meta = D and not q.removed and not coalesce((q.data->>'ПометкаУдаления')::boolean, false) and coalesce((q.data->>'ЭтоГруппа')::boolean, false) is false and coalesce(q.data->>'Наименование', '') <> ''), '[]'::jsonb),
      'desks', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'ledger', app_private.desk_ledger(k.id, td), 'from', (select m.till_date from app_private.onec_cash_desks m where m.desk_id = k.id)))
         from public.cash_desks k where k.active and app_private.desk_ok(k.id)), '[]'::jsonb),
      'rows', coalesce((select jsonb_agg(jsonb_build_object('id', z.id, 'data', z.data || case when c.id is not null then jsonb_build_object('cpn', c.name) else '{}'::jsonb end) order by z.created_at, z.id)
         from app_private.cash_draft z left join public.counterparties c on c.id::text = z.data->>'cp'
         where z.user_id = uid and z.op_id is null and z.dropped_at is null), '[]'::jsonb));
  end if;

  -- что подставить по контрагенту: последний его ордер в эту сторону, который человеку и так виден в журнале
  if act = 'hint' then
    v_cp := (p->>'cp')::bigint;
    return (select jsonb_object_agg(s.dir, coalesce((select jsonb_strip_nulls(jsonb_build_object('kind', q.kind,
          'item', coalesce(q.item_id, (select i.id from public.expense_items i where i.name_ru = q.onec->>'item' order by i.id limit 1)),
          'dept', coalesce(q.dept_1c, (select w.id from public.onec_raw w where w.meta = D and not w.removed and w.data->>'Наименование' = q.onec->>'dept' order by w.id limit 1)),
          -- назначение берём только из ордеров сайта: в документах один-эс там номера старых накладных
          'purp', case when q.onec_id is null then nullif(q.purpose, '') end))
        from public.cash_ops q where q.counterparty_id = v_cp and q.direction = s.dir and q.cancelled_at is null
          and q.kind not in ('from_bank', 'to_bank', 'from_desk', 'to_desk') and app_private.cash_ok(q.desk_id, q.company_id)
        order by q.op_at desc, q.id desc limit 1), '{}'::jsonb)) from (values ('in'), ('out')) s(dir));
  end if;

  if not app_private.acc_edit('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;

  if act = 'drop' then
    update app_private.cash_draft set dropped_at = now(), data = '{}'::jsonb where id = (p->>'id')::uuid and user_id = uid and op_id is null;
    if not found then insert into app_private.cash_draft (id, user_id, dropped_at) values ((p->>'id')::uuid, uid, now()) on conflict (id) do nothing; end if;
    return jsonb_build_object('ok', true);
  end if;

  if act is distinct from 'save' and act is distinct from 'post' then raise exception using errcode = '22023', message = 'unknown_action'; end if;
  if jsonb_typeof(p->'rows') is distinct from 'array' or jsonb_array_length(p->'rows') > 100 then raise exception using errcode = '22023', message = 'bad_lines'; end if;
  if act = 'save' and (select count(*) from app_private.cash_draft where user_id = uid and op_id is null and dropped_at is null) > 300 then
    raise exception using errcode = '22023', message = 'too_many_drafts'; end if;

  -- по порядку id: две вкладки с одними строками не ждут друг друга по кругу
  for x in select e from jsonb_array_elements(p->'rows') e order by e->>'id' loop
    insert into app_private.cash_draft (id, user_id, data) values ((x->>'id')::uuid, uid, app_private.cash_draft_clean(x->'data'))
      on conflict (id) do update set data = excluded.data, updated_at = now()
      where app_private.cash_draft.user_id = uid and app_private.cash_draft.op_id is null and app_private.cash_draft.dropped_at is null;
  end loop;
  if act = 'save' then
    return jsonb_build_object('posted', coalesce((select jsonb_agg(z.id) from app_private.cash_draft z where z.user_id = uid and z.op_id is not null
      and z.id in (select (e->>'id')::uuid from jsonb_array_elements(p->'rows') e)), '[]'::jsonb));
  end if;

  perform 1 from app_private.cash_draft z where z.user_id = uid and z.id in (select (e->>'id')::uuid from jsonb_array_elements(p->'rows') e) order by z.id for update;

  -- управленческий остаток может уйти в минус, но только после явного «да»: сначала считаем все строки по порядку, ничего не проводя
  if not coalesce((p->>'force')::boolean, false) then
    for r in select z.* from jsonb_array_elements(p->'rows') with ordinality e(v, i) join app_private.cash_draft z on z.id = (e.v->>'id')::uuid and z.user_id = uid
             where z.op_id is null and z.dropped_at is null order by e.i loop
      begin
        v_desk := nullif(r.data->>'desk', '')::uuid; v_in := coalesce(nullif(r.data->>'in', '')::numeric, 0); v_out := coalesce(nullif(r.data->>'out', '')::numeric, 0);
      exception when others then continue; end;
      if v_desk is null or not app_private.desk_ok(v_desk) or app_private.desk_ledger(v_desk, td) = '1c' then continue; end if;
      if not bal ? v_desk::text then bal := bal || jsonb_build_object(v_desk::text, app_private.cash_balance(v_desk)); end if;
      v_b := (bal->>v_desk::text)::numeric;
      if v_out > 0 and v_b - v_out < -0.004 then
        low := low || jsonb_build_object('id', r.id, 'desk', (select k.name from public.cash_desks k where k.id = v_desk), 'have', v_b, 'sum', v_out, 'short', v_out - v_b); end if;
      bal := bal || jsonb_build_object(v_desk::text, v_b + v_in - v_out);
    end loop;
    if low <> '[]' then return jsonb_build_object('low', low, 'rows', '[]'::jsonb); end if;
  end if;

  for r in select (e.v->>'id')::uuid rid, e.i from jsonb_array_elements(p->'rows') with ordinality e(v, i) order by e.i loop
    select * into dr from app_private.cash_draft where id = r.rid;
    if dr.user_id is distinct from uid then res := res || jsonb_build_object('id', r.rid, 'err', 'not_allowed'); continue; end if;
    if dr.op_id is not null then
      select * into o from public.cash_ops where id = dr.op_id;
      res := res || jsonb_build_object('id', r.rid, 'op', o.id, 'dir', o.direction, 'no', o.doc_no, 'again', true); continue; end if;
    if dr.dropped_at is not null then res := res || jsonb_build_object('id', r.rid, 'err', 'draft_gone'); continue; end if;
    v_err := null; v_det := null;
    begin
      x := dr.data;
      v_in := coalesce(nullif(x->>'in', '')::numeric, 0); v_out := coalesce(nullif(x->>'out', '')::numeric, 0);
      if (v_in > 0) = (v_out > 0) or v_in < 0 or v_out < 0 then raise exception using errcode = '22023', message = 'bad_amount'; end if;
      v_dir := case when v_in > 0 then 'in' else 'out' end; v_amt := greatest(v_in, v_out);
      v_desk := nullif(x->>'desk', '')::uuid; v_dt := nullif(x->>'dt', '')::date; v_cp := nullif(x->>'cp', '')::bigint; v_co := nullif(nullif(x->>'co', ''), 'none')::uuid;
      if v_desk is null then raise exception using errcode = '22023', message = 'bad_desk'; end if;
      if v_dt is null or v_dt > td then raise exception using errcode = '22023', message = 'bad_time'; end if;
      if nullif(x->>'kind', '') is null then raise exception using errcode = '22023', message = 'bad_kind'; end if;
      if x->>'kind' in ('from_bank', 'to_bank', 'from_desk', 'to_desk') then raise exception using errcode = '22023', message = 'use_form'; end if;
      if v_cp is null and x->>'kind' <> 'retail' then raise exception using errcode = '22023', message = 'need_cp'; end if;
      if not app_private.desk_ok(v_desk) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
      if app_private.desk_ledger(v_desk, v_dt) = '1c' then raise exception using errcode = '22023', message = 'desk_1c'; end if;
      if coalesce(x->>'b', '0') in ('1', 'true') then
        if v_co is null then raise exception using errcode = '22023', message = 'need_company'; end if;
        v_det := app_private.op_bux_block(v_desk, v_co); if v_det is not null then raise exception using errcode = '22023', message = v_det; end if;
      end if;
      if nullif(x->>'dept', '') is not null and not exists (select 1 from public.onec_raw q where q.meta = D and q.id = x->>'dept' and not q.removed) then
        raise exception using errcode = '22023', message = 'bad_dept'; end if;
      v_id := app_private.cash_op_save_gl(jsonb_build_object('desk_id', v_desk, 'direction', v_dir, 'kind', x->>'kind', 'amount', v_amt,
        'op_at', case when v_dt = td then now() else (v_dt + (now() at time zone 'Europe/Kyiv')::time) at time zone 'Europe/Kyiv' end,
        'counterparty_id', v_cp, 'company_id', v_co, 'purpose', coalesce(x->>'purp', ''), 'item', x->>'item',
        'acc', case when coalesce(x->>'b', '0') in ('1', 'true') then 'both' else 'mgmt' end));
      if nullif(x->>'dept', '') is not null then update public.cash_ops set dept_1c = x->>'dept' where id = v_id; end if;
      update app_private.cash_draft set op_id = v_id, posted_at = now(), data = '{}'::jsonb where id = r.rid;
      select * into o from public.cash_ops where id = v_id;
      res := res || jsonb_build_object('id', r.rid, 'op', o.id, 'dir', o.direction, 'no', o.doc_no);
    exception
      when sqlstate '22023' or sqlstate '42501' or sqlstate 'P0001' then
        get stacked diagnostics v_err = message_text, v_det = pg_exception_detail;
        res := res || jsonb_strip_nulls(jsonb_build_object('id', r.rid, 'err', v_err, 'detail', nullif(v_det, '')));
      when invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow or invalid_datetime_format then
        res := res || jsonb_build_object('id', r.rid, 'err', 'bad_row');
    end;
  end loop;
  return jsonb_build_object('rows', res);
end $f$;
revoke all on function app_private.cash_fast_fn(jsonb), app_private.cash_draft_clean(jsonb) from public, anon;
grant execute on function app_private.cash_fast_fn(jsonb) to authenticated;

create or replace function public.cash_fast(p jsonb) returns jsonb
language sql set search_path to '' as $f$ select app_private.out_mask(app_private.cash_fast_fn(p)) $f$;
revoke all on function public.cash_fast(jsonb) from public, anon;
grant execute on function public.cash_fast(jsonb) to authenticated;
notify pgrst, 'reload schema';
