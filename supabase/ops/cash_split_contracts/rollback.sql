-- Откат 20261226_cash_split_contracts.sql: ордер по нескольким договорам снова не отправляется, данные не трогаются.
begin;
do $do$
declare e record; d text;
begin
  for e in select * from (values
    ('app_private.cash_1c_doc(bigint)', $a$> 1 then return jsonb_build_object('err', 'split'); end if;$a$,
      $b$> 1 then return app_private.cash_1c_split_doc(o.id, f, (select m.dst from app_private.cash_1c_map m where m.kind = 'item' and m.src = o.item_id::text), st); end if;$b$),
    -- у строки такого ордера свои договор, статья и образец: «line=сумма накладная|договор|статья|образец»
    ('public.exchange_cash_queue(text,integer)', $a$for x in select e->>'sum' v, e->>'doc' doc from$a$, $b$for x in select e->>'sum' v, e->>'doc' || case when e ? 'contract' then concat('|', e->>'contract', '|', e->>'item', '|', e->>'sample') else '' end doc from$b$),
    -- связали с набранным вручную, а договоры в нём другие: сразу видно «не совпадает»
    ('app_private.cash_1c_fn(jsonb)', $a$acked_at = greatest(now(), r.at)$a$, $b$acked_at = case when app_private.cash_1c_ct_diff(o, r.data) then r.at - interval '1 millisecond' else greatest(now(), r.at) end$b$),
    ('app_private.cash_1c_state(app_private.cash_1c,public.cash_ops)', $a$is distinct from o.amount then k := 'sum'; end if;$a$, $b$is distinct from o.amount then k := 'sum';
      elsif o.cancelled_at is null and app_private.cash_1c_ct_diff(o, r.data) then k := 'ct'; end if;$b$)
  ) v(fn, a, b) loop
    d := pg_get_functiondef(e.fn::regprocedure);
    if position(e.b in d) > 0 then execute replace(d, e.b, e.a); end if;
  end loop;
end $do$;
drop function if exists app_private.cash_1c_split_doc(bigint, jsonb, text, text);
drop function if exists app_private.cash_1c_ct_diff(public.cash_ops, jsonb);
commit;
