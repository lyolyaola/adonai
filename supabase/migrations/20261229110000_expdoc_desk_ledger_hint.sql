-- EXPDOC-002: Добавляем в expense_doc_refs() подсказку ledger_mode ('1c' | 'adonai') для каждой кассы,
-- чтобы пользователь в форме «Универсального расхода» сразу видел, ведётся ли касса сейчас в 1С или в Адонае.
begin;

create or replace function public.expense_doc_refs() returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare
  v_today date := (now() at time zone 'Europe/Kyiv')::date;
begin
  perform app_private.sec_gate();
  if not app_private.expdoc_can_view() then raise exception 'not_allowed' using errcode = '42501'; end if;

  return jsonb_build_object(
    'can_edit', app_private.expdoc_can_edit(),
    'desks', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id,
        'name', name,
        'ledger_mode', app_private.desk_ledger(id, v_today)
      ) order by name)
      from public.cash_desks
      where active and app_private.desk_ok(id)
    ), '[]'::jsonb),
    'orgs', coalesce((select jsonb_agg(n order by n) from (select distinct btrim(data ->> 'Наименование') as n from public.onec_raw where kind = 'cat' and not removed and meta = 'Справочник.Организации' and nullif(btrim(data ->> 'Наименование'), '') is not null) q), '[]'::jsonb),
    'depts', coalesce((select jsonb_agg(n order by n) from (select distinct btrim(data ->> 'Наименование') as n from public.onec_raw where kind = 'cat' and not removed and meta = 'Справочник.Подразделения' and nullif(btrim(data ->> 'Наименование'), '') is not null) q), '[]'::jsonb),
    'cost_items', coalesce((select jsonb_agg(n order by n) from (select distinct btrim(data ->> 'Наименование') as n from public.onec_raw where kind = 'cat' and not removed and meta = 'Справочник.СтатьиЗатрат' and nullif(btrim(data ->> 'Наименование'), '') is not null) q), '[]'::jsonb),
    'nom_groups', coalesce((select jsonb_agg(n order by n) from (select distinct btrim(data ->> 'Наименование') as n from public.onec_raw where kind = 'cat' and not removed and meta = 'Справочник.НоменклатурныеГруппы' and nullif(btrim(data ->> 'Наименование'), '') is not null) q), '[]'::jsonb),
    'projects', coalesce((select jsonb_agg(n order by n) from (select distinct btrim(data ->> 'Наименование') as n from public.onec_raw where kind = 'cat' and not removed and meta = 'Справочник.Проекты' and nullif(btrim(data ->> 'Наименование'), '') is not null) q), '[]'::jsonb),
    'warehouses', coalesce((select jsonb_agg(n order by n) from (select distinct btrim(data ->> 'Наименование') as n from public.onec_raw where kind = 'cat' and not removed and meta = 'Справочник.Склады' and nullif(btrim(data ->> 'Наименование'), '') is not null) q), '[]'::jsonb),
    'assets_1c', coalesce((select jsonb_agg(n order by n) from (select distinct btrim(data ->> 'Наименование') as n from public.onec_raw where kind = 'cat' and not removed and meta = 'Справочник.ОсновныеСредства' and nullif(btrim(data ->> 'Наименование'), '') is not null) q), '[]'::jsonb),
    'persons', coalesce((select jsonb_agg(n order by n) from (select distinct btrim(data ->> 'Наименование') as n from public.onec_raw where kind = 'cat' and not removed and meta = 'Справочник.ФизическиеЛица' and nullif(btrim(data ->> 'Наименование'), '') is not null) q), '[]'::jsonb),
    'routes', coalesce((select jsonb_agg(n order by n) from (select distinct btrim(name) as n from public.fleet_routes where nullif(btrim(name), '') is not null) q), '[]'::jsonb)
  );
end $$;

commit;
