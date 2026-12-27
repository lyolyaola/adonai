-- Откат 20261229_cash_1c_once.sql: функции отправки ордеров как в 20261228_cash_split_exact.sql. Повторять можно.
-- Столбцы apart и sent_ver остаются: в них ответы людей, старым функциям они не мешают. Откатывать раньше cash_split_exact.
begin;
do $do$
declare e record; d text; n int;
begin
  if to_regprocedure('app_private.cash_1c_ready(bigint)') is null then return; end if;
  for e in select * from (values
    ('app_private.cash_1c_fn(jsonb)', $a$  elsif act = 'apart' then  -- похожий в один-эс — другой ордер, наш отправить
    update app_private.cash_1c set apart = true, err = null, err_info = null, err_ver = null where op_id = o.id and acked = 0;
    if not found then raise exception using errcode = '22023', message = 'already_sent'; end if;
    perform app_private.cash_1c_recheck();
  elsif act = 'again' then$a$, $b$  elsif act = 'again' then$b$),
    ('app_private.cash_1c_fn(jsonb)', $a$  if act in ('map', 'link', 'again', 'apart') then$a$, $b$  if act in ('map', 'link', 'again') then$b$),
    ('app_private.cash_1c_fn(jsonb)', $a$'purpose', q.purpose) || s.j
        || case when s.j->>'why' = 'twin' then jsonb_build_object('twins', coalesce((select jsonb_agg(to_jsonb(t)) from app_private.cash_1c_twins(q.id) t), '[]')) else '{}' end order by$a$, $b$'purpose', q.purpose) || s.j order by$b$),
    ('app_private.cash_1c_state(app_private.cash_1c,public.cash_ops)', $a$'why', case when z.err = '1c' and z.err_info like 'twin:%' then 'twin' else z.err end,
    'info', case when z.err = 'twin' then (select string_agg(t.no, ', ') from app_private.cash_1c_twins(z.op_id) t) when z.err_info like 'twin:%' then substr(z.err_info, 6) else z.err_info end,$a$, $b$'why', z.err, 'info', z.err_info,$b$),
    ('app_private.cash_1c_state(app_private.cash_1c,public.cash_ops)', $a$'at', z.acked_at, 'linked', case when z.linked and z.sent_ver is null then true end, 'why', k,$a$, $b$'at', z.acked_at, 'why', k,$b$),
    ('public.exchange_cash_ack(text)', $a$    if a[3] = 'posted' then
      a[3] := case when exists (select 1 from app_private.cash_1c z where z.uid = a[1] and z.acked = 0 and z.sent_ver = a[2]::int) then 'ok' else 'err' end;
      if a[3] = 'err' then a := a[1:3] || ('документ ' || coalesce(btrim(a[4]), '') || ' там уже проведён, исправьте его в один-эс'); end if;
    elsif a[3] = 'twin' then a := a[1:3] || ('twin:' || coalesce(btrim(a[4]), ''));
    end if;
    if a[3] in ('ok', 'draft') then$a$, $b$    if a[3] in ('ok', 'draft') then$b$),
    ('public.exchange_cash_queue(text,integer)', $a$set sent_at = coalesce(sent_at, now()), sent_ver = coalesce(sent_ver, r.ver) where$a$, $b$set sent_at = coalesce(sent_at, now()) where$b$),
    ('public.exchange_cash_queue(text,integer)', $a$d := app_private.cash_1c_ready(r.op_id);$a$, $b$d := app_private.cash_1c_doc(r.op_id);$b$),
    ('public.exchange_cash_queue(text,integer)', $a$    if r.cancelled_at is not null then
      continue when not app_private.cash_1c_sendable(r.op_id);
$a$, $b$    if r.cancelled_at is not null then
$b$),
    ('app_private.cash_1c_recheck()', $a$app_private.cash_1c_ready(x.op_id)$a$, $b$app_private.cash_1c_doc(x.op_id)$b$),
    ('app_private.cash_1c_touch(bigint)', $a$pr.desk_id, date_trunc('minute', o.op_at), o.kind,$a$, $b$pr.desk_id, o.op_at, o.kind,$b$),
    ('app_private.cash_1c_touch(bigint)', $a$then app_private.cash_1c_ready(p_op) end;$a$, $b$then app_private.cash_1c_doc(p_op) end;$b$),
    ('app_private.cash_1c_touch(bigint)', $a$o.kind <> 'salary' and app_private.cash_1c_paired(p_op) is null then$a$, $b$o.kind <> 'salary' then$b$),
    ('app_private.cash_1c_doc(bigint)', $a$  if smp.id is null then return jsonb_build_object('err', 'sample'); end if;
  if k.who = 'contract' and smp.lv < 3 and not exists (select 1 from app_private.cash_split s where s.op_id = o.id and s.off_at is null) then return jsonb_build_object('err', 'sample'); end if;
  if k.who = 'shop' and$a$, $b$  if smp.id is null then return jsonb_build_object('err', 'sample'); end if;
  if k.who = 'shop' and$b$),
    ('app_private.cash_1c_doc(bigint)', $a$order by lv desc, q.own, (k.who = '' and$a$, $b$order by lv desc, (k.who = '' and$b$),
    ('app_private.cash_1c_doc(bigint)', $a$order by coalesce(k.who = 'contract' and coalesce(q0.contract_1c, q0.onec->'pays'->0->>'contract') = o.contract_1c, false) desc, q0.op_at desc limit case when k.who = 'contract' then 200$a$, $b$order by q0.op_at desc limit case when k.who = 'contract' then 200$b$),
    ('app_private.cash_1c_doc(bigint)', $a$and q0.cancelled_at is null and (q0.id <> o.id or z.op_id is not null) and ($a$, $b$and q0.cancelled_at is null and q0.id <> o.id and ($b$),
    ('app_private.cash_1c_doc(bigint)', $a$from (select q0.id = o.id own, coalesce(q0.onec_id, z.uid) rid,$a$, $b$from (select coalesce(q0.onec_id, z.uid) rid,$b$),
    ('app_private.cash_1c_doc(bigint)', $a$select r.id, r.data, case when k.who = 'contract' and r.data->'ТЧ.РасшифровкаПлатежа'->0->>'ДоговорКонтрагента' = 'Справочник.ДоговорыКонтрагентов:' || o.contract_1c then 3 when$a$, $b$select r.id, r.data, case when k.who = 'contract' and q.contract_1c = o.contract_1c then 3 when$b$)
  ) v(fn, a, b) loop
    d := pg_get_functiondef(e.fn::regprocedure);
    n := (length(d) - length(replace(d, e.a, ''))) / length(e.a);
    if n <> 1 then raise exception '%: место для отката найдено % раз: %', e.fn, n, left(e.a, 60); end if;
    execute replace(d, e.a, e.b);
  end loop;
end $do$;
drop function if exists app_private.cash_1c_ready(bigint);
drop function if exists app_private.cash_1c_twins(bigint);
drop function if exists app_private.cash_1c_sendable(bigint);
drop function if exists app_private.cash_1c_paired(bigint);
commit;
