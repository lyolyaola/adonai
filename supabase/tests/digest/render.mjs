// Письмо без базы: три языка, экранирование, пустой день, неполные данные, незнакомые строки. Строки PASS/FAIL читает стенд.
import { render, KEYS } from "../../functions/digest/render.js";
let bad = 0; const T = (n, g, w) => { const ok = JSON.stringify(g) === JSON.stringify(w); bad += !ok; console.log(ok ? `PASS | ${n}` : `FAIL | ${n} | ожидали ${JSON.stringify(w)} | получили ${JSON.stringify(g)}`); };
const S = "https://site.invalid/adonai", day = "2026-12-23", all = { day, y: KEYS.map((k) => ({ k, n: 1, in: 1, out: 2, move: 0 })), a: [], n: [] };
for (const l of ["ru", "uk", "en"]) { const m = render(all, l, S); T(`${l}: все строки названы, пустых мест нет`, [/undefined|null|\{\w+\}|NaN/.test(m.html + m.text + m.subject), m.html.includes(`lang="${l}"`)], [false, true]); }
T("английское письмо без кириллицы", /[а-яіїєґ]/i.test(render(all, "en", S).text), false);
T("в украинском нет русских букв ы, э, ъ, ё", /[ыэъё]/i.test(render(all, "uk", S).text), false);
T("незнакомый язык — русский", render(all, "de", S).subject, "Адонай: сводка за 23 декабря");
const x = render({ day, y: [{ k: "bank", n: 2, by: [{ name: '<img src=x onerror=alert(1)> "А"', n: 1 }, { fop: 1, n: 1 }] }], a: [], n: [{ ru: "<script>1</script>\r\nBcc: x" }] }, "ru", S);
T("названия и новости экранируются, перевод строки не проходит", [x.html.includes("<img src=x"), x.html.includes("<script"), /\r|\nBcc/.test(x.text)], [false, false, false]);
const e = render({ day, y: [], a: [], n: [] }, "ru", S); T("пустой день: «новых событий нет», без «срочных дел нет»", [e.text.includes("Новых событий нет."), e.text.includes("Срочных дел нет")], [true, false]);
const st = render({ day, y: [{ k: "bank", n: 0, by: [], stale: true }, { k: "doc.receipt", n: 3, stale: true }], a: [], n: [] }, "ru", S);
T("устаревший источник: нет данных — словами, не 0; неполное помечено", [st.text.includes("Банк, операций: нет данных"), st.text.includes("Поступление товаров и услуг: 3, данные неполные"), st.text.includes("ещё не дошла")], [true, true, true]);
T("незнакомая строка в письмо не попадает", render({ day, y: [{ k: "salary_secret", n: 5 }], a: [], n: [] }, "ru", S).text.includes("salary"), false);
const links = [...render(all, "ru", S).html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
T("ссылки: только сайт, раздел и дата; ключей и id нет", links.filter((u) => !/^https:\/\/site\.invalid\/adonai\/(#\/[a-z/]+(\?d=2026-12-23(&amp;k=[a-z]+)?)?)?$/.test(u)), []);
T("в письме нет картинок, скриптов и счётчиков открытий", /<img|<script|<iframe|url\(/i.test(render(all, "ru", S).html), false);
process.exit(bad ? 1 : 0);
