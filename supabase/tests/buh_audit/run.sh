#!/usr/bin/env bash
# bash run.sh <новое имя базы> [шаблон]: проверки прав, повтор миграции и откат. Прежние базы не трогает, данные выдуманы.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; db=${1:?имя новой базы}; tpl=${2:-tpl}; rc=0
pg() { if [ -n "${PGUSER:-}" ]; then psql -X -q -At -v ON_ERROR_STOP=1 "$@"; else su postgres -c "$(printf '%q ' psql -X -q -At -v ON_ERROR_STOP=1 "$@")"; fi; }
sig="select md5(string_agg(x,'|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f') q"
m="$root/migrations"; mig="$m/20261227160000_buh_audit_scope.sql"
for d in "$db" "${db}_rb"; do pg -d postgres -c "create database $d template $tpl"
  # раздел может уже быть в шаблоне стенда
  if [ "$(pg -d "$d" -c "select to_regprocedure('public.dps_srv_global_sync_save(jsonb)') is null")" = t ]; then pg -d "$d" -f "$m/20261227121500_buh_audit.sql" -f "$m/20261227124000_dps_ecabinet.sql" -f "$m/20261227124500_dps_ecabinet_srv.sql" -f "$m/20261227134000_dps_global_key.sql" >/dev/null; fi
  if [ "$(pg -d "$d" -c "select to_regprocedure('public.buh_audit_partners(jsonb)') is null")" = t ]; then pg -d "$d" -f "$m/20261227143000_audit_services_suite.sql" >/dev/null; fi
  if [ "$(pg -d "$d" -c "select to_regprocedure('public.dps_ecabinet_access()') is not null")" = t ]; then pg -d "$d" -f "$root/ops/buh_audit_scope/rollback.sql" >/dev/null; fi
  # защита Дота «только владелец», как в рабочей базе
  if [ "$(pg -d "$d" -c "select count(*) from app_private.fn_snapshot where tag like 'dot_%_owner_guard_%'")" = 0 ]; then pg -d "$d" -f "$m/20261227134505_dot_buh_audit_temporary_owner_only.sql" -f "$m/20261227134726_dot_dps_cabinet_temporary_owner_only.sql" >/dev/null; fi
done
before=$(pg -d "${db}_rb" -c "$sig")
[ -z "${BEFORE:-}" ] || { python3 "$here/run.py" "$db"; exit; }          # BEFORE=1: как было до исправления
pg -d "$db" -f "$mig" -f "$mig" >/dev/null; pg -d "${db}_rb" -f "$mig" >/dev/null
python3 "$here/run.py" "$db" || rc=1
a=$(pg -d "$db" -c "select count(*)||'/'||(select count(*) from public.tax_dps_checks) from public.buh_audit_runs")
for d in "$db" "${db}_rb"; do pg -d "$d" -f "$root/ops/buh_audit_scope/rollback.sql" >/dev/null; done
if [ "$(pg -d "${db}_rb" -c "$sig")" = "$before" ]; then echo 'PASS | откат: функции и права ровно как до исправления, защита Дота на месте'; else echo 'FAIL | откат'; rc=1; fi
if [ "$(pg -d "$db" -c "select count(*)||'/'||(select count(*) from public.tax_dps_checks) from public.buh_audit_runs")" = "$a" ]; then echo 'PASS | откат: запуски и сверки на месте'; else echo 'FAIL | откат: данные'; rc=1; fi
pg -d "$db" -f "$mig" >/dev/null; if python3 "$here/run.py" "$db" >/tmp/ba_again.txt 2>&1; then echo 'PASS | после отката исправление ставится снова, все проверки проходят'; else grep FAIL /tmp/ba_again.txt; echo 'FAIL | повторная установка'; rc=1; fi
exit $rc
