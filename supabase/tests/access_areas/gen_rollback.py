#!/usr/bin/env python3
"""Собирает ops/rollback.sql: возврат к старой схеме прав (как в adbase), без возврата отозванного.
Сравнивает adbase (рабочая структура) и adnew (после миграции, без тестовых данных)."""
import subprocess, json

def q(db, sql):
    out = subprocess.run(['su', 'postgres', '-c', f'psql -d {db} -At -F "\x1f" -R "\x1e" -f -'], input=sql, capture_output=True, text=True, check=True).stdout
    return [r.strip('\n').split('\x1f') for r in out.split('\x1e') if r.strip()]

SCH = "('public','app_private','storage')"
FN = f"""select p.oid::regprocedure::text, md5(pg_get_functiondef(p.oid)), coalesce(p.proacl::text,''), n.nspname
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in {SCH} and p.prokind in ('f','p')"""
old = {r[0]: r for r in q('adbase', FN)}
new = {r[0]: r for r in q('adnew', FN)}
out = ["-- Откат прав доступа к старой схеме (сгенерировано gen_rollback.py из рабочей структуры).",
       "-- Порядок: 1) сузить старые галочки до того, что выдано сейчас; 2) вернуть функции, виды, политики, доступы; 3) убрать новые таблицы.",
       "-- Отозванное не возвращается: старая галочка остаётся, только если сейчас есть право на этот раздел.",
       "begin;", "set local check_function_bodies = off;", ""]

out.append(open('/home/claude/acc/ops/rollback_narrow.sql').read())

# функции: вернуть старый текст и права
changed = [k for k in old if k in new and (old[k][1] != new[k][1] or old[k][2] != new[k][2])]
added = [k for k in new if k not in old]
if changed:
    lst = ','.join("'" + k.replace("'", "''") + "'::regprocedure" for k in changed)
    for sig, d, acl in q('adbase', f"select p.oid::regprocedure::text, pg_get_functiondef(p.oid), coalesce(p.proacl::text,'') from pg_proc p where p.oid in ({lst}) order by 1"):
        out.append(d.rstrip() + ';')
        g = q('adbase', f"""select case when a.grantee = 0 then 'public' else quote_ident(r.rolname) end from pg_proc p, aclexplode(p.proacl) a
              left join pg_roles r on r.oid = a.grantee where p.oid = '{sig.replace("'", "''")}'::regprocedure and a.privilege_type = 'EXECUTE'""")
        out.append(f"revoke all on function {sig} from public, anon, authenticated, service_role;")
        if not acl:
            out.append(f"grant execute on function {sig} to public;")
        for (who,) in g:
            out.append(f"grant execute on function {sig} to {who};")
out.append("")

# виды: вернуть старый текст и режим
VW = f"""select c.oid::regclass::text, md5(pg_get_viewdef(c.oid)), coalesce(c.reloptions::text,''), coalesce(c.relacl::text,'')
  from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind = 'v' and n.nspname in {SCH}"""
ov = {r[0]: r for r in q('adbase', VW)}; nv = {r[0]: r for r in q('adnew', VW)}
for k in sorted(ov):
    if k in nv and ov[k][1:3] != nv[k][1:3]:
        (d,) = q('adbase', f"select pg_get_viewdef('{k}'::regclass)")[0]
        out.append(f"create or replace view {k} as {d.rstrip().rstrip(';')};")
        out.append(f"alter view {k} reset (security_invoker, security_barrier);")
        if ov[k][2]:
            out.append(f"alter view {k} set ({ov[k][2].strip('{}')});")

# политики: убрать новые/изменённые, вернуть старые
PO = f"""select schemaname||'.'||tablename, policyname, md5(coalesce(permissive,'')||coalesce(roles::text,'')||coalesce(cmd,'')||coalesce(qual,'')||coalesce(with_check,''))
  from pg_policies where schemaname in {SCH}"""
op = {(r[0], r[1]): r[2] for r in q('adbase', PO)}; np_ = {(r[0], r[1]): r[2] for r in q('adnew', PO)}
for (t, n) in sorted(set(np_) - set(op)) + sorted(k for k in op if k in np_ and op[k] != np_[k]):
    if t.split('.')[1] in ('access_areas', 'user_access', 'user_scope'):
        continue
    out.append(f'drop policy if exists "{n}" on {t};')
for (t, n) in sorted(k for k in op if k not in np_ or op[k] != np_[k]):
    s, tb = t.split('.')
    (d,) = q('adbase', f"""select format('create policy %I on %I.%I as %s for %s to %s%s%s', policyname, schemaname, tablename, permissive, cmd,
        array_to_string(roles, ', '), coalesce(' using (' || qual || ')', ''), coalesce(' with check (' || with_check || ')', ''))
        from pg_policies where schemaname = '{s}' and tablename = '{tb}' and policyname = '{n.replace("'", "''")}'""")[0]
    out.append(d + ';')

# доступ к таблицам и видам
TA = f"""select c.oid::regclass::text, coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r','v','m') and n.nspname in {SCH}"""
ot = dict(q('adbase', TA)); nt = dict(q('adnew', TA))
# права на таблицы берём из рабочей базы (prod_acl.txt, PostgreSQL 17): в копии PostgreSQL 16 нет права MAINTAIN (буква m)
LET = {'a': 'insert', 'r': 'select', 'w': 'update', 'd': 'delete', 'D': 'truncate', 'x': 'references', 't': 'trigger'}
PACL = {}
for l in open('/home/claude/acc/tests/prod_acl.txt'):
    l = l.rstrip('\n')
    if l.startswith('g '):
        k, _, acl = l[2:].rpartition(' ') if not l.endswith(' ') else (l[2:-1], '', '')
        PACL[k] = acl
for k in sorted(ot):
    if k in nt and ot[k] != nt[k]:
        key = k if '.' in k else 'public.' + k
        out.append(f"revoke all on {k} from anon, authenticated;")
        for item in PACL.get(key, '').split(','):
            who, _, rest = item.partition('=')
            if who not in ('anon', 'authenticated'): continue
            letters = rest.split('/')[0]
            privs = [LET[c] for c in letters if c in LET]
            if privs: out.append(f"grant {', '.join(privs)} on {k} to {who};")
            if 'm' in letters:
                out.append(f"do $m$ begin if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on {k} to {who}'; end if; end $m$;")

# триггеры, добавленные миграцией на старые таблицы
TR = f"""select c.oid::regclass::text, t.tgname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
  where not t.tgisinternal and n.nspname in {SCH}"""
otr = set(map(tuple, q('adbase', TR))); ntr = set(map(tuple, q('adnew', TR)))
for t, n in sorted(ntr - otr):
    if t.split('.')[-1] in ('access_areas', 'user_access', 'user_scope'):
        continue
    out.append(f'drop trigger if exists "{n}" on {t};')

# новые виды, функции, таблицы
for k in sorted(set(nv) - set(ov)):
    out.append(f"drop view if exists {k};")
out.append("drop table if exists public.user_scope, public.user_access, public.access_areas;")
for k in sorted(added):
    out.append(f"drop function if exists {k};")
out += [
        "insert into public.audit_log (section, action, note) values ('site', 'access_rollback', 'Права доступа возвращены к старой схеме; отозванное не возвращалось');",
        "commit;"]
open('/home/claude/acc/ops/rollback.sql', 'w').write('\n'.join(out) + '\n')
print(len(changed), 'функций вернуть,', len(added), 'убрать; видов', sum(1 for k in ov if k in nv and ov[k][1:3] != nv[k][1:3]), '; политик',
      len(set(np_) ^ set(op)) + sum(1 for k in op if k in np_ and op[k] != np_[k]))
