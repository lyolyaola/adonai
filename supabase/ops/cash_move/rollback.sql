-- Откат 20261231_cash_zz_move.sql: функции как были. Уже найденные пары остаются только у обычных ордеров: выдача, слитая с перемещением, снова ждёт. Повторять можно.
begin;
do $do$
declare e record; d text; n int;
begin
  for e in select * from (values
    -- тот же человек: перемещение подходит, только если уже показали, что эта касса его
    ('app_private.cash_wait_who(app_private.cash_wait,public.cash_ops)', $a$  select coalesce(case when w.point then$a$, $b$  select coalesce(case when o.kind in ('to_desk', 'from_desk') then not w.point and app_private.cash_move_kind(w.kind)
      and exists (select 1 from app_private.cash_1c_map t where t.kind = 'move' and t.src = app_private.cash_wait_nm(w.counterparty_name) and t.dst = app_private.cash_move_peer(o))
    when w.point then$b$),
    -- выдача, за которую уже отчитались чеками, передачей быть не может
    ('app_private.cash_wait_cands(app_private.cash_wait)', $a$and not app_private.cash_kind_internal(o.kind)$a$, $b$and (not app_private.cash_kind_internal(o.kind) or o.kind in ('to_desk', 'from_desk') and not w.point and app_private.cash_move_kind(w.kind) and coalesce(btrim(w.counterparty_name), '') <> ''
       and not exists (select 1 from app_private.cash_person_costs c where c.wait_id = w.id and c.cancelled_at is null))$b$),
    ('app_private.cash_wait_fn(jsonb)', $a$'by', q.entered_by_name, 'exact', x.exact)$a$, $b$'by', q.entered_by_name, 'exact', x.exact, 'move', case when q.kind in ('to_desk', 'from_desk') then true end)$b$),
    ('app_private.cash_wait_fn(jsonb)', $a$    update app_private.cash_wait set op_id = o.id, matched_at = now(), matched_by_name = coalesce(app_private.my_name(), '—'), lost = null, updated_at = now() where id = w.id;
$a$, $b$    update app_private.cash_wait set op_id = o.id, matched_at = now(), matched_by_name = coalesce(app_private.my_name(), '—'), lost = null, updated_at = now() where id = w.id;
    if o.kind in ('to_desk', 'from_desk') and app_private.cash_move_peer(o) is not null then  -- показали один раз, дальше само
      insert into app_private.cash_1c_map (kind, src, dst, by_name) values ('move', app_private.cash_wait_nm(w.counterparty_name), app_private.cash_move_peer(o), app_private.my_name())
        on conflict (kind, src) do update set dst = excluded.dst, by_name = excluded.by_name, at = now();
    end if;
$b$),
    ('app_private.cash_wait_fn(jsonb)', $a$hold = true, lost = null, updated_at = now() where id = w.id;
$a$, $b$hold = true, lost = null, updated_at = now() where id = w.id;
    if not exists (select 1 from app_private.cash_wait z join public.cash_ops q on q.id = z.op_id where z.cancelled_at is null and q.kind in ('to_desk', 'from_desk') and app_private.cash_wait_nm(z.counterparty_name) = app_private.cash_wait_nm(w.counterparty_name)) then
      delete from app_private.cash_1c_map t using public.cash_ops q where q.id = w.op_id and q.kind in ('to_desk', 'from_desk') and t.kind = 'move' and t.src = app_private.cash_wait_nm(w.counterparty_name); end if;
$b$),
    ('app_private.cash_1c_ready(bigint)', $a$  d := app_private.cash_1c_doc(p_op);$a$, $b$  if exists (select 1 from app_private.cash_1c_moves(p_op)) then return jsonb_build_object('err', 'move'); end if;
  if app_private.cash_1c_move_desk(p_op) is not null then return jsonb_build_object('err', 'move_ask'); end if;
  d := app_private.cash_1c_doc(p_op);$b$),
    ('app_private.cash_1c_state(app_private.cash_1c,public.cash_ops)', $a$'info', case when z.err = 'twin'$a$, $b$'info', case when z.err = 'move' then (select string_agg(t.no || ' «' || coalesce(t.desk, '…') || '»', ', ') from app_private.cash_1c_moves(z.op_id) t)
      when z.err = 'move_ask' then (select k.name from public.cash_desks k where k.id = app_private.cash_1c_move_desk(z.op_id)) when z.err = 'twin'$b$),
    ('app_private.cash_1c_fn(jsonb)', $a$        || case when s.j->>'why' = 'twin'$a$, $b$        || case when s.j->>'why' = 'move' then jsonb_build_object('moves', coalesce((select jsonb_agg(to_jsonb(t)) from app_private.cash_1c_moves(q.id) t), '[]')) else '{}' end
        || case when s.j->>'why' = 'twin'$b$),
    ('app_private.cash_1c_fn(jsonb)', $a$in ('map', 'link', 'again', 'apart')$a$, $b$in ('map', 'link', 'again', 'apart', 'move')$b$),
    ('app_private.cash_1c_fn(jsonb)', $a$  elsif act = 'apart' then$a$, $b$  elsif act = 'move' then  -- это передача в другую кассу, а не подотчёт
    if o.cancelled_at is not null or not exists (select 1 from app_private.cash_1c z where z.op_id = o.id and z.acked = 0 and (z.sent_at is null or z.err = '1c')) then raise exception using errcode = '22023', message = 'already_sent'; end if;
    if nullif(p->>'doc', '') is not null then  -- перемещение в один-эс уже есть: остаётся оно, наш ордер лишний
      select t.* into r from app_private.cash_1c_moves(o.id) t where t.id = p->>'doc';
      if r.id is null then raise exception using errcode = '22023', message = 'not_same'; end if;
      perform app_private.cash_op_cancel_gl(o.id, 'Это перемещение ' || coalesce(r.no, '') || ' из один-эс');
      insert into app_private.cash_1c_map (kind, src, dst, by_name) select 'move', app_private.cash_wait_nm(o.counterparty_name), case when o.direction = 'out' then w1.data->>'КассаПолучатель' else w1.data->>'Касса' end, app_private.my_name()
        from public.onec_raw w1 where w1.meta = 'Документ.ВнутреннееПеремещениеНаличныхДенежныхСредств' and w1.id = r.id on conflict (kind, src) do update set dst = excluded.dst, by_name = excluded.by_name, at = now();
      if not exists (select 1 from public.cash_ops q where q.onec_id in (r.id || ':out', r.id || ':in')) then  -- обе кассы на сайте: само оно в кассу не войдёт
        insert into app_private.cash_1c_map (kind, src, dst, by_name) values ('take', r.id, '1', app_private.my_name()) on conflict do nothing;
        perform app_private.onec_cash_sync(3000); end if;
    else  -- в один-эс его ещё нет: вместо подотчёта записать передачу, уйдёт она
      org := app_private.cash_1c_move_desk(o.id)::text;
      if org is null then raise exception using errcode = '22023', message = 'not_same'; end if;
      perform app_private.cash_op_cancel_gl(o.id, 'Вместо него передача в другую кассу');
      perform public.cash_transfer_save(jsonb_build_object('from_desk', case when o.direction = 'out' then o.desk_id::text else org end, 'to_desk', case when o.direction = 'out' then org else o.desk_id::text end, 'amount', o.amount, 'op_at', o.op_at, 'purpose', o.purpose));
    end if;
  elsif act = 'apart' then$b$)
  ) v(fn, a, b) loop
    d := pg_get_functiondef(e.fn::regprocedure);
    n := (length(d) - length(replace(d, e.b, ''))) / length(e.b);
    continue when n = 0;
    if n <> 1 then raise exception '%: место для отката найдено % раз: %', e.fn, n, left(e.b, 60); end if;
    execute replace(d, e.b, e.a);
  end loop;
end $do$;
update app_private.cash_wait w set op_id = null, matched_at = null, matched_by_name = null, updated_at = now() from public.cash_ops o where o.id = w.op_id and o.kind in ('to_desk', 'from_desk') and w.cancelled_at is null;
delete from app_private.cash_1c_map where kind = 'move';
do $$ declare d text; begin
  select pg_get_constraintdef(oid) into d from pg_constraint where conrelid = 'app_private.cash_1c_map'::regclass and conname = 'cash_1c_map_kind_check';
  if d like '%''move''%' then
    alter table app_private.cash_1c_map drop constraint cash_1c_map_kind_check;
    execute 'alter table app_private.cash_1c_map add constraint cash_1c_map_kind_check ' || replace(d, ', ''move''::text', '');
  end if;
end $$;
update app_private.cash_1c set err = null where err in ('move', 'move_ask');
drop function if exists app_private.cash_1c_move_desk(bigint), app_private.cash_1c_moves(bigint), app_private.cash_move_peer(public.cash_ops), app_private.cash_move_kind(text);
commit;
