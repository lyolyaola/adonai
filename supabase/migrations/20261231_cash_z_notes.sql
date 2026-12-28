-- «Комментарий» ордера из один-эс (Оля, 28.12.2026: «Пускай тут в комментарии выпадает все с 1С, все, что написано. И вид договора, и подотчетник он, или на что он взял, назначение»).
-- Только чтение: ордера, суммы и свой комментарий сайта не меняются, в один-эс ничего не пишется. Отдельная функция, чтобы не трогать журнал и черновики.
-- comment — комментарий самого ордера; what — на что взяли: из заявки, накладной или авансового отчёта, на которые ордер ссылается;
-- who — через кого, если это не сам контрагент; ct, ctk — договор и его вид; items — статьи; aim — назначение наличных. Чего в один-эс нет, того нет и здесь.
create or replace function app_private.cash_notes_fn(p jsonb) returns jsonb language plpgsql stable security definer set search_path to '' set jit to 'off' as $$
declare v_ids bigint[]; v_free boolean := app_private.acc_view('data.free_text'); v_iban boolean := app_private.see_iban(); v_adv text[];
begin
  if auth.uid() is null or not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if jsonb_typeof(p->'ops') is distinct from 'array' or jsonb_array_length(p->'ops') > 1000 then raise exception using errcode = '22023', message = 'bad_row'; end if;
  select coalesce(array_agg(distinct x::bigint), '{}') into v_ids from jsonb_array_elements_text(p->'ops') x where x ~ '^[0-9]{1,18}$';
  select coalesce(array_agg(c.onec_id), '{}') into v_adv from public.cash_ops c where c.id = any(v_ids) and c.kind = 'accountable' and c.onec_id is not null;
  return (with ok as materialized (select * from app_private.cash_ok_set()),
    o as materialized (select c.id, c.kind, c.onec_id, c.onec, coalesce(nullif(c.contract_1c, ''), nullif(c.onec->'pays'->0->>'contract', '')) ct, r.data,
          btrim(coalesce(r.data->>'Комментарий', '')) kom, coalesce(k.name, c.counterparty_name, '') cpnm, app_private.cash_note_key(coalesce(k.name, c.counterparty_name)) cpn, app_private.cash_note_key(c.onec->>'dept') dn
        from public.cash_ops c join lateral (select q.data from public.onec_raw q where q.id = split_part(c.onec_id, ':', 1) and q.meta in
            ('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер', 'Документ.ВыплатаЗарплатыВРознице', 'Документ.ВнутреннееПеремещениеНаличныхДенежныхСредств') limit 1) r on true
          left join public.counterparties k on k.id = c.counterparty_id
        where c.id = any(v_ids) and c.onec_id is not null and exists (select 1 from ok where ok.desk_id = c.desk_id and ok.company_id is not distinct from c.company_id)),
    -- документы, на которые ордер ссылается: основание и расшифровка. Приход в кассу и отгрузка покупателю про «на что взяли» не говорят
    ref as (select o.id, 1 n, o.data->>'ДокументОснование' d from o union select o.id, 2, e->>'doc' from o, jsonb_array_elements(case when jsonb_typeof(o.onec->'pays') = 'array' then o.onec->'pays' else '[]'::jsonb end) e),
    doc as (select ref.id, min(ref.n) n, t.t from ref join o on o.id = ref.id join public.onec_raw q on q.meta = split_part(ref.d, ':', 1) and q.id = split_part(ref.d, ':', 2) and not q.removed
          cross join lateral (values (q.data->>'Описание'), (q.data->>'Комментарий')) v(t) cross join lateral (select btrim(regexp_replace(coalesce(v.t, ''), '\s+', ' ', 'g')) t) t
        where (q.meta in ('Документ.ЗаявкаНаРасходованиеСредств', 'Документ.ПоступлениеТоваровУслуг', 'Документ.ПоступлениеТоваровУслугВНТТ', 'Документ.ЗаказПоставщику', 'Документ.ЗарплатаКВыплатеОрганизаций', 'Документ.АвансовыйОтчет')
            or q.meta = 'Документ.РасходныйКассовыйОрдер' and o.kind = 'accountable_return') group by ref.id, t.t),
    -- на что ушли взятые деньги: строки авансового отчёта, в котором стоит этот ордер. «99,9*50,05» — литры и цена, остаётся статья
    adv as (select o.id, 3 n, case when coalesce(x.note, '') !~ '[[:alpha:]]{2}' or app_private.cash_note_key(x.note) = app_private.cash_note_key(x.item) then coalesce(x.item, x.who)
            when x.item is null or position(app_private.cash_note_key(x.item) in app_private.cash_note_key(x.note)) = 1 then x.note else x.item || ': ' || x.note end t
          from o join (select l->>'op' op, a.data from app_private.onec_advances() a, jsonb_array_elements(a.links) l where cardinality(v_adv) > 0 and l->>'op' = any(v_adv)) a on a.op = o.onec_id and o.kind = 'accountable'
          cross join lateral (select btrim(e->>'item_name') item, btrim(e->>'note') note, btrim(e->>'who') who from jsonb_array_elements(app_private.onec_advance_lines(a.data)) e) x),
    w0 as (select z.id, min(z.n) n, min(left(z.t, 200)) t, app_private.cash_note_key(z.t) k from (select * from doc union all select * from adv) z where coalesce(z.t, '') ~ '[[:alpha:]]{2}' group by z.id, app_private.cash_note_key(z.t)),
    -- то же самое второй раз не пишем: ни повтор комментария, ни название точки или контрагента
    w as (select w0.id, jsonb_agg(case when v_iban then w0.t else app_private.mask_acc_text(w0.t) end order by w0.n, w0.k) j from w0 join o on o.id = w0.id
          where w0.k <> '' and position(w0.k in app_private.cash_note_key(o.kom)) = 0 and w0.k is distinct from o.cpn and w0.k is distinct from o.dn and position(w0.k in coalesce(o.cpn, '')) = 0 group by w0.id)
    select coalesce(jsonb_object_agg(o.id::text, jsonb_strip_nulls(jsonb_build_object(
        'comment', case when v_free and o.kom <> '' then case when v_iban then o.kom else app_private.mask_acc_text(o.kom) end end,
        'what', case when v_free then w.j end,
        -- взяли под отчёт, а на что — в один-эс не написано ни в ордере, ни в заявке, ни в отчёте
        'blank', case when v_free and o.kind = 'accountable' and o.kom = '' and w.j is null then true end,
        'who', (select o.onec->>'who' where not app_private.cash_note_same(o.onec->>'who', o.cpnm)),
        'ct', nullif(btrim(coalesce(c.name, '')), ''), 'ctk', nullif(btrim(coalesce(c.kind, '')), ''),
        'items', (select jsonb_agg(distinct i.t) from (select o.onec->>'item' t union select e->>'item' from jsonb_array_elements(case when jsonb_typeof(o.onec->'pays') = 'array' then o.onec->'pays' else '[]'::jsonb end) e) i where coalesce(i.t, '') <> ''),
        'dept', o.onec->>'dept',
        'aim', app_private.onec_ref_name(app_private.onec_ref(o.data->>'НазначениеДенежныхСредств'))))), '{}'::jsonb)
      from o left join w on w.id = o.id left join public.onec_contracts c on c.code_1c = o.ct);
end $$;
-- для сравнения «то же самое или нет»: только буквы и цифры
create or replace function app_private.cash_note_key(t text) returns text language sql immutable set search_path to '' as $$ select lower(regexp_replace(coalesce(t, ''), '[^[:alnum:]]+', '', 'g')) $$;
-- «Коровниченко А.Н.ФОП» и «ФОП Коровніченко Андрій» — одно лицо: общее слово от четырёх букв, без разницы между русским и украинским письмом
create or replace function app_private.cash_note_same(a text, b text) returns boolean language sql immutable set search_path to '' as $$
  select btrim(coalesce(a, '')) = '' or btrim(coalesce(b, '')) = '' or exists (select 1 from regexp_split_to_table(translate(lower(a), 'іїiыйєэёґ’''', 'иииииееег'), '[^[:alnum:]]+') x(w)
    where length(x.w) >= 4 and x.w !~ '^[0-9]+$' and x.w = any(regexp_split_to_array(translate(lower(b), 'іїiыйєэёґ’''', 'иииииееег'), '[^[:alnum:]]+'))) $$;
create or replace function public.cash_notes(p jsonb) returns jsonb language sql stable set search_path to '' as $$ select app_private.out_mask(app_private.cash_notes_fn(p)) $$;
do $$
declare f text;
begin
  foreach f in array array['app_private.cash_notes_fn(jsonb)', 'app_private.cash_note_key(text)', 'app_private.cash_note_same(text, text)', 'public.cash_notes(jsonb)'] loop
    execute format('revoke all on function %s from public, anon', f); execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
notify pgrst, 'reload schema';
