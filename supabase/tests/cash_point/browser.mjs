// Расход точки и зарплата в списке «Что поправить»: сайт из ветки + копия базы с выдуманными данными. BR=<модуль launch, wait> node browser.mjs <корень> <база> <папка снимков>
import { site } from '../cash_to_1c/site.mjs';
const [root, db, out] = process.argv.slice(2), { launch, wait } = await import(process.env.BR); const br = await launch(), S = await site({ root, db, br }); let bad = 0, n = 0;
const T = (name, ok, got) => { n++; if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ' | ' + JSON.stringify(got))); };
const one = async (q) => (await S.psql(q)).o, until = async (f, ms = 8000) => { const t0 = Date.now(); for (;;) { const v = await f().catch(() => null); if (v || Date.now() - t0 > ms) return v; await wait(80); } };
const D = '00000000-0000-0000-0000-00000000d001', tx = (s, p) => p.$eval(s, (e) => e.innerText).catch(() => '');
const cost = (a, w) => one(`with x as (insert into public.cash_ops(desk_id, op_at, direction, kind, amount, purpose, dept_1c) values ('${D}', now(), 'out', 'other_out', ${a}, '${w}', 'd1') returning id) insert into app_private.cash_op_day(op_id, point) select id, true from x; select app_private.cash_1c_touch(op_id) from app_private.cash_op_day`);
await cost(36, 'Вивіз снігу'); await cost(37, 'Помощница'); await one(`insert into public.cash_ops(desk_id, op_at, direction, kind, amount, counterparty_name, purpose, dept_1c) values ('${D}', now(), 'out', 'salary', 5000, 'Козак Т.В.', '', 'd1')`);
// владелец видит, за что расход; у кассира без права на свободный текст назначение скрыто общим правилом сайта
for (const [lang, o] of [['ru', {}], ['uk', { w: 390, h: 780, mobile: true }]]) {
  await one(`update public.app_users set lang = '${lang}' where user_id::text like '%a${lang === 'ru' ? 1 : 3}'`); const p = await S.open(lang === 'ru' ? 'a1' : 'a3', { ...o, lang }); await p.bringToFront(); await until(() => p.$('#c1c'), 60000); await wait(400); await p.$eval('#c1c', (e) => e.click()); await until(() => p.$('#x1Body .x1-it')); await wait(500); const t = await tx('#x1Body', p);
  if (lang === 'ru') {
    T('новый расход: сказано, что показать, и за что он', /такого расхода у точек ещё не было: покажите один раз, на что он похож \(Вивіз снігу\)/.test(t), t); T('зарплата больше заявки: причина словами', /в заявке один-эс осталось меньше, чем выдали/.test(t), t); T('знакомый расход в списке не стоит', !/Помощница/.test(t), t);
    const o1 = await until(() => p.$$eval('[data-fix] option', (l) => l.length > 2 && l.map((e) => e.textContent))); T('на выбор прошлые расходы точек', o1 && o1.includes('Хоз. нужди · Хоз нужды'), o1); await p.screenshot({ path: out + '/один-эс — на что похож расход.png' });
    await p.$$eval('[data-fix]', (l) => { const e = l.find((s) => [...s.options].some((x) => /Хоз нужды/.test(x.textContent))); e.value = [...e.options].find((x) => x.textContent === 'Хоз. нужди · Хоз нужды').value; e.dispatchEvent(new Event('change', { bubbles: true })); });
    await until(async () => await one("select count(*) from app_private.cash_1c_map where kind = 'cost'") === '1'); await wait(700); T('выбрали один раз: расход готов к отправке', await one('select z.err is null from app_private.cash_1c z join public.cash_ops o on o.id = z.op_id where o.amount = 36') === 't' && !/Вивіз/.test(await tx('#x1Body', p)), await tx('#x1Body', p));
  } else { T('телефон, украинский: по-украински и не шире экрана', /залишилося менше, ніж видали/.test(t) && await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), t); }
  T('ошибок страницы нет', !p.errs.length, p.errs);
}
console.log(`Итог: ${n - bad} из ${n}`); await br.close(); S.stop(); process.exit(bad ? 1 : 0);
