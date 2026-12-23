-- Накладные путевого листа (план Дота, этап 1; Оля «Да, начинай» 23.12).
-- При старте смены лист запоминает накладные своего маршрута за день (реализации, перемещения, возвраты) — снимок.
-- Пока смена открыта, сайт сверяет с загрузкой один-эс: накладная пришла позже — «добавлена после выезда»,
-- изменилась — «изменена в один-эс» (снимок не переписывается, новое содержимое рядом), удалена — «убрана в один-эс».
-- После закрытия смены лист больше не меняется. Новые клиенты из поздних накладных добавляются в точки.
-- Водитель видит накладные и товары своего листа без сумм; остальные — по организациям и праву на реализации.

create table if not exists public.fleet_shift_docs (
  shift_id bigint not null references public.fleet_shifts(id),
  ref text not null,                 -- meta:id документа один-эс
  kind text not null,                -- sale / move / ret
  no text, doc_at timestamptz, org_1c text, org text, cp text, cp_1c text,
  sum_doc numeric,
  rows jsonb not null default '[]',  -- снимок строк (товар, к-во, места, вес, сумма)
  hash text,
  at_start boolean not null default false,
  added_at timestamptz not null default now(),
  changed_at timestamptz, rows_now jsonb, sum_now numeric, hash_now text,
  gone_at timestamptz,
  primary key (shift_id, ref));
alter table public.fleet_shift_docs enable row level security;
revoke all on public.fleet_shift_docs from public, anon, authenticated;
drop trigger if exists no_delete on public.fleet_shift_docs;
create trigger no_delete before delete on public.fleet_shift_docs for each row execute function app_private.no_delete();
drop trigger if exists director_ro on public.fleet_shift_docs;
create trigger director_ro before insert or delete or update or truncate on public.fleet_shift_docs for each statement execute function app_private.director_ro();

create or replace function app_private.fleet_shift_docs_sync(p_shift bigint, p_force boolean default false, p_start boolean default false) returns void
  language plpgsql security definer set search_path to '' as $f$
declare s public.fleet_shifts; r public.fleet_routes; d0 timestamptz; pack jsonb; mx int;
begin
  select * into s from public.fleet_shifts where id = p_shift;
  if s.id is null or (s.status <> 'open' and not p_force) then return; end if;
  select * into r from public.fleet_routes where id = s.route_id;
  if r.code_1c is null then return; end if;
  d0 := s.day::timestamp at time zone 'Europe/Kyiv';
  create temp table if not exists _fsd (ref text primary key, kind text, data jsonb, doc_at timestamptz, hash text) on commit drop;
  truncate _fsd;
  insert into _fsd
  select o.meta || ':' || o.id,
         case o.meta when 'Документ.РеализацияТоваровУслуг' then 'sale' when 'Документ.ПеремещениеТоваров' then 'move' else 'ret' end,
         o.data, o.doc_at, md5(coalesce(o.data->>'ТЧ.Товары', '') || '|' || coalesce(o.data->>'СуммаДокумента', '') || '|' || coalesce(o.data->>'Проведен', ''))
    from public.onec_raw o
   where o.meta in ('Документ.РеализацияТоваровУслуг', 'Документ.ПеремещениеТоваров', 'Документ.ВозвратТоваровОтПокупателя')
     and o.kind = 'doc' and o.doc_at >= d0 and o.doc_at < d0 + interval '1 day' and not o.removed
     and coalesce(o.data->>'ПометкаУдаления', 'false') <> 'true'
     and split_part(coalesce(app_private.onec_ref(o.data->>'PRO1C_Регион'), app_private.onec_ref(o.data->>'Регион')), ':', 2) = r.code_1c;
  if exists (select 1 from _fsd f left join public.fleet_shift_docs x on x.shift_id = s.id and x.ref = f.ref
              where x.ref is null or coalesce(x.hash_now, x.hash) <> f.hash) then
    pack := app_private.fleet_pack_map();
  end if;
  -- новые
  insert into public.fleet_shift_docs (shift_id, ref, kind, no, doc_at, org_1c, org, cp, cp_1c, sum_doc, rows, hash, at_start)
  select s.id, f.ref, f.kind, f.data->>'Номер', f.doc_at, split_part(f.data->>'Организация', ':', 2), app_private.onec_name(f.data->>'Организация'),
         case when f.kind = 'move' then app_private.onec_name(f.data->>'СкладПолучатель') else app_private.onec_name(f.data->>'Контрагент') end,
         case when f.kind = 'move' then null else split_part(f.data->>'Контрагент', ':', 2) end,
         case when f.kind <> 'move' then (f.data->>'СуммаДокумента')::numeric end,
         app_private.fleet_load_rows(f.data, pack), f.hash, p_start
    from _fsd f where not exists (select 1 from public.fleet_shift_docs x where x.shift_id = s.id and x.ref = f.ref);
  -- изменённые: снимок не трогаем, новое содержимое рядом
  update public.fleet_shift_docs x set changed_at = now(), hash_now = f.hash, rows_now = app_private.fleet_load_rows(f.data, pack),
         sum_now = case when f.kind <> 'move' then (f.data->>'СуммаДокумента')::numeric end, gone_at = null
    from _fsd f where x.shift_id = s.id and x.ref = f.ref and coalesce(x.hash_now, x.hash) <> f.hash;
  update public.fleet_shift_docs x set gone_at = null from _fsd f where x.shift_id = s.id and x.ref = f.ref and x.gone_at is not null and coalesce(x.hash_now, x.hash) = f.hash;
  -- убранные в один-эс (удалены или помечены на удаление)
  update public.fleet_shift_docs x set gone_at = now()
   where x.shift_id = s.id and x.gone_at is null and not exists (select 1 from _fsd f where f.ref = x.ref);
  -- клиенты поздних накладных — в точки листа
  if not p_start then
    select coalesce(max(sort), 0) into mx from public.fleet_shift_stops where shift_id = s.id;
    insert into public.fleet_shift_stops (shift_id, counterparty_id, sort, planned)
    select s.id, pt.counterparty_id, mx + row_number() over (order by min(x.doc_at)), sum(x.sum_doc)
      from public.fleet_shift_docs x join public.onec_partners pt on pt.code_1c = x.cp_1c and pt.counterparty_id is not null
     where x.shift_id = s.id and x.kind = 'sale' and not x.at_start and x.gone_at is null
       and not exists (select 1 from public.fleet_shift_stops y where y.shift_id = s.id and y.counterparty_id = pt.counterparty_id)
     group by pt.counterparty_id;
  end if;
end $f$;
revoke all on function app_private.fleet_shift_docs_sync(bigint, boolean, boolean) from public, anon, authenticated;

-- последняя сверка перед закрытием смены, потом лист не меняется
create or replace function app_private.fleet_shift_docs_close() returns trigger
  language plpgsql security definer set search_path to '' as $f$
begin
  if old.status = 'open' and new.status <> 'open' then perform app_private.fleet_shift_docs_sync(new.id, true); end if;
  return new;
end $f$;
revoke all on function app_private.fleet_shift_docs_close() from public, anon, authenticated;
drop trigger if exists fleet_docs_close on public.fleet_shifts;
create trigger fleet_docs_close before update of status on public.fleet_shifts for each row execute function app_private.fleet_shift_docs_close();

-- накладные листа для показа: водителю своего листа без сумм; остальным — свои организации, суммы при праве на реализации
create or replace function app_private.fleet_shift_docs_json(p_shift bigint) returns jsonb
  language sql stable security definer set search_path to '' as $f$
  with w as (select coalesce(s.driver_id = app_private.fleet_me(), false) drv, app_private.acc_view('doc.sale') sale from public.fleet_shifts s where s.id = p_shift)
  select coalesce(jsonb_agg(jsonb_build_object('ref', x.ref, 'kind', x.kind, 'no', x.no, 'at', x.doc_at, 'org', x.org, 'org_1c', x.org_1c, 'cp', x.cp,
      'at_start', x.at_start, 'added_at', x.added_at, 'changed_at', x.changed_at, 'gone_at', x.gone_at,
      'sum_doc', case when not w.drv and w.sale then x.sum_doc end, 'sum_now', case when not w.drv and w.sale then x.sum_now end,
      'sum_mode', case when x.kind = 'move' then 'none' when not w.drv and w.sale then 'ok' else 'hidden' end,
      'rows', case when not w.drv and w.sale then x.rows else (select coalesce(jsonb_agg(e - 'sum'), '[]') from jsonb_array_elements(x.rows) e) end,
      'rows_now', case when x.rows_now is null then null when not w.drv and w.sale then x.rows_now else (select coalesce(jsonb_agg(e - 'sum'), '[]') from jsonb_array_elements(x.rows_now) e) end)
    order by x.kind desc, x.doc_at), '[]')
  from public.fleet_shift_docs x, w
  where x.shift_id = p_shift and (w.drv or app_private.co_ok_1c(x.org_1c))
$f$;
revoke all on function app_private.fleet_shift_docs_json(bigint) from public, anon, authenticated;

-- путевой лист отдаёт свои накладные; старт смены и экран водителя сверяют накладные с один-эс
do $$
declare d text;
begin
  d := pg_get_functiondef('app_private.fleet_shift_json(bigint)'::regprocedure);
  if position('fleet_shift_docs_json' in d) = 0 then
    d := replace(d, '''balance'', app_private.fleet_balance(s.driver_id))', '''balance'', app_private.fleet_balance(s.driver_id), ''load'', app_private.fleet_shift_docs_json(s.id))');
    if position('fleet_shift_docs_json' in d) = 0 then raise exception 'fleet_shift_json: anchor not found'; end if;
    execute d;
  end if;
  d := pg_get_functiondef('app_private.fleet_shift_start__raw(jsonb)'::regprocedure);
  if position('fleet_shift_docs_sync' in d) = 0 then
    d := replace(d, '  perform app_private.fleet_pay_trip(sid);', '  perform app_private.fleet_shift_docs_sync(sid, false, true);' || chr(10) || '  perform app_private.fleet_pay_trip(sid);');
    if position('fleet_shift_docs_sync' in d) = 0 then raise exception 'fleet_shift_start__raw: anchor not found'; end if;
    execute d;
  end if;
  d := pg_get_functiondef('app_private.fleet_my_day__raw()'::regprocedure);
  if position('fleet_shift_docs_sync' in d) = 0 then
    d := replace(d, '  select id into sh from public.fleet_shifts where driver_id = me and status = ''open'';',
                    '  select id into sh from public.fleet_shifts where driver_id = me and status = ''open'';' || chr(10) || '  if sh is not null then perform app_private.fleet_shift_docs_sync(sh); end if;');
    if position('fleet_shift_docs_sync' in d) = 0 then raise exception 'fleet_my_day__raw: anchor not found'; end if;
    execute d;
  end if;
end $$;
