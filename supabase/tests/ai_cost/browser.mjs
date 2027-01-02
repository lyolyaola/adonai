// Расход на ИИ на полном стенде: настоящие вход, права, база и сайт. QA (adonai-qa), внутри runner: node browser.mjs
import { spawnSync } from 'node:child_process'; import { T, done, login, text, API } from '/qa/tests/lib.mjs';
const sql = (q) => { const r = spawnSync('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', 'postgres'], { input: q, encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); return r.stdout.trim(); }, { QA_SERVICE_KEY: SRV, QA_ANON_KEY: ANON } = process.env;
sql(`delete from app_private.ai_costs; insert into app_private.ai_costs(at, src, model, calls, tin, tcw, tcr, tout, usd) select now() - (g % 9) * interval '1 day' - g * interval '1 minute', (array['site', 'tg', 'chat', 'photo', 'fb', 'fleet'])[1 + g % 6], 'm', 1, 1, 0, 0, 1, 0.01 * (1 + g % 4) from generate_series(1, 40) g`);
const put = async (key) => (await fetch(API + '/rest/v1/rpc/ai_cost_add', { method: 'POST', headers: { apikey: key, authorization: 'Bearer ' + key, 'content-type': 'application/json' }, body: JSON.stringify({ p: { src: 'site', calls: [{ m: 'claude-sonnet-5-5', in: 1000, cw: 20000, cr: 0, out: 500 }] } }) })).status;
T('запись через сервер: служебному ключу можно, гостю нет', [await put(SRV), await put(ANON)], [204, 401]);
const line = '#aiCost .aic-line';
for (const [name, opt] of [['mac', { viewport: { width: 1440, height: 900 } }], ['iphone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]]) {
  sql('update app_private.ai_credit set on_ = ' + (name === 'mac'));
  const a = await login('a1', '#/home', opt); await a.click('#aiFloat'); await a.waitForSelector(line, { timeout: 15000 });
  const box = await a.locator(line).boundingBox(), all = await a.locator('#aiBox').boundingBox(); T(name + ': строка узкая и не шире окна', [box.height <= 34, box.width <= all.width, await a.evaluate((l) => { const e = document.querySelector(l); return e.scrollWidth <= e.clientWidth; }, line)], [true, true, true]);
  T(name + ': в строке сегодня и ' + (name === 'mac' ? 'кредит' : 'месяц'), (name === 'mac' ? /Расход на ИИ\s*сегодня \$\d+,\d+\s*с \d\d\.\d\d \$\d+,\d+ из \$100/ : /Расход на ИИ\s*сегодня \$\d+,\d+\s*[а-я]+ \$\d+,\d+/).test((await a.locator(line).innerText()).replace(/\s+/g, ' ')), true);
  await a.screenshot({ path: `/out/screens/ai-cost-${name}-1.png` }); await a.click(line); await a.waitForSelector('.aic-more'); await a.waitForTimeout(600); const s = await a.locator('#aiCost').innerText(), f = await a.locator('#aiForm').boundingBox();
  T(name + ': раскрыто: дни, последние вопросы, поле вопроса осталось на экране', [/По дням/.test(s), /Последние вопросы/.test(s), /Считаем с/.test(s), f.y + f.height <= opt.viewport.height], [true, true, true, true]);
  await a.screenshot({ path: `/out/screens/ai-cost-${name}-2.png` }); await a.click(line); T(name + ': свернулось', await a.locator('.aic-more').count(), 0); T(name + ': ошибок нет', a.errs, []); await a.context().close();
}
const c = await login('c1', '#/home', {}); await c.click('#aiFloat'); await c.waitForSelector('#aiForm'); await c.waitForTimeout(1500); T('сотрудник: строки нет, Donai открывается', [await c.locator('#aiCost').count(), /Расход на ИИ/.test(await text(c)), c.errs], [0, false, []]);
await done();
