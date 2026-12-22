#!/bin/sh
# Параллельные запуски. Пока загрузчик работает (сессия держит его блокировку 8 с):
# загрузчик и расписание в другой сессии пропускают ход; миграция и откат ждут, пока он закончит.
# Последний шаг — настоящий откат (09_rollback.sql), его результат проверяет 04_rollback_check.sql.
set -e
cd "$(dirname "$0")"
P="psql ${PGURL:?нужен PGURL} -X -q -At -v ON_ERROR_STOP=1"
hold() { $P -c "begin; select pg_advisory_xact_lock(hashtextextended('adonai-bank-worker', 0)); select pg_sleep(8); commit;" >/dev/null & HOLDER=$!; sleep 2; }
waited() { # $1 — файл; выполняется одной транзакцией; должен ждать не меньше 4 с
  t0=$(date +%s); $P -1 -f "$1" >/dev/null; t1=$(date +%s)
  [ $((t1 - t0)) -ge 4 ] || { echo "ПРОВАЛ: $1 не ждал загрузчик ($((t1 - t0)) с)"; exit 1; }
  echo "ок: $(basename "$1") ждал загрузчик $((t1 - t0)) с и выполнился после него"
}
hold
W=$($P -c "select bank_private.sync_worker(5)->>'error'")
[ "$W" = "WORKER_BUSY" ] || { echo "ПРОВАЛ: загрузчик не остановился ($W)"; exit 1; }
echo "ок: второй загрузчик пропускает ход"
S=$($P -c "select bank_private.scheduled_sync()->>'skip'")
[ "$S" = "busy" ] || { echo "ПРОВАЛ: расписание не остановилось ($S)"; exit 1; }
echo "ок: расписание пропускает ход"
waited ../../migrations/20261222_bank_account_errors.sql
$P -f 01_branch_mock.sql >/dev/null   # миграция вернула настоящий bank_get — снова подменяем банк
wait $HOLDER
W=$($P -c "select coalesce(bank_private.sync_worker(5)->>'error', 'ok')")
[ "$W" = "ok" ] || { echo "ПРОВАЛ: после блокировки загрузчик не работает ($W)"; exit 1; }
echo "ок: после снятия блокировки загрузчик снова работает"
hold
waited ../../ops/20261222_bank/09_rollback.sql
wait $HOLDER
