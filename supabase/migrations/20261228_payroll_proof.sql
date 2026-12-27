-- Проверка Дота за 26.12.2026: «выдано» по ведомости — только РКО, привязанный к заявке. РКО, у которого совпала лишь сумма, — не доказательство:
-- его сумма отдаётся отдельно (maybe), сайт просит проверить ордер. Только чтение, данные не меняются. Откат: supabase/ops/payroll_proof/rollback.sql
begin;
do $do$
declare e record; d text; n int; fn regprocedure := to_regprocedure('app_private.payroll_pays__raw(date)');
begin
  if fn is null then raise exception 'нет функции app_private.payroll_pays__raw(date)'; end if;
  for e in select * from (values
    ($a$'closed', c.closed, 'paid', case when not c.closed then coalesce((select sum(p.amt) from sh p where p.k = n.k), 0) end,$a$,
      $b$'closed', c.closed, 'paid', case when not c.closed then coalesce((select sum(p.amt) from sh p where p.k = n.k and p.how = 'req'), 0) end,
        'maybe', case when not c.closed then coalesce((select sum(p.amt) from sh p where p.k = n.k and p.how = 'sum'), 0) end,$b$)
  ) v(a, b) loop
    d := pg_get_functiondef(fn);
    continue when position(e.b in d) > 0;
    n := (length(d) - length(replace(d, e.a, ''))) / length(e.a);
    if n <> 1 then raise exception '%: место для правки найдено % раз: %', fn, n, left(e.a, 60); end if;
    execute replace(d, e.a, e.b);
  end loop;
end $do$;
commit;
