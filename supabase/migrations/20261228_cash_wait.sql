-- Касса: ордера из двух мест (Оля, 27.12.2026: «чтобы они друг дружку находили и сливались воедино, если находятся дубли», на план «Да, делаем»).
-- Пока касса ведётся в один-эс, ордер, внесённый на сайте, ложится в отдельную таблицу app_private.cash_wait и «ждёт один-эс».
-- В public.cash_ops он не попадает, поэтому его нет ни в остатке, ни в долгах, книге, отчётах, лимитах и проводках: считать дважды нечего.
-- Пришёл из один-эс ордер той же кассы, того же дня (Киев), той же стороны, с тем же контрагентом и той же суммой — пара, строка одна, деньги один раз.
-- Похожих несколько — сайт сам не выбирает, спрашивает человека. Ордера самого один-эс между собой не сливаются никогда.
-- В один-эс ничего не пишется. Повтор безопасен. Откат: supabase/ops/cash_wait/rollback.sql (таблица с данными остаётся).

create table if not exists app_private.cash_wait (
  id bigint generated always as identity primary key,
  draft_id uuid unique,                                     -- ключ строки или формы: повтор второго ордера не создаёт
  desk_id uuid not null references public.cash_desks(id),
  op_at timestamptz not null,
  direction text not null check (direction in ('in', 'out')),
  kind text not null,
  amount numeric not null check (amount > 0),
  counterparty_id bigint references public.counterparties(id),
  counterparty_name text,
  company_id uuid references public.bank_companies(id),
  item_id smallint references public.expense_items(id),
  dept_1c text,
  purpose text not null default '',
  comment text not null default '',
  entered_at timestamptz not null default now(),
  entered_by uuid,
  entered_by_name text,
  cancelled_at timestamptz,
  cancelled_by_name text,
  op_id bigint references public.cash_ops(id),              -- его пара из один-эс
  matched_at timestamptz,
  matched_by_name text,                                     -- пусто: нашёл сайт
  no_ops bigint[] not null default '{}',                    -- «это не он»
  hold boolean not null default false,                      -- пару разъединили: дальше только по слову человека
  lost jsonb,                                               -- пара была и пропала: документ в один-эс исправили или удалили
  updated_at timestamptz
);
create unique index if not exists cash_wait_op on app_private.cash_wait (op_id) where op_id is not null and cancelled_at is null;
create index if not exists cash_wait_open on app_private.cash_wait (desk_id, op_at) where op_id is null and cancelled_at is null;
create index if not exists cash_wait_at on app_private.cash_wait (op_at);
alter table app_private.cash_wait enable row level security;
revoke all on app_private.cash_wait from public, anon, authenticated;
drop trigger if exists audit_row on app_private.cash_wait;
create trigger audit_row after insert or update on app_private.cash_wait for each row execute function app_private.audit_row('cash');
drop trigger if exists no_delete on app_private.cash_wait;
create trigger no_delete before delete on app_private.cash_wait for each row execute function app_private.no_delete();
drop trigger if exists director_ro on app_private.cash_wait;
create trigger director_ro after insert or update on app_private.cash_wait for each statement execute function app_private.director_ro();

create or replace function app_private.cash_wait_nm(t text) returns text language sql immutable set search_path to '' as $$
  select lower(regexp_replace(btrim(coalesce(t, '')), '\s+', ' ', 'g')) $$;

-- тот же контрагент: по карточке, а где карточки нет (магазины и люди из один-эс) — по названию. Своя правка поверх один-эс не мешает
create or replace function app_private.cash_wait_who(w app_private.cash_wait, o public.cash_ops) returns boolean language sql stable set search_path to '' as $$
  select coalesce(case when w.counterparty_id is not null and (o.counterparty_id is not null or nullif(o.own_1c->'who'->>'id', '') is not null)
      then w.counterparty_id = o.counterparty_id or w.counterparty_id::text = o.own_1c->'who'->>'id'
    else app_private.cash_wait_nm(w.counterparty_name) <> ''
      and app_private.cash_wait_nm(w.counterparty_name) in (app_private.cash_wait_nm(o.counterparty_name), app_private.cash_wait_nm(o.own_1c->'who'->>'name')) end, false) $$;

-- на что в один-эс похож ордер сайта: exact — совпало всё, иначе отличается день (до трёх) или контрагент
create or replace function app_private.cash_wait_cands(w app_private.cash_wait) returns table (op bigint, exact boolean) language sql stable set search_path to '' as $$
  select o.id, o.amount = w.amount and app_private.kyiv_day(o.op_at) = app_private.kyiv_day(w.op_at) and app_private.cash_wait_who(w, o)
    from public.cash_ops o
   where o.desk_id = w.desk_id and o.op_at >= w.op_at - interval '4 days' and o.op_at < w.op_at + interval '4 days'
     and abs(app_private.kyiv_day(o.op_at) - app_private.kyiv_day(w.op_at)) <= 3
     and o.direction = w.direction and o.onec_id is not null and o.cancelled_at is null and not app_private.cash_kind_internal(o.kind)
     and (o.amount = w.amount or o.id::text = w.lost->>'op') and not (o.id = any(w.no_ops))
     and not exists (select 1 from app_private.cash_wait z where z.op_id = o.id and z.cancelled_at is null and z.id <> w.id) $$;

-- разобрать всё, что ждёт: снять пары, которые разошлись, и найти новые. Возвращает, сколько пар нашлось
create or replace function app_private.cash_wait_check() returns integer language plpgsql security definer set search_path to '' as $$
declare r record; n int := 0;
begin
  if not exists (select 1 from app_private.cash_wait) then return 0; end if;
  perform pg_advisory_xact_lock(hashtext('app_private.cash_wait'));
  update app_private.cash_wait w set op_id = null, matched_at = null, matched_by_name = null, updated_at = now(),
      lost = jsonb_build_object('op', o.id, 'no', o.onec_no, 'at', now(), 'why', case when o.cancelled_at is not null then 'gone' else 'changed' end)
    from public.cash_ops o
   where w.op_id = o.id and w.cancelled_at is null
     and (o.cancelled_at is not null or o.onec_id is null or o.desk_id <> w.desk_id or o.direction <> w.direction or o.amount <> w.amount
       or abs(app_private.kyiv_day(o.op_at) - app_private.kyiv_day(w.op_at)) > 3
       or w.matched_by_name is null and (app_private.kyiv_day(o.op_at) <> app_private.kyiv_day(w.op_at) or not app_private.cash_wait_who(w, o)));
  for r in
    with c as materialized (select w.id, w.hold, x.op from app_private.cash_wait w cross join lateral app_private.cash_wait_cands(w) x
        where w.op_id is null and w.cancelled_at is null and x.exact)
    select c.id, min(c.op) op from c group by c.id, c.hold
    having count(*) = 1 and not c.hold and (select count(*) from c c2 where c2.op = min(c.op)) = 1
  loop
    update app_private.cash_wait set op_id = r.op, matched_at = now(), matched_by_name = null, lost = null, updated_at = now() where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- записать ордер в ожидание. Проверки те же, что у обычного ордера; деньги, долги и книгу не трогает
create or replace function app_private.cash_wait_add(p_key uuid, p jsonb) returns bigint language plpgsql security definer set search_path to '' as $$
declare v_id bigint; v_desk uuid := nullif(p->>'desk_id', '')::uuid; v_at timestamptz := coalesce(nullif(p->>'op_at', '')::timestamptz, now());
  v_dir text := p->>'direction'; v_kind text := nullif(p->>'kind', ''); v_amt numeric := round(nullif(p->>'amount', '')::numeric, 2);
  v_cp bigint := nullif(p->>'counterparty_id', '')::bigint; v_nm text := nullif(btrim(coalesce(p->>'counterparty_name', '')), '');
  v_co uuid := nullif(nullif(p->>'company_id', ''), 'none')::uuid; v_pur text := btrim(coalesce(p->>'purpose', '')); v_cmt text := btrim(coalesce(p->>'comment', ''));
  v_item smallint := nullif(p->>'item', '')::smallint; v_dept text := nullif(p->>'dept', '');
  v_no bigint[] := case when nullif(p->>'src', '') is null then '{}' else array[(p->>'src')::bigint] end;  -- копия ордера — это другой ордер, со своим образцом она не сливается
begin
  if not app_private.acc_edit('cash.journal') or not app_private.desk_ok(v_desk) or v_co is not null and not app_private.co_ok(v_co) then
    raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if p_key is not null then select id into v_id from app_private.cash_wait where draft_id = p_key and entered_by = auth.uid(); if found then return v_id; end if; end if;
  if v_desk is null or not exists (select 1 from public.cash_desks where id = v_desk and active) then raise exception using errcode = '22023', message = 'bad_desk'; end if;
  if app_private.desk_ledger(v_desk, app_private.kyiv_day(v_at)) <> '1c' then raise exception using errcode = '22023', message = 'desk_adonai'; end if;
  if v_kind in ('from_bank', 'to_bank', 'from_desk', 'to_desk') then raise exception using errcode = '22023', message = 'wait_move'; end if;
  if v_dir is null or not ((v_dir = 'in' and v_kind in ('buyer','retail','accountable_return','supplier_return','loan_in','loan_return','other_in'))
       or (v_dir = 'out' and v_kind in ('supplier','buyer_refund','accountable','salary','loan_out','other_out'))) or v_kind is null then
    raise exception using errcode = '22023', message = 'bad_kind'; end if;
  if v_amt is null or v_amt <= 0 or v_amt >= 1e12 then raise exception using errcode = '22023', message = 'bad_amount'; end if;
  if app_private.kyiv_day(v_at) > app_private.kyiv_day(now()) or v_at < '2020-01-01' then raise exception using errcode = '22023', message = 'bad_time'; end if;
  if length(v_pur) > 500 or length(v_cmt) > 500 or length(coalesce(v_nm, '')) > 200 then raise exception using errcode = '22023', message = 'too_long'; end if;
  if v_cp is not null then
    select name into v_nm from public.counterparties where id = v_cp;
    if not found then raise exception using errcode = '22023', message = 'bad_counterparty'; end if;
  elsif v_nm is null and v_kind <> 'retail' then raise exception using errcode = '22023', message = 'need_cp'; end if;
  if v_co is not null and not exists (select 1 from public.bank_companies where id = v_co) then raise exception using errcode = '22023', message = 'bad_company'; end if;
  if v_item is not null and not exists (select 1 from public.expense_items where id = v_item) then raise exception using errcode = '22023', message = 'bad_item'; end if;
  if v_dept is not null and not exists (select 1 from public.onec_raw q where q.meta = 'Справочник.Подразделения' and q.id = v_dept and not q.removed) then
    raise exception using errcode = '22023', message = 'bad_dept'; end if;
  insert into app_private.cash_wait (draft_id, desk_id, op_at, direction, kind, amount, counterparty_id, counterparty_name, company_id, item_id, dept_1c, purpose, comment, entered_by, entered_by_name, no_ops)
  values (p_key, v_desk, v_at, v_dir, v_kind, v_amt, v_cp, v_nm, v_co, v_item, v_dept, v_pur, v_cmt, auth.uid(), app_private.my_name(), v_no)
  on conflict (draft_id) do nothing returning id into v_id;
  if v_id is null then select id into v_id from app_private.cash_wait where draft_id = p_key and entered_by = auth.uid(); end if;
  if v_id is null then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return v_id;
end $$;

create or replace function app_private.cash_wait_row(w app_private.cash_wait) returns jsonb language sql stable set search_path to '' as $$
  select jsonb_build_object('wait', w.id, 'op_at', w.op_at, 'direction', w.direction, 'kind', w.kind, 'amount', w.amount, 'desk_id', w.desk_id,
    'desk_name', (select k.name from public.cash_desks k where k.id = w.desk_id), 'counterparty_id', w.counterparty_id,
    'counterparty', coalesce((select c.name from public.counterparties c where c.id = w.counterparty_id), w.counterparty_name),
    'company_id', w.company_id, 'company', (select b.name from public.bank_companies b where b.id = w.company_id),
    'item_id', w.item_id, 'item_name', (select i.name_ru from public.expense_items i where i.id = w.item_id),
    'dept_1c', w.dept_1c, 'onec_dept', case when w.dept_1c is not null then app_private.onec_ref_name('Справочник.Подразделения:' || w.dept_1c) end,
    'purpose', w.purpose, 'comment', w.comment, 'entered_at', w.entered_at, 'entered_by_name', w.entered_by_name,
    'cancelled_at', w.cancelled_at, 'cancelled_by_name', w.cancelled_by_name, 'lost', w.lost, 'op', w.op_id, 'matched_at', w.matched_at, 'matched_by', w.matched_by_name) $$;

create or replace function app_private.cash_wait_fn(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare act text := p->>'action'; w app_private.cash_wait; o public.cash_ops; v_from date; v_to date; v_desks uuid[]; v text; v_id bigint;
begin
  if auth.uid() is null or not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;

  -- что ждёт (всё, что внесено не позже конца периода), удалённое за период и чем помечены пары
  if act = 'list' then
    v_from := coalesce(nullif(p->>'from', '')::date, date '2020-01-01'); v_to := coalesce(nullif(p->>'to', '')::date, app_private.kyiv_day(now()));
    v_desks := array(select k.id from public.cash_desks k where app_private.desk_ok(k.id) and (jsonb_typeof(p->'desks') is distinct from 'array' or p->'desks' = '[]'::jsonb or p->'desks' ? k.id::text));
    return (with m as materialized (select z.* from app_private.cash_wait z where z.desk_id = any(v_desks) and (z.company_id is null or app_private.co_ok(z.company_id))),
      c as materialized (select m.id, m.hold, x.op, x.exact from m cross join lateral (select * from app_private.cash_wait q where q.id = m.id) q cross join lateral app_private.cash_wait_cands(q) x
        where m.op_id is null and m.cancelled_at is null)
      select jsonb_build_object(
        'rows', coalesce((select jsonb_agg(app_private.cash_wait_row(q) || jsonb_build_object(
              'ask', q.cancelled_at is null and (select count(*) from c where c.id = q.id and c.exact) > 0,
              'near', (select count(*) from c where c.id = q.id and not c.exact)) order by q.op_at desc, q.id desc)
            from app_private.cash_wait q join m on m.id = q.id
           where q.op_id is null and app_private.kyiv_day(q.op_at) <= v_to and (q.cancelled_at is null or app_private.kyiv_day(q.op_at) >= v_from)), '[]'::jsonb),
        'pairs', coalesce((select jsonb_agg(jsonb_build_object('op', m.op_id, 'wait', m.id, 'at', m.entered_at, 'by', m.entered_by_name, 'purpose', m.purpose, 'comment', m.comment, 'matched_by', m.matched_by_name, 'matched_at', m.matched_at))
            from m join public.cash_ops o2 on o2.id = m.op_id
           where m.cancelled_at is null and o2.op_at >= v_from::timestamp at time zone 'Europe/Kyiv' and o2.op_at < (v_to + 1)::timestamp at time zone 'Europe/Kyiv'), '[]'::jsonb)));
  end if;

  -- магазины и люди, которых один-эс пишет без карточки контрагента: иначе ордер сайта не найдёт своей пары
  if act = 'who' then
    v := '%' || replace(replace(btrim(coalesce(p->>'q', '')), '%', ''), '_', '') || '%';
    return coalesce((select jsonb_agg(z) from (select q.counterparty_name as name, (array_agg(q.kind order by q.op_at desc))[1] as kind from public.cash_ops q
        where q.counterparty_id is null and coalesce(q.counterparty_name, '') <> '' and q.onec_id is not null and q.cancelled_at is null and not app_private.cash_kind_internal(q.kind)
          and q.op_at > now() - interval '180 days' and q.counterparty_name ilike v and app_private.desk_ok(q.desk_id)
        group by q.counterparty_name order by count(*) desc, 1 limit 15) z), '[]'::jsonb);
  end if;

  if act = 'open' then
    select * into w from app_private.cash_wait where id = (p->>'id')::bigint;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
    if not app_private.cash_ok(w.desk_id, w.company_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    return app_private.cash_wait_row(w) || jsonb_build_object('cands', case when w.op_id is null and w.cancelled_at is null then coalesce((select jsonb_agg(jsonb_build_object('op', q.id, 'no', q.onec_no, 'op_at', q.op_at,
          'amount', q.amount, 'direction', q.direction, 'counterparty', q.counterparty_name, 'purpose', q.purpose, 'by', q.entered_by_name, 'exact', x.exact) order by x.exact desc, abs(extract(epoch from q.op_at - w.op_at)), q.id)
        from app_private.cash_wait_cands(w) x join public.cash_ops q on q.id = x.op where app_private.cash_ok(q.desk_id, q.company_id)), '[]'::jsonb) else '[]'::jsonb end);
  end if;

  if not app_private.acc_edit('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  perform pg_advisory_xact_lock(hashtext('app_private.cash_wait'));

  if act = 'add' then
    v_id := app_private.cash_wait_add(nullif(p->>'key', '')::uuid, p);
    perform app_private.cash_wait_check();
    select * into w from app_private.cash_wait where id = v_id;
    return jsonb_build_object('wait', w.id, 'op', w.op_id);
  end if;

  select * into w from app_private.cash_wait where id = (p->>'id')::bigint for update;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  if not app_private.cash_ok(w.desk_id, w.company_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;

  if act = 'cancel' then       -- строка остаётся зачёркнутой: кто и когда удалил
    if w.op_id is not null then raise exception using errcode = '22023', message = 'wait_paired'; end if;
    update app_private.cash_wait set cancelled_at = now(), cancelled_by_name = app_private.my_name(), updated_at = now() where id = w.id and cancelled_at is null;
  elsif w.cancelled_at is not null then raise exception using errcode = '22023', message = 'cancelled';
  elsif act = 'split' then     -- ошибочная пара: ордер один-эс остаётся как был, ордер сайта снова ждёт
    if w.op_id is null then return jsonb_build_object('ok', true); end if;
    update app_private.cash_wait set op_id = null, matched_at = null, matched_by_name = null, no_ops = no_ops || w.op_id, hold = true, lost = null, updated_at = now() where id = w.id;
  elsif act = 'pick' then      -- человек показал, какой ордер один-эс тот же самый
    select * into o from public.cash_ops where id = (p->>'op')::bigint;
    if w.op_id is not null then
      if w.op_id = o.id then return jsonb_build_object('ok', true); end if;
      raise exception using errcode = '22023', message = 'wait_paired'; end if;
    if not exists (select 1 from app_private.cash_wait_cands(w) x where x.op = o.id) or o.amount <> w.amount or not app_private.cash_ok(o.desk_id, o.company_id) then
      raise exception using errcode = '22023', message = 'wait_not_same'; end if;
    update app_private.cash_wait set op_id = o.id, matched_at = now(), matched_by_name = coalesce(app_private.my_name(), '—'), lost = null, updated_at = now() where id = w.id;
    perform app_private.cash_wait_check();
  elsif act = 'none' then      -- «ни один из них»
    update app_private.cash_wait set no_ops = no_ops || array(select x.op from app_private.cash_wait_cands(w) x), lost = null, updated_at = now() where id = w.id;
    perform app_private.cash_wait_check();
  else raise exception using errcode = '22023', message = 'unknown_action'; end if;
  return jsonb_build_object('ok', true);
end $$;
create or replace function public.cash_wait(p jsonb) returns jsonb language sql set search_path to '' as $$ select app_private.out_mask(app_private.cash_wait_fn(p)) $$;

-- ввод строкой в кассу, которую ведёт один-эс: раньше отказ, теперь ожидание пары; обмен после каждой загрузки ищет пары; журнал регистрации показывает эти записи как кассовые
do $do$
declare z record; d text;
begin
  for z in select * from (values
    (1, 'app_private.cash_fast_fn(jsonb)', $q$v_id bigint; n int;$q$, $q$v_id bigint; n int; v_nm text; v_w bigint[] := '{}';$q$),
    (2, 'app_private.cash_fast_fn(jsonb)', $q$    v_cp := (p->>'cp')::bigint;$q$, $q$    if left(p->>'cp', 2) = 'n:' then v_nm := substr(p->>'cp', 3); else v_cp := (p->>'cp')::bigint; end if;$q$),
    (3, 'app_private.cash_fast_fn(jsonb)', $q$from public.cash_ops q where q.counterparty_id = v_cp and q.direction = s.dir$q$, $q$from public.cash_ops q where (q.counterparty_id = v_cp or v_nm is not null and q.counterparty_id is null and q.counterparty_name = v_nm) and q.direction = s.dir$q$),
    (4, 'app_private.cash_fast_fn(jsonb)', $q$from app_private.cash_draft z where z.user_id = uid and z.op_id is not null$q$, $q$from app_private.cash_draft z where z.user_id = uid and (z.op_id is not null or exists (select 1 from app_private.cash_wait w where w.draft_id = z.id))$q$),
    (5, 'app_private.cash_fast_fn(jsonb)', $q$    if dr.dropped_at is not null then res :=$q$, $q$    select w.id into v_id from app_private.cash_wait w where w.draft_id = r.rid;
    if v_id is not null then v_w := v_w || v_id; res := res || jsonb_build_object('id', r.rid, 'wait', v_id, 'again', true); continue; end if;
    if dr.dropped_at is not null then res :=$q$),
    (6, 'app_private.cash_fast_fn(jsonb)', $q$v_cp := nullif(x->>'cp', '')::bigint; v_co :=$q$, $q$v_nm := case when left(x->>'cp', 2) = 'n:' then substr(x->>'cp', 3) end; v_cp := case when v_nm is null then nullif(x->>'cp', '')::bigint end; v_co :=$q$),
    (7, 'app_private.cash_fast_fn(jsonb)', $q$if v_cp is null and x->>'kind' <> 'retail' then$q$, $q$if v_cp is null and x->>'kind' <> 'retail' and v_nm is null then$q$),
    (8, 'app_private.cash_fast_fn(jsonb)', $q$      if app_private.desk_ledger(v_desk, v_dt) = '1c' then raise exception using errcode = '22023', message = 'desk_1c'; end if;$q$,
        $q$      if app_private.desk_ledger(v_desk, v_dt) = '1c' then  -- кассу ведёт один-эс: ордер ждёт оттуда такой же и сольётся с ним
        v_id := app_private.cash_wait_add(r.rid, jsonb_build_object('desk_id', v_desk, 'direction', v_dir, 'kind', x->>'kind', 'amount', v_amt,
          'op_at', case when v_dt = td then now() else (v_dt + (now() at time zone 'Europe/Kyiv')::time) at time zone 'Europe/Kyiv' end,
          'counterparty_id', v_cp, 'counterparty_name', v_nm, 'company_id', v_co, 'purpose', coalesce(x->>'purp', ''), 'comment', coalesce(x->>'cmt', ''), 'item', x->>'item', 'dept', x->>'dept', 'src', x->>'src'));
        update app_private.cash_draft set dropped_at = now(), data = '{}'::jsonb where id = r.rid;
        v_w := v_w || v_id; res := res || jsonb_build_object('id', r.rid, 'wait', v_id); continue;
      end if;
      if v_nm is not null then raise exception using errcode = '22023', message = 'need_cp'; end if;$q$),
    (9, 'app_private.cash_fast_fn(jsonb)', $q$  return jsonb_build_object('rows', res);$q$, $q$  if cardinality(v_w) > 0 then
    perform app_private.cash_wait_check();
    return jsonb_build_object('rows', res, 'wait', cardinality(v_w), 'paired', (select count(*) from app_private.cash_wait w where w.id = any(v_w) and w.op_id is not null));
  end if;
  return jsonb_build_object('rows', res);$q$),
    (10, 'app_private.onec_cash_sync(integer)', $q$  perform set_config('app.no_audit', '', true);$q$, $q$  begin perform app_private.cash_wait_check(); exception when others then raise warning 'cash_wait_check: %', sqlerrm; end;
  perform set_config('app.no_audit', '', true);$q$),
    (12, 'app_private.cash_draft_clean(jsonb)', $q$('in', 'out', 'cp', 'item')$q$, $q$('in', 'out', 'cp', 'item', 'src')$q$),
    (11, 'app_private.audit_row_ok(text,jsonb)', $q$('cash_ops', 'cash_counts',$q$, $q$('cash_ops', 'cash_wait', 'cash_counts',$q$)) v(n, f, a, b) order by n
  loop
    d := pg_get_functiondef(z.f::regprocedure);
    if position(z.b in d) > 0 then continue; end if;
    if (length(d) - length(replace(d, z.a, ''))) / length(z.a) <> 1 then raise exception 'cash_wait: место % в % не найдено', z.n, z.f; end if;
    execute replace(d, z.a, z.b);
  end loop;
end $do$;

do $do$ declare f text; begin
  foreach f in array array['app_private.cash_wait_nm(text)', 'app_private.cash_wait_who(app_private.cash_wait, public.cash_ops)', 'app_private.cash_wait_cands(app_private.cash_wait)',
    'app_private.cash_wait_check()', 'app_private.cash_wait_add(uuid, jsonb)', 'app_private.cash_wait_row(app_private.cash_wait)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['app_private.cash_wait_fn(jsonb)', 'public.cash_wait(jsonb)'] loop
    execute format('revoke all on function %s from public, anon', f); execute format('grant execute on function %s to authenticated', f);
  end loop;
end $do$;
notify pgrst, 'reload schema';
