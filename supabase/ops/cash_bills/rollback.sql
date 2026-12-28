-- Откат 20261231_cash_z_bills.sql: касса снова не принимает и не показывает накладные. Столбец cash_wait.split остаётся: в нём выбор людей. Повторять можно.
begin;
do $do$
declare e record; d text; n int;
begin
  for e in select * from (values
    (1, 'app_private.cash_draft_clean(jsonb)', $a$     or (e.key = 'auto' and$a$, $b$     or (e.key = 'split' and jsonb_typeof(e.value) = 'array' and length(e.value::text) < 20000)
     or (e.key = 'auto' and$b$),
    (2, 'app_private.cash_fast_fn(jsonb)', $a$'point', x->>'pt')$a$, $b$'point', x->>'pt', 'split', x->'split')$b$),
    (3, 'app_private.cash_fast_fn(jsonb)', $a$        || case when x->>'kind' = 'retail' and v_nm is not null then jsonb_build_object('shop_1c'$a$, $b$        || case when jsonb_typeof(x->'split') = 'array' then jsonb_build_object('split', x->'split', 'split_over', true) else '{}'::jsonb end
        || case when x->>'kind' = 'retail' and v_nm is not null then jsonb_build_object('shop_1c'$b$),
    (4, 'app_private.cash_wait_add(uuid,jsonb)', $a$declare v_id bigint; v_desk uuid$a$, $b$declare v_id bigint; v_split jsonb; v_desk uuid$b$),
    (5, 'app_private.cash_wait_add(uuid,jsonb)', $a$  -- договор и статья, как в один-эс: выбранные человеком$a$, $b$  v_split := app_private.cash_bills_clean(v_desk, v_co, v_kind, v_cp, v_amt, p->'split');  -- какие накладные закрывает эта оплата
  if v_split is not null then v_ct := app_private.cash_bills_ct(v_split); end if;
  -- договор и статья, как в один-эс: выбранные человеком$b$),
    (6, 'app_private.cash_wait_add(uuid,jsonb)', $a$insert into app_private.cash_wait (via_name,$a$, $b$insert into app_private.cash_wait (split, via_name,$b$),
    (7, 'app_private.cash_wait_add(uuid,jsonb)', $a$  values (v_via,$a$, $b$  values (v_split, v_via,$b$),
    (8, 'app_private.cash_wait_row(app_private.cash_wait)', $a$'matched_by', w.matched_by_name)$a$, $b$'matched_by', w.matched_by_name, 'pays', app_private.cash_wait_bills(w.split))$b$),
    (9, 'app_private.cash_wait_fn(jsonb)', $a$'matched_by', m.matched_by_name, 'matched_at', m.matched_at)$a$, $b$'matched_by', m.matched_by_name, 'matched_at', m.matched_at, 'pays', app_private.cash_wait_bills(m.split))$b$),
    (10, 'app_private.cash_wait_fn(jsonb)', $a$  elsif act = 'split' then$a$, $b$  elsif act = 'bills' then     -- накладные к ордеру, который ещё ждёт: могли прийти из один-эс позже денег
    if w.op_id is not null then raise exception using errcode = '22023', message = 'wait_paired'; end if;
    w.split := app_private.cash_bills_clean(w.desk_id, w.company_id, w.kind, w.counterparty_id, w.amount, p->'split');
    update app_private.cash_wait set split = w.split, contract_1c = coalesce(app_private.cash_bills_ct(w.split), contract_1c), updated_at = now() where id = w.id;
  elsif act = 'split' then$b$),
    (11, 'app_private.cash_day_fn(jsonb)', $a$'cancelled_at', o.cancelled_at, 'cancelled_by_name', o.cancelled_by_name,$a$, $b$'bills', app_private.cash_wait_bills(x.split), 'cancelled_at', o.cancelled_at, 'cancelled_by_name', o.cancelled_by_name,$b$),
    (12, 'app_private.cash_day_fn(jsonb)', $a$'src', 'wait', 'cancelled_at', w.cancelled_at,$a$, $b$'src', 'wait', 'bills', app_private.cash_wait_bills(w.split), 'cancelled_at', w.cancelled_at,$b$)
  ) v(i, fn, a, b) order by i desc loop
    d := pg_get_functiondef(e.fn::regprocedure); n := (length(d) - length(replace(d, e.b, ''))) / length(e.b);
    continue when n = 0; if n <> 1 then raise exception 'откат cash_bills %: %', e.i, e.fn; end if;
    execute replace(d, e.b, e.a);
  end loop;
end $do$;
drop function if exists public.cash_bills(jsonb);
drop function if exists app_private.cash_bills_fn(jsonb);
drop function if exists app_private.cash_wait_bills(jsonb);
drop function if exists app_private.cash_bills_clean(uuid, uuid, text, bigint, numeric, jsonb);
drop function if exists app_private.cash_bills_ct(jsonb);
commit;
notify pgrst, 'reload schema';
