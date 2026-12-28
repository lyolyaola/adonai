-- «Аудит бухгалтерии → Бухгалтеры и решения»: каждый видит только своё. Проверка Дота за 27.12.2026, пункт 5.
-- Было: любой с просмотром бухгалтерии или журнала банка получал список всех бухгалтеров, все организации и настройки почты,
-- а сам просмотр запускал запись вопросов; письмо любого бухгалтера можно было открыть предпросмотром.
-- Стало: всё это у владельца и у того, кто меняет пользователей; остальным свои организации, своя строка, свои вопросы, своё письмо.
-- Права людей и права на вызов не меняются. Откат: supabase/ops/buh_team_scope/rollback.sql
begin;
insert into app_private.fn_snapshot(tag, fn, def)
select 'buh_team_scope_20261228', p.oid::regprocedure, pg_get_functiondef(p.oid) from pg_proc p
 where p.oid in ('public.buh_audit_team_get(jsonb)'::regprocedure, 'public.buh_audit_mail_preview(jsonb)'::regprocedure)
   and not exists (select 1 from app_private.fn_snapshot where tag = 'buh_team_scope_20261228')
on conflict (tag, fn) do nothing;

do $mig$
declare
  r record; d text; was text; k integer;
begin
  for r in select * from (values
    (1, 'public.buh_audit_team_get(jsonb)', $a$  perform app_private.buh_audit_issues_sync(v_month);$a$,
        $b$  if v_can_manage then perform app_private.buh_audit_issues_sync(v_month); end if;$b$),
    (2, 'public.buh_audit_team_get(jsonb)', $a$  from app_private.digest_settings s where s.id = 1;$a$,
        $b$  from app_private.digest_settings s where s.id = 1 and v_can_manage;$b$),
    (3, 'public.buh_audit_team_get(jsonb)', $a$  left join auth.users au on lower(au.email) = lower(a.email);$a$,
        $b$  left join auth.users au on lower(au.email) = lower(a.email)
  where v_can_manage or lower(a.email) = v_my_email;$b$),
    (4, 'public.buh_audit_team_get(jsonb)', $a$ or app_private.acc_edit('acc.rules'));$a$,
        $b$ or (app_private.acc_edit('acc.rules') and app_private.co_ok(i.company_id)));$b$),
    (5, 'public.buh_audit_team_get(jsonb)', $a$  where c.tax_id <> '00000000';$a$,
        $b$  where c.tax_id <> '00000000' and (v_can_manage or app_private.co_ok(c.id));$b$),
    (6, 'public.buh_audit_mail_preview(jsonb)', $a$  return coalesce(app_private.buh_audit_mail_build(v_email)$a$,
        $b$  if not (app_private.is_owner() or (app_private.acc_edit('sys.users') and not app_private.is_director()))
     and not exists (select 1 from public.app_users u where u.user_id = auth.uid() and lower(btrim(u.email)) = v_email) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  return coalesce(app_private.buh_audit_mail_build(v_email)$b$)
  ) x(n, f, a, b) order by n loop
    d := pg_get_functiondef(r.f::regprocedure);
    continue when position(r.b in d) > 0;      -- уже стоит: повторный запуск ничего не меняет
    k := (length(d) - length(replace(d, r.a, ''))) / length(r.a);
    if k <> 1 then raise exception 'buh_team_scope: место % найдено % раз, нужно ровно одно', r.n, k; end if;
    execute replace(d, r.a, r.b);
  end loop;
end $mig$;
notify pgrst, 'reload schema';
commit;
