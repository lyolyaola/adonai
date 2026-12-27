const { chromium } = require('playwright-core');
const fs = require('fs');
const assert = require('node:assert/strict');
const path = require('path');

const root = path.resolve(__dirname, '../../..');
const appCss = fs.readFileSync(path.join(root, 'assets/app.css'), 'utf8');
const hiCss = fs.readFileSync(path.join(root, 'assets/home_issues.css'), 'utf8');
const hiJs = fs.readFileSync(path.join(root, 'assets/home_issues.js'), 'utf8');

let n = 0;
const T = (name, ok) => { assert.ok(ok, name); console.log('PASS', name); n++; };

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || '/usr/bin/google-chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking']
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    const cspErrors = [];
    page.on('console', (m) => { if (/content security policy|csp/i.test(m.text())) cspErrors.push(m.text()); });
    page.on('pageerror', (e) => { throw e; });

    await page.route('**/*', (r) => r.abort());
    await page.setContent(`<!doctype html><html><head></head><body>
      <main id="root" class="main"></main>
      <div class="drawer" id="drawer"><div id="drawerBody"></div></div>
    </body></html>`);
    await page.addStyleTag({ content: appCss + '\n' + hiCss });
    await page.addScriptTag({ content: hiJs });

    await page.evaluate(async () => {
      window.metricsMounted = [];
      window.issuesState = [
        { key: 'recon:1', sev: 'warn', area: 'Акты сверок', title: 'Акт сверки: ТОВ Ромашка <img src=x onerror=alert(1)>', sub: 'расхождений строк: 3 · разница 14250 ₴', meta: '3 расх.', href: '#/reconcile', task: null },
        { key: 'ledger_issues', sev: 'bad', area: 'Бухгалтерия', title: 'Расхождения по утренней сверке Главной книги', sub: 'Найдены расхождения остатков — нужно разобрать', meta: '12', href: '#/ledger', task: null },
        { key: 'payroll:2026-12', sev: 'warn', area: 'Зарплата', title: 'Ведомость зарплаты за 12.2026 ещё в черновике', sub: 'Проверить табель и утвердить', meta: 'черновик', href: '#/paysheet', task: { id: 77, assignee: 'u2', assignee_name: 'Анна Бухгалтер', due: '2026-12-28', status: 'open', note: 'Сверить ночные', overdue: false, created_by: 'u1' } }
      ];
      const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      const I = { chart: '📊', plus: '+', sync: '↻', check: '✓', send: '→' };
      const Api = {
        rpc: async (name, args) => {
          if (name === 'home_issues') return {
            day: '2026-12-27', can_assign: true,
            people: [{ id: 'u2', name: 'Анна Бухгалтер' }, { id: 'u3', name: 'Иван Логист' }],
            issues: window.issuesState
          };
          if (name === 'home_issue_assign') {
            const p = args.p;
            const who = p.assignee === 'u2' ? 'Анна Бухгалтер' : 'Иван Логист';
            const it = window.issuesState.find((x) => x.key === p.key);
            if (it) it.task = { id: 88, assignee: p.assignee, assignee_name: who, due: p.due, status: 'open', note: p.note, overdue: false, created_by: 'u1' };
            return { id: 88, assignee: p.assignee, assignee_name: who };
          }
          if (name === 'task_set_status') {
            const it = window.issuesState.find((x) => x.task && x.task.id === args.p.id);
            if (it) it.task = null;
            return true;
          }
          throw Error('unexpected rpc ' + name);
        }
      };
      const openDrawer = (html) => { document.getElementById('drawerBody').innerHTML = html; document.getElementById('drawer').classList.add('show'); };
      const closeDrawer = () => { document.getElementById('drawer').classList.remove('show'); };
      window.adonaiHomeCockpit(document.getElementById('root'), {
        Api, esc, toast: () => {}, openDrawer, closeDrawer, I, lang: 'ru', me: () => 'u1', onTaskChanged: () => {},
        metrics: {
          hasMoney: true, hasCharts: true, hasMilk: true, hasReview: true,
          renderMoney: (p) => { window.metricsMounted.push('money'); p.innerHTML = '<div class="card">Живые деньги: 1 250 000 ₴</div>'; },
          renderCharts: (p) => { window.metricsMounted.push('charts'); p.innerHTML = '<div class="card">Графики загружены</div>'; },
          renderMilk: (p) => { window.metricsMounted.push('milk'); p.innerHTML = '<div class="card">Молоко</div>'; },
          renderReview: (p) => { window.metricsMounted.push('review'); p.innerHTML = '<div class="card">Контроль</div>'; }
        }
      });
    });

    await page.locator('.hi-card').first().waitFor();
    T('Metrics panel hidden by default and charts not loaded on initial render',
      (await page.locator('#hiMetricsPanel').isHidden()) && (await page.evaluate(() => window.metricsMounted.length === 0)));
    T('XSS escaped in issue title', (await page.locator('.hi-list img').count()) === 0);
    T('Inline assignment form appears directly under unassigned issues',
      (await page.locator('[data-assign-form]').count()) === 2);

    if (process.env.SHOT_DIR) {
      await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'home_issues_desktop.png'), fullPage: true });
    }

    // Assign responsible person under first issue
    const f1 = page.locator('[data-assign-form="recon:1"]');
    await f1.locator('select[name="assignee"]').selectOption('u3');
    await f1.locator('input[name="note"]').fill('Позвонить контрагенту');
    await f1.locator('button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector('#hiList').textContent.includes('Иван Логист'));
    T('Assigning responsible person turns issue into assigned task in place',
      (await page.locator('#hiList').innerText()).includes('Иван Логист') &&
      (await page.locator('[data-assign-form]').count()) === 1);

    // Toggle on-demand Live Metrics panel
    await page.locator('#hiMetricsToggle').click();
    await page.locator('#hiMetricsPanel').waitFor({ state: 'visible' });
    T('Live Metrics panel opens on demand and loads Money tab lazily',
      (await page.locator('#hiPane-money').innerText()).includes('Живые деньги') &&
      (await page.evaluate(() => window.metricsMounted.join(',') === 'money')));

    await page.locator('[data-mtab="charts"]').click();
    T('Charts tab mounts lazily when clicked',
      (await page.locator('#hiPane-charts').innerText()).includes('Графики загружены'));

    await page.locator('#hiMetricsClose').click();
    T('Metrics panel collapses back cleanly', await page.locator('#hiMetricsPanel').isHidden());
    T('Zero CSP errors', cspErrors.length === 0);
    console.log(`${n}/${n} Home Cockpit UI tests PASS.`);
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
