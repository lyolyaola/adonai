-- Оля 21.12: «Добавить» — 70 человек из зарплатных ведомостей Привата в «Сотрудники» с ІПН.
-- В табель и ведомость производства они не попадают: флаг in_timesheet = false.
alter table public.employees add column if not exists in_timesheet boolean not null default true;

do $$ declare d text; f text; begin
  foreach f in array array['app_private.payroll_rows_file', 'app_private.payroll_rows_law'] loop
    select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname || '.' || p.proname = f;
    if position('e.in_timesheet' in d) = 0 then
      d := replace(d, '    where ((e.hired_on is null or e.hired_on <= m.b)', '    where e.in_timesheet and ((e.hired_on is null or e.hired_on <= m.b)');
      if position('e.in_timesheet' in d) = 0 then raise exception 'pattern not found in %', f; end if;
      execute d;
    end if;
  end loop;
  d := pg_get_functiondef('public.timesheet_month(date)'::regprocedure);
  if position('e.in_timesheet' in d) = 0 then
    d := replace(d, '      where (e.hired_on is null or e.hired_on <= m1)', '      where e.in_timesheet and (e.hired_on is null or e.hired_on <= m1)');
    if position('e.in_timesheet' in d) = 0 then raise exception 'pattern not found in timesheet_month'; end if;
    execute d;
  end if;
end $$;

-- Добавить людей из ведомостей Привата, которых нет среди сотрудников (по ІПН).
insert into public.employees (full_name, company_id, tax_id, person_id, in_timesheet, note, sort)
select distinct on (r.inn) p.full_name, k.company_id, r.inn, p.id, false,
  'Из зарплатной ведомости Привата; в табель производства не входит', 9000
from public.bank_payroll_records r
join public.persons p on p.tax_id = r.inn
join public.bank_payroll_packets k on k.reference = r.reference
where r.inn ~ '^\d{10}$' and not exists (select 1 from public.employees e where e.tax_id = r.inn)
order by r.inn, k.created_at desc;

update public.bank_payroll_records r set employee_id = e.id from public.employees e
 where r.employee_id is null and e.tax_id = r.inn;
