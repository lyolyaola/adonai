// После run.mjs: то, что пришло из Telegram, видно на самом сайте. node browser.mjs (внутри runner)
import { T, done, login, text } from '/qa/tests/lib.mjs';
const a = await login('c1', '#/chat/8001', {}); await a.waitForSelector('.ch-voice', { timeout: 15000 }).catch(() => {});
T('чат: голосовые из Telegram на месте, с длиной', [await a.locator('.ch-voice').count() >= 2, /0:07|7/.test(await a.locator('.ch-voice i').first().innerText())], [true, true]); T('чат: фото из Telegram и подпись', [await a.locator('.ch-ph').count() >= 1, /Дивись/.test(await text(a))], [true, true]);
await a.screenshot({ path: '/out/screens/tg-chat.png' });
const b = await login('c1', '#/cash', {}); await b.waitForTimeout(2500); await b.screenshot({ path: '/out/screens/tg-cash.png' }); await b.locator('text=Мусієнко Тест').first().click({ timeout: 8000 }); await b.keyboard.press('Escape'); await b.locator('button:has-text("Открыть")').first().click({ timeout: 8000 }).catch(() => {}); await b.waitForSelector('#opPhotos .ph-th', { timeout: 8000 }).catch(() => {});
T('ордер: пять фото из Telegram видны в нём', await b.locator('#opPhotos .ph-th').count(), 5); await b.screenshot({ path: '/out/screens/tg-order.png' }); T('ошибок на страницах нет', [a.errs, b.errs], [[], []]); await done();
