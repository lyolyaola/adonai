#!/usr/bin/env python3
"""Обработка для первой пробы в один-эс: тот же модуль, но в нём уже лежит один ордер. python3 sdelat_probu.py <ордер.txt из proba_odin_order.sql> <куда положить>
Она умеет только одно: спросить и записать ОДИН непроведённый документ. Результат в репозиторий не класть: в нём ключи базы."""
import os, re, sys
here = os.path.dirname(os.path.abspath(__file__)); m = open(os.path.join(here, 'AdonaiOrdera_form_module.txt'), encoding='utf-8').read(); q = open(sys.argv[1], encoding='utf-8').read().strip().split('\n')
f = dict(x.split('=', 1) for x in q); bad = [k for k in ('doc', 'ver', 'meta', 'vid', 'date', 'sum', 'kassa', 'org', 'cp', 'dept', 'item', 'sample', 'bux') if not f.get(k)]
if bad or q[-1] != 'done=1' or q.count('end=') != 1 or f['sum'] != '1.00' or not f['comment'].startswith('Адонай ПРОБА') or any('"' in x or x != x.strip() for x in q): sys.exit(f'ордер для пробы не годится: {bad or "формат"}')
for k in ('kassa', 'org', 'cp', 'dept', 'item', 'sample'):
    if not re.fullmatch(r'(Справочник|Документ)\.[А-Яа-яЁё]+:[0-9a-f-]{36}', f[k]): sys.exit('непонятная ссылка: ' + k)
a = 'Функция ВшитыйОрдер()\n\tВозврат "";\n'; assert m.count(a) == 1
open(sys.argv[2], 'w', encoding='utf-8').write(m.replace(a, 'Функция ВшитыйОрдер()\n\tВозврат "' + '\n\t|'.join(q) + '";\n')); print('готово')
