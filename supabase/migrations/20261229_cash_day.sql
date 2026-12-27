-- «Касса на день» (Оля, 27.12.2026): постоянные приходы и расходы по дням недели, расход точки из выручки, блок водителей и отчёт по водителю, подпись ордера, который ждёт один-эс.
-- «чтобы там новый день были все ежедневно используемые приходы и расходы… чтобы просто проставил цифры»; «Да, и по дням недели»;
-- «Правый столбик расход, ставить только то, что продавец с кассы выдала. А пока водителя будет вносить кассир… Сколько он взял и сколько отчитался. И сколько он потратил на машины, вообще его расходы по маршруту».
-- Деньги здесь не считаются заново: ордера записывает прежний cash_fast, в кассе один-эс они ждут пару (20261228_cash_wait.sql). В один-эс ничего не пишется.
-- Чеки водителя кассир вносит в app_private.cash_person_costs: в остаток, книгу и отчёты бухгалтерии они не попадают, только в отчёт по водителю. Маршрутный лист автопарка не меняется.
-- «Статья должна подтягиваться из договора контрагента, как в 1С» (24.12.2026): договор и его статья ставятся и в ордер, который ждёт один-эс; раньше это работало только в кассах, которые ведёт Адонай.
-- Повтор безопасен. Откат: supabase/ops/cash_day/rollback.sql (таблицы с данными остаются). Ставится после 20261228_cash_wait.sql.

alter table app_private.cash_wait add column if not exists via_name text;                       -- через кого: кто выдал или отвёз деньги
alter table app_private.cash_wait add column if not exists point boolean not null default false; -- затраты точки без человека: в один-эс они записаны на подставного человека, пара ищется по точке

alter table app_private.cash_wait add column if not exists contract_1c text;                    -- договор один-эс и статья из него
alter table app_private.cash_wait add column if not exists item_1c text;

-- подпись ордера, который ждёт один-эс. Слился — подпись переходит на ордер
create table if not exists app_private.cash_wait_signs (
  id bigint generated always as identity primary key, wait_id bigint not null references app_private.cash_wait(id), role text not null check (role in ('party', 'cashier')),
  image text not null, signed_at timestamptz not null default now(), signed_by uuid default auth.uid(), signed_by_name text, voided_at timestamptz);
create unique index if not exists cash_wait_signs_live on app_private.cash_wait_signs (wait_id, role) where voided_at is null;

-- постоянные строки, которые человек поправил сам. Нет записи — дни посчитаны по последним шести неделям
create table if not exists app_private.cash_day_rows (
  desk_id uuid not null references public.cash_desks(id), side text not null check (side in ('in', 'out', 'adv')), key text not null check (length(key) between 1 and 220),
  name text not null, days int[] not null default '{}', updated_at timestamptz not null default now(), updated_by_name text, primary key (desk_id, side, key));

-- чеки, которые кассир принял от водителя: на что ушли деньги, взятые под отчёт
create table if not exists app_private.cash_person_costs (
  id bigint generated always as identity primary key, key uuid unique, person text not null, desk_id uuid not null references public.cash_desks(id), day date not null,
  wait_id bigint references app_private.cash_wait(id), op_id bigint references public.cash_ops(id),
  kind text not null check (kind in ('fuel', 'repair', 'parts', 'wash', 'parking', 'other')), amount numeric not null check (amount > 0), liters numeric check (liters > 0),
  vehicle_id bigint references public.fleet_vehicles(id), route_id bigint references public.fleet_routes(id), note text not null default '', photo text, no_receipt boolean not null default false,
  entered_at timestamptz not null default now(), entered_by uuid default auth.uid(), entered_by_name text, cancelled_at timestamptz, cancelled_by_name text, updated_at timestamptz,
  check (num_nonnulls(wait_id, op_id) = 1));
-- выдачи под отчёт — тысяча строк из шестидесяти тысяч: без своего индекса каждый отчёт перечитывал бы весь журнал
create index if not exists cash_ops_advances on public.cash_ops (op_at) where kind in ('accountable', 'accountable_return');
create index if not exists cash_person_costs_day on app_private.cash_person_costs (day) where cancelled_at is null;
create index if not exists cash_person_costs_wait on app_private.cash_person_costs (wait_id) where wait_id is not null;
create index if not exists cash_person_costs_op on app_private.cash_person_costs (op_id) where op_id is not null;

do $do$ declare x text; begin
  foreach x in array array['cash_wait_signs', 'cash_day_rows', 'cash_person_costs'] loop
    execute format('alter table app_private.%I enable row level security', x);
    execute format('revoke all on app_private.%I from public, anon, authenticated', x);
    execute format('drop trigger if exists director_ro on app_private.%I', x);
    execute format('create trigger director_ro after insert or update on app_private.%I for each statement execute function app_private.director_ro()', x);
  end loop;
end $do$;
drop trigger if exists audit_row on app_private.cash_person_costs;
create trigger audit_row after insert or update of amount, kind, cancelled_at on app_private.cash_person_costs for each row execute function app_private.audit_row('cash');
drop trigger if exists no_delete on app_private.cash_person_costs;
create trigger no_delete before delete on app_private.cash_person_costs for each row execute function app_private.no_delete();
drop trigger if exists no_delete on app_private.cash_wait_signs;
create trigger no_delete before delete on app_private.cash_wait_signs for each row execute function app_private.no_delete();

-- тот же контрагент; у затрат точки — та же точка и договор «затраты» или «расходы», человек там подставной
create or replace function app_private.cash_wait_who(w app_private.cash_wait, o public.cash_ops) returns boolean language sql stable set search_path to '' as $$
  select coalesce(case when w.point then app_private.cash_wait_nm(o.onec->>'dept') = app_private.cash_wait_nm(app_private.onec_ref_name('Справочник.Подразделения:' || w.dept_1c))
      and o.kind in ('supplier', 'other_out') and coalesce(o.purpose, '') ~* '(затрат|расход|витрат)'
    when w.counterparty_id is not null and (o.counterparty_id is not null or nullif(o.own_1c->'who'->>'id', '') is not null)
      then w.counterparty_id = o.counterparty_id or w.counterparty_id::text = o.own_1c->'who'->>'id'
    else app_private.cash_wait_nm(w.counterparty_name) <> ''
      and app_private.cash_wait_nm(w.counterparty_name) in (app_private.cash_wait_nm(o.counterparty_name), app_private.cash_wait_nm(o.own_1c->'who'->>'name')) end, false) $$;

-- подпись переходит на ордер один-эс вместе с парой и уходит обратно, если пару разъединили
create or replace function app_private.cash_wait_sign_move() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.op_id is not distinct from old.op_id then return new; end if;
  if old.op_id is not null then
    update public.cash_op_signatures s set voided_at = now(), void_reason = 'split' where s.op_id = old.op_id and s.voided_at is null
      and exists (select 1 from app_private.cash_wait_signs z where z.wait_id = new.id and z.voided_at is null and z.role = s.role and z.image = s.image);
  end if;
  if new.op_id is not null then
    insert into public.cash_op_signatures (op_id, role, image, signed_at, signed_by, signed_by_name)
    select new.op_id, z.role, z.image, z.signed_at, z.signed_by, z.signed_by_name from app_private.cash_wait_signs z
     where z.wait_id = new.id and z.voided_at is null and not exists (select 1 from public.cash_op_signatures s where s.op_id = new.op_id and s.role = z.role and s.voided_at is null);
  end if;
  return new;
end $$;
drop trigger if exists sign_move on app_private.cash_wait;
create trigger sign_move after update of op_id on app_private.cash_wait for each row execute function app_private.cash_wait_sign_move();

create or replace function app_private.cash_wait_row(w app_private.cash_wait) returns jsonb language sql stable set search_path to '' as $$
  select jsonb_build_object('wait', w.id, 'op_at', w.op_at, 'direction', w.direction, 'kind', w.kind, 'amount', w.amount, 'desk_id', w.desk_id,
    'desk_name', (select k.name from public.cash_desks k where k.id = w.desk_id), 'counterparty_id', w.counterparty_id,
    'counterparty', coalesce((select c.name from public.counterparties c where c.id = w.counterparty_id), w.counterparty_name, case when w.point then app_private.onec_ref_name('Справочник.Подразделения:' || w.dept_1c) end),
    'company_id', w.company_id, 'company', (select b.name from public.bank_companies b where b.id = w.company_id),
    'item_id', w.item_id, 'item_name', coalesce(app_private.onec_ref_name(w.item_1c), (select i.name_ru from public.expense_items i where i.id = w.item_id)), 'item_1c', w.item_1c, 'contract_1c', w.contract_1c,
    'contract', (select jsonb_build_object('code', c.code, 'name', c.name) from public.onec_contracts c where c.code_1c = w.contract_1c limit 1),
    'dept_1c', w.dept_1c, 'onec_dept', case when w.dept_1c is not null then app_private.onec_ref_name('Справочник.Подразделения:' || w.dept_1c) end,
    'purpose', w.purpose, 'comment', w.comment, 'entered_at', w.entered_at, 'entered_by_name', w.entered_by_name, 'onec_who', w.via_name, 'point', w.point,
    'signs', (select jsonb_agg(jsonb_build_object('role', z.role, 'at', z.signed_at, 'by', z.signed_by_name) order by z.role) from app_private.cash_wait_signs z where z.wait_id = w.id and z.voided_at is null),
    'cancelled_at', w.cancelled_at, 'cancelled_by_name', w.cancelled_by_name, 'lost', w.lost, 'op', w.op_id, 'matched_at', w.matched_at, 'matched_by', w.matched_by_name) $$;

-- точечные добавления в прежние функции: «через кого», затраты точки, подпись; водителю с принятыми чеками ордер не удаляют
do $do$
declare z record; d text;
begin
  for z in select * from (values
    (1, 'app_private.cash_wait_add(uuid,jsonb)', $q$  v_no bigint[] :=$q$, $q$  v_via text := nullif(btrim(coalesce(p->>'via', '')), ''); v_point boolean := coalesce(p->>'point', '') in ('1', 'true');
  v_ct text := nullif(p->>'contract_1c', ''); v_it1 text := nullif(p->>'item_1c', '');
  v_no bigint[] :=$q$),
    (2, 'app_private.cash_wait_add(uuid,jsonb)', $q$  if length(v_pur) > 500 or$q$, $q$  if v_point and (v_dir <> 'out' or v_kind <> 'other_out' or v_dept is null or v_cp is not null or v_nm is not null) then raise exception using errcode = '22023', message = 'bad_point'; end if;
  if length(v_pur) > 500 or length(coalesce(v_via, '')) > 200 or$q$),
    (3, 'app_private.cash_wait_add(uuid,jsonb)', $q$elsif v_nm is null and v_kind <> 'retail' then$q$, $q$elsif v_nm is null and v_kind <> 'retail' and not v_point then$q$),
    (4, 'app_private.cash_wait_add(uuid,jsonb)', $q$  insert into app_private.cash_wait ($q$, $q$  -- договор и статья, как в один-эс: выбранные человеком, а если он не выбирал, то договор по умолчанию и его статья
  if v_cp is not null and exists (select 1 from app_private.cash_1c_kind(v_kind) k where k.who = 'contract') then
    if v_ct is not null and not exists (select 1 from public.onec_contracts c join public.onec_partners t on t.code_1c = c.partner_1c where c.code_1c = v_ct and t.counterparty_id = v_cp and not c.deleted) then raise exception using errcode = '22023', message = 'bad_contract'; end if;
    if v_ct is null and not (p ? 'contract_1c') then v_ct := app_private.cash_1c_contract(v_cp, v_kind, app_private.cash_1c_org(v_desk, v_co)); end if;
    if v_it1 is not null and not app_private.cash_item_1c_ok(v_it1) then raise exception using errcode = '22023', message = 'bad_item'; end if;
    if v_it1 is null and not (p ? 'item_1c') and v_item is null and v_ct is not null then v_it1 := app_private.cash_contract_info(v_ct)->>'item'; end if;
  else v_ct := null; v_it1 := null; end if;
  insert into app_private.cash_wait (via_name, point, contract_1c, item_1c, $q$),
    (5, 'app_private.cash_wait_add(uuid,jsonb)', $q$  values (p_key, v_desk,$q$, $q$  values (v_via, v_point, v_ct, v_it1, p_key, v_desk,$q$),
    (6, 'app_private.cash_fast_fn(jsonb)', $q$if v_cp is null and x->>'kind' <> 'retail' and v_nm is null then$q$, $q$if v_cp is null and x->>'kind' <> 'retail' and v_nm is null and coalesce(x->>'pt', '') not in ('1', 'true') then$q$),
    (7, 'app_private.cash_fast_fn(jsonb)', $q$'src', x->>'src'));$q$, $q$'src', x->>'src', 'via', x->>'via', 'point', x->>'pt'));$q$),
    (8, 'app_private.cash_draft_clean(jsonb)', $q$'cmt', 'cpn')$q$, $q$'cmt', 'cpn', 'via')$q$),
    (9, 'app_private.cash_draft_clean(jsonb)', $q$('b', 'okorg')$q$, $q$('b', 'okorg', 'pt')$q$),
    (10, 'app_private.cash_wait_fn(jsonb)', $q$  if act = 'cancel' then$q$, $q$  if act = 'sign' then
    if w.cancelled_at is not null then raise exception using errcode = '22023', message = 'cancelled'; end if;
    if w.op_id is not null then raise exception using errcode = '22023', message = 'wait_paired'; end if;
    if coalesce(p->>'role', '') not in ('party', 'cashier') then raise exception using errcode = '22023', message = 'bad_role'; end if;
    if coalesce(p->>'image', '') !~ '^data:image/png;base64,[A-Za-z0-9+/=]+$' or length(p->>'image') > 300000 then raise exception using errcode = '22023', message = 'bad_image'; end if;
    update app_private.cash_wait_signs set voided_at = now() where wait_id = w.id and role = p->>'role' and voided_at is null;
    insert into app_private.cash_wait_signs (wait_id, role, image, signed_by_name) values (w.id, p->>'role', p->>'image', app_private.my_name());
    return jsonb_build_object('ok', true, 'at', now(), 'by', app_private.my_name());
  end if;
  if act = 'cancel' and w.cancelled_at is null and exists (select 1 from app_private.cash_person_costs c where c.wait_id = w.id and c.cancelled_at is null) then
    raise exception using errcode = '22023', message = 'wait_costs'; end if;

  if act = 'cancel' then$q$),
    (11, 'app_private.cash_wait_fn(jsonb)', $q$    return app_private.cash_wait_row(w) || jsonb_build_object('cands',$q$, $q$    return app_private.cash_wait_row(w) || jsonb_build_object('sign_images', (select jsonb_agg(jsonb_build_object('role', z.role, 'image', z.image)) from app_private.cash_wait_signs z where z.wait_id = w.id and z.voided_at is null), 'cands',$q$),
    (12, 'app_private.audit_row_ok(text,jsonb)', $q$('cash_ops', 'cash_wait', 'cash_counts',$q$, $q$('cash_ops', 'cash_wait', 'cash_person_costs', 'cash_counts',$q$)) v(n, f, a, b) order by n
  loop
    d := pg_get_functiondef(z.f::regprocedure);
    if position(z.b in d) > 0 then continue; end if;
    if (length(d) - length(replace(d, z.a, ''))) / length(z.a) <> 1 then raise exception 'cash_day: место % в % не найдено', z.n, z.f; end if;
    execute replace(d, z.a, z.b);
  end loop;
end $do$;

-- какие кассы и организации человеку видны, одним списком: та же проверка cash_ok, но один раз на пару, а не на каждый из тысяч ордеров
create or replace function app_private.cash_ok_set() returns table (desk_id uuid, company_id uuid) language sql stable security definer set search_path to '' as $$
  select d.id, c.id from public.cash_desks d cross join (select null::uuid id union all select b.id from public.bank_companies b) c where app_private.cash_ok(d.id, c.id) $$;

-- человек по названию: код физлица один-эс, под которым ему последний раз выдавали деньги, иначе физлицо с таким же именем. Все имена сразу: по одному слишком медленно
create or replace function app_private.cash_person_map() returns table (nm text, person text) language sql stable security definer set search_path to '' as $$
  with a as materialized (select app_private.cash_wait_nm(o.counterparty_name) nm, o.onec_id, o.op_at from public.cash_ops o where o.kind = 'accountable' and o.onec_id is not null and coalesce(o.counterparty_name, '') <> ''),
  b as (select n.nm, z.person from (select distinct a.nm from a) n cross join lateral (select 'f:' || split_part(r.w, ':', 2) person from (select a.onec_id, a.op_at from a where a.nm = n.nm order by a.op_at desc offset 0) q
      cross join lateral (select r.data->>'Контрагент' w from public.onec_raw r where r.meta = 'Документ.РасходныйКассовыйОрдер' and r.id = q.onec_id) r where r.w like 'Справочник.ФизическиеЛица:%' order by q.op_at desc limit 1) z),
  f as (select distinct on (app_private.cash_wait_nm(f.name)) app_private.cash_wait_nm(f.name) nm, 'f:' || f.code_1c person from public.onec_persons f where not coalesce(f.is_group, false) and coalesce(f.name, '') <> '' order by app_private.cash_wait_nm(f.name), coalesce(f.deleted, false), f.code_1c)
  select b.nm, b.person from b union all select f.nm, f.person from f where not exists (select 1 from b where b.nm = f.nm) $$;
create or replace function app_private.cash_person_key(p_name text) returns text language sql stable security definer set search_path to '' as $$
  select coalesce((select m.person from app_private.cash_person_map() m where m.nm = app_private.cash_wait_nm(p_name) limit 1), 'n:' || app_private.cash_wait_nm(p_name)) $$;

-- деньги под отчёт: выдано и возвращено, один раз на пару. rep — сколько по этому ордеру отчитались в один-эс и на сайте, site — чеки кассира
create or replace function app_private.cash_person_ops() returns table (person text, name text, op bigint, wait bigint, desk_id uuid, at timestamptz, no text, dir text, kind text, amount numeric, via boolean, rep numeric, site numeric)
  language sql stable security definer set search_path to '' as $$
  with m as materialized (select * from app_private.cash_person_map()), ok as materialized (select * from app_private.cash_ok_set()),
  a as materialized (
    select coalesce((select 'f:' || split_part(r.data->>'Контрагент', ':', 2) from public.onec_raw r where o.onec_id is not null and r.id = o.onec_id
          and r.meta = case when o.direction = 'out' then 'Документ.РасходныйКассовыйОрдер' else 'Документ.ПриходныйКассовыйОрдер' end and r.data->>'Контрагент' like 'Справочник.ФизическиеЛица:%'), 'n:' || app_private.cash_wait_nm(o.counterparty_name)) person,
      o.counterparty_name name, o.id op, null::bigint wait, o.desk_id, o.op_at at, coalesce(o.onec_no, o.doc_no::text) no, o.direction dir, o.kind, o.amount, false via, o.onec_id
      from public.cash_ops o where o.kind in ('accountable', 'accountable_return') and o.cancelled_at is null and o.op_at >= timestamptz '2026-01-01 00:00+02' and exists (select 1 from ok where ok.desk_id = o.desk_id and ok.company_id is not distinct from o.company_id)
    union all
    -- ждут один-эс: взял, вернул или сразу заплатил поставщику
    select coalesce(m.person, 'n:' || app_private.cash_wait_nm(n.nm)), n.nm, w.op_id, w.id, w.desk_id, w.op_at, 'А-' || w.id, w.direction, w.kind, w.amount, n.v, null
      from app_private.cash_wait w cross join lateral (select case when w.kind in ('accountable', 'accountable_return') then w.counterparty_name else w.via_name end nm, w.kind not in ('accountable', 'accountable_return') v) n left join m on m.nm = app_private.cash_wait_nm(n.nm)
     where w.cancelled_at is null and nullif(btrim(n.nm), '') is not null and (n.v or w.op_id is null) and exists (select 1 from ok where ok.desk_id = w.desk_id and ok.company_id is not distinct from w.company_id)),
  l as materialized (select x->>'op' onec, sum((x->>'sum')::numeric) s from app_private.onec_advances() r, jsonb_array_elements(r.links) x group by 1),
  c as materialized (select coalesce(z.op_id, w.op_id) op, case when coalesce(z.op_id, w.op_id) is null then z.wait_id end wait, sum(z.amount) s
      from app_private.cash_person_costs z left join app_private.cash_wait w on w.id = z.wait_id where z.cancelled_at is null group by 1, 2)
  select a.person, a.name, a.op, a.wait, a.desk_id, a.at, a.no, a.dir, a.kind, a.amount, a.via,
    case when a.via then a.amount when a.kind = 'accountable' then greatest(coalesce(l.s, 0) + coalesce((select sum(q.amount) from public.cash_advance_lines q where q.op_id = a.op and q.cancelled_at is null), 0), coalesce(c.s, 0)) end,
    coalesce(c.s, 0)
  from a left join l on l.onec = a.onec_id left join c on case when a.op is not null then c.op = a.op else c.wait = a.wait end and not a.via $$;

-- отчёт по людям: сколько взял, отчитался, вернул, остаток. Чек кассира, по которому в один-эс уже есть авансовый отчёт к тому же ордеру, второй раз не считается
-- jit выключен: подготовка такого запроса заняла бы больше времени, чем он сам
create or replace function app_private.cash_person_report(p_from date, p_to date, p_person text) returns jsonb language plpgsql stable security definer set search_path to '' set jit to off as $$
declare t0 timestamptz := p_from::timestamp at time zone 'Europe/Kyiv'; t1 timestamptz := (p_to + 1)::timestamp at time zone 'Europe/Kyiv'; v_all boolean := app_private.cash_sees_all();
begin
  return (with m as materialized (select * from app_private.cash_person_map()), ok as materialized (select * from app_private.cash_ok_set()), o as materialized (select * from app_private.cash_person_ops()),
    l as materialized (select r.id rep, x->>'op' onec, (x->>'sum')::numeric s from app_private.onec_advances() r, jsonb_array_elements(r.links) x),
    r1 as materialized (select a.id, 'f:' || a.person person, a.at, a.no, a.data, case when v_all then a.amount
        else least(a.amount, coalesce((select sum(l.s) from l join public.cash_ops q on q.onec_id = l.onec and exists (select 1 from ok where ok.desk_id = q.desk_id and ok.company_id is not distinct from q.company_id) where l.rep = a.id), 0)) end amount from app_private.onec_advances() a),
    -- чеки кассира: сколько из каждого ещё не закрыто отчётом один-эс к тому же ордеру
    c0 as materialized (select z.*, coalesce(z.op_id, w.op_id) op, coalesce(m.person, 'n:' || app_private.cash_wait_nm(z.person)) pk, sum(z.amount) over (partition by coalesce(z.op_id, w.op_id), case when coalesce(z.op_id, w.op_id) is null then z.wait_id end order by z.id) cum
        from app_private.cash_person_costs z left join app_private.cash_wait w on w.id = z.wait_id left join m on m.nm = app_private.cash_wait_nm(z.person) where z.cancelled_at is null and app_private.desk_ok(z.desk_id)),
    c as materialized (select c0.*, greatest(0, least(c0.amount, c0.cum - coalesce((select sum(l.s) from l join public.cash_ops q on q.onec_id = l.onec where q.id = c0.op), 0))) fresh from c0),
    -- то, что водитель внёс сам в маршрутном листе: показываем, а если кассир внёс тот же чек, не повторяем
    f as materialized (select x.id, x.kind, x.amount, x.liters, x.vehicle_id, s.route_id, s.day, s.no, x.pay, x.note, d.name dname, coalesce('f:' || d.fiz_1c, m.person, 'n:' || app_private.cash_wait_nm(d.name)) pk,
          row_number() over (partition by s.driver_id, s.day, x.kind, x.amount order by x.id) rn
        from public.fleet_shift_costs x join public.fleet_shifts s on s.id = x.shift_id join public.fleet_drivers d on d.id = s.driver_id left join m on m.nm = app_private.cash_wait_nm(d.name) where x.cancelled_at is null and s.status <> 'cancelled' and s.day between p_from and p_to),
    f1 as (select f.* from f where f.rn > (select count(*) from c where c.pk = f.pk and c.day = f.day and c.kind = f.kind and c.amount = f.amount)),
    ev as (select person, at, case when dir = 'out' then amount else 0 end took, case when via then amount else 0 end rep, case when kind = 'accountable_return' then amount else 0 end ret from o
      union all select person, at, 0, amount, 0 from r1 where amount <> 0
      union all select o.person, q.report_at, 0, q.amount, 0 from public.cash_advance_lines q join o on o.op = q.op_id and not o.via where q.cancelled_at is null
      union all select pk, day::timestamp at time zone 'Europe/Kyiv' + interval '12 hours', 0, fresh, 0 from c where fresh > 0),
    g as (select person, coalesce(sum(took - rep - ret) filter (where at < t0), 0) opening, coalesce(sum(took) filter (where at >= t0 and at < t1), 0) took, coalesce(sum(rep) filter (where at >= t0 and at < t1), 0) reported,
        coalesce(sum(ret) filter (where at >= t0 and at < t1), 0) returned, coalesce(sum(took - rep - ret) filter (where at < t1), 0) closing from ev group by person),
    -- расходы: чеки кассира, маршрутный лист, строки авансовых отчётов один-эс по ордерам без чеков кассира, прямая оплата поставщику
    e as materialized (
      select c.pk person, c.day, c.kind, c.amount, c.liters, c.vehicle_id, c.route_id, c.note, 'site' src, c.id, c.photo is not null photo, c.no_receipt, null::text no from c where c.day between p_from and p_to
      union all select f1.pk, f1.day, f1.kind, f1.amount, f1.liters, f1.vehicle_id, f1.route_id, f1.note, 'shift', null, false, false, f1.no from f1
      union all select r1.person, app_private.kyiv_day(r1.at), case when z->>'item_name' ~* '(гсм|паливо|топливо|пальне)' then 'fuel' when z->>'item_name' ~* '(ремонт|запчаст)' then 'repair' else 'other' end,
          (z->>'amount')::numeric, null, null, null, concat_ws(', ', z->>'item_name', z->>'who', z->>'note'), '1c', null, false, false, r1.no
        from r1, jsonb_array_elements(app_private.onec_advance_lines(r1.data)) z where r1.amount <> 0 and r1.at >= t0 and r1.at < t1
          and not exists (select 1 from l join public.cash_ops q on q.onec_id = l.onec join c on c.op = q.id where l.rep = r1.id)
      union all select o.person, app_private.kyiv_day(o.at), 'supplier', o.amount, null, null, null, coalesce((select coalesce(k.name, w.counterparty_name) from app_private.cash_wait w left join public.counterparties k on k.id = w.counterparty_id where w.id = o.wait), ''), 'site', null, false, false, o.no
        from o where o.via and o.at >= t0 and o.at < t1),
    nm as (select x.person, coalesce((select p.name from public.onec_persons p where 'f:' || p.code_1c = x.person limit 1), (select o.name from o where o.person = x.person order by o.at desc limit 1), (select c.person from c where c.pk = x.person limit 1),
          (select f.dname from f where f.pk = x.person limit 1), '—') name from (select person from g union select person from e) x)
    select jsonb_build_object('from', p_from, 'to', p_to, 'people', coalesce((select jsonb_agg(jsonb_build_object('person', nm.person, 'name', nm.name, 'driver', exists (select 1 from public.fleet_drivers d where d.active and ('f:' || d.fiz_1c = nm.person or 'n:' || app_private.cash_wait_nm(d.name) = nm.person)),
          'opening', coalesce(g.opening, 0), 'took', coalesce(g.took, 0), 'reported', coalesce(g.reported, 0), 'returned', coalesce(g.returned, 0), 'closing', coalesce(g.closing, 0),
          'car', coalesce((select sum(e.amount) from e where e.person = nm.person and e.kind in ('fuel', 'repair', 'parts', 'wash', 'parking')), 0), 'spent', coalesce((select sum(e.amount) from e where e.person = nm.person), 0)) order by coalesce(g.closing, 0) desc, nm.name)
        from nm left join g on g.person = nm.person where p_person is null and (coalesce(g.closing, 0) <> 0 or coalesce(g.took, 0) <> 0 or coalesce(g.reported, 0) <> 0 or coalesce(g.returned, 0) <> 0 or exists (select 1 from e where e.person = nm.person))
          or nm.person = p_person), '[]'::jsonb),
      'orders', case when p_person is not null then coalesce((select jsonb_agg(jsonb_build_object('op', o.op, 'wait', o.wait, 'at', o.at, 'no', o.no, 'kind', case when o.via then 'supplier' else o.kind end, 'amount', o.amount, 'rep', o.rep) order by o.at desc) from o where o.person = p_person and o.at >= t0 and o.at < t1), '[]'::jsonb) end,
      'costs', case when p_person is not null then coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'day', e.day, 'kind', e.kind, 'amount', e.amount, 'liters', e.liters, 'note', e.note, 'src', e.src, 'no', e.no, 'photo', e.photo, 'no_receipt', e.no_receipt,
            'vehicle', (select concat_ws(' ', v.name, v.plate) from public.fleet_vehicles v where v.id = e.vehicle_id), 'route', (select q.name from public.fleet_routes q where q.id = e.route_id)) order by e.day desc, e.id desc nulls last) from e where e.person = p_person), '[]'::jsonb) end));
end $$;

create or replace function app_private.cash_day_fn(p jsonb) returns jsonb language plpgsql security definer set search_path to '' set jit to off as $$
declare D constant text := 'Справочник.Подразделения'; act text := p->>'action'; td date := app_private.kyiv_day(now()); v_desk uuid := nullif(p->>'desk', '')::uuid; v_day date := coalesce(nullif(p->>'day', '')::date, td);
  t0 timestamptz; t1 timestamptz; v_name text := nullif(btrim(coalesce(p->>'person', '')), ''); v_amt numeric; v_key uuid; v_id bigint; c app_private.cash_person_costs; r record; v_res jsonb; v_days int[];
begin
  if auth.uid() is null or not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;

  if act = 'report' then
    if coalesce(nullif(p->>'to', '')::date, td) - coalesce(nullif(p->>'from', '')::date, td) not between 0 and 400 then raise exception using errcode = '22023', message = 'bad_time'; end if;
    return app_private.cash_person_report(coalesce(nullif(p->>'from', '')::date, td), coalesce(nullif(p->>'to', '')::date, td), nullif(p->>'key', ''));
  end if;
  if act = 'photo' then
    select * into c from app_private.cash_person_costs where id = (p->>'id')::bigint;
    if c.id is null or not app_private.desk_ok(c.desk_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    return jsonb_build_object('image', c.photo);
  end if;
  if act <> 'cost_cancel' and (v_desk is null or not app_private.desk_ok(v_desk) or not exists (select 1 from public.cash_desks k where k.id = v_desk and k.active)) then raise exception using errcode = '42501', message = 'not_allowed'; end if;

  -- договоры контрагента с их статьями для окна ордера: тот же ответ, что у cash_1c «refs», но для кассы, которую ведёт один-эс
  if act = 'contracts' then
    return coalesce((select jsonb_build_object('on', true, 'ledger', '1c', 'def', app_private.cash_1c_contract(nullif(p->>'cp', '')::bigint, p->>'kind', q.org),
        'contracts', coalesce((select jsonb_agg(jsonb_build_object('id', cn.code_1c, 'code', cn.code, 'name', cn.name, 'kind', cn.kind, 'info', app_private.cash_contract_info(cn.code_1c)) order by cn.last desc nulls last, cn.name)
          from (select cn.*, (select max(o.op_at) from public.cash_ops o where o.counterparty_id = pt.counterparty_id and coalesce(o.contract_1c, o.onec->'pays'->0->>'contract') = cn.code_1c) last from public.onec_contracts cn join public.onec_partners pt on pt.code_1c = cn.partner_1c
                 where pt.counterparty_id = nullif(p->>'cp', '')::bigint and not pt.deleted and not cn.deleted and (q.org is null or cn.org_1c = q.org)) cn), '[]'::jsonb), 'items', app_private.cash_1c_options('item'))
      from (select app_private.cash_1c_org(v_desk, nullif(nullif(p->>'company', ''), 'none')::uuid) org) q where exists (select 1 from app_private.cash_1c_kind(p->>'kind') k where k.who = 'contract')), jsonb_build_object('on', false, 'ledger', '1c'));
  end if;

  if act = 'load' then
    t0 := v_day::timestamp at time zone 'Europe/Kyiv'; t1 := (v_day + 1)::timestamp at time zone 'Europe/Kyiv';
    return (with m as materialized (select * from app_private.cash_person_map()), ok as materialized (select * from app_private.cash_ok_set() k where k.desk_id = v_desk), h as materialized (
        -- шесть недель до этого дня: кто в какие дни недели бывает
        select o.direction dir, o.kind, coalesce(o.counterparty_id::text, 'n:' || o.counterparty_name) key, o.counterparty_id cp, o.counterparty_name nm, app_private.kyiv_day(o.op_at) dd, o.op_at, o.item_id, o.dept_1c, o.onec->>'item' it, o.onec->>'dept' dn, o.purpose
          from public.cash_ops o where o.desk_id = v_desk and o.op_at >= t0 - interval '42 days' and o.op_at < t0 and o.cancelled_at is null and not app_private.cash_kind_internal(o.kind) and exists (select 1 from ok where ok.desk_id = o.desk_id and ok.company_id is not distinct from o.company_id)
            and (o.counterparty_id is not null or coalesce(o.counterparty_name, '') <> '')),
      work as (select extract(dow from dd)::int w, count(distinct dd) n from h group by 1),
      s as (select h.*, case when h.kind = 'accountable' then 'adv' else h.dir end side from h where h.kind not in ('salary', 'accountable_return')
              and not (h.dir = 'out' and h.kind = 'supplier' and h.dn like 'тт %' and h.purpose ~* '(затрат|расход|витрат)')),
      a as (select side, key, max(nm) nm, max(cp) cp, extract(dow from dd)::int w, count(distinct dd) n from s group by side, key, extract(dow from dd)),
      auto as (select a.side, a.key, max(a.nm) nm, max(a.cp) cp, array_agg(a.w order by a.w) filter (where a.n >= 2 and a.n * 2 >= work.n) days from a join work on work.w = a.w group by a.side, a.key),
      tpl as (select coalesce(t.side, auto.side) side, coalesce(t.key, auto.key) key, coalesce(auto.nm, t.name) nm, coalesce(auto.cp, case when t.key ~ '^[0-9]+$' then t.key::bigint end) cp, coalesce(t.days, auto.days, '{}') days, t.key is not null own
        from auto full join (select * from app_private.cash_day_rows q where q.desk_id = v_desk) t on t.side = auto.side and t.key = auto.key),
      last as (select distinct on (s.side, s.key) s.side, s.key, s.kind, coalesce(s.item_id, (select i.id from public.expense_items i where i.name_ru = s.it order by i.id limit 1)) item,
          coalesce(s.dept_1c, (select q.id from public.onec_raw q where q.meta = D and not q.removed and q.data->>'Наименование' = s.dn order by q.id limit 1)) dept from s order by s.side, s.key, s.op_at desc),
      ops as (select o.* from public.cash_ops o where o.desk_id = v_desk and o.op_at >= t0 and o.op_at < t1 and o.cancelled_at is null and exists (select 1 from ok where ok.desk_id = o.desk_id and ok.company_id is not distinct from o.company_id)),
      w as (select z.* from app_private.cash_wait z where z.desk_id = v_desk and z.op_at >= t0 and z.op_at < t1 and exists (select 1 from ok where ok.desk_id = z.desk_id and ok.company_id is not distinct from z.company_id)),
      pp as materialized (select q.person, max(q.name) name, sum(case when q.kind = 'accountable' then q.amount - q.rep when q.kind = 'accountable_return' then -q.amount else 0 end) left_, max(q.at) last,
          jsonb_agg(jsonb_build_object('op', q.op, 'wait', q.wait, 'at', q.at, 'no', q.no, 'amount', q.amount, 'left', q.amount - q.rep) order by q.at) filter (where q.kind = 'accountable' and q.amount - q.rep > 0.004) open
        from app_private.cash_person_ops() q group by q.person)
      select jsonb_build_object('day', v_day, 'desk', v_desk, 'ledger', app_private.desk_ledger(v_desk, v_day), 'opening', app_private.cash_balance(v_desk, t0),
        -- раньше этого дня внесено на сайте и ещё не пришло из один-эс: в остаток начала не входит
        'before', (select coalesce(sum(case when z.direction = 'in' then z.amount else -z.amount end), 0) from app_private.cash_wait z where z.desk_id = v_desk and z.op_at < t0 and z.op_id is null and z.cancelled_at is null),
        'tpl', coalesce((select jsonb_agg(jsonb_build_object('side', t.side, 'key', t.key, 'counterparty', coalesce(k.name, t.nm), 'cp', t.cp, 'days', to_jsonb(t.days), 'own', t.own, 'kind', last.kind, 'item', last.item, 'dept', last.dept,
              'dept_name', case when last.dept is not null then app_private.onec_ref_name(D || ':' || last.dept) end) order by coalesce(k.name, t.nm)) from tpl t left join last on last.side = t.side and last.key = t.key left join public.counterparties k on k.id = t.cp
            where t.own or cardinality(t.days) > 0 or last.kind = 'retail'), '[]'::jsonb),
        'ops', coalesce((select jsonb_agg(z order by z->>'op_at', z->>'id') from (
            select jsonb_build_object('op', o.id, 'wait', x.id, 'no', coalesce(o.onec_no, o.doc_no::text), 'op_at', o.op_at, 'direction', o.direction, 'kind', o.kind, 'amount', o.amount, 'key', coalesce(o.counterparty_id::text, 'n:' || o.counterparty_name),
              'counterparty', coalesce((select k.name from public.counterparties k where k.id = o.counterparty_id), o.counterparty_name), 'dept', coalesce(app_private.onec_ref_name(D || ':' || o.dept_1c), o.onec->>'dept'), 'purpose', o.purpose, 'comment', coalesce(o.comment, x.comment),
              'via', coalesce(x.via_name, o.onec->>'who'), 'point', coalesce(x.point, false) or o.direction = 'out' and o.kind = 'supplier' and o.onec->>'dept' like 'тт %' and coalesce(o.purpose, '') ~* '(затрат|расход|витрат)',
              'src', case when o.onec_id is null then 'site' when x.id is not null then 'both' else '1c' end, 'signed', (select count(*) from public.cash_op_signatures g where g.op_id = o.id and g.voided_at is null)) z
              from ops o left join app_private.cash_wait x on x.op_id = o.id and x.cancelled_at is null
            union all
            select jsonb_build_object('wait', w.id, 'no', 'А-' || w.id, 'op_at', w.op_at, 'direction', w.direction, 'kind', w.kind, 'amount', w.amount, 'key', coalesce(w.counterparty_id::text, 'n:' || w.counterparty_name),
              'counterparty', coalesce((select k.name from public.counterparties k where k.id = w.counterparty_id), w.counterparty_name), 'dept', app_private.onec_ref_name(D || ':' || w.dept_1c), 'purpose', w.purpose, 'comment', w.comment, 'via', w.via_name, 'point', w.point,
              'src', 'wait', 'cancelled_at', w.cancelled_at, 'cancelled_by_name', w.cancelled_by_name, 'signed', (select count(*) from app_private.cash_wait_signs g where g.wait_id = w.id and g.voided_at is null)) from w where w.op_id is null) u(z)), '[]'::jsonb),
        'costs', coalesce((select jsonb_agg(jsonb_build_object('id', z.id, 'person', z.person, 'pk', coalesce(m.person, 'n:' || app_private.cash_wait_nm(z.person)), 'kind', z.kind, 'amount', z.amount, 'liters', z.liters, 'vehicle_id', z.vehicle_id, 'route_id', z.route_id, 'note', z.note, 'photo', z.photo is not null,
              'no_receipt', z.no_receipt, 'by', z.entered_by_name, 'cancelled_at', z.cancelled_at) order by z.id) from app_private.cash_person_costs z left join m on m.nm = app_private.cash_wait_nm(z.person) where z.desk_id = v_desk and z.day = v_day), '[]'::jsonb),
        'people', coalesce((select jsonb_agg(z order by z->>'counterparty') from (
            select jsonb_build_object('pk', coalesce(pp.person, d.pk), 'counterparty', coalesce(pp.name, d.name), 'driver', d.id, 'vehicle', d.vehicle_id, 'route', d.route_id, 'left', coalesce(pp.left_, 0), 'open', coalesce(pp.open, '[]'::jsonb), 'days', coalesce((select to_jsonb(t.days) from tpl t where t.side = 'adv' and app_private.cash_wait_nm(substr(t.key, 3)) = app_private.cash_wait_nm(coalesce(pp.name, d.name)) limit 1), '[]'::jsonb)) z
              from (select * from pp where pp.last > now() - interval '180 days' or abs(pp.left_) > 0.004) pp
              full join (select distinct on (q.pk) q.* from (select coalesce('f:' || g.fiz_1c, m.person, 'n:' || app_private.cash_wait_nm(g.name)) pk, coalesce((select f.name from public.onec_persons f where f.code_1c = g.fiz_1c), g.name) name, g.id, g.vehicle_id,
                    (select e.id from public.fleet_routes e where e.driver_id = g.id and e.active and not e.removed_1c order by e.docs60 desc, e.id limit 1) route_id from public.fleet_drivers g left join m on m.nm = app_private.cash_wait_nm(g.name) where g.active and not g.removed_1c) q order by q.pk, q.id) d on d.pk = pp.person) u(z)), '[]'::jsonb),
        'vehicles', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'name', concat_ws(' ', v.name, v.plate)) order by v.name, v.plate) from public.fleet_vehicles v where v.active and not v.removed_1c), '[]'::jsonb),
        'routes', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name) order by v.name) from public.fleet_routes v where v.active and not v.removed_1c), '[]'::jsonb),
        -- кому на каждой точке платили зарплату за полгода
        'sellers', coalesce((select jsonb_agg(jsonb_build_object('dept', q.dn, 'counterparty', q.nm, 'key', q.key) order by q.last desc) from (select o.onec->>'dept' dn, o.counterparty_name nm, coalesce(o.counterparty_id::text, 'n:' || o.counterparty_name) key, max(o.op_at) last
            from public.cash_ops o where o.desk_id = v_desk and o.kind = 'salary' and o.cancelled_at is null and o.op_at > t0 - interval '180 days' and coalesce(o.counterparty_name, '') <> '' and o.onec->>'dept' <> '' and exists (select 1 from ok where ok.desk_id = o.desk_id and ok.company_id is not distinct from o.company_id) group by 1, 2, 3) q), '[]'::jsonb),
        'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'ru', i.name_ru, 'uk', i.name_uk, 'en', i.name_en) order by i.id) from public.expense_items i where i.active), '[]'::jsonb)));
  end if;

  if not app_private.acc_edit('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;

  -- постоянная строка: в какие дни недели вставать самой. Пустой список — больше не подставлять, null — снова считать по журналу
  if act = 'row' then
    if coalesce(p->>'side', '') not in ('in', 'out', 'adv') or coalesce(p->>'key', '') = '' or coalesce(btrim(p->>'name'), '') = '' or length(p->>'name') > 200 then raise exception using errcode = '22023', message = 'bad_row'; end if;
    if jsonb_typeof(p->'days') is distinct from 'array' then delete from app_private.cash_day_rows where desk_id = v_desk and side = p->>'side' and key = p->>'key'; return jsonb_build_object('ok', true); end if;
    select coalesce(array_agg(distinct x::int order by x::int), '{}') into v_days from jsonb_array_elements_text(p->'days') x where x ~ '^[0-6]$';
    insert into app_private.cash_day_rows (desk_id, side, key, name, days, updated_by_name) values (v_desk, p->>'side', p->>'key', btrim(p->>'name'), v_days, app_private.my_name())
      on conflict (desk_id, side, key) do update set days = excluded.days, name = excluded.name, updated_at = now(), updated_by_name = excluded.updated_by_name;
    return jsonb_build_object('ok', true);
  end if;

  if act = 'cost' then
    v_key := (p->>'id')::uuid; if v_key is null then raise exception using errcode = '22023', message = 'bad_row'; end if;
    select * into c from app_private.cash_person_costs where key = v_key;
    if found then
      if c.entered_by is distinct from auth.uid() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
      return jsonb_build_object('id', c.id, 'again', true); end if;
    v_amt := round(nullif(p->>'amount', '')::numeric, 2);
    if v_name is null or length(v_name) > 200 then raise exception using errcode = '22023', message = 'need_cp'; end if;
    if v_amt is null or v_amt <= 0 or v_amt >= 1e9 then raise exception using errcode = '22023', message = 'bad_amount'; end if;
    if coalesce(p->>'kind', '') not in ('fuel', 'repair', 'parts', 'wash', 'parking', 'other') then raise exception using errcode = '22023', message = 'bad_kind'; end if;
    if v_day > td or v_day < '2026-01-01' then raise exception using errcode = '22023', message = 'bad_time'; end if;
    if length(coalesce(p->>'note', '')) > 300 then raise exception using errcode = '22023', message = 'too_long'; end if;
    -- чек или пояснение, почему его нет: как у водителя в маршрутном листе
    if coalesce(p->>'photo', '') = '' and coalesce(btrim(p->>'note'), '') = '' then raise exception using errcode = '22023', message = 'no_note'; end if;
    if coalesce(p->>'photo', '') <> '' and (p->>'photo' !~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$' or length(p->>'photo') > 1500000) then raise exception using errcode = '22023', message = 'bad_image'; end if;
    if nullif(p->>'vehicle', '') is not null and not exists (select 1 from public.fleet_vehicles v where v.id = (p->>'vehicle')::bigint) then raise exception using errcode = '22023', message = 'bad_vehicle'; end if;
    if nullif(p->>'route', '') is not null and not exists (select 1 from public.fleet_routes v where v.id = (p->>'route')::bigint) then raise exception using errcode = '22023', message = 'bad_route'; end if;
    perform pg_advisory_xact_lock(hashtext('app_private.cash_person_costs'));
    -- к какому ордеру: сначала взятое в этот же день, потом самое старое, где чек помещается, потом просто последнее взятое (потратил больше, чем взял)
    select q.* into r from app_private.cash_person_ops() q where q.person = app_private.cash_person_key(v_name) and q.kind = 'accountable' and app_private.kyiv_day(q.at) <= v_day
      order by (app_private.kyiv_day(q.at) = v_day and q.desk_id = v_desk and q.amount - q.rep >= v_amt) desc, (q.amount - q.rep >= v_amt) desc, (q.amount - q.rep > 0.004) desc,
        case when q.amount - q.rep > 0.004 then extract(epoch from q.at) else -extract(epoch from q.at) end, q.op, q.wait limit 1;
    if not found then raise exception using errcode = '22023', message = 'no_advance'; end if;
    insert into app_private.cash_person_costs (key, person, desk_id, day, wait_id, op_id, kind, amount, liters, vehicle_id, route_id, note, photo, no_receipt, entered_by_name)
    values (v_key, v_name, v_desk, v_day, case when r.op is null then r.wait end, r.op, p->>'kind', v_amt, round(nullif(p->>'liters', '')::numeric, 2), nullif(p->>'vehicle', '')::bigint, nullif(p->>'route', '')::bigint,
      btrim(coalesce(p->>'note', '')), nullif(p->>'photo', ''), coalesce(p->>'photo', '') = '', app_private.my_name()) returning id into v_id;
    return jsonb_build_object('id', v_id);
  end if;

  if act = 'cost_cancel' then
    select * into c from app_private.cash_person_costs where id = (p->>'id')::bigint for update;
    if c.id is null or not app_private.desk_ok(c.desk_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    update app_private.cash_person_costs set cancelled_at = now(), cancelled_by_name = app_private.my_name(), updated_at = now() where id = c.id and cancelled_at is null;
    return jsonb_build_object('ok', true);
  end if;
  raise exception using errcode = '22023', message = 'unknown_action';
end $$;
create or replace function public.cash_day(p jsonb) returns jsonb language sql set search_path to '' as $$ select app_private.out_mask(app_private.cash_day_fn(p)) $$;

do $do$ declare f text; begin
  foreach f in array array['app_private.cash_wait_who(app_private.cash_wait, public.cash_ops)', 'app_private.cash_wait_row(app_private.cash_wait)', 'app_private.cash_wait_sign_move()', 'app_private.cash_person_key(text)', 'app_private.cash_person_map()', 'app_private.cash_ok_set()',
    'app_private.cash_person_ops()', 'app_private.cash_person_report(date, date, text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['app_private.cash_day_fn(jsonb)', 'public.cash_day(jsonb)'] loop
    execute format('revoke all on function %s from public, anon', f); execute format('grant execute on function %s to authenticated', f);
  end loop;
end $do$;
notify pgrst, 'reload schema';
