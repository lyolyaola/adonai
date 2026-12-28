#!/usr/bin/env bash
# Накладные из черновиков дня → один-эс (имитация), вся касса в порядке рабочей базы; повтор, откат и то, что прежние ордера уходят слово в слово как раньше. bash send.sh <имя>. Рабочая база не используется.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; m="$root/migrations"; db=${1:?имя новой базы}; export PGOPTIONS='-c client_min_messages=warning'; rc=0
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
sig="select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f') z"
S() { echo "$sig" | pg "-At -d $1"; }
docs="select md5(string_agg(o.id || app_private.cash_1c_doc(o.id)::text, '|' order by o.id)) || ' ' || count(*) from public.cash_ops o where o.onec_id is null and o.cancelled_at is null"
new="$m/20261231_cash_zz_bills_1c.sql"; back="$root/ops/cash_bills_1c/rollback.sql"
pg "-d postgres -c 'create database $db template ${TPL:-cashtpl}'"; bash "$here/../cash_table/base.sh" "$db"
for x in 20261230_cash_table 20261230_cash_z_point_1c 20261231_cash_expect 20261231_cash_z_bills 20261231_cash_z_comments 20261231_cash_z_depts 20261231_cash_z_routes 20261231_cash_z_redo 20261231_cash_1c_flags; do pg "-d $db -f $m/$x.sql" >/dev/null || { echo "FAIL | $x не встала"; exit 1; }; done
pg "-d postgres -c 'create database ${db}_old template $db'"; a=$(S "$db"); pg "-d $db -f $new" >/dev/null || { echo 'FAIL | миграция не встала'; exit 1; }; b=$(S "$db"); pg "-d $db -f $new" >/dev/null
[ "$b" = "$(S "$db")" ] && echo 'PASS | накладные: миграция повторяется без изменений' || { echo 'FAIL | повтор'; rc=1; }
pg "-d postgres -c 'create database ${db}_rb template $db'"; pg "-d ${db}_rb -f $back -f $back" >/dev/null; [ "$a" = "$(S "${db}_rb")" ] && echo 'PASS | накладные: откат возвращает ровно прежние функции' || { echo 'FAIL | откат'; rc=1; }
# ордера, внесённые до обновления (с расшифровкой, с авансом, без отметок): ставим обновление поверх и сравниваем, что уйдёт
pg "-d ${db}_old -f $here/../cash_to_1c/seed.sql -f $here/../cash_split/seed.sql" >/dev/null || exit 1
python3 "$here/../cash_all/accept.py" "${db}_old" >/dev/null || echo 'приёмка до обновления: см. набор cash all'
w0=$(echo "$docs" | pg "-At -d ${db}_old"); q0=$(echo "select count(*), md5(string_agg(z::text,'|' order by op_id)) from app_private.cash_1c z" | pg "-At -d ${db}_old"); pg "-d ${db}_old -f $new" >/dev/null
[ "$w0" = "$(echo "$docs" | pg "-At -d ${db}_old")" ] && [ "${w0##* }" -gt 10 ] && echo "PASS | СТАРЫЕ ОРДЕРА (${w0##* }): после обновления уходят слово в слово как раньше" || { echo "FAIL | старые ордера: $w0"; rc=1; }
[ "$q0" = "$(echo "select count(*), md5(string_agg(z::text,'|' order by op_id)) from app_private.cash_1c z" | pg "-At -d ${db}_old")" ] && echo 'PASS | очередь от обновления не изменилась: повторно ничего не поставлено' || { echo 'FAIL | очередь'; rc=1; }
pg "-d $db -f $here/../cash_to_1c/seed.sql -f $here/../cash_split/seed.sql" >/dev/null || exit 1
python3 "$here/send.py" "$db" || rc=1
exit $rc
