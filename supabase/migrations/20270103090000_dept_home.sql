-- Затраты подразделения на «Главной»: все поступления и авансовые отчёты один-эс, где в строке или в шапке стоит выбранное подразделение.
-- Каждый расход один раз: заявка и оплата к нему не прибавляются. Только чтение; видят те же, кто видит «Затраты фирмы».
-- Какие подразделения показывать, записано только в базе: app_private.dept_home.
create table if not exists app_private.dept_home (id smallint primary key, dept text not null unique, title text not null,
  since date not null, main text not null default 'total' check (main in ('total', 'month')), sort smallint not null default 0, skip text[] not null default '{}');   -- skip: контрагенты, у которых это подразделение стоит по ошибке
alter table app_private.dept_home enable row level security;
revoke all on app_private.dept_home from public, anon, authenticated;

-- Строки затрат подразделения. Подразделение строки главнее подразделения шапки; налог прибавляется, если он не внутри суммы.
create or replace function app_private.dept_lines(p_dept text, p_from date, p_skip text[] default '{}') returns table (src text, id text, no text, at timestamptz, d date, who text, what text, note text, amount numeric)
language sql stable security definer set search_path to '' as $f$
  select case when r.meta = 'Документ.АвансовыйОтчет' then 'advance' else 'receipt' end, r.id, r.data->>'Номер', r.doc_at, (r.doc_at at time zone 'Europe/Kyiv')::date,
    app_private.onec_ref_name(case when r.meta = 'Документ.АвансовыйОтчет' then coalesce(nullif(l.e->>'Контрагент', ''), r.data->>'ФизЛицо') else r.data->>'Контрагент' end),
    coalesce(nullif(btrim(l.e->>'Содержание'), ''), app_private.onec_ref_name(l.e->>'Номенклатура')), nullif(btrim(r.data->>'Комментарий'), ''),
    coalesce(nullif(l.e->>'Сумма', '')::numeric, 0) + case when r.data->>'СуммаВключаетНДС' = 'false' then coalesce(nullif(l.e->>'СуммаНДС', '')::numeric, 0) else 0 end
  from public.onec_raw r
  cross join lateral (values ('ТЧ.Услуги', 'Документ.ПоступлениеТоваровУслуг'), ('ТЧ.Товары', 'Документ.ПоступлениеТоваровУслуг'), ('ТЧ.Оборудование', 'Документ.ПоступлениеТоваровУслуг'),
    ('ТЧ.Прочее', 'Документ.АвансовыйОтчет'), ('ТЧ.Товары', 'Документ.АвансовыйОтчет')) k(tab, meta)
  cross join lateral jsonb_array_elements(case when jsonb_typeof(r.data->k.tab) = 'array' then r.data->k.tab else '[]'::jsonb end) l(e)
  where r.kind = 'doc' and r.meta in ('Документ.ПоступлениеТоваровУслуг', 'Документ.АвансовыйОтчет') and k.meta = r.meta and not r.removed
    and r.doc_at >= p_from::timestamp at time zone 'Europe/Kyiv' and r.data::text like '%' || p_dept || '%'
    and r.data->>'Проведен' = 'true' and coalesce(r.data->>'ПометкаУдаления', 'false') <> 'true'
    and coalesce(nullif(l.e->>'Подразделение', ''), r.data->>'Подразделение') = p_dept
    and coalesce(case when r.meta = 'Документ.АвансовыйОтчет' then nullif(l.e->>'Контрагент', '') else r.data->>'Контрагент' end, '') <> all (p_skip)
$f$;
revoke all on function app_private.dept_lines(text, date, text[]) from public, anon, authenticated;

-- {} — итоги всех выбранных подразделений; {id, month|day|who} — документы одного.
create or replace function app_private.dept_costs(p jsonb) returns json
language plpgsql stable security definer set search_path to '' as $f$
declare h app_private.dept_home; today date := (now() at time zone 'Europe/Kyiv')::date; cur text := to_char(today, 'YYYY-MM'); res jsonb := '[]'; x jsonb;
begin
  if not app_private.acc_view('acc.reports') or not (app_private.is_owner() or app_private.is_director()) or not app_private.co_all() then
    raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if p ? 'id' then
    select * into h from app_private.dept_home where id = (p->>'id')::smallint;
    if not found then return '[]'::json; end if;
    return coalesce((select json_agg(row_to_json(z) order by z.at desc, z.no) from (
      select l.src, l.id, l.no, l.at, l.d, l.who, string_agg(distinct l.what, '; ') what, max(l.note) note, sum(l.amount) amount from app_private.dept_lines(h.dept, h.since, h.skip) l
      where (nullif(p->>'month', '') is null or to_char(l.d, 'YYYY-MM') = p->>'month') and (nullif(p->>'day', '') is null or l.d = (p->>'day')::date) and (not p ? 'who' or l.who is not distinct from p->>'who')
      group by 1, 2, 3, 4, 5, 6 order by l.at desc limit 500) z), '[]'::json);
  end if;
  for h in select * from app_private.dept_home order by sort, id loop
    with l as materialized (select * from app_private.dept_lines(h.dept, h.since, h.skip)), last as (select max(d) d from l)
    select jsonb_build_object('id', h.id, 'title', h.title, 'since', h.since, 'main', h.main, 'month', cur,
      'sum', coalesce((select sum(amount) from l), 0), 'n', (select count(distinct id) from l),
      'last', (select jsonb_build_object('d', max(l.d), 'sum', sum(l.amount), 'n', count(distinct l.id)) from l join last on last.d = l.d having count(*) > 0),
      'mon', coalesce((select jsonb_agg(jsonb_build_object('mon', m, 'sum', s, 'n', n) order by m) from (select to_char(d, 'YYYY-MM') m, sum(amount) s, count(distinct id) n from l group by 1) g), '[]'),
      'who', coalesce((select jsonb_agg(jsonb_build_object('who', who, 'sum', s) order by s desc, who) from (select who, sum(amount) s from l group by 1) g), '[]')) into x;
    res := res || x;
  end loop;
  return res::json;
end $f$;
revoke all on function app_private.dept_costs(jsonb) from public, anon;
grant execute on function app_private.dept_costs(jsonb) to authenticated;

create or replace function public.dept_costs(p jsonb default '{}') returns json language sql stable set search_path to '' as $f$ select app_private.out_mask(app_private.dept_costs(p)::jsonb)::json $f$;
revoke all on function public.dept_costs(jsonb) from public, anon;
grant execute on function public.dept_costs(jsonb) to authenticated;
