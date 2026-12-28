-- Касса у помощника и в графиках: отбор и разрез по организации (дополнение к v226).
-- Было: фильтр company в наборе cash молча не действовал, и на «касса по организации …» приходила сумма по всем; в cash_plan так же.
-- Стало: cash умеет company (отбор и группировка); cash_plan на отбор по организации отвечает понятной ошибкой: ожидаемое считается по кассам.
-- Кто что видит, не меняется: условия прав в cash_chart_rows прежние. Повтор безопасен. Откат: supabase/ops/cash_company/rollback.sql
begin;
insert into app_private.fn_snapshot(tag, fn, def)
select 'cash_company_20261228', p.oid::regprocedure, pg_get_functiondef(p.oid) from pg_proc p
 where p.oid = 'app_private.app_chart_query__raw(jsonb)'::regprocedure and not exists (select 1 from app_private.fn_snapshot where tag = 'cash_company_20261228')
on conflict (tag, fn) do nothing;

-- те же ордера и те же права, что у cash_chart_rows, плюс организация ордера; прежняя функция остаётся как есть
create or replace function app_private.cash_chart_rows_co(p_from date, p_to date, p_q text)
returns table(d date, desk text, counterparty text, direction text, person text, internal boolean, amount numeric, company text, company_code text)
language plpgsql stable security definer set search_path to '' as $$
declare v_dk uuid[]; v_ck uuid[]; v_free boolean; v_iban boolean;
begin
  if auth.uid() is null or not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  v_dk := array(select k.id from public.cash_desks k where app_private.desk_ok(k.id));
  v_ck := array(select c.id from public.bank_companies c where app_private.co_ok(c.id));
  v_free := app_private.acc_view('data.free_text'); v_iban := app_private.see_iban();
  return query select app_private.kyiv_day(o.op_at), k.name, coalesce(nullif(coalesce(cp.name, o.counterparty_name, o.onec->>'who'), ''), '—'), o.direction, coalesce(o.entered_by_name, '—'),
      app_private.cash_kind_internal(o.kind), o.amount, coalesce(b.name, '—'), b.tax_id
    from public.cash_ops o join public.cash_desks k on k.id = o.desk_id left join public.counterparties cp on cp.id = o.counterparty_id left join public.bank_companies b on b.id = o.company_id
    where o.desk_id = any(v_dk) and (o.company_id is null or o.company_id = any(v_ck)) and o.cancelled_at is null
      and o.op_at >= p_from::timestamp at time zone 'Europe/Kyiv' and o.op_at < (p_to + 1)::timestamp at time zone 'Europe/Kyiv'
      and (p_q is null or v_free and (case when v_iban then o.purpose else app_private.mask_acc_text(o.purpose) end) ilike p_q);
end $$;
revoke all on function app_private.cash_chart_rows_co(date, date, text) from public, anon;
grant execute on function app_private.cash_chart_rows_co(date, date, text) to authenticated;

do $do$
declare s text := pg_get_functiondef('app_private.app_chart_query__raw(jsonb)'::regprocedure); r text[]; k integer; begin
  if position('cash_chart_rows_co(' in s) > 0 then return; end if;   -- уже стоит
  foreach r slice 1 in array array[
    [$a$select o.d, o.desk, o.counterparty, o.direction, o.person, case when o.internal$a$, $b$select o.d, o.company, o.desk, o.counterparty, o.direction, o.person, case when o.internal$b$],
    [$a$from app_private.cash_chart_rows($1, $2, $7) o
      where ($5::text is null$a$, $b$from app_private.cash_chart_rows_co($1, $2, $7) o
      where ($3::text is null or o.company_code = $3) and ($4::text is null or o.company ilike $4) and ($5::text is null$b$],
    [$a${"desk":"desk","counterparty":"counterparty","direction":"direction","person":"person","internal":"internal"}$a$, $b${"company":"company","desk":"desk","counterparty":"counterparty","direction":"direction","person":"person","internal":"internal"}$b$],
    [$a$  elsif ds = 'cash_plan' then$a$, $b$  elsif ds = 'cash_plan' then
    if p_company is not null or p_compname is not null then raise exception 'cash_plan has no company filter' using hint = 'expected money is counted by cash desk, use filters.desk or x desk'; end if;$b$]
  ] loop
    k := (length(s) - length(replace(s, r[1], ''))) / length(r[1]);
    if k <> 1 then raise exception 'cash_company: место найдено % раз, нужно ровно одно: %', k, left(r[1], 60); end if;
    s := replace(s, r[1], r[2]);
  end loop;
  execute s;
end $do$;
notify pgrst, 'reload schema';
commit;
