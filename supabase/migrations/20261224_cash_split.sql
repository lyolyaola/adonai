-- CASH-SETTLE-001 (24.12.2026). «Расшифровка платежа» в ПКО «Оплата от покупателя», как в один-эс: одна оплата — несколько накладных и договоров,
-- полностью или частично, остаток явно авансом. Второго учёта нет: строки расшифровки становятся движениями тех же взаиморасчётов (settle_mov).
-- Деньги не блокируем: если накладная уже оплачена, ордер проводится, но её долг второй раз не гасится — лишнее человек явно оставляет авансом.
-- «Без разбивки» работает как раньше: деньги закрывают самые старые долги по договору.
-- Нужны миграции 20261224_cash_fast.sql и 20261224_cash_to_1c.sql. Откат: supabase/ops/cash_split/rollback.sql
begin;
do $$ begin if to_regprocedure('app_private.cash_1c_settle(bigint)') is null then raise exception 'сначала 20261224_cash_to_1c.sql'; end if; end $$;

create table if not exists app_private.cash_split (
  id bigserial primary key, op_id bigint not null references public.cash_ops(id), line int not null,
  contract text not null, doc text,                       -- doc пусто: аванс по договору
  amt numeric(14, 2) not null check (amt > 0), by_name text, at timestamptz not null default now(), off_at timestamptz);  -- прежние строки не стираются, а гасятся
create unique index if not exists cash_split_now on app_private.cash_split (op_id, line) where off_at is null;
create index if not exists cash_split_doc on app_private.cash_split (doc) where off_at is null;
-- ключ сохранения формы: повтор после обрыва связи возвращает тот же ордер
create table if not exists app_private.cash_save_key (key uuid primary key, user_id uuid not null, op_id bigint, at timestamptz not null default now());
alter table app_private.cash_split enable row level security; alter table app_private.cash_save_key enable row level security;
revoke all on app_private.cash_split, app_private.cash_save_key from public, anon, authenticated; revoke all on sequence app_private.cash_split_id_seq from public, anon, authenticated;

/* ---------- движения взаиморасчётов ---------- */
-- одна строка ордера без разбивки или по строке на каждую строку расшифровки; ref — какую накладную закрывает, «Аванс» — никакую
create or replace function app_private.cash_1c_settle(p_op bigint) returns void language plpgsql security definer set search_path to '' as $f$
declare o public.cash_ops; k record; d text := 'Касса:' || p_op; own boolean; n jsonb; m jsonb;
begin
  select * into o from public.cash_ops where id = p_op;
  select * into k from app_private.cash_1c_kind(o.kind);
  own := exists (select 1 from app_private.cash_1c z where z.op_id = p_op) or not exists (select 1 from app_private.onec_cash_desks x where x.desk_id = o.desk_id);
  if own and o.onec_id is null and o.cancelled_at is null and coalesce(k.s, 0) <> 0 then
    if exists (select 1 from app_private.cash_split s where s.op_id = p_op and s.off_at is null) then
      select jsonb_agg(jsonb_build_object('line', s.line, 'at', o.op_at, 'cp', c.partner_1c, 'contract', s.contract, 'org', c.org_1c, 'amt', (k.s * s.amt)::numeric(20, 2), 'ref', coalesce(s.doc, 'Аванс')) order by s.line) into n
        from app_private.cash_split s join public.onec_contracts c on c.code_1c = s.contract where s.op_id = p_op and s.off_at is null;
    else
      select jsonb_agg(jsonb_build_object('line', 0, 'at', o.op_at, 'cp', c.partner_1c, 'contract', c.code_1c, 'org', c.org_1c, 'amt', (k.s * o.amount)::numeric(20, 2), 'ref', null)) into n from public.onec_contracts c where c.code_1c = o.contract_1c;
    end if;
  end if;
  select jsonb_agg(jsonb_build_object('line', x.line, 'at', x.at, 'cp', x.cp, 'contract', x.contract, 'org', x.org, 'amt', x.amt::numeric(20, 2), 'ref', x.ref) order by x.line) into m from app_private.settle_mov x where x.doc = d;
  if n is not distinct from m then return; end if;
  insert into app_private.settle_dirty(contract) select distinct e->>'contract' from jsonb_array_elements(coalesce(m, '[]') || coalesce(n, '[]')) e order by 1 on conflict do nothing;
  delete from app_private.settle_mov x where x.doc = d;
  insert into app_private.settle_mov(doc, line, at, cp, contract, org, amt, ref)
    select d, (e->>'line')::int, (e->>'at')::timestamptz, e->>'cp', e->>'contract', e->>'org', (e->>'amt')::numeric, e->>'ref' from jsonb_array_elements(coalesce(n, '[]')) e;
end $f$;

do $do$
declare d text; e text[][]; i int; f text;
begin
  -- расчёт договора: строка расшифровки закрывает только названную накладную; остальное — аванс, его возьмёт следующая отгрузка. Два пересчёта одного договора не идут разом
  f := 'app_private.settle_contract(text)'; d := pg_get_functiondef(f::regprocedure);
  if position('Касса:%' in d) = 0 then
    e := array[array[E'begin\n  delete from app_private.settle_link where contract = c;', E'begin\n  perform pg_advisory_xact_lock(hashtextextended(''settle:'' || c, 0));\n  delete from app_private.settle_link where contract = c;'],
               array[E'        continue when pass = 2 and', E'        continue when pass = 3 and mv.ref is not null and mv.doc like ''Касса:%'';\n        continue when pass = 2 and']];
    for i in 1 .. array_length(e, 1) loop
      if (length(d) - length(replace(d, e[i][1], ''))) / length(e[i][1]) <> 1 then raise exception 'cash_split: % изменилась (место %)', f, i; end if; d := replace(d, e[i][1], e[i][2]); end loop;
    execute d;
  end if;
  -- изменилась расшифровка — документ для один-эс новый (ордеров без расшифровки не касается)
  f := 'app_private.cash_1c_touch(bigint)'; d := pg_get_functiondef(f::regprocedure);
  if position('cash_split' in d) = 0 then
    e := array[array['o.cancelled_at is not null)::text);', 'o.cancelled_at is not null)::text || coalesce((select string_agg(concat_ws(''/'', s.line, s.contract, s.doc, s.amt), '';'' order by s.line) from app_private.cash_split s where s.op_id = p_op and s.off_at is null), ''''));']];
    if (length(d) - length(replace(d, e[1][1], ''))) / length(e[1][1]) <> 1 then raise exception 'cash_split: % изменилась', f; end if;
    execute replace(d, e[1][1], e[1][2]);
  end if;
  -- какие накладные уходят в один-эс: из расшифровки. Несколько договоров в одном ордере обработка один-эс пока не умеет — такой ордер не отправляем, а говорим об этом
  f := 'app_private.cash_1c_doc(bigint)'; d := pg_get_functiondef(f::regprocedure);
  if position('cash_split' in d) = 0 then
    e := array[array['    rest := o.amount;', E'    if exists (select 1 from app_private.cash_split s where s.op_id = o.id and s.off_at is null) then\n      if (select count(distinct s.contract) from app_private.cash_split s where s.op_id = o.id and s.off_at is null) > 1 then return jsonb_build_object(''err'', ''split''); end if;\n      select jsonb_agg(jsonb_build_object(''sum'', y.amt::text, ''doc'', y.doc) order by y.doc = '''', y.doc) into l from (select sum(s.amt) amt, case when ct.by_doc and s.doc like ''Документ.%'' and s.doc !~ ''Ордер|Поручение|Корректировка'' then s.doc else '''' end doc\n        from app_private.cash_split s where s.op_id = o.id and s.off_at is null group by 2) y;\n      return jsonb_build_object(''f'', f, ''lines'', l);\n    end if;\n    rest := o.amount;']];
    if (length(d) - length(replace(d, e[1][1], ''))) / length(e[1][1]) <> 1 then raise exception 'cash_split: % изменилась', f; end if;
    execute replace(d, e[1][1], e[1][2]);
  end if;
  -- запись ордера: расшифровка сохраняется вместе с ним, одной операцией
  f := 'app_private.cash_op_save_ho(jsonb)'; d := pg_get_functiondef(f::regprocedure);
  if position('cash_split_apply' in d) = 0 then
    e := array[array[E'  return v_id;\nend', E'  perform app_private.cash_split_apply(v_id, p);\n  return v_id;\nend']];
    if (length(d) - length(replace(d, e[1][1], ''))) / length(e[1][1]) <> 1 then raise exception 'cash_split: % изменилась', f; end if;
    execute replace(d, e[1][1], e[1][2]);
  end if;
  f := 'app_private.cash_op_save_gl(jsonb)'; d := pg_get_functiondef(f::regprocedure);
  if position('cash_save_key' in d) = 0 then
    e := array[array[E'begin\n  if v_acc is not null and v_acc not in', E'begin\n  if v_id is null and nullif(p->>''key'', '''') is not null then  -- повтор той же формы: второй ордер не создаём\n    insert into app_private.cash_save_key(key, user_id) values ((p->>''key'')::uuid, auth.uid()) on conflict (key) do nothing;\n    if not found then\n      select z.op_id into v_res from app_private.cash_save_key z where z.key = (p->>''key'')::uuid and z.user_id = auth.uid();\n      if v_res is null then raise exception using errcode = ''22023'', message = ''not_found''; end if;\n      return v_res;\n    end if;\n  end if;\n  if v_acc is not null and v_acc not in'],
               array[E'  return v_res;\nend $function$', E'  if v_id is null and nullif(p->>''key'', '''') is not null then update app_private.cash_save_key set op_id = v_res where key = (p->>''key'')::uuid; end if;\n  return v_res;\nend $function$']];
    for i in 1 .. array_length(e, 1) loop
      if (length(d) - length(replace(d, e[i][1], ''))) / length(e[i][1]) <> 1 then raise exception 'cash_split: % изменилась (место %)', f, i; end if; d := replace(d, e[i][1], e[i][2]); end loop;
    execute d;
  end if;
end $do$;

/* ---------- расшифровка ---------- */
-- договоры, по которым есть новые движения, пересчитать сейчас, не дожидаясь фоновой задачи
create or replace function app_private.cash_split_fresh(p_ct text[]) returns void language plpgsql security definer set search_path to '' as $f$
declare c text;
begin
  for c in select x.contract from app_private.settle_dirty x where x.contract = any(p_ct) order by 1 loop
    perform app_private.settle_contract(c); delete from app_private.settle_dirty where contract = c;
  end loop;
end $f$;

create or replace function app_private.cash_split_contracts(p_cp bigint, p_org text) returns table(code_1c text, name text, code text, org_1c text) language sql stable security definer set search_path to '' as $f$
  select c.code_1c, c.name, c.code, c.org_1c from public.onec_contracts c join public.onec_partners p on p.code_1c = c.partner_1c
   where p.counterparty_id = p_cp and not p.deleted and not c.deleted and c.kind ilike '%покупател%' and (p_org is null or c.org_1c = p_org) and app_private.co_ok_1c(c.org_1c) $f$;

-- долг по накладной сейчас; то, что закрыл сам этот ордер, возвращено
create or replace function app_private.cash_split_debt(p_contract text, p_doc text, p_op bigint) returns numeric language sql stable security definer set search_path to '' as $f$
  select greatest(coalesce((select sum(d.open) from app_private.settle_doc d where d.contract = p_contract and d.doc = p_doc), 0), 0)
       + coalesce((select sum(l.amt) from app_private.settle_link l where l.contract = p_contract and p_op is not null and ((l.a = p_doc and l.b = 'Касса:' || p_op) or (l.b = p_doc and l.a = 'Касса:' || p_op))), 0) $f$;

create or replace function app_private.cash_split_access(p_doc text) returns text language sql stable security definer set search_path to '' as $f$
  select case when p_doc like 'Остаток:%' then 'full' else app_private.onec_link_access(p_doc) end $f$;

create or replace function app_private.cash_split_name(p_doc text) returns jsonb language sql stable security definer set search_path to '' as $f$
  select case when p_doc like 'Остаток:%' then jsonb_build_object('kind', 'Остаток', 'no', null, 'at', '2026-01-01')
    else coalesce((select jsonb_build_object('kind', r.meta, 'no', r.data->>'Номер', 'at', app_private.kyiv_day(r.doc_at)) from public.onec_raw r where r.meta = split_part(p_doc, ':', 1) and r.id = split_part(p_doc, ':', 2)), jsonb_build_object('kind', split_part(p_doc, ':', 1))) end $f$;

create or replace function app_private.cash_split_apply(p_op bigint, p jsonb) returns void language plpgsql security definer set search_path to '' as $f$
declare o public.cash_ops; L jsonb := case when p ? 'split' then coalesce(nullif(p->'split', 'null'), '[]') end; org text; ct text[]; old text[]; x record; dt numeric; ov jsonb := '[]'; r jsonb := '[]'; ex jsonb := '{}'; k text; now_l jsonb; n int := 0;
begin
  select * into o from public.cash_ops where id = p_op for update;
  select jsonb_agg(jsonb_build_object('contract', s.contract, 'doc', s.doc, 'amt', s.amt) order by s.line), array_agg(distinct s.contract) into now_l, old from app_private.cash_split s where s.op_id = p_op and s.off_at is null;
  if L is null then  -- ордер правят не из формы с расшифровкой: молча рассинхронизировать её нельзя
    if now_l is not null and o.cancelled_at is null and (o.kind <> 'buyer' or o.amount <> (select sum((e->>'amt')::numeric) from jsonb_array_elements(now_l) e)
        or exists (select 1 from unnest(old) c where not app_private.cash_1c_contract_ok(c, o.counterparty_id))) then raise exception using errcode = '22023', message = 'split_stale'; end if;
    return;
  end if;
  if jsonb_typeof(L) <> 'array' or jsonb_array_length(L) > 200 then raise exception using errcode = '22023', message = 'bad_split'; end if;
  if L <> '[]' then
    if o.kind <> 'buyer' or o.onec_id is not null or o.counterparty_id is null then raise exception using errcode = '22023', message = 'bad_split'; end if;
    if (select d.currency from public.cash_desks d where d.id = o.desk_id) <> 'UAH' then raise exception using errcode = '22023', message = 'split_cur'; end if;
    org := app_private.cash_1c_org(o.desk_id, o.company_id);
    begin
      select array_agg(distinct e->>'contract') into ct from jsonb_array_elements(L) e;
      if exists (select 1 from jsonb_array_elements(L) e where e->>'contract' is null or coalesce((e->>'amt')::numeric, 0) <= 0 or round((e->>'amt')::numeric, 2) <> (e->>'amt')::numeric) then raise exception using errcode = '22023', message = 'bad_split'; end if;
    exception when invalid_text_representation or numeric_value_out_of_range then raise exception using errcode = '22023', message = 'bad_split'; end;
    if exists (select 1 from unnest(ct) c where not exists (select 1 from app_private.cash_split_contracts(o.counterparty_id, org) z where z.code_1c = c)) then raise exception using errcode = '22023', message = 'bad_contract'; end if;
    if exists (select 1 from jsonb_array_elements(L) e where nullif(e->>'doc', '') is not null group by e->>'doc', e->>'contract' having count(*) > 1) then raise exception using errcode = '22023', message = 'split_dup'; end if;
    if (select sum((e->>'amt')::numeric) from jsonb_array_elements(L) e) <> o.amount then raise exception using errcode = '22023', message = 'split_sum'; end if;
    -- двое платят одну накладную: договоры по очереди, долг смотрим уже после замка
    for k in select c from unnest(ct) c order by c loop perform pg_advisory_xact_lock(hashtextextended('settle:' || k, 0)); end loop;
    -- долг считаем так, будто этого ордера ещё нет: иначе он (новый или задним числом) сам заслонит чужую оплату той же накладной
    with z as (delete from app_private.settle_mov m where m.doc = 'Касса:' || p_op returning m.contract) insert into app_private.settle_dirty(contract) select distinct z.contract from z order by 1 on conflict do nothing;
    perform app_private.cash_split_fresh(ct);
    for x in select e->>'contract' contract, nullif(e->>'doc', '') doc, (e->>'amt')::numeric amt from jsonb_array_elements(L) with ordinality t(e, i) order by i loop
      if x.doc is null then ex := ex || jsonb_build_object(x.contract, coalesce((ex->>x.contract)::numeric, 0) + x.amt); continue; end if;
      if x.doc ~ '^Касса:|Ордер|Поручение' or not exists (select 1 from app_private.settle_doc d where d.contract = x.contract and d.doc = x.doc and d.amt > 0) or app_private.cash_split_access(x.doc) <> 'full' then raise exception using errcode = '22023', message = 'split_doc'; end if;
      dt := app_private.cash_split_debt(x.contract, x.doc, null);
      if x.amt > dt then
        ov := ov || (app_private.cash_split_name(x.doc) || jsonb_build_object('debt', dt, 'amt', x.amt, 'doc', x.doc));
        ex := ex || jsonb_build_object(x.contract, coalesce((ex->>x.contract)::numeric, 0) + x.amt - dt);
      end if;
      if least(x.amt, dt) > 0 then r := r || jsonb_build_object('contract', x.contract, 'doc', x.doc, 'amt', least(x.amt, dt)); end if;
    end loop;
    if ov <> '[]' and not coalesce((p->>'split_over')::boolean, false) then raise exception using errcode = '22023', message = 'split_over', detail = ov::text; end if;
    r := r || coalesce((select jsonb_agg(jsonb_build_object('contract', key, 'doc', null, 'amt', value::numeric) order by key) from jsonb_each_text(ex)), '[]');
  end if;
  if (select jsonb_agg(jsonb_build_object('contract', e->>'contract', 'doc', e->>'doc', 'amt', (e->>'amt')::numeric(14, 2)) order by i) from jsonb_array_elements(r) with ordinality t(e, i)) is not distinct from now_l then
    if L <> '[]' then perform app_private.cash_1c_settle(p_op); perform app_private.cash_split_fresh(ct || coalesce(old, '{}')); end if;
    return;
  end if;
  update app_private.cash_split set off_at = now() where op_id = p_op and off_at is null;
  for x in select e from jsonb_array_elements(r) e loop n := n + 1; insert into app_private.cash_split(op_id, line, contract, doc, amt, by_name) values (p_op, n, x.e->>'contract', x.e->>'doc', (x.e->>'amt')::numeric, app_private.my_name()); end loop;
  insert into public.audit_log(user_id, user_name, section, tbl, row_id, action, old_data, new_data)
    select w.uid, w.uname, 'cash', 'cash_split', p_op::text, 'update', jsonb_build_object('split', now_l), jsonb_build_object('split', case when r <> '[]' then r end) from app_private.audit_who() w;
  -- договор ордера — где больше денег; от этой правки и движения, и документ для один-эс строятся заново
  if r <> '[]' then
    k := (select e->>'contract' from jsonb_array_elements(r) e group by 1 order by sum((e->>'amt')::numeric) desc, 1 limit 1);
    if k is distinct from o.contract_1c then update public.cash_ops set contract_1c = k where id = p_op; end if;
  end if;
  perform app_private.cash_1c_touch(p_op);
  perform app_private.cash_split_fresh(coalesce(ct, '{}') || coalesce(old, '{}'));
end $f$;

create or replace function app_private.cash_split_fn(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $f$
declare a text := p->>'action'; v_op bigint := nullif(p->>'op', '')::bigint; o public.cash_ops; org text; ct text[]; res jsonb;
begin
  if not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_op is not null then
    select * into o from public.cash_ops where id = v_op;
    if o.id is null or not app_private.cash_ok(o.desk_id, o.company_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  end if;

  if a = 'view' then  -- что закрыл этот ордер
    select coalesce(jsonb_agg(case when s.doc is null then jsonb_build_object('adv', true, 'amt', s.amt, 'contract', c.name) when app_private.cash_split_access(s.doc) = 'full' then app_private.cash_split_name(s.doc) || jsonb_build_object('doc', s.doc, 'amt', s.amt, 'contract', c.name)
        else jsonb_build_object('locked', true, 'amt', s.amt) end order by s.line), '[]') into res from app_private.cash_split s left join public.onec_contracts c on c.code_1c = s.contract where s.op_id = v_op and s.off_at is null;
    return res;
  end if;

  if not app_private.acc_edit('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if a = 'docs' then  -- непогашенные накладные контрагента, от старых к новым
    if nullif(p->>'desk', '') is null or not app_private.desk_ok((p->>'desk')::uuid) or (nullif(p->>'company', '') is not null and not app_private.co_ok((p->>'company')::uuid)) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    org := app_private.cash_1c_org((p->>'desk')::uuid, nullif(p->>'company', '')::uuid);
    select array_agg(z.code_1c) into ct from app_private.cash_split_contracts((p->>'cp')::bigint, org) z;
    if ct is null then return jsonb_build_object('contracts', '[]'::jsonb, 'docs', '[]'::jsonb, 'lines', '[]'::jsonb, 'hidden', 0); end if;
    perform app_private.cash_split_fresh(ct);
    return (with d as (select sd.contract, sd.doc, min(sd.at) at, sum(sd.amt) amt, app_private.cash_split_debt(sd.contract, sd.doc, v_op) debt from app_private.settle_doc sd where sd.contract = any(ct) and sd.amt > 0 and sd.doc !~ '^Касса:|Ордер|Поручение' group by 1, 2),
        q as (select d.*, app_private.cash_split_access(d.doc) acc from d where d.debt > 0)
      select jsonb_build_object(
        'contracts', (select jsonb_agg(jsonb_build_object('id', z.code_1c, 'name', z.name, 'code', z.code) order by z.name, z.code_1c) from app_private.cash_split_contracts((p->>'cp')::bigint, org) z),
        'docs', coalesce((select jsonb_agg(app_private.cash_split_name(x.doc) || jsonb_build_object('doc', x.doc, 'contract', x.contract, 'amt', x.amt, 'debt', x.debt) order by x.at, x.doc) from (select * from q where acc = 'full' order by at, doc limit 500) x), '[]'),
        'more', (select count(*) > 500 from q where acc = 'full'), 'hidden', (select count(*) from q where acc = 'row'),
        'lines', coalesce((select jsonb_agg(jsonb_build_object('contract', s.contract, 'doc', s.doc, 'amt', s.amt) order by s.line) from app_private.cash_split s where s.op_id = v_op and s.off_at is null), '[]')));
  elsif a = 'copy' then  -- строки копируемого ордера с сегодняшним долгом; сами оплаты не копируются
    select array_agg(distinct x.contract) into ct from (select s.contract from app_private.cash_split s where s.op_id = v_op and s.off_at is null
      union select split_part(e->>'contract', ':', case when e->>'contract' like '%:%' then 2 else 1 end) from jsonb_array_elements(case when jsonb_typeof(o.onec->'pays') = 'array' then o.onec->'pays' else '[]' end) e) x where x.contract <> '';
    perform app_private.cash_split_fresh(coalesce(ct, '{}'));
    return coalesce((select jsonb_agg(case when x.doc is null then jsonb_build_object('contract', x.contract, 'amt', x.amt)
        when app_private.cash_split_access(x.doc) = 'full' then app_private.cash_split_name(x.doc) || jsonb_build_object('doc', x.doc, 'contract', x.contract, 'amt', x.amt, 'debt', app_private.cash_split_debt(x.contract, x.doc, null)) else jsonb_build_object('locked', true) end order by x.n)
      from (select s.line n, s.contract, s.doc, s.amt from app_private.cash_split s where s.op_id = v_op and s.off_at is null
        union all select i::int, coalesce(nullif(split_part(e->>'contract', ':', case when e->>'contract' like '%:%' then 2 else 1 end), ''), (select min(d.contract) from app_private.settle_doc d where d.doc = e->>'doc')), nullif(e->>'doc', ''), (e->>'sum')::numeric
          from jsonb_array_elements(case when jsonb_typeof(o.onec->'pays') = 'array' then o.onec->'pays' else '[]' end) with ordinality t(e, i)) x), '[]');
  end if;
  raise exception using errcode = '22023', message = 'bad_action';
end $f$;
create or replace function public.cash_split(p jsonb) returns jsonb language sql security definer set search_path to '' as $f$ select app_private.out_mask(app_private.cash_split_fn(p)) $f$;

revoke all on function app_private.cash_split_fresh(text[]), app_private.cash_split_contracts(bigint, text), app_private.cash_split_debt(text, text, bigint), app_private.cash_split_access(text), app_private.cash_split_name(text), app_private.cash_split_apply(bigint, jsonb), app_private.cash_split_fn(jsonb) from public, anon, authenticated;
revoke all on function public.cash_split(jsonb) from public, anon; grant execute on function public.cash_split(jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
