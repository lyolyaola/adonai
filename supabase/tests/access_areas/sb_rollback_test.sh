#!/bin/sh
# Откат на стенде Supabase: устройство как в рабочей базе (сигнатура до миграций), отозванное не вернулось.
cd /home/claude/acc
export PGHOST=127.0.0.1 PGPORT=54322 PGPASSWORD=postgres PGDATABASE=postgres
./sb_build.sh >/dev/null && psql -U postgres -At -f tests/sig.sql > /tmp/sb_sig_base.txt
./sb_build.sh mig/05_onec_doc_fields_from_other_thread.sql /home/claude/adonai/supabase/migrations/20261223_access_areas.sql $DOCS_MIG >/dev/null
psql -q -U supabase_admin -v ON_ERROR_STOP=1 -c "set session_replication_role=replica" -f tests/seed_noauth.sql >/dev/null
sed -n '/^su postgres -c "psql -q -v ON_ERROR_STOP=1 -d adrb" <<.S.$/,/^S$/p' tests/rollback_test.sh | sed '1d;$d' > /tmp/rb_setup.sql
psql -q -U postgres -v ON_ERROR_STOP=1 -f /tmp/rb_setup.sql >/dev/null
psql -q -U postgres -v ON_ERROR_STOP=1 -f ops/rollback.sql 2>&1 | grep -v NOTICE | tail -3
# затем откат треда «Документы» (их порядок: после отката прав)
[ -n "$DOCS_RB" ] && psql -q -U postgres -v ON_ERROR_STOP=1 -f "$DOCS_RB" 2>&1 | grep -v NOTICE | tail -3
psql -U postgres -At -f tests/sig.sql > /tmp/sb_sig_rb.txt
fail=0
# app_private.acc_json — функция треда «Документы» (их миграция после нашей), откат прав её не трогает
d=$(diff /tmp/sb_sig_base.txt /tmp/sb_sig_rb.txt | grep '^[<>]' | grep -v 'app_private.acc_json(jsonb)')
if [ -n "$d" ]; then echo "✗ стенд: после отката устройство отличается от рабочего:"; echo "$d" | head -20; fail=1; else echo "✓ стенд Supabase: после отката функции, виды, политики, доступы и триггеры как в рабочей базе"; fi
r=$(psql -U postgres -At -c "select string_agg(full_name||':'||array_to_string(sections,',')||':'||is_admin||':'||is_director||':'||coalesce(array_to_string(cash_desks,','),'все'), ' | ' order by user_id) from public.app_users where user_id in ('00000000-0000-0000-0000-0000000000a2','00000000-0000-0000-0000-0000000000a3','00000000-0000-0000-0000-0000000000a4','00000000-0000-0000-0000-0000000000a5','00000000-0000-0000-0000-0000000000a7')")
exp='Админ::false:false: | Кассир:cash:false:false:00000000-0000-0000-0000-00000000d001 | Директор::false:false: | Пустой::false:false: | Узкий::false:false:'
if [ "$r" = "$exp" ]; then echo "✓ стенд Supabase: откат не вернул отозванное"; else echo "✗ стенд: ожидалось $exp, получилось $r"; fail=1; fi
exit $fail
