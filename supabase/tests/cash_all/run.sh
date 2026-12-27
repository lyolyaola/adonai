#!/usr/bin/env bash
# Касса одной версией: bash run.sh <новое имя баз> [шаблон без кассовых миграций]
# Все миграции в порядке выпуска, потом прежние наборы кассы на полной сборке (а не на своём слое), стыки между ними и откат цепочкой. Данные выдуманные.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; T="$root/tests"; db=${1:?имя новой базы}; tpl=${2:-cashtpl}; export PGOPTIONS='-c client_min_messages=warning'
pg() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
sig="select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f' union all select c.relname||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','app_private') union all select tgrelid::regclass||tgname from pg_trigger where not tgisinternal) z"
pg -d postgres -c "create database ${db}_full template $tpl"
# kyiv_day общая с «Табелем по сменам»: откат её оставляет, поэтому права у неё сразу такие, как ставит касса
pg -d "${db}_full" -c "do \$\$ begin if to_regprocedure('app_private.kyiv_day(timestamptz)') is not null then revoke all on function app_private.kyiv_day(timestamptz) from public, anon, authenticated; end if; end \$\$"
before=$(pg -At -d "${db}_full" -c "$sig")
while read -r m; do pg -d "${db}_full" -f "$root/migrations/$m.sql" >/dev/null; done < "$here/order.txt"
one=$(pg -At -d "${db}_full" -c "$sig"); pg -d "${db}_full" -f "$root/migrations/20261226_cash_split_contracts.sql" -f "$root/migrations/20261228_cash_split_exact.sql" -f "$root/migrations/20261229_cash_1c_once.sql" >/dev/null
[ "$one" = "$(pg -At -d "${db}_full" -c "$sig")" ] && echo 'PASS | сборка: все миграции ставятся подряд, три последние повторяются без изменений' || { echo 'FAIL | сборка: повтор последних миграций'; rc=1; }
rc=${rc:-0}
# последняя правит уже поправленные места, поэтому повторяется отдельно; её откат обязан вернуть ровно то, что было до неё
new="$root/migrations/20261230_cash_z_point_1c.sql"; pg -d "${db}_full" -f "$new" >/dev/null; two=$(pg -At -d "${db}_full" -c "$sig"); pg -d "${db}_full" -f "$new" >/dev/null
[ "$two" = "$(pg -At -d "${db}_full" -c "$sig")" ] && echo 'PASS | расходы точек и зарплата: миграция повторяется без изменений' || { echo 'FAIL | повтор cash_point_1c'; rc=1; }
pg -d postgres -c "create database ${db}_pt template ${db}_full"; for k in 1 2; do pg -d "${db}_pt" -f "$root/ops/cash_point_1c/rollback.sql" >/dev/null; done
[ "$one" = "$(pg -At -d "${db}_pt" -c "$sig")" ] && echo 'PASS | расходы точек и зарплата: откат возвращает ровно прежние функции, повторять можно' || { echo 'FAIL | откат cash_point_1c'; rc=1; }
# признаки, которые сайт называет сам: учёт, подразделение, подотчётный
three="$root/migrations/20261231_cash_1c_flags.sql"; pg -d "${db}_full" -f "$three" >/dev/null; f3=$(pg -At -d "${db}_full" -c "$sig"); pg -d "${db}_full" -f "$three" >/dev/null
[ "$f3" = "$(pg -At -d "${db}_full" -c "$sig")" ] && echo 'PASS | признаки для один-эс: миграция повторяется без изменений' || { echo 'FAIL | повтор cash_1c_flags'; rc=1; }
pg -d postgres -c "create database ${db}_fl template ${db}_full"; for k in 1 2; do pg -d "${db}_fl" -f "$root/ops/cash_1c_flags/rollback.sql" >/dev/null; done
[ "$two" = "$(pg -At -d "${db}_fl" -c "$sig")" ] && echo 'PASS | признаки для один-эс: откат возвращает ровно прежние функции, повторять можно' || { echo 'FAIL | откат cash_1c_flags'; rc=1; }
S() { # S <название> <скрипт> <сиды...>
  local n=$1 p=$2 b="${db}_$1" s; shift 2; pg -d postgres -c "create database $b template ${db}_full"
  for s in "$@"; do pg -d "$b" -f "$T/$s" >/dev/null; done
  local o c=0; o=$(python3 "$T/$p" "$b" 2>&1) || c=1; echo "$o" | grep -E '^(PASS|FAIL)' | sed -E "s/^(PASS|FAIL) \| /\1 | $n: /" || true
  [ $c = 0 ] || { rc=1; [[ "$o" != *Traceback* && "$o" == *FAIL* ]] || { echo "FAIL | $n: набор прерван | $(echo "$o" | tail -3 | tr '\n' ' ')"; }; }; }
S fast cash_fast/run.py cash_fast/seed.sql
S filters journal_filters/run.py cash_fast/seed.sql journal_filters/seed.sql
S to1c cash_to_1c/run.py cash_to_1c/seed.sql
S split cash_split/run.py cash_to_1c/seed.sql cash_split/seed.sql
S contract cash_contract_fields/run.py cash_to_1c/seed.sql
S join cash_all/run.py cash_to_1c/seed.sql cash_split/seed.sql
S accept cash_all/accept.py cash_to_1c/seed.sql cash_split/seed.sql
S once cash_1c_once/run.py cash_to_1c/seed.sql cash_split/seed.sql
S point cash_point/run.py cash_to_1c/seed.sql cash_point/seed.sql
S volume cash_all/volume.py cash_to_1c/seed.sql cash_split/seed.sql cash_point/seed.sql
back() { while read -r m; do pg -d "$1" -f "$root/ops/$m/rollback.sql" >/dev/null; done < "$here/back.txt"; }
pg -d postgres -c "create database ${db}_ex template $tpl"; while read -r m; do [[ "$m" = 20261228_cash_split_exact || "$m" = 20261229_cash_1c_once ]] || pg -d "${db}_ex" -f "$root/migrations/$m.sql" >/dev/null; done < "$here/order.txt"
o=$(pg -At -d "${db}_ex" -c "$sig"); for k in 1 2; do pg -d "${db}_ex" -f "$root/migrations/20261228_cash_split_exact.sql" -f "$root/ops/cash_split_exact/rollback.sql" -f "$root/ops/cash_split_exact/rollback.sql" >/dev/null; done
[ "$o" = "$(pg -At -d "${db}_ex" -c "$sig")" ] && echo 'PASS | точная сверка: откат возвращает ровно прежние функции, повторять можно' || { echo 'FAIL | откат точной сверки'; rc=1; }
pg -d postgres -c "create database ${db}_on template ${db}_ex"; pg -d "${db}_on" -f "$root/migrations/20261228_cash_split_exact.sql" >/dev/null; o=$(pg -At -d "${db}_on" -c "$sig")
for k in 1 2; do pg -d "${db}_on" -f "$root/migrations/20261229_cash_1c_once.sql" -f "$root/ops/cash_1c_once/rollback.sql" -f "$root/ops/cash_1c_once/rollback.sql" >/dev/null; done
[ "$o" = "$(pg -At -d "${db}_on" -c "$sig")" ] && echo 'PASS | защита от второй отправки: откат возвращает ровно прежние функции, повторять можно' || { echo 'FAIL | откат защиты от второй отправки'; rc=1; }
pg -d postgres -c "create database ${db}_rb template ${db}_full"; back "${db}_rb"
[ "$(pg -At -d "${db}_rb" -c "$sig")" = "$before" ] && echo 'PASS | откат всей сборки: функции, таблицы, триггеры и права ровно как до неё' || { echo 'FAIL | откат всей сборки'; rc=1; }
cash="select count(*) || '/' || sum(case when direction = 'in' then amount else -amount end) from public.cash_ops where cancelled_at is null"
b=$(pg -At -d "${db}_join" -c "$cash"); back "${db}_join"; [ "$(pg -At -d "${db}_join" -c "$cash")" = "$b" ] && echo 'PASS | откат всей сборки с данными: ордера и деньги те же' || { echo 'FAIL | откат с данными'; rc=1; }
exit $rc
