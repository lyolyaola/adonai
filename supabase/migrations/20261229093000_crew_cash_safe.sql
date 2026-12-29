-- «Экипажи» (CREWS-001): выдача грузчикам и её отмена идут по правилам кассы, как «Универсальный расход» в 20261229090000.
-- 1) РКО через обычную запись ордера: касса только своя, открытая и не та, что ведётся в один-эс; 2) отмена через отмену ордера кассы;
-- 3) выдаёт и отменяет тот, кто меняет журнал кассы; 4) в списке касс только свои. Дата РКО — момент выдачи, день ведомости в назначении.
-- Данные не меняются, повторять можно. От 20261229090000 не зависит. Откат: supabase/ops/crew_cash_safe/rollback.sql
begin;
create or replace function app_private.crew_can_pay() returns boolean
language sql stable security definer set search_path to '' as $$ select app_private.acc_edit('cash.journal') $$;

do $do$
declare e record; d text; n int; fn regprocedure;
begin
  for e in select * from (values
    ('public.crews_day_get(jsonb)', $a$from public.cash_desks d where d.active
$a$, $b$from public.cash_desks d where d.active and app_private.desk_ok(d.id)
$b$),
    ('public.crew_day_pay(jsonb)', $a$    raise exception 'bad_desk';
$a$, $b$    raise exception 'bad_desk' using errcode = '22023';
$b$),
    ('public.crew_day_pay(jsonb)', $a$    insert into public.cash_ops (
      desk_id, op_at, direction, kind, amount,
      counterparty_name, purpose, comment, acc,
      entered_by, entered_by_name
    ) values (
      v_desk_id, now(), 'out', 'salary', v_rec.loader_pay,
      left(v_cp_name, 180), left(v_purpose, 300),
      left('экипаж · грузчик' || case when v_rec.route_name <> '' then ' · ' || v_rec.route_name else '' end, 200),
      'mgmt', v_uid, v_who
    ) returning id into v_op_id;
$a$, $b$    v_op_id := app_private.cash_op_save_gl(jsonb_build_object(
      'desk_id', v_desk_id, 'op_at', now(), 'direction', 'out', 'kind', 'salary', 'amount', v_rec.loader_pay, 'acc', 'mgmt',
      'counterparty_name', left(v_cp_name, 180), 'purpose', left(v_purpose, 300)));
    update public.cash_ops set comment = left('экипаж · грузчик' || case when v_rec.route_name <> '' then ' · ' || v_rec.route_name else '' end, 200) where id = v_op_id;
$b$),
    ('public.crew_day_unpay(jsonb)', $a$    update public.cash_ops
       set cancelled_at = now(),
           cancelled_by_name = v_who,
           cancel_reason = 'Отмена выдачи по ведомости экипажей'
     where id = v_row.cash_op_id and cancelled_at is null;
$a$, $b$    perform app_private.cash_op_cancel_gl(v_row.cash_op_id, 'Отмена выдачи по ведомости экипажей');
$b$)
  ) v(f, a, b) loop
    fn := to_regprocedure(e.f);
    if fn is null then raise exception 'нет функции %', e.f; end if;
    d := pg_get_functiondef(fn);
    continue when position(e.b in d) > 0;
    n := (length(d) - length(replace(d, e.a, ''))) / length(e.a);
    if n <> 1 then raise exception '%: место для правки найдено % раз: %', fn, n, left(e.a, 60); end if;
    execute replace(d, e.a, e.b);
  end loop;
end $do$;
commit;
