#!/usr/bin/env bash
# «Ждём ещё ?» в базе: bash run.sh <имя новой базы>. Рабочая база не используется.
set -euo pipefail; here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; db=${1:?имя новой базы}; export PGOPTIONS='-c client_min_messages=warning'
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }; bash "$here/base.sh" "$db"
sig() { echo "select md5(string_agg(p.oid::regprocedure::text || md5(pg_get_functiondef(p.oid)) || coalesce(p.proacl::text, ''), '' order by p.oid::regprocedure::text collate \"C\")) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app_private') and p.prokind = 'f'" | pg "-At -d $db"; }
s0=$(sig); pg "-d $db -f $root/migrations/20261231_cash_z_why.sql -f $root/migrations/20261231_cash_z_why.sql" >/dev/null
s1=$(sig); pg "-d $db -f $root/migrations/20261231_cash_z_why_old.sql -f $root/migrations/20261231_cash_z_why_old.sql" >/dev/null
rc=0; python3 "$here/run.py" "$db" || rc=1
pg "-d $db -f $root/ops/cash_old/rollback.sql"; [ "$(sig)" = "$s1" ] && echo 'PASS | откат прошлых отгрузок: функции и права прежние' || { echo 'FAIL | откат прошлых отгрузок'; rc=1; }
pg "-d $db -f $root/ops/cash_why/rollback.sql"; [ "$(sig)" = "$s0" ] && echo 'PASS | откат: все функции и права прежние' || { echo 'FAIL | откат'; rc=1; }
exit $rc
