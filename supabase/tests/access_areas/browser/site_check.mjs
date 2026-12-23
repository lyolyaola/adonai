// Сайт с ветки на локальном стенде: вход по паролю, открыть разделы, собрать ошибки сервера и страницы.
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
const SITE = 'http://127.0.0.1:8090/index.html';
const USERS = { owner: 'owner@test.local', narrow: 'narrow@test.local', cash: 'cash@test.local', admin2: 'admin2@test.local' };
const PAGES = ['#/', '#/bank', '#/bank/all', '#/spend', '#/cash', '#/cashbook', '#/counterparties', '#/reconcile', '#/receipts', '#/staff', '#/payroll', '#/users', '#/register', '#/ledger'];
const out = [];
const browser = await puppeteer.launch({ executablePath: await chromium.executablePath(), headless: true,
  args: [...chromium.args, '--no-sandbox'], defaultViewport: { width: 1280, height: 900 } });
for (const [who, email] of Object.entries(USERS)) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  const bad = [];
  page.on('response', r => { const u = r.url(); if (r.status() >= 400 && u.includes(':54321')) bad.push(`${r.status()} ${r.request().method()} ${u.replace('http://127.0.0.1:54321', '').slice(0, 110)}`); });
  page.on('pageerror', e => bad.push('JS: ' + String(e.message).slice(0, 160)));
  await page.goto(SITE, { waitUntil: 'networkidle0' }); await page.evaluate(() => localStorage.setItem('adonai.lang', 'ru')); await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForSelector('#email', { timeout: 20000 });
  await page.type('#email', email); await page.type('#password', 'Test12345');
  await page.click('#loginBtn');
  await new Promise(r => setTimeout(r, 4000));
  const menu = await page.evaluate(() => [...document.querySelectorAll('nav a, .nav a, aside a')].map(a => (a.textContent || '').trim()).filter(Boolean));
  out.push(`\n## ${who}\nменю: ${menu.join(' · ')}`);
  for (const h of PAGES) {
    const before = bad.length;
    await page.goto(SITE + h, { waitUntil: 'networkidle0' }).catch(() => {});
    await new Promise(r => setTimeout(r, 1500));
    const text = await page.evaluate(() => document.querySelector('main, #app, body').innerText.replace(/\s+/g, ' ').slice(0, 160));
    out.push(`- ${h}: ${text}` + (bad.length > before ? `\n    ошибки: ${bad.slice(before).join(' | ')}` : ''));
    if (['#/users', '#/bank/all', '#/spend', '#/reconcile'].includes(h)) await page.screenshot({ path: `/home/claude/acc/browser/${who}_${h.replace(/[#/]/g, '') || 'home'}.png` });
  }
  await ctx.close();
}
await browser.close();
console.log(out.join('\n'));
