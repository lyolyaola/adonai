-- Касса: авансовые отчёты из один-эс видны в расходном ордере и в отчёте «Подотчётные лица».
-- Правило то же, что у долга водителя в «Автопарке» (fleet_balance): выдано − вернул − отчёты на сайте − отчёты один-эс с 01.01.2026.
-- Только чтение onec_raw, в один-эс ничего не пишется. Повтор безопасен. Откат: supabase/ops/cash_advances_1c/rollback.sql
create or replace function app_private.onec_advances() returns table(id text, person text, at timestamptz, no text, amount numeric, note text, links jsonb, data jsonb)
language sql stable security definer set search_path to '' as $$
  select r.id, split_part(r.data->>'ФизЛицо', ':', 2), r.doc_at, r.data->>'Номер', coalesce((r.data->>'СуммаДокумента')::numeric, 0), nullif(r.data->>'Комментарий', ''),
    coalesce((select jsonb_agg(jsonb_build_object('op', split_part(l->>'ДокументАванса', ':', 2), 'sum', (l->>'Сумма')::numeric))
      from jsonb_array_elements(case when jsonb_typeof(r.data->'ТЧ.ВыданныеАвансы') = 'array' then r.data->'ТЧ.ВыданныеАвансы' else '[]'::jsonb end) l
      where l->>'ДокументАванса' like 'Документ.РасходныйКассовыйОрдер:%'), '[]'::jsonb), r.data
  from public.onec_raw r
  where r.meta = 'Документ.АвансовыйОтчет' and not r.removed and coalesce((r.data->>'Проведен')::boolean, true)
    and r.doc_at >= timestamptz '2026-01-01 00:00+02' and r.data->>'ФизЛицо' like 'Справочник.ФизическиеЛица:%' $$;

-- На что потрачено: строки отчёта
create or replace function app_private.onec_advance_lines(p jsonb) returns jsonb
language sql stable security definer set search_path to '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('item_name', x.item, 'who', x.who, 'note', x.note, 'amount', x.s) order by x.t, x.n), '[]'::jsonb) from (
    select 1 t, n, (select i.data->>'Наименование' from public.onec_raw i where i.meta = 'Справочник.СтатьиЗатрат' and i.id = split_part(l->>'СтатьяЗатрат', ':', 2)) item,
        null::text who, nullif(l->>'Содержание', '') note, (l->>'Сумма')::numeric s
      from jsonb_array_elements(case when jsonb_typeof(p->'ТЧ.Прочее') = 'array' then p->'ТЧ.Прочее' else '[]'::jsonb end) with ordinality a(l, n)
    union all
    select 2, n, null, (select o.name from public.onec_partners o where o.code_1c = split_part(l->>'Контрагент', ':', 2) limit 1), null, (l->>'Сумма')::numeric
      from jsonb_array_elements(case when jsonb_typeof(p->'ТЧ.ОплатаПоставщикам') = 'array' then p->'ТЧ.ОплатаПоставщикам' else '[]'::jsonb end) with ordinality a(l, n)
    union all
    select 3, n, null, null, (select i.data->>'Наименование' from public.onec_raw i where i.meta = 'Справочник.Номенклатура' and i.id = split_part(l->>'Номенклатура', ':', 2)), (l->>'Сумма')::numeric
      from jsonb_array_elements(case when jsonb_typeof(p->'ТЧ.Товары') = 'array' then p->'ТЧ.Товары' else '[]'::jsonb end) with ordinality a(l, n)) x $$;

-- Все ли кассы и организации открыты человеку: отчёт из один-эс без ссылки на ордер показываем только ему
create or replace function app_private.cash_sees_all() returns boolean
language sql stable security definer set search_path to '' as $$
  select app_private.me_active() and (exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.role = 'owner')
    or (select count(distinct s.kind) from public.user_scope s where s.user_id = auth.uid() and s.kind in ('desk', 'company') and s.ref = '*') = 2) $$;

-- Отчёты один-эс, которые закрывают один расходный ордер
create or replace function app_private.cash_op_advance(p jsonb) returns json
language plpgsql stable security definer set search_path to '' as $$
declare o public.cash_ops;
begin
  if not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into o from public.cash_ops where id = (p->>'op')::bigint;
  if o.id is null or not app_private.cash_ok(o.desk_id, o.company_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if o.kind <> 'accountable' or o.onec_id is null then return '{"sum":0,"reports":[]}'::json; end if;
  return (with a as (select r.*, (select sum((l->>'sum')::numeric) from jsonb_array_elements(r.links) l where l->>'op' = o.onec_id) s from app_private.onec_advances() r
      where r.links @> jsonb_build_array(jsonb_build_object('op', o.onec_id)))
    select json_build_object('sum', coalesce(sum(a.s), 0), 'reports',
      coalesce(json_agg(json_build_object('no', a.no, 'at', a.at, 'amount', a.s, 'total', a.amount, 'note', a.note, 'lines', app_private.onec_advance_lines(a.data)) order by a.at), '[]'::json)) from a);
end $$;
create or replace function app_private.cash_op_advance__raw(p jsonb) returns json language sql stable set search_path to '' as $$ select app_private.cash_op_advance(p) $$;
create or replace function public.cash_op_advance(p jsonb) returns json language sql stable set search_path to '' as $$ select app_private.out_mask(app_private.cash_op_advance__raw(p)::jsonb)::json $$;

-- «Подотчётные лица»: человек узнаётся по ссылке один-эс, а если её нет, по карточке контрагента
create or replace function app_private.report_accountable(p jsonb) returns json
language plpgsql stable security definer set search_path to '' as $$
declare
  v_from date := nullif(p->>'from', '')::date;
  v_to date := nullif(p->>'to', '')::date;
  v_person text := nullif(p->>'person', '');
  t_from timestamptz; t_to timestamptz; v_all boolean := app_private.cash_sees_all();
begin
  if not app_private.acc_view('acc.reports') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_person ~ '^[0-9]+$' then v_person := 'c:' || v_person; end if;
  t_from := coalesce(v_from, date '2020-01-01')::timestamp at time zone 'Europe/Kyiv';
  t_to := case when v_to is not null then (v_to + 1)::timestamp at time zone 'Europe/Kyiv' else now() + interval '1 day' end;
  return (with ops as materialized (
      select o.id, o.doc_no, o.onec_no, o.onec_id, o.op_at, o.direction, o.kind, o.amount, o.purpose, o.desk_id, o.counterparty_id, o.counterparty_name,
        coalesce((select 'f:' || split_part(r.data->>'Контрагент', ':', 2) from public.onec_raw r
            where o.onec_id is not null and r.meta = case when o.direction = 'out' then 'Документ.РасходныйКассовыйОрдер' else 'Документ.ПриходныйКассовыйОрдер' end
              and r.id = o.onec_id and r.data->>'Контрагент' like 'Справочник.ФизическиеЛица:%'),
          'c:' || o.counterparty_id, 'n:' || lower(nullif(btrim(o.counterparty_name), '')), 'n:') person
      from public.cash_ops o
      where o.kind in ('accountable', 'accountable_return') and o.cancelled_at is null and app_private.cash_ok(o.desk_id, o.company_id)
    ), links as materialized (
      select a.id rep, a.no, a.at, o.id op, (l->>'sum')::numeric s from app_private.onec_advances() a, jsonb_array_elements(a.links) l join ops o on o.onec_id = l->>'op'
    ), reps as materialized (
      select a.id, 'f:' || a.person person, a.at, a.no, a.note, a.data,
        case when v_all then a.amount else least(a.amount, coalesce((select sum(k.s) from links k where k.rep = a.id), 0)) end amount
      from app_private.onec_advances() a
    ), ev as (
      select o.person, o.op_at at, o.amount issued, 0::numeric reported, 0::numeric returned from ops o where o.kind = 'accountable'
      union all
      select o.person, l.report_at, 0, l.amount, 0 from public.cash_advance_lines l join ops o on o.id = l.op_id where l.cancelled_at is null
      union all
      select r.person, r.at, 0, r.amount, 0 from reps r where r.amount <> 0
      union all
      select o.person, o.op_at, 0, 0, o.amount from ops o where o.kind = 'accountable_return'
    ), agg as (
      select e.person,
        sum(e.issued - e.reported - e.returned) filter (where e.at < t_from) opening,
        coalesce(sum(e.issued) filter (where e.at >= t_from and e.at < t_to), 0) issued,
        coalesce(sum(e.reported) filter (where e.at >= t_from and e.at < t_to), 0) reported,
        coalesce(sum(e.returned) filter (where e.at >= t_from and e.at < t_to), 0) returned,
        sum(e.issued - e.reported - e.returned) filter (where e.at < t_to) closing
      from ev e group by e.person
    ), named as (
      select a.*, c.id cp, c.code, coalesce(c.name, (select f.name from public.onec_persons f where f.code_1c = substr(a.person, 3) and a.person like 'f:%'),
        (select o.counterparty_name from ops o where o.person = a.person and o.counterparty_name <> '' order by o.op_at desc limit 1), '—') name
      from agg a left join public.counterparties c on a.person = 'c:' || c.id
    )
    select json_build_object(
      'since_1c', (select case when count(*) > 0 then '2026-01-01' end from reps),
      'people', coalesce((select json_agg(json_build_object('id', a.person, 'cp', a.cp, 'name', a.name, 'code', a.code,
            'opening', coalesce(a.opening, 0), 'issued', a.issued, 'reported', a.reported, 'returned', a.returned, 'closing', coalesce(a.closing, 0))
          order by coalesce(a.closing, 0) desc, a.name)
        from named a
        where coalesce(a.opening, 0) <> 0 or a.issued <> 0 or a.reported <> 0 or a.returned <> 0 or coalesce(a.closing, 0) <> 0), '[]'::json),
      'docs', case when v_person is not null then coalesce((select json_agg(d order by d.at desc, d.id desc) from (
          select * from (
            select o.id::text id, o.doc_no, o.onec_no, o.op_at at, o.direction, o.kind, o.amount, o.desk_id, k.name desk, o.purpose, null::text note,
              case when o.kind = 'accountable' then coalesce((select sum(l.amount) from public.cash_advance_lines l where l.op_id = o.id and l.cancelled_at is null), 0)
                + coalesce((select sum(q.s) from links q where q.op = o.id), 0) end advance_sum,
              case when o.kind = 'accountable' then (select json_agg(json_build_object('item_name', i.name_ru, 'amount', l.amount, 'note', l.note, 'at', l.report_at) order by l.id)
                from public.cash_advance_lines l join public.expense_items i on i.id = l.item_id where l.op_id = o.id and l.cancelled_at is null) end advance
            from ops o join public.cash_desks k on k.id = o.desk_id where o.person = v_person and o.op_at >= t_from and o.op_at < t_to
            union all
            select 'r:' || r.id, null, r.no, r.at, null, 'report_1c', r.amount, null, null, null, r.note, null, app_private.onec_advance_lines(r.data)::json
            from reps r where r.person = v_person and r.amount <> 0 and r.at >= t_from and r.at < t_to) u
          order by u.at desc limit 300) d), '[]'::json) end));
end $$;

-- Где искать ордер: чтобы переход из книги и отчётов всегда открывал сам ордер, а не последние 500 строк
create or replace function app_private.cash_op_find(p jsonb) returns json
language plpgsql stable security definer set search_path to '' as $$
declare o public.cash_ops;
begin
  if not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into o from public.cash_ops where id = (p->>'op')::bigint;
  if o.id is null or not app_private.cash_ok(o.desk_id, o.company_id) then raise exception using errcode = '42501', message = 'not_found'; end if;
  return json_build_object('id', o.id, 'desk_id', o.desk_id, 'day', (o.op_at at time zone 'Europe/Kyiv')::date);
end $$;
create or replace function public.cash_op_find(p jsonb) returns json language sql stable set search_path to '' as $$ select app_private.cash_op_find(p) $$;

-- Номер ордера из один-эс в кассовой книге и в отчётах «Затраты» и «Оборотно-сальдовая ведомость»: раньше там было пусто
do $do$
declare z record; d text;
begin
  for z in select * from (values
    (1, 'app_private.cash_book(jsonb)', $q$select x.id, x.doc_no, x.direction, x.kind,$q$, $q$select x.id, x.doc_no, x.onec_no, x.direction, x.kind,$q$),
    (2, 'app_private.cash_book(jsonb)', $q$'doc_no', o.doc_no, 'bank_doc', o.bank_doc,$q$, $q$'doc_no', o.doc_no, 'onec_no', o.onec_no, 'bank_doc', o.bank_doc,$q$),
    (3, 'app_private.report_gl_docs(jsonb)', $q$t.account, null::uuid desk_id$q$, $q$t.account, null::uuid desk_id, null::text onec_no$q$),
    (4, 'app_private.report_gl_docs(jsonb)', $q$null, o.desk_id$q$, $q$null, o.desk_id, o.onec_no$q$),
    (5, 'app_private.report_costs(jsonb)', $q$r.at, r.doc, r.who,$q$, $q$r.at, r.doc, (select q.onec_no from public.cash_ops q where q.id = r.op_id) onec_no, r.who,$q$)) v(n, f, a, b) order by n
  loop
    d := pg_get_functiondef(z.f::regprocedure);
    if position(z.b in d) > 0 then continue; end if;
    if (length(d) - length(replace(d, z.a, ''))) / length(z.a) <> 1 then raise exception 'cash_advances_1c: место % в % не найдено', z.n, z.f; end if;
    execute replace(d, z.a, z.b);
  end loop;
end $do$;

do $do$ declare f text; begin
  foreach f in array array['app_private.onec_advances()', 'app_private.onec_advance_lines(jsonb)', 'app_private.cash_sees_all()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['app_private.cash_op_advance(jsonb)', 'app_private.cash_op_advance__raw(jsonb)', 'public.cash_op_advance(jsonb)',
    'app_private.cash_op_find(jsonb)', 'public.cash_op_find(jsonb)'] loop
    execute format('revoke all on function %s from public, anon', f); execute format('grant execute on function %s to authenticated', f);
  end loop;
end $do$;
notify pgrst, 'reload schema';
