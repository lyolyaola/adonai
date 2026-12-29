#!/usr/bin/env bash
# bash run.sh <имя> [old] -> база <имя> из шаблона tpl (все миграции). LEDGER-SEQ-001: восстановление последовательности. old — те же проверки на v266, без правки.
# start — v266, где исправлен только отказ запуска (where one): видно остальное.
# Рабочая база не используется.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; db=${1:?имя новой базы}; export PGOPTIONS='-c client_min_messages=warning'
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
mig="$root/migrations/20261229100000_gl_seq_safe.sql"; back="$root/ops/gl_seq_safe/rollback.sql"
sig="select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind in ('f','p') and p.proname !~ '^t_' union all select c.relname||a.attname from pg_attribute a join pg_class c on c.oid=a.attrelid where c.relname='gl_state' and a.attnum>0 and not a.attisdropped) z"
pg "-d postgres -c 'create database $db template ${TPL:-tpl}'"
pg "-d $db -f $back -f $back" >/dev/null; before=$(echo "$sig" | pg "-At -d $db")
if [ "${2:-}" = start ]; then echo "do \$d\$ declare f text; begin foreach f in array array['gl_seq_restore(jsonb)','gl_dirty_trg()','gl_lines_rebuild()'] loop execute regexp_replace(pg_get_functiondef(('app_private.'||f)::regprocedure), '(my_name\(\)|current_date\)\));', '\1 where one;'); end loop; end \$d\$" | pg "-d $db"; fi
if [ -z "${2:-}" ]; then pg "-d $db -f $mig" >/dev/null; one=$(echo "$sig" | pg "-At -d $db"); pg "-d $db -f $mig" >/dev/null
  [ "$(echo "$sig" | pg "-At -d $db")" = "$one" ] && echo 'PASS | повторная установка ничего не меняет' || { echo 'FAIL | повторная установка'; exit 1; }; fi
pg "-d $db -f $here/../cash_to_1c/seed.sql -f $here/seed.sql" >/dev/null
rc=0; python3 "$here/run.py" "$db" ${2:-} || rc=1
h="select md5(string_agg(g::text,'' order by id)) from app_private.gl_lines g"; n=$(echo "$h" | pg "-At -d $db"); pg "-d $db -f $back" >/dev/null
[ "$(echo "$sig" | pg "-At -d $db")" = "$before" ] && echo 'PASS | откат: функции, права и таблица как в v266' || { echo 'FAIL | откат'; rc=1; }
[ "$(echo "$h" | pg "-At -d $db")" = "$n" ] && echo 'PASS | откат не трогает проводки' || { echo 'FAIL | откат данные'; rc=1; }
exit $rc
