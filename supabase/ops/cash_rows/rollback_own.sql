-- Откат 20261227_cash_rows_own.sql: сначала сайт назад, потом этот файл, потом (если нужно) rollback.sql.
-- Правки поверх один-эс, если они уже есть, остаются в ордерах, а own_1c хранит прежние значения; столбец с данными не удаляется.
-- Внимание: после отката ближайшее изменение ордера в один-эс запишет значения один-эс.
do $do$
declare z record; d text;
begin
  for z in select f, jsonb_agg(jsonb_build_array(a, b) order by n) l from (values
    (1, 'app_private.cash_cell_fn(jsonb)', $q$if act is null or act not in ('set', 'opts') then$q$, $q$if act is null or act not in ('set', 'opts', 'reset') or act = 'reset' and k not in ('who', 'co', 'purpose') then$q$),
    (2, 'app_private.cash_cell_fn(jsonb)', $q$if act = 'set' then select * into o$q$, $q$if act in ('set', 'reset') then select * into o$q$),
    (3, 'app_private.cash_cell_fn(jsonb)', $q$if o.onec_id is not null and k <> 'comment' and not$q$, $q$if o.onec_id is not null and k not in ('comment', 'who', 'co', 'purpose') and not$q$),
    (4, 'app_private.cash_cell_fn(jsonb)', $q$and o.onec_id is null and k <> 'comment' then$q$, $q$and (o.onec_id is null and k <> 'comment' or k in ('who', 'co', 'purpose')) then$q$),
    (5, 'app_private.cash_cell_fn(jsonb)', $q$if cur is distinct from v_was then$q$, $q$if act = 'reset' then perform app_private.cash_own_set(o, k, null, true); return jsonb_build_object('ok', true); end if;
  if cur is distinct from v_was then$q$),
    (6, 'app_private.cash_cell_fn(jsonb)', $q$elsif o.onec_id is not null then  --$q$, $q$elsif o.onec_id is not null and k in ('who', 'co', 'purpose') then  -- поверх один-эс, прежнее запоминаем
    perform app_private.cash_own_set(o, k, v, false); return jsonb_build_object('ok', true);
  elsif o.onec_id is not null then  --$q$),
    (7, 'app_private.onec_cash_sync(integer)', $q$counterparty_id = coalesce(c.counterparty_id, q.counterparty_id),$q$, $q$counterparty_id = case when q.own_1c ? 'who' then q.counterparty_id else coalesce(c.counterparty_id, q.counterparty_id) end,$q$),
    (8, 'app_private.onec_cash_sync(integer)', $q$counterparty_name = c.counterparty_name, company_id = c.company_id, purpose = c.purpose, kind = c.kind,$q$, $q$counterparty_name = case when q.own_1c ? 'who' then q.counterparty_name else c.counterparty_name end,
        company_id = case when q.own_1c ? 'co' then q.company_id else c.company_id end, purpose = case when q.own_1c ? 'purpose' then q.purpose else c.purpose end,
        own_1c = app_private.cash_own_next(q, c), kind = c.kind,$q$),
    (9, 'app_private.cash_journal(jsonb)', $q$o.edited_at, o.edited_by_name, $q$, $q$o.edited_at, o.edited_by_name, o.own_1c, $q$),
    (10, 'app_private.cash_journal(jsonb)', $q$- 'jr' - 'rn') || jsonb_build_object($q$, $q$- 'jr' - 'rn' - 'own_1c') || jsonb_build_object(
          'own', app_private.cash_own_view(r.own_1c, v_free, v_iban),$q$),
    (11, 'app_private.cash_journal(jsonb)', $q$'cp_del', exists ($q$, $q$'cp_del', not r.own_1c ? 'who' and exists ($q$),
    (12, 'app_private.cash_jr_spec()', $q$"link":"id",$q$, $q$"link":"id","own":"id",$q$),
    (13, 'app_private.cash_conds(jsonb)', $q$if c->>'f' = 'link' then$q$, $q$if c->>'f' = 'own' then
      c := jsonb_build_object('f', 'id', 'op', 'in', 'v', coalesce((select jsonb_agg(q.id::text) from public.cash_ops q where q.own_1c <> '{}'), '[]'));
    elsif c->>'f' = 'link' then$q$)) x(n, f, a, b) group by f loop
    d := pg_get_functiondef(z.f::regprocedure);
    for i in reverse jsonb_array_length(z.l) - 1 .. 0 loop d := replace(d, z.l->i->>1, z.l->i->>0); end loop;
    execute d;
  end loop;
  create or replace trigger audit_row after insert or delete or update on public.cash_ops for each row execute function app_private.audit_row('cash', 'edited_at,edited_by_name');
  drop index if exists public.cash_ops_own_1c;
  drop function if exists app_private.cash_own_next(public.cash_ops, public.cash_ops);
  drop function if exists app_private.cash_own_view(jsonb, boolean, boolean);
  drop function if exists app_private.cash_own_set(public.cash_ops, text, text, boolean);
  if exists (select 1 from public.cash_ops where own_1c <> '{}') then raise notice 'own_1c оставлен: в нём есть данные'; else alter table public.cash_ops drop column if exists own_1c; end if;
end $do$;
notify pgrst, 'reload schema';
