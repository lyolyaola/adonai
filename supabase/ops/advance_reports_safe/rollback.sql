-- Откат 20261230120000_advance_reports_safe.sql: те же места, обратная замена (функции как в v297). Отчёты и быстрые отчёты остаются. Повторять можно.
begin;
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
    n := (length(d) - length(replace(d, e.b, ''))) / length(e.b);
    continue when n = 0 and position(e.a in d) > 0;
    if n <> 1 then raise exception '%: место для отката найдено % раз: %', fn, n, left(e.b, 60); end if;
    execute replace(d, e.b, e.a);
  end loop;
end $do$;
drop function if exists app_private.adv_check(jsonb, text, text, bigint);
drop function if exists app_private.adv_used(bigint, bigint, text, bigint);
drop function if exists app_private.adv_line_op(jsonb);
commit;
