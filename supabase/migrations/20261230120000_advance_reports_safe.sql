-- Проверка Дота за 29.12.2026: «Авансовые отчёты» (v294) считают одну выдачу один раз.
-- 1) провести больше, чем осталось по выдаче, нельзя: считаются отчёты сайта, один-эс и быстрый отчёт в карточке ордера;
-- 2) выдача должна быть подотчётной, живой, из своей кассы и того же человека;
-- 3) отчёт по строке «Ждёт 1С» не теряет связь, когда ордер приходит из один-эс;
-- 4) «Подотчётные лица»: дата отчёта после правки и один человек вместо двух;
-- 5) быстрый отчёт в карточке ордера тоже не закроет то, что уже закрыл авансовый отчёт.
-- Данные не меняются, повторять можно. Откат: supabase/ops/advance_reports_safe/rollback.sql
begin;

-- какой ордер кассы закрывает строка отчёта: по номеру, через «Ждёт 1С» или по документу один-эс
create or replace function app_private.adv_line_op(l jsonb) returns bigint
language sql stable security definer set search_path to '' as $$
  select coalesce(nullif(l ->> 'op_id', '')::bigint,
    (select w.op_id from app_private.cash_wait w where w.id = nullif(l ->> 'wait_id', '')::bigint and w.cancelled_at is null),
    (select o.id from public.cash_ops o where o.onec_id = nullif(l ->> 'onec_id', '') and o.direction = 'out' order by o.cancelled_at nulls first, o.id limit 1)) $$;

-- сколько по выдаче уже закрыто отчётами один-эс и проведёнными отчётами сайта (кроме отчёта p_doc)
create or replace function app_private.adv_used(p_op bigint, p_wait bigint, p_onec text, p_doc bigint) returns numeric
language sql stable security definer set search_path to '' as $$
  select coalesce((select sum((l ->> 'sum')::numeric) from app_private.onec_advances() a, jsonb_array_elements(a.links) l where p_onec <> '' and l ->> 'op' = p_onec), 0)
       + coalesce((select sum((l ->> 'spent_amount')::numeric) from public.advance_reports d, jsonb_array_elements(d.advance_lines) l
                   where d.status = 'posted' and d.id is distinct from p_doc
                     and case when p_op is not null then app_private.adv_line_op(l) = p_op else nullif(l ->> 'wait_id', '')::bigint = p_wait end), 0) $$;

-- проверка строк «Авансы» перед проведением; отчёты и быстрые отчёты проверяются по одному
create or replace function app_private.adv_check(p_lines jsonb, p_name text, p_1c text, p_doc bigint) returns void
language plpgsql security definer set search_path to '' as $$
declare r record; o record; v_used numeric;
begin
  perform pg_advisory_xact_lock(hashtext('app_private.advance_reports'));
  for r in
    select z.op, case when z.op is null then z.wid end wid, sum(z.s) s
    from (select app_private.adv_line_op(x) op, nullif(x ->> 'wait_id', '')::bigint wid, nullif(x ->> 'onec_id', '') oid,
                 coalesce((x ->> 'spent_amount')::numeric, 0) s
          from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) x) z
    where z.s > 0 and (z.op is not null or z.wid is not null or z.oid is not null)
    group by 1, 2
  loop
    if r.op is not null then
      select c.desk_id, c.company_id, c.kind, c.direction, c.cancelled_at, c.amount, c.onec_id, lower(btrim(coalesce(c.counterparty_name, ''))) who,
             (select w.data ->> 'Контрагент' from public.onec_raw w where w.meta = 'Документ.РасходныйКассовыйОрдер' and w.id = c.onec_id) who_1c
        into o from public.cash_ops c where c.id = r.op;
    else
      select w.desk_id, w.company_id, w.kind, w.direction, w.cancelled_at, w.amount, null::text onec_id, lower(btrim(coalesce(w.counterparty_name, ''))) who, null::text who_1c
        into o from app_private.cash_wait w where w.id = r.wid;
    end if;
    if not found or o.kind <> 'accountable' or o.direction <> 'out' or o.cancelled_at is not null then
      raise exception 'advance_bad' using errcode = '22023';
    end if;
    if not app_private.cash_ok(o.desk_id, o.company_id) then raise exception 'not_allowed' using errcode = '42501'; end if;
    if not (o.who = lower(btrim(p_name)) or (p_1c <> '' and coalesce(o.who_1c, '') = 'Справочник.ФизическиеЛица:' || p_1c)) then
      raise exception 'advance_person' using errcode = '22023';
    end if;
    v_used := app_private.adv_used(r.op, r.wid, o.onec_id, p_doc)
      + coalesce((select sum(l.amount) from public.cash_advance_lines l where l.op_id = r.op and l.cancelled_at is null), 0);
    if round(v_used + r.s, 2) > o.amount then raise exception 'advance_over' using errcode = '22023'; end if;
  end loop;
end $$;
revoke all on function app_private.adv_line_op(jsonb), app_private.adv_used(bigint, bigint, text, bigint), app_private.adv_check(jsonb, text, text, bigint) from public, anon, authenticated;

do $do$
declare e record; d text; n int; fn regprocedure;
begin
  for e in select * from (values
    ('public.advance_report_save(jsonb)', $a$  if v_status = 'posted' and v_rep_sum <= 0 then
    raise exception 'empty_doc' using errcode = '22023';
  end if;
$a$, $b$  if v_status = 'posted' and v_rep_sum <= 0 then
    raise exception 'empty_doc' using errcode = '22023';
  end if;
  if v_status = 'posted' then perform app_private.adv_check(v_adv, v_pnm, v_p1c, v_id); end if;
$b$),
    ('public.advance_report_save(jsonb)', $a$       set doc_day = v_day,
           status = v_status,$a$, $b$       set doc_day = v_day,
           doc_at = case when v_day = app_private.kyiv_day(v_prev.doc_at) then v_prev.doc_at when v_day = v_today then now() else (v_day + time '12:00') at time zone 'Europe/Kyiv' end,
           status = v_status,$b$),
    ('public.advance_report_open_advances(jsonb)', $a$        nullif(x ->> 'op_id', '')::bigint as op_id,$a$, $b$        app_private.adv_line_op(x) as op_id,$b$),
    ('app_private.cash_op_advance(jsonb)', $a$              where nullif(l ->> 'op_id', '')::bigint = o.id
                 or (o.onec_id is not null and l ->> 'onec_id' = o.onec_id)) as s,$a$, $b$              where app_private.adv_line_op(l) = o.id) as s,$b$),
    ('app_private.cash_op_advance(jsonb)', $a$          where nullif(l ->> 'op_id', '')::bigint = o.id
             or (o.onec_id is not null and l ->> 'onec_id' = o.onec_id)
        )$a$, $b$          where app_private.adv_line_op(l) = o.id
        )$b$),
    ('app_private.report_accountable(jsonb)', $a$join ops o on nullif(l ->> 'op_id', '')::bigint = o.id or (o.onec_id is not null and l ->> 'onec_id' = o.onec_id)$a$, $b$join ops o on o.id = app_private.adv_line_op(l)$b$),
    ('app_private.report_accountable(jsonb)', $a$        case when ar.person_1c <> '' then 'f:' || ar.person_1c else 'n:' || lower(btrim(ar.person_name)) end as person,$a$, $b$        case when (select count(distinct o.person) from site_links k join ops o on o.id = k.op where k.rep = ar.id) = 1
             then (select min(o.person) from site_links k join ops o on o.id = k.op where k.rep = ar.id)
             when ar.person_1c <> '' then 'f:' || ar.person_1c else 'n:' || lower(btrim(ar.person_name)) end as person,$b$),
    ('app_private.cash_advance_set(bigint,jsonb,timestamptz)', $a$  select * into o from public.cash_ops where id = p_op for update;$a$, $b$  perform pg_advisory_xact_lock(hashtext('app_private.advance_reports'));
  select * into o from public.cash_ops where id = p_op for update;$b$),
    ('app_private.cash_advance_set(bigint,jsonb,timestamptz)', $a$  if v_sum > o.amount then$a$, $b$  if v_sum > 0 and round(v_sum + app_private.adv_used(o.id, null, o.onec_id, null), 2) > o.amount then$b$)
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
