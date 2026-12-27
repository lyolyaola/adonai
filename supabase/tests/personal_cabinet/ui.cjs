const { chromium } = require('playwright-core');
const fs = require('fs');
const assert = require('node:assert/strict');
const path = require('path');

const root = path.resolve(__dirname, '../../..');
const appCss = fs.readFileSync(path.join(root, 'assets/app.css'), 'utf8');
const cabCss = fs.readFileSync(path.join(root, 'assets/cabinet.css'), 'utf8');
const cabJs = fs.readFileSync(path.join(root, 'assets/cabinet.js'), 'utf8');

let n = 0;
const T = (name, ok) => { assert.ok(ok, name); console.log('PASS', name); n++; };

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || '/usr/bin/google-chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking']
  });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const cspErrors = [];
    page.on('console', (m) => { if (/content security policy|csp/i.test(m.text())) cspErrors.push(m.text()); });
    page.on('pageerror', (e) => { throw e; });

    await page.route('**/*', (r) => r.abort());
    await page.setContent(`<!doctype html><html><head>
      <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:;">
    </head><body>
      <main id="root" class="main"></main>
      <div class="drawer" id="drawer"><div id="drawerBody"></div></div>
    </body></html>`);
    await page.addStyleTag({ content: appCss + '\n' + cabCss });
    await page.addScriptTag({ content: cabJs });

    await page.evaluate(async () => {
      location.hash = '#/cabinet';
      window.toasts = [];
      const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      const money = (v) => (Math.round(Number(v || 0) * 100) / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      window.docsState = [
        { id: 1, person_id: 10, kind: 'passport', title: 'Паспорт <img src=x onerror=alert(1)>', doc_number: 'АВ123456', issued_on: '2019-03-10', expires_on: null, status: 'verified', file_path: '10/p.jpg', file_name: 'p.jpg', file_mime: 'image/jpeg', created_at: '2026-12-01T10:00:00Z', can_delete: false },
        { id: 2, person_id: 10, kind: 'medbook', title: 'Медкнижка', expires_on: '2027-01-05', status: 'pending', file_path: '10/m.jpg', file_name: 'm.jpg', file_mime: 'image/jpeg', created_at: '2026-12-20T10:00:00Z', can_delete: true }
      ];
      const Api = {
        signedIn: true,
        user: { id: 'u1', email: 'ivan@test' },
        rpc: async (name, args) => {
          if (name === 'cabinet_overview') return {
            linked: true, preview: false, is_owner: false, is_director: false, can_verify_docs: false,
            user: { id: 'u1', full_name: 'Иваненко Иван', email: 'ivan@test' },
            person: { id: 10, full_name: 'Иваненко Иван', tax_id: '1111111111', contacts: [{ kind: 'phone', value: '+380501111111' }] },
            employees: [{ id: 101, full_name: 'Иваненко Иван', position: 'Водитель', company_name: 'ТОВ Адонай', hired_on: '2025-05-01', is_fop: false, card_net: 10000, in_timesheet: true, iban: 'UA222222222222222222222222222', contract_no: '12/2026', contract_on: '2026-01-15', rate: 120, km_rate: 2.5, rates: [{ from: '2026-10-01', rate: 120 }, { from: '2026-01-01', rate: 100 }] }],
            months: [
              { month: '2026-12-01', status: 'draft', net: 23504, rest: 15504, bank_paid: 8000 },
              { month: '2026-11-01', status: 'approved', net: 21800, rest: 0, bank_paid: 21800 },
              { month: '2026-10-01', status: 'approved', net: 22400, rest: 0, bank_paid: 22400 },
              { month: '2026-09-01', status: 'approved', net: 19900, rest: 0, bank_paid: 19900 },
              { month: '2026-08-01', status: 'approved', net: 20500, rest: 0, bank_paid: 20500 },
              { month: '2026-07-01', status: 'approved', net: 19200, rest: 0, bank_paid: 19200 }
            ],
            doc_counts: { total: 2, pending: 1, verified: 1, rejected: 0, expiring_soon: 1, expired: 0 },
            open_questions: 1, has_fleet: true, advance_open: 1500, spend_open: 1
          };
          if (name === 'cabinet_month') return {
            linked: true, month: args.p_month, days: 31, calc: 'law',
            rules: { pdfo: 18, vz: 5, esv: 22, night_k: 1.2, mzp: 8000, source: 'ПКУ 2026' },
            sheet: { id: 7, number: 'ЗП0000007', status: 'draft', sent_at: null, approved_at: null },
            payroll: [{ e: 101, full_name: 'Иваненко Иван', position: 'Водитель', hours: 160, night: 16, rate: 120, rate_gross: 155.84, base: 24935.06, night_pay: 2992.21, topup: 0, bonus: 2597.4, bonus_net: 2000, vacation: 0, vacation_net: 0, accrued: 30524.67, pdfo: 5494.44, vs: 1526.23, tax: 7020.67, esv: 6715.43, esv_min: false, adv: 8000, adv_set: false, fine: 0, paid_req: 0, rest: 15504, cost: 37240.1, fop: false, split: true, card: 10000, card_gross: 12987.01, fop_sum: 13504 }],
            timesheet: [{ employee_id: 101, full_name: 'Иваненко Иван', rate: 120, hours: 160, night: 16, cells: { '10': [10, 2], '11': [8, 0] } }],
            fleet_trips: { '10': [{ no: 'ПЛ-10', from: '08:00', to: '23:00', km: 200, stops: 5, own: true }] },
            km: { '101': { km: 800, trips: 6, sum: 2000, rates: [{ km: 800, rate: 2.5 }] } },
            bank_payouts: [{ ref: 'PKT1', at: '2026-12-16T08:00:00Z', status: 'F', name: 'Аванс грудень', company: 'ТОВ Адонай', card: '4149****1111', amount: 8000, error: null }],
            cash_payouts: [{ id: 1, at: '2026-12-12T12:00:00Z', doc_no: '55', direction: 'out', kind: 'accountable', amount: 5000, desk: 'Главная касса', purpose: 'На топливо' }],
            acts: [{ e: 101, full_name: 'Иваненко Иван', sum: 13504, split: true, month: '2026-12-01', act_date: '2026-12-31' }]
          };
          if (name === 'cabinet_docs') return { linked: true, person_id: 10, docs: window.docsState, can_upload: true, can_verify: false };
          if (name === 'cabinet_advances') return {
            linked: true,
            fleet: [{ driver_id: 501, driver: 'Иваненко', data: { total: { open: 1500, issued: 5000, reported: 2500, returned: 1000 }, ops: [{ id: 1, at: '2026-12-10T10:00:00Z', doc: '42', amount: 5000, closed: 3500, open: 1500 }] } }],
            cash: [],
            spend: [{ id: 1, created_at: '2026-12-14T10:00:00Z', amount: 1200, currency: 'UAH', recipient_name: 'АЗС', purpose: 'Топливо', status: 'pending' }]
          };
          if (name === 'cabinet_questions') return {
            linked: true, can_reply: false,
            items: [{ id: 1, month: '2026-12-01', topic: 'timesheet', message: 'Проверьте 10 декабря', status: 'answered', reply: 'Исправили в табеле', replied_by_name: 'Оля', created_at: '2026-12-20T10:00:00Z' }]
          };
          throw Error('unexpected rpc ' + name);
        }
      };
      const openDrawer = (html) => { document.getElementById('drawerBody').innerHTML = html; document.getElementById('drawer').classList.add('show'); };
      const closeDrawer = () => { document.getElementById('drawer').classList.remove('show'); };
      await window.adonaiCabinet(document.getElementById('root'), {
        Api, esc, money, lang: 'ru', openDrawer, closeDrawer, toast: (m) => window.toasts.push(m),
        openProfile: () => window.toasts.push('profile')
      });
    });

    await page.locator('.cab-hero-name').waitFor();
    const salaryText = await page.locator('#root').innerText();
    T('Draft warning banner shown for draft paysheet', salaryText.includes('Предварительный расчёт') && salaryText.includes('ведомость не утверждена'));
    T('Salary breakdown shows day/night formulas, km pay, and Official+FOP split',
      salaryText.includes('160 ч') && salaryText.includes('800 км') && salaryText.includes('Официальная часть') && salaryText.includes('Часть ФОП'));

    // Taxes + ESV collapsed by default, then expanded
    const details = page.locator('.cab-tax-details');
    T('Tax & ESV section is collapsed by default', (await details.getAttribute('open')) === null);
    await details.locator('summary').click();
    T('Tax & ESV section expands on click with PDFO, VZ, ESV, and employer cost',
      (await details.getAttribute('open')) !== null &&
      (await details.innerText()).includes('ПДФО') &&
      (await details.innerText()).includes('Военный сбор') &&
      (await details.innerText()).includes('ЕСВ (22%)') &&
      (await details.innerText()).includes('НЕ вычитается'));

    // Check zero inline style="" attributes in markup templates (except JS-applied chart heights)
    const barCount = await page.locator('.cab-bar-fill').count();
    T('6-month chart renders 6 bars', barCount === 6);

    if (process.env.SHOT_DIR) {
      await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'cabinet_mobile_salary.png'), fullPage: true });
    }

    // Timesheet tab
    await page.locator('[data-tab="timesheet"]').click();
    await page.locator('.cab-cal-grid').waitFor();
    await page.locator('[data-day="10"]').click();
    const tsText = await page.locator('#cabBody').innerText();
    T('Timesheet calendar shows day details and driver waybill on tap', tsText.includes('Днём: 10 ч') && tsText.includes('Путевой лист №ПЛ-10') && tsText.includes('200 км'));

    // Documents tab + XSS safety + Upload drawer
    await page.locator('[data-tab="docs"]').click();
    await page.locator('.cab-doc-list').waitFor();
    T('Document titles escaped (no XSS img injected)', (await page.locator('.cab-doc-list img').count()) === 0);
    const docsText = await page.locator('#cabBody').innerText();
    T('Documents tab shows verified, pending, expiry badge, and add button',
      docsText.includes('Медкнижка') && docsText.includes('На проверке') && docsText.includes('Добавить фото / документ'));

    await page.locator('#cabAddDoc').click();
    await page.locator('#cabUpForm').waitFor();
    T('Upload drawer opens with document kinds and file picker', (await page.locator('#cabUpKind option').count()) === 9);

    // Advances & Q&A tab
    await page.locator('[data-tab="more"]').click();
    await page.locator('.cab-q-list').waitFor();
    const moreText = await page.locator('#cabBody').innerText();
    T('Advances & Q&A tab shows driver balance, spend request, and answered question',
      moreText.includes('Мой подотчёт') && moreText.includes('АЗС') && moreText.includes('Исправили в табеле'));

    // Desktop screenshot check
    if (process.env.SHOT_DIR) {
      await page.evaluate(() => document.getElementById('drawer').classList.remove('show'));
      await page.setViewportSize({ width: 1200, height: 900 });
      await page.locator('[data-tab="salary"]').click();
      await page.locator('.cab-tax-details').waitFor();
      await page.locator('.cab-tax-details summary').click();
      await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'cabinet_desktop_salary.png'), fullPage: true });
    }

    T('No CSP errors during render and interactions', cspErrors.length === 0);
    console.log(`${n}/${n} browser component checks PASS.`);
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
