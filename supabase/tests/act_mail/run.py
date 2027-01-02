#!/usr/bin/env python3
"""ACT-MAIL: контакты контрагента, акт один-эс, отметка об отправке, права, откат. Всё вымышлено. python3 run.py <база> <шаблон>"""
import os, sys; from qalib import *
H = os.path.dirname(os.path.abspath(__file__)); R = H + '/../..'; D = sys.argv[1] if len(sys.argv) > 1 else 'actmail'
clone(D, sys.argv[2] if len(sys.argv) > 2 else 'tpl')
fp = "select count(*), md5(string_agg(p.oid::regprocedure::text || md5(pg_get_functiondef(p.oid)) || coalesce(p.proacl::text, ''), ',' order by p.oid::regprocedure::text)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app_private') and p.prokind = 'f'"
q = lambda s: psql(D, s); new = psql(D, "select to_regclass('app_private.cp_contacts') is null") == 't'; before = q(fp)
if new: load(D, R + '/migrations/20270101210000_act_mail.sql')
load(D, '/qa/tests/seed_stand.sql'); load(D, H + '/seed.sql')
A = lambda fn, p, u='a1': rpc(D, u, fn, p)
def keep(fn, p, u='a1'):   # то же, но с записью
    c = json.dumps({'sub': U(u), 'role': 'authenticated'}); o = q(f"select set_config('request.jwt.claims', '{c}', false), set_config('request.jwt.claim.sub', '{U(u)}', false); set role authenticated; select to_jsonb(public.{fn}($j${json.dumps(p, ensure_ascii=False)}$j$::jsonb))")
    return o if o.startswith('ERR') else json.loads(o.split('\n')[-1] or 'null')
srv = lambda fn, p: json.loads(q(f"set role service_role; select public.{fn}($j${json.dumps(p, ensure_ascii=False)}$j$::jsonb)") or 'null')

# 1. Права
calls = [('cp_mail_card', {'cp': 9401}), ('cp_contact_save', {'cp': 9401, 'value': 'x@y.invalid'}), ('cp_contact_del', {'id': 1}), ('cp_act_doc', {'cp': 9401, 'act': 'ACT1'}), ('cp_act_take', {'cp': 9401, 'act': 'ACT1'})]
T('сотрудник и директор: всё закрыто', [all('not_allowed' in str(A(f, p, u)) for f, p in calls) for u in ('c1', 'c3', 'b2')], [True] * 3)
T('без входа: всё закрыто', all('permission denied' in str(A(f, p, None)) for f, p in calls), True)
T('итог отправки и адрес ящика человеку не даются, даже владельцу', ['permission denied' in str(A('cp_act_done', {'id': 1, 'status': 'sent'})), 'permission denied' in as_user(D, 'a1', 'select public.act_mail_from()')], [True, True])
T('таблицы напрямую закрыты', ['permission denied' in as_user(D, 'a1', f'select * from app_private.{t}') for t in ('cp_contacts', 'cp_act_sends')], [True, True])

# 2. Карточка
c = A('cp_mail_card', {'cp': 9401}); h = [(x['kind'], x['value'], x['who'], x['src']) for x in c['hints']]
T('найдено: почта из писем, телефон с именем из один-эс; внутренний номер и свой ящик не предложены', h, [('email', 'buh@zrazok.invalid', 'Бухгалтерія Зразок', 'mail'), ('phone', '+380501112233', 'Олена', 'onec')])
T('время данных один-эс: последняя удачная загрузка обработки', c['at_1c'][:16], '2026-12-31T13:17')
T('акты: новый первым; после даты акта документы сочтены по его договору', [(a['no'], a['agreed'], a['later'], float(a['bal'])) for a in c['acts']], [('ТЕСТ0001', True, 1, 0.0), ('ТЕСТ0000', False, 4, 300.0)])
T('внутренний комментарий один-эс на страницу не идёт', 'ВНУТР' in json.dumps(c, ensure_ascii=False), False)
c = A('cp_mail_card', {'cp': 9402}); T('акта нет: контрагент в один-эс есть', [c['acts'], c['in_1c'], c['contacts']], [[], True, []]); T('контрагента нет в один-эс', A('cp_mail_card', {'cp': 9403})['in_1c'], False); T('нет такой карточки', A('cp_mail_card', {'cp': 1}), None)
T('почта соседа из один-эс в нижнем регистре', [x['value'] for x in A('cp_mail_card', {'cp': 9404})['hints']], ['sosed@test.invalid'])

# 3. Контакты
T('почта сохранена', [keep('cp_contact_save', {'cp': 9401, 'value': ' Buh@Zrazok.invalid ', 'who': 'Бухгалтер', 'source': 'mail'})[k] for k in ('kind', 'value', 'who')], ['email', 'buh@zrazok.invalid', 'Бухгалтер'])
T('телефон разными видами — один номер, имя не стёрлось', [keep('cp_contact_save', {'cp': 9401, 'value': v})['value'] for v in ('050 111 22 33 Олена', '+38 (050) 111-22-33', '0501112233')] + [q("select count(*), max(who) from app_private.cp_contacts where kind='phone'")], ['+380501112233'] * 3 + ['1|Олена'])
T('мусор не сохраняется', [str(A('cp_contact_save', {'cp': 9401, 'value': v}))[:40].split('ERROR:')[-1].strip() for v in ('a@b', 'a@b.c, d@e.f', '12-15', '', 'x')], ['bad_email', 'bad_email', 'bad_phone', 'bad_phone', 'bad_phone'])
c = A('cp_mail_card', {'cp': 9401}); T('сохранённое больше не предлагается', [len(c['contacts']), c['hints']], [2, []])
put = lambda frm, gm: q(f"select public.mail_sync_put('{json.dumps({'items': [{'gm': gm, 'uid': 9, 'at': '2026-12-30T10:00:00Z', 'from': frm, 'to': ['firma@test.invalid'], 'subject': 'лист', 'files': []}]})}'::jsonb); select coalesce(counterparty_id::text, 'нет') from app_private.mail_msgs where gm_id = '{gm}'").split('\n')[-1]
keep('cp_contact_save', {'cp': 9402, 'value': 'new@cp.invalid'}); T('новое письмо с сохранённого адреса само относится к контрагенту', put('new@cp.invalid', '51'), '9402')
keep('cp_contact_save', {'cp': 9402, 'value': 'two@cp.invalid'}); keep('cp_contact_save', {'cp': 9404, 'value': 'two@cp.invalid'}); T('адрес у двух контрагентов: не гадаем', put('two@cp.invalid', '52'), 'нет'); T('незнакомый адрес: как раньше', put('zzz@cp.invalid', '53'), 'нет')
i = q("select id from app_private.cp_contacts where value='two@cp.invalid' and counterparty_id=9404"); T('контакт убран', [keep('cp_contact_del', {'id': int(i)}), keep('cp_contact_del', {'id': int(i)})], [True, False])

# 4. Документ
d = A('cp_act_doc', {'cp': 9401, 'act': 'ACT1'})
T('строки по порядку один-эс, стороны полные, коды юрлиц', [d['no'], d['from'], d['to'], d['org'], d['org_code'], d['cp_code'], [r['name'] for r in d['ours']], [float(r['c']) for r in d['theirs']], d['contract']], ['ТЕСТ0001', '2026-07-01', '2026-09-11', 'ТОВ Приклад', '11111111', '30000401', ['Продаж (28.07.2026)', 'Оплата (28 від 03.09.2026)'], [7000, 0], 'Договір Приклад'])
T('комментария нет; чужой акт и чужая карточка не отдаются', ['ВНУТР' in json.dumps(d, ensure_ascii=False), A('cp_act_doc', {'cp': 9402, 'act': 'ACT1'}), A('cp_act_doc', {'cp': 9401, 'act': 'нет'})], [False, None, None])

# 5. Отправка
K = '11111111-1111-4111-8111-1111111111'; P = {'key': K + '01', 'cp': 9401, 'act': 'ACT1', 'to': 'Dir@Zrazok.invalid', 'subject': 'Акт звірки', 'body': 'Добрий день', 'file': 'Акт.xlsx', 'ver': d.get('ver')}   # метка показанного акта (act_mail_same)
t = keep('cp_act_take', P); T('строка «отправляется» до письма, снимок акта внутри', [t['to'], t['doc']['no'], q('select status, act_end, by_user is not null from app_private.cp_act_sends')], ['dir@zrazok.invalid', 'ТЕСТ0001', 'sending|4999.5|t'])
t2 = keep('cp_act_take', P); T('тот же ключ: второй строки нет, письма не будет', [t2.get('again'), 'doc' in t2, q('select count(*) from app_private.cp_act_sends')], [True, False, '1'])
T('плохой адрес, пустой текст, чужой акт: строки нет', [str(A('cp_act_take', {**P, 'key': K + '02', **x})).split('ERROR:')[-1].strip() for x in ({'to': 'a@b.invalid, c@d.invalid'}, {'to': ''}, {'body': ' '}, {'subject': ''}, {'act': 'ACT9'}, {'cp': 9402})], ['bad_email', 'bad_email', 'bad_text', 'bad_text', 'no_act', 'no_act'])
T('ушло: отметка и новый контакт', [srv('cp_act_done', {'id': t['id'], 'status': 'sent', 'message_id': '<x>'})['status'], q("select source from app_private.cp_contacts where value='dir@zrazok.invalid'")], ['sent', 'act']); T('второй итог ничего не меняет', srv('cp_act_done', {'id': t['id'], 'status': 'failed'}), None)
s = A('cp_mail_card', {'cp': 9401})['acts'][0]['sends']; T('в карточке: кому, кто и чем кончилось', [(x['to'], x['status'], x['by']) for x in s], [('dir@zrazok.invalid', 'sent', 'Тест Власник')])
q("update app_private.cp_act_sends set at = now()"); q("select public.mail_sync_put(jsonb_build_object('items', jsonb_build_array(jsonb_build_object('gm','61','uid',5,'out',true,'at',now(),'from','firma@test.invalid','to',jsonb_build_array('dir@zrazok.invalid'),'subject','Акт звірки','files','[]'::jsonb), jsonb_build_object('gm','62','uid',6,'out',true,'at',now(),'from','firma@test.invalid','to',jsonb_build_array('dir@zrazok.invalid'),'subject','Інше','files','[]'::jsonb))))")
T('в «Почте» это письмо с меткой «с сайта», другое письмо туда же — без', [q(f"select app_private.mail_row(m) ->> 'site' from app_private.mail_msgs m where gm_id='{g}'") for g in ('61', '62')], ['true', 'false']); T('письмо отнесено к контрагенту', q("select counterparty_id from app_private.mail_msgs where gm_id='61'"), '9401')
t = keep('cp_act_take', {**P, 'key': K + '03'}); q(f"update app_private.cp_act_sends set at = now() - interval '5 minutes' where id = {t['id']}"); T('сервер пропал посреди отправки: «неизвестно», не «отправляется» навсегда', A('cp_mail_card', {'cp': 9401})['acts'][0]['sends'][0]['status'], 'unknown')
T('в один-эс ничего не записано', q("select count(*) from public.onec_raw where at > now() - interval '1 hour' and id not in ('ACT1','ACT0','KA','ci1','ci2','ci3') and meta like 'Документ.Акт%'"), '0')

# 6. Откат
if new: load(D, R + '/ops/act_mail/rollback.sql'); T('откат: все функции как до миграции', q(fp), before); load(D, R + '/migrations/20270101210000_act_mail.sql'); T('и снова ставится', q("select to_regprocedure('public.cp_mail_card(jsonb)') is not null"), 't')
done()
