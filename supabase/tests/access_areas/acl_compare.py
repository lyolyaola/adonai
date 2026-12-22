#!/usr/bin/env python3
"""Сравнить доступы (функции, таблицы) стенда с рабочей базой (prod_acl.txt). Роль backup_reader на стенде не создаётся — её строки не сравниваются."""
import re, sys
def norm(path):
    out = {}
    for l in open(path):
        l = l.rstrip('\n')
        if not l: continue
        if l.endswith(' '): k, acl = l[:-1], ''
        else: k, _, acl = l.rpartition(' ')
        acl = ','.join(a for a in acl.split(',') if a and not a.startswith('backup_reader='))
        if acl == '': acl = '=X/postgres,postgres=X/postgres' if k.startswith('f ') else 'NULL'
        out[k] = acl
    return out
p, s = norm(sys.argv[1]), norm(sys.argv[2])
diff = [(k, p.get(k), s.get(k)) for k in sorted(set(p) | set(s)) if p.get(k) != s.get(k)]
for d in diff: print(*d, sep=' | ')
print(f'различий: {len(diff)}')
sys.exit(1 if diff else 0)
