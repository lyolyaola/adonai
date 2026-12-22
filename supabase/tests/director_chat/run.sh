#!/bin/sh
# Проверка v130 на чистом локальном Postgres 16 (не на рабочей базе).
# Запуск: PG="psql -h HOST -p PORT -U postgres" sh run.sh
set -e
D=$(cd "$(dirname "$0")/../.." && pwd)
P="${PG:-psql} -X -q -v ON_ERROR_STOP=1"
$P -c "drop database if exists director_chat_test" -c "create database director_chat_test"
P="$P -d director_chat_test -At"
$P -f "$D/tests/director_chat/setup.sql"
$P -f "$D/ops/20261222_director_chat/rollback.sql" >/dev/null   # как сейчас в рабочей базе
echo "ДО:";    $P -c "set test.uid='00000000-0000-0000-0000-00000000000d'; select try('t_open_chat'), try('t_send_chat'), try('t_fb')"
$P -f "$D/migrations/20261222_director_chat.sql"
echo "ПОСЛЕ:"; $P -c "select app_private.ro_guard_all()" -c "set test.uid='00000000-0000-0000-0000-00000000000d'; select try('t_open_chat'), try('t_send_chat'), try('t_fb'), try('t_cash'), try('t_cp')"
echo "Ждём: ДО read_only x3; ПОСЛЕ 0, ok ok ok, read_only read_only"
