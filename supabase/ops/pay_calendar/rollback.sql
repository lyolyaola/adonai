-- Откат платёжного календаря: данных он не создавал, удаляются только его функции.
drop function if exists public.pay_calendar(jsonb);
drop function if exists app_private.pay_calendar(jsonb);
drop function if exists app_private.pay_plan_1c();
drop function if exists app_private.pay_num(text);
drop function if exists app_private.pay_date(text);
