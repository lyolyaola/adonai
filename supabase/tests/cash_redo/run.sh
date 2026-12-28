#!/usr/bin/env bash
# Исправить ордера сайта одним действием: функции на выдуманных данных. bash run.sh <имя новой базы>. Рабочая база не нужна
set -euo pipefail
h=$(cd "$(dirname "$0")" && pwd); db=${1:?имя новой базы}; t=$(mktemp -d); chmod 755 "$t"; S="$h/../cash_bills"; M="$h/../../migrations"; B="$h/../../ops/cash_redo/rollback.sql"
python3 "$S/defs.py" > "$t/defs.sql"; echo "create or replace function public.cash_wait(p jsonb) returns jsonb language sql as \$\$ select app_private.out_mask(app_private.cash_wait_fn(p)) \$\$;" >> "$t/defs.sql"; chmod 644 "$t/defs.sql"
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 -d $1 $2"; }
sig="select md5(string_agg(x, '|' order by x)) from (select p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f') z"
su postgres -c "createdb $db"; pg "$db" "-f $S/stub.sql -f $t/defs.sql -f $M/20261231_cash_z_bills.sql"; a=$(pg "$db" "-At" <<< "$sig")
pg "$db" "-f $M/20261231_cash_z_redo.sql"; pg "$db" "-f $M/20261231_cash_z_redo.sql"; pg "$db" "-f $h/test.sql" 2>&1 | sed 's/^psql:[^ ]* INFO:  //' | grep -E 'PASS|FAIL|ERROR|DETAIL|CONTEXT|LINE'
pg "$db" "-f $B"; pg "$db" "-f $B"
[ "$(pg "$db" "-At" <<< "$sig")" = "$a" ] && echo 'PASS | откат: функции и права ровно как были' || echo 'FAIL | откат'
