// График «ожидалось и пришло»: настоящий код рисования из assets/app.js и настоящий словарь, данные выдуманные. node chart.mjs
import { readFileSync } from "node:fs"; import vm from "node:vm";
const root = new URL("../../../", import.meta.url), app = readFileSync(new URL("assets/app.js", root), "utf8"), a = app.indexOf("    const COLORS = ["), z = app.indexOf("    // график по журналу, который человеку не открыт");
let bad = 0; const T = (n, c, g) => { if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " → " + JSON.stringify(g)?.slice(0, 500))); };
const dict = readFileSync(new URL("assets/i18n.js", root), "utf8"), tr = (k, i) => { const m = dict.match(new RegExp(`"${k}": \\["([^"]+)", "([^"]+)"\\]`)); return m && m[i + 1]; };
const ctx = { t: (s, p) => Object.entries(p || {}).reduce((x, [k, v]) => x.replace(`{${k}}`, v), s), L: { locale: "ru-RU", lang: "ru" }, money: (n) => Number(n).toLocaleString("ru-RU"), esc: (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`), canSee: () => true, state: {} };
vm.runInNewContext(app.slice(a, z) + "\n;globalThis.X = { drawQ, legendQ, subQ, HINTS };", ctx); const { drawQ, legendQ, subQ, HINTS } = ctx.X;
const day = (n) => new Date(Date.UTC(2026, 11, 21 + n)).toISOString().slice(0, 10), d = { dataset: "cash_plan", x: "day", time: true, measures: ["plan", "came"], from: day(0), to: day(14), internal: null, rows: Array.from({ length: 15 }, (_, n) => ({ k: day(n), v: [1000 + n * 10, n < 7 ? 900 : 0] })) };
let h = drawQ({ type: "bar" }, d); T("столбики: 15 дней по два", (h.match(/class="ch-col"/g) || []).length === 15 && (h.match(/class="bw"/g) || []).length === 30, h); T("подсказка дня: ожидается и пришло", /21 дек[^"]*: ожидается 1\D?000 ₴ · пришло 900 ₴/.test(h), h.slice(0, 400));
T("цвета: пришло — зелёный прихода, ожидается — серый", /background:#94a3b8/.test(h) && /background:var\(--in\)/.test(h)); h = legendQ({ type: "bar" }, d); T("подписи цветов", /ожидается/.test(h) && /пришло/.test(h), h); T("период под названием", /21 дек.*4 янв/.test(subQ({}, d)), subQ({}, d));
h = drawQ({ type: "line" }, d); T("линией тоже рисуется", (h.match(/<polyline/g) || []).length === 2); h = drawQ({ type: "table" }, d); T("таблицей тоже", /<th>ожидается<\/th><th>пришло<\/th>/.test(h), h.slice(0, 300));
h = drawQ({ type: "number" }, { dataset: "cash_plan", x: null, measures: ["left"], rows: [{ k: null, v: [555] }] }); T("одной цифрой: ещё ждём", /ещё ждём/.test(h) && /555 ₴/.test(h), h);
T("касса без внутренних перемещений — подписано", /без внутренних перемещений/.test(subQ({}, { dataset: "cash", internal: "exclude", from: day(0), to: day(6) })));
const H = HINTS().find((x) => /ожидалось и пришло/.test(x)); T("подсказка на главной есть", !!H); for (const k of ["ожидается", "пришло", "ещё ждём", H]) T("перевод: " + k, tr(k, 0) && tr(k, 1), k);
console.log(bad ? `${bad} FAIL` : "все ok"); process.exit(bad ? 1 : 0);
