-- Касса из один-эс, вторая часть: перемещения между кассами (ВнутреннееПеремещениеНаличныхДенежныхСредств)
-- и выплата зарплаты в рознице из кассы. Без них остаток «Кременчука» за 2026 вырастал до 77 млн:
-- выручка уходит в «кассу Юра» перемещениями. Перемещение — не оборот (to_desk / from_desk).

create or replace function app_private.onec_cash_row(r public.onec_raw, d uuid, side text, k text)
 returns public.cash_ops language plpgsql stable set search_path to ''
as $function$
declare c public.cash_ops; vo text; cp text; who text; other text;
begin
  vo := coalesce(nullif(split_part(r.data->>'ВидОперации', ':', 2), ''), split_part(r.meta, '.', 2));
  c.desk_id := d; c.op_at := r.doc_at;
  c.amount := (r.data->>'СуммаДокумента')::numeric;
  if side in ('out', 'in') then
    c.direction := side;
    c.kind := case when side = 'out' then 'to_desk' else 'from_desk' end;
    other := app_private.onec_name(case when side = 'out' then r.data->>'КассаПолучатель' else r.data->>'Касса' end);
    c.counterparty_name := coalesce(other, case when side = 'out' then 'другая касса' else 'другая касса' end);
    c.purpose := case when side = 'out' then 'Перемещение в кассу «' else 'Перемещение из кассы «' end || coalesce(other, '…') || '»'
      || coalesce(' · ' || nullif(trim(r.data->>'Комментарий'), ''), '');
    select o.company_id into c.company_id from public.onec_orgs o
      where o.code_1c = split_part(case when side = 'out' then r.data->>'ОрганизацияОтправитель' else r.data->>'ОрганизацияПолучатель' end, ':', 2);
    who := null;
  elsif side = 'pay' then
    c.direction := 'out'; c.kind := 'salary';
    who := nullif(trim(r.data->>'КраткийСоставДокумента'), '');
    c.counterparty_name := coalesce(who, 'Выплата зарплаты в рознице');
    c.purpose := left(concat_ws(' · ', 'Выплата зарплаты в рознице', nullif(trim(r.data->>'Комментарий'), '')), 500);
    select o.company_id into c.company_id from public.onec_orgs o where o.code_1c = split_part(r.data->>'Организация', ':', 2);
  else
    c.direction := case when r.meta = 'Документ.ПриходныйКассовыйОрдер' then 'in' else 'out' end;
    c.kind := case when c.direction = 'in' then case
        when vo = 'ОплатаПокупателя' then 'buyer' when vo like '%РозничнаяВыручка%' then 'retail'
        when vo like '%Подотчетник%' then 'accountable_return' when vo like '%ВозвратДенежныхСредствПоставщик%' then 'supplier_return'
        when vo like '%ВБанке%' or vo like '%ИзБанка%' then 'from_bank' when vo like '%ВозвратЗайма%' then 'loan_return'
        when vo like '%Займ%' or vo like '%Кредит%' then 'loan_in' else 'other_in' end
      else case
        when vo = 'ОплатаПоставщику' then 'supplier' when vo like '%ВозвратДенежныхСредствПокупател%' then 'buyer_refund'
        when vo like '%Подотчетнику%' then 'accountable' when vo like '%ЗаработнойПлат%' or vo like '%Зарплат%' then 'salary'
        when vo like '%ВБанк%' then 'to_bank' when vo like '%Займ%' or vo like '%Кредит%' then 'loan_out' else 'other_out' end end;
    cp := app_private.onec_ref(r.data->>'Контрагент');
    select p.counterparty_id into c.counterparty_id from public.onec_partners p where p.code_1c = split_part(cp, ':', 2);
    who := nullif(trim(coalesce(r.data->>'ПринятоОт', r.data->>'Выдать', '')), '');
    c.counterparty_name := coalesce((select x.name from public.counterparties x where x.id = c.counterparty_id),
      app_private.onec_name(cp), who, app_private.onec_name(app_private.onec_ref(r.data->>'Подразделение')));
    select o.company_id into c.company_id from public.onec_orgs o where o.code_1c = split_part(r.data->>'Организация', ':', 2);
    c.purpose := left(concat_ws(' · ', nullif(trim(r.data->>'Основание'), ''), nullif(trim(r.data->>'Комментарий'), '')), 500);
    c.contract_1c := split_part(app_private.onec_ref(r.data->>'ДоговорКонтрагента'), ':', 2);
  end if;
  c.acc := case when coalesce((r.data->>'ОтражатьВБухгалтерскомУчете')::boolean, false) then 'both' else 'mgmt' end;
  c.onec_id := k; c.onec_no := r.data->>'Номер'; c.onec_op := vo;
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

create or replace function app_private.onec_cash_sync(p_limit int default 3000)
 returns jsonb language plpgsql security definer set search_path to ''
as $function$
declare r record; c public.cash_ops; ex bigint; nn int := 0; nu int := 0; nl int := 0; nx int := 0;
begin
  perform set_config('app.no_audit', 'on', true);
  for r in
    with src as (
      select o, m.desk_id, m.from_date, null::text side, o.id k from public.onec_raw o
        join app_private.onec_cash_desks m on m.kassa_1c = o.data->>'Касса'
        where o.meta in ('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер')
      union all
      select o, m.desk_id, m.from_date, 'out', o.id || ':out' from public.onec_raw o
        join app_private.onec_cash_desks m on m.kassa_1c = o.data->>'Касса'
        where o.meta = 'Документ.ВнутреннееПеремещениеНаличныхДенежныхСредств'
      union all
      select o, m.desk_id, m.from_date, 'in', o.id || ':in' from public.onec_raw o
        join app_private.onec_cash_desks m on m.kassa_1c = o.data->>'КассаПолучатель'
        where o.meta = 'Документ.ВнутреннееПеремещениеНаличныхДенежныхСредств'
      union all
      select o, m.desk_id, m.from_date, 'pay', o.id from public.onec_raw o
        join app_private.onec_cash_desks m on m.kassa_1c = o.data->>'БанковскийСчетКасса'
        where o.meta = 'Документ.ВыплатаЗарплатыВРознице'
    )
    select s.o, s.desk_id, s.side, s.k from src s
    left join public.cash_ops q on q.onec_id = s.k
    where (s.o).doc_at >= (s.from_date::timestamp at time zone 'Europe/Kyiv')
      and ((q.id is null and not (s.o).removed and ((s.o).data->>'СуммаДокумента')::numeric > 0)
        or (q.id is not null and q.onec_at is distinct from (s.o).at))
    order by (s.o).doc_at limit p_limit
  loop
    c := app_private.onec_cash_row(r.o, r.desk_id, r.side, r.k);
    select q.id into ex from public.cash_ops q where q.onec_id = r.k;
    if ex is null then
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

-- Следующая выгрузка один-эс: все документы с 01.01.2026 (кассовые уже пришли), полностью (Оля Dec 21, тариф Pro).
update app_private.exchange_1c_settings set raw_skip = '{}', updated_at = now() where id = 1;
