-- Откат 20261231_cash_zz_bills_1c.sql. Повторять можно. Уже записанные расшифровки остаются.
begin;
do $do$
declare e record; d text; n int;
begin
  for e in select * from (values
    (1, 'app_private.cash_fast_fn(jsonb)', $a$jsonb_build_object('split', x->'split', 'split_over', true, 'split_doc', true)$a$, $b$jsonb_build_object('split', x->'split', 'split_over', true)$b$),
    (2, 'app_private.cash_split_apply(bigint, jsonb)', $a$      dt := app_private.cash_split_debt(x.contract, x.doc, null);
      if x.amt > dt then  -- накладную отметил человек: берём её, а не аванс, пока её не оплатили другим ордером именно по этой накладной
        dt := greatest(dt, least(app_private.cash_split_room(x.contract, x.doc, p_op), case when coalesce((p->>'split_doc')::boolean, false) then x.amt
          else (select sum((e->>'amt')::numeric) from jsonb_array_elements(now_l) e where e->>'contract' = x.contract and e->>'doc' = x.doc) end)); end if;
$a$, $b$      dt := app_private.cash_split_debt(x.contract, x.doc, null);
$b$),
    (3, 'app_private.cash_1c_doc(bigint)', $a$      if smp.lv < 3 or (select count(distinct s.contract) from app_private.cash_split s where s.op_id = o.id and s.off_at is null) > 1 then return$a$, $b$      if (select count(distinct s.contract) from app_private.cash_split s where s.op_id = o.id and s.off_at is null) > 1 then return$b$),
    (4, 'app_private.cash_day_fn(jsonb)', $a$'bills', app_private.cash_wait_bills(coalesce(x.split, app_private.cash_split_now(o.id))), 'cancelled_at', o.cancelled_at$a$, $b$'bills', app_private.cash_wait_bills(x.split), 'cancelled_at', o.cancelled_at$b$)
  ) v(i, fn, a, b) order by i loop
    d := pg_get_functiondef(e.fn::regprocedure); continue when position(e.a in d) = 0;
    n := (length(d) - length(replace(d, e.a, ''))) / length(e.a);
    if n <> 1 then raise exception '%: место для отката найдено % раз', e.fn, n; end if;
    execute replace(d, e.a, e.b);
  end loop;
end $do$;
drop function if exists app_private.cash_split_room(text, text, bigint);
drop function if exists app_private.cash_split_now(bigint);
commit;
notify pgrst, 'reload schema';
