#!/bin/sh
# А-Банк: остаток из balance_ledger / balance_available — на выдуманных данных. База abank_bal создаётся заново и удаляется в конце.
set -u
HERE=$(cd "$(dirname "$0")" && pwd); ROOT=$(cd "$HERE/../../.." && pwd)
H=${PGHOST:-/tmp}; PT=${PGPORT:-5499}; U=${PGUSER:-postgres}; DB=${ABANK_BAL_DB:-abank_bal}
M="$ROOT/supabase/migrations"; FIX="$M/20270101100000_abank_balance_fields.sql"; PS="psql -h $H -p $PT -U $U -d $DB -qAtX"
pass=0; fail=0
ok()  { pass=$((pass + 1)); echo "PASS | $1"; }
bad() { fail=$((fail + 1)); echo "FAIL | $1${2:+ | $2}"; }
q()   { $PS -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
is()  { got=$(q "$2"); [ "$got" = "$3" ] && ok "$1" || bad "$1" "ждали «$3», получили «$got»"; }
app() { out=$($PS -v ON_ERROR_STOP=1 -f "$2" 2>&1) && ok "$1" || bad "$1" "$out"; }
IBAN="UA$(printf '2%.0s' $(seq 27))"; ORG=87654321; MD="select md5(pg_get_functiondef('public.abank_save_accounts(text,jsonb)'::regprocedure))"
psql -h $H -p $PT -U $U -d postgres -qAtX -c "drop database if exists $DB" -c "create database $DB" >/dev/null || { echo "нет PostgreSQL"; exit 2; }
for f in "$HERE/00_local_stub.sql" "$M/20261222_abank_statements.sql" "$M/20261224_abank_pilot.sql" "$M/20261229120000_abank_daily.sql" "$M/20261229130000_abank_payment_id.sql"; do
  $PS -v ON_ERROR_STOP=1 -f "$f" >/dev/null || { echo "не применилось: $f"; exit 2; }; done
q "insert into bank_private.abank_allowed(tax_id, note, enabled) values ('$ORG','ТЕСТ', true); insert into public.bank_companies(tax_id, name, token_secret_name) values ('$ORG','ТЕСТ','test_1');
   delete from bank_private.abank_allowed where tax_id <> '$ORG'; update bank_private.abank_switch set stage = 1; select public.abank_store_token('$ORG', 'tok-synthetic-1');
   select public.abank_token_check('$ORG', jsonb_build_array(jsonb_build_object('okpo','$ORG','iban','$IBAN','currency',980)));
   update bank_private.abank_switch set stage = 3, allowed_from = (now() at time zone 'Europe/Kyiv')::date - 2, closed_to = (now() at time zone 'Europe/Kyiv')::date - 3;" >/dev/null || { echo "подготовка"; exit 2; }
sv() { q "select public.abank_save_accounts('$ORG', jsonb_build_array(jsonb_build_object('okpo','$ORG','iban','$IBAN','currency',980) || '$1'::jsonb))->>'state'"; }
last() { echo "select balance||'/'||coalesce(available::text,'-') from bank_private.abank_balances order by id desc limit 1"; }
N="select count(*) from bank_private.abank_balances"; BOTH='{"balance_ledger": 1500.25, "balance_available": 2500}'
is "B01 функция загрузки та же, что в рабочей базе до правок" "$MD" e0be862518dd972ef655f541e7702aa7
sv "$BOTH" >/dev/null; is "B02 до правки остаток теряется (дефект воспроизведён)" "$N" 0
app "B03 наблюдение применилось (как в рабочей базе сейчас)" "$M/20261231140000_abank_balance_look.sql" 
app "B04 правка применилась поверх наблюдения" "$FIX"
MD1=$(q "$MD"); app "B05 повтор правки" "$FIX"; is "B06 повтор ничего не меняет" "$MD" "$MD1"
is "B07 наблюдение убрано" "select coalesce(to_regclass('bank_private.abank_balance_look')::text,'нет')||'|'||coalesce(to_regprocedure('bank_private.abank_balance_note(text,uuid,jsonb)')::text,'нет')" "нет|нет"
s=$(sv "$BOTH"); [ "$s" = loading ] && ok "B08 загрузка идёт как раньше" || bad "B08" "$s"
is "B09 остаток = balance_ledger, доступный рядом" "$(last)" "1500.25/2500"
sv '{"balance_ledger": 0, "balance_available": 0}' >/dev/null; is "B10 ноль записан нулём, а не пропущен" "$(last)" "0/0"
sv '{"balance_ledger": -12.5}' >/dev/null; is "B11 минус; доступного нет" "$(last)" "-12.5/-"
sv '{"balance": 77}' >/dev/null; is "B12 прежнее поле balance тоже читается" "$(last)" "77/-"
n=$(q "$N"); sv '{"balance_available": 5}' >/dev/null; sv '{"balance_ledger": null, "balance_available": 5}' >/dev/null; sv '{"balance_ledger": "1 234,56"}' >/dev/null
is "B13 только доступный, пусто или не число: остаток не выдумывается" "$N" "$n"
is "B14 права функции прежние: сайту закрыта" "select has_function_privilege('authenticated','public.abank_save_accounts(text,jsonb)','execute')" f
C=$(q "select id from public.bank_connections where provider = 'abank'")
q "delete from bank_private.abank_balances; insert into bank_private.abank_balances(connection_id, at, currency, balance, available) values
   ('$C', now() - interval '3 hours', 'UAH', 100, 900), ('$C', now() - interval '2 hours', 'UAH', 100, 700), ('$C', now() - interval '1 hour', 'UAH', 50, 700)" >/dev/null
got=$($PS -F / -v ON_ERROR_STOP=1 -f "$ROOT/supabase/ops/abank_balance_fields/check.sql" 2>&1 | cut -d/ -f4-6 | tr '\n' ' ')
[ "$got" = "t/f/f f/t/f " ] && ok "B20 сверка отличает поле, которое сходится с операциями" || bad "B20" "$got"
app "B15 откат" "$ROOT/supabase/ops/abank_balance_fields/rollback.sql"; is "B16 после отката функция прежняя" "$MD" e0be862518dd972ef655f541e7702aa7
app "B17 правка без наблюдения тоже ложится" "$FIX"; is "B18 итог тот же" "$MD" "$MD1"
q "create or replace function public.abank_save_accounts(p_tax_id text, p_accounts jsonb) returns jsonb language sql as \$\$ select null::jsonb \$\$" >/dev/null
out=$($PS -v ON_ERROR_STOP=1 -f "$FIX" 2>&1); case "$out" in *"правка остатка не применена"*) ok "B19 чужая функция: миграция отказывает";; *) bad "B19" "$out";; esac
psql -h $H -p $PT -U $U -d postgres -qAtX -c "drop database if exists $DB" >/dev/null
echo "итог: $pass прошло, $fail провалов"; [ $fail = 0 ]
