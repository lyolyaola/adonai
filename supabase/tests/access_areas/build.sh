#!/bin/sh
set -e
P="su postgres -c"
$P "psql -q -c 'drop database if exists adcopy' -c 'create database adcopy'"
$P "psql -q -v ON_ERROR_STOP=1 -d adcopy -f /home/claude/acc/stubs.sql"
$P "psql -q -v ON_ERROR_STOP=1 -d adcopy -c 'create schema zz; create table zz.ddl (ord int, k text, nm text, d text, done boolean default false, err text, id serial)' -c \"\\copy zz.ddl(ord,k,nm,d) from '/home/claude/acc/ddl_rows.tsv'\""
cat > /tmp/run.sql <<'SQL'
set check_function_bodies = off;
do $$
declare r record; pass int; n int;
begin
  for pass in 1..8 loop
    n := 0;
    for r in select * from zz.ddl where not done order by ord, id loop
      begin
        execute r.d;
        update zz.ddl set done = true, err = null where id = r.id; n := n + 1;
      exception when others then
        update zz.ddl set err = sqlerrm where id = r.id;
      end;
    end loop;
    raise notice 'pass % applied %', pass, n;
    exit when n = 0;
  end loop;
end $$;
select k, count(*) filter (where done) ok, count(*) filter (where not done) bad from zz.ddl group by k order by min(ord);
SQL
chmod a+r /tmp/run.sql
$P "psql -d adcopy -f /tmp/run.sql"
