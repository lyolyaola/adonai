-- Отмеченные накладные уходят в один-эс такими, как их отметили (Оля, 28.12.2026: «Передай про накладные»). Отправку не включает, очередь не трогает, данные не меняет.
-- Когда кассу ведёт сайт, отметки из черновиков дня ложатся в расшифровку ордера (cash_split), а она уходит в один-эс строками «накладная, сумма» (cash_1c_doc).
-- 1) Накладная, которую сайт считает погашенной старым авансом, раньше молча становилась авансом. Теперь остаётся накладной, пока её не оплатили другим ордером по этой же накладной;
--    при правке ордера уже принятая отметка тоже не теряется.
-- 2) Накладная по новому договору брала бы счета другого договора. Теперь ордер ждёт с причиной «такого ордера ещё не было», как и без накладных.
-- 3) В черновиках дня у проведённого ордера видны его накладные.
-- Ставить после 20261231_cash_z_bills и 20261231_cash_1c_flags. Повтор безопасен. Откат: supabase/ops/cash_bills_1c/rollback.sql
begin;
-- сколько ещё можно оплатить по самой накладной: её сумма минус возвраты и оплаты, где названа именно она
create or replace function app_private.cash_split_room(p_contract text, p_doc text, p_op bigint) returns numeric language sql stable security definer set search_path to '' as $$
  select greatest(coalesce(sum(m.amt), 0), 0) from app_private.settle_mov m where m.contract = p_contract and (m.doc = p_doc or m.ref = p_doc and m.amt < 0) and m.doc is distinct from 'Касса:' || p_op $$;
create or replace function app_private.cash_split_now(p_op bigint) returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_agg(jsonb_build_object('contract', s.contract, 'doc', s.doc, 'amt', s.amt) order by s.line) from app_private.cash_split s where s.op_id = p_op and s.off_at is null $$;
revoke all on function app_private.cash_split_room(text, text, bigint), app_private.cash_split_now(bigint) from public, anon, authenticated;
do $do$
declare e record; d text; n int;
begin
  for e in select * from (values
    (1, 'app_private.cash_fast_fn(jsonb)', $a$jsonb_build_object('split', x->'split', 'split_over', true)$a$, $b$jsonb_build_object('split', x->'split', 'split_over', true, 'split_doc', true)$b$),
    (2, 'app_private.cash_split_apply(bigint, jsonb)', $a$      dt := app_private.cash_split_debt(x.contract, x.doc, null);
$a$, $b$      dt := app_private.cash_split_debt(x.contract, x.doc, null);
      if x.amt > dt then  -- накладную отметил человек: берём её, а не аванс, пока её не оплатили другим ордером именно по этой накладной
        dt := greatest(dt, least(app_private.cash_split_room(x.contract, x.doc, p_op), case when coalesce((p->>'split_doc')::boolean, false) then x.amt
          else (select sum((e->>'amt')::numeric) from jsonb_array_elements(now_l) e where e->>'contract' = x.contract and e->>'doc' = x.doc) end)); end if;
$b$),
    (3, 'app_private.cash_1c_doc(bigint)', $a$      if (select count(distinct s.contract) from app_private.cash_split s where s.op_id = o.id and s.off_at is null) > 1 then return$a$, $b$      if smp.lv < 3 or (select count(distinct s.contract) from app_private.cash_split s where s.op_id = o.id and s.off_at is null) > 1 then return$b$),
    (4, 'app_private.cash_day_fn(jsonb)', $a$'bills', app_private.cash_wait_bills(x.split), 'cancelled_at', o.cancelled_at$a$, $b$'bills', app_private.cash_wait_bills(coalesce(x.split, app_private.cash_split_now(o.id))), 'cancelled_at', o.cancelled_at$b$)
  ) v(i, fn, a, b) order by i loop
    d := pg_get_functiondef(e.fn::regprocedure); continue when position(e.b in d) > 0;
    n := (length(d) - length(replace(d, e.a, ''))) / length(e.a);
    if n <> 1 then raise exception '%: место для правки найдено % раз', e.fn, n; end if;
    execute replace(d, e.a, e.b);
  end loop;
end $do$;
commit;
notify pgrst, 'reload schema';
