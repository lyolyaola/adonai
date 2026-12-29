-- COSTS-FOP: расходы на ФОП в отчёте «Затраты» и блок затрат на Главной (Оля, 29.12.2026: «там, где налоги, туда прибавлять»).
-- 1. Документы, у которых статьи нет, отчёт относит сам: казначейство и налоговая — «Налоги и сборы», комиссия банка — «Банковские услуги»,
--    пополнение зарплатных карт — «Зарплата», плата людям за оформленный на них ФОП — новая статья «Плата за ФОП».
--    Сами документы не меняются. Статья, поставленная человеком или правилом контрагента, всегда главнее.
-- 2. «Из них ФОП» — срез тех же документов, а не добавка: в «Всего затрат» каждый документ стоит один раз.
-- 3. Плата за ФОП, которая идёт через табель, уже сидит в зарплате: на сайт приходит только число людей и сумма за месяц, без имён, и в итог она не прибавляется.
-- Кому и сколько платят за ФОП (app_private.fop_payee), заносится прямо в базе: репозиторий публичный.
begin;

create table if not exists app_private.fop_item (one boolean primary key default true check (one), item_id smallint not null references public.expense_items(id));
create table if not exists app_private.fop_payee (counterparty_id bigint primary key references public.counterparties(id) on delete cascade, amount numeric check (amount > 0));
create table if not exists app_private.fop_sheet (month date primary key check (extract(day from month) = 1), people int not null check (people between 0 and 200),
  amount numeric not null check (amount between 0 and 10000000), read_at date not null);
comment on table app_private.fop_payee is 'Кому платят за оформленный ФОП из кассы. amount пусто: все выплаты этому человеку; число: только выплаты ровно на эту сумму.';
comment on table app_private.fop_sheet is 'Плата за ФОП через табель: людей и сумма за месяц. Уже внутри зарплаты, в «Всего затрат» не прибавляется.';
alter table app_private.fop_item enable row level security;
alter table app_private.fop_payee enable row level security;
alter table app_private.fop_sheet enable row level security;
revoke all on app_private.fop_item, app_private.fop_payee, app_private.fop_sheet from public, anon, authenticated;

do $do$ declare v smallint; begin
  if exists (select 1 from app_private.fop_item) then return; end if;
  select id into v from public.expense_items where name_ru = 'Плата за ФОП';
  if v is null then
    insert into public.expense_items(name_ru, name_uk, name_en, sort, grp, in_costs) values ('Плата за ФОП', 'Плата за ФОП', 'Pay for sole proprietors', 45, 'Персонал и налоги', true) returning id into v;
  end if;
  insert into app_private.fop_item(item_id) values (v);
end $do$;

-- Еженедельный перенос табеля: сколько людей и какая сумма «за ФОП» в этом месяце. Больше из таблицы по ФОП ничего не берётся.
create or replace function app_private.fop_sheet_put(p_month date, p_people int, p_amount numeric, p_read date) returns void language sql set search_path to '' as $$
  insert into app_private.fop_sheet(month, people, amount, read_at) values (p_month, p_people, p_amount, p_read)
  on conflict (month) do update set people = excluded.people, amount = excluded.amount, read_at = excluded.read_at $$;
revoke all on function app_private.fop_sheet_put(date, int, numeric, date) from public, anon, authenticated;

do $do$
declare fn regprocedure := 'app_private.report_costs(jsonb)'::regprocedure; d text; z record;
begin
  if (select md5(prosrc) from pg_proc where oid = fn) = '4ceb91943315d87ccc2eded5570c2117' then return; end if;
  if (select md5(prosrc) from pg_proc where oid = fn) <> '0ed66d62836a940401fe05a4313f27d3' then raise exception 'costs_fop: живой текст report_costs не тот, что ждали'; end if;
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
                 when v_k like 'f:%' then r.part is not null and v_k in ('f:all', 'f:' || r.part)$q$)) v(n, a, b) order by n
  loop
    if (length(d) - length(replace(d, z.a, ''))) / length(z.a) <> 1 then raise exception 'costs_fop: место % не найдено', z.n; end if;
    d := replace(d, z.a, z.b);
  end loop;
  execute d;
  if (select md5(prosrc) from pg_proc where oid = fn) <> '4ceb91943315d87ccc2eded5570c2117' then raise exception 'costs_fop: получился не тот текст: %', (select md5(prosrc) from pg_proc where oid = fn); end if;
end $do$;

notify pgrst, 'reload schema';
commit;
