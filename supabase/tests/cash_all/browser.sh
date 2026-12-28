#!/usr/bin/env bash
# Касса одной версией в браузере: прежние наборы на полной сборке и стыки. BR=<модуль запуска> bash browser.sh <новое имя баз> <папка снимков> [шаблон]
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../../.." && pwd); T="$root/supabase/tests"; db=${1:?имя}; out=${2:?папка}; tpl=${3:-cashtpl}; export PGOPTIONS='-c client_min_messages=warning'
pg() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }; rc=0
pg -d postgres -c "create database ${db}_full template $tpl"; while read -r m; do pg -d "${db}_full" -f "$root/supabase/migrations/$m.sql" >/dev/null || exit 1; done < "$here/order.txt"
# журнал сайта берёт черновики дня с сервера: браузеру нужна вся касса рабочей базы, а не только слои этого набора
for m in 20261227_cash_rows 20261227_cash_rows_own 20261228_cash_advances_1c 20261228_cash_wait 20261228_cash_x_keep_1c 20261229_cash_day 20261230_cash_table; do pg -d "${db}_full" -f "$root/supabase/migrations/$m.sql" >/dev/null || exit 1; done
pg -d "${db}_full" -f "$root/supabase/migrations/20261230_cash_z_point_1c.sql" >/dev/null || exit 1  # ставится последней, после черновиков в журнале
pg -d "${db}_full" -f "$root/supabase/migrations/20261231_cash_1c_flags.sql" >/dev/null || exit 1
pg -d "${db}_full" -f "$root/supabase/migrations/20261231_cash_expect.sql" >/dev/null || exit 1
for m in 20261231_cash_z_bills 20261231_cash_z_comments 20261231_cash_z_depts 20261231_cash_z_routes 20261231_cash_z_redo 20261231_cash_zz_bills_1c; do pg -d "${db}_full" -f "$root/supabase/migrations/$m.sql" >/dev/null || exit 1; done
base() { local b="${db}_$1"; shift; pg -d postgres -c "create database $b template ${db}_full"; for s in "$@"; do pg -d "$b" -f "$T/$s" >/dev/null; done; pg -At -d "$b" -c 'select app_private.settle_run()' >/dev/null 2>&1; }
base fa cash_fast/seed.sql; base fb cash_fast/seed.sql cash_fast/seed_ui.sql; base f cash_fast/seed.sql journal_filters/seed.sql; base c cash_to_1c/seed.sql; base s cash_to_1c/seed.sql cash_split/seed.sql; base p cash_to_1c/seed.sql cash_point/seed.sql
B() { # B <подпись> <база-образец> <набор> [часть]
  local n="${db}_$1" c=0; pg -d postgres -c "create database $n template ${db}_$2"; timeout 150 node "$T/$3/browser.mjs" "$root" "$n" "$out" ${4:-} > "/tmp/$n.txt" 2>&1 || c=$?; echo $c > "/tmp/$n.code"; }
# по три браузера за раз: больше вместе не успевают открыться
B filters_a f journal_filters a & B filters_b f journal_filters b & B filters_c f journal_filters c & wait
B filters_d f journal_filters d & B filters_e f journal_filters e & B filters_f f journal_filters f & wait
B fast_a fa cash_fast a & B fast_b fb cash_fast b & B fast_c fa cash_fast c & wait
B split_a s cash_split a & B split_b s cash_split b & B to1c c cash_to_1c & wait
B join_a s cash_all a & B join_b s cash_all b & B point p cash_point & wait
for x in fast_a fast_b fast_c filters_a filters_b filters_c filters_d filters_e filters_f split_a split_b to1c join_a join_b point; do
  f="/tmp/${db}_$x"; c=$(cat "$f.code" 2>/dev/null || echo 99); sed -E "s/^(PASS|FAIL) ?\| ?/\1 | $x: /" "$f.txt"
  [ "$c" = 0 ] || { rc=1; grep -q '^FAIL' "$f.txt" || echo "FAIL | $x: набор прерван, код $c"; }; done
exit $rc
