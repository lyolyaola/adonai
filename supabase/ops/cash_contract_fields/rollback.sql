-- Откат 20261224_cash_z_contract_fields.sql: функции — как были; колонка cash_ops.item_1c остаётся, чтобы не терять выбранные статьи.
begin;
do $do$
declare e record; d text;
begin
  for e in select * from (values
    -- форма: к договорам — их показатели, и список статей один-эс
    ('app_private.cash_1c_fn(jsonb)', $a$'name', c.name, 'kind', c.kind) order by c.last$a$, $b$'name', c.name, 'kind', c.kind, 'info', app_private.cash_contract_info(c.code_1c)) order by c.last$b$),
    ('app_private.cash_1c_fn(jsonb)', $a$      'shops', case when p->>'kind' = 'retail'$a$, $b$      'items', case when (select k.who from app_private.cash_1c_kind(p->>'kind') k) = 'contract' then app_private.cash_1c_options('item') end,
      'shops', case when p->>'kind' = 'retail'$b$),
    -- документ для один-эс: статья ордера, затем прежнее соответствие статей, затем статья договора
    ('app_private.cash_1c_doc(bigint)', $a$  it := (select m.dst from app_private.cash_1c_map m where m.kind = 'item' and m.src = o.item_id::text);$a$,
      $b$  it := coalesce(o.item_1c, (select m.dst from app_private.cash_1c_map m where m.kind = 'item' and m.src = o.item_id::text), case when k.who = 'contract' then app_private.cash_contract_info(o.contract_1c)->>'item' end);$b$),
    -- запись
    ('app_private.cash_op_save_ho(jsonb)', $a$  if p ? 'handovers' then$a$, $b$  if o.onec_id is null and (p ? 'item_1c' or o.item_1c is not null) then
    v_sh := case when exists (select 1 from app_private.cash_1c_kind(o.kind) k where k.who = 'contract') then case when p ? 'item_1c' then nullif(p->>'item_1c', '') else o.item_1c end end;
    if v_sh is not null and v_sh is distinct from o.item_1c and not app_private.cash_item_1c_ok(v_sh) then raise exception using errcode = '22023', message = 'bad_item'; end if;
    update public.cash_ops set item_1c = v_sh where id = v_id and item_1c is distinct from v_sh;
  end if;
  if p ? 'handovers' then$b$),
    -- журнал и карточка
    ('app_private.cash_journal(jsonb)', $a$o.onec_op, o.contract_1c,$a$, $b$o.onec_op, o.contract_1c, o.item_1c,$b$),
    ('app_private.cash_journal(jsonb)', $a$coalesce(o.onec->>'item', (select i.name_ru$a$, $b$coalesce(o.onec->>'item', app_private.onec_ref_name(o.item_1c), (select i.name_ru$b$)
  ) v(fn, a, b) loop
    d := pg_get_functiondef(e.fn::regprocedure);
    if position(e.b in d) > 0 then execute replace(d, e.b, e.a); end if;
  end loop;
end $do$;
drop function if exists app_private.cash_item_1c_ok(text);
drop function if exists app_private.cash_contract_info(text);
commit;
