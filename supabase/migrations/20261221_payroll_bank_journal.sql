-- Оля 21.12: «Да, сделай» — журнал «Ведомости Привата» в «Зарплате».
-- Только чтение: ведомости зарплатного проекта ФОП, которые грузятся из Привата каждое утро.
-- Номер карты отдаётся только скрытым (как хранится).
create or replace function public.payroll_bank(p_month date)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $function$
declare m0 date := date_trunc('month', p_month)::date;
begin
  if not app_private.has_section('salary') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return jsonb_build_object('month', m0,
    'packets', coalesce((select jsonb_agg(jsonb_build_object(
        'ref', k.reference, 'at', k.created_at, 'done', k.finished_at, 'status', k.status, 'substatus', k.substatus,
        'name', k.name, 'count', k.record_count, 'sum', k.record_amount,
        'company_id', k.company_id, 'company', c.name,
        'rows', coalesce((select jsonb_agg(jsonb_build_object(
            'fio', r.fio, 'inn', r.inn, 'card', r.card_mask, 'comment', r.comment, 'amount', r.amount,
            'status', r.status, 'error', r.error_code, 'employee_id', r.employee_id,
            'name', coalesce(e.full_name, p.full_name)) order by r.fio)
          from public.bank_payroll_records r
          left join public.employees e on e.id = r.employee_id
          left join public.persons p on p.id = r.person_id
          where r.reference = k.reference), '[]'::jsonb))
      order by k.created_at desc)
      from public.bank_payroll_packets k
      left join public.bank_companies c on c.id = k.company_id
      where (k.created_at at time zone 'Europe/Kiev')::date >= m0
        and (k.created_at at time zone 'Europe/Kiev')::date < (m0 + interval '1 month')::date), '[]'::jsonb));
end $function$;
revoke all on function public.payroll_bank(date) from public, anon;
grant execute on function public.payroll_bank(date) to authenticated;
