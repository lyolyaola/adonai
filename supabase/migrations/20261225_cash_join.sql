-- Касса одной версией (Оля, 25.12.2026: «Давай закончим нашу кассу… Это она в приоритете»). Стыки между доработками, сделанными по отдельности:
-- отборы, расшифровка по накладным, отправка в один-эс и статья из договора. Новых возможностей нет.
-- Ставится последней: visibility_fix, cash_fast, journal_filters, cash_to_1c, cash_split, cash_z_contract_fields. Откат: supabase/ops/cash_join/rollback.sql
begin;
do $$ begin
  if to_regprocedure('app_private.cash_contract_info(text)') is null or to_regprocedure('app_private.cash_split_apply(bigint,jsonb)') is null or to_regprocedure('app_private.cash_jr_row(bigint,boolean,boolean)') is null then
    raise exception 'сначала cash_fast, journal_filters, cash_to_1c, cash_split и cash_z_contract_fields'; end if; end $$;

-- человек правит ордер, но прежнее назначение ему не показано целиком: что он видел — то и прислал, значит сам текст не менял
create or replace function app_private.cash_pur_hidden(p_op bigint, p_new text) returns boolean language sql stable security definer set search_path to '' as $f$
  select coalesce((select coalesce(o.purpose, '') <> '' and case when not app_private.acc_view('data.free_text') then btrim(coalesce(p_new, '')) = ''
      when not app_private.see_iban() then p_new is distinct from o.purpose and btrim(coalesce(p_new, '')) = btrim(app_private.mask_acc_text(o.purpose)) else false end
    from public.cash_ops o where o.id = p_op), false) $f$;
revoke all on function app_private.cash_pur_hidden(bigint, text) from public, anon, authenticated;

-- Точечные правки: каждое место обязано найтись ровно один раз, иначе миграция останавливается целиком.
do $do$
declare e record; d text; n int;
begin
  for e in select * from (values
    -- статью ордера сменили — документ для один-эс новый (ордеров без своей статьи не касается)
    ('app_private.cash_1c_touch(bigint)', $a$o.cancelled_at is not null)::text || coalesce($a$, $b$o.cancelled_at is not null)::text || coalesce('|' || o.item_1c, '') || coalesce($b$),
    -- отбор «Статья»: статья из договора видна и в отборе, и в кассовой книге, а не только в строке журнала
    ('app_private.cash_jr_row(bigint,boolean,boolean)', $a$coalesce(o.onec->>'item', i.name_ru)$a$, $b$coalesce(o.onec->>'item', app_private.onec_ref_name(o.item_1c), i.name_ru)$b$),
    ('app_private.cash_op_match(bigint,jsonb)', $a$(coalesce(x.onec->>'item', (select i.name_ru$a$, $b$(coalesce(x.onec->>'item', app_private.onec_ref_name(x.item_1c), (select i.name_ru$b$),
    ('app_private.cash_flt_fn(jsonb)', $a$when 'item' then coalesce(w.onec->>'item', (select$a$, $b$when 'item' then coalesce(w.onec->>'item', app_private.onec_ref_name(w.item_1c), (select$b$),
    ('app_private.cash_item_names__raw(jsonb)', $a$      union all select o.onec->>'item' from public.cash_ops o where o.onec ? 'item'$a$, $b$      union all select app_private.onec_ref_name(z.item_1c) from (select distinct o.item_1c from public.cash_ops o where o.item_1c is not null) z
      union all select o.onec->>'item' from public.cash_ops o where o.onec ? 'item'$b$),
    -- Оля, 24.12.2026: «Контрагенты все доступны всем организациям». Справочник в подсказке кассы общий (как в форме ордера и в один-эс);
    -- получатели, вписанные от руки, люди и точки чужих касс по-прежнему закрыты, ордера и суммы — тоже
    ('app_private.cash_who(jsonb)', $a$where c.kind <> 'bank' and (v_all or c.id = any(v_cp)) and (v = ''$a$, $b$where c.kind <> 'bank' and (v = ''$b$),
    ('app_private.cash_who(jsonb)', $a$ and (v_all or c.id = any(v_cp) or exists (select 1 from public.counterparties cv where cv.parent_id = c.id and cv.id = any(v_cp))) and (v = ''$a$, $b$ and /* контрагенты общие */ (v = ''$b$),
    -- назначение, которое человеку не показали (нет права на комментарии) или показали со звёздочками вместо счёта, правкой не стирается
    ('app_private.cash_op_save_ho(jsonb)', $a$  v_id := app_private.cash_op_save(p);$a$, $b$  if v_id is not null and app_private.cash_pur_hidden(v_id, p->>'purpose') then p := p || jsonb_build_object('purpose', o.purpose); end if;
  v_id := app_private.cash_op_save(p);$b$),
    ('app_private.cash_transfer_save(jsonb)', $a$    update public.cash_ops set desk_id = v_from, op_at$a$, $b$    if app_private.cash_pur_hidden(v_id, v_pur) then v_pur := o.purpose; end if;
    update public.cash_ops set desk_id = v_from, op_at$b$)
  ) v(fn, a, b) loop
    d := pg_get_functiondef(e.fn::regprocedure);
    continue when position(e.b in d) > 0;
    n := (length(d) - length(replace(d, e.a, ''))) / length(e.a);
    if n <> 1 then raise exception '%: место для правки найдено % раз: %', e.fn, n, left(e.a, 60); end if;
    execute replace(d, e.a, e.b);
  end loop;
end $do$;
commit;
