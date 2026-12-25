-- Откат 20261225_cash_join.sql: функции как были, данные не трогаются.
begin;
do $do$
declare e record; d text;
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
    if position(e.b in d) > 0 then execute replace(d, e.b, e.a); end if;
  end loop;
end $do$;
drop function if exists app_private.cash_pur_hidden(bigint, text);
commit;
