#!/usr/bin/env bash
# bash close.sh <новое имя базы> [шаблон]: временный замок «только владелец» и его снятие. Данные выдуманы.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; db=${1:?имя новой базы}; tpl=${2:-tpl}; rc=0
pg() { if [ -n "${PGUSER:-}" ]; then psql -X -q -At -v ON_ERROR_STOP=1 "$@"; else su postgres -c "$(printf '%q ' psql -X -q -At -v ON_ERROR_STOP=1 "$@")"; fi; }
sig="select md5(string_agg(x,'|' order by x)) from (select p.oid||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p where p.pronamespace='public'::regnamespace and p.prokind='f') q"
ok() { if [ "$2" = "$3" ]; then echo "PASS | $1"; else echo "FAIL | $1 | $2, ждали $3"; rc=1; fi; }
as() { local q="set role authenticated; select set_config('request.jwt.claims','{\"role\":\"authenticated\",\"sub\":\"00000000-0000-0000-0000-0000000000$1\"}',false), set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000$1',false); select 'ответ' from (select public.$2('{}'::jsonb) x offset 0) z where x is not null"
  local o; o=$(pg -d "$db" -c "$q" 2>&1 || true); case "$o" in *not_allowed*) echo закрыто;; *ответ*) echo открыто;; *) echo "иначе: ${o:0:200}";; esac; }
pg -d postgres -c "create database $db template $tpl"
if [ "$(pg -d "$db" -c "select to_regprocedure('public.dps_ecabinet_data(jsonb)') is null")" = t ]; then for m in 20261227121500_buh_audit 20261227124000_dps_ecabinet 20261227124500_dps_ecabinet_srv; do pg -d "$db" -f "$root/migrations/$m.sql" >/dev/null; done; fi
if [ "$(pg -d "$db" -c "select to_regprocedure('public.dps_ecabinet_can()') is not null")" = t ]; then pg -d "$db" -f "$root/ops/buh_audit_scope/rollback.sql" >/dev/null; fi
SEED_ONLY=1 python3 "$here/run.py" "$db" >/dev/null
a=$(pg -d "$db" -c "$sig"); ok 'до замка сотрудник видит раздел' "$(as b1 buh_audit_overview)" открыто
pg -d "$db" -f "$root/ops/buh_audit_close/close.sql" -f "$root/ops/buh_audit_close/close.sql"
for f in buh_audit_overview dps_ecabinet_data; do ok "замок: владелец видит ($f)" "$(as a1 $f)" открыто; for u in b1 b3 b4 b5 b6 b7 c1; do ok "замок: $u закрыто ($f)" "$(as $u $f)" закрыто; done; done
for f in buh_audit_run_save tax_dps_check_save; do for u in b1 b4 b6; do ok "замок: $u не сохраняет ($f)" "$(as $u $f)" закрыто; done; done; ok 'замок: владелец сохраняет запуск' "$(as a1 buh_audit_run_save)" открыто
pg -d "$db" -f "$root/ops/buh_audit_close/open.sql" -f "$root/ops/buh_audit_close/open.sql"; ok 'снят: функции точно прежние' "$(pg -d "$db" -c "$sig")" "$a"
pg -d "$db" -f "$root/ops/buh_audit_close/close.sql" -f "$root/migrations/20261227160000_buh_audit_scope.sql" >/dev/null; ok 'исправление поверх замка снимает его само' "$(pg -d "$db" -c "select count(*) from pg_proc where prosrc like '%buh_audit_close%'")/$(as b1 buh_audit_overview)" 0/открыто
exit $rc
