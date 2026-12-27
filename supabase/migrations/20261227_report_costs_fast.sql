-- «Отчёты → Затраты» считается быстрее (Оля, 27.12.2026: «Ускорить отчёт»): за год было 7–8 с при пределе 8 с, отчёт иногда не открывался.
-- Меняется только способ счёта, условия отбора и суммы те же:
--   1) право на кассу проверяется один раз на кассу, а не на каждый ордер (главная причина);
--   2) статья из правила, ручная статья платежа и «свои» контрагенты ищутся по индексу, а не перебором.
-- Таблицы, индексы, права и данные не трогает. Текст функции берётся живой; если он не тот, что проверен, миграция ничего не меняет.
-- Откат: supabase/ops/report_costs_fast/rollback.sql
do $do$
declare d text; fn regprocedure := 'app_private.report_costs(jsonb)';
begin
  if (select md5(prosrc) from pg_proc where oid = fn) <> '1e89720311c1b13caefa13c0a758a14d' then raise exception 'report_costs_fast: живой текст report_costs не тот, что проверен'; end if;
  d := pg_get_functiondef(fn);
  d := replace(d, $r$coalesce(bi.item_id, (select r.item_id from public.item_rules r where r.key = app_private.tx_item_key(t.source_osnd, t.counterparty_id)))$r$,
    $r$coalesce((select bi.item_id from public.bank_tx_items bi where bi.tx_id = t.id), (select r.item_id from public.item_rules r where r.key = app_private.tx_item_key(t.source_osnd, t.counterparty_id)))$r$);
  d := replace(d, $r$    left join public.bank_tx_items bi on bi.tx_id = t.id
$r$,
    $r$$r$);
  d := replace(d, $r$and not exists (select 1 from public.counterparties k where k.id = t.counterparty_id and k.kind = 'own')$r$,
    $r$and (t.counterparty_id = any ((select array_agg(k.id) from public.counterparties k where k.kind = 'own')::bigint[])) is not true$r$);
  d := replace(d, $r$coalesce(o.item_id, r.item_id, case when o.kind = 'salary' then 3 end)$r$,
    $r$coalesce(o.item_id, (select r.item_id from public.item_rules r where r.key = 'cp:' || o.counterparty_id), case when o.kind = 'salary' then 3 end)$r$);
  d := replace(d, $r$  left join public.item_rules r on r.key = 'cp:' || o.counterparty_id
$r$,
    $r$$r$);
  d := replace(d, $r$and app_private.desk_ok(o.desk_id)$r$,
    $r$and o.desk_id = any ((select array_agg(dk.id) from public.cash_desks dk where app_private.desk_ok(dk.id))::uuid[])$r$);
  execute d;
  if (select md5(prosrc) from pg_proc where oid = fn) <> '7145518c7c6c82adc1b3839029f4b372' then raise exception 'report_costs_fast: получился не тот текст'; end if;
end $do$;
