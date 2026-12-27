#!/usr/bin/env bash
# bash gate.sh <новое имя базы> [шаблон]: раздел открыт только владельцу до, во время и после выпуска; открывает только отдельная команда. Данные выдуманы.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; db=${1:?имя новой базы}; tpl=${2:-tpl}; rc=0
pg() { if [ -n "${PGUSER:-}" ]; then psql -X -q -At -v ON_ERROR_STOP=1 "$@"; else su postgres -c "$(printf '%q ' psql -X -q -At -v ON_ERROR_STOP=1 "$@")"; fi; }
ok() { if [ "$2" = "$3" ]; then echo "PASS | $1"; else echo "FAIL | $1 | $2, ждали $3"; rc=1; fi; }
as() { local q="set role authenticated; select set_config('request.jwt.claims','{\"role\":\"authenticated\",\"sub\":\"00000000-0000-0000-0000-0000000000$1\"}',false), set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000$1',false); select 'ответ' from (select public.$2('{}'::jsonb) x offset 0) z where x is not null"
  local o; o=$(pg -d "$db" -c "$q" 2>&1 || true); case "$o" in *not_allowed*) echo закрыто;; *ответ*) echo открыто;; *) echo "иначе: ${o:0:200}";; esac; }
m="$root/migrations"; pg -d postgres -c "create database $db template $tpl"
if [ "$(pg -d "$db" -c "select to_regprocedure('public.dps_srv_global_sync_save(jsonb)') is null")" = t ]; then for x in 20261227121500_buh_audit 20261227124000_dps_ecabinet 20261227124500_dps_ecabinet_srv 20261227134000_dps_global_key; do pg -d "$db" -f "$m/$x.sql" >/dev/null; done; fi
if [ "$(pg -d "$db" -c "select to_regprocedure('public.buh_audit_partners(jsonb)') is null")" = t ]; then pg -d "$db" -f "$m/20261227143000_audit_services_suite.sql" >/dev/null; fi
if [ "$(pg -d "$db" -c "select to_regprocedure('public.dps_ecabinet_access()') is not null")" = t ]; then pg -d "$db" -f "$root/ops/buh_audit_scope/rollback.sql" >/dev/null; fi
if [ "$(pg -d "$db" -c "select count(*) from app_private.fn_snapshot where tag like 'dot_%_owner_guard_%'")" = 0 ]; then pg -d "$db" -f "$m/20261227134505_dot_buh_audit_temporary_owner_only.sql" -f "$m/20261227134726_dot_dps_cabinet_temporary_owner_only.sql" >/dev/null; fi
SEED_ONLY=1 python3 "$here/run.py" "$db" >/dev/null
see() { local r=''; for u in b1 b3 b4 b5 b9; do r+="$(as $u buh_audit_overview)/$(as $u dps_ecabinet_data) "; done; echo "$r$(as a1 buh_audit_overview)"; }
no="$(printf 'закрыто/закрыто %.0s' 1 2 3 4 5)открыто"; yes="$(printf 'открыто/открыто %.0s' 1 2 3 4 5)открыто"
ok 'как сейчас в рабочей базе: только владелец' "$(see)" "$no"
h="select md5(pg_get_functiondef('public.buh_audit_overview(jsonb)'::regprocedure))||md5(pg_get_functiondef('public.buh_audit_run_save(jsonb)'::regprocedure))||md5(pg_get_functiondef('public.dps_ecabinet_data(jsonb)'::regprocedure))"; a=$(pg -d "$db" -c "$h")
ok 'определения те же, что в рабочей базе 27.12, 16:15' "$a" 1e2e915ba5d44c2986f1e4922105839e3e2e6033a0804a646d092f054c524c36ff17cc988abb3858eb1991a9634405ae
pg -d "$db" -f "$m/20261227160000_buh_audit_scope.sql" >/dev/null; ok 'выпуск исправления никому не открывает раздел' "$(see)" "$no"
pg -d "$db" -f "$root/ops/buh_audit_gate/open.sql"; ok 'отдельное открытие: каждый по своим правам' "$(see)" "$yes"; ok 'и после открытия без прав закрыто' "$(as c1 buh_audit_overview)/$(as b6 buh_audit_overview)/$(as b7 buh_audit_overview)" закрыто/закрыто/закрыто
pg -d "$db" -f "$root/ops/buh_audit_gate/close.sql"; ok 'закрыли обратно' "$(see)" "$no"
pg -d "$db" -f "$root/ops/buh_audit_gate/open.sql" -f "$root/ops/buh_audit_scope/rollback.sql" >/dev/null; ok 'откат даже при открытом замке возвращает защиту Дота' "$(see)" "$no"; ok 'откат: определения до буквы' "$(pg -d "$db" -c "$h")" "$a"
exit $rc
