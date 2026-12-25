-- Откат 20261225_payroll_pays.sql: связь ничего не записывала, данные не теряются. Сначала вернуть прошлую версию сайта.
drop function if exists public.payroll_pays(date);
drop function if exists app_private.payroll_pays__raw(date);
drop function if exists app_private.payroll_req_month(text, date);
drop function if exists app_private.payroll_num(text);
drop function if exists app_private.payroll_sum_twice(date, numeric, timestamptz);
drop function if exists app_private.payroll_need(jsonb);
alter table public.payroll_settings drop column if exists pay_contract_1c;
