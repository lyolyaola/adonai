// «Комментарий» ордера: всё, что про него написано в один-эс (Оля, 28.12.2026: «Пускай тут в комментарии выпадает все с 1С, все, что написано.
// И вид договора, и подотчетник он, или на что он взял, назначение»). Одно и то же в журнале, в черновиках дня и на главной у директора.
// Читает cash_notes, ничего не записывает. Комментарий сайта всегда первый и остаётся как есть.
window.adonaiCashNote = (ctx) => {
  "use strict";
  const { Api, esc, kinds } = ctx, T = (ru, uk, en) => (ctx.lang === "uk" ? uk : ctx.lang === "en" ? en : ru);
  const M = new Map(), key = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  // до тысячи ордеров за раз; не ответил сервер — таблица работает и без пояснений
  async function load(ids) {
    const L = [...new Set((ids || []).map(Number).filter((x) => x > 0))];
    for (let i = 0; i < L.length; i += 1000) {
      const part = L.slice(i, i + 1000); let r = null; const ask = () => Api.rpc("cash_notes", { p: { ops: part } }); try { r = await ask().catch(() => new Promise((ok) => setTimeout(ok, 1500)).then(ask)); } catch (_) { return false; }
      if (r) part.forEach((id) => { if (r[id]) M.set(id, r[id]); else M.delete(id); });
    }
    return true;
  }
  const of = (o) => M.get(Number(o.op || o.id)) || null;
  // повторяет вид операции — в строку не ставим, в подсказке и в самом ордере видно всё
  const SAME = { buyer: /оплата покупател/i, retail: /виторг|выручк/i, supplier: /^оплата п[оі]ст/i, accountable: /п[іо]д ?(зв[іи]т|отч)|підзвіт/i, accountable_return: /п[іо]д ?(зв[іи]т|отч)|підзвіт/i, from_desk: /між власними|перемещ|переміщ/i, to_desk: /між власними|перемещ|переміщ/i };
  const USUAL = { supplier: /^покупка товар/i, supplier_return: /^покупка товар/i, accountable: /^відрядження|^командировк/i, accountable_return: /^відрядження|^командировк/i, salary: /^оплата прац|^оплата труда/i };
  const ctTxt = (n) => (n.ct || n.ctk ? T("договор", "договір", "contract") + (n.ctk ? " " + n.ctk.toLowerCase() : "") + (n.ct ? " «" + n.ct + "»" : "") : "");
  const what = (n) => (n && n.what) || [], kindOf = (o) => (kinds && kinds[o.kind]) || "";
  const BLANK = () => T("на что взяли, в один-эс не написано", "на що взяли, в один-ес не написано", "1C does not say what for");
  // main — написано людьми, rest — что известно из самого ордера. k: добавить вид операции
  function parts(o, opt) {
    const n = of(o), p = opt || {}, main = [], put = (s) => { const x = String(s || "").trim(), k = key(x); if (x && !main.some((m) => key(m) === k)) main.push(x); };
    if (!p.bare) put(o.comment); if (!n) return { main: main.join(" · "), rest: p.kind ? kindOf(o) : "", n: null };
    put(n.comment); what(n).slice(0, 4).forEach(put); if (what(n).length > 4) main.push(T("ещё", "ще", "more") + " " + (what(n).length - 4));
    const items = (n.items || []).filter((x) => !(SAME[o.kind] && SAME[o.kind].test(x))), aim = n.aim && !/^(інше|прочее)$/i.test(n.aim) && !(USUAL[o.kind] && USUAL[o.kind].test(n.aim)) ? n.aim : "";
    return { n, main: main.join(" · "), rest: [n.blank && !main.length ? BLANK() : "", n.who ? T("через", "через", "via") + " " + n.who : "", items.join(", "), p.nokind ? "" : kindOf(o), ctTxt(n), aim].filter(Boolean).join(" · ") };
  }
  const html = (o, opt) => { const p = parts(o, opt); return esc(p.main) + (p.rest ? `${p.main ? " · " : ""}<span class="cn-r">${esc(p.rest)}</span>` : ""); };
  const rows = (o) => { const n = of(o); return !n ? [] : [[T("Комментарий в один-эс", "Коментар в один-ес", "Comment in 1C"), n.comment], [T("На что", "На що", "What for"), what(n).join("; ") || (n.blank ? T("в один-эс не написано", "в один-ес не написано", "not stated in 1C") : "")],
    [T("Через кого", "Через кого", "Via"), n.who], [T("Вид операции", "Вид операції", "Kind"), kindOf(o)], [T("Вид договора", "Вид договору", "Contract kind"), n.ctk], [T("Договор", "Договір", "Contract"), n.ct],
    [T("Статья", "Стаття", "Item"), (n.items || []).join(", ")], [T("Подразделение", "Підрозділ", "Department"), n.dept], [T("Назначение денег", "Призначення грошей", "Purpose of cash"), n.aim]].filter((x) => x[1]); };
  // подсказка при наведении: по строке на показатель
  const full = (o) => [String(o.comment || "").trim(), ...rows(o).map(([k, v]) => k + ": " + v)].filter(Boolean).join("\n");
  // внутри ордера: только то, чего в карточке ещё нет
  const box = (o) => { const N = [T("Комментарий в один-эс", "Коментар в один-ес", "Comment in 1C"), T("На что", "На що", "What for"), T("Вид договора", "Вид договору", "Contract kind"), T("Назначение денег", "Призначення грошей", "Purpose of cash")];
    return rows(o).filter(([k]) => N.includes(k)).map(([k, v]) => `<dl class="kv"><dt>${esc(k)}</dt><dd><span>${esc(v)}</span></dd></dl>`).join(""); };
  return { load, of, parts, html, full, box };
};
