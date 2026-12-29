#!/usr/bin/env bash
# bash run.sh <имя> [old] -> базы <имя> и <имя>s из шаблона tpl (все миграции). Выдача человеку и перемещение в его кассу. old — те же проверки без правки.
# Рабочая база не используется, один-эс имитируется.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; db=${1:?имя новой базы}; export PGOPTIONS='-c client_min_messages=warning'
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
mig="$root/migrations/20261231_cash_zz_move.sql"; back="$root/ops/cash_move/rollback.sql"
sig="select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f' and p.proname !~ '^t_' union all select pg_get_constraintdef(oid) from pg_constraint where conrelid='app_private.cash_1c_map'::regclass) z"
pg "-d postgres -c 'create database $db template ${TPL:-tpl}'"
pg "-d $db -f $mig -f $back"; before=$(echo "$sig" | pg "-At -d $db"); pg "-d $db -f $back" 2>/dev/null || { echo 'FAIL | повторный откат'; exit 1; }
if [ "${2:-}" != old ]; then pg "-d $db -f $mig"; one=$(echo "$sig" | pg "-At -d $db"); pg "-d $db -f $mig"
  [ "$(echo "$sig" | pg "-At -d $db")" = "$one" ] && echo 'PASS | повторная установка ничего не меняет' || { echo 'FAIL | повторная установка'; exit 1; }; fi
pg "-d $db -f $here/../cash_to_1c/seed.sql" >/dev/null
pg "-d postgres -c 'create database ${db}s template $db'"
rc=0; python3 "$here/wait.py" "$db" || rc=1; python3 "$here/send.py" "${db}s" || rc=1
n=$(echo "select count(*)||':'||(select md5(string_agg(q::text,'' order by id)) from public.cash_ops q) from app_private.cash_wait" | pg "-At -d $db"); pg "-d $db -f $back"
[ "$(echo "$sig" | pg "-At -d $db")" = "$before" ] && echo 'PASS | откат: функции и права как до правки' || { echo 'FAIL | откат'; rc=1; }
[ "$(echo "select count(*)||':'||(select md5(string_agg(q::text,'' order by id)) from public.cash_ops q) from app_private.cash_wait" | pg "-At -d $db")" = "$n" ] && echo 'PASS | откат не трогает ордера' || { echo 'FAIL | откат данные'; rc=1; }
exit $rc
