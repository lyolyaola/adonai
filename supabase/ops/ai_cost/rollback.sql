-- Откат счётчика расхода на ИИ. Функции ai, fb-ai и fleet-photo без него работают: запись расхода просто не проходит, ответ человеку от неё не зависит.
-- Записанный расход пропадёт; чтобы его сохранить, не выполнять последнюю строку.
drop function if exists public.ai_cost(jsonb); drop function if exists public.ai_cost_add(jsonb);
drop table if exists app_private.ai_costs; drop table if exists app_private.ai_prices; drop table if exists app_private.ai_credit;
