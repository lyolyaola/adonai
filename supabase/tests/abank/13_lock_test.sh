#!/bin/sh
# Откат ждёт идущую запись: сессия A держит запись (FOR SHARE на выключателе), сессия B (откат) не проходит, пока A не закончит.
P="psql -h /tmp -p 5499 -U postgres -d t -qAt"
$P -c "update bank_private.abank_switch set stage = 2; update bank_private.abank_allowed set enabled = (tax_id='45672673'); update bank_private.abank_tokens set disabled = false" >/dev/null
( echo "begin; select bank_private.abank_need(2, '45672673'); select pg_sleep(3); commit;" | $P >/dev/null ) &
sleep 1
out=$($P -c "set lock_timeout = '1s'; update bank_private.abank_switch set stage = 0" 2>&1)
wait
case "$out" in *"lock timeout"*) echo "L1 ok: откат ждал идущую запись";; *) echo "L1 FAIL: $out"; exit 1;; esac
$P -c "update bank_private.abank_switch set stage = 0" >/dev/null && echo "L2 ok: после окончания записи откат прошёл"
