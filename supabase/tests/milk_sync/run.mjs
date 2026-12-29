// MILK-SYNC-001 целиком: настоящий текст скрипта Google (assets/milk-sheet.js) -> настоящая функция milk-sheet -> копия базы.
// Google подменён таблицей в памяти, данные выдуманные. node --experimental-strip-types run.mjs <база> <корень репозитория>. FAIL -> код 1.
import fs from 'node:fs'; import path from 'node:path'; import vm from 'node:vm'; import crypto from 'node:crypto'; import { spawnSync, spawn } from 'node:child_process';
const [DB, root] = process.argv.slice(2), here = path.join(root, 'supabase/tests/milk_sync'); let bad = 0;
const T = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); bad += !ok; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + n + (ok ? '' : `: ${JSON.stringify(got)}, ждали ${JSON.stringify(want)}`)); };
const sql = (q, u, role = u ? 'authenticated' : '') => {
  const pre = role ? `set role ${role}; select set_config('request.jwt.claims','${u ? `{"sub":"00000000-0000-0000-0000-0000000000${u}","role":"${role}"}` : '{}'}',false), set_config('request.jwt.claim.sub','${u ? '00000000-0000-0000-0000-0000000000' + u : ''}',false);` : '';
  const r = spawnSync('su', ['postgres', '-c', 'psql -X -q -At -v ON_ERROR_STOP=1 -d ' + DB], { input: pre + q, encoding: 'utf8', cwd: '/' });
  return r.status ? 'ERR ' + r.stderr.split('\n')[0] : r.stdout.trim().split('\n').pop();
};
const J = (fn, u, p) => { const o = sql(`select public.${fn}($j$${JSON.stringify(p)}$j$::jsonb)`, u); return o.startsWith('ERR') ? o : JSON.parse(o); };
const n = (q) => Number(sql(q));
// ---- таблица Google в памяти
const today = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(new Date()) + 'T00:00:00Z');
const day = (k) => new Date(today.getTime() - 2 * 3600e3 + k * 864e5);   // полночь по Киеву (зима)
const iso = (k) => new Date(today.getTime() + k * 864e5).toISOString().slice(0, 10);
const head = ['', 'Дата', 'Поставщик', 'Сорт', 'Форма', 'Масса, натур. кг', 'Жирность', 'Белок', 'Цена для В.Г.', 'Жироединицы', 'Базис по жиру', 'Базис по ж/б', 'Тип цен за молоко', 'База по типу цен', 'Цена', 'Сумма', 'комент', 'комент2'];
const line = (d, who, kg, price = 10) => ['місяць', typeof d === 'number' ? day(d) : d, who, 'I сорт', 'Вторая', kg, 3.4, 3, 10, kg === '' ? '' : kg * 3.4, kg, kg, 'По жиру', kg, price, kg === '' ? '' : kg * price, 'СЕКРЕТНЫЙ КОММЕНТАРИЙ', 'Водій'];
let live = [head]; for (let i = 1; i <= 80; i++) live.push(line(-42 + Math.floor((i + 1) / 2), i % 2 ? 'Ферма' : 'Маршрут', 1000 + i));
const empty = (t) => [['', 'Дата'], [' ', 'Дата']].slice(0, t);
let broken = false, sent = [], triggers = [], down = false;
// служба Sheets: числа и даты числом, пустой хвост строк и столбцов не приходит
const serialOf = (d) => Math.round((Date.parse(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(d) + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 864e5);
const trim = (l, e) => { const a = [...l]; while (a.length && e(a.at(-1))) a.pop(); return a; };
const grid = (gid) => (gid === 1000 ? live : other[gid - 1000]);
const valuesOf = (gid, w, how) => trim(grid(gid).map((x, i) => trim(Array.from({ length: w }, (_, k) => how === 'FORMULA' && gid === 1000 && i && [10, 15].includes(k) && x[2] ? '=F' : x[k] instanceof Date ? serialOf(x[k]) : x[k] ?? ''), (v) => v === '')), (l) => !l.length);
const Sheets = { Spreadsheets: { get: (id) => { if (broken) throw Error('нет прав'); if (id !== 'ТЕСТ-ТАБЛИЦА') throw Error('чужая'); return { properties: { timeZone: 'Europe/Kiev' }, sheets: [0, 1, 2, 3, 4, 5].map((t) => ({ properties: { sheetId: 1000 + t, title: "лист '" + t, gridProperties: { columnCount: 30 } } })) }; },
  Values: { get: (id, range, o) => { if (o.dateTimeRenderOption !== 'SERIAL_NUMBER') throw Error('даты'); const m = /^'лист ''(\d)'!A:([A-Z])$/.exec(range); return { values: valuesOf(1000 + +m[1], m[2].charCodeAt(0) - 64, o.valueRenderOption) }; } } } };
const other = Object.fromEntries([1, 2, 3, 4, 5].map((t) => [t, [['', 'Дата'], ['', 'Дата']]]));
const fn = path.join(root, 'supabase/functions/milk-sheet/index.ts');
const call = (q) => { const r = spawnSync('node', ['--no-warnings', '--experimental-strip-types', path.join(here, 'push.mjs'), DB, fn], { input: JSON.stringify(q), encoding: 'utf8', maxBuffer: 1e8 }); if (r.status) throw Error(r.stderr); return JSON.parse(r.stdout); };
const env = {
  console: { log() {} }, Sheets,
  Utilities: { formatDate: (d, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d), DigestAlgorithm: {}, Charset: {}, computeDigest: (a, s) => [...crypto.createHash('md5').update(s).digest()].map((b) => (b > 127 ? b - 256 : b)) },
  LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
  ScriptApp: { getProjectTriggers: () => triggers, deleteTrigger: (t) => { triggers = triggers.filter((x) => x !== t); }, newTrigger: (f) => ({ timeBased: () => ({ everyHours: (h) => ({ create: () => triggers.push({ getHandlerFunction: () => f, h }) }) }) }) },
  UrlFetchApp: { fetch: (u, o) => { if (down) throw Error('сеть'); sent.push(JSON.parse(o.payload)); const r = call({ method: 'POST', headers: { ...o.headers, 'content-type': o.contentType }, body: o.payload }); return { getResponseCode: () => r.status, getContentText: () => r.text }; } } };
const w = {}; vm.runInNewContext(fs.readFileSync(path.join(root, 'assets/milk-sheet.js'), 'utf8'), { window: w }); const [gs, man] = w.milkSheetCode;
const health = () => J('milk_check', 'a1', { action: 'count' }).health;
const has = (re) => health().reasons.some((x) => re.test(x));
const st = () => J('milk_sync', 'a1', {});
const last = () => { const r = st().tabs[0].last; return [r.added, r.changed, r.removed]; };
const src = (k) => sql(`select coalesce(string_agg(cells->>5, ',' order by rn), '') from app_private.milk_source where tab = 0 and day = '${iso(k)}'`);
const reps = () => sql("select count(*) - count(distinct (day, cells->>2, cells->>5)) from app_private.milk_source where tab = 0 and day is not null");

// ---- 1. до подключения: старая копия не может быть «ок»
sql('select app_private.milk_check_refresh()');
T('копия руками: сверка не «ок», причина названа', [health().state, has(/скопирована вручную .*сами не приходят/)], ['stale', true]);
T('ключ создаёт только владелец', ['b1', 'b5', 'b6'].map((u) => /not_allowed/.test(J('milk_sync', u, { action: 'key' }))), [true, true, true]);
T('без права на сверку состояние закрыто', /not_allowed/.test(J('milk_sync', 'b6', {})), true);
T('не владельцу не говорим о ключе', [J('milk_sync', 'b1', {}).key_at, J('milk_sync', 'b1', {}).owner], [null, false]);
T('вход функции приёма закрыт для сайта и без входа', ['authenticated', 'anon'].map((r) => /permission denied/.test(sql("select public.milk_sheet_push('x','{}')", r === 'anon' ? null : 'a1', r))), [true, true]);
T('таблицы приёма закрыты', /permission denied/.test(sql('select * from app_private.milk_sync', 'a1')), true);
const k = J('milk_sync', 'a1', { action: 'key' });
T('в базе только отпечаток ключа', [k.key.length, n(`select count(*) from app_private.milk_sync where key_hash like '%${k.key}%' or key_hash is null`)], [48, 0]);
const code = gs.replace('__URL__', 'http://x').replace('__KEY__', k.key).replace('__FILE__', k.file).replace('__TABS__', JSON.stringify(k.tabs));
T('права скрипта: таблицы только на чтение', JSON.parse(man).oauthScopes.filter((x) => /spreadsheets|drive/.test(x)), ['https://www.googleapis.com/auth/spreadsheets.readonly']);
T('таблицу читает служба Sheets: SpreadsheetApp требует права на запись', [/SpreadsheetApp\./.test(gs), JSON.parse(man).dependencies.enabledAdvancedServices.map((x) => x.serviceId + x.version)], [false, ['sheetsv4']]);
T('скрипт ничего не пишет в таблицу', /batchUpdate|Values\.(update|append|clear)|setValue|setFormula|appendRow|insertRow|deleteRow|DriveApp|setSharing/.test(gs), false);
vm.createContext(env); vm.runInContext(code, env); const run = () => { sent = []; vm.runInContext('send()', env); return sent.map((x) => x.mode + (x.gid ? x.gid - 1000 : '')); };

// ---- 2. первая загрузка: добавились вчерашние строки
live.push(line(-1, 'Ферма', 1081), line(-1, 'Маршрут', 1082));
const before = sql("select md5(string_agg(rn || cells::text || fx::text, '' order by rn)) from app_private.milk_source where tab = 0 and rn <= 81");
sent = []; vm.runInContext('start()', env); vm.runInContext('start()', env);
T('расписание одно, раз в час', triggers.map((x) => x.h), [1]);
T('комментарии и водители не передаются', /СЕКРЕТНЫЙ|Водій/.test(JSON.stringify(sent)), false);
T('добавлено 2, старое не тронуто', [last(), sql("select md5(string_agg(rn || cells::text || fx::text, '' order by rn)) from app_private.milk_source where tab = 0 and rn <= 81") === before], [[2, 0, 0], true]);
T('новая строка: дата, вес, формула по образцу', JSON.parse(sql("select jsonb_build_array(day, cells->5, cells->15, fx) from app_private.milk_source where tab = 0 and rn = 83")), [iso(-1), 1082, 10820, { 10: 0, 15: 1 }]);
T('сверка «ок»: таблица свежая, один-эс совпал', [health().state, health().reasons, J('milk_check', 'a1', { action: 'list' }).rows], ['ok', [], []]);
T('время загрузки и число строк видны', [!!health().sheet.ok_at, health().sheet.rows, health().sheet.day], [true, 83, iso(-1)]);
// ---- 3. повтор
T('повтор без изменений: только проверка, без пересылки', run(), ['check']);
sql("update app_private.milk_sync_tab set ok_digest = 'x' where tab = 0"); T('повторная загрузка той же версии ничего не удваивает', [run(), last(), n('select count(*) from app_private.milk_source where tab = 0'), reps()], [['check', 'load0'], [0, 0, 0], 83, '0']);
// ---- 4. правка старой строки, вставка в середину, удаление
live[40][5] = 1500; live[40][15] = 15000; run();
T('изменённая старая строка: одна правка, комментарий копии цел', [last(), sql("select (cells->>5) || '|' || (cells->>15) || '|' || (cells->>17) from app_private.milk_source where tab = 0 and rn = 41")], [[0, 1, 0], '1500|15000|Водій 40']);
T('правка видна владельцу: было и стало', st().changes.map((x) => [x.kind, x.rn, x.was.kg, x.now.kg]), [['changed', 41, 1040, 1500]]);
T('сверка заметила правку', J('milk_check', 'a1', { action: 'list' }).rows.map((x) => [x.kind, x.c_kg, x.t_kg]), [['вес', 1040, 1500]]);
live[40][5] = 1040; live[40][15] = 10400; live.splice(5, 0, line(-40, 'Ферма', 777)); run();
T('вставка строки в середину: 1 добавлена, 1 исправлена, без лавины', last(), [1, 1, 0]);
T('пометки «На проверку» переехали со своими строками', sql("select string_agg(rn || ':' || col, ',' order by rn) from app_private.milk_flags where tab = 0"), '11:5,21:5,82:7');
live[10][5] += 5; live[10][15] += 50; run(); T('у исправленной ячейки пометка снята, остальные на месте', sql("select string_agg(rn || ':' || col, ',' order by rn) from app_private.milk_flags where tab = 0"), '21:5,82:7');
live[10][5] -= 5; live[10][15] -= 50; live.splice(5, 1); run();
T('удалённая строка ушла из копии и записана', [last(), n('select count(*) from app_private.milk_source where tab = 0'), n("select count(*) from app_private.milk_sync_change where kind = 'removed' and (was->>'kg')::numeric = 777")], [[0, 1, 1], 83, 1]);
T('после обратной правки сверка снова «ок»', health().state, 'ok');
live.push(line(-1, 'Ферма', 1081)); run(); T('одинаковая вторая строка (два рейса) не теряется', [last(), src(-1)], [[1, 0, 0], '1081,1082,1081']);
live.pop(); run();
// ---- 5. названия, пустые и плохие значения
live.push(line(0, 'Невідомий', 10)); run(); T('непривязанное имя не склеено с чужим', n("select count(*) from app_private.milk_sync_side('t', current_date - 1) where who = 'nm:невідомий'"), 1); live.pop();
live.push(line(-1, 'Ферма', '')); run();
T('пустой вес: не ноль, сверка неполная', [sql("select cells->>5 is null from app_private.milk_source where tab = 0 and rn = 84"), health().state, has(/без веса или суммы/)], ['t', 'stale', true]); live.pop();
live.push(line(-1, 'Ферма', 'сто')); live.at(-1)[15] = '#REF!'; run();
T('вес словом и ошибка формулы не роняют загрузку и сверку', [has(/вес или сумма не числом, строк: 1/), health().state, n('select count(*) from app_private.milk_source where tab = 0')], [true, 'stale', 84]); live.pop();
live.push(line(-1, 'Ферма', '12,5')); live.at(-1)[15] = '1 250,50'; run(); T('число, записанное текстом, прочитано', sql("select (cells->>5) || '|' || (cells->>15) from app_private.milk_source where tab = 0 and rn = 84"), '12.5|1250.50'); live.pop();
live.push(line('завтра', 'Ферма', 5)); run(); T('дата словом: строка есть, день пуст', sql("select day is null and cells->>1 = 'завтра' from app_private.milk_source where tab = 0 and rn = 84"), 't'); live.pop(); run();
T('хвост дробей Google не считается правкой', (() => { live[3][10] = live[3][10] + 0.0004; run(); const r = last(); live[3][10] -= 0.0004; run(); return r; })(), [0, 0, 0]);
// ---- 6. свежесть
live.push(line(0, 'Ферма', 1200)); const g = env.UrlFetchApp.fetch; env.UrlFetchApp.fetch = (u, o) => { if (JSON.parse(o.payload).mode === 'load') throw Error('обрыв'); return g(u, o); }; try { run(); } catch {} env.UrlFetchApp.fetch = g;
T('живая таблица новее копии даже на день: не «ок»', [health().state, has(/живая таблица новее копии: в таблице по .*, в копии по/), src(0)], ['stale', true, '']);
sql('select app_private.milk_check_refresh()'); T('запуск сверки не делает старую копию свежей', [health().state, has(/живая таблица новее/)], ['stale', true]);
run(); T('следующий час догрузил', [src(0), health().sheet.fresh], ['1200', true]);
sql("update app_private.milk_sync set seen_at = now() - interval '4 hours'"); T('таблицу давно не читали: не «ок»', [health().state, has(/не проверяли с/)], ['stale', true]);
broken = true; try { run(); } catch {} T('пропал доступ к таблице: причина видна, копия цела', [has(/не удалось прочитать/), n('select count(*) from app_private.milk_source where tab = 0')], [true, 84]); broken = false; run();
T('доступ вернулся', health().sheet.fresh, true); live.pop(); run();
// настоящий день без поставок: вчера не было ни в таблице, ни в один-эс
const keep = live; live = live.filter((x) => !(x[1] instanceof Date) || x[1] < day(-1)); sql("update public.onec_raw set removed = true where data->>'Дата' = '" + iso(-1) + "'"); run();
T('день без поставок — не ошибка', [health().state, health().reasons], ['ok', []]);
sql("update app_private.milk_check_state set src_last_day = current_date - 6"); T('долго нет поставок, но таблица прочитана только что: не ругаем таблицу', has(/последние данные таблицы и сайта старше/), false);
sql("update public.onec_raw set removed = false where data->>'Дата' = '" + iso(-1) + "'"); live = keep; run(); T('поставки вернулись', health().state, 'ok');
// ---- 7. таблица и сайт вместе
const D = iso(-1), entry = (id, d, who, kg, sum, tab = 0) => sql(`insert into app_private.milk_entry(id, token, tab, day, author, fields, cells, doc) overriding system value values (${id}, gen_random_uuid(), ${tab}, '${d}', '00000000-0000-0000-0000-0000000000b1', '{}', jsonb_build_array(null,null,'${who}',null,null,${kg},3.4,3,null,null,null,null,null,null,10,${sum}), 'С-${id}')`);
const inKg = (k) => J('milk_register', 'b1', { action: 'day', day: iso(k) }).filter((x) => x.tab === 0 && x.day === iso(k)).reduce((a, x) => a + Number(x.cells[5] || 0), 0);
const month = () => J('milk_report', 'b1', {}).months.reduce((a, x) => a + Number(x.in_kg), 0); const m0 = month(), d0 = inKg(-1);
// Дот 27.12: пара «таблица и сайт» становится одной поставкой, только когда так отметил человек. До отметки считаем обе и говорим об этом.
const chk = () => J('milk_check', 'a1', { action: 'list' }).rows.map((x) => x.kind), re = () => sql('select app_private.milk_check_refresh()');
const con = () => st().conflicts, may = () => con().filter((x) => !x.skip), pair = (x, verdict, u = 'b1') => J('milk_sync', u, { action: 'pair', entry: x.entry, k: x.k, verdict });
const repMay = () => (J('milk_report', 'b1', {}).maybe || []).reduce((a, x) => a + x.n, 0), dayMay = (k) => J('milk_register', 'b1', { action: 'day', day: iso(k) }).filter((x) => x.maybe).length;
entry(1, D, 'Ферма', 1081, 10810); re();
T('одинаковые цифры, решения нет: посчитаны обе, день, годы', [inKg(-1) - d0, month() - m0], [1081, 1081]);
T('возможный повтор виден: день, годы, сверка, причина', [dayMay(-1), repMay(), chk(), health().state, has(/итог не окончательный: 1/)], [1, 1, ['возможный повтор'], 'stale', true]);
T('в журнале строка таблицы подписана', J('milk_register', 'b1', { action: 'page', tab: 0, a: D, b: D }).rows.filter((x) => !x.fresh).map((x) => x.over).sort(), [null, 'maybe'].sort());
T('решать не может: директор, человек без прав', ['b5', 'b6'].map((u) => /not_allowed/.test(pair(may()[0], 'same', u))), [true, true]);
T('чужая строка, неизвестная накладная, плохой ответ', [pair({ entry: 1, k: 'нет' }, 'same'), pair({ entry: 999, k: may()[0].k }, 'same'), pair(may()[0], 'x')].map((x) => String(x).match(/pair_gone|milk_invalid/)?.[0]), ['pair_gone', 'pair_gone', 'milk_invalid']);
const p1 = may()[0]; pair(p1, 'same');
T('отметили «одна поставка»: считается один раз везде', [inKg(-1) - d0, month() - m0, dayMay(-1), repMay(), chk(), health().state], [0, 0, 0, 0, [], 'ok']);
T('решение в журнале регистрации и в списке', [n("select count(*) from public.audit_log where section = 'milk' and note like 'Одна поставка%'"), st().decided.map((x) => [x.verdict, x.who])], [1, [['same', 'Молоко']]]);
pair(p1, 'undo'); T('вернули на разбор: снова обе и предупреждение', [inKg(-1) - d0, may().length, health().state], [1081, 1, 'stale']);
pair(p1, 'other'); re();
T('Дот: две разные по 1000 — считаем обе, повтора нет, один-эс не сходится честно', [inKg(-1) - d0, month() - m0, may().length, chk()], [1081, 1081, 0, ['вес']]);
pair(p1, 'same'); run(); re(); T('передумали: одна поставка; загрузка таблицы решение не теряет', [inKg(-1) - d0, may().length, health().state], [0, 0, 'ok']);
live.splice(3, 0, line(-41, 'Ферма', 77)); run(); T('строку вставили в середину таблицы: решение осталось со своей строкой', [inKg(-1) - d0, con().length], [0, 0]); live.splice(3, 1); run();
live.push(line(-1, 'Ферма', 1081)); run();
T('вторая такая же строка в таблице — второй рейс: он не пропал', [inKg(-1) - d0, may().length], [1081, 0]);
entry(11, D, 'Ферма', 1081, 10810); T('и вторая такая же накладная: снова вопрос, посчитаны все', [inKg(-1) - d0, may().map((x) => x.entry)], [2162, [11]]);
pair(may()[0], 'same'); T('обе пары отмечены: два рейса', [inKg(-1) - d0, may().length], [1081, 0]);
live.pop(); run(); T('второй строки в таблице не стало: вторая накладная сайта считается, ничего не потеряно', [inKg(-1) - d0, con().length], [1081, 0]);
sql('update app_private.milk_entry set void_at = now() where id = 11');
sql("update app_private.milk_entry set void_at = now(), void_note = 'т' where id = 1"); re(); T('накладную аннулировали: снова считаем таблицу', [inKg(-1) - d0, n('select count(*) from app_private.milk_overlap'), st().decided.length], [0, 0, 0]);
entry(12, D, 'Ферма', 1090, 10900); T('исправленная накладная — новая: старое решение не переносится, спросим снова', [inKg(-1) - d0, may().map((x) => [x.kind, x.entry, x.t_kg, x.s_kg])], [1090, [['diff', 12, 1081, 1090]]]);
pair(may()[0], 'same'); T('та же поставка, вес разный: считаем сайт, расхождение видно', [inKg(-1) - d0, con().map((x) => [x.kind, x.skip]), has(/по-разному: 1/)], [9, [['diff', true]], true]);
T('накладная уже связана: второй строке не отдать', (() => { live.push(line(-1, 'Ферма', 555)); run(); const k5 = sql("select app_private.milk_pair_key(tab, day, cells) from app_private.milk_source where tab = 0 and cells->>5 = '555'"); return [String(pair({ entry: 12, k: k5 }, 'same')).includes('pair_taken'), inKg(-1) - d0, may().length]; })(), [true, 9 + 555, 0]); live.pop(); run();
live.find((x) => x[2] === 'Ферма' && x[5] === 1081)[5] = 1088; run(); T('строку таблицы исправили: решение снято, спросим снова', [may().length, inKg(-1) - d0], [1, 7 + 1090]); live.find((x) => x[2] === 'Ферма' && x[5] === 1088)[5] = 1081; run();
// Дот 27.12, второе письмо: отметили «одна», потом в таблице исправили цену или белок. Отметить заново можно, старую цену возвращать не нужно.
const fix = (to) => { Object.assign(live.find((x) => x[2] === 'Ферма' && x[5] === 1081 && x[1] >= day(-1)), to); run(); }, past = () => sql("select coalesce(string_agg(verdict || ':' || why, ',' order by id), '') from app_private.milk_pair_past where entry_id = 12");
const act = () => n("select count(*) from app_private.milk_pair where entry_id = 12 and verdict = 'same'"), oldK = con()[0].k, skips = () => n('select count(*) from app_private.milk_overlap where skip'), says = () => n("select count(*) from public.audit_log where section = 'milk' and note like 'Одна поставка%вместо отметки до правки строки'");
const undoAll = () => { for (const x of st().decided) if ([12, 15].includes(x.entry)) pair(x, 'undo'); };
fix({ 14: 11, 15: 11891 });
T('цену исправили: снова вопрос, посчитаны обе, старая отметка видна как недействующая', [inKg(-1) - d0, may().map((x) => [x.entry, x.t_sum]), st().decided.map((x) => [x.verdict, x.off, x.rn, x.partner])], [1090, [[12, 11891]], [['same', true, null, 'Ферма']]]);
const p2 = may()[0]; T('старый экран: пару с прежней ценой уже не отметить', String(pair({ entry: 12, k: oldK }, 'same')).includes('pair_gone'), true);
pair(p2, 'same'); T('после правки цены «одна поставка» ставится снова', [inKg(-1) - d0, may().length, act(), past(), st().decided.map((x) => [x.verdict, x.off])], [9, 0, 1, 'same:stale', [['same', false]]]);
T('в журнале регистрации сказано, что отметка новая', says(), 1);
T('второе нажатие ничего не меняет', [pair(p2, 'same').ok, past(), says()], [true, 'same:stale', 1]);
pair(p2, 'undo'); T('и возвращается на разбор', [inKg(-1) - d0, may().length, act(), past()], [1090, 1, 0, 'same:stale,same:undo']);
pair(p2, 'other'); re(); T('и отмечается «разные»', [inKg(-1) - d0, may().length, chk()], [1090, 0, ['вес']]);
pair(p2, 'undo'); pair(p2, 'same'); fix({ 7: 3.3 }); T('белок исправили: снова вопрос', [may().length, act()], [1, 1]);
pair(may()[0], 'other'); T('ответ «разные» после правки: старая «одна» ушла в историю', [act(), may().length, inKg(-1) - d0, past().endsWith('same:stale')], [0, 0, 1090, true]);
fix({ 7: 3 }); T('белок вернули: молча не склеили, спросили снова', [may().length, inKg(-1) - d0], [1, 1090]);
pair(may()[0], 'same'); fix({ 14: 12, 15: 12972 }); const o1 = st().decided.find((x) => x.off); pair(o1, 'undo');
T('недействующую отметку можно просто убрать', [st().decided.some((x) => x.verdict === 'same'), act(), may().length, String(pair(o1, 'undo')).includes('pair_gone')], [false, 0, 1, true]);
const p3 = may()[0]; pair(p3, 'other', 'a1'); T('пока экран был открыт, ответил другой человек: его ответ не затёрт', [String(pair(p3, 'same')).includes('pair_gone'), act(), st().decided[0].verdict], [true, 0, 'other']); pair(p3, 'undo');
// две одинаковые строки и две накладные; потом одна строка изменилась
live.push(Object.assign(line(-1, 'Ферма', 1081), { 14: 12, 15: 12972 })); entry(15, D, 'Ферма', 1081, 12972); run();
for (const e of [15, 12]) pair(may().find((x) => x.entry === e), 'same'); T('две одинаковые строки: каждой накладной своя', [may().length, skips()], [0, 2]);
Object.assign(live.at(-1), { 14: 13, 15: 14053 }); run(); T('одну из двух исправили: одна отметка держится, вторая спрашивает', [skips(), may().length, st().decided.filter((x) => x.off).length], [1, 1, 1]);
pair(may()[0], 'same'); T('вторую отметили заново: два рейса, две пары', [skips(), may().length, n("select count(*) from app_private.milk_pair where verdict = 'same' and entry_id in (12, 15)")], [2, 0, 2]);
T('действующую отметку новой не вытеснить', (() => { live.push(line(-1, 'Ферма', 444)); run(); const k4 = sql("select app_private.milk_pair_key(tab, day, cells) from app_private.milk_source where tab = 0 and cells->>5 = '444'"); const r = String(pair({ entry: 12, k: k4 }, 'same')); live.pop(); run(); return [r.includes('pair_taken'), skips()]; })(), [true, 2]);
// одновременно: два человека, одна накладная, две разные строки
undoAll(); sql('update app_private.milk_entry set void_at = now() where id = 15'); sql('select app_private.milk_overlap_refresh()');
const keys = sql("select string_agg(app_private.milk_pair_key(tab, day, cells), ',') from app_private.milk_source where tab = 0 and day = '" + D + "' and cells->>5 = '1081' and cells->>2 = 'Ферма'").split(',');
const par = (u, key) => new Promise((ok) => { const c = spawn('su', ['postgres', '-c', 'psql -X -q -At -v ON_ERROR_STOP=1 -d ' + DB], { cwd: '/' }); let o = ''; for (const s of [c.stdout, c.stderr]) s.on('data', (x) => o += x); c.on('close', () => ok(o));
  c.stdin.end(`begin; set local role authenticated; select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000${u}","role":"authenticated"}',true), set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000${u}',true); select public.milk_sync($j$${JSON.stringify({ action: 'pair', entry: 12, k: key, verdict: 'same' })}$j$::jsonb); select pg_sleep(0.7); commit;`); });
const two = await Promise.all([par('b1', keys[0]), par('a1', keys[1])]);
T('две отметки в один миг: прошла одна, второй отказано', [new Set(keys).size, two.filter((x) => /"ok": true/.test(x)).length, two.filter((x) => /pair_taken/.test(x)).length, act()], [2, 1, 1, 1]);
sql('update app_private.milk_entry set void_at = now() where id = 12'); sql('select app_private.milk_overlap_refresh()'); T('накладную аннулировали: отметка никого не держит', [skips(), st().decided.length], [0, 0]);
T('история закрыта для сайта', /permission denied/.test(sql('select * from app_private.milk_pair_past', 'a1')), true);
live.pop(); fix({ 14: 10, 15: 10810 });
// Дот: 800 только в таблице и 1000 только на сайте
live.push(line(-1, 'Нова ферма', 800)); run(); const d8 = inKg(-1); entry(13, D, 'Нова ферма', 1000, 10000); re();
T('Дот: 800 в таблице и 1000 на сайте — 1800 и вопрос, а не 1000', [inKg(-1) - d8 + 800, may().map((x) => [x.t_kg, x.s_kg]), chk().includes('возможный повтор')], [1800, [[800, 1000]], true]);
pair(may()[0], 'other'); T('ответ «разные»: 1800, вопроса нет', [inKg(-1) - d8 + 800, may().length], [1800, 0]);
entry(14, D, 'Нова ферма', 800, 8000); T('после «разные» предлагаем другую похожую накладную', may().map((x) => [x.entry, x.kind]), [[14, 'same']]);
sql('update app_private.milk_entry set void_at = now() where id in (13, 14)'); live.pop(); run(); re();
T('всё убрали: как было', [inKg(-1) - d0, month() - m0, health().state], [0, 0, 'ok']);
entry(2, iso(0), 'Маршрут', 1082, 10820); T('тот же вес соседним днём: показываем, но не склеиваем', [con().map((x) => [x.kind, x.skip, x.day, x.site_day]), inKg(0)], [[['date', false, iso(-1), iso(0)]], 1082]);
live = live.filter((x) => !(x[1] instanceof Date && x[2] === 'Маршрут' && x[5] === 1082)); live.push(line(-2, 'Маршрут', 3333)); sql("update app_private.milk_entry set void_at = now() where id = 2"); entry(3, D, 'Маршрут', 3333, 33330); run();
T('разная дата одной поставки', st().conflicts.map((x) => [x.kind, x.day, x.site_day, x.t_kg]), [['date', iso(-2), D, 3333]]);
T('загрузка таблицы не меняет записи сайта', sql("select string_agg(id || ':' || (cells->>5) || ':' || (void_at is null), ',' order by id) from app_private.milk_entry"), '1:1081:false,2:1082:false,3:3333:true,11:1081:false,12:1090:false,13:1000:false,14:800:false,15:1081:false');
sql("update app_private.milk_entry set void_at = now() where id = 3"); live = keep; run();
// ---- 8. защита от порчи
const good = n('select count(*) from app_private.milk_source where tab = 0'), hold = () => st().tabs[0].hold; live = keep.slice(0, 30); run();
T('массовая пропажа строк: копия цела, причина видна', [n('select count(*) from app_private.milk_source where tab = 0'), /пропало строк: 53/.test(hold()), health().state], [good, true, 'stale']);
T('задержанная версия не пересылается каждый час', run(), ['check']);
T('принять может только владелец', /not_allowed/.test(J('milk_sync', 'b1', { action: 'accept', tab: 0 })), true);
J('milk_sync', 'a1', { action: 'accept', tab: 0 }); T('владелец принял: загружено', [run(), n('select count(*) from app_private.milk_source where tab = 0'), hold()], [['check', 'load0'], 30, null]);
live = keep; run(); T('таблицу вернули: копия вернулась', n('select count(*) from app_private.milk_source where tab = 0'), good);
live = keep.map((x) => { const y = [...x]; [y[5], y[6]] = [y[6], y[5]]; return y; }); run(); T('столбцы переставили: не принято', [/порядок столбцов/.test(hold()), n('select count(*) from app_private.milk_source where tab = 0')], [true, good]); live = keep; run(); T('порядок вернули — задержка снята', hold(), null);
const H = { 'x-milk-key': k.key }, full = (o) => ({ mode: 'load', file: k.file, gid: 1000, cols: k.tabs[0].cols, rows: 2, kg: 0, digest: 'z', data: [[1, 0], [2, 0]], ...o }), P = (b, h = H, m = 'POST') => { const r = call({ method: m, headers: h, body: typeof b === 'string' ? b : JSON.stringify(b) }); return [r.status, JSON.parse(r.text).error]; };
T('чужой ключ, без ключа, GET', [P(full(), { 'x-milk-key': 'a'.repeat(48) }), P(full(), {}), P('', H, 'GET')], [[401, 'bad_key'], [401, 'bad_key'], [405, 'method']]);
T('чужой файл, лист, лишний столбец', [P(full({ file: 'другая' })), P(full({ gid: 7 })), P(full({ cols: [...k.tabs[0].cols, 17] }))], [[200, 'file_not_allowed'], [200, 'sheet_not_allowed'], [200, 'columns_not_allowed']]);
T('пришло меньше строк, чем в таблице', [P(full({ rows: 5 }))[1], n('select count(*) from app_private.milk_source where tab = 0')], ['error', good]);
T('контрольная сумма веса не сошлась', P(full({ kg: 100 }))[1], 'error'); T('не JSON, пустой режим', [P('{'), P({ mode: 'x' })], [[400, 'bad_json'], [400, 'bad_mode']]);
T('ломаные строки: база цела, ответ без подробностей', [call({ method: 'POST', headers: H, body: JSON.stringify(full({ data: [['x'], [2, 0]] })) }).text.includes('invalid input'), n('select count(*) from app_private.milk_source where tab = 0')], [false, good]);
live.push(line(0, 'Ферма', 1200)); env.UrlFetchApp.fetch = (u, o) => { const b = JSON.parse(o.payload); if (b.mode === 'load') b.data.pop(); return g(u, { ...o, payload: JSON.stringify(b) }); }; run(); env.UrlFetchApp.fetch = g;
T('потерялась строка при передаче: не принято, видно', [src(0), /пришло строк: 83, в таблице: 84/.test(hold())], ['', true]); T('сбой передачи повторяется сам', [run(), hold(), src(0)], [['check', 'load0'], null, '1200']); live.pop(); run();
const k2 = J('milk_sync', 'a1', { action: 'key' }); T('после нового ключа старый не работает', P(full()), [401, 'bad_key']);
J('milk_sync', 'a1', { action: 'mode', mode: 'closed' }); T('таблицу больше не ведут: свежесть не требуется, ключ снят', [health().sheet.fresh, has(/таблиц.*Молоко/), P(full(), { 'x-milk-key': k2.key })], [true, false, [401, 'bad_key']]);
J('milk_sync', 'a1', { action: 'mode', mode: 'manual' }); T('загрузку остановили: снова не «ок»', health().state, 'stale');
// ---- 9. объём: 15 000 строк
live = [head]; for (let i = 1; i <= 15000; i++) live.push(line(-1500 + Math.floor(i / 10), i % 2 ? 'Ферма' : 'Маршрут', 1000 + (i % 977)));
const k3 = J('milk_sync', 'a1', { action: 'key' }); const big = { ...env }; vm.createContext(big); vm.runInContext(code.replace(k.key, k3.key), big);
let t0 = Date.now(); vm.runInContext('send()', big); J('milk_sync', 'a1', { action: 'accept', tab: 0 }); vm.runInContext('send()', big); t0 = Date.now(); live.push(line(0, 'Ферма', 1)); vm.runInContext('send()', big); const ms = Date.now() - t0;
T('15 000 строк: загружены, новая строка добавлена', [n('select count(*) from app_private.milk_source where tab = 0'), last()], [15002, [1, 0, 0]]); console.log('     время полного обновления большого листа: ' + (ms / 1000).toFixed(1) + ' с');
T('быстрее 20 секунд', ms < 20000, true);
process.exit(bad ? 1 : 0);
