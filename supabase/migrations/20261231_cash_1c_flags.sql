-- Перед пробой одного ордера в один-эс (Оля, 24.12.2026: «Когда мы доработаем, все будет четко, тогда начнем»). Отправку не включает.
-- Проверка правил на прошлых ордерах показала, что образец не всегда даёт правильные признаки:
-- 1) учёт (Бух и Упр или только Упр). Его определяют касса и вид ордера, а не договор: по договору, который давно не платили или платили из другой кассы,
--    образец даёт старый признак. Теперь сайт называет признак сам: bux = 1 или 0, у документа услуг расхода точки — vn_bux.
-- 2) подразделение. У договора «на всё» оно каждый раз своё, а образец подставлял прошлое. Если у договора подразделения разные, а человек своё не выбрал —
--    ордер не уходит и просит выбрать.
-- 3) подотчётное лицо. Соответствие заводится само по прошлым выдачам на это имя, показывать «кто это» не нужно. Двойники ищем уже по нему.
-- Ставится после 20261230_cash_z_point_1c. Откат: supabase/ops/cash_1c_flags/rollback.sql
begin;
do $$ begin if to_regprocedure('app_private.cash_1c_point_doc(bigint,jsonb)') is null then raise exception 'сначала 20261230_cash_z_point_1c'; end if; end $$;

-- «1» — и Бух, и Упр; «0» — только Упр; null — у таких документов признака нет.
create or replace function app_private.cash_1c_bux(p_desk uuid, p_kind text, p_meta text, p_smp jsonb) returns text language sql stable security definer set search_path to '' as $f$
  with l as (select (r.data->>'ОтражатьВБухгалтерскомУчете')::boolean b from (select coalesce(q.onec_id, z.uid) rid, q.op_at from public.cash_ops q left join app_private.cash_1c z on z.op_id = q.id and z.acked > 0
      where q.desk_id = p_desk and q.kind = p_kind and q.cancelled_at is null and (q.onec_id is not null or z.op_id is not null) order by q.op_at desc limit 30) q
      join public.onec_raw r on r.meta = p_meta and r.id = q.rid and not r.removed and r.data ? 'ОтражатьВБухгалтерскомУчете'),
    s as (select count(*) n, count(*) filter (where b) y from l),
    m as (select (p_smp->>'ОтражатьВБухгалтерскомУчете')::boolean b, coalesce(p_smp->>'Касса' = app_private.cash_1c_kassa(p_desk), false) own)
  -- касса давно делает одинаково — так и надо; иначе как у этого договора в этой кассе; договор из другой кассы — как в этой кассе чаще
  select case when m.b is null then null when s.n >= 20 and s.y in (0, s.n) then (s.y > 0)::int when m.own or s.n < 5 then m.b::int else (s.y * 2 > s.n)::int end::text from s, m $f$;

-- Документ услуг расхода точки: у Миргорода он только Упр, хотя сам РКО и Бух, и Упр
create or replace function app_private.cash_1c_vn_bux(p_desk uuid, p_vn text) returns text language sql stable security definer set search_path to '' as $f$
  with l as (select (r.data->>'ОтражатьВБухгалтерскомУчете')::boolean b from (select c.vn, max(c.op_at) at from app_private.cash_1c_cost c where c.kassa = app_private.cash_1c_kassa(p_desk) group by c.vn order by 2 desc limit 30) q
      join public.onec_raw r on r.meta = 'Документ.ПоступлениеТоваровУслугВНТТ' and r.id = q.vn and r.data ? 'ОтражатьВБухгалтерскомУчете')
  select case when (select count(*) from l) >= 5 then (select (count(*) filter (where b) * 2 > count(*))::int from l)
    else (select (r.data->>'ОтражатьВБухгалтерскомУчете')::boolean::int from public.onec_raw r where r.meta = 'Документ.ПоступлениеТоваровУслугВНТТ' and r.id = p_vn) end::text $f$;

-- Кто это в один-эс: показал человек; связан с физлицом; иначе на это имя всегда выдавали одному и тому же человеку
create or replace function app_private.cash_1c_person(o public.cash_ops) returns text language sql stable security definer set search_path to '' as $f$
  select coalesce((select m.dst from app_private.cash_1c_map m where m.kind = 'person' and m.src = app_private.cash_1c_person_key(o)),
    (select min(p.code_1c) from public.onec_persons p join public.counterparties c on c.person_id = p.person_id where c.id = o.counterparty_id and not p.deleted and not p.is_group having count(*) = 1),
    (select split_part(min(r.data->>'Контрагент'), ':', 2) from public.cash_ops q join public.onec_raw r on r.id = q.onec_id and r.kind = 'doc' and r.data->>'Контрагент' like 'Справочник.ФизическиеЛица:%'
      where q.kind in ('accountable', 'accountable_return') and q.cancelled_at is null and q.op_at > o.op_at - interval '400 days' and app_private.cash_1c_words(q.counterparty_name) = app_private.cash_1c_words(o.counterparty_name)
        and app_private.cash_1c_words(o.counterparty_name) <> '' having count(distinct r.data->>'Контрагент') = 1)) $f$;

-- В последних десяти ордерах этого договора подразделения разные: угадывать нельзя
create or replace function app_private.cash_1c_dept_mixed(o public.cash_ops) returns boolean language sql stable security definer set search_path to '' as $f$
  select count(distinct coalesce(q.dep, '')) > 1 from (select r.data->>'Подразделение' dep from public.cash_ops q left join app_private.cash_1c z on z.op_id = q.id and z.acked > 0
      join public.onec_raw r on r.id = coalesce(q.onec_id, z.uid) and r.meta = (select k.meta from app_private.cash_1c_kind(o.kind) k) and not r.removed
    where q.counterparty_id = o.counterparty_id and coalesce(q.contract_1c, q.onec->'pays'->0->>'contract') = o.contract_1c and q.kind = o.kind and q.id <> o.id and q.cancelled_at is null order by q.op_at desc limit 10) q $f$;
revoke all on function app_private.cash_1c_bux(uuid, text, text, jsonb), app_private.cash_1c_vn_bux(uuid, text), app_private.cash_1c_person(public.cash_ops), app_private.cash_1c_dept_mixed(public.cash_ops) from public, anon, authenticated;

do $do$
declare e record; d text; n int;
begin
  for e in select * from (values
    ('app_private.cash_1c_doc(bigint)', $a$    v := coalesce((select m.dst from app_private.cash_1c_map m where m.kind = 'person' and m.src = app_private.cash_1c_person_key(o)),
      (select min(p.code_1c) from public.onec_persons p join public.counterparties c on c.person_id = p.person_id where c.id = o.counterparty_id and not p.deleted and not p.is_group having count(*) = 1));$a$,
      $b$    v := app_private.cash_1c_person(o);$b$),
    ('app_private.cash_1c_doc(bigint)', $a$  f := f || jsonb_strip_nulls(jsonb_build_object('cp', w, 'name'$a$, $b$  if v is null and k.who = 'contract' and app_private.cash_1c_dept_mixed(o) then return jsonb_build_object('err', 'dept'); end if;
  f := f || jsonb_strip_nulls(jsonb_build_object('bux', app_private.cash_1c_bux(o.desk_id, o.kind, k.meta, smp.data), 'cp', w, 'name'$b$),
    ('app_private.cash_1c_point_doc(bigint, jsonb)', $a$'vn_sklad', (select v from sk), 'vn_text', o.purpose))$a$, $b$'vn_sklad', (select v from sk), 'vn_text', o.purpose,
          'bux', (select app_private.cash_1c_bux(o.desk_id, 'supplier', 'Документ.РасходныйКассовыйОрдер', r.data) from kn join public.onec_raw r on r.meta = 'Документ.РасходныйКассовыйОрдер' and r.id = kn.rko), 'vn_bux', (select app_private.cash_1c_vn_bux(o.desk_id, c.vn) from c)))$b$),
    ('app_private.cash_1c_twins(bigint)', $a$'Справочник.ФизическиеЛица:' || (select m.dst from app_private.cash_1c_map m where m.kind = 'person' and m.src = app_private.cash_1c_person_key(o)))$a$, $b$coalesce('Справочник.ФизическиеЛица:' || app_private.cash_1c_person(o), r.data->>'Контрагент'))$b$)
  ) v(fn, a, b) loop
    d := pg_get_functiondef(e.fn::regprocedure); continue when position(e.b in d) > 0;
    n := (length(d) - length(replace(d, e.a, ''))) / length(e.a);
    if n <> 1 then raise exception '%: место для правки найдено % раз: %', e.fn, n, left(e.a, 70); end if;
    execute replace(d, e.a, e.b);
  end loop;
end $do$;
commit;
