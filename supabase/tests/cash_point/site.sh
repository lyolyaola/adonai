#!/usr/bin/env bash
# Вся касса в порядке рабочей базы, cash_z_point_1c последней: ввод черновиками → один-эс (имитация); повтор и откат на этой сборке. bash site.sh <имя>. Рабочая база не используется.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; db=${1:?имя новой базы}; export PGOPTIONS='-c client_min_messages=warning'; rc=0
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
sig="select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f') z"
S() { echo "$sig" | pg "-At -d $1"; }
new="$root/migrations/20261230_cash_z_point_1c.sql"; back="$root/ops/cash_point_1c/rollback.sql"
pg "-d postgres -c 'create database $db template ${TPL:-cashtpl}'"; bash "$here/../cash_table/base.sh" "$db"; pg "-d $db -f $root/migrations/20261230_cash_table.sql" >/dev/null || exit 1
a=$(S "$db"); pg "-d $db -f $new" >/dev/null || { echo 'FAIL | миграция не встала'; exit 1; }; b=$(S "$db"); pg "-d $db -f $new" >/dev/null
[ "$b" = "$(S "$db")" ] && echo 'PASS | поверх черновиков: миграция повторяется без изменений' || { echo 'FAIL | повтор'; rc=1; }
pg "-d postgres -c 'create database ${db}_rb template $db'"; pg "-d ${db}_rb -f $back -f $back" >/dev/null; [ "$a" = "$(S "${db}_rb")" ] && echo 'PASS | поверх черновиков: откат возвращает ровно прежние функции' || { echo 'FAIL | откат'; rc=1; }
pg "-d $db -f $root/migrations/20261231_cash_1c_flags.sql" >/dev/null || { echo 'FAIL | cash_1c_flags не встала'; exit 1; }
pg "-d $db -f $here/../cash_to_1c/seed.sql -f $here/seed.sql" >/dev/null || exit 1
pg "-d postgres -c 'create database ${db}_k template $db'"; python3 "$here/run.py" "${db}_k" || rc=1  # те же проверки каждого вида, но на всей кассе
python3 "$here/site.py" "$db" || rc=1
exit $rc
