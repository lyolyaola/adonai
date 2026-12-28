#!/usr/bin/env python3
"""FIRM-MAIL-001: сортировка писем, права, правила, закладка, расписание, откат. Все письма и люди вымышлены."""
import os, sys; from qalib import *
H = os.path.dirname(os.path.abspath(__file__)); R = H + '/../..'; D = sys.argv[1] if len(sys.argv) > 1 else 'firmmail'
clone(D, sys.argv[2] if len(sys.argv) > 2 else 'tpl')
before = psql(D, "select count(*), md5(string_agg(p.oid::regprocedure::text || md5(p.prosrc), ',' order by p.oid::regprocedure::text)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app_private') and p.proname not like 'mail\\_%'")
if psql(D, "select to_regclass('app_private.mail_msgs') is null") == 't': load(D, R + '/migrations/20261228170000_firm_mail.sql')
load(D, R + '/migrations/20261228180000_firm_mail_words.sql'); load(D, R + '/migrations/20261228190000_firm_mail_snip.sql')
load(D, '/qa/tests/seed_stand.sql')
q = lambda s: psql(D, s); J = lambda s: json.loads(q(s) or 'null'); js = lambda v: "$j$" + json.dumps(v, ensure_ascii=False) + "$j$::jsonb"
T('после миграции чтение выключено, расписания нет, писем нет', q("select enabled, func_url is null, mail_user is null, (select count(*) from cron.job where command like '%mail_tick%'), (select count(*) from app_private.mail_msgs) from app_private.mail_settings"), 'f|t|t|0|0')
q("""insert into public.counterparties(id, code, name, kind) overriding system value values (9201,'40000001','ТОВ Покупець Приклад','buyer'),(9202,'40000002','ТОВ Газ Приклад','supplier'),(9203,'11111111','ТОВ Приклад','own') on conflict do nothing;
insert into public.counterparty_accounts(counterparty_id, iban) values (9202,'UA111111111111111111111111111'),(9203,'UA999999999999999999999999999');
insert into public.onec_partners(code_1c, code, name, counterparty_id) values ('P9','0009','Газ Приклад',9202); insert into app_private.recon_cp_email values ('P9','Bills@gas.invalid')""")
n = [0]
def m(frm, subj, body='', files=(), at='2026-12-28T10:00:00Z', **k):
    n[0] += 1; return {'gm': str(1000 + n[0]), 'uid': n[0], 'at': at, 'from': frm, 'name': 'Тест', 'to': ['firma@test.invalid'], 'subject': subj, 'body': body, 'files': [{'n': f, 't': 'application/pdf', 's': 100, 'p': '2', 'e': 'base64'} for f in files], **k}
def put(items, last=None, v=7): return q(f"select public.mail_sync_put({js({'uidvalidity': v, 'last_uid': last if last is not None else n[0], 'items': items})})")
kind = lambda x: q(f"select kind from app_private.mail_msgs where gm_id = '{x['gm']}'")
def one(*a, **k): x = m(*a, **k); put([x]); return x

T('начало письма без картинок, ссылок и разметки', q("select app_private.mail_snip('[image: Google]\n[ ![Лого](https://x.invalid/a- b.png) ](https://x.invalid/) *Добрий  день* <mailto:a@b.invalid> https://x.invalid/q -- ціни')"), 'Добрий день ціни')

# 1. Сортировка
for name, want, a, k in [
 ('заказ', 'order', ('a@b.invalid', 'Замовлення Приклад на 29.12'), {}), ('заказ по-русски', 'order', ('a@b.invalid', 'Заказ Приклад 24.12'), {}), ('возврат', 'ret', ('a@b.invalid', 'возврат 28,12'), {}),
 ('возврат виден только в названии файла', 'ret', ('a@b.invalid', '28.12', '', ['Повернення № 2 от 28.12.xls']), {}), ('допсоглашение', 'doc', ('a@b.invalid', 'Додаткова угода на січень'), {}), ('счёт', 'doc', ('a@b.invalid', 'Документи', '', ['Рахунок на оплату № 1.pdf']), {}),
 ('акт сверки', 'doc', ('a@b.invalid', 'акт звірки'), {}), ('сверка за месяц', 'doc', ('a@b.invalid', 'Звіряння за листопад 2026'), {}), ('счёт только в тексте', 'doc', ('a@b.invalid', 'Добрий день', 'Рахунок на оплату № 5'), {}), ('зміна тарифів', 'doc', ('a@b.invalid', 'Повідомлення про зміну тарифів з 01.01.2027'), {}),
 ('контрагент сменил форму: ПП стало ТОВ', 'doc', ('a@b.invalid', 'Завершення зміни організаційно-правової форми з ПП на ТОВ'), {}),
 ('подборка тендеров по подписке — рассылка', 'news', ('noreply@t.invalid', '8 нових тендерів на 10 487,00 грн по обраних категоріях підписки'), {'auto': True}), ('квитанция налоговой, внутри слов латинская i', 'doc', ('z@t.invalid', 'Електронна звiтнiсть'), {}), ('счёт сокращённо', 'doc', ('m@t.invalid', 'рах 1234567'), {}), ('слово «врахування» — не счёт', 'letter', ('m@t.invalid', 'До врахування'), {}),
 ('приглашение на торги, хоть и рассылка', 'tender', ('n@t.invalid', 'Вас запрошено до участі в закупівлі від ТОВ'), {'bulk': True}), ('торги от робота', 'tender', ('robot@t.invalid', '#1 Закупівля продуктів - Запрошення на участь у торгах'), {'auto': True}),
 ('тендерная подборка — рассылка', 'news', ('n@t.invalid', '1 новий тендер по категоріях'), {'bulk': True}), ('реклама со словом «замовлення»', 'news', ('x@ads.invalid', 'Знижка на перше замовлення'), {'bulk': True}), ('реклама: так решила почта', 'news', ('x@ads.invalid', 'Рахунок зі знижкою'), {'promo': True}),
 ('реклама без пометки', 'news', ('s@sem.invalid', 'Семінар: річна звітність'), {}), ('поздравление рассылкой', 'news', ('x@ads.invalid', 'З Новим роком!'), {}), ('коммерческое предложение', 'offer', ('g@g.invalid', 'Газ - комерційна пропозиція на січень'), {}), ('автоматический файл', 'auto', ('noreply@m.invalid', 'meter_917'), {'auto': True}),
 ('письмо человека', 'letter', ('a@b.invalid', 'Добрый день'), {}), ('просят цены', 'letter', ('a@b.invalid', 'запит цін'), {}), ('без темы', 'letter', ('a@b.invalid', ''), {}), ('вход в почту', 'safe', ('no-reply@accounts.google.com', 'Оповещение системы безопасности'), {'bulk': True}),
 ('слово «акт» внутри другого слова — не документ', 'letter', ('a@b.invalid', 'Практика та контакти'), {}), ('контракт — не акт', 'letter', ('a@b.invalid', 'Контактна особа'), {})]:
    T('вид: ' + name, kind(one(*a, **k)), want)

# 2. Контрагент
cp = lambda x: q(f"select counterparty_id from app_private.mail_msgs where gm_id = '{x['gm']}'")
x = one('z@buyer.invalid', 'Замовлення', 'ТОВ Покупець, код ЄДРПОУ 40000001, постачальник 11111111'); T('контрагент найден по коду в письме, наш код не мешает', cp(x), '9201')
T('дальше тот же отправитель узнаётся и без кода', cp(one('z@buyer.invalid', 'Замовлення на 30.12')), '9201')
T('почта из один-эс, большие буквы не мешают', cp(one('bills@gas.invalid', 'Рахунок')), '9202')
T('два чужих кода: не гадаем', cp(one('w@w.invalid', 'лист', '40000001 та 40000002')), '')
T('код внутри длинного номера и код в рассылке не считаются', [cp(one('w2@w.invalid', 'лист', 'тел 3840000001999')), cp(one('w3@w.invalid', 'лист', '40000001', bulk=True))], ['', ''])

# 3. Предупреждения
w = lambda x: q(f"select warn from app_private.mail_msgs where gm_id = '{x['gm']}'")
T('просят учесть новые реквизиты', w(one('a@b.invalid', 'лист', 'Повідомляємо про зміну банківських реквізитів.')), '{req}')
T('по-русски, порядок слов другой', w(one('a@b.invalid', 'Реквизиты изменились')), '{req}')
T('счёт, которого нет у контрагента', w(one('bills@gas.invalid', 'Рахунок', 'IBAN UA22 2222 2222 2222 2222 2222 22222')), '{iban}')
T('известный счёт и наш счёт — тихо', w(one('bills@gas.invalid', 'Рахунок', 'IBAN UA111111111111111111111111111, платник UA999999999999999999999999999')), '{}')
T('отправитель не подтверждён', w(one('a@b.invalid', 'лист', forged=True)), '{forged}'); T('обычное письмо и реклама — тихо', [w(one('a@b.invalid', 'Зміна графіка')), w(one('x@ads.invalid', 'Зміна реквізитів ФОП: вебінар', bulk=True))], ['{}', '{}'])

# 4. Закладка и повтор
q("truncate app_private.mail_msgs; update app_private.mail_settings set last_uid = 0, uidvalidity = null"); n[0] = 0
a, b = m('a@b.invalid', 'Замовлення 1'), m('x@ads.invalid', 'Реклама', bulk=True); T('записано два новых', put([a, b], 2), '2'); T('те же письма второй раз: новых нет, строк две', [put([a, b], 2), q('select count(*) from app_private.mail_msgs')], ['0', '2'])
put([], 1); T('закладка назад не уходит', q('select last_uid, uidvalidity from app_private.mail_settings'), '2|7'); put([], 0, 8); T('ящик перенумерован: закладка сначала', q('select last_uid, uidvalidity from app_private.mail_settings'), '0|8'); put([], 2, 7)
q("insert into app_private.mail_msgs(gm_id, at, from_addr, subject, files, body, seen_at) values ('5000', now(), 'a@b.invalid', 'Замовлення 0', '[{\"n\":\"f.xlsx\"}]', 'довгий текст', now())")
c = {**m('a@b.invalid', 'Замовлення 0', 'кор', ['f.xlsx']), 'gm': '5000'}; put([c]); T('письмо, занесённое раньше без номера: дополнено, прочитанным и осталось', q("select uid, files -> 0 ->> 'p', body, seen_at is not null, (select count(*) from app_private.mail_msgs) from app_private.mail_msgs where gm_id = '5000'"), '3|2|довгий текст|t|3')
q("update app_private.mail_msgs set at = now()"); q(f"select public.mail_sync_flags({js({'unseen': [2], 'days': 30})})"); T('открытое в самой почте видно как прочитанное', q('select string_agg(gm_read::text, \',\' order by uid) from app_private.mail_msgs'), 'true,false,true')
T('мусор вместо номера письма не ломает загрузку', put([{**a, 'gm': "1'; drop"}, {**a, 'gm': '77', 'to': 'x', 'files': []}]), '1')
q("insert into app_private.mail_msgs(gm_id, at, kind) values ('61', now() - interval '61 days', 'news'), ('62', now() - interval '61 days', 'order')"); q("select public.mail_sync_done(null)"); T('старая реклама убирается, старый заказ остаётся', q("select string_agg(gm_id, ',') from app_private.mail_msgs where gm_id in ('61','62')"), '62')
q("select public.mail_sync_done('login; адрес a@b')"); T('причина остановки — только короткий код', q('select last_stop, last_ok_at is not null from app_private.mail_settings'), 'loginab|t')

# 5. Права: владелец — да; директор, админ, бухгалтер, кассир, посторонний, без входа — нет
q("update public.app_users set is_director = true where user_id = '" + U('c2') + "'; update public.app_users set role = 'admin' where user_id = '" + U('b1') + "'")
i = int(q("select id from app_private.mail_msgs where gm_id = '5000'")); F = [('mail_list', {}), ('mail_get', {'id': i}), ('mail_rule_set', {'id': i, 'force': 'news'}), ('mail_file_open', {'id': i, 'n': 0})]
T('владелец открывает список, письмо и файл', [isinstance(rpc(D, 'a1', f, p), dict) for f, p in F[:2] + F[3:]], [True] * 3)
bad = [(u, f) for u in ('c1', 'c2', 'c3', 'b1', 'f3', None) for f, p in F if 'ERR' not in str(rpc(D, u, f, p))]; T('остальным закрыто всё, и директору тоже', bad, [])
T('значок: владельцу число, остальным ноль', [as_user(D, u, 'select public.mail_new()') for u in ('a1', 'c1', 'c2')], [q("select count(*) from app_private.mail_msgs where kind in ('order','ret','doc','tender','letter','safe') and seen_at is null and not gm_read and at > now() - interval '7 days'"), '0', '0'])
T('служебные функции не открыты никому на сайте', [as_user(D, u, f"select public.{f}")[:3] for u in ('a1', None) for f in ("mail_sync_open('x')", "mail_sync_put('{}')", "mail_sync_flags('{}')", "mail_sync_done(null)", "mail_refresh()" if u is None else "mail_sync_done('x')")], ['ERR'] * 10)
T('таблицы закрыты даже владельцу напрямую', [as_user(D, 'a1', f'select count(*) from app_private.{t}')[:3] for t in ('mail_msgs', 'mail_rules', 'mail_settings')], ['ERR'] * 3)
T('чужой ключ не открывает ящик', q("select public.mail_sync_open('zzz') is null"), 't')

# 6. Список, поиск, страницы
def own(f, p): # запись остаётся: вход владельца без отката
    o = q(f"select set_config('request.jwt.claims', '{json.dumps({'sub': U('a1'), 'role': 'authenticated'})}', false), set_config('request.jwt.claim.sub', '{U('a1')}', false); select public.{f}({js(p)})"); return o if o.startswith('ERR') else json.loads((o + '\n').split('\n', 1)[1].strip() or 'null')
q("truncate app_private.mail_msgs, app_private.mail_rules"); n[0] = 100
put([m('a@b.invalid', f'Замовлення {k}', at=f'2026-12-28T{8 + k // 60:02d}:{k % 60:02d}:00Z') for k in range(120)] + [m('x@ads.invalid', 'Реклама', bulk=True), m('p@p.invalid', '100% знижки немає_тут', 'текст про кефір', ['акт.pdf'])]); q("update app_private.mail_msgs set at = at + (now() - '2026-12-28T12:00:00Z'::timestamptz)")
seen, cur = [], {}
while True:
    r = own('mail_list', {'tab': 'order', 'lim': 50, **cur}); seen += [x['id'] for x in r['rows']]
    if not r['more']: break
    cur = {'before': r['rows'][-1]['at'], 'before_id': r['rows'][-1]['id']}
T('страницы: все 120 заказов по одному разу, новые сверху', [len(seen), len(set(seen)), seen == sorted(seen, reverse=True)], [120, 120, True])
T('рассылки не попадают в главное', [x['subject'] for x in own('mail_list', {'lim': 100})['rows'] if x['kind'] == 'news'], [])
T('поиск ищет везде, проценты и подчёркивания — обычные знаки', [len(own('mail_list', {'q': s})['rows']) for s in ('кефір', 'АКТ.pdf', '100%', '%', '_', 'x@ads', "';--")], [1, 1, 1, 1, 1, 1, 0])
T('незнакомая вкладка', own('mail_list', {'tab': 'x'})[:3], 'ERR')
g = own('mail_get', {'id': seen[0]}); T('открытое письмо больше не новое', [g['new'], own('mail_list', {'tab': 'order'})['rows'][0]['new'], own('mail_list', {'tab': 'order'})['n']['order']], [False, False, 119])

# 7. Правила по нажатию
i = seen[1]; own('mail_rule_set', {'id': i, 'force': 'news'}); T('«Реклама»: ушли все письма отправителя', q("select distinct kind from app_private.mail_msgs where from_addr = 'a@b.invalid'"), 'news'); T('и новые тоже', kind(one('a@b.invalid', 'Замовлення нове')), 'news')
own('mail_rule_set', {'id': i, 'force': 'keep'}); T('«Важное»: вернулись заказами, даже если рассылка', [q("select distinct kind from app_private.mail_msgs where from_addr = 'a@b.invalid'"), kind(one('a@b.invalid', 'Новини', bulk=True, promo=True))], ['order', 'letter'])
own('mail_rule_set', {'id': i, 'cp': 9201}); T('контрагент привязан ко всем письмам, вид не изменился', q("select string_agg(distinct coalesce(counterparty_id::text, '-') || kind, ',') from app_private.mail_msgs where from_addr = 'a@b.invalid' and subject like 'Замовлення%'"), '9201order')
own('mail_rule_set', {'id': i, 'cp': None}); T('отвязали: чисто, правило «важное» осталось', [q("select count(*) from app_private.mail_msgs where from_addr = 'a@b.invalid' and counterparty_id is not null"), q('select pattern, force, counterparty_id from app_private.mail_rules')], ['0', 'a@b.invalid|keep|'])
T('чужие значения не проходят', [own('mail_rule_set', {'id': i, 'force': 'doc'})[:3], own('mail_rule_set', {'id': i, 'cp': 1234567})[:3], own('mail_rule_set', {'id': 0, 'force': 'news'})], ['ERR', 'ERR', None])
q("insert into app_private.mail_rules(pattern, force) values ('@firm.invalid', 'news'), ('boss@firm.invalid', 'keep')"); T('точный адрес главнее домена', [kind(one('any@firm.invalid', 'лист')), kind(one('boss@firm.invalid', 'лист'))], ['news', 'letter'])

# 8. Расписание
q("create schema if not exists net; create table public.zz(u text, h jsonb); create or replace function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000) returns bigint language sql as $$ insert into public.zz values (url, headers) returning 1::bigint $$")
q("select vault.create_secret(repeat('c', 64), 'adonai_digest_key', '')"); tick = lambda: q('select app_private.mail_tick()'); q("update app_private.digest_settings set mail_user = 'firma@test.invalid'")
T('выключено — не ходит', [tick(), q('select count(*) from public.zz')], ['off', '0'])
o = psql(D, '', '-v', 'func_url=https://site.invalid/functions/v1/firm-mail', '-f', R + '/ops/firm_mail/enable.sql'); T('включение ставит одно расписание и адрес почты', [o[:3] == 'ERR', q("select mail_user, enabled, (select count(*) from cron.job where jobname = 'adonai-firm-mail') from app_private.mail_settings")], [False, 'firma@test.invalid|t|1'])
T('ходит со своим ключом; пока идёт, второй раз не запускается', [tick(), tick(), q("select count(*), min(h ->> 'x-adonai-digest') = repeat('c', 64) from public.zz")], ['sent', 'busy', '1|t'])
T('верный ключ открывает ящик', J("select public.mail_sync_open(repeat('c', 64))")['user'], 'firma@test.invalid'); q('select public.mail_sync_done(null)'); T('после итога снова можно; «Обновить» владельца', [q(f"select set_config('request.jwt.claim.sub', '{U('a1')}', false); select public.mail_refresh()").split('\n')[-1], 'ERR' in as_user(D, 'c1', 'select public.mail_refresh()')], ['sent', True])

# 9. Откат
o = psql(D, '', '-f', R + '/ops/firm_mail/rollback.sql'); T('откат убирает всё своё и не трогает чужое', [o[:3] == 'ERR' and o, q("select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.proname like 'mail\\_%'"), q("select count(*) from cron.job where jobname = 'adonai-firm-mail'"),
  psql(D, "select count(*), md5(string_agg(p.oid::regprocedure::text || md5(p.prosrc), ',' order by p.oid::regprocedure::text)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app_private') and p.proname not like 'mail\\_%'") == before], [False, '0', '0', True])
load(D, R + '/migrations/20261228170000_firm_mail.sql'); T('после отката ставится снова', q('select count(*) from app_private.mail_msgs'), '0')
done()
