#!/bin/sh
# Совместимая копия с настоящим входом: локальный Supabase (PostgreSQL 17, GoTrue, PostgREST, storage),
# устройство рабочей базы без данных (ddl_rows.tsv), затем миграции. Рабочую базу не трогает.
# Запуск: ./sb_build.sh [файлы миграций по порядку]
set -e
cd /home/claude/acc
SB=/home/claude/sb
export PGHOST=127.0.0.1 PGPORT=54322 PGPASSWORD=postgres PGDATABASE=postgres
(cd $SB/proj && SUPABASE_TELEMETRY_DISABLED=1 DO_NOT_TRACK=1 $SB/bin/supabase db reset --local --no-seed >/tmp/sb_reset.log 2>&1) || { tail -5 /tmp/sb_reset.log; exit 1; }
sleep 3
psql -q -U supabase_admin -v ON_ERROR_STOP=1 <<'SQL'
create extension if not exists http with schema extensions;
create extension if not exists pg_cron;
grant usage on schema cron to postgres;
grant all on all tables in schema cron to postgres;
SQL
# устройство рабочей базы — от имени postgres, как в рабочей (владелец объектов тот же)
psql -q -U postgres -v ON_ERROR_STOP=1 -c "create schema zz; create table zz.ddl (ord int, k text, nm text, d text, done boolean default false, err text, id serial)" \
  -c "\copy zz.ddl(ord,k,nm,d) from '/home/claude/acc/ddl_rows.tsv'"
psql -q -U postgres <<'SQL'
set check_function_bodies = off;
do $$
declare r record; pass int; n int;
begin
  for pass in 1..8 loop
    n := 0;
    for r in select * from zz.ddl where not done and k <> 'schema' or (k = 'schema' and not done) order by ord, id loop
      begin
        execute r.d;
        update zz.ddl set done = true, err = null where id = r.id; n := n + 1;
      exception when others then
        update zz.ddl set err = sqlerrm where id = r.id;
      end;
    end loop;
    exit when n = 0;
  end loop;
end $$;
SQL
# у Supabase права по умолчанию дают anon/authenticated/service_role доступ ко всему новому; в рабочей базе их сняли.
# Снимаем всё и повторяем права из снимка (grant_fn, grant_tbl, grant_col), чтобы доступы совпали с рабочими.
psql -q -U postgres -v ON_ERROR_STOP=1 <<'SQL'
do $$ declare r record; begin
  for r in select p.oid::regprocedure f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname in ('public','app_private','bank_private','backup_private','adonai_dev') and p.prokind in ('f','p')
              and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', r.f);
  end loop;
  for r in select c.oid::regclass t from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname in ('public','app_private','bank_private','backup_private','adonai_dev') and c.relkind in ('r','v','m','S','p') loop
    execute format('revoke all on %s from anon, authenticated, service_role', r.t);
  end loop;
  for r in select d from zz.ddl where k in ('grant_fn', 'grant_tbl', 'grant_col') order by ord, id loop
    execute r.d;
  end loop;
end $$;
SQL
psql -At -U postgres -c "select 'устройство: '||count(*) filter (where done)||' применено, '||count(*) filter (where not done)||' не применилось' from zz.ddl"
psql -At -U postgres -c "select k, left(nm, 60), left(err, 120) from zz.ddl where not done order by ord limit 40" > /tmp/sb_ddl_bad.txt
# вход создаёт строку app_users, хранилище — как в рабочей базе (от имени администратора базы: таблицы auth и storage не наши)
psql -q -U supabase_admin -v ON_ERROR_STOP=1 -f /home/claude/acc/tests/prod_storage.sql
for f in "$@"; do
  out=$(psql -q -U postgres -v ON_ERROR_STOP=1 -f "$f" 2>&1) || { echo "[$(basename $f)] ОШИБКА"; echo "$out" | tail -5; exit 1; }
  echo "[$(basename $f)] ок"
done
