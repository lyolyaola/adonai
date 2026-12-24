// Инспектор на сайте: владелец включает, видит ключ один раз, выключает. Компьютер и телефон. Данные выдуманные.
import { devices } from '/opt/runner/node_modules/playwright/index.mjs'; const { T, OUT, API, login, text, hosts, done } = await import('/qa/tests/lib.mjs');
const go = async (tag, opt) => {
  const pg = await login('a1', '#/security', opt); pg.on('dialog', (d) => d.accept());
  const check = async () => { await pg.waitForSelector('[data-tab=check]', { timeout: 20000 }); await pg.click('[data-tab=check]'); };
  await check(); await pg.waitForSelector('#inspOn'); T(`${tag}: выключен, есть кнопка`, /Gemini: только счётчики Выключен .*Включить на 30 дней/i.test(await text(pg)), true); await pg.screenshot({ path: `${OUT}/inspector-${tag}-off.png`, fullPage: true });
  await pg.click('#inspOn'); await pg.waitForSelector('#inspKeyIn'); const key = await pg.inputValue('#inspKeyIn');
  T(`${tag}: ключ показан точками, один раз`, [/^[a-f0-9]{64}$/.test(key), await pg.getAttribute('#inspKeyIn', 'type'), (await text(pg)).includes(key)], [true, 'password', false]); await pg.screenshot({ path: `${OUT}/inspector-${tag}-key.png`, fullPage: true });
  const call = () => fetch(`${API}/functions/v1/inspector`, { headers: { 'x-adonai-inspector': key } }).then((r) => r.status);
  T(`${tag}: ключ работает`, await call(), 200); await pg.click('#inspDone'); T(`${tag}: после «Готово» ключа на странице нет`, (await pg.content()).includes(key), false);
  await pg.reload(); await check(); await pg.waitForSelector('#inspOff'); T(`${tag}: после обновления страницы ключа нет, видно срок и заход`, [(await pg.content()).includes(key), /Включён до \d\d\.\d\d .*заходил \d\d\.\d\d/.test(await text(pg))], [false, true]); await pg.screenshot({ path: `${OUT}/inspector-${tag}-on.png`, fullPage: true });
  T(`${tag}: страница не ездит вбок`, await pg.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 1, true);
  await pg.click('#inspOff'); await pg.waitForSelector('#inspOn'); T(`${tag}: выключен одним нажатием, ключ не работает`, await call(), 401); T(`${tag}: ошибок страницы нет`, pg.errs, []);
};
await go('desktop', { viewport: { width: 1280, height: 860 } }); await go('phone', devices['iPhone 13']);
T('браузер обращался только к стенду', [...hosts.keys()].filter((h) => h && !h.startsWith('gateway:')), []);
await done();
