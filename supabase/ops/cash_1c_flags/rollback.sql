-- Откат 20261231_cash_1c_flags.sql. Повторять можно.
begin;
do $do$
declare e record; d text; n int;
begin
  if to_regprocedure('app_private.cash_1c_person(public.cash_ops)') is null then return; end if;
  for e in select * from (values
    (1, 'app_private.cash_1c_twins(bigint)', $a$coalesce('Справочник.ФизическиеЛица:' || app_private.cash_1c_person(o), r.data->>'Контрагент'))$a$, $b$'Справочник.ФизическиеЛица:' || (select m.dst from app_private.cash_1c_map m where m.kind = 'person' and m.src = app_private.cash_1c_person_key(o)))$b$),
    (2, 'app_private.cash_1c_point_doc(bigint, jsonb)', $a$'vn_sklad', (select v from sk), 'vn_text', o.purpose,
          'bux', (select app_private.cash_1c_bux(o.desk_id, 'supplier', 'Документ.РасходныйКассовыйОрдер', r.data) from kn join public.onec_raw r on r.meta = 'Документ.РасходныйКассовыйОрдер' and r.id = kn.rko), 'vn_bux', (select app_private.cash_1c_vn_bux(o.desk_id, c.vn) from c)))$a$, $b$'vn_sklad', (select v from sk), 'vn_text', o.purpose))$b$),
    (3, 'app_private.cash_1c_doc(bigint)', $a$  if v is null and k.who = 'contract' and app_private.cash_1c_dept_mixed(o) then return jsonb_build_object('err', 'dept'); end if;
  f := f || jsonb_strip_nulls(jsonb_build_object('bux', app_private.cash_1c_bux(o.desk_id, o.kind, k.meta, smp.data), 'cp', w, 'name'$a$, $b$  f := f || jsonb_strip_nulls(jsonb_build_object('cp', w, 'name'$b$),
    (4, 'app_private.cash_1c_doc(bigint)', $a$    v := app_private.cash_1c_person(o);$a$, $b$    v := coalesce((select m.dst from app_private.cash_1c_map m where m.kind = 'person' and m.src = app_private.cash_1c_person_key(o)),
      (select min(p.code_1c) from public.onec_persons p join public.counterparties c on c.person_id = p.person_id where c.id = o.counterparty_id and not p.deleted and not p.is_group having count(*) = 1));$b$)
  ) v(i, fn, a, b) order by i loop
    d := pg_get_functiondef(e.fn::regprocedure); continue when position(e.a in d) = 0;
    n := (length(d) - length(replace(d, e.a, ''))) / length(e.a);
    if n <> 1 then raise exception '%: место для отката найдено % раз', e.fn, n; end if;
    execute replace(d, e.a, e.b);
  end loop;
end $do$;
drop function if exists app_private.cash_1c_bux(uuid, text, text, jsonb), app_private.cash_1c_vn_bux(uuid, text), app_private.cash_1c_person(public.cash_ops), app_private.cash_1c_dept_mixed(public.cash_ops);
commit;
