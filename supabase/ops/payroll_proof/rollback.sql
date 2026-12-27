-- Откат 20261228_payroll_proof.sql: ордер с совпавшей суммой снова входит в «выдано». Повторять можно.
begin;
do $do$
declare e record; d text; n int; fn regprocedure := to_regprocedure('app_private.payroll_pays__raw(date)');
begin
  if fn is null then return; end if;
  for e in select * from (values
    ($a$'closed', c.closed, 'paid', case when not c.closed then coalesce((select sum(p.amt) from sh p where p.k = n.k), 0) end,$a$,
      $b$'closed', c.closed, 'paid', case when not c.closed then coalesce((select sum(p.amt) from sh p where p.k = n.k and p.how = 'req'), 0) end,
        'maybe', case when not c.closed then coalesce((select sum(p.amt) from sh p where p.k = n.k and p.how = 'sum'), 0) end,$b$)
  ) v(a, b) loop
    d := pg_get_functiondef(fn);
    if position(e.b in d) > 0 then execute replace(d, e.b, e.a); end if;
  end loop;
end $do$;
commit;
