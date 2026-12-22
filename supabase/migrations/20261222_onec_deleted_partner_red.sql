-- Документы из один-эс на контрагента, который в один-эс помечен на удаление, подсвечиваются красным (Оля 22.12: «Да, подсвечивать»).
-- Правило: смотрим на того контрагента, на которого выписан САМ документ (ссылка «Контрагент» в документе один-эс).
--   Если эта карточка в один-эс помечена на удаление (public.onec_partners.deleted) — в ответе cp_del = true.
--   Если у фирмы есть и удалённая, и живая карточка, а документ выписан на живую — не подсвечиваем.
-- Где: журнал и форма «Поступление товаров и услуг» (и другие виды того же журнала: в НТТ, из переработки, реализация, возвраты),
--      журнал кассы и карточка ПКО/РКО из один-эс.
-- Название удалённого контрагента в журнале было пустым (обмен не берёт удалённые карточки в onec_raw) — теперь берётся из onec_partners.
-- Обмен не меняется: помеченные на удаление ДОКУМЕНТЫ он по-прежнему не берёт.

create or replace function app_private.onec_cp_del(v text)
returns boolean language sql stable security definer set search_path to '' as $$
  select coalesce(v like 'Справочник.Контрагенты:%' and exists (
    select 1 from public.onec_partners op where op.code_1c = split_part(v, ':', 2) and op.deleted), false)
$$;

create or replace function app_private.onec_cp_name(v text)
returns text language sql stable security definer set search_path to '' as $$
  select coalesce(app_private.onec_ref_name(v),
    case when v like 'Справочник.Контрагенты:%' then (select op.name from public.onec_partners op where op.code_1c = split_part(v, ':', 2)) end)
$$;

revoke all on function app_private.onec_cp_del(text) from public, anon, authenticated;
revoke all on function app_private.onec_cp_name(text) from public, anon, authenticated;

-- Повторный запуск безопасен: уже исправленная функция не меняется.
do $do$
declare s text; n text;
begin
  -- 1. Журнал поступлений и других документов один-эс
  s := pg_get_functiondef('public.receipt_journal(jsonb)'::regprocedure);
  n := replace(s, $a$'cp', app_private.onec_ref_name(f.data->>'Контрагент'), $a$,
                  $a$'cp', app_private.onec_cp_name(f.data->>'Контрагент'), 'cp_del', app_private.onec_cp_del(f.data->>'Контрагент'), $a$);
  if n = s and position('cp_del' in s) = 0 then raise exception 'receipt_journal patch did not apply'; end if;
  if n <> s then execute n; end if;

  -- 2. Форма документа
  s := pg_get_functiondef('public.receipt_doc(jsonb)'::regprocedure);
  n := replace(s, $a$'cp', app_private.onec_ref_name(d->>'Контрагент'), $a$,
                  $a$'cp', app_private.onec_cp_name(d->>'Контрагент'), 'cp_del', app_private.onec_cp_del(d->>'Контрагент'), $a$);
  if n = s and position('cp_del' in s) = 0 then raise exception 'receipt_doc patch did not apply'; end if;
  if n <> s then execute n; end if;

  -- 3. Журнал кассы: ПКО/РКО из один-эс (только для 500 показанных строк, по ключам cash_ops (id) и onec_raw (meta, id))
  s := pg_get_functiondef('app_private.cash_journal(jsonb)'::regprocedure);
  n := replace(s, $a$          'bank_card', app_private.cash_card(r.bank_osnd),
$a$, $a$          'bank_card', app_private.cash_card(r.bank_osnd),
          'cp_del', exists (select 1 from public.cash_ops o3 join public.onec_raw r3
             on r3.meta in ('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер') and r3.id = o3.onec_id
             where o3.id = r.id and o3.onec_id is not null and app_private.onec_cp_del(r3.data->>'Контрагент')),
$a$);
  if n = s and position('cp_del' in s) = 0 then raise exception 'cash_journal patch did not apply'; end if;
  if n <> s then execute n; end if;
end $do$;
