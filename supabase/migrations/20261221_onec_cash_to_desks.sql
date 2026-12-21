-- Кассовые документы один-эс (ПКО/РКО) → касса Адоная (Оля Dec 21: «Мы внесем все документы. И остаток сам будет»).
-- Первой — «касса Киоски» (= Кременчуг/Кременчук). Один-эс главный: документ меняется/отменяется вместе с один-эс.
alter table public.cash_ops
  add column if not exists onec_id text,
  add column if not exists onec_no text,
  add column if not exists onec_op text,
  add column if not exists contract_1c text,
  add column if not exists onec jsonb,
  add column if not exists onec_at timestamptz;
create unique index if not exists cash_ops_onec_id on public.cash_ops (onec_id) where onec_id is not null;

create table if not exists app_private.onec_cash_desks (
  kassa_1c text primary key,      -- 'Справочник.Кассы:<guid>'
  desk_id uuid not null references public.cash_desks(id),
  from_date date not null default date '2026-01-01',
  note text);
insert into app_private.onec_cash_desks (kassa_1c, desk_id, note)
values ('Справочник.Кассы:f37ac918-b70d-11e9-dd8e-92f7859069d6', '77725363-5193-4ec5-ad2e-f8475e8ba6c6', 'касса Киоски = Кременчук (Оля Dec 21)')
on conflict (kassa_1c) do nothing;

-- Тихий режим журнала изменений для массового переноса (одна итоговая запись вместо тысяч).
create or replace function app_private.audit_row()
 returns trigger language plpgsql security definer set search_path to ''
as $function$
declare
  o jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  n jsonb := case when tg_op in ('UPDATE', 'INSERT') then to_jsonb(new) end;
  skip text[] := coalesce(string_to_array(nullif(tg_argv[1], ''), ','), '{}') || array['updated_at'];
  k text; od jsonb := '{}'; nd jsonb := '{}'; rid text; w record;
begin
  if coalesce(current_setting('app.no_audit', true), '') = 'on' then return null; end if;
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(n) loop
      if not (k = any (skip)) and (o -> k) is distinct from (n -> k) then
        od := od || jsonb_build_object(k, o -> k); nd := nd || jsonb_build_object(k, n -> k);
      end if;
    end loop;
    if nd = '{}'::jsonb then return null; end if;
    o := od; n := nd;
  else
    for k in select unnest(skip) loop o := o - k; n := n - k; end loop;
  end if;
  rid := case tg_table_name
    when 'counterparty_accounts' then coalesce(n ->> 'counterparty_id', o ->> 'counterparty_id', to_jsonb(coalesce(new, old)) ->> 'counterparty_id') || ':' || coalesce(to_jsonb(coalesce(new, old)) ->> 'iban', '')
    when 'app_users' then to_jsonb(coalesce(new, old)) ->> 'user_id'
    else to_jsonb(coalesce(new, old)) ->> 'id' end;
  select * into w from app_private.audit_who();
  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, old_data, new_data)
  values (w.uid, w.uname, tg_argv[0], tg_table_name, rid, lower(tg_op), o, n);
  return null;
end $function$;

-- Номер документа Адоная не тратим на документы один-эс: у них свой номер (onec_no).
create or replace function app_private.cash_doc_no()
 returns trigger language plpgsql set search_path to ''
as $function$
begin
  if tg_op = 'INSERT' then
    new.doc_no := case when new.bank_tx_id is not null or new.onec_id is not null then null
      when new.direction = 'in' then nextval('public.cash_in_no_seq') else nextval('public.cash_out_no_seq') end;
  else
    if new.direction is distinct from old.direction then
      raise exception using errcode = '22023', message = 'direction_locked';
    end if;
    new.doc_no := old.doc_no;
  end if;
  return new;
end $function$;

create or replace function app_private.onec_ref(t text) returns text language sql immutable as $$
  select case when t is null or t = '' or t like '%00000000-0000-0000-0000-000000000000' then null else t end $$;

create or replace function app_private.onec_name(t text) returns text language sql stable set search_path to '' as $$
  select coalesce(r.data->>'Наименование', r.data->>'Description')
  from public.onec_raw r where r.meta = split_part(t, ':', 1) and r.id = split_part(t, ':', 2) $$;

-- Разбор одного документа в поля кассы.
create or replace function app_private.onec_cash_row(r public.onec_raw, d uuid)
 returns public.cash_ops language plpgsql stable set search_path to ''
as $function$
declare c public.cash_ops; vo text; cp text; who text;
begin
  vo := split_part(r.data->>'ВидОперации', ':', 2);
  c.desk_id := d; c.op_at := r.doc_at;
  c.direction := case when r.meta = 'Документ.ПриходныйКассовыйОрдер' then 'in' else 'out' end;
  c.amount := (r.data->>'СуммаДокумента')::numeric;
  c.kind := case when c.direction = 'in' then case
      when vo = 'ОплатаПокупателя' then 'buyer' when vo like '%РозничнаяВыручка%' then 'retail'
      when vo like '%Подотчетник%' then 'accountable_return' when vo like '%ВозвратДенежныхСредствПоставщик%' then 'supplier_return'
      when vo like '%ВБанке%' or vo like '%ИзБанка%' then 'from_bank' when vo like '%ВозвратЗайма%' then 'loan_return'
      when vo like '%Займ%' or vo like '%Кредит%' then 'loan_in' else 'other_in' end
    else case
      when vo = 'ОплатаПоставщику' then 'supplier' when vo like '%ВозвратДенежныхСредствПокупател%' then 'buyer_refund'
      when vo like '%Подотчетнику%' then 'accountable' when vo like '%ЗаработнойПлат%' or vo like '%Зарплат%' then 'salary'
      when vo like '%ВБанк%' then 'to_bank' when vo like '%Займ%' then 'loan_out' else 'other_out' end end;
  cp := app_private.onec_ref(r.data->>'Контрагент');
  select p.counterparty_id into c.counterparty_id from public.onec_partners p where p.code_1c = split_part(cp, ':', 2);
  who := nullif(trim(coalesce(r.data->>'ПринятоОт', r.data->>'Выдать', '')), '');
  c.counterparty_name := coalesce((select x.name from public.counterparties x where x.id = c.counterparty_id),
    app_private.onec_name(cp), who, app_private.onec_name(app_private.onec_ref(r.data->>'Подразделение')));
  select o.company_id into c.company_id from public.onec_orgs o where o.code_1c = split_part(r.data->>'Организация', ':', 2);
  c.purpose := left(concat_ws(' · ', nullif(trim(r.data->>'Основание'), ''), nullif(trim(r.data->>'Комментарий'), '')), 500);
  c.acc := case when (r.data->>'ОтражатьВБухгалтерскомУчете')::boolean then 'both' else 'mgmt' end;
  c.onec_id := r.id; c.onec_no := r.data->>'Номер'; c.onec_op := vo;
  c.contract_1c := split_part(app_private.onec_ref(r.data->>'ДоговорКонтрагента'), ':', 2);
  c.onec := jsonb_strip_nulls(jsonb_build_object(
    'who', who,
    'dept', app_private.onec_name(app_private.onec_ref(r.data->>'Подразделение')),
    'item', app_private.onec_name(app_private.onec_ref(r.data->>'СтатьяДвиженияДенежныхСредств')),
    'resp', app_private.onec_name(app_private.onec_ref(r.data->>'Ответственный')),
    'pays', (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                'doc', coalesce(app_private.onec_ref(x->>'ДокументРасчетовСКонтрагентом'), app_private.onec_ref(x->>'Сделка')),
                'contract', split_part(app_private.onec_ref(x->>'ДоговорКонтрагента'), ':', 2),
                'item', app_private.onec_name(app_private.onec_ref(x->>'СтатьяДвиженияДенежныхСредств')),
                'sum', (x->>'СуммаПлатежа')::numeric)) order by (x->>'НомерСтроки')::int)
             from jsonb_array_elements(coalesce(r.data->'ТЧ.РасшифровкаПлатежа', '[]')) x)));
  c.onec_at := r.at;
  c.entered_by_name := 'Один-эс' || coalesce(': ' || (c.onec->>'resp'), '');
  return c;
end $function$;

-- Перенос: новые, изменённые и снятые в один-эс. Вызывается кроном.
create or replace function app_private.onec_cash_sync(p_limit int default 3000)
 returns jsonb language plpgsql security definer set search_path to ''
as $function$
declare r record; c public.cash_ops; ex bigint; nn int := 0; nu int := 0; nl int := 0; nx int := 0;
begin
  perform set_config('app.no_audit', 'on', true);
  for r in
    select o, m.desk_id
    from public.onec_raw o join app_private.onec_cash_desks m on m.kassa_1c = o.data->>'Касса'
    left join public.cash_ops q on q.onec_id = o.id
    where o.meta in ('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер')
      and o.doc_at >= (m.from_date::timestamp at time zone 'Europe/Kyiv')
      and ((q.id is null and not o.removed and (o.data->>'СуммаДокумента')::numeric > 0)
        or (q.id is not null and q.onec_at is distinct from o.at))
    order by o.doc_at limit p_limit
  loop
    c := app_private.onec_cash_row(r.o, r.desk_id);
    select q.id into ex from public.cash_ops q where q.onec_id = (r.o).id;
    if ex is null then
      -- уже пришло из банка само (снятие/взнос наличных) — привязываем, не дублируем
      if c.kind in ('from_bank', 'to_bank') then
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
end $function$;

revoke all on function app_private.onec_cash_sync(int) from public;
