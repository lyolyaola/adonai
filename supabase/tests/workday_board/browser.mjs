// «Кто сколько работает» на настоящем сайте стенда: вход людей настоящий, база настоящая. Запускает adonai-qa: QA_API, QA_SITE, QA_SERVICE_KEY. Люди и данные выдуманы.
import { spawnSync } from "node:child_process"; import { devices } from "/opt/runner/node_modules/playwright/index.mjs"; import { T, OUT, login, hosts, done } from "/qa/tests/lib.mjs"; import { u, EMP, seed } from "./data.mjs";
const sql = (q) => { const r = spawnSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", "postgres"], { input: q, encoding: "utf8" }); if (r.status) throw Error(r.stderr); return r.stdout.trim(); };
const today = sql("select (now() at time zone 'Europe/Kyiv')::date"), d = today;
sql(`set session_replication_role = replica; delete from public.user_activity; delete from public.audit_log where user_id is not null; delete from public.employee_1c_links; delete from public.workday_reports; delete from public.office_shifts; delete from public.timesheet; delete from public.onec_raw where meta like 'Документ.%'; update public.app_users set person_id = null where user_id in ('${u("b1")}','${u("c1")}'); delete from public.employees where id between 9501 and 9504; delete from public.persons where id between 9501 and 9504;
 insert into public.user_access(user_id, area, can_view, can_edit) values ('${u("b1")}', 'salary.sheet', true, true) on conflict (user_id, area) do update set can_view = true;`);
sql(seed({ today, d }));
// окно «Начать рабочий день» (v257) здесь не проверяем: снимаем его выдуманным людям, иначе оно закрывает страницу
sql(`update public.app_users set shift_prompt_exempt = true`);
// вчерашние документы одного человека — для линии по дням
const more = sql(`select (date '${d}' - date_trunc('week', date '${d}')::date) > 0`) === "t"; if (more) sql(`set session_replication_role = replica; insert into public.onec_raw(meta, id, kind, data, doc_at, removed, at) select 'Документ.ТТН', 'yy'||g, 'doc', '{"Ответственный":"Справочник.Пользователи:l-free"}', '${d} 12:00'::timestamp at time zone 'Europe/Kyiv' - interval '1 day', false, now() from generate_series(1, 3) g;`);
// ещё люди, чтобы список был длиннее семи строк
sql(`set session_replication_role = replica; ${Array.from({ length: 6 }, (_, i) => `insert into public.onec_raw(meta, id, kind, data, removed, at) values ('Справочник.Пользователи', 'x${i}', 'ref', '{"Наименование":"Оператор ${i + 1}"}', false, now()); insert into public.onec_raw(meta, id, kind, data, doc_at, removed, at) select 'Документ.ТТН', 'x${i}-'||g, 'doc', '{"Ответственный":"Справочник.Пользователи:x${i}"}', '${d} 12:00'::timestamp at time zone 'Europe/Kyiv' + g * interval '1 minute', false, now() from generate_series(1, ${40 - i * 5}) g;`).join("\n")}`);
const calls = [], patch = (r, q) => { if (/\/rpc\/(workday_board|home_issues)/.test(q) && r.request().method() === "POST") calls.push(q.match(/rpc\/(\w+)/)[1]); return false; };
const PC = { viewport: { width: 1366, height: 900 } }, w = (pg, ms = 400) => pg.waitForTimeout(ms), txt = async (pg, s) => (await pg.locator(s).first().innerText()).replace(/[\s\u00a0\u202f]+/g, " ").trim();
const names = (pg) => pg.$$eval(".tb-r .tb-p b", (L) => L.map((x) => x.textContent)), wide = (pg) => pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
// первым открывается вид «Подразделения» (его проверяет workday_firm), здесь — «Люди в программе»
const people = async (pg) => { await pg.waitForSelector(".tb", { timeout: 20000 }); if (await pg.locator('[data-tb-v="ppl"]:not(.on)').count()) await pg.click('[data-tb-v="ppl"]'); await pg.waitForSelector(".tb-r", { timeout: 20000 }); };
{ // владелец, компьютер
  const pg = await login("a1", "#/home", PC, { patch }); await people(pg);
  T("блок грузится после вопросов", calls.indexOf("workday_board") > calls.indexOf("home_issues") && calls.includes("home_issues"), true);
  T("месяц, по документам, сверху больше", [await txt(pg, ".tb-per .on"), await txt(pg, ".tb-h .on"), (await names(pg)).slice(0, 2)], ["Месяц", "Документы 1С ↓", ["Оператор 1", "Оператор 2"]]);
  T("семь строк и «Показать всех»", [(await names(pg)).length, /^Показать всех \(\d+\)$/.test(await txt(pg, ".tb-more"))], [7, true]);
  await pg.click(".tb-more"); T("все люди, Гаврило один", [(await names(pg)).length > 7, (await names(pg)).filter((x) => /Гаврило/.test(x)).length, (await names(pg)).some((x) => /Оксана/.test(x))], [true, 1, false]);
  const G = `[data-tb="e:${EMP.dima}"]`; T("видно, под чьим логином документы", /Оператор · 1С: Оксана Т\./.test(await txt(pg, G)), true);
  T("нет отметок — сказано словами", await txt(pg, `${G} .tb-k-h`), "нет отметок 2 ч в 1С"); T("часы из Табеля", await txt(pg, `[data-tb="e:${EMP.plant}"] .tb-k-h b`), "12 ч"); T("сайт: минуты и действия", [await txt(pg, `${G} .tb-k-site b`), await txt(pg, `${G} .tb-k-site em`)], ["42 мин", "2 действ."]);
  T("вне сайта: со слов, по видам", [await txt(pg, `${G} .tb-k-off b`), /Со слов самого человека: .*Звонки и мессенджеры: 1 ч.*Выезды и маршруты: 1 ч|Со слов самого человека: .*Выезды и маршруты: 1 ч.*Звонки и мессенджеры: 1 ч/.test(await pg.getAttribute(`${G} .tb-k-off`, "title")), await txt(pg, `[data-tb="1c:l-free"] .tb-k-off b`)], ["2 ч", true, "—"]);
  T("вне сайта: сказано, что к часам не прибавляется", /вписывают сами в «Итог рабочего дня», к часам это не прибавляется/.test(await txt(pg, ".tb-note")), true);
  T("линия у каждого, подпись столбца", [await pg.locator(".tb-r .tb-l-docs svg").count() > 7, /По дням/.test(await txt(pg, ".tb-h"))], [true, true]);
  { const bx = await pg.locator(`[data-tb="1c:l-free"] .tb-l`).boundingBox(), n = Number(d.slice(8)), all = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7), 0)).getUTCDate(); await pg.mouse.move(bx.x + (n - 0.5) / all * bx.width, bx.y + 10);
    T("подсказка: день и цифра", /: 9, день ещё идёт$/.test(await txt(pg, ".tb-tip")), true); if (more && n > 1) { await pg.mouse.move(bx.x + (n - 1.5) / all * bx.width, bx.y + 10); T("подсказка: вчера", /: 3$/.test(await txt(pg, ".tb-tip")), true); } await pg.locator(".tb").screenshot({ path: OUT + "/линия — подсказка.png" });
    await pg.mouse.move(5, 5); T("подсказка уходит", await pg.isVisible(".tb-tip"), false); }
  T("видно, на какое время данные", /^1С: выгрузка 19:05 · сайт: \d\d:\d\d$/.test(await txt(pg, ".tb-as")), true);
  T("порядок и смысл объяснены", /Порядок: по столбцу «Документы 1С».*Работа у всех разная/.test(await txt(pg, ".tb-note")), true);
  await pg.locator(".tb").scrollIntoViewIfNeeded(); await pg.locator(".tb").screenshot({ path: OUT + "/кто сколько работает — компьютер.png" });
  await pg.click('[data-tb-s="h"]'); T("по часам: первым Табель", [(await names(pg))[0], await txt(pg, ".tb-h .on")], ["Завод Тестовий", "Рабочие часы ↓"]);
  await pg.click('[data-tb-s="site"]'); T("по сайту: первым владелец", await pg.locator(".tb-r").first().getAttribute("data-tb"), "u:" + u("a1"));
  await pg.click('[data-tb-s="off"]'); T("по работе вне сайта", [await pg.locator(".tb-r").first().getAttribute("data-tb"), await txt(pg, ".tb-h .on"), await pg.locator(".tb-l-off").count()], ["e:" + EMP.dima, "Вне сайта, со слов ↓", 2]); await pg.click('[data-tb-s="site"]');
  const c0 = calls.length; await pg.click('[data-tb-p="week"]'); await pg.waitForSelector(".tb-r"); await pg.click('[data-tb-p="day"]'); await pg.waitForSelector(".tb-r"); T("за день линии нет", await pg.locator(".tb-l").count(), 0); T("день: «сегодня», вперёд нельзя", [await txt(pg, ".tb-nav span"), await pg.isDisabled('[data-tb-go="1"]')], ["сегодня", true]);
  await pg.click('[data-tb-p="week"]'); await w(pg, 150); T("повтор периода не идёт на сервер", calls.length - c0, 2);
  await pg.click('[data-tb-p="day"]'); await pg.click('[data-tb-go="-1"]'); await pg.click('[data-tb-go="-1"]'); await w(pg, 900); T("позавчера пусто: сказано словами", await txt(pg, ".tb-empty"), "За этот период данных ещё нет."); await pg.click('[data-tb-go="1"]'); await pg.click('[data-tb-go="1"]'); await pg.waitForSelector(".tb-r");
  T("страница не шире экрана", await wide(pg), true);
  if (!(await pg.locator(G).count())) await pg.click(".tb-more"); await pg.click(G); await pg.waitForSelector(".wd-card.wd-pick", { timeout: 20000 });
  T("строка открывает человека в «Фотографии дня»", [/Гаврило Тестовий/.test(await txt(pg, ".wd-pick")), await pg.inputValue("#wdDate"), await pg.locator(".wd-pick").count()], [true, d, 1]);
  T("там те же документы", /1С: 4 док\./.test(await txt(pg, ".wd-pick")), true); await pg.screenshot({ path: OUT + "/кто сколько работает — переход.png" });
  await pg.goBack(); await pg.waitForSelector(".tb-r"); T("выбор периода и столбца запомнен", [await txt(pg, ".tb-per .on"), await txt(pg, ".tb-h .on")], ["День", "На сайте ↓"]);
  await pg.click('[data-tb-p="month"]'); await pg.waitForSelector(".tb-r"); if (!(await pg.locator(G).count())) await pg.click(".tb-more"); await pg.click(G); await pg.waitForSelector("tr.wd-pick", { timeout: 20000 }); T("из месяца — строка месяца", /Гаврило Тестовий.* 4 \/ 1 дн/.test(await txt(pg, "tr.wd-pick")), true);
  await pg.goBack(); await pg.waitForSelector(".tb-r"); T("полосы одной дорожки", await pg.$$eval(".tb-k-docs .tb-bar", (L) => new Set(L.map((x) => Math.round(x.getBoundingClientRect().width))).size), 1);
  await pg.click('[data-tb-s="h"]'); await pg.click(`[data-tb="e:${EMP.sheet}"]`); await pg.waitForSelector("#stForm", { timeout: 20000 }); T("человек только из Табеля открывает карточку сотрудника", await txt(pg, ".d-title"), "Табель Тестовий");
  T("ошибок страницы нет, владелец", pg.errs, []); await pg.context().close();
}
{ // «Зарплата» видит
  const pg = await login("b1", "#/home", PC, { patch }); await people(pg); T("человек с «Зарплатой» видит блок", (await names(pg)).length, 7); T("ошибок страницы нет, зарплата", pg.errs, []); await pg.context().close();
}
{ // кассир не видит, сайт за ним и не ходит
  calls.length = 0; const pg = await login("c1", "#/home", PC, { patch }); await pg.waitForSelector("#hiList", { timeout: 20000 }); await w(pg, 2500); T("кассир: блока нет, запроса нет", [await pg.locator("#hiTeam, .tb").count(), calls.includes("workday_board"), calls.includes("home_issues")], [0, false, true]);
  const code = await pg.evaluate(async () => { try { await Api.rpc("workday_board", { p: {} }); return "данные отданы"; } catch (e) { return String((e && e.message) || e); } }).catch(() => "нет Api"); T("кассир: прямой запрос отказан", /not_allowed|нет Api/i.test(code), true);
  T("ошибок страницы нет, кассир", pg.errs, []); await pg.context().close();
}
{ // телефон и языки
  const pg = await login("a1", "#/home", { ...devices["Pixel 7"] }, { patch }); await people(pg); await pg.locator(".tb").scrollIntoViewIfNeeded();
  T("телефон: вбок не вылезает", await wide(pg), true); T("телефон: цифры не наползают", await pg.$$eval(".tb-c b", (L) => L.every((x) => x.scrollWidth <= x.closest(".tb-c").clientWidth + 1)), true); await pg.locator(".tb").screenshot({ path: OUT + "/кто сколько работает — телефон.png" });
  for (const [l, a, b] of [["uk", "Хто скільки працює", "Документи 1С ↓"], ["en", "Who works how much", "1C documents ↓"]]) { sql(`update public.app_users set lang = '${l}' where user_id = '${u("a1")}'`); await pg.addInitScript((x) => localStorage.setItem("adonai.lang", x), l); await pg.reload(); await people(pg); T(`язык ${l}`, [await txt(pg, ".tb-t"), await txt(pg, ".tb-h .on"), await wide(pg)], [a, b, true]); }
  sql(`update public.app_users set lang = 'ru' where user_id = '${u("a1")}'`); T("ошибок страницы нет, телефон", pg.errs, []); await pg.context().close();
}
T("браузер обращался только к стенду", [...hosts.keys()].filter((h) => h && !h.startsWith("gateway:")), []); await done();
