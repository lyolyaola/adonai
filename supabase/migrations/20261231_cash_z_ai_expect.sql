-- Черновики дня берут ожидаемое из app_private.cash_expect_days (20261231_cash_z_ai.sql): правила и ответ прежние, считает примерно в 10 раз быстрее.
-- Прежний текст сравнивал каждую отгрузку с каждой оплатой. Повтор безопасен. Откат: supabase/ops/ai_cash/rollback_expect.sql
-- Ожидаемое на один день для черновиков кассы: права и ответ прежние, расчёт — из cash_expect_days.
create or replace function app_private.cash_expect_fn(p jsonb) returns jsonb language plpgsql stable security definer set search_path to '' set jit to off as $$
declare D constant text := 'Справочник.Подразделения'; td date := app_private.kyiv_day(now()); v_desk uuid := nullif(p->>'desk', '')::uuid; v_day date := coalesce(nullif(p->>'day', '')::date, td);
begin
  if auth.uid() is null or not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_desk is null or not app_private.desk_ok(v_desk) or not exists (select 1 from public.cash_desks k where k.id = v_desk and k.active) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_day > td + 7 or v_day < date '2026-01-01' then raise exception using errcode = '22023', message = 'bad_time'; end if;
  return (select jsonb_build_object('day', v_day, 'desk', v_desk, 'by_ship', bool_or(e.by_ship), 'ahead', v_day > td,
      'total', coalesce(sum(e.amount) filter (where e.amount > 0), 0), 'n', count(*) filter (where e.amount > 0),
      'came', coalesce(sum(e.paid), 0), 'came_n', count(e.paid),
      'left', coalesce(sum(e.amount) filter (where e.amount > 0 and e.paid is null), 0), 'left_n', count(*) filter (where e.amount > 0 and e.paid is null),
      'rows', coalesce(jsonb_agg(jsonb_build_object('key', e.key, 'counterparty', e.nm, 'cp', e.cp, 'kind', e.kind, 'amount', round(e.amount::numeric, case when e.why = 'ship' then 2 else 0 end), 'why', e.why, 'paid', e.paid,
          'dept', (select q.id from public.onec_raw q where q.meta = D and not q.removed and q.data->>'Наименование' = e.dn order by q.id limit 1), 'dept_name', e.dn) order by e.kind desc, e.nm) filter (where e.amount > 0), '[]'::jsonb))
    from app_private.cash_expect_days(v_desk, v_day, v_day) e);
end $$;
notify pgrst, 'reload schema';
