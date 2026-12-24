-- Откат 20261225_payroll_pays.sql: связь ничего не записывала, данные не теряются. Сначала вернуть прошлую версию сайта.
drop function if exists public.payroll_pays(date);
drop function if exists app_private.payroll_pays__raw(date);
drop function if exists app_private.payroll_req_month(text, date);
alter table public.payroll_settings drop column if exists pay_contract_1c;
