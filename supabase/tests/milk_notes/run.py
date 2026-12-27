#!/usr/bin/env python3
"""Замечания заводу по молоку: python3 run.py <новая база> [шаблон]. Адреса, поставщики и цифры выдуманные, почта — заглушка в памяти. FAIL -> код 1."""
import json, os, subprocess, sys
DB, TPL = sys.argv[1], (sys.argv + ['qabase'])[2]; H = os.path.dirname(os.path.abspath(__file__)); R = H + '/../..'; bad = 0
def T(n, got, want=True):
    global bad; ok = got == want; bad += not ok; print(f"{'PASS' if ok else 'FAIL'} | {n}" + ('' if ok else f' | {got!r}, ждали {want!r}'), flush=True)
def sql(q, db=DB, f=None):
    r = subprocess.run(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', db] + (['-f', f] if f else []), input=None if f else q, text=True, capture_output=True)
    return 'ERR ' + r.stderr.strip().split('\n')[0] if r.returncode else r.stdout.strip()
sig = "select md5(string_agg(p.oid::regprocedure || pg_get_functiondef(p.oid) || coalesce(p.proacl::text, ''), '' order by p.oid::regprocedure::text collate \"C\")) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app_private') and p.prokind = 'f'"
T('новая база', sql(f'create database {DB} template {TPL}', 'postgres'), '')
have = lambda x: sql(f"select to_regclass('app_private.{x}') is not null") == 't'
if not have('milk_sync'): T('установлена 20261224_milk_sync', sql('', f=f'{R}/migrations/20261224_milk_sync.sql'), '')
if not have('digest_outbox'):   # обе вместе: вторая меняет функции первой
    for f in ('20261227060000_morning_digest', '20261227061000_digest_ledger'): T('установлена ' + f, sql('', f=f'{R}/migrations/{f}.sql'), '')
was = sql(sig); M = f'{R}/migrations/20261227070000_milk_notes.sql'; T('миграция дважды', [sql('', f=M), sql('', f=M)], ['', ''])
T('после установки выключено, адреса нет', sql('select enabled, mail_to from app_private.milk_note_settings'), 'f|')
O, W = '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000b1'; TO = 'zavod@test.invalid'
D0, NOW = sql("select (now() at time zone 'Europe/Kyiv')::date"), None
def at(day, t='08:05'): return sql(f"select (date '{D0}' + {day} + time '{t}') at time zone 'Europe/Kyiv'")
sql(f"""set session_replication_role = replica; insert into auth.users(id, email) values ('{O}','a1@test.invalid'),('{W}','b1@test.invalid') on conflict do nothing;
insert into public.app_users(user_id, role, full_name, status, email, sections) values ('{O}','owner','Власниця','active','a1@test.invalid','{{}}'),('{W}','member','Молоко','active','b1@test.invalid','{{}}') on conflict do nothing;
insert into public.user_access(user_id, area, can_view, can_edit) select '{W}', a, true, true from unnest(array['milk.docs','milk.check']) a on conflict do nothing;
update app_private.digest_settings set mail_user = 'firma@test.invalid', site = 'https://site.invalid/adonai/', send_url = 'https://site.invalid/f', enabled = false where id = 1""")
def fresh(ok=True): return sql(f"""insert into app_private.milk_check_state(id, ran_at, onec_docs, onec_last_at, onec_last_day, src_rows, src_last_day, entry_rows, skipped, incomplete) values (1, now(), 5, now(), '{D0}', 5, '{D0}', 0, false, 0) on conflict (id) do update set ran_at = now(), onec_last_at = now(), skipped = false;
 update app_private.milk_sync set mode = 'auto', err = null, seen_at = {'now()' if ok else "now() - interval '9 hours'"}; update app_private.milk_sync_tab set hold = null, live_digest = ok_digest""")
def chk(key, who, day, kind, ck, cs, tk, ts, src='таблица', hours=40, status='open', docs='Т-1'):
    return sql(f"insert into app_private.milk_check(key, partner_name, day, docs, c_kg, c_sum, t_kg, t_sum, t_src, kind, sig, status, updated_at) values ('{key}', '{who}', date '{D0}' - {day}, '{docs}', {ck}, {cs}, {tk}, {ts}, '{src}', '{kind}', md5('{ck}{cs}{tk}{ts}'), '{status}', now() - interval '{hours} hours') on conflict (key) do update set c_sum = excluded.c_sum, sig = excluded.sig, status = excluded.status, updated_at = excluded.updated_at")
def who(u, p):
    return sql(f"set role authenticated; select set_config('request.jwt.claims', '{{\"sub\":\"{u}\",\"role\":\"authenticated\"}}', false), set_config('request.jwt.claim.sub', '{u}', false); select public.milk_notes('{json.dumps(p)}')").split('\n')[-1]
def send(now, mode=''):
    r = subprocess.run(['node', R + '/tests/digest/send.mjs', DB, now, mode], capture_output=True, text=True); return json.loads(r.stdout) if r.returncode == 0 and r.stdout else {'err': r.stderr[-400:]}
prep = lambda now: sql(f"select app_private.digest_prepare('{now}')"); last = lambda: sql("select status || '|' || coalesce(items::text, '') from app_private.digest_outbox where kind = 'milk' order by id desc limit 1")
T('данные', [fresh()] + [chk(f'P1|{i}', 'Ферма <b>Тестова</b>', i, 'цена', 1000, 21000, 1000, 20000) for i in (1, 2, 3)] + [chk('P2|1', 'Маршрут Зразок', 1, 'вес', 1007.5, 10075, 1000, 10000), chk('P3|1', 'Свіжа', 1, 'вес', 10, 1, 20, 1, hours=2), chk('P4|1', 'Перевірена', 1, 'вес', 10, 1, 20, 1, status='ok'), chk('P20|1', 'Двічі', 1, 'возможный повтор', 10, 1, 20, 1), chk('P5|1', 'Стара', 90, 'вес', 10, 1, 20, 1), chk('P6|1', 'Без документа', 1, 'нет в один-эс', 'null', 'null', 20, 1)], [''] * 10)
# права и настройка
T('сотруднику настройка закрыта', 'owner_only' in who(W, {}) and 'owner_only' in who(W, {'action': 'save', 'to': TO, 'enabled': True}))
T('выключено: письмо не готовится', [prep(at(0)), sql("select count(*) from app_private.digest_outbox")], ['0', '0'])
T('включить без адреса или с двумя адресами нельзя', ['need_mail' in who(O, {'action': 'save', 'enabled': True}), 'bad_mail' in who(O, {'action': 'save', 'to': 'a@b.c, d@e.f', 'enabled': True}), 'bad_mail' in who(O, {'action': 'save', 'to': 'a@b.c\\nBcc: x@y.z', 'enabled': True})], [True] * 3)
F = sql(f"select date '{D0}' - 30"); s = json.loads(who(O, {'action': 'save', 'to': TO, 'from': F, 'enabled': True}))
T('владелец включил и видит текст будущего письма', [s['enabled'], s['to'], s['mail']['n'], s['ready'], s['hold']], [True, TO, 4, True, None])
t = s['mail']['text'].replace('\u00a0', ' '); print(t)
T('цена: одна строка на поставщика, обе цены и разница', 'поставок: 3. Ціна за кг у середньому: у таблиці 20,00 ₴, в 1С 21,00 ₴. Сума: у таблиці 60 000,00 ₴, в 1С 63 000,00 ₴, різниця 3 000,00 ₴.' in t)
T('вес: поставка, оба веса, документ', 'Вага: у таблиці 1 000,0 кг, в 1С 1 007,5 кг. Документ 1С: Т-1.' in t)
T('свежее, проверенное, старое и ненужное не попало', [x for x in ('Свіжа', 'Перевірена', 'Стара', 'Без документа') if x in t], [])
T('подпись: фирма и что писал агент', t.endswith('З повагою,\nТОВ Адонай\n\nЛист підготував ШІ-агент Claude'))
# отправка общей очередью, сводка при этом выключена
T('ночью не готовится', prep(at(0, '03:00')), '0'); prep(at(0)); prep(at(0)); T('в очереди одно письмо', sql("select count(*) from app_private.digest_outbox"), '1')
fresh(False); T('таблица устарела: ждём, не пишем', [send(at(0))['box'], last()], [[], 'queued|']); fresh()
r = send(at(0), 'temp'); T('почта занята: повтор позже, письма нет', [r['out']['retry'], last()], [1, 'queued|4'])
r = send(at(0, '09:30')); b = r['box'][0]; T('письмо ушло одно, на один адрес', [len(r['box']), b['to'], b['subject'].startswith('Молоко: таблиця і 1С не збігаються'), last()], [1, TO, True, 'sent|4'])
T('в письме нет чужой разметки', '<b>' not in b['html'] and '&lt;b&gt;Тестова' in b['html'])
T('второй раз в тот же день не шлём', [prep(at(0, '10:00')), send(at(0, '10:00'))['box']], ['0', []])
fresh(); T('назавтра об этом же не пишем', [prep(at(1)), json.loads(who(O, {}))['mail']], ['0', None])
chk('P2|1', 'Маршрут Зразок', 1, 'вес', 1007.5, 10999, 1000, 10000, hours=40); prep(at(1)); r = send(at(1)); T('цифры изменились и снова не сходятся: только эта строка', [len(r['box']), 'Маршрут' in r['box'][0]['text'], 'Ферма' in r['box'][0]['text']], [1, True, False])
chk('P7|1', 'Нова', 2, 'вес', 5, 1, 9, 1); prep(at(2)); sql("update app_private.milk_check set status = 'gone' where key = 'P7|1'"); T('исправили до отправки: письма нет', [send(at(2))['box'], last()], [[], 'skipped|'])
chk('P8|1', 'Нова 2', 2, 'вес', 5, 1, 9, 1); prep(at(3)); r = send(at(3), 'crash'); r = send(at(3, '08:30')); T('связь пропала посреди письма: неизвестно, второй раз не шлём', [r['box'], last()], [[], 'unknown|1'])
chk('P9|1', 'Нова 3', 2, 'вес', 5, 1, 9, 1); prep(at(4)); r = send(at(4), 'perm'); T('адрес не принял: не ушло, расхождение не забыто', [last(), prep(at(5))], ['failed|1', '0']); T('на следующий день письмо снова в очереди', last(), 'queued|')
sql("insert into vault.secrets select 1 where false"); k = sql("select vault.create_secret(repeat('ab', 32), 'adonai_digest_key', 'тест')")
if not k.startswith('ERR'):
    r = send(at(5), 'mail:ok'); T('настоящий протокол почты: одно письмо, тема и текст целы', [r.get('status'), len(r.get('box', [])), (r.get('box') or [{}])[0].get('to'), 'ШІ-агент Claude' in (r.get('box') or [{}])[0].get('text', '')], [200, 1, TO, True])
else: print('не проверялось: настоящий протокол почты, в этой базе нет Vault')
sql("update app_private.digest_settings set enabled = true, only_users = null"); T('сводка сотрудникам рядом работает', int(prep(at(6)) or 0) >= 0 and sql("select count(*) filter (where kind = 'digest' and user_id is null) from app_private.digest_outbox"), '0')
T('возврат письма выключает отправку', [sql("update app_private.digest_outbox set provider_id = 'x1' where id = (select max(id) from app_private.digest_outbox where kind = 'milk' and status = 'sent')"), sql("select app_private.digest_delivery('x1', 'bounced')"), sql('select enabled, last_err from app_private.milk_note_settings')], ['', 'bounced', 'f|bounced'])
T('в журнале регистрации — включение, без адреса', [sql("select count(*) from public.audit_log where action = 'milk_notes_on'"), sql(f"select count(*) from public.audit_log where to_jsonb(audit_log)::text like '%{TO}%'")], ['1', '0'])
T('данные сверки и цены не менялись', sql("select t_sum, c_sum from app_private.milk_check where key = 'P1|1'"), '20000|21000')
T('напрямую закрыто', all('permission denied' in sql(f"set role authenticated; {q}") for q in ('select * from app_private.milk_note_settings', 'select app_private.milk_note_mail()', 'select app_private.milk_note_next()')))
T('откат возвращает функции как были', [sql('', f=f'{R}/ops/milk_notes/rollback.sql'), sql(sig) == was, have('milk_note_item')], ['', True, False])
print(f'Итог: не прошло {bad}'); sys.exit(1 if bad else 0)
