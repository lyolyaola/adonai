-- Откат 20261222_onec_deleted_partner_red.sql: функции возвращаются к тексту до подсветки (проверено: md5 prosrc совпадает с рабочей базой 22.12).
do $do$
declare s text; n text;
begin
  s := pg_get_functiondef('public.receipt_journal(jsonb)'::regprocedure);
  n := replace(s, $a$'cp', app_private.onec_cp_name(f.data->>'Контрагент'), 'cp_del', app_private.onec_cp_del(f.data->>'Контрагент'), $a$,
                  $a$'cp', app_private.onec_ref_name(f.data->>'Контрагент'), $a$);
  if n <> s then execute n; end if;
  s := pg_get_functiondef('public.receipt_doc(jsonb)'::regprocedure);
  n := replace(s, $a$'cp', app_private.onec_cp_name(d->>'Контрагент'), 'cp_del', app_private.onec_cp_del(d->>'Контрагент'), $a$,
                  $a$'cp', app_private.onec_ref_name(d->>'Контрагент'), $a$);
  if n <> s then execute n; end if;
  s := pg_get_functiondef('app_private.cash_journal(jsonb)'::regprocedure);
  n := replace(s, $a$          'cp_del', exists (select 1 from public.cash_ops o3 join public.onec_raw r3
             on r3.meta in ('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер') and r3.id = o3.onec_id
             where o3.id = r.id and o3.onec_id is not null and app_private.onec_cp_del(r3.data->>'Контрагент')),
$a$, '');
  if n <> s then execute n; end if;
end $do$;
drop function if exists app_private.onec_cp_del(text);
drop function if exists app_private.onec_cp_name(text);
