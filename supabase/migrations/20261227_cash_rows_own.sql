-- Журнал кассы: в ордерах из один-эс меняются контрагент, организация и назначение (Оля, 27.12.2026: «Открыть»).
-- 1) Своё значение живёт поверх один-эс: cash_ops.own_1c помнит, что стоит в один-эс, {who: {id, name}, co: uuid | null, purpose: text}. В один-эс ничего не пишется.
-- 2) Обмен (onec_cash_sync) такие поля не перезаписывает, а обновляет запомненное; остальные поля идут из один-эс как раньше.
--    В один-эс поставили то же самое — расхождения больше нет, поле снова ведёт один-эс.
-- 3) Журнал отдаёт прежнее значение (own), отбирает ордера с расхождением (условие own), cash_cell возвращает поле «как в один-эс» (reset).
-- Договор, накладные, долги и акты сверок остаются по один-эс: они считаются из его документов, а не из ордера сайта.
-- Ставится после 20261227_cash_rows.sql. Откат: supabase/ops/cash_rows/rollback_own.sql
do $$ begin
  if to_regprocedure('app_private.cash_cell_fn(jsonb)') is null then raise exception 'cash_rows_own: сначала 20261227_cash_rows.sql'; end if;
end $$;

alter table public.cash_ops add column if not exists own_1c jsonb not null default '{}';
comment on column public.cash_ops.own_1c is 'Поля, которые человек поменял поверх один-эс, со значениями из один-эс. Пусто — всё как в один-эс.';
create index if not exists cash_ops_own_1c on public.cash_ops (id) where own_1c <> '{}';
create or replace trigger audit_row after insert or delete or update on public.cash_ops for each row execute function app_private.audit_row('cash', 'edited_at,edited_by_name,own_1c');

-- что запомнить, когда один-эс прислал ордер заново: q — ордер на сайте, c — он же из один-эс
create or replace function app_private.cash_own_next(q public.cash_ops, c public.cash_ops) returns jsonb language sql immutable set search_path to '' as $f$
  select case when q.own_1c = '{}' then q.own_1c else
    case when q.own_1c ? 'who' and c.counterparty_id is distinct from q.counterparty_id then jsonb_build_object('who', jsonb_build_object('id', c.counterparty_id, 'name', c.counterparty_name)) else '{}' end
    || case when q.own_1c ? 'co' and c.company_id is distinct from q.company_id then jsonb_build_object('co', c.company_id) else '{}' end
    || case when q.own_1c ? 'purpose' and btrim(coalesce(c.purpose, '')) <> btrim(coalesce(q.purpose, '')) then jsonb_build_object('purpose', coalesce(c.purpose, '')) else '{}' end end $f$;

-- что стоит в один-эс, словами; false — закрыто правами
create or replace function app_private.cash_own_view(o jsonb, p_free boolean, p_iban boolean) returns jsonb language sql stable security definer set search_path to '' as $f$
  select case when coalesce(o, '{}') <> '{}' then
    case when o ? 'who' then jsonb_build_object('who', coalesce((select x.name from public.counterparties x where x.id = (o->'who'->>'id')::bigint), o->'who'->>'name', '')) else '{}' end
    || case when o ? 'co' then jsonb_build_object('co', case when o->>'co' is null then to_jsonb('none'::text) when app_private.co_ok((o->>'co')::uuid) then to_jsonb((select x.name from public.bank_companies x where x.id = (o->>'co')::uuid)) else to_jsonb(false) end) else '{}' end
    || case when o ? 'purpose' then jsonb_build_object('purpose', case when not p_free then to_jsonb(false) when p_iban then o->'purpose' else to_jsonb(app_private.mask_acc_text(o->>'purpose')) end) else '{}' end end $f$;

-- записать поле поверх один-эс или вернуть (p_reset); права и блокировка строки — в cash_cell_fn
create or replace function app_private.cash_own_set(o public.cash_ops, k text, v text, p_reset boolean) returns void language plpgsql security definer set search_path to '' as $f$
declare was jsonb; same boolean; cp bigint; co uuid;
begin
  if p_reset and not o.own_1c ? k then return; end if;
  was := case when o.own_1c ? k then o.own_1c->k when k = 'who' then jsonb_build_object('id', o.counterparty_id, 'name', o.counterparty_name) when k = 'co' then coalesce(to_jsonb(o.company_id), 'null') else to_jsonb(coalesce(o.purpose, '')) end;
  if k = 'who' then
    if not p_reset then
      if v = '' then raise exception using errcode = '22023', message = 'need_cp'; end if;
      if v !~ '^\d{1,18}$' or not exists (select 1 from public.counterparties x where x.id = v::bigint) then raise exception using errcode = '22023', message = 'bad_counterparty'; end if;
      cp := v::bigint;
    end if;
    same := p_reset or cp is not distinct from (was->>'id')::bigint; if same then cp := (was->>'id')::bigint; end if;
    update public.cash_ops set counterparty_id = cp, counterparty_name = coalesce((select x.name from public.counterparties x where x.id = cp), was->>'name'),
      own_1c = case when same then o.own_1c - k else o.own_1c || jsonb_build_object(k, was) end, updated_at = now() where id = o.id;
  elsif k = 'co' then
    co := case when p_reset then (was #>> '{}')::uuid else nullif(v, 'none')::uuid end;
    if co is not null and not exists (select 1 from public.bank_companies x where x.id = co) then raise exception using errcode = '22023', message = 'bad_company'; end if;
    if co is not null and not app_private.co_ok(co) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    if o.acc = 'both' and (co is null or app_private.op_bux_block(o.desk_id, co) is not null) then raise exception using errcode = '22023', message = 'cell_bux'; end if;
    same := co is not distinct from (was #>> '{}')::uuid;
    update public.cash_ops set company_id = co, own_1c = case when same then o.own_1c - k else o.own_1c || jsonb_build_object(k, was) end, updated_at = now() where id = o.id;
  else
    if p_reset then v := was #>> '{}'; end if;
    same := btrim(v) = btrim(was #>> '{}');
    update public.cash_ops set purpose = case when same then was #>> '{}' else v end, own_1c = case when same then o.own_1c - k else o.own_1c || jsonb_build_object(k, was) end, updated_at = now() where id = o.id;
  end if;
end $f$;
revoke all on function app_private.cash_own_next(public.cash_ops, public.cash_ops), app_private.cash_own_view(jsonb, boolean, boolean), app_private.cash_own_set(public.cash_ops, text, text, boolean) from public, anon, authenticated;

do $do$
declare z record; d text;
begin
  for z in select f, min(n) n0, jsonb_agg(jsonb_build_array(a, b) order by n) l from (values
    -- правка в ячейке
    (1, 'app_private.cash_cell_fn(jsonb)', $q$if act is null or act not in ('set', 'opts') then$q$, $q$if act is null or act not in ('set', 'opts', 'reset') or act = 'reset' and k not in ('who', 'co', 'purpose') then$q$),
    (2, 'app_private.cash_cell_fn(jsonb)', $q$if act = 'set' then select * into o$q$, $q$if act in ('set', 'reset') then select * into o$q$),
    (3, 'app_private.cash_cell_fn(jsonb)', $q$if o.onec_id is not null and k <> 'comment' and not$q$, $q$if o.onec_id is not null and k not in ('comment', 'who', 'co', 'purpose') and not$q$),
    (4, 'app_private.cash_cell_fn(jsonb)', $q$and o.onec_id is null and k <> 'comment' then$q$, $q$and (o.onec_id is null and k <> 'comment' or k in ('who', 'co', 'purpose')) then$q$),
    (5, 'app_private.cash_cell_fn(jsonb)', $q$if cur is distinct from v_was then$q$, $q$if act = 'reset' then perform app_private.cash_own_set(o, k, null, true); return jsonb_build_object('ok', true); end if;
  if cur is distinct from v_was then$q$),
    (6, 'app_private.cash_cell_fn(jsonb)', $q$elsif o.onec_id is not null then  --$q$, $q$elsif o.onec_id is not null and k in ('who', 'co', 'purpose') then  -- поверх один-эс, прежнее запоминаем
    perform app_private.cash_own_set(o, k, v, false); return jsonb_build_object('ok', true);
  elsif o.onec_id is not null then  --$q$),
    -- обмен
    (7, 'app_private.onec_cash_sync(integer)', $q$counterparty_id = coalesce(c.counterparty_id, q.counterparty_id),$q$, $q$counterparty_id = case when q.own_1c ? 'who' then q.counterparty_id else coalesce(c.counterparty_id, q.counterparty_id) end,$q$),
    (8, 'app_private.onec_cash_sync(integer)', $q$counterparty_name = c.counterparty_name, company_id = c.company_id, purpose = c.purpose, kind = c.kind,$q$, $q$counterparty_name = case when q.own_1c ? 'who' then q.counterparty_name else c.counterparty_name end,
        company_id = case when q.own_1c ? 'co' then q.company_id else c.company_id end, purpose = case when q.own_1c ? 'purpose' then q.purpose else c.purpose end,
        own_1c = app_private.cash_own_next(q, c), kind = c.kind,$q$),
    -- журнал
    (9, 'app_private.cash_journal(jsonb)', $q$o.edited_at, o.edited_by_name, $q$, $q$o.edited_at, o.edited_by_name, o.own_1c, $q$),
    (10, 'app_private.cash_journal(jsonb)', $q$- 'jr' - 'rn') || jsonb_build_object($q$, $q$- 'jr' - 'rn' - 'own_1c') || jsonb_build_object(
          'own', app_private.cash_own_view(r.own_1c, v_free, v_iban),$q$),
    (11, 'app_private.cash_journal(jsonb)', $q$'cp_del', exists ($q$, $q$'cp_del', not r.own_1c ? 'who' and exists ($q$),
    -- отбор «отличается от один-эс»
    (12, 'app_private.cash_jr_spec()', $q$"link":"id",$q$, $q$"link":"id","own":"id",$q$),
    (13, 'app_private.cash_conds(jsonb)', $q$if c->>'f' = 'link' then$q$, $q$if c->>'f' = 'own' then
      c := jsonb_build_object('f', 'id', 'op', 'in', 'v', coalesce((select jsonb_agg(q.id::text) from public.cash_ops q where q.own_1c <> '{}'), '[]'));
    elsif c->>'f' = 'link' then$q$)) x(n, f, a, b) group by f loop
    d := pg_get_functiondef(z.f::regprocedure);
    continue when position(z.l->0->>1 in d) > 0;  -- уже стоит
    for i in 0 .. jsonb_array_length(z.l) - 1 loop
      if (length(d) - length(replace(d, z.l->i->>0, ''))) / length(z.l->i->>0) <> 1 then raise exception 'cash_rows_own: % изменилась, не найдено место: %', z.f, z.l->i->>0; end if;
      d := replace(d, z.l->i->>0, z.l->i->>1);
    end loop;
    execute d;
  end loop;
end $do$;
notify pgrst, 'reload schema';
