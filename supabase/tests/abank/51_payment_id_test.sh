#!/bin/sh
# А-Банк: оплата и её комиссия с одним payment_ref (различаются payment_id) — на выдуманных данных.
# Нужен PostgreSQL (16 или 17) с доступом суперпользователя; база abank_pid создаётся заново и удаляется в конце.
set -u
HERE=$(cd "$(dirname "$0")" && pwd); ROOT=$(cd "$HERE/../../.." && pwd)
H=${PGHOST:-/tmp}; PT=${PGPORT:-5499}; U=${PGUSER:-postgres}; DB=${ABANK_PID_DB:-abank_pid}
M="$ROOT/supabase/migrations"; FIX="$M/20261229130000_abank_payment_id.sql"
PS="psql -h $H -p $PT -U $U -d $DB -qAtX"
pass=0; fail=0
ok()  { pass=$((pass + 1)); echo "PASS | $1"; }
bad() { fail=$((fail + 1)); echo "FAIL | $1${2:+ | $2}"; }
q()   { $PS -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
is()  { got=$(q "$2"); [ "$got" = "$3" ] && ok "$1" || bad "$1" "ждали «$3», получили «$got»"; }
IBAN="UA$(printf '2%.0s' $(seq 27))"; OTHER="UA$(printf '9%.0s' $(seq 27))"; BANK="UA$(printf '8%.0s' $(seq 27))"; ORG=87654321
psql -h $H -p $PT -U $U -d postgres -qAtX -c "drop database if exists $DB" -c "create database $DB" >/dev/null || { echo "нет PostgreSQL"; exit 2; }
for f in "$HERE/00_local_stub.sql" "$M/20261222_abank_statements.sql" "$M/20261224_abank_pilot.sql" "$M/20261229120000_abank_daily.sql"; do
  $PS -v ON_ERROR_STOP=1 -f "$f" >/dev/null || { echo "не применилось: $f"; exit 2; }; done
D=$(q "select (now() at time zone 'Europe/Kyiv')::date - 2")
q "insert into bank_private.abank_allowed(tax_id, note, enabled) values ('$ORG','ТЕСТ', true);
   insert into public.bank_companies(tax_id, name, token_secret_name) values ('$ORG','ТЕСТ','test_1');
   delete from bank_private.abank_allowed where tax_id <> '$ORG';
   update bank_private.abank_switch set stage = 1; select public.abank_store_token('$ORG', 'tok-synthetic-1');
   select public.abank_token_check('$ORG', jsonb_build_array(jsonb_build_object('okpo','$ORG','iban','$IBAN','currency',980)));
   insert into bank_private.abank_flags values ('3','ТЕСТ', true);
   update bank_private.abank_switch set stage = 3, allowed_from = '$D', closed_to = date '$D' - 1;
   select public.abank_save_accounts('$ORG', jsonb_build_array(jsonb_build_object('okpo','$ORG','iban','$IBAN','currency',980)));" >/dev/null || { echo "подготовка"; exit 2; }
C=$(q "select id from public.bank_connections where provider = 'abank'")
# $1 payment_id, $2 сумма, $3 получатель; одна платёжка 516: оплата поставщику и комиссия банку, payment_ref один
row() { echo "jsonb_build_object('payment_ref',7000001,'payment_id',$1,'payment_num','516','date','$D','date_create','$D 12:21:04','oper',jsonb_build_object('type',402),
  'title','ТЕСТ','amount',$2,'currency',980,'amount_eq',$2,'process_flag',3,
  'debit',jsonb_build_object('okpo','$ORG','iban','$IBAN','name','ТЕСТ'),'credit',jsonb_build_object('okpo','11111111','iban','$3','name','ТЕСТ получатель'))"; }
COM=$(row 901 3 $BANK); PAY=$(row 902 600000 $OTHER)
save() { q "select public.abank_save_payments('$C', '$D', '$D', jsonb_build_array($1))"; }
J() { q "select ('$1'::jsonb)->>'$2'"; }
s=$(save "$COM, $PAY")
is "I01 до правки: оплата 600 000 ушла в карантин как повтор (дефект воспроизведён)" \
  "select '$(J "$s" complete)|'||(select count(*) from public.bank_transactions)||'|'||(select count(*) from bank_private.abank_rejects where reason = 'duplicate_in_response' and resolved_at is null)" "false|1|1"
TX0=$(q "select id from public.bank_transactions")
out=$($PS -v ON_ERROR_STOP=1 -f "$FIX" 2>&1); [ -z "$(echo "$out" | grep -i error)" ] && ok "I02 правка применилась" || bad "I02 правка" "$out"
out=$($PS -v ON_ERROR_STOP=1 -f "$FIX" 2>&1); [ -z "$(echo "$out" | grep -i error)" ] && ok "I03 повтор правки ничего не ломает" || bad "I03 повтор" "$out"
s=$(save "$COM, $PAY")
is "I04 после правки: обе строки в учёте, день загружен" \
  "select '$(J "$s" complete)|'||(select count(*) from public.bank_transactions)||'|'||(select string_agg(amount::text, ',' order by amount) from public.bank_transactions)" "true|2|3,600000"
is "I05 старая строка комиссии не задвоилась, а получила свой payment_id" \
  "select bank_ref_line||'|'||(id = '$TX0') from public.bank_transactions where amount = 3" "901|true"
is "I06 карантин «повтор» снят" "select count(*) from bank_private.abank_rejects where resolved_at is null" "0"
s=$(save "$COM, $PAY")
is "I07 тот же ответ ещё раз: ничего не меняется, день загружен" "select '$(J "$s" complete)|$(J "$s" saved)|'||(select count(*) from public.bank_transactions)" "true|0|2"
s=$(save "$PAY, $PAY")
is "I08 точная копия оплаты пропускается, пропавшая комиссия — день не засчитан" "select '$(J "$s" complete)|$(J "$s" same_copy)|$(J "$s" missing)'" "false|1|1"
s=$(save "$COM, $(row 902 600001 $OTHER), $PAY")
is "I09 тот же payment_id с другой суммой — повтор в карантин" \
  "select '$(J "$s" complete)|'||(select count(*) from bank_private.abank_rejects where reason = 'duplicate_in_response' and resolved_at is null)" "false|1"
q "update bank_private.abank_rejects set resolved_at = now()" >/dev/null
D2=$(q "select date '$D' + 1")
s=$(q "select public.abank_save_payments('$C', '$D2', '$D2', jsonb_build_array(jsonb_build_object('payment_ref','P-OLD','payment_num','1','date','$D2','date_create','$D2 10:00:00','title','ТЕСТ','amount',10,'currency',980,'amount_eq',10,'process_flag','3','debit',jsonb_build_object('okpo','11111111','iban','$OTHER','name','ТЕСТ'),'credit',jsonb_build_object('okpo','$ORG','iban','$IBAN','name','ТЕСТ'))))")
is "I10 ответ без payment_id — как раньше (номер строки A)" "select '$(J "$s" complete)|'||(select bank_ref_line from public.bank_transactions where bank_ref = 'P-OLD')" "true|A"
is "I11 payment_id записан в доп. сведения строки" "select extra->>'payment_id' from public.bank_transactions where bank_ref_line = '902'" "902"
psql -h $H -p $PT -U $U -d postgres -qAtX -c "drop database if exists $DB" >/dev/null 2>&1
echo "ИТОГО | пройдено $pass, провалено $fail"
[ $fail -eq 0 ]
