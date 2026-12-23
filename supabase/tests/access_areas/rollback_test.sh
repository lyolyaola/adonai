#!/bin/sh
# Проверка отката: копия с данными -> выдать права -> откат -> устройство как в рабочем, отозванное не вернулось.
cd /home/claude/acc
su postgres -c "psql -q -d postgres -c 'drop database if exists adrb with (force)' -c 'create database adrb template adcopy'"
su postgres -c "psql -q -v ON_ERROR_STOP=1 -d adrb" <<'S'
set app.access_rpc = 'on';
-- Админ: банк только смотрит, одна организация. Кассир: касса, одна касса. Директор: не всё.
insert into public.user_access (user_id, area, can_view, can_edit) values
 ('00000000-0000-0000-0000-0000000000a2','bank.journal',true,false),
 ('00000000-0000-0000-0000-0000000000a3','cash.journal',true,true),('00000000-0000-0000-0000-0000000000a3','cash.book',true,true),('00000000-0000-0000-0000-0000000000a3','cash.transfer',true,true),('00000000-0000-0000-0000-0000000000a3','ref.desks',true,true),
 ('00000000-0000-0000-0000-0000000000a4','bank.journal',true,false);
insert into public.user_scope (user_id, kind, ref) values ('00000000-0000-0000-0000-0000000000a2','company','00000000-0000-0000-0000-00000000c001'),
 ('00000000-0000-0000-0000-0000000000a3','company','*'),('00000000-0000-0000-0000-0000000000a3','desk','00000000-0000-0000-0000-00000000d001'),
 ('00000000-0000-0000-0000-0000000000a4','company','*');
update public.app_users set cash_desks = null where user_id = '00000000-0000-0000-0000-0000000000a3';
-- аудит Дота 06efaf2, п. 6: все документы склада и все организации, но только один склад — старый раздел «Склад» не остаётся.
-- Для сравнения второй человек: то же, но все склады — раздел остаётся.
delete from public.user_access where user_id in ('00000000-0000-0000-0000-0000000000a8', '00000000-0000-0000-0000-0000000000a9');
delete from public.user_scope where user_id in ('00000000-0000-0000-0000-0000000000a8', '00000000-0000-0000-0000-0000000000a9');
insert into public.user_access (user_id, area, can_view, can_edit)
  select u, a.code, true, a.editable from public.access_areas a, unnest(array['00000000-0000-0000-0000-0000000000a8', '00000000-0000-0000-0000-0000000000a9']::uuid[]) u where a.section = 'stock';
insert into public.user_scope (user_id, kind, ref) values ('00000000-0000-0000-0000-0000000000a9','company','*'), ('00000000-0000-0000-0000-0000000000a9','warehouse','W1'),
  ('00000000-0000-0000-0000-0000000000a8','company','*'), ('00000000-0000-0000-0000-0000000000a8','warehouse','*');
update public.app_users set sections = '{stock}', is_admin = false where user_id in ('00000000-0000-0000-0000-0000000000a8', '00000000-0000-0000-0000-0000000000a9');
S
su postgres -c "psql -q -v ON_ERROR_STOP=1 -d adrb -f ops/rollback.sql" 2>&1 | grep -v "^NOTICE" | tail -5
fail=0
for db in adbase adrb; do
  su postgres -c "psql -d $db -At" > /tmp/sig_$db.txt <<'S'
select 'f '||p.oid::regprocedure::text||' '||md5(pg_get_functiondef(p.oid))||' '||coalesce((select string_agg(x::text, ',' order by x::text) from unnest(p.proacl) x),'') from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private','storage')
union all select 'v '||c.oid::regclass::text||' '||md5(pg_get_viewdef(c.oid))||' '||coalesce(c.reloptions::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='v' and n.nspname in ('public','app_private','storage')
union all select 'p '||schemaname||'.'||tablename||' '||policyname||' '||md5(coalesce(permissive,'')||coalesce(roles::text,'')||coalesce(cmd,'')||coalesce(qual,'')||coalesce(with_check,'')) from pg_policies where schemaname in ('public','app_private','storage')
union all select 'g '||c.oid::regclass::text||' '||coalesce((select string_agg(x::text, ',' order by x::text) from unnest(c.relacl) x),'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','v','m') and n.nspname in ('public','app_private','storage')
union all select 't '||c.oid::regclass::text||' '||t.tgname from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where not t.tgisinternal and n.nspname in ('public','app_private','storage')
order by 1;
S
done
d=$(diff /tmp/sig_adbase.txt /tmp/sig_adrb.txt | grep '^[<>]' | grep -v ' public.\(user_access\|user_scope\|access_areas\)')
if [ -n "$d" ]; then echo "✗ устройство после отката отличается от рабочего:"; echo "$d" | head -20; fail=1; else echo "✓ после отката устройство базы совпадает с рабочим (функции, виды, политики, доступы, триггеры)"; fi
r=$(su postgres -c "psql -d adrb -At -c \"select string_agg(full_name||':'||array_to_string(sections,',')||':'||is_admin||':'||is_director||':'||coalesce(array_to_string(cash_desks,','),'все'), ' | ' order by user_id) from public.app_users where user_id in ('00000000-0000-0000-0000-0000000000a2','00000000-0000-0000-0000-0000000000a3','00000000-0000-0000-0000-0000000000a4','00000000-0000-0000-0000-0000000000a5','00000000-0000-0000-0000-0000000000a7')\"")
echo "  после отката: $r"
exp='Админ::false:false: | Кассир:cash:false:false:00000000-0000-0000-0000-00000000d001 | Директор::false:false: | Пустой::false:false: | Узкий::false:false:'
if [ "$r" = "$exp" ]; then echo "✓ откат не вернул отозванное: админ без «всё», кассир только с одной кассой, директор без «видит всё», у кого кассы не выданы — ни одной кассы"; else echo "✗ откат: ожидалось $exp"; fail=1; fi
r2=$(su postgres -c "psql -d adrb -At -c \"select string_agg(coalesce(array_to_string(sections,','),''), '|' order by user_id) from public.app_users where user_id in ('00000000-0000-0000-0000-0000000000a8','00000000-0000-0000-0000-0000000000a9')\"")
if [ "$r2" = "stock|" ]; then echo "✓ откат снимает то, что старая схема не выражает: склад W1 → без раздела «Склад», все склады → раздел остаётся"; else echo "✗ откат склада: ожидалось 'stock|', получено '$r2'"; fail=1; fi
exit $fail
