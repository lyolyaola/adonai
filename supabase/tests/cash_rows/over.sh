#!/usr/bin/env bash
# bash over.sh <новое имя баз>: прежние наборы кассы (ввод строкой, отборы, обмен с один-эс, расшифровка, договоры, приёмка) поверх правки в ячейках. Данные выдуманные.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; T="$root/tests"; db=${1:?имя новой базы}; export PGOPTIONS='-c client_min_messages=warning'
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
pg "-d postgres -c 'create database ${db}_t template ${TPL:-cashtpl}'"; for m in $(cat "$here/../cash_all/order.txt") 20261227_cash_rows 20261227_cash_rows_own; do pg "-d ${db}_t -f $root/migrations/$m.sql" >/dev/null || exit 1; done
S() { local n=$1 p=$2 b="${db}_$1" s c=0; shift 2; for s in "$@"; do pg "-d $b -f $T/$s" >/dev/null; done; python3 "$T/$p" "$b" > "/tmp/$b.txt" 2>&1 || c=$?; echo $c > "/tmp/$b.code"; }
for n in fast filters to1c split contract join accept; do pg "-d postgres -c 'create database ${db}_$n template ${db}_t'"; done
S fast cash_fast/run.py cash_fast/seed.sql & S filters journal_filters/run.py cash_fast/seed.sql journal_filters/seed.sql & S to1c cash_to_1c/run.py cash_to_1c/seed.sql & wait
S split cash_split/run.py cash_to_1c/seed.sql cash_split/seed.sql & S contract cash_contract_fields/run.py cash_to_1c/seed.sql & S join cash_all/run.py cash_to_1c/seed.sql cash_split/seed.sql & S accept cash_all/accept.py cash_to_1c/seed.sql cash_split/seed.sql & wait
rc=0; for n in fast filters to1c split contract join accept; do f="/tmp/${db}_$n"; grep -E '^(PASS|FAIL)' "$f.txt" | sed -E "s/^(PASS|FAIL) \| /\1 | $n: /"; [ "$(cat "$f.code")" = 0 ] || { rc=1; grep -q '^FAIL' "$f.txt" || echo "FAIL | $n: набор прерван | $(tail -3 "$f.txt" | tr '\n' ' ')"; }; done; exit $rc
