-- Откат 20261224_cash_to_1c: функции, таблицы и права ровно как до миграции. Повторять можно.
-- Журнал отправленного (app_private.cash_1c), соответствия и магазины не удаляются, если в них есть строки: по ним видно, какие документы один-эс созданы сайтом.
-- Если ордера уже уходили в один-эс, кассу после отката не переводить обратно «в один-эс»: старая загрузка не узнаёт свои ордера и внесёт их второй раз.
begin;
drop trigger if exists cash_1c_switch on app_private.onec_cash_desks;
drop trigger if exists cash_1c_out on public.cash_ops;
drop trigger if exists cash_1c_fill on public.cash_ops;
CREATE OR REPLACE FUNCTION app_private.cash_op_save_ho(p jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id bigint;
begin
  v_id := app_private.cash_op_save(p);
  if p ? 'handovers' then perform app_private.cash_link_handovers(v_id, p->'handovers'); end if;
  if p ? 'bills' then update public.cash_ops set bills = app_private.bills_clean(p->'bills') where id = v_id; end if;
  return v_id;
end $function$
;
CREATE OR REPLACE FUNCTION public.cash_transfer_save(p jsonb)
 RETURNS bigint
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select app_private.cash_transfer_save(p) $function$
;
CREATE OR REPLACE FUNCTION app_private.onec_cash_sync(p_limit integer DEFAULT 3000)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r record; c public.cash_ops; ex bigint; nn int := 0; nu int := 0; nl int := 0; nx int := 0;
begin
  perform set_config('app.no_audit', 'on', true);
  for r in
    with src as (
      select o, m.desk_id, m.from_date, m.till_date, null::text side, o.id k from public.onec_raw o
        join app_private.onec_cash_desks m on m.kassa_1c = o.data->>'Касса'
        where o.meta in ('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер')
      union all
      select o, m.desk_id, m.from_date, m.till_date, 'out', o.id || ':out' from public.onec_raw o
        join app_private.onec_cash_desks m on m.kassa_1c = o.data->>'Касса'
        where o.meta = 'Документ.ВнутреннееПеремещениеНаличныхДенежныхСредств'
      union all
      select o, m.desk_id, m.from_date, m.till_date, 'in', o.id || ':in' from public.onec_raw o
        join app_private.onec_cash_desks m on m.kassa_1c = o.data->>'КассаПолучатель'
        where o.meta = 'Документ.ВнутреннееПеремещениеНаличныхДенежныхСредств'
      union all
      select o, m.desk_id, m.from_date, m.till_date, 'pay', o.id from public.onec_raw o
        join app_private.onec_cash_desks m on m.kassa_1c = o.data->>'БанковскийСчетКасса'
        where o.meta = 'Документ.ВыплатаЗарплатыВРознице'
    )
    select s.o, s.desk_id, s.side, s.k from src s
    left join public.cash_ops q on q.onec_id = s.k
    where (s.o).doc_at >= (s.from_date::timestamp at time zone 'Europe/Kyiv')
      and (s.till_date is null or (s.o).doc_at < (s.till_date::timestamp at time zone 'Europe/Kyiv'))
      and ((q.id is null and not (s.o).removed and ((s.o).data->>'СуммаДокумента')::numeric > 0)
        or (q.id is not null and q.onec_at is distinct from (s.o).at))
    order by (s.o).doc_at limit p_limit
  loop
    c := app_private.onec_cash_row(r.o, r.desk_id, r.side, r.k);
    select q.id into ex from public.cash_ops q where q.onec_id = r.k;
    if ex is null then
      if c.kind not in ('to_desk', 'from_desk') then
        select q.id into ex from public.cash_ops q
        where q.desk_id = c.desk_id and q.onec_id is null and q.auto and q.cancelled_at is null
          and q.direction = c.direction and q.amount = c.amount and abs(extract(epoch from q.op_at - c.op_at)) < 4 * 86400
        order by abs(extract(epoch from q.op_at - c.op_at)) limit 1;
        if ex is not null then
          update public.cash_ops q set onec_id = c.onec_id, onec_no = c.onec_no, onec_op = c.onec_op, contract_1c = c.contract_1c,
            onec = c.onec, onec_at = c.onec_at where q.id = ex;
          nl := nl + 1; continue;
        end if;
      end if;
      insert into public.cash_ops (desk_id, op_at, direction, amount, counterparty_id, counterparty_name, company_id, purpose,
        entered_by_name, kind, acc, onec_id, onec_no, onec_op, contract_1c, onec, onec_at)
      values (c.desk_id, c.op_at, c.direction, c.amount, c.counterparty_id, c.counterparty_name, c.company_id, c.purpose,
        c.entered_by_name, c.kind, c.acc, c.onec_id, c.onec_no, c.onec_op, c.contract_1c, c.onec, c.onec_at);
      nn := nn + 1;
    elsif (r.o).removed or coalesce(c.amount, 0) <= 0 then
      update public.cash_ops q set cancelled_at = coalesce(q.cancelled_at, now()), cancelled_by_name = 'Один-эс',
        cancel_reason = 'Удалён или распроведён в один-эс', onec_at = c.onec_at where q.id = ex;
      nx := nx + 1;
    elsif (select q2.auto from public.cash_ops q2 where q2.id = ex) then
      update public.cash_ops q set onec_no = c.onec_no, onec_op = c.onec_op, contract_1c = c.contract_1c, onec = c.onec, onec_at = c.onec_at where q.id = ex;
      nu := nu + 1;
    else
      update public.cash_ops q set op_at = c.op_at, amount = c.amount, counterparty_id = coalesce(c.counterparty_id, q.counterparty_id),
        counterparty_name = c.counterparty_name, company_id = c.company_id, purpose = c.purpose, kind = c.kind,
        onec_no = c.onec_no, onec_op = c.onec_op, contract_1c = c.contract_1c, onec = c.onec, onec_at = c.onec_at,
        cancelled_at = null, cancelled_by_name = null, cancel_reason = null
      where q.id = ex and q.direction = c.direction;
      nu := nu + 1;
    end if;
  end loop;
  perform set_config('app.no_audit', '', true);
  if nn + nu + nl + nx > 0 then
    insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, old_data, new_data)
    values (null, 'Один-эс', 'cash', 'cash_ops', null, 'import_1c', null,
      jsonb_build_object('note', format('Касса из один-эс: новых %s, изменено %s, привязано к банку %s, отменено %s', nn, nu, nl, nx)));
  end if;
  return jsonb_build_object('new', nn, 'changed', nu, 'linked', nl, 'cancelled', nx);
end $function$
;
CREATE OR REPLACE FUNCTION app_private.settle_pull(lim integer DEFAULT 20000)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare st record; n int; last record;
begin
  select * into st from app_private.settle_state where id = 1 for update;
  create temp table if not exists _sp (meta text, id text, at timestamptz, removed boolean, doc_at timestamptz, data jsonb, org text) on commit drop;
  truncate _sp;
  insert into _sp
  select r.meta, r.id, r.at, r.removed, r.doc_at, r.data, split_part(r.data->>'Организация', ':', 2)
    from public.onec_raw r
   where r.kind = 'doc' and (r.at, r.meta || ':' || r.id) > (st.wm_at, st.wm_key)
     and r.meta = any(app_private.settle_metas())
   order by r.at, r.meta || ':' || r.id
   limit lim;
  get diagnostics n = row_count;
  if n = 0 then return 0; end if;
  -- старые движения этих документов: их договоры тоже пересчитать
  insert into app_private.settle_dirty(contract)
  select distinct m.contract from app_private.settle_mov m join _sp s on m.doc = s.meta || ':' || s.id
  on conflict do nothing;
  delete from app_private.settle_mov m using _sp s where m.doc = s.meta || ':' || s.id;
  insert into app_private.settle_mov (doc, line, at, cp, contract, org, amt, ref)
  select s.meta || ':' || s.id, x.line, s.doc_at, coalesce(nullif(x.cp, ''), c.partner_1c), x.contract, s.org, x.amt, x.ref
    from _sp s cross join lateral app_private.settle_rows(s.meta, s.data) x
    left join public.onec_contracts c on c.code_1c = x.contract
   where not s.removed and coalesce((s.data->>'ПометкаУдаления')::boolean, false) = false and x.contract <> ''
  on conflict (doc, line) do update set amt = app_private.settle_mov.amt + excluded.amt;
  insert into app_private.settle_dirty(contract)
  select distinct m.contract from app_private.settle_mov m join _sp s on m.doc = s.meta || ':' || s.id
  on conflict do nothing;
  select at, meta || ':' || id k into last from _sp order by at desc, meta || ':' || id desc limit 1;
  update app_private.settle_state set wm_at = last.at, wm_key = last.k where id = 1;
  return n;
end $function$
;
CREATE OR REPLACE FUNCTION app_private.settle_doc_info(d text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('doc', x.other, 'kind', split_part(x.other, ':', 1), 'no', coalesce(r.data->>'Номер', case when x.other like 'Остаток:%' then 'Долг на 01.01.2026' end),
      'at', coalesce(r.doc_at, timestamptz '2026-01-01 00:00 Europe/Kyiv'), 'amt', x.amt, 'how', x.how,
      'desk', app_private.onec_ref_name(r.data->>'Касса'), 'cash_id', (select c.id from public.cash_ops c where c.onec_id = split_part(x.other, ':', 2) limit 1))
      order by r.doc_at nulls first), '[]')
  from (select l.b other, l.amt, l.how from app_private.settle_link l where l.a = d
        union all select l.a, l.amt, l.how from app_private.settle_link l where l.b = d) x
  left join public.onec_raw r on r.meta = split_part(x.other, ':', 1) and r.id = split_part(x.other, ':', 2)
$function$
;
CREATE OR REPLACE FUNCTION app_private.onec_link_access(p_doc text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.onec_raw; mt text := split_part(p_doc, ':', 1);
begin
  select * into r from public.onec_raw where meta = mt and id = split_part(p_doc, ':', 2);
  -- документа нет в загрузке один-эс: проверить организацию нельзя — только владельцу
  if r.id is null then return case when app_private.is_owner() then 'full' else 'none' end; end if;
  if not app_private.co_ok_1c(split_part(r.data->>'Организация', ':', 2)) then return 'none'; end if;
  if mt in ('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер') then
    return case when app_private.acc_view('cash.journal') and exists (select 1 from public.cash_ops c where c.onec_id = r.id and app_private.cash_ok(c.desk_id, c.company_id))
      then 'full' else 'row' end;
  elsif mt like 'Документ.ПлатежноеПоручение%' or mt like 'Документ.ПлатежныйОрдер%' then
    return case when app_private.acc_view('bank.journal') then 'full' else 'row' end;
  elsif app_private.onec_doc_area(mt) is not null then
    return case when app_private.onec_raw_access(r.meta, r.data) = 'full' then 'full' else 'row' end;
  else
    return case when app_private.acc_view('ref.cps') then 'full' else 'row' end;
  end if;
end $function$
;
CREATE OR REPLACE FUNCTION app_private.cp_settle__raw(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare cps text[];
begin
  if not app_private.acc_view('ref.cps') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select coalesce(array_agg(code_1c), '{}') into cps from public.onec_partners where counterparty_id = (p->>'cp')::bigint;
  return jsonb_build_object('acts', app_private.settle_acts(cps), 'contracts', (select coalesce(jsonb_agg(jsonb_build_object('contract', c.code_1c, 'name', c.name, 'code', c.code, 'kind', c.kind,
      'org', (select coalesce(nullif(o.our_name, ''), o.name) from public.onec_orgs o where o.code_1c = c.org_1c),
      'balance', s.bal, 'opening', op.amt, 'opening_act', op.act_no, 'opening_from', op.act_from, 'last', s.last,
      'open', (select coalesce(jsonb_agg(jsonb_build_object('doc', sd.doc, 'kind', split_part(sd.doc, ':', 1), 'id', split_part(sd.doc, ':', 2),
                 'no', coalesce(r.data->>'Номер', case when sd.doc like 'Остаток:%' then 'Долг на 01.01.2026' end), 'at', sd.at, 'amt', sd.amt, 'open', sd.open,
                 'comment', nullif(r.data->>'Комментарий', '')) order by sd.at), '[]')
               from app_private.settle_doc sd left join public.onec_raw r on r.meta = split_part(sd.doc, ':', 1) and r.id = split_part(sd.doc, ':', 2)
               where sd.contract = c.code_1c and sd.open <> 0)) order by s.last desc nulls last), '[]')
    from public.onec_contracts c
    join lateral (select sum(m.amt) bal, max(m.at) last from app_private.settle_mov m where m.contract = c.code_1c) s on s.last is not null
    left join app_private.settle_opening op on op.contract = c.code_1c
    where c.partner_1c = any(cps) and app_private.co_ok_1c(c.org_1c)));
end $function$
;
CREATE OR REPLACE FUNCTION app_private.recon_doc_name(meta text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case split_part(meta, ':', 1)
    when 'Документ.РеализацияТоваровУслуг' then 'Видаткова накладна'
    when 'Документ.РеализацияУслугПоПереработке' then 'Акт наданих послуг'
    when 'Документ.ПоступлениеТоваровУслуг' then 'Прибуткова накладна'
    when 'Документ.ПоступлениеТоваровУслугВНТТ' then 'Прибуткова накладна'
    when 'Документ.ПоступлениеИзПереработки' then 'Прибуткова накладна'
    when 'Документ.ВозвратТоваровОтПокупателя' then 'Повернення від покупця'
    when 'Документ.ВозвратТоваровПоставщику' then 'Повернення постачальнику'
    when 'Документ.ВозвратТоваровПоставщикуИзНТТ' then 'Повернення постачальнику'
    when 'Документ.ПлатежноеПоручениеВходящее' then 'Оплата (банк)'
    when 'Документ.ПлатежноеПоручениеИсходящее' then 'Оплата (банк)'
    when 'Документ.ПлатежныйОрдерСписаниеДенежныхСредств' then 'Оплата (банк)'
    when 'Документ.ПриходныйКассовыйОрдер' then 'Оплата (готівка)'
    when 'Документ.РасходныйКассовыйОрдер' then 'Оплата (готівка)'
    when 'Документ.КорректировкаДолга' then 'Коригування боргу'
    else 'Документ' end
$function$
;
CREATE OR REPLACE FUNCTION app_private.recon_snap(p_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.recon_items%rowtype; tf timestamptz; te timestamptz; v_open numeric; v_rows jsonb; v_d numeric; v_c numeric;
begin
  select * into r from public.recon_items where id = p_id for update;
  if not found or r.kind <> 'month' then return; end if;
  tf := r.period_from::timestamp at time zone 'Europe/Kyiv';
  te := (r.period_to + 1)::timestamp at time zone 'Europe/Kyiv';
  v_open := app_private.recon_bal(r.contract, tf)
          + coalesce((select sum(amt) from app_private.settle_mov where contract = r.contract and at >= tf and at < te and doc like 'Остаток:%'), 0);
  select coalesce(jsonb_agg(jsonb_build_object('at', (x.at at time zone 'Europe/Kyiv')::date, 'doc', x.doc, 'name', app_private.recon_doc_name(x.doc),
           'no', d.data->>'Номер', 'd', case when x.amt > 0 then x.amt else 0 end, 'c', case when x.amt < 0 then -x.amt else 0 end) order by x.at, x.doc), '[]'),
         coalesce(sum(case when x.amt > 0 then x.amt end), 0), coalesce(sum(case when x.amt < 0 then -x.amt end), 0)
    into v_rows, v_d, v_c
  from (select doc, min(at) at, sum(amt) amt from app_private.settle_mov
        where contract = r.contract and at >= tf and at < te and doc not like 'Остаток:%' group by doc having sum(amt) <> 0) x
  left join public.onec_raw d on d.meta = split_part(x.doc, ':', 1) and d.id = split_part(x.doc, ':', 2);
  update public.recon_items set opening = v_open, debit = v_d, credit = v_c, closing = v_open + v_d - v_c, rows = v_rows, snap_at = now(), updated_at = now()
   where id = p_id;
end $function$
;
-- долги снова только по документам один-эс: движения ордеров сайта убрать, а пропущенные кассовые документы один-эс перечитать
insert into app_private.settle_dirty(contract) select distinct contract from app_private.settle_mov where doc like 'Касса:%' on conflict do nothing;
delete from app_private.settle_mov where doc like 'Касса:%';
do $$ begin if to_regclass('app_private.cash_1c') is not null then execute $q$
  update app_private.settle_state st set wm_at = z.at - interval '1 microsecond', wm_key = ''
    from (select min(r.at) at from public.onec_raw r where r.kind = 'doc' and r.meta in ('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер')
            and (r.id in (select uid from app_private.cash_1c)
              or exists (select 1 from app_private.onec_cash_desks m where m.till_date is not null and m.kassa_1c = r.data->>'Касса' and r.doc_at >= (m.till_date::timestamp at time zone 'Europe/Kyiv')))) z
   where st.id = 1 and z.at <= st.wm_at $q$; end if; end $$;
drop function if exists public.cash_1c(jsonb), public.exchange_cash_queue(text, integer), public.exchange_cash_ack(text);
do $$ declare f text; begin
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app_private' and (p.proname like 'cash\_1c%' or p.proname in ('cash_transfer_save_1c', 'settle_apply', 'settle_recheck')) loop execute format('drop function %s', f); end loop;
  -- kyiv_day общая: с 27.12.2026 на ней держится и «Табель по сменам». Убираем, только если она больше никому не нужна
  if not exists (select 1 from pg_proc p where p.prosrc like '%kyiv\_day%') then drop function if exists app_private.kyiv_day(timestamptz); end if;
  if to_regclass('app_private.cash_1c') is not null then
    if not exists (select 1 from app_private.cash_1c) and not exists (select 1 from app_private.cash_1c_map) then drop table app_private.cash_1c, app_private.cash_1c_cfg, app_private.cash_1c_map;
    else update app_private.cash_1c_cfg set send = false where id = 1; end if;
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'cash_ops' and column_name = 'shop_1c') then
    if not exists (select 1 from public.cash_ops where shop_1c is not null) then alter table public.cash_ops drop column shop_1c; end if;
  end if;
end $$;
commit;
