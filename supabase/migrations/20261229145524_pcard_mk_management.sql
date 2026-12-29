-- MK is the unique management-accounting company; keep the personal-card journal owner-only.
-- A second placeholder with the same name fails closed. Dated 2026-12-29.
CREATE OR REPLACE FUNCTION app_private.pcard_refs(p_co uuid, p_dept text, p_item smallint)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_co is not null and not exists (select 1 from public.bank_companies c where c.id = p_co and (c.tax_id !~ '^0+$' OR (c.name = 'МК' AND c.tax_id ~ '^0+$' AND (select count(*) from public.bank_companies z where z.name = 'МК') = 1))) then raise exception using errcode = '22023', message = 'bad_company'; end if;
  if p_dept is not null and not exists (select 1 from public.onec_raw r where r.meta = 'Справочник.Подразделения' and r.meta || ':' || r.id = p_dept and not coalesce(r.removed, false)) then raise exception using errcode = '22023', message = 'bad_dept'; end if;
  if p_item is not null and not exists (select 1 from public.expense_items i where i.id = p_item and i.active) then raise exception using errcode = '22023', message = 'bad_item'; end if;
end $function$
;
CREATE OR REPLACE FUNCTION public.pcard_open(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare f date := nullif(p->>'from', '')::date; t date := nullif(p->>'to', '')::date;
begin
  if not app_private.is_owner() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  f := coalesce(f, date '2026-01-01'); t := coalesce(t, (now() at time zone 'Europe/Kyiv')::date);
  if t < f or t - f > 1100 then raise exception using errcode = '22023', message = 'bad_period'; end if;
  perform pg_advisory_xact_lock(hashtext('pcard'));
  perform app_private.pcard_relink(f, t);
  return jsonb_build_object(
    'salt', (select salt from app_private.pcard_state),
    'cards', (select coalesce(jsonb_agg(jsonb_build_object('ref', c.ref, 'name', c.name) order by c.name), '[]') from app_private.pcard_cards() c),
    'cos', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.name), '[]') from public.bank_companies c where (c.tax_id !~ '^0+$' OR (c.name = 'МК' AND c.tax_id ~ '^0+$' AND (select count(*) from public.bank_companies z where z.name = 'МК') = 1))),
    -- организация по умолчанию: ФОП самого владельца (вход → физлицо → тот же код); связи нет — пусто, ничего не угадывается
    'def_co', (select c.id from public.app_users u join public.persons h on h.id = u.person_id join public.bank_companies c on c.tax_id = h.tax_id and c.tax_id !~ '^0+$' where u.user_id = auth.uid() limit 1),
    'depts', (select coalesce(jsonb_agg(jsonb_build_object('id', r.meta || ':' || r.id, 'name', r.data->>'Наименование') order by r.data->>'Наименование'), '[]') from public.onec_raw r
               where r.meta = 'Справочник.Подразделения' and not coalesce(r.removed, false) and coalesce(r.data->>'ПометкаУдаления', 'false') <> 'true'),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name_ru) order by i.sort, i.id), '[]') from public.expense_items i where i.active),
    -- документы берутся с запасом в 3 дня: в один-эс оплату часто вносят другим днём
    'docs', (select coalesce(jsonb_agg(to_jsonb(d) order by d.day, d.no), '[]') from app_private.pcard_docs(f - 3, t + 3) d),
    'rules', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (select distinct on (lower(o.title)) o.title t, o.dept, o.item_id item from app_private.pcard_ops o
               where o.kind = 'expense' and o.title <> '' order by lower(o.title), o.at desc) x),
    'ops', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'key', o.key, 'card', o.card, 'at', o.at, 'dir', o.dir, 'kind', o.kind, 'amount', o.amount, 'part', o.part, 'title', o.title,
                'co', o.company_id, 'dept', o.dept, 'item', o.item_id, 'note', o.note, 'refund_of', o.refund_of, 'not_docs', o.not_docs, 'doc_auto', o.doc_auto,
                'doc', case when o.doc is null then null else jsonb_build_object('doc', o.doc, 'no', r.data->>'Номер', 'day', left(r.data->>'Дата', 10), 'amt', app_private.pcard_num(r.data->>'СуммаДокумента'),
                         'cp', app_private.onec_ref_name(r.data->>'Контрагент'), 'live', coalesce(app_private.pcard_live(r), false)) end) order by o.at desc, o.id desc), '[]')
              from app_private.pcard_ops o left join public.onec_raw r on r.meta = split_part(o.doc, ':', 1) and r.id = split_part(o.doc, ':', 2)
              where o.at >= f and o.at < t + 1));
end $function$
;
