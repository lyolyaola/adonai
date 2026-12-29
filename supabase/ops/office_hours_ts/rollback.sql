-- Возврат: часы любой закрытой офисной смены снова сами идут в Табель.
do $m$
declare f text; r record;
begin
  for r in select * from (values
    ('public.office_shift_end(jsonb)', 'if v_open.employee_id is not null then', 'if exists (select 1 from public.employees e where e.id = v_open.employee_id and e.in_timesheet) then'),
    ('public.office_shift_fix(jsonb)', 'if v_sh.employee_id is not null then', 'if exists (select 1 from public.employees e where e.id = v_sh.employee_id and e.in_timesheet) then')) x(fn, a, b)
  loop
    f := pg_get_functiondef(r.fn::regprocedure);
    if position(r.b in f) > 0 then execute replace(f, r.b, r.a); end if;
  end loop;
end $m$;
