-- Касса одной версией (Оля, 25.12.2026: «Давай закончим нашу кассу… Это она в приоритете»). Стыки между доработками, сделанными по отдельности:
-- отборы, расшифровка по накладным, отправка в один-эс и статья из договора. Новых возможностей нет.
-- Ставится последней: visibility_fix, cash_fast, journal_filters, cash_to_1c, cash_split, cash_z_contract_fields. Откат: supabase/ops/cash_join/rollback.sql
begin;
do $$ begin
  if to_regprocedure('app_private.cash_contract_info(text)') is null or to_regprocedure('app_private.cash_split_apply(bigint,jsonb)') is null or to_regprocedure('app_private.cash_jr_row(bigint,boolean,boolean)') is null then
    raise exception 'сначала cash_fast, journal_filters, cash_to_1c, cash_split и cash_z_contract_fields'; end if; end $$;

-- человек правит ордер, но прежнее назначение ему показано не целиком: чего он не видел, того правкой и не меняет.
--   нет права на комментарии и поле пришло пустым — остаётся прежнее; номер счёта показан как «UA…4567» — на это место возвращается настоящий номер,
--   даже если человек поправил слова рядом (Gemini, 25.12.2026) или поменял метки местами (Дот, 26.12.2026). Стёр или переписал сам кусок с номером — значит так и хотел
create or replace function app_private.cash_pur_text(p_op bigint, p_new text) returns text language plpgsql stable security definer set search_path to '' as $f$
declare
  tre constant text := '[A-Z]{0,2}…[0-9]{4}';
  o text; m text; r text := p_new; outp text := ''; gaps text[]; tk text[]; pcs text[] := '{}'; pos int; i int; e int; q int; pc text; g text[];
begin
  select c.purpose into o from public.cash_ops c where c.id = p_op;
  if coalesce(o, '') = '' then return p_new; end if;
  if not app_private.acc_view('data.free_text') then return case when btrim(coalesce(p_new, '')) = '' then o else p_new end; end if;
  if app_private.see_iban() or btrim(coalesce(p_new, '')) = '' then return p_new; end if;
  m := app_private.mask_acc_text(o);
  if m = o then return p_new; end if;
  if btrim(p_new) = btrim(m) then return o; end if;
  gaps := regexp_split_to_array(m, tre);
  select array_agg(y.x[1] order by y.o) into tk from regexp_matches(m, '(' || tre || ')', 'g') with ordinality y(x, o);
  pos := length(gaps[1]) + 1;
  for i in 1 .. coalesce(array_length(tk, 1), 0) loop
    -- какой кусок прежнего текста спрятан за этой меткой: самый короткий, который даёт ту же метку и за которым идёт тот же текст
    pc := null;
    for e in pos .. length(o) loop
      if app_private.mask_acc_text(substr(o, pos, e - pos + 1)) = tk[i]
         and gaps[i + 1] = (case when i = array_length(tk, 1) then substr(o, e + 1) else substr(o, e + 1, length(gaps[i + 1])) end) then
        pc := substr(o, pos, e - pos + 1); exit; end if;
    end loop;
    if pc is null then raise exception using errcode = '22023', message = 'pur_acc_same'; end if;
    pcs := pcs || pc; pos := pos + length(pc) + length(gaps[i + 1]);
  end loop;
  -- каждую метку нового текста меняем на её номер, где бы она теперь ни стояла. Не угадываем:
  -- под одной меткой два разных номера или такой метки раньше не было — ордер не сохраняется, пусть номер впишут целиком
  loop
    pc := substring(r from tre); exit when pc is null; q := position(pc in r);
    select array_agg(z.p order by z.n) into g from (select distinct on (upper(regexp_replace(x.p, '[^0-9A-Za-z…]', '', 'g'))) x.p, x.n from unnest(pcs, tk) with ordinality x(p, t, n)
      where x.t = pc order by upper(regexp_replace(x.p, '[^0-9A-Za-z…]', '', 'g')), x.n) z;
    if coalesce(array_length(g, 1), 0) = 0 then raise exception using errcode = '22023', message = 'pur_acc_new'; end if;
    if array_length(g, 1) > 1 then raise exception using errcode = '22023', message = 'pur_acc_same'; end if;
    outp := outp || left(r, q - 1) || g[1]; r := substr(r, q + length(pc));
  end loop;
  return outp || r;
end $f$;
revoke all on function app_private.cash_pur_text(bigint, text) from public, anon, authenticated;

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
    ('app_private.cash_op_save_ho(jsonb)', $a$  v_id := app_private.cash_op_save(p);$a$, $b$  if v_id is not null then p := p || jsonb_build_object('purpose', app_private.cash_pur_text(v_id, p->>'purpose')); end if;
  v_id := app_private.cash_op_save(p);$b$),
    ('app_private.cash_transfer_save(jsonb)', $a$    update public.cash_ops set desk_id = v_from, op_at$a$, $b$    v_pur := app_private.cash_pur_text(v_id, v_pur);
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
