-- 22.12 (Оля: «база совсем не загружается… хотела, чтобы она была быстрой»): проверены все разделы, что читают
-- документы. Дольше 2 с было три места, все ускорены без изменения результата:
--  * «Отчёты → Затраты» за год 22 с → 1,6 с: ключ правила статьи считался на каждую пару «платёж × правило».
--  * «Заявки на расходы» (spend_sources) 5 с → 0,4 с: дата последнего движения — один проход на все счета.
--  * «Кассовая книга» за год 8 с → 0,5 с: итоги и строки дня собираются один раз, а не заново для каждого дня.

do $do$
declare s text;
begin
  s := pg_get_functiondef('app_private.report_costs'::regproc);
  s := replace(s, E'\n    left join public.item_rules r on r.key = app_private.tx_item_key(t.source_osnd, t.counterparty_id)', '');
  s := replace(s, 'coalesce(bi.item_id, r.item_id), t.counterparty_id',
    'coalesce(bi.item_id, (select r.item_id from public.item_rules r where r.key = app_private.tx_item_key(t.source_osnd, t.counterparty_id))), t.counterparty_id');
  execute s;

  s := pg_get_functiondef('app_private.spend_sources'::regproc);
  s := replace(s, '(select max(o.op_date) from public.site_operations o where o.account = c.account) last_op', 'lo.last_op');
  s := replace(s, 'left join public.bank_balances b on b.account = c.account',
    'left join public.bank_balances b on b.account = c.account
            left join (select o.account, max(o.op_date) last_op from public.site_operations o group by 1) lo on lo.account = c.account');
  execute s;

  s := pg_get_functiondef('app_private.cash_book'::regproc);
  s := replace(s, $a$    ), dd as (
      select dy.dday,
        v_open + coalesce((select sum(case when a.direction = 'in' then a.amount else -a.amount end) from a where a.dday < dy.dday), 0) opening,
        coalesce((select sum(o.amount) from o where o.dday = dy.dday and o.direction = 'in'), 0) income,
        coalesce((select sum(o.amount) from o where o.dday = dy.dday and o.direction = 'out'), 0) expense,
        v_open + coalesce((select sum(case when a.direction = 'in' then a.amount else -a.amount end) from a where a.dday <= dy.dday), 0) closing
      from days dy
    )$a$, $a$    ), an as (
      select a.dday, sum(case when a.direction = 'in' then a.amount else -a.amount end) net from a group by a.dday
    ), og as (
      select o.dday, coalesce(sum(o.amount) filter (where o.direction = 'in'), 0) income, coalesce(sum(o.amount) filter (where o.direction = 'out'), 0) expense,
        json_agg(json_build_object('id', o.id, 'doc_no', o.doc_no, 'bank_doc', o.bank_doc, 'direction', o.direction, 'kind', o.kind, 'op_at', o.op_at,
              'who', o.who, 'company', o.company, 'purpose', o.purpose, 'amount', o.amount, 'auto', o.auto, 'signs', o.signs) order by o.op_at, o.id) rows
      from o group by o.dday
    ), dd as (
      select dy.dday,
        v_open + coalesce((select sum(an.net) from an where an.dday < dy.dday), 0) opening,
        coalesce(og.income, 0) income,
        coalesce(og.expense, 0) expense,
        v_open + coalesce((select sum(an.net) from an where an.dday <= dy.dday), 0) closing,
        og.rows
      from days dy left join og on og.dday = dy.dday
    )$a$);
  s := replace(s, $a$          'rows', coalesce((select json_agg(json_build_object('id', o.id, 'doc_no', o.doc_no, 'bank_doc', o.bank_doc, 'direction', o.direction, 'kind', o.kind, 'op_at', o.op_at,
              'who', o.who, 'company', o.company, 'purpose', o.purpose, 'amount', o.amount, 'auto', o.auto, 'signs', o.signs) order by o.op_at, o.id) from o where o.dday = dd.dday), '[]'::json),$a$,
    $a$          'rows', coalesce(dd.rows, '[]'::json),$a$);
  execute s;
end $do$;
alter function app_private.cash_book(jsonb) set work_mem = '48MB';
