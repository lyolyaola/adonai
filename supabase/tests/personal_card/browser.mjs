// «Личная карта» в браузере: настоящий вход (стенд adonai-qa), выдуманные выписки. node browser.mjs
import { devices } from '/opt/runner/node_modules/playwright/index.mjs'; import { T, OUT, login, text, hosts, done } from '/qa/tests/lib.mjs'; import { xlsx, ROWS, CSV, PERSONAL } from './fixtures.mjs';
import nc from 'node:crypto';
// стенд работает по http, там браузер не даёт crypto.subtle (на сайте https он есть): только эта одна функция подставлена
const sha = async (p) => { await p.exposeFunction('__sha', (b) => [...nc.createHash('sha256').update(Buffer.from(b)).digest()]); await p.evaluate(() => { if (!crypto.subtle) Object.defineProperty(crypto, 'subtle', { value: { digest: async (n, b) => new Uint8Array(await window.__sha([...new Uint8Array(b)])).buffer } }); }); };
const big = { viewport: { width: 1360, height: 860 } }, file = (name, b) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(b) }), wait = (pg, ms = 1200) => pg.waitForTimeout(ms);
const put = async (pg, f) => { await pg.setInputFiles('#pcInp', f); await wait(pg, 1800); }, row = (pg, t, n = 0) => pg.locator('.pc-i[data-i]').filter({ has: pg.locator('.pc-n', { hasText: t }) }).nth(n), shot = (pg, n) => pg.screenshot({ path: `${OUT}/pcard-${n}.png` });
const pick = async (pg, r, k, v) => { await r.locator(`select[data-f="${k}"]`).evaluate((s, v) => { s.value = [...s.options].find((o) => o.textContent === v).value; s.dispatchEvent(new Event('change', { bubbles: true })); }, v); await wait(pg, 150); };

// права
for (const [u, n] of [['b2', 'сотрудник с правом «Банк»'], ['c3', 'сотрудник без прав']]) {
  const p = await login(u, '#/bank', big); await wait(p, 2000); T(`${n}: кнопки «Личная карта» нет`, await p.locator('#bCard').count(), 0);
  await p.evaluate(() => { location.hash = '#/bank/card'; }); await wait(p, 1500); T(`${n}: по прямой ссылке раздел не открывается`, [await p.locator('#pcBody').count(), /Личная карта/.test(await text(p))], [0, false]); await p.context().close();
}

// владелец
const pg = await login('a1', '#/bank', big); await sha(pg); const sent = []; pg.on('request', (r) => { if (r.method() !== 'GET') sent.push(r.url().split('/').pop() + ' ' + (r.postData() || '')); });
await pg.waitForSelector('#bCard', { timeout: 20000 }); await shot(pg, 'bank'); await pg.click('#bCard'); await pg.waitForSelector('#pcSeg'); T('владелец: раздел открывается за сегодня, выбрана «Основная», видны обороты года из один-эс', [/За эти дни по карте ничего нет/.test(await text(pg)), /С начала года в один-эс: расход 1 350,50 · переводы 5 000,00/.test(await text(pg)), await pg.$eval('#pcJCard', (s) => s.selectedOptions[0].textContent)], [true, true, 'Карта ОСНОВНАЯ ТЕСТ**11']); await shot(pg, 'year-hint');
await pg.click('#pcYear'); await pg.waitForSelector('.pc-j[data-doc]'); await shot(pg, 'year');
T('без выписки видны платёжки один-эс по карте: оплаты, перевод, возврат', [await pg.locator('.pc-j[data-doc]').count(), /перевод/.test(await text(pg)), /возврат/.test(await text(pg)), /Есть в один-эс 1 350,50/.test(await text(pg)), /Только с карты 0,00/.test(await text(pg))], [4, true, true, true, true]);
await pg.click('#pcSeg [data-k=dept]'); await wait(pg, 200); T('свод по подразделениям из один-эс', /Гараж Тест 0,00 1 350,50 1 350,50/.test(await text(pg)), true); await pg.click('#pcSeg [data-k=ops]');
await pg.locator('.pc-j[data-doc]', { hasText: 'перевод' }).click(); await wait(pg, 400); await shot(pg, 'doc'); T('карточка платёжки один-эс только для просмотра', [/здесь только просмотр/.test(await text(pg)), /В расходы не входит/.test(await text(pg)), await pg.locator('#drawerBody input, #drawerBody select').count()], [true, true, 0]); await pg.keyboard.press('Escape'); await wait(pg, 400);
sent.length = 0;
await put(pg, file('vypiska.xlsx', xlsx(ROWS))); let t = await text(pg); await shot(pg, 'file'); T('сначала показано только то, чего в один-эс нет', [await pg.locator('.pc-i[data-i]').count(), /К-1 /.test(t)], [8, false]); await pg.click('#pcF [data-k=all]'); t = await text(pg);
T('файл прочитан: 11 операций, валютная пропущена', [await pg.locator('.pc-i[data-i]').count(), /не в гривне, пропущено: 1/.test(t)], [11, true]);
T('на сервер до сохранения ушёл только период', sent.filter((s) => /^pcard/.test(s)).map((s) => s.replace(/"(from|to)":"[^"]*"/g, '$1')), ['pcard_open {"p":{from,to}}']);
const on = () => pg.$$eval('.pc-i.on .pc-n', (e) => e.map((x) => x.textContent));
T('сами отмечены только операции, которые в один-эс уже есть в тот же день', (await on()).sort(), ['АЗС ПРИКЛАД', 'Переказ на свою картку', 'СТО ТЕСТ'].sort());
T('карта каждой операции узнана по последним цифрам: К-7 у второй карты', /К-7/.test(await row(pg, 'СТО ТЕСТ').innerText()), true);
T('дата в один-эс другая: только подсказка', [/похоже: Платёжка К-2/.test(await row(pg, 'АЗС ПРИКЛАД', 0).innerText()), await row(pg, 'АЗС ПРИКЛАД', 0).locator('input[type=checkbox]').isChecked()], [true, false]);
T('перевод себе показан как перевод', await row(pg, 'Переказ на свою картку').locator('select[data-f=kind]').inputValue(), 'transfer');
await row(pg, 'АЗС ПРИКЛАД', 0).locator('[data-a=is]').click(); await wait(pg, 200);
for (const n of [0, 1]) await row(pg, 'БУДМАГ ТЕСТ', n + 1).locator('input[type=checkbox]').check(), await wait(pg, 150);
await row(pg, 'Повернення. БУДМАГ').locator('input[type=checkbox]').check(); await row(pg, 'ЗМІШАНИЙ').locator('input[type=checkbox]').check(); await wait(pg, 200);
const mix = row(pg, 'ЗМІШАНИЙ'); await mix.locator('[data-f=part]').fill('250,00'); await mix.locator('[data-f=part]').blur(); await wait(pg, 200);
const co = (r) => r.locator('select[data-f=co]').evaluate((s) => s.selectedOptions[0].textContent);
T('ФОП владельца стоит в строке сразу, у возврата организация покупки', [await co(row(pg, 'БУДМАГ ТЕСТ', 1)), await co(row(pg, 'АЗС ПРИКЛАД', 1)), await co(row(pg, 'Повернення. БУДМАГ'))], ['ФОП Зразок', 'ФОП Зразок', 'Организация покупки']); await shot(pg, 'default');
await pg.click('#pcGo'); await wait(pg, 500); T('без организации и статьи не сохраняет', [/Выберите организацию и статью/.test(await text(pg)), sent.filter((s) => /pcard_save/.test(s)).length], [true, 0]);
const setB = (id, v) => pg.$eval(id, (s, v) => { s.value = [...s.options].find((o) => o.textContent === v).value; s.dispatchEvent(new Event('change')); }, v);
await setB('#pcBCo', 'ТОВ Приклад'); await setB('#pcBDept', 'Гараж Тест'); await setB('#pcBItem', 'Ремонт тест'); await pg.click('#pcFill'); await wait(pg, 300); await shot(pg, 'marked');
await pick(pg, row(pg, 'ЗМІШАНИЙ'), 'co', 'ФОП Зразок'); await pick(pg, row(pg, 'ЗМІШАНИЙ'), 'dept', 'ГП Тест');
await pg.click('#pcGo'); await wait(pg, 1500); t = await text(pg);
const body = JSON.parse(sent.find((s) => /^pcard_save/.test(s)).replace(/^\S+ /, '')).p.ops;
T('ушли только отмеченные', body.length, 8);
T('вторая одинаковая покупка в тот же день — вопрос владельцу', /Похожая оплата уже есть: внесено раньше/.test(t), true); await shot(pg, 'question');
await row(pg, 'БУДМАГ ТЕСТ').locator('[data-a=other]').click(); await wait(pg, 200); await pg.click('#pcGo'); await wait(pg, 1800); t = await text(pg); await shot(pg, 'journal');
T('после сохранения открыт журнал за период файла', [await pg.locator('.pc-j[data-id]').count(), /возврат/.test(t), /часть чека/.test(t)], [8, true, true]);
T('итоги: с карты 900+900+250−100, в один-эс 1200,50+300+640 и возврат −150, которого в выписке нет, перевод не считается', [/Только с карты 1 950,00/.test(t), /Есть в один-эс 1 990,50/.test(t)], [true, true]);
await pg.click('#pcSeg [data-k=co]'); await wait(pg, 200); t = await text(pg); await shot(pg, 'by-company'); T('свод по организациям', [/ФОП Зразок 250,00 0,00 250,00/.test(t), /ТОВ Приклад 1 700,00/.test(t), /Не распределено 0,00 −150,00/.test(t.replace(/-/g, '−'))], [true, true, true]); await pg.click('#pcSeg [data-k=ops]');
const all = sent.join('\n'), st = await pg.evaluate(async () => JSON.stringify(Object.entries(localStorage)) + JSON.stringify(Object.entries(sessionStorage)) + JSON.stringify(indexedDB.databases ? await indexedDB.databases() : []) + JSON.stringify(window.caches ? await caches.keys() : []));
T('личные покупки, полная сумма смешанного чека, остаток и номер карты не ушли и не сохранены в браузере', [...PERSONAL.map((x) => x.slice(0, 18)), '1000.00', '98765', '4111', '5168'].filter((x) => all.includes(x) || st.includes(x)), []);
// повтор и другой формат
await put(pg, file('vypiska.xlsx', xlsx(ROWS))); t = await text(pg); T('повтор той же выписки: 8 уже внесены, отмеченных нет', [/Уже внесено 8/.test(t), /Отмечено 0/.test(t)], [true, true]); await shot(pg, 'repeat');
await put(pg, file('v.csv', CSV)); T('csv открывается', await pg.locator('.pc-i[data-i]').count(), 2);
await put(pg, file('x.xls', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0]))); T('старый xls: понятная подсказка', /сохраните его как xlsx/.test(await text(pg)), true);
await put(pg, file('u.csv', 'Коли;Що;Скільки\n01.12.2026;А;-5\n')); T('незнакомый банк: просит показать колонки', await pg.locator('#pcMapGo').count(), 1);
const m = async (id, v) => pg.$eval(id, (s, v) => { s.value = v; }, v); await m('#pcM_date', '0'); await m('#pcM_title', '1'); await m('#pcM_amount', '2'); await pg.click('#pcMapGo'); await wait(pg); T('после выбора колонок операции видны', await pg.locator('.pc-i[data-i]').count(), 1);
await put(pg, file('x.csv', 'Дата;Опис;Сума\n04.12.2026;<img src=x onerror=window.__x=1>;-5\n')); T('разметка в названии не выполняется', await pg.evaluate(() => [window.__x === undefined, document.querySelectorAll('#pcBody img').length]), [true, 0]);
// карточка
await pg.click('#pcX'); await pg.waitForSelector('.pc-j[data-id]'); await pg.locator('.pc-j[data-id]', { hasText: 'ЗМІШАНИЙ' }).click(); await wait(pg, 500); await shot(pg, 'card'); pg.on('dialog', (d) => d.accept());
await pg.click('#pcDel'); await wait(pg); T('«Это личное» удаляет операцию', await pg.locator('.pc-j[data-id]').count(), 7);
T('ошибок страницы и сервера нет', pg.errs, []); await pg.context().close();
// телефон
const ph = await login('a1', '#/bank/card', devices['iPhone 13']); await sha(ph); await ph.waitForSelector('#pcSeg', { timeout: 20000 }); await put(ph, file('v.xlsx', xlsx(ROWS))); await row(ph, 'АПТЕКА').locator('input[type=checkbox]').check(); await wait(ph, 300); await shot(ph, 'phone');
T('телефон: страница не ездит вбок', await ph.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 1, true); T('телефон: ошибок нет', ph.errs, []);
T('браузер обращался только к стенду', [...hosts.keys()].filter((h) => h && !h.startsWith('gateway:')), []);
await done();
