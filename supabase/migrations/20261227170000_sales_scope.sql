-- BUH-AUDIT-001, дополнение (Дот, 27.12.2026): «Мотивация продаж» и «Прайсы и остатки» показывают человеку только то, на что у него есть право.
-- Было: премии, оклады и правила всех торговых видел каждый с правом «Заказы» или «Реализации»; правила мог менять любой, кто меняет заказы;
--       в кабинете по чужому person_id отдавалась чужая премия; остатки и движение показывались по всем складам и организациям.
-- Стало: условия и начисления других — право «Зарплатная ведомость», все организации и все склады (сумма считается по всем продажам, по части она была бы неверной);
--       торговый видит только себя; у кого есть «Заказы» или «Реализации», тот видит продажи своих организаций и складов без единой цифры о деньгах человека;
--       правила меняет владелец или тот, кто меняет «Зарплатную ведомость»; остатки — по своим складам и организациям.
-- «Мотивация продаж» по-прежнему открыта ТОЛЬКО ВЛАДЕЛЬЦУ (временная защита Дота 20261227141858): её держит замок app_private.sales_motivation_gate().
-- Открыть людям — отдельно, ops/sales_motivation_gate/open.sql, по слову Оли; закрыть — close.sql. Права людей не меняются. Откат: ops/sales_scope/rollback.sql.

insert into app_private.fn_snapshot(tag, fn, def)
  select 'sales_scope_20261227', x, pg_get_functiondef(x)
  from unnest(array['public.sales_motivation_board(jsonb)', 'public.sales_motivation_my(jsonb)', 'public.sales_motivation_rule_save(jsonb)', 'public.wholesale_catalog(jsonb)',
    'public.stock_cache_refresh()', 'app_private.stock_cache_rebuild()', 'app_private.audit_row_ok(text, jsonb)', 'app_private.sales_catalog__raw(jsonb)']::regprocedure[]) x
  on conflict (tag, fn) do nothing;

-- Замок «Мотивации продаж». Сейчас: только владелец. Открытый замок пускает дальше, к проверке прав; сам он никому ничего не даёт.
create or replace function app_private.sales_motivation_gate() returns boolean language sql stable security definer set search_path to '' as $$ select app_private.is_owner() $$;
-- Видны ли человеку условия и начисления других: зарплатная ведомость, все организации и все склады
create or replace function app_private.sales_pay_ok() returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.is_owner() or app_private.acc_view('salary.sheet') and app_private.co_all() and app_private.wh_ok('') $$;
-- Коды торгового в один-эс для одного физлица (без кодов того, кто спрашивает)
create or replace function app_private.person_agent_codes(p_person bigint) returns text[] language sql stable security definer set search_path to '' as $$
  select coalesce(array_agg(distinct code), '{}') from (
    select 'Справочник.ФизическиеЛица:' || op.code_1c code from public.onec_persons op where op.person_id = p_person and coalesce(op.code_1c, '') <> ''
    union select unnest(app_private.user_agent_codes(u.user_id, p_person)) from public.app_users u where u.person_id = p_person) s where p_person is not null $$;
-- Число из формы правила: только обычное неотрицательное, не больше предела
create or replace function app_private.sales_rule_num(p jsonb, k text, dflt numeric, top numeric) returns numeric language plpgsql immutable set search_path to '' as $$
declare v text := btrim(coalesce(p->>k, '')); begin
  if v = '' then return dflt; end if;
  if v !~ '^[0-9]{1,12}(\.[0-9]{1,6})?$' or v::numeric > top then raise exception using errcode = '22023', message = 'bad_value', detail = k; end if;
  return trim_scale(round(v::numeric, 4));
end $$;
revoke all on function app_private.sales_motivation_gate(), app_private.sales_pay_ok(), app_private.person_agent_codes(bigint), app_private.sales_rule_num(jsonb, text, numeric, numeric) from public, anon, authenticated;


create or replace function public.sales_motivation_board(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_month text := coalesce(nullif(btrim(p->>'month'), ''), to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM'));
  v_start timestamptz;
  v_end timestamptz;
  v_pay boolean := app_private.sales_pay_ok();
  v_salary boolean := app_private.acc_view('salary.sheet');
  v_sales boolean := app_private.acc_view_any(array['sales.orders','doc.sale']) and app_private.my_agent() is null;  -- торговый видит только себя
  v_orgs text[] := app_private.my_orgs_1c();
  v_wa boolean := app_private.wh_ok('');
  v_ws text[] := array(select s.ref from public.user_scope s where s.user_id = auth.uid() and s.kind = 'warehouse');
  v_my_codes text[];
  v_def jsonb;
  v_rows jsonb;
begin
  if not (app_private.sales_motivation_gate() and app_private.me_active()) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if v_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    v_month := to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM');
  end if;
  v_start := ((v_month || '-01')::timestamp at time zone 'Europe/Kyiv');
  v_end := (((v_month || '-01')::date + interval '1 month')::timestamp at time zone 'Europe/Kyiv');

  v_my_codes := app_private.user_agent_codes(auth.uid(), null);

  if not (v_salary or v_sales) and coalesce(array_length(v_my_codes, 1), 0) = 0 then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  select jsonb_build_object(
    'base_salary', r.base_salary, 'sales_pct', r.sales_pct, 'plan_amount', r.plan_amount,
    'plan_bonus', r.plan_bonus, 'over_plan_pct', r.over_plan_pct, 'client_bonus', r.client_bonus,
    'max_return_pct', r.max_return_pct, 'return_penalty_pct', r.return_penalty_pct,
    'note', r.note, 'updated_at', r.updated_at
  ) into v_def
  from public.sales_motivation_rules r
  where r.agent_code is null
  limit 1;

  if v_def is null then
    v_def := jsonb_build_object(
      'base_salary', 0, 'sales_pct', 1.5, 'plan_amount', 0, 'plan_bonus', 0,
      'over_plan_pct', 0, 'client_bonus', 0, 'max_return_pct', 5, 'return_penalty_pct', 0, 'note', ''
    );
  end if;

  with docs as (
    select
      d.agent as agent_code,
      count(*) filter (where d.meta = 'Документ.РеализацияТоваровУслуг')::int as sales_cnt,
      coalesce(sum(d.sum) filter (where d.meta = 'Документ.РеализацияТоваровУслуг'), 0)::numeric as sales_sum,
      count(*) filter (where d.meta = 'Документ.ВозвратТоваровОтПокупателя')::int as ret_cnt,
      coalesce(sum(d.sum) filter (where d.meta = 'Документ.ВозвратТоваровОтПокупателя'), 0)::numeric as ret_sum,
      count(distinct d.cp) filter (where d.meta = 'Документ.РеализацияТоваровУслуг' and coalesce(d.cp, '') <> '')::int as clients_cnt
    from app_private.onec_docs d
    where not d.deleted
      and d.posted
      and d.meta in ('Документ.РеализацияТоваровУслуг', 'Документ.ВозвратТоваровОтПокупателя')
      and d.at >= v_start and d.at < v_end
      and coalesce(d.agent, '') <> ''
      and (v_pay or d.agent = any(v_my_codes)
        or v_sales and d.org = any(v_orgs) and (v_wa or (d.whs <> '{}' and d.whs <@ v_ws)))
    group by d.agent
  ),
  all_agents as (
    select agent_code from docs
    union
    select r.agent_code from public.sales_motivation_rules r
    where r.agent_code is not null and r.active and (v_pay or r.agent_code = any(v_my_codes))   -- само наличие своего правила тоже видно не всем
  ),
  calc as (
    select
      a.agent_code,
      coalesce(nullif(btrim(op.name), ''), nullif(btrim(ar.agent_name), ''), a.agent_code) as agent_name,
      op.person_id,
      coalesce(d.sales_cnt, 0) as sales_cnt,
      round(coalesce(d.sales_sum, 0), 2) as sales_sum,
      coalesce(d.ret_cnt, 0) as ret_cnt,
      round(coalesce(d.ret_sum, 0), 2) as ret_sum,
      round(greatest(coalesce(d.sales_sum, 0) - coalesce(d.ret_sum, 0), 0), 2) as net_sales,
      coalesce(d.clients_cnt, 0) as clients_cnt,
      case when coalesce(d.sales_sum, 0) > 0 then round(coalesce(d.ret_sum, 0) * 100.0 / d.sales_sum, 2) else 0 end as return_pct,
      (ar.id is not null) as has_custom_rule,
      coalesce(ar.base_salary, (v_def->>'base_salary')::numeric) as base_salary,
      coalesce(ar.sales_pct, (v_def->>'sales_pct')::numeric) as sales_pct,
      coalesce(ar.plan_amount, (v_def->>'plan_amount')::numeric) as plan_amount,
      coalesce(ar.plan_bonus, (v_def->>'plan_bonus')::numeric) as plan_bonus,
      coalesce(ar.over_plan_pct, (v_def->>'over_plan_pct')::numeric) as over_plan_pct,
      coalesce(ar.client_bonus, (v_def->>'client_bonus')::numeric) as client_bonus,
      coalesce(ar.max_return_pct, (v_def->>'max_return_pct')::numeric) as max_return_pct,
      coalesce(ar.return_penalty_pct, (v_def->>'return_penalty_pct')::numeric) as return_penalty_pct,
      coalesce(nullif(ar.note, ''), v_def->>'note', '') as rule_note
    from all_agents a
    left join docs d on d.agent_code = a.agent_code
    left join public.onec_persons op on op.code_1c = split_part(a.agent_code, ':', 2)
    left join public.sales_motivation_rules ar on ar.agent_code = a.agent_code and ar.active
  ),
  final_calc as (
    select
      c.*, (v_pay or c.agent_code = any(v_my_codes)) as pay,
      round(c.net_sales * c.sales_pct / 100.0, 2) as pct_part,
      case when c.plan_amount > 0 then round(c.net_sales * 100.0 / c.plan_amount, 1) else null end as plan_pct,
      case when c.plan_amount > 0 and c.net_sales >= c.plan_amount then c.plan_bonus else 0 end as plan_bonus_part,
      case when c.plan_amount > 0 and c.net_sales > c.plan_amount and c.over_plan_pct > 0
           then round((c.net_sales - c.plan_amount) * c.over_plan_pct / 100.0, 2) else 0 end as over_plan_part,
      round(c.clients_cnt * c.client_bonus, 2) as client_bonus_part,
      case when c.sales_sum > 0 and c.return_pct > c.max_return_pct and c.return_penalty_pct > 0
           then round(c.ret_sum * c.return_penalty_pct / 100.0, 2) else 0 end as penalty_part
    from calc c
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'agent_code', f.agent_code,
    'agent_name', f.agent_name,
    'person_id', f.person_id,
    'sales_cnt', f.sales_cnt,
    'sales_sum', f.sales_sum,
    'ret_cnt', f.ret_cnt,
    'ret_sum', f.ret_sum,
    'net_sales', f.net_sales,
    'clients_cnt', f.clients_cnt,
    'return_pct', f.return_pct,
    'pay', f.pay,
    'has_custom_rule', f.pay and f.has_custom_rule,
    'rule', case when f.pay then jsonb_build_object(
      'base_salary', f.base_salary, 'sales_pct', f.sales_pct, 'plan_amount', f.plan_amount,
      'plan_bonus', f.plan_bonus, 'over_plan_pct', f.over_plan_pct, 'client_bonus', f.client_bonus,
      'max_return_pct', f.max_return_pct, 'return_penalty_pct', f.return_penalty_pct, 'note', f.rule_note
    ) end,
    'plan_pct', case when f.pay then f.plan_pct end,
    'base_part', case when f.pay then f.base_salary end,
    'pct_part', case when f.pay then f.pct_part end,
    'plan_bonus_part', case when f.pay then f.plan_bonus_part end,
    'over_plan_part', case when f.pay then f.over_plan_part end,
    'client_bonus_part', case when f.pay then f.client_bonus_part end,
    'penalty_part', case when f.pay then f.penalty_part end,
    'total_pay', case when f.pay then round(greatest(f.base_salary + f.pct_part + f.plan_bonus_part + f.over_plan_part + f.client_bonus_part - f.penalty_part, 0), 2) end
  ) order by f.net_sales desc, f.agent_name), '[]'::jsonb)
  into v_rows
  from final_calc f;

  return jsonb_build_object(
    'month', v_month,
    'can_manage', v_pay and (app_private.is_owner() or app_private.acc_edit('salary.sheet')) and not app_private.is_director(),
    'can_pay', v_pay,
    'my_only', not (v_pay or v_sales),
    'partial', not v_pay and (v_salary or v_sales) and not (app_private.co_all() and v_wa),
    'default_rule', case when v_pay then v_def end,
    'rows', v_rows
  );
end $$;

create or replace function public.sales_motivation_rule_save(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_agent text := nullif(btrim(coalesce(p->>'agent_code', '')), '');
  v_del boolean := coalesce(p->>'delete', '') = 'true';
  v_name text := 'Общее правило отдела продаж';
  v_uname text;
  v_old jsonb;
  v_new jsonb;
  r public.sales_motivation_rules;
begin
  if not (app_private.sales_motivation_gate() and app_private.sales_pay_ok() and (app_private.is_owner() or app_private.acc_edit('salary.sheet')) and not app_private.is_director()) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if v_del and v_agent is null then raise exception using errcode = '22023', message = 'cannot_delete_default'; end if;
  select full_name into v_uname from public.app_users where user_id = auth.uid();
  perform pg_advisory_xact_lock(hashtext('sales_motivation_rules'));
  select to_jsonb(x) - 'updated_by' into v_old from public.sales_motivation_rules x where x.agent_code is not distinct from v_agent;

  if v_agent is not null then   -- имя берём из базы, а не из браузера; правило на несуществующего торгового не заводим
    select coalesce(nullif(btrim(op.name), ''), v_agent) into v_name from public.onec_persons op where v_agent = 'Справочник.ФизическиеЛица:' || op.code_1c;
    if v_name is null and v_old is not null then v_name := coalesce(nullif(v_old->>'agent_name', ''), v_agent); end if;
    if v_name is null and exists (select 1 from app_private.onec_docs d where d.agent = v_agent) then v_name := v_agent; end if;
    if v_name is null then raise exception using errcode = '22023', message = 'bad_agent'; end if;
  end if;

  if v_del then
    if v_old is null then return jsonb_build_object('ok', true, 'deleted', false); end if;
    delete from public.sales_motivation_rules where agent_code = v_agent;
  else
    r.base_salary := app_private.sales_rule_num(p, 'base_salary', 0, 999999999);
    r.sales_pct := app_private.sales_rule_num(p, 'sales_pct', 0, 100);
    r.plan_amount := app_private.sales_rule_num(p, 'plan_amount', 0, 99999999999);
    r.plan_bonus := app_private.sales_rule_num(p, 'plan_bonus', 0, 999999999);
    r.over_plan_pct := app_private.sales_rule_num(p, 'over_plan_pct', 0, 100);
    r.client_bonus := app_private.sales_rule_num(p, 'client_bonus', 0, 999999999);
    r.max_return_pct := app_private.sales_rule_num(p, 'max_return_pct', 5, 100);
    r.return_penalty_pct := app_private.sales_rule_num(p, 'return_penalty_pct', 0, 100);
    r.note := left(btrim(coalesce(p->>'note', '')), 500);
    if v_old is null then
      insert into public.sales_motivation_rules (agent_code, agent_name, base_salary, sales_pct, plan_amount, plan_bonus, over_plan_pct, client_bonus, max_return_pct, return_penalty_pct, note, updated_by)
      values (v_agent, v_name, r.base_salary, r.sales_pct, r.plan_amount, r.plan_bonus, r.over_plan_pct, r.client_bonus, r.max_return_pct, r.return_penalty_pct, r.note, auth.uid());
    else
      update public.sales_motivation_rules set agent_name = v_name, base_salary = r.base_salary, sales_pct = r.sales_pct, plan_amount = r.plan_amount, plan_bonus = r.plan_bonus,
        over_plan_pct = r.over_plan_pct, client_bonus = r.client_bonus, max_return_pct = r.max_return_pct, return_penalty_pct = r.return_penalty_pct, note = r.note,
        active = true, updated_at = now(), updated_by = auth.uid()
      where agent_code is not distinct from v_agent;
    end if;
    select to_jsonb(x) - 'updated_by' into v_new from public.sales_motivation_rules x where x.agent_code is not distinct from v_agent;
  end if;

  -- журнал: было и стало; эти строки видят только те, кому открыты начисления (app_private.audit_row_ok)
  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, old_data, new_data, note)
  values (auth.uid(), coalesce(v_uname, 'Владелец'), 'sales', 'sales_motivation_rules', coalesce(v_agent, 'default'), case when v_del then 'delete' when v_old is null then 'insert' else 'update' end, v_old, v_new,
    case when v_del then 'Сброшено индивидуальное правило мотивации' when v_agent is null then 'Обновлено общее правило мотивации продаж' else 'Обновлено правило мотивации: ' || v_name end);
  return jsonb_build_object('ok', true, 'deleted', v_del);
end $$;

create or replace function public.sales_motivation_my(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_month text := coalesce(nullif(btrim(p->>'month'), ''), to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM'));
  v_pid text := nullif(btrim(coalesce(p->>'person_id', '')), '');
  v_my_pid bigint;
  v_codes text[];
  v_rows jsonb;
begin
  if not (app_private.sales_motivation_gate() and app_private.me_active()) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  select person_id into v_my_pid from public.app_users where user_id = auth.uid();
  if v_pid is null or v_pid = v_my_pid::text then
    v_codes := app_private.user_agent_codes(auth.uid(), null);
  else   -- чужой кабинет: только тем, кому открыты начисления; иначе отказ, а не молчаливая подмена на свой
    if not app_private.sales_pay_ok() or v_pid !~ '^[0-9]{1,18}$' then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    v_codes := app_private.person_agent_codes(v_pid::bigint);
  end if;
  if coalesce(array_length(v_codes, 1), 0) = 0 then
    return jsonb_build_object('has_sales', false, 'month', v_month);
  end if;

  select jsonb_agg(e order by (e->>'net_sales')::numeric desc) into v_rows
    from jsonb_array_elements(coalesce(public.sales_motivation_board(jsonb_build_object('month', v_month))->'rows', '[]')) e
   where e->>'agent_code' = any(v_codes);
  if v_rows is null then
    return jsonb_build_object('has_sales', false, 'month', v_month);
  end if;
  -- у одного человека в один-эс бывает несколько карточек: отдаём все, а не первую попавшуюся
  return jsonb_build_object('has_sales', true, 'month', v_month, 'row', v_rows->0, 'rows', v_rows);
end $$;

-- Остатки и движение: в кэше теперь есть организация документа
alter table app_private.goods_stock_cache add column if not exists org text not null default '';
do $$ begin
  if not exists (select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey) where i.indrelid = 'app_private.goods_stock_cache'::regclass and i.indisprimary and a.attname = 'org') then
    alter table app_private.goods_stock_cache drop constraint goods_stock_cache_pkey, add primary key (goods_id, wh_code, org);
  end if;
end $$;

create or replace function app_private.stock_cache_rebuild()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cnt integer := 0;
begin
  truncate app_private.goods_stock_cache;

  with wh_map as (
    select code_1c, btrim(name) as name, coalesce(kind, '') as kind
    from public.onec_warehouses
    where not deleted
  ),
  inv_raw as (
    select
      split_part(coalesce(r.data->>'Склад', r.data->>'СкладКомпании', ''), ':', 2) as wh_code,
      split_part(coalesce(r.data->>'Организация', ''), ':', 2) as org,
      split_part(coalesce(line->>'Номенклатура', ''), ':', 2) as g_code,
      r.doc_at,
      coalesce(
        nullif((line->>'Количество')::numeric, 0),
        (line->>'КоличествоУчет')::numeric,
        0
      ) * coalesce(nullif((line->>'Коэффициент')::numeric, 0), 1) as qty,
      row_number() over (
        partition by split_part(coalesce(r.data->>'Склад', r.data->>'СкладКомпании', ''), ':', 2),
                     split_part(coalesce(line->>'Номенклатура', ''), ':', 2), split_part(coalesce(r.data->>'Организация', ''), ':', 2)
        order by r.doc_at desc
      ) as rn
    from public.onec_raw r,
         jsonb_array_elements(coalesce(r.data->'ТЧ.Товары', '[]'::jsonb)) as line
    where r.meta = 'Документ.ИнвентаризацияТоваровНаСкладе'
      and not r.removed
      and r.doc_at >= now() - interval '90 days'
  ),
  inv as (
    select wh_code, org, g_code, doc_at as inv_at, round(qty, 3) as inv_qty
    from inv_raw
    where rn = 1 and wh_code <> '' and g_code <> ''
  ),
  mov_lines as (
    select
      case
        when r.meta = 'Документ.ПеремещениеТоваров' then split_part(coalesce(r.data->>'СкладПолучатель', ''), ':', 2)
        else split_part(coalesce(r.data->>'Склад', r.data->>'СкладКомпании', ''), ':', 2)
      end as wh_code,
      split_part(coalesce(r.data->>'Организация', ''), ':', 2) as org,
      split_part(coalesce(line->>'Номенклатура', ''), ':', 2) as g_code,
      coalesce((line->>'Количество')::numeric, 0) * coalesce(nullif((line->>'Коэффициент')::numeric, 0), 1) as in_qty,
      0::numeric as out_qty
    from public.onec_raw r,
         jsonb_array_elements(coalesce(r.data->'ТЧ.Товары', '[]'::jsonb)) as line
    where r.meta in (
        'Документ.ПоступлениеТоваровУслуг',
        'Документ.ПоступлениеТоваровУслугВНТТ',
        'Документ.ОприходованиеТоваров',
        'Документ.ВозвратТоваровОтПокупателя',
        'Документ.ПеремещениеТоваров'
      )
      and not r.removed
      and coalesce((r.data->>'Проведен')::boolean, false)
      and r.doc_at >= now() - interval '30 days'
    union all
    select
      case
        when r.meta = 'Документ.ПеремещениеТоваров' then split_part(coalesce(r.data->>'СкладОтправитель', ''), ':', 2)
        else split_part(coalesce(r.data->>'Склад', r.data->>'СкладКомпании', ''), ':', 2)
      end as wh_code,
      split_part(coalesce(r.data->>'Организация', ''), ':', 2) as org,
      split_part(coalesce(line->>'Номенклатура', ''), ':', 2) as g_code,
      0::numeric as in_qty,
      coalesce((line->>'Количество')::numeric, 0) * coalesce(nullif((line->>'Коэффициент')::numeric, 0), 1) as out_qty
    from public.onec_raw r,
         jsonb_array_elements(coalesce(r.data->'ТЧ.Товары', '[]'::jsonb)) as line
    where r.meta in (
        'Документ.РеализацияТоваровУслуг',
        'Документ.СписаниеТоваров',
        'Документ.ВозвратТоваровПоставщику',
        'Документ.ВозвратТоваровПоставщикуИзНТТ',
        'Документ.ПеремещениеТоваров'
      )
      and not r.removed
      and coalesce((r.data->>'Проведен')::boolean, false)
      and r.doc_at >= now() - interval '30 days'
  ),
  mov as (
    select wh_code, org, g_code, round(sum(in_qty), 3) as in_30d, round(sum(out_qty), 3) as out_30d
    from mov_lines
    where wh_code <> '' and g_code <> ''
    group by 1, 2, 3
  ),
  combined as (
    select
      coalesce(m.wh_code, i.wh_code) as wh_code,
      coalesce(m.org, i.org) as org,
      coalesce(m.g_code, i.g_code) as g_code,
      i.inv_qty,
      i.inv_at,
      coalesce(m.in_30d, 0) as in_30d,
      coalesce(m.out_30d, 0) as out_30d
    from mov m
    full outer join inv i on i.wh_code = m.wh_code and i.g_code = m.g_code and i.org = m.org
  )
  insert into app_private.goods_stock_cache (goods_id, org, wh_code, wh_name, wh_kind, inv_qty, inv_at, in_30d, out_30d, refreshed_at)
  select
    g.id,
    c.org,
    c.wh_code,
    coalesce(w.name, 'Склад'),
    coalesce(w.kind, ''),
    c.inv_qty,
    c.inv_at,
    c.in_30d,
    c.out_30d,
    now()
  from combined c
  join public.goods g on g.code_1c = c.g_code
  left join wh_map w on w.code_1c = c.wh_code;

  get diagnostics v_cnt = row_count;
  return v_cnt;
end $$;

create or replace function public.stock_cache_refresh()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_last timestamptz;
  v_cnt integer;
  v_full boolean := app_private.co_all() and app_private.wh_ok('');
begin
  if not app_private.acc_view_any(array['sales.orders','ref.goods','doc.receipt','doc.move','doc.sale']) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  select max(refreshed_at) into v_last from app_private.goods_stock_cache;
  -- два обновления сразу не запускаем; сколько всего строк, говорим только тому, кому открыты все организации и склады
  if not pg_try_advisory_xact_lock(hashtext('stock_cache_rebuild')) or v_last is not null and v_last > now() - interval '60 seconds' then
    if v_full then select count(*) into v_cnt from app_private.goods_stock_cache; end if;
    return jsonb_build_object('ok', true, 'cached', true, 'rows', v_cnt, 'refreshed_at', v_last);
  end if;
  v_cnt := app_private.stock_cache_rebuild();
  return jsonb_build_object('ok', true, 'cached', false, 'rows', case when v_full then v_cnt end, 'refreshed_at', now());
end $$;

create or replace function public.wholesale_catalog(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_cost boolean;
  v_pt_id bigint := nullif(btrim(coalesce(p->>'price_type_id', '')), '')::bigint;
  v_wh text := nullif(btrim(coalesce(p->>'wh', '')), '');
  v_q text := btrim(coalesce(p->>'q', ''));
  v_only_priced boolean := coalesce((p->>'only_priced')::boolean, false);
  v_only_active_mov boolean := coalesce((p->>'only_mov')::boolean, false);
  v_pt_name text;
  v_pts jsonb;
  v_whs jsonb;
  v_rows jsonb;
  v_refreshed timestamptz;
  v_co boolean := app_private.co_all();
  v_orgs text[] := app_private.my_orgs_1c();
  v_wa boolean := app_private.wh_ok('');
  v_ws text[] := array(select s.ref from public.user_scope s where s.user_id = auth.uid() and s.kind = 'warehouse');
begin
  if not app_private.acc_view_any(array['sales.orders','ref.goods','doc.receipt','doc.move','doc.sale']) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  v_cost := app_private.acc_view('data.cost');

  -- Strictly block cost/purchase price types if user lacks data.cost
  if v_pt_id is not null then
    select name into v_pt_name from public.price_types where id = v_pt_id;
    if v_pt_name is null or (not v_cost and app_private.is_cost_price_type(v_pt_name)) then
      v_pt_id := null;
    end if;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', btrim(x.name), 'cnt', x.cnt) order by x.cnt desc, btrim(x.name)), '[]'::jsonb)
    into v_pts
    from (
      select pt.id, pt.name, count(gp.goods_id)::int as cnt
      from public.price_types pt
      left join public.goods_prices gp on gp.price_type_id = pt.id and gp.price > 0
      where v_cost or not app_private.is_cost_price_type(pt.name)
      group by pt.id, pt.name
      having count(gp.goods_id) > 0
    ) x;

  -- Default to the richest selling price type if none selected
  if v_pt_id is null then
    select (v_pts->0->>'id')::bigint into v_pt_id;
  end if;

  select max(refreshed_at) into v_refreshed from app_private.goods_stock_cache;

  select coalesce(jsonb_agg(jsonb_build_object('code', x.wh_code, 'name', x.wh_name, 'kind', x.wh_kind, 'items', x.cnt)
      order by (case when x.wh_kind = 'Оптовый' then 0 else 1 end), x.cnt desc, x.wh_name), '[]'::jsonb)
    into v_whs
    from (
      select wh_code, wh_name, wh_kind, count(distinct goods_id)::int as cnt
      from app_private.goods_stock_cache
      where (v_co or org = any(v_orgs)) and (v_wa or wh_code = any(v_ws))
      group by wh_code, wh_name, wh_kind
    ) x;

  with seen as (   -- только свои организации и склады
    select * from app_private.goods_stock_cache where (v_co or org = any(v_orgs)) and (v_wa or wh_code = any(v_ws)) and (v_wh is null or wh_code = v_wh)
  ),
  by_wh as (       -- один товар на одном складе: движение складываем, инвентаризацию берём последнюю
    select goods_id, wh_code, max(wh_name) as wh_name, max(wh_kind) as wh_kind, sum(in_30d) as in_30d, sum(out_30d) as out_30d,
      (array_agg(inv_qty order by inv_at desc) filter (where inv_qty is not null))[1] as inv_qty, max(inv_at) filter (where inv_qty is not null) as inv_at
    from seen group by goods_id, wh_code
  ),
  st as (
    select
      goods_id,
      sum(in_30d) as in_30d,
      sum(out_30d) as out_30d,
      sum(coalesce(inv_qty, 0)) filter (where inv_qty is not null) as inv_qty,
      max(inv_at) as inv_at,
      jsonb_agg(jsonb_build_object('wh', wh_name, 'kind', wh_kind, 'inv', inv_qty, 'inv_at', inv_at, 'in30', in_30d, 'out30', out_30d)
        order by (case when wh_kind = 'Оптовый' then 0 else 1 end), out_30d desc, wh_name) as wh_detail
    from by_wh
    group by goods_id
  ),
  pr as (
    select goods_id, price, updated_at
    from public.goods_prices
    where price_type_id = v_pt_id and price > 0
  ),
  pcnt as (
    select gp.goods_id, count(*)::int as pt_cnt
    from public.goods_prices gp
    join public.price_types pt on pt.id = gp.price_type_id
    where gp.price > 0 and (v_cost or not app_private.is_cost_price_type(pt.name))
    group by gp.goods_id
  )
  select coalesce(jsonb_agg(row_obj), '[]'::jsonb)
    into v_rows
    from (
      select jsonb_build_object(
        'id', g.id,
        'no', g.no_1c,
        'name', g.name,
        'article', g.article,
        'unit', g.unit,
        'group', gg.name,
        'price', pr.price,
        'price_at', pr.updated_at,
        'pt_cnt', coalesce(pc.pt_cnt, 0),
        'stock_1c', case when v_co and v_wa then g.stock_1c end,        -- это число сразу по всем складам и организациям
        'stock_1c_at', case when v_co and v_wa then g.stock_1c_at end,
        'inv_qty', st.inv_qty,
        'inv_at', st.inv_at,
        'in_30d', coalesce(st.in_30d, 0),
        'out_30d', coalesce(st.out_30d, 0),
        'whs', coalesce(st.wh_detail, '[]'::jsonb)
      ) as row_obj
      from public.goods g
      left join public.goods_groups gg on gg.id = g.group_id
      left join pr on pr.goods_id = g.id
      left join pcnt pc on pc.goods_id = g.id
      left join st on st.goods_id = g.id
      where g.active
        and (not v_only_priced or pr.price is not null)
        and (not v_only_active_mov or (coalesce(st.in_30d, 0) > 0 or coalesce(st.out_30d, 0) > 0 or st.inv_qty is not null or v_co and v_wa and coalesce(g.stock_1c, 0) > 0))
        and (v_wh is null or st.goods_id is not null)
        and (v_q = '' or g.name ilike '%' || v_q || '%' or coalesce(g.no_1c, '') ilike '%' || v_q || '%' or coalesce(g.article, '') ilike '%' || v_q || '%' or coalesce(gg.name, '') ilike '%' || v_q || '%')
      order by (case when coalesce(st.out_30d, 0) > 0 then 0 else 1 end), coalesce(st.out_30d, 0) desc, (case when pr.price is not null then 0 else 1 end), g.name
      limit 400
    ) q;

  return jsonb_build_object(
    'can_cost', v_cost,
    'partial', not (v_co and v_wa),
    'price_type_id', v_pt_id,
    'price_types', v_pts,
    'warehouses', v_whs,
    'refreshed_at', v_refreshed,
    'rows', v_rows
  );
end $$;

-- Каталог для заказа: общий остаток 1С по всем складам — тоже только тому, кому они все открыты. Журнал: правила мотивации видит тот, кому открыты начисления.
do $do$ declare d text; a text; s1 text := $x$nullif(p->>'client','')::bigint) pt)$x$; s2 text := $x$'stock_1c', g.stock_1c)$x$; s3 text := $x$    when p_tbl like 'sales%'$x$; begin
  d := pg_get_functiondef('app_private.sales_catalog__raw(jsonb)'::regprocedure);
  if position('(select wa from t)' in d) = 0 then
    if position(s1 in d) = 0 or position(s2 in d) = 0 then raise exception 'sales_catalog__raw изменилась'; end if;
    d := replace(d, s1, $x$nullif(p->>'client','')::bigint) pt, app_private.co_all() and app_private.wh_ok('') wa)$x$);
    execute replace(d, s2, $x$'stock_1c', case when (select wa from t) then g.stock_1c end)$x$);
  end if;
  a := pg_get_functiondef('app_private.audit_row_ok(text, jsonb)'::regprocedure);
  if position('sales_motivation_rules' in a) = 0 then
    if position(s3 in a) = 0 then raise exception 'audit_row_ok изменилась'; end if;
    execute replace(a, s3, $x$    when p_tbl = 'sales_motivation_rules' then app_private.sales_pay_ok()
$x$ || s3);
  end if;
end $do$;

select app_private.stock_cache_rebuild();
notify pgrst, 'reload schema';
