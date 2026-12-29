-- Офисный человек вне Табеля (карточка с in_timesheet = false) отмечает начало и конец дня: часы остаются
-- в «Фотографии дня» и в Табель с Ведомостью сами не попадают. У людей из Табеля всё как было.
do $m$
declare f text; r record; v_new text;
begin
  for r in select * from (values
    ('public.office_shift_end(jsonb)', 'if v_open.employee_id is not null then', 'if exists (select 1 from public.employees e where e.id = v_open.employee_id and e.in_timesheet) then'),
    ('public.office_shift_fix(jsonb)', 'if v_sh.employee_id is not null then', 'if exists (select 1 from public.employees e where e.id = v_sh.employee_id and e.in_timesheet) then')) x(fn, a, b)
  loop
    f := pg_get_functiondef(r.fn::regprocedure);
    if position(r.b in f) > 0 then continue; end if;
    if (length(f) - length(replace(f, r.a, ''))) / length(r.a) <> 1 then raise exception 'office_hours: % изменилась, место не найдено', r.fn; end if;
    v_new := replace(f, r.a, r.b);
    execute v_new;
  end loop;
end $m$;
