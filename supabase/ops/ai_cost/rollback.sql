-- Если уже стоит 20270102210000_ai_cost_uah.sql, сначала supabase/ops/ai_cost_uah/rollback.sql.
-- Откат счётчика расхода на ИИ. Функции ai, fb-ai и fleet-photo без него работают: запись расхода просто не проходит, ответ человеку от неё не зависит, строки с ценой нет.
-- Записанный расход пропадёт; чтобы его сохранить, не выполнять строку с drop table. Цены, уже сохранённые рядом с ответами Donai, остаются и ничему не мешают.
begin;
do $m$
declare d text := pg_get_functiondef('public.donai_mem(jsonb)'::regprocedure);
  b text := $q$, 'usd', case when x ->> 'role' = 'assistant' and x ->> 'usd' ~ '^\d{1,3}(\.\d{1,6})?$' then (x ->> 'usd')::numeric end$q$;
begin if position(b in d) > 0 then execute replace(d, b, ''); end if; end $m$;
drop function if exists public.ai_cost(jsonb); drop function if exists public.ai_cost_add(jsonb);
drop table if exists app_private.ai_costs; drop table if exists app_private.ai_prices; drop table if exists app_private.ai_credit; drop table if exists app_private.ai_rates;
commit;
