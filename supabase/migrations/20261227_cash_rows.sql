-- Журнал кассы как таблица (Оля, 24.12.2026: «Все эти показатели должны быть тут, в строчке… чтобы были пометки, что они изменены»;
-- 27.12.2026: «чтобы были все ячейки в строке, все показатели, и чтобы можно было взаимодействовать, не открывая документ»).
-- 1) Комментарий у любого ордера, и у пришедшего из один-эс: отдельная колонка, есть и в новой строке.
-- 2) Правка одного поля прямо в ячейке. Ордер сайта: дата, сумма, вид, учёт, контрагент, договор, назначение, комментарий, организация, статья, подразделение.
--    Сервер сам берёт остальные поля из базы и сохраняет через обычные cash_op_save / cash_transfer_save: те же права, проверки и проводки.
--    Ордер из один-эс: только то, что обмен (onec_cash_sync) не перезаписывает, — комментарий, а статья и подразделение, если в один-эс они пустые.
--    Остальное там главное у один-эс. В один-эс ничего не пишется.
-- 3) Пометка «изменён»: кто и когда последним менял ордер (в ячейке или в окне), и что было раньше — из журнала регистрации.
-- Ставится после 20261226_cash_split_contracts.sql. Откат: supabase/ops/cash_rows/rollback.sql
do $$ begin
  if to_regprocedure('app_private.cash_pur_text(bigint,text)') is null or to_regprocedure('app_private.cash_split_apply(bigint,jsonb)') is null then raise exception 'cash_rows: сначала касса v149 (cash_fast … cash_split_contracts)'; end if;
end $$;

alter table public.cash_ops add column if not exists comment text not null default '';
alter table public.cash_ops add column if not exists edited_at timestamptz;
alter table public.cash_ops add column if not exists edited_by_name text;
comment on column public.cash_ops.comment is 'Комментарий сайта к ордеру. Комментарий из один-эс приходит внутри purpose; этот обмен не трогает.';
comment on column public.cash_ops.edited_at is 'Когда ордер последний раз меняли после записи (ставит триггер cash_edit_mark)';

-- пометка ставится, когда человек поменял сам ордер; запись нового ордера, обмен с один-эс, привязка к банку и отмена пометкой не считаются
create or replace function app_private.cash_edit_mark() returns trigger language plpgsql security definer set search_path to '' as $f$
begin
  if auth.uid() is null or coalesce(current_setting('app.no_audit', true), '') = 'on' or old.entered_at = now() then return new; end if;
  if (new.op_at, new.amount, new.kind, new.desk_id, new.counterparty_id, case when new.counterparty_id is null then new.counterparty_name end,
      new.company_id, new.purpose, new.comment, new.item_id, new.dept_1c, new.acc, new.bills, new.contract_1c, new.item_1c, new.shop_1c)
     is distinct from
     (old.op_at, old.amount, old.kind, old.desk_id, old.counterparty_id, case when old.counterparty_id is null then old.counterparty_name end,
      old.company_id, old.purpose, old.comment, old.item_id, old.dept_1c, old.acc, old.bills, old.contract_1c, old.item_1c, old.shop_1c) then
    new.edited_at := now(); new.edited_by_name := app_private.my_name();
  end if;
  return new;
end $f$;
revoke all on function app_private.cash_edit_mark() from public, anon;
create or replace trigger cash_edit_mark before update on public.cash_ops for each row execute function app_private.cash_edit_mark();
-- сама пометка в журнале регистрации не нужна: там и так видно, кто, когда и что поменял
create or replace trigger audit_row after insert or delete or update on public.cash_ops for each row execute function app_private.audit_row('cash', 'edited_at,edited_by_name');

-- журнал отдаёт новые поля и ищет по комментарию (только тем, кому открыты комментарии)
do $do$
declare d text := pg_get_functiondef('app_private.cash_journal(jsonb)'::regprocedure); r record;
begin
  if position('o.edited_at' in d) > 0 then return; end if;
  for r in select * from (values
    -- fix_item, fix_dept: статья и подразделение заданы в самом документе один-эс, на сайте их не меняют
    ('o.acc, o.entered_at, ', $q$o.acc, o.comment, o.dept_1c, coalesce(o.onec->>'item', '') <> '' fix_item, coalesce(o.onec->>'dept', '') <> '' fix_dept, o.edited_at, o.edited_by_name, o.entered_at, $q$),
    ($q$or x.counterparty_code ilike '%' || v_q || '%'$q$, $q$or v_free and x.comment <> '' and (case when v_iban then x.comment else app_private.mask_acc_text(x.comment) end) ilike '%' || v_q || '%' or x.counterparty_code ilike '%' || v_q || '%'$q$)) z(a, b) loop
    if (length(d) - length(replace(d, r.a, ''))) / length(r.a) <> 1 then raise exception 'cash_rows: cash_journal изменилась, не найдено место: %', r.a; end if;
    d := replace(d, r.a, r.b);
  end loop;
  execute d;
end $do$;

-- комментарий в новой строке
do $do$
declare d text; a text; b text;
begin
  d := pg_get_functiondef('app_private.cash_draft_clean(jsonb)'::regprocedure); a := $q$'purp', 'cpn'$q$; b := $q$'purp', 'cmt', 'cpn'$q$;
  if position(b in d) = 0 then
    if position(a in d) = 0 then raise exception 'cash_rows: cash_draft_clean изменилась'; end if;
    execute replace(d, a, b);
  end if;
  d := pg_get_functiondef('app_private.cash_fast_fn(jsonb)'::regprocedure); a := $q$if nullif(x->>'dept', '') is not null then update public.cash_ops$q$;
  if position($q$x->>'cmt'$q$ in d) = 0 then
    if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'cash_rows: cash_fast_fn изменилась'; end if;
    execute replace(d, a, $q$if btrim(coalesce(x->>'cmt', '')) <> '' then update public.cash_ops set comment = btrim(x->>'cmt') where id = v_id; end if;
      $q$ || a);
  end if;
end $do$;

-- статья ордера берётся из списка один-эс (ордер по договору в кассе, которая ведётся в Адонае, или уже выбрана оттуда), иначе из списка статей сайта
create or replace function app_private.cash_cell_item_1c(o public.cash_ops) returns boolean language sql stable security definer set search_path to '' as $f$
  select o.onec_id is null and exists (select 1 from app_private.cash_1c_kind(o.kind) k where k.who = 'contract')
    and (o.item_1c is not null or app_private.cash_1c_kassa(o.desk_id) is not null and app_private.desk_ledger(o.desk_id, app_private.kyiv_day(o.op_at)) = 'adonai') $f$;

create or replace function app_private.cash_cell_fn(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare
  act text := p->>'action'; k text := p->>'field'; v text := btrim(coalesce(p->>'value', '')); v_was text := btrim(coalesce(p->>'was', ''));
  o public.cash_ops; pr public.cash_ops; cur text; pay jsonb; free boolean; iban boolean; i1c boolean; ct boolean; mv boolean; bk boolean; why text; org text; n numeric; d date;
begin
  if auth.uid() is null or not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  free := app_private.acc_view('data.free_text'); iban := app_private.see_iban();

  -- что меняли: строки журнала регистрации по этому ордеру, новые сверху; закрытое для человека помечено hid
  if act = 'history' then
    select * into o from public.cash_ops where id = (p->>'id')::bigint;
    if not found or not app_private.cash_ok(o.desk_id, o.company_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    return coalesce((select jsonb_agg(jsonb_build_object('at', z.at, 'by', z.by, 'ch', z.ch) order by z.at desc) from (
      select a.at, max(a.user_name) by, jsonb_agg(case
          when e.k in ('purpose', 'comment') and not free
            or e.k = 'company_id' and exists (select 1 from unnest(array[a.old_data->>e.k, a.new_data->>e.k]) c where c is not null and not app_private.co_ok(c::uuid))
            or e.k = 'desk_id' and exists (select 1 from unnest(array[a.old_data->>e.k, a.new_data->>e.k]) c where c is not null and not app_private.desk_ok(c::uuid))
            then jsonb_build_object('f', e.k, 'hid', true)
          when e.k = 'bills' then jsonb_build_object('f', e.k)
          else jsonb_build_object('f', e.k, 'a', app_private.cash_cell_name(e.k, a.old_data, iban), 'b', app_private.cash_cell_name(e.k, a.new_data, iban)) end order by e.n) ch
      from public.audit_log a
      cross join lateral unnest(array['op_at','amount','kind','desk_id','counterparty_id','counterparty_name','contract_1c','company_id','purpose','comment','item_id','item_1c','dept_1c','shop_1c','acc','bills']) with ordinality e(k, n)
      where a.tbl = 'cash_ops' and a.row_id = o.id::text and a.action = 'update' and a.user_id is not null and a.at <> o.entered_at
        and a.new_data ? e.k and not (e.k = 'counterparty_name' and (a.new_data ? 'counterparty_id' or o.counterparty_id is not null))  -- переименование в справочнике правкой ордера не считаем
      group by a.at) z), '[]'::jsonb);
  end if;

  if act is null or act not in ('set', 'opts') then raise exception using errcode = '22023', message = 'unknown_action'; end if;
  if not app_private.acc_edit('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if k is null or k not in ('tm', 'sum', 'kind', 'b', 'who', 'ct', 'purpose', 'comment', 'co', 'item', 'dept') then raise exception using errcode = '22023', message = 'bad_field'; end if;
  if act = 'set' then select * into o from public.cash_ops where id = (p->>'id')::bigint for update; else select * into o from public.cash_ops where id = (p->>'id')::bigint; end if;
  if not found or not app_private.cash_ok(o.desk_id, o.company_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  mv := o.kind in ('to_desk', 'from_desk'); bk := o.kind in ('to_bank', 'from_bank');
  ct := exists (select 1 from app_private.cash_1c_kind(o.kind) z where z.who = 'contract');
  i1c := app_private.cash_cell_item_1c(o);

  if o.cancelled_at is not null then raise exception using errcode = '22023', message = 'cancelled'; end if;
  -- у документа один-эс на сайте живёт только то, что обмен не перезапишет
  if o.onec_id is not null and k <> 'comment' and not (k = 'item' and coalesce(o.onec->>'item', '') = '') and not (k = 'dept' and coalesce(o.onec->>'dept', '') = '' and not mv) then
    raise exception using errcode = '22023', message = 'from_1c'; end if;
  if (o.bank_tx_id is not null or o.auto) and o.onec_id is null and k <> 'comment' then raise exception using errcode = '22023', message = 'cell_bank'; end if;
  if mv and k not in ('tm', 'sum', 'purpose', 'comment') or bk and k not in ('tm', 'sum', 'purpose', 'comment', 'dept') then raise exception using errcode = '22023', message = 'cell_form'; end if;
  if k = 'item' and not i1c and o.kind not in ('supplier', 'other_out', 'salary') then raise exception using errcode = '22023', message = 'cell_no_item'; end if;
  if k = 'ct' and not ct then raise exception using errcode = '22023', message = 'cell_no_ct'; end if;

  cur := case k when 'who' then coalesce(o.counterparty_id::text, '') when 'co' then coalesce(o.company_id::text, 'none') when 'item' then coalesce(case when i1c then o.item_1c else o.item_id::text end, '')
    when 'dept' then coalesce(o.dept_1c, '') when 'purpose' then btrim(o.purpose) when 'comment' then btrim(o.comment) when 'tm' then app_private.kyiv_day(o.op_at)::text
    when 'sum' then o.amount::text when 'kind' then o.kind when 'b' then o.acc when 'ct' then coalesce(o.contract_1c, '') end;

  -- список для ячейки: договоры этого контрагента или статьи; что стоит сейчас, отдаём отдельно
  if act = 'opts' then
    if k = 'ct' then
      org := app_private.cash_1c_org(o.desk_id, o.company_id);
      return jsonb_build_object('cur', cur, 'list', coalesce((select jsonb_agg(jsonb_build_array(c.code_1c, concat_ws(' · ', c.code, c.name), coalesce(c.kind, '')) order by c.name, c.code_1c) from public.onec_contracts c
        join public.onec_partners q on q.code_1c = c.partner_1c where q.counterparty_id = o.counterparty_id and not q.deleted and not c.deleted and (org is null or c.org_1c = org or c.code_1c = o.contract_1c)), '[]'::jsonb));
    elsif k = 'item' then
      return jsonb_build_object('cur', cur, 'list', case when i1c then (select jsonb_agg(jsonb_build_array(e->>'id', e->>'name', coalesce(e->>'code', ''))) from jsonb_array_elements(app_private.cash_1c_options('item')) e)
        else (select jsonb_agg(jsonb_build_array(i.id::text, i.name_ru, '') order by i.id) from public.expense_items i where i.active) end);
    end if;
    raise exception using errcode = '22023', message = 'bad_field';
  end if;

  if length(v) > 500 then raise exception using errcode = '22023', message = 'too_long'; end if;
  -- человек правит то, что видит: если текст ему закрыт или показан с точками вместо счёта, правка стёрла бы настоящий
  if k in ('purpose', 'comment') and (not free or not iban and app_private.mask_acc_text(cur) is distinct from cur) then raise exception using errcode = '42501', message = 'cell_hidden'; end if;
  if k = 'co' and v = '' then v := 'none'; end if;
  if k = 'sum' then
    begin n := round(v::numeric, 2); v_was := round(v_was::numeric, 2)::text; cur := round(cur::numeric, 2)::text; v := n::text; exception when others then raise exception using errcode = '22023', message = 'bad_amount'; end;
    if n is null or n <= 0 then raise exception using errcode = '22023', message = 'bad_amount'; end if;
  elsif k = 'tm' then
    begin d := v::date; exception when others then raise exception using errcode = '22023', message = 'bad_time'; end;
    if d is null or d > app_private.kyiv_day(now()) then raise exception using errcode = '22023', message = 'bad_time'; end if; v := d::text;
  end if;
  if cur is distinct from v_was then raise exception using errcode = '22023', message = 'cell_changed'; end if;
  if cur = v then return jsonb_build_object('ok', true, 'same', true); end if;

  if k = 'comment' then
    update public.cash_ops set comment = v, updated_at = now() where (id = o.id or id = o.pair_id) and cancelled_at is null;
    return jsonb_build_object('ok', true);
  elsif k = 'dept' then
    if v <> '' and not exists (select 1 from public.onec_raw q where q.meta = 'Справочник.Подразделения' and q.id = v and not q.removed) then raise exception using errcode = '22023', message = 'bad_dept'; end if;
    update public.cash_ops set dept_1c = nullif(v, ''), updated_at = now() where id = o.id;
    return jsonb_build_object('ok', true);
  elsif o.onec_id is not null then  -- статья документа один-эс: так же её ставит разбор затрат
    if v <> '' and (v !~ '^\d{1,4}$' or not app_private.item_ok(v::smallint)) then raise exception using errcode = '22023', message = 'bad_item'; end if;
    update public.cash_ops set item_id = nullif(v, '')::smallint, updated_at = now() where id = o.id;
    return jsonb_build_object('ok', true);
  end if;

  if k = 'sum' then
    -- эти суммы считаются из частей: целое без частей не меняем
    if o.bills is not null and o.bills <> '{}'::jsonb then raise exception using errcode = '22023', message = 'cell_bills'; end if;
    if (select coalesce(sum(l.amount), 0) from public.cash_advance_lines l where l.op_id = o.id and l.cancelled_at is null) > n then raise exception using errcode = '22023', message = 'cell_adv'; end if;
  end if;
  if o.pair_id is not null then  -- перемещение: дата, сумма и назначение общие для обеих касс
    select * into pr from public.cash_ops where id = o.pair_id;
    perform public.cash_transfer_save(jsonb_build_object('id', o.id, 'from_desk', case when o.direction = 'in' then pr.desk_id else o.desk_id end, 'to_desk', case when o.direction = 'in' then o.desk_id else pr.desk_id end,
      'op_at', case when k = 'tm' then (d + (o.op_at at time zone 'Europe/Kyiv')::time) at time zone 'Europe/Kyiv' else o.op_at end, 'amount', case when k = 'sum' then n else o.amount end, 'purpose', case when k = 'purpose' then v else o.purpose end));
    return jsonb_build_object('ok', true);
  end if;

  if k = 'who' and v = '' and o.kind <> 'retail' then raise exception using errcode = '22023', message = 'need_cp'; end if;
  if k = 'kind' then
    if v in ('to_desk', 'from_desk', 'to_bank', 'from_bank') then raise exception using errcode = '22023', message = 'cell_form'; end if;
    if exists (select 1 from public.cash_advance_lines l where l.op_id = o.id and l.cancelled_at is null) then raise exception using errcode = '22023', message = 'cell_adv'; end if;
  elsif k = 'b' then
    if v not in ('both', 'mgmt') then raise exception using errcode = '22023', message = 'bad_acc'; end if;
    if v = 'both' then why := case when o.company_id is null then 'need_company' else app_private.op_bux_block(o.desk_id, o.company_id) end; if why is not null then raise exception using errcode = '22023', message = why; end if; end if;
  elsif k = 'co' then  -- без этого бухгалтерский ордер молча стал бы управленческим
    if o.acc = 'both' and (v = 'none' or app_private.op_bux_block(o.desk_id, v::uuid) is not null) then raise exception using errcode = '22023', message = 'cell_bux'; end if;
  elsif k = 'ct' then
    if exists (select 1 from app_private.cash_split s where s.op_id = o.id and s.off_at is null) then raise exception using errcode = '22023', message = 'split_stale'; end if;
  end if;
  pay := jsonb_build_object('id', o.id, 'desk_id', o.desk_id, 'op_at', o.op_at, 'direction', o.direction, 'kind', o.kind, 'amount', o.amount, 'counterparty_id', o.counterparty_id,
    'counterparty_name', o.counterparty_name, 'company_id', coalesce(o.company_id::text, 'none'), 'purpose', o.purpose, 'bank_account', o.bank_account, 'item', o.item_id, 'acc', o.acc)
    || case k when 'who' then jsonb_build_object('counterparty_id', nullif(v, ''), 'counterparty_name', null) when 'co' then jsonb_build_object('company_id', v)
         when 'item' then case when i1c then jsonb_build_object('item_1c', nullif(v, '')) else jsonb_build_object('item', nullif(v, '')) end
         when 'ct' then jsonb_build_object('contract_1c', nullif(v, '')) when 'sum' then jsonb_build_object('amount', n) when 'kind' then jsonb_build_object('kind', v) when 'b' then jsonb_build_object('acc', v)
         when 'tm' then jsonb_build_object('op_at', (d + (o.op_at at time zone 'Europe/Kyiv')::time) at time zone 'Europe/Kyiv') else jsonb_build_object('purpose', v) end;
  perform public.cash_op_save(pay);
  -- пустую статью cash_op_save подставляет по правилу контрагента; правя другое поле, её не трогаем, а стёртую человеком не возвращаем
  if k not in ('who', 'kind') then update public.cash_ops set item_id = case when k = 'item' and not i1c then nullif(v, '')::smallint else o.item_id end
    where id = o.id and item_id is distinct from case when k = 'item' and not i1c then nullif(v, '')::smallint else o.item_id end; end if;
  return jsonb_build_object('ok', true);
end $f$;

-- значение поля из журнала регистрации словами
create or replace function app_private.cash_cell_name(k text, d jsonb, p_iban boolean) returns text language sql stable security definer set search_path to '' as $f$
  select case k when 'desk_id' then (select x.name from public.cash_desks x where x.id::text = d->>k)
    when 'counterparty_id' then coalesce((select x.name from public.counterparties x where x.id::text = d->>k), d->>'counterparty_name')
    when 'company_id' then coalesce((select x.name from public.bank_companies x where x.id::text = d->>k), 'none')
    when 'item_id' then (select x.name_ru from public.expense_items x where x.id::text = d->>k)
    when 'contract_1c' then (select concat_ws(' · ', x.code, x.name) from public.onec_contracts x where x.code_1c = d->>k)
    when 'item_1c' then app_private.onec_ref_name(d->>k)
    when 'shop_1c' then (select x.name from public.onec_warehouses x where x.code_1c = d->>k)
    when 'dept_1c' then case when d->>k is not null then app_private.onec_ref_name('Справочник.Подразделения:' || (d->>k)) end
    when 'purpose' then case when p_iban then d->>k else app_private.mask_acc_text(d->>k) end
    when 'comment' then case when p_iban then d->>k else app_private.mask_acc_text(d->>k) end
    else d->>k end $f$;
revoke all on function app_private.cash_cell_fn(jsonb), app_private.cash_cell_name(text, jsonb, boolean), app_private.cash_cell_item_1c(public.cash_ops) from public, anon, authenticated;
grant execute on function app_private.cash_cell_fn(jsonb) to authenticated;

create or replace function public.cash_cell(p jsonb) returns jsonb language sql set search_path to '' as $f$ select app_private.out_mask(app_private.cash_cell_fn(p)) $f$;
revoke all on function public.cash_cell(jsonb) from public, anon;
grant execute on function public.cash_cell(jsonb) to authenticated;
notify pgrst, 'reload schema';
