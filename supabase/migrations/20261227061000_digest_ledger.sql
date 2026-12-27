-- Утренняя сводка: утренняя сверка считает организации с настоящими расхождениями, а не строки «организация × день».
-- Нарушенная последовательность проводок (одна кнопка «Восстановить») — отдельной строкой, иначе она одна даёт сотни «расхождений».
-- Откат: supabase/ops/digest/rollback.sql убирает сводку целиком.
do $$
declare f text := pg_get_functiondef('app_private.digest_data(uuid,date,timestamptz)'::regprocedure); a text; b text;
begin
  a := $q$select count(*)::int into n from app_private.ledger_checks l where l.run_at = t and (own or l.company = any (cos))
       and (l.diffs > 0 or l.missing > 0 or l.gaps > 0 or l.duplicates > 0 or l.unposted > 0 or l.sync_issue or l.seq_issue);$q$;
  b := $q$select count(distinct l.company) filter (where l.diffs > 0 or l.missing > 0 or l.gaps > 0 or l.duplicates > 0 or l.unposted > 0 or l.sync_issue)::int, (count(*) filter (where l.seq_issue) > 0)::int into n, m
      from app_private.ledger_checks l where l.run_at = t and (own or l.company = any (cos));
    a := a || jsonb_build_object('k', 'seq', 'n', coalesce(m, 0));$q$;
  if position(a in f) = 0 then raise exception 'digest_data изменилась'; end if;
  execute replace(f, a, b);
end $$;
