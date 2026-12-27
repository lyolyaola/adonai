-- Откат 20261228_cash_wait.sql: сначала сайт назад, потом этот файл. Таблица app_private.cash_wait с внесёнными ордерами остаётся.
do $do$
declare z record; d text;
begin
  for z in select * from (values
    (1, 'app_private.cash_fast_fn(jsonb)', $q$v_id bigint; n int;$q$, $q$v_id bigint; n int; v_nm text; v_w bigint[] := '{}';$q$),
    (2, 'app_private.cash_fast_fn(jsonb)', $q$    v_cp := (p->>'cp')::bigint;$q$, $q$    if left(p->>'cp', 2) = 'n:' then v_nm := substr(p->>'cp', 3); else v_cp := (p->>'cp')::bigint; end if;$q$),
    (3, 'app_private.cash_fast_fn(jsonb)', $q$from public.cash_ops q where q.counterparty_id = v_cp and q.direction = s.dir$q$, $q$from public.cash_ops q where (q.counterparty_id = v_cp or v_nm is not null and q.counterparty_id is null and q.counterparty_name = v_nm) and q.direction = s.dir$q$),
    (4, 'app_private.cash_fast_fn(jsonb)', $q$from app_private.cash_draft z where z.user_id = uid and z.op_id is not null$q$, $q$from app_private.cash_draft z where z.user_id = uid and (z.op_id is not null or exists (select 1 from app_private.cash_wait w where w.draft_id = z.id))$q$),
    (5, 'app_private.cash_fast_fn(jsonb)', $q$    if dr.dropped_at is not null then res :=$q$, $q$    select w.id into v_id from app_private.cash_wait w where w.draft_id = r.rid;
    if v_id is not null then v_w := v_w || v_id; res := res || jsonb_build_object('id', r.rid, 'wait', v_id, 'again', true); continue; end if;
    if dr.dropped_at is not null then res :=$q$),
    (6, 'app_private.cash_fast_fn(jsonb)', $q$v_cp := nullif(x->>'cp', '')::bigint; v_co :=$q$, $q$v_nm := case when left(x->>'cp', 2) = 'n:' then substr(x->>'cp', 3) end; v_cp := case when v_nm is null then nullif(x->>'cp', '')::bigint end; v_co :=$q$),
    (7, 'app_private.cash_fast_fn(jsonb)', $q$if v_cp is null and x->>'kind' <> 'retail' then$q$, $q$if v_cp is null and x->>'kind' <> 'retail' and v_nm is null then$q$),
    (8, 'app_private.cash_fast_fn(jsonb)', $q$      if app_private.desk_ledger(v_desk, v_dt) = '1c' then raise exception using errcode = '22023', message = 'desk_1c'; end if;$q$,
        $q$      if app_private.desk_ledger(v_desk, v_dt) = '1c' then  -- кассу ведёт один-эс: ордер ждёт оттуда такой же и сольётся с ним
        v_id := app_private.cash_wait_add(r.rid, jsonb_build_object('desk_id', v_desk, 'direction', v_dir, 'kind', x->>'kind', 'amount', v_amt,
          'op_at', case when v_dt = td then now() else (v_dt + (now() at time zone 'Europe/Kyiv')::time) at time zone 'Europe/Kyiv' end,
          'counterparty_id', v_cp, 'counterparty_name', v_nm, 'company_id', v_co, 'purpose', coalesce(x->>'purp', ''), 'comment', coalesce(x->>'cmt', ''), 'item', x->>'item', 'dept', x->>'dept', 'src', x->>'src'));
        update app_private.cash_draft set dropped_at = now(), data = '{}'::jsonb where id = r.rid;
        v_w := v_w || v_id; res := res || jsonb_build_object('id', r.rid, 'wait', v_id); continue;
      end if;
      if v_nm is not null then raise exception using errcode = '22023', message = 'need_cp'; end if;$q$),
    (9, 'app_private.cash_fast_fn(jsonb)', $q$  return jsonb_build_object('rows', res);$q$, $q$  if cardinality(v_w) > 0 then
    perform app_private.cash_wait_check();
    return jsonb_build_object('rows', res, 'wait', cardinality(v_w), 'paired', (select count(*) from app_private.cash_wait w where w.id = any(v_w) and w.op_id is not null));
  end if;
  return jsonb_build_object('rows', res);$q$),
    (10, 'app_private.onec_cash_sync(integer)', $q$  perform set_config('app.no_audit', '', true);$q$, $q$  begin perform app_private.cash_wait_check(); exception when others then raise warning 'cash_wait_check: %', sqlerrm; end;
  perform set_config('app.no_audit', '', true);$q$),
    (12, 'app_private.cash_draft_clean(jsonb)', $q$('in', 'out', 'cp', 'item')$q$, $q$('in', 'out', 'cp', 'item', 'src')$q$),
    (11, 'app_private.audit_row_ok(text,jsonb)', $q$('cash_ops', 'cash_counts',$q$, $q$('cash_ops', 'cash_wait', 'cash_counts',$q$)) v(n, f, a, b) order by n desc
  loop
    d := pg_get_functiondef(z.f::regprocedure);
    if position(z.b in d) > 0 then execute replace(d, z.b, z.a); end if;
  end loop;
end $do$;

drop function if exists public.cash_wait(jsonb);
drop function if exists app_private.cash_wait_fn(jsonb);
drop function if exists app_private.cash_wait_add(uuid, jsonb);
drop function if exists app_private.cash_wait_check();
drop function if exists app_private.cash_wait_cands(app_private.cash_wait);
drop function if exists app_private.cash_wait_who(app_private.cash_wait, public.cash_ops);
drop function if exists app_private.cash_wait_row(app_private.cash_wait);
drop function if exists app_private.cash_wait_nm(text);
notify pgrst, 'reload schema';
