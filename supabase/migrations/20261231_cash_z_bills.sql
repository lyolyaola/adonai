-- Накладные в оплате покупателя для кассы, которую ведёт один-эс (Оля, 28.12.2026: «Когда ставишь оплату… оптового, нужно подтягивать документ, который он оплачивает…
-- Как подтягивать накладные, если это 1, 2 и 3 накладные могут быть?»).
-- Отмеченные накладные лежат вместе с ордером, который ждёт один-эс (cash_wait.split), и остаются после того, как пара сошлась.
-- В долги они не входят: долг считается по один-эс, иначе одна оплата посчиталась бы дважды. В один-эс ничего не отправляется.
-- Повтор безопасен. Откат: supabase/ops/cash_bills/rollback.sql (столбец с данными остаётся).
begin;
alter table app_private.cash_wait add column if not exists split jsonb;  -- [{contract, doc, amt}], doc null — аванс по договору

-- проверить и привести в порядок: чужих, закрытых и двойных накладных нет, сумма строк равна ордеру. Больше суммы самой накладной не пишем, лишнее — аванс
create or replace function app_private.cash_bills_clean(p_desk uuid, p_co uuid, p_kind text, p_cp bigint, p_amt numeric, p_split jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare L jsonb := coalesce(nullif(p_split, 'null'::jsonb), '[]'::jsonb); ct text[]; org text; x record; am numeric; r jsonb := '[]'; ex jsonb := '{}';
begin
  if jsonb_typeof(L) <> 'array' or jsonb_array_length(L) > 100 then raise exception using errcode = '22023', message = 'bad_split'; end if;
  if L = '[]'::jsonb then return null; end if;
  if p_kind is distinct from 'buyer' or p_cp is null then raise exception using errcode = '22023', message = 'bad_split'; end if;
  if (select k.currency from public.cash_desks k where k.id = p_desk) is distinct from 'UAH' then raise exception using errcode = '22023', message = 'split_cur'; end if;
  begin
    if exists (select 1 from jsonb_array_elements(L) e where jsonb_typeof(e) <> 'object' or coalesce(e->>'contract', '') = '' or coalesce((e->>'amt')::numeric, 0) <= 0 or round((e->>'amt')::numeric, 2) <> (e->>'amt')::numeric) then
      raise exception using errcode = '22023', message = 'bad_split'; end if;
  exception when invalid_text_representation or numeric_value_out_of_range then raise exception using errcode = '22023', message = 'bad_split'; end;
  select array_agg(distinct e->>'contract') into ct from jsonb_array_elements(L) e;
  org := app_private.cash_1c_org(p_desk, p_co);
  if exists (select 1 from unnest(ct) c where not exists (select 1 from app_private.cash_split_contracts(p_cp, org) z where z.code_1c = c)) then raise exception using errcode = '22023', message = 'bad_contract'; end if;
  if exists (select 1 from jsonb_array_elements(L) e where coalesce(e->>'doc', '') <> '' group by e->>'doc', e->>'contract' having count(*) > 1) then raise exception using errcode = '22023', message = 'split_dup'; end if;
  if (select sum((e->>'amt')::numeric) from jsonb_array_elements(L) e) is distinct from p_amt then raise exception using errcode = '22023', message = 'split_sum'; end if;
  for x in select e->>'contract' contract, nullif(e->>'doc', '') doc, (e->>'amt')::numeric amt from jsonb_array_elements(L) with ordinality t(e, i) order by i loop
    if x.doc is null then am := 0;
    else
      select sum(d.amt) into am from app_private.settle_doc d where d.contract = x.contract and d.doc = x.doc and d.amt > 0;
      if am is null or x.doc ~ '^Касса:|Ордер|Поручение' or app_private.cash_split_access(x.doc) <> 'full' then raise exception using errcode = '22023', message = 'split_doc'; end if;
      r := r || jsonb_build_object('contract', x.contract, 'doc', x.doc, 'amt', least(x.amt, am));
    end if;
    if x.amt > am then ex := ex || jsonb_build_object(x.contract, coalesce((ex->>x.contract)::numeric, 0) + x.amt - am); end if;
  end loop;
  return r || coalesce((select jsonb_agg(jsonb_build_object('contract', key, 'doc', null, 'amt', value::numeric) order by key) from jsonb_each_text(ex)), '[]'::jsonb);
end $$;
-- договор ордера — тот, по которому больше денег
create or replace function app_private.cash_bills_ct(p_split jsonb) returns text language sql immutable set search_path to '' as $$
  select e->>'contract' from jsonb_array_elements(p_split) e group by 1 order by sum((e->>'amt')::numeric) desc, 1 limit 1 $$;
-- показать: номер, дата, сумма. Закрытая для человека накладная — без номера
create or replace function app_private.cash_wait_bills(p_split jsonb) returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_agg(case when nullif(e->>'doc', '') is null then jsonb_build_object('adv', true, 'sum', (e->>'amt')::numeric, 'contract', e->>'contract')
      when app_private.cash_split_access(e->>'doc') = 'full' then app_private.cash_split_name(e->>'doc') || jsonb_build_object('doc', e->>'doc', 'sum', (e->>'amt')::numeric, 'contract', e->>'contract')
      else jsonb_build_object('locked', true, 'sum', (e->>'amt')::numeric) end order by i) from jsonb_array_elements(p_split) with ordinality t(e, i) $$;

-- накладные покупателя для выбора: непогашенные и всё за 60 дней (долг на сайте и в один-эс бывает разный, поэтому и «погашенную» можно найти по номеру)
create or replace function app_private.cash_bills_fn(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' set jit to 'off' as $$
declare v_desk uuid := nullif(p->>'desk', '')::uuid; v_co uuid := nullif(nullif(p->>'company', ''), 'none')::uuid; v_cp bigint := nullif(p->>'cp', '')::bigint; v_wait bigint := nullif(p->>'wait', '')::bigint; org text; ct text[];
begin
  if auth.uid() is null or not app_private.acc_edit('cash.journal') or v_desk is null or not app_private.desk_ok(v_desk) or (v_co is not null and not app_private.co_ok(v_co)) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  org := app_private.cash_1c_org(v_desk, v_co);
  select array_agg(z.code_1c) into ct from app_private.cash_split_contracts(v_cp, org) z;
  if ct is null then return jsonb_build_object('contracts', '[]'::jsonb, 'docs', '[]'::jsonb, 'hidden', 0); end if;
  perform app_private.cash_split_fresh(ct);
  return (with d as materialized (select sd.contract, sd.doc, min(sd.at) at, sum(sd.amt) amt, greatest(sum(sd.open), 0) debt from app_private.settle_doc sd where sd.contract = any(ct) and sd.amt > 0 and sd.doc !~ '^Касса:|Ордер|Поручение' group by 1, 2),
      k as materialized ((select * from d where d.debt > 0 order by d.at desc, d.doc limit 300) union (select * from d where d.at > now() - interval '60 days' order by d.at desc, d.doc limit 300)),
      q as materialized (select k.*, app_private.cash_split_access(k.doc) acc from k),
      -- уже отмечены в другом ордере, который ещё ждёт один-эс
      h as (select e->>'contract' contract, e->>'doc' doc, sum((e->>'amt')::numeric) amt, string_agg('А-' || w.id, ', ' order by w.id) filter (where app_private.cash_ok(w.desk_id, w.company_id)) nos
          from app_private.cash_wait w cross join lateral jsonb_array_elements(w.split) e where w.counterparty_id = v_cp and w.op_id is null and w.cancelled_at is null and jsonb_typeof(w.split) = 'array' and w.id is distinct from v_wait and e->>'doc' is not null group by 1, 2)
    select jsonb_build_object('contracts', (select jsonb_agg(jsonb_build_object('id', z.code_1c, 'name', z.name, 'code', z.code) order by z.name, z.code_1c) from app_private.cash_split_contracts(v_cp, org) z),
      'docs', coalesce((select jsonb_agg(app_private.cash_split_name(q.doc) || jsonb_build_object('doc', q.doc, 'contract', q.contract, 'amt', q.amt, 'debt', q.debt) || case when h.doc is not null then jsonb_build_object('held', h.amt, 'held_no', coalesce(h.nos, '')) else '{}'::jsonb end order by q.at desc, q.doc)
          from q left join h on h.contract = q.contract and h.doc = q.doc where q.acc = 'full'), '[]'::jsonb),
      'hidden', (select count(*) from q where q.acc = 'row' and q.debt > 0)));
end $$;
create or replace function public.cash_bills(p jsonb) returns jsonb language sql set search_path to '' as $$ select app_private.out_mask(app_private.cash_bills_fn(p)) $$;

-- прежние функции: принять накладные, показать их, дописать к ордеру, который ещё ждёт
do $do$
declare e record; d text; n int;
begin
  for e in select * from (values
    (1, 'app_private.cash_draft_clean(jsonb)', $a$     or (e.key = 'auto' and$a$, $b$     or (e.key = 'split' and jsonb_typeof(e.value) = 'array' and length(e.value::text) < 20000)
     or (e.key = 'auto' and$b$),
    (2, 'app_private.cash_fast_fn(jsonb)', $a$'point', x->>'pt')$a$, $b$'point', x->>'pt', 'split', x->'split')$b$),
    (3, 'app_private.cash_fast_fn(jsonb)', $a$        || case when x->>'kind' = 'retail' and v_nm is not null then jsonb_build_object('shop_1c'$a$, $b$        || case when jsonb_typeof(x->'split') = 'array' then jsonb_build_object('split', x->'split', 'split_over', true) else '{}'::jsonb end
        || case when x->>'kind' = 'retail' and v_nm is not null then jsonb_build_object('shop_1c'$b$),
    (4, 'app_private.cash_wait_add(uuid,jsonb)', $a$declare v_id bigint; v_desk uuid$a$, $b$declare v_id bigint; v_split jsonb; v_desk uuid$b$),
    (5, 'app_private.cash_wait_add(uuid,jsonb)', $a$  -- договор и статья, как в один-эс: выбранные человеком$a$, $b$  v_split := app_private.cash_bills_clean(v_desk, v_co, v_kind, v_cp, v_amt, p->'split');  -- какие накладные закрывает эта оплата
  if v_split is not null then v_ct := app_private.cash_bills_ct(v_split); end if;
  -- договор и статья, как в один-эс: выбранные человеком$b$),
    (6, 'app_private.cash_wait_add(uuid,jsonb)', $a$insert into app_private.cash_wait (via_name,$a$, $b$insert into app_private.cash_wait (split, via_name,$b$),
    (7, 'app_private.cash_wait_add(uuid,jsonb)', $a$  values (v_via,$a$, $b$  values (v_split, v_via,$b$),
    (8, 'app_private.cash_wait_row(app_private.cash_wait)', $a$'matched_by', w.matched_by_name)$a$, $b$'matched_by', w.matched_by_name, 'pays', app_private.cash_wait_bills(w.split))$b$),
    (9, 'app_private.cash_wait_fn(jsonb)', $a$'matched_by', m.matched_by_name, 'matched_at', m.matched_at)$a$, $b$'matched_by', m.matched_by_name, 'matched_at', m.matched_at, 'pays', app_private.cash_wait_bills(m.split))$b$),
    (10, 'app_private.cash_wait_fn(jsonb)', $a$  elsif act = 'split' then$a$, $b$  elsif act = 'bills' then     -- накладные к ордеру, который ещё ждёт: могли прийти из один-эс позже денег
    if w.op_id is not null then raise exception using errcode = '22023', message = 'wait_paired'; end if;
    w.split := app_private.cash_bills_clean(w.desk_id, w.company_id, w.kind, w.counterparty_id, w.amount, p->'split');
    update app_private.cash_wait set split = w.split, contract_1c = coalesce(app_private.cash_bills_ct(w.split), contract_1c), updated_at = now() where id = w.id;
  elsif act = 'split' then$b$),
    (11, 'app_private.cash_day_fn(jsonb)', $a$'cancelled_at', o.cancelled_at, 'cancelled_by_name', o.cancelled_by_name,$a$, $b$'bills', app_private.cash_wait_bills(x.split), 'cancelled_at', o.cancelled_at, 'cancelled_by_name', o.cancelled_by_name,$b$),
    (12, 'app_private.cash_day_fn(jsonb)', $a$'src', 'wait', 'cancelled_at', w.cancelled_at,$a$, $b$'src', 'wait', 'bills', app_private.cash_wait_bills(w.split), 'cancelled_at', w.cancelled_at,$b$)
  ) v(i, fn, a, b) order by i loop
    d := pg_get_functiondef(e.fn::regprocedure);
    continue when position(e.b in d) > 0;
    n := (length(d) - length(replace(d, e.a, ''))) / length(e.a);
    if n <> 1 then raise exception 'cash_bills %: % место для правки найдено % раз', e.i, e.fn, n; end if;
    execute replace(d, e.a, e.b);
  end loop;
end $do$;

do $$
declare f text;
begin
  foreach f in array array['app_private.cash_bills_clean(uuid,uuid,text,bigint,numeric,jsonb)', 'app_private.cash_bills_ct(jsonb)', 'app_private.cash_wait_bills(jsonb)', 'app_private.cash_bills_fn(jsonb)', 'public.cash_bills(jsonb)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  grant execute on function app_private.cash_bills_fn(jsonb), public.cash_bills(jsonb) to authenticated;
end $$;
commit;
notify pgrst, 'reload schema';
