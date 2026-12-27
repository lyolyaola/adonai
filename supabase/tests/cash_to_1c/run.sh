#!/usr/bin/env bash
# bash run.sh <новое имя баз>  -> проверки базы и откат. Шаблон cashtpl: устройство рабочей базы без этой миграции (стенд adonai-qa).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; db=${1:?имя новой базы}; export PGOPTIONS='-c client_min_messages=warning'
pg() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
mig="$root/migrations/20261224_cash_to_1c.sql"; back="$root/ops/cash_to_1c/rollback.sql"; fast="$root/migrations/20261224_cash_fast.sql"
sig="select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f' union all select c.relname||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','app_private') union all select tgrelid::regclass||tgname from pg_trigger where not tgisinternal) z"
pg -d postgres -c "create database ${db}_t template cashtpl"
[ -f "$fast" ] && pg -d "${db}_t" -f "$fast" >/dev/null   # выпускаются вместе — проверяем вместе
# kyiv_day общая с «Табелем по сменам»: откат её оставляет, поэтому права у неё сразу такие, как ставит касса
pg -d "${db}_t" -c "do \$\$ begin if to_regprocedure('app_private.kyiv_day(timestamptz)') is not null then revoke all on function app_private.kyiv_day(timestamptz) from public, anon, authenticated; end if; end \$\$"
before=$(pg -At -d "${db}_t" -c "$sig")
pg -d postgres -c "create database $db template ${db}_t"; pg -d postgres -c "create database ${db}_rb template ${db}_t"
pg -d "$db" -f "$mig"; pg -d "$db" -f "$mig"; echo 'PASS | миграция применяется и повторяется'
pg -d "$db" -f "$here/seed.sql" >/dev/null
rc=0; node --experimental-strip-types --no-warnings "$here/edge.mjs" || rc=1
python3 "$here/run.py" "$db" || rc=1
pg -d "${db}_rb" -f "$mig"; pg -d "${db}_rb" -f "$back" >/dev/null; pg -d "${db}_rb" -f "$back" >/dev/null
[ "$(pg -At -d "${db}_rb" -c "$sig")" = "$before" ] && echo 'PASS | откат: функции, таблицы, триггеры и права ровно как до миграции' || { echo 'FAIL | откат'; rc=1; }
K="select not exists (select 1 from pg_proc p where p.prosrc like '%kyiv\_day%') or to_regprocedure('app_private.kyiv_day(timestamptz)') is not null"
[ "$(pg -At -d "${db}_rb" -c "$K")" = t ] && echo 'PASS | откат кассы не забирает функцию у «Табеля по сменам»' || { echo 'FAIL | после отката кассы сломан «Табель по сменам»'; rc=1; }
pg -d "$db" -f "$back" >/dev/null
T() { [ "$(pg -At -d "$db" -c "$2")" = t ] && echo "PASS | $1" || { echo "FAIL | $1"; rc=1; }; }
T 'откат не теряет, какие документы создал сайт' 'select count(*) > 0 from app_private.cash_1c'
pg -At -d "$db" -c 'select app_private.settle_run()' >/dev/null; pg -At -d "$db" -c 'select app_private.settle_run()' >/dev/null
T 'после отката долги снова только по документам один-эс' "select not exists (select 1 from app_private.settle_mov where doc like 'Касса:%') and not exists (select 1 from public.onec_raw r cross join lateral app_private.settle_rows(r.meta, r.data) x where r.kind = 'doc' and not r.removed and x.contract <> '' and r.meta = any(app_private.settle_metas()) and not exists (select 1 from app_private.settle_mov m where m.doc = r.meta || ':' || r.id))"
exit $rc
