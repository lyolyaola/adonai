-- Откат 20261231_costs_fop.sql. Сначала вернуть файлы сайта, потом это.
-- Возвращается прежний текст отчёта и убирается новая статья, если её никто не поставил вручную (иначе она остаётся в справочнике).
-- Права (GRANT) сохраняются: create or replace их не меняет. Список fop_payee и суммы fop_sheet удаляются вместе с таблицами.
begin;

do $do$
declare fn regprocedure := 'app_private.report_costs(jsonb)'::regprocedure; d text; z record;
begin
  if (select md5(prosrc) from pg_proc where oid = fn) = '0ed66d62836a940401fe05a4313f27d3' then return; end if;
  if (select md5(prosrc) from pg_proc where oid = fn) <> '4ceb91943315d87ccc2eded5570c2117' then raise exception 'costs_fop: живой текст report_costs не тот, что ждали'; end if;
  d := pg_get_functiondef(fn);
  for z in select * from (values
    (1, $q$item_id smallint, counterparty_id bigint) on commit drop;$q$, $q$item_id smallint, counterparty_id bigint, fop boolean, part text) on commit drop;$q$),
    (2, $q$, t.counterparty_id
    from public.bank_transactions t$q$, $q$, t.counterparty_id, co.tax_group is not null
    from public.bank_transactions t$q$),
    (3, $q$
  if v_k is null then
    return json_build_object('from', v_from, 'to', v_to,$q$, $q$
  -- COSTS-FOP: статьи нет — отчёт относит сам; поставленную статью не трогает
  update pg_temp.rc_docs r set item_id = 4 from public.counterparties k where r.src = 'bank' and r.item_id is null and k.id = r.counterparty_id and k.kind = 'budget';
  update pg_temp.rc_docs r set item_id = case when r.purpose ~* 'поповнення\s+зп' then 3 else 13 end from public.counterparties k
    where r.src = 'bank' and r.item_id is null and k.id = r.counterparty_id and k.kind = 'bank' and r.purpose ~* 'поповнення\s+зп|^\s*(донарахування\s+)?ком[іi]с[іi]я';
  update pg_temp.rc_docs r set item_id = (select f.item_id from app_private.fop_item f) where r.src = 'cash' and r.item_id is null
    and (r.purpose ~* '\mза\s+фоп\M' or exists (select 1 from app_private.fop_payee y where y.counterparty_id = r.counterparty_id and (y.amount is null or y.amount = r.amount)));
  -- срез «Из них ФОП»: налоги за самих ФОП, банк их счетов, плата людям
  update pg_temp.rc_docs r set part = case
      when r.fop and r.item_id = 4 and r.purpose ~* 'підпри|^\s*ЄП\M|єдин\S*\s+подат|^\s*ВЗ за\s+\d' then 'tax'
      when r.fop and r.item_id = 13 then 'bank'
      when r.item_id = (select f.item_id from app_private.fop_item f) then 'pay'
      when r.src = 'cash' and r.item_id = 3 and r.purpose ~* '\mфоп\M' then 'pay' end
    where r.item_id is not null;

  if v_k is null then
    return json_build_object('from', v_from, 'to', v_to,
      'fop', coalesce((select json_agg(json_build_object('part', part, 'mon', mon, 'sum', s, 'n', n))
        from (select part, to_char(d, 'YYYY-MM') mon, round(sum(amount), 2) s, count(*) n from pg_temp.rc_docs where part is not null group by 1, 2) g), '[]'::json),
      'fop_sheet', case when v_co is null and v_desk is null and v_acc is null and (app_private.is_owner() or app_private.is_director()) then
        coalesce((select json_agg(json_build_object('mon', to_char(m.m, 'YYYY-MM'), 'people', s.people, 'sum', s.amount, 'of', to_char(s.month, 'YYYY-MM')) order by m.m)
          from generate_series(date_trunc('month', v_from::timestamp), v_to::timestamp, interval '1 month') m(m)
          cross join lateral (select * from app_private.fop_sheet x where x.month <= m.m::date order by x.month desc limit 1) s), '[]'::json) end,$q$),
    (4, $q$when v_k like 'g:%' then i.in_costs and i.grp = substr(v_k, 3)$q$, $q$when v_k like 'g:%' then i.in_costs and i.grp = substr(v_k, 3)
                 when v_k like 'f:%' then r.part is not null and v_k in ('f:all', 'f:' || r.part)$q$)) v(n, b, a) order by n
  loop
    if (length(d) - length(replace(d, z.a, ''))) / length(z.a) <> 1 then raise exception 'costs_fop: место % не найдено', z.n; end if;
    d := replace(d, z.a, z.b);
  end loop;
  execute d;
  if (select md5(prosrc) from pg_proc where oid = fn) <> '0ed66d62836a940401fe05a4313f27d3' then raise exception 'costs_fop: получился не тот текст: %', (select md5(prosrc) from pg_proc where oid = fn); end if;
end $do$;


drop function if exists app_private.fop_sheet_put(date, int, numeric, date);
do $do$ declare v smallint; begin
  if to_regclass('app_private.fop_item') is null then return; end if;
  select item_id into v from app_private.fop_item;
  drop table app_private.fop_item, app_private.fop_payee, app_private.fop_sheet;
  begin
    delete from public.expense_items where id = v;
  exception when foreign_key_violation then update public.expense_items set active = false where id = v; end;
end $do$;

notify pgrst, 'reload schema';
commit;
