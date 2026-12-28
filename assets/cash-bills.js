// Накладные, которые оплачивает покупатель (Оля, 28.12.2026: «нужно подтягивать документ, который он оплачивает… если это 1, 2 и 3 накладные могут быть»).
// Одно и то же в черновиках дня (cash-grid.js) и в карточке ордера, который ждёт один-эс (cash-wait.js). Список и долги считает сервер (cash_bills).
// Долг на сайте и в один-эс бывает разный: его показываем, но накладную можно оплатить на всю её сумму и найти по номеру, даже если по сайту она погашена.
window.adonaiCashBills = (ctx) => {
  "use strict";
  const { esc, money, Api } = ctx, T = (ru, uk, en) => (ctx.lang === "uk" ? uk : ctx.lang === "en" ? en : ru);
  const c2 = (x) => Math.round(Number(x || 0) * 100) / 100, F = (n) => money(c2(n)), SHOW = 10;
  const dm = (d) => String(d || "").slice(0, 10).split("-").reverse(), short = (d) => dm(d).slice(0, 2).join("."), full = (d) => dm(d).join(".");
  const num = (x) => (x.kind === "Остаток" ? T("долг на 01.01", "борг на 01.01", "debt on 01.01") : x.no ? String(x.no).replace(/^\D*0*/, "") : T("без номера", "без номера", "no number"));
  const id = (d) => d.contract + "|" + d.doc, blank = () => ({ on: [], man: 0, q: "", all: 0 });
  // номера одной строкой: «90004, 90005»
  const line = (L) => (L || []).filter((x) => x.no || x.kind === "Остаток").map(num).join(", ");

  /* ---------- список с сервера ---------- */
  const memo = new Map();
  function get(q, ready) {
    const k = [q.desk, q.company || "", q.cp, q.wait || ""].join("|"), h = memo.get(k); if (h) { if (!h.D && ready) h.wait.push(ready); return h.D; }
    const n = { D: null, wait: ready ? [ready] : [] }; memo.set(k, n);
    Api.rpc("cash_bills", { p: { desk: q.desk, company: q.company || "", cp: q.cp, wait: q.wait || "" } }).then((r) => { n.D = { docs: (r && r.docs) || [], hidden: Number((r && r.hidden) || 0), contracts: (r && r.contracts) || [] }; })
      .catch(() => { n.D = { docs: [], hidden: 0, contracts: [], bad: 1 }; memo.delete(k); }).finally(() => n.wait.forEach((f) => f())); return null;
  }
  const forget = () => memo.clear();

  /* ---------- счёт ---------- */
  const free = (d) => c2(Math.max(0, Number(d.debt) - Number(d.held || 0))), cap = (d) => free(d) || c2(d.amt);
  const picked = (D, b) => (D && b ? D.docs.filter((d) => b.on.includes(id(d))).slice().sort((a, z) => String(a.at).localeCompare(String(z.at)) || String(a.no).localeCompare(String(z.no))) : []);
  // сумму раскладываем от старой накладной к новой: хватает на все целиком — целиком, иначе по долгу; что осталось — аванс
  function plan(D, b, amount) {
    const P = picked(D, b), all = c2(P.reduce((a, d) => a + Number(d.amt), 0)), whole = P.length > 0 && amount >= all; let left = c2(amount);
    const L = P.map((d) => { const need = whole ? c2(d.amt) : cap(d), x = Math.min(left, need); left = c2(left - x); return { d, amt: c2(x), need }; });
    return { L, adv: L.length ? left : 0, short: L.filter((x) => !(x.amt > 0)), need: c2(P.reduce((a, d) => a + cap(d), 0)) };
  }
  const split = (D, b, amount) => { const p = plan(D, b, amount); return p.L.length ? [...p.L.map((x) => ({ contract: x.d.contract, doc: x.d.doc, amt: x.amt })), ...(p.adv > 0 ? [{ contract: p.L[p.L.length - 1].d.contract, amt: p.adv }] : [])] : null; };
  // сумма ровно как у одной накладной или у нескольких подряд — предлагаем их уже отмеченными. Подходит больше одного варианта — не гадаем
  function guess(D, amount) {
    if (!D || !(amount > 0)) return []; const O = D.docs.filter((d) => free(d) > 0).sort((a, z) => String(a.at).localeCompare(String(z.at)) || String(a.no).localeCompare(String(z.no)));
    const one = O.filter((d) => free(d) === amount || (c2(d.amt) === amount && !Number(d.held))); if (one.length) return one.length === 1 ? [id(one[0])] : []; const hit = [];
    for (let i = 0; i < O.length; i++) for (let s = free(O[i]), j = i + 1; j < O.length && j < i + 6; j++) { s = c2(s + free(O[j])); if (s === amount) hit.push(O.slice(i, j + 1).map(id)); if (s >= amount) break; }
    return hit.length === 1 ? hit[0] : [];
  }
  // пока человек не трогал галочки, подбирает сайт
  const sync = (D, b, amount) => { if (D && b && !b.man) b.on = guess(D, amount); return b; };
  const shortTxt = (D, b, amount) => { const p = plan(D, b, amount); return p.short.length ? T("На накладную {n} денег не хватило: снимите её или поправьте сумму.", "На накладну {n} грошей не вистачило: зніміть її або виправте суму.", "Nothing left for invoice {n}: untick it or fix the sum.").replace("{n}", p.short.map((x) => num(x.d)).join(", ")) : ""; };

  /* ---------- вид ---------- */
  function shown(D, b) {
    const q = String(b.q || "").replace(/\D/g, ""); if (q) { const L = D.docs.filter((d) => num(d).includes(q) || b.on.includes(id(d))); return { L: L.slice(0, 20), more: 0, none: !D.docs.some((d) => num(d).includes(q)) && q }; }
    const L = D.docs.filter((d) => free(d) > 0 || b.on.includes(id(d))), few = b.all ? L : L.filter((d, i) => i < SHOW || b.on.includes(id(d))); return { L: few, more: L.length - few.length, none: "" };
  }
  function chip(D, d, p) {
    const x = p.L.find((z) => z.d === d), on = !!x, m = D.contracts.length > 1 ? (D.contracts.find((c) => c.id === d.contract) || {}).name || "" : "", part = on && x.amt !== c2(d.amt);
    const sum = on ? F(x.amt) + (part ? " " + T("из", "з", "of") + " " + F(d.amt) : "") : free(d) ? F(free(d)) + (free(d) !== c2(d.amt) ? " " + T("из", "з", "of") + " " + F(d.amt) : "") : F(d.amt);
    const st = d.held ? T("уже в {n}", "вже в {n}", "already in {n}").replace("{n}", d.held_no || T("другом ордере", "іншому ордері", "another order")) : !free(d) ? T("по сайту оплачена", "за сайтом оплачена", "paid, by the site") : "";
    const tip = [T("Накладная", "Накладна", "Invoice") + " " + num(d) + " " + T("от", "від", "of") + " " + full(d.at), T("сумма", "сума", "sum") + " " + F(d.amt), T("долг", "борг", "debt") + " " + F(d.debt), m, st].filter(Boolean).join(", ");
    return `<label class="cb-c${on ? " on" : ""}" title="${esc(tip)}"><input type="checkbox" data-bd="${esc(id(d))}"${on ? " checked" : ""}><b>${esc(num(d))}</b><i>${esc(short(d.at))}</i><span class="num">${esc(sum)}</span>${st ? `<em>${esc(st)}</em>` : ""}</label>`;
  }
  // внутренность блока: галочки и что получилось
  function body(D, b, amount) {
    if (!D) return `<span class="cb-n">${esc(T("ищу накладные…", "шукаю накладні…", "loading invoices…"))}</span>`; if (D.bad) return `<span class="cb-n">${esc(T("Накладные не загрузились. Можно провести без них.", "Накладні не завантажилися. Можна провести без них.", "Invoices did not load. You can post without them."))}</span>`;
    const p = plan(D, b, amount), s = shown(D, b), part = p.L.filter((x) => x.amt > 0 && x.amt < x.need), S = [];
    if (p.L.length) {
      if (!b.man) S.push(T("подобрано по сумме, проверьте", "підібрано за сумою, перевірте", "matched by the sum, please check"));
      if (p.adv > 0) S.push(T("сверх накладных {s}: запишется авансом", "понад накладні {s}: запишеться авансом", "{s} over the invoices: goes as an advance").replace("{s}", F(p.adv)));
      if (part.length && amount > 0) S.push(T("не хватает до полной оплаты: {s}", "не вистачає до повної оплати: {s}", "short of full payment: {s}").replace("{s}", F(p.L.reduce((a, x) => a + x.need - x.amt, 0))));
    } else if (amount > 0 && s.L.length && !b.q) S.push(T("не отметите — проведётся без накладной", "не позначите — проведеться без накладної", "leave unticked to post without an invoice"));
    const none = s.none ? T("Накладной {n} у этого покупателя нет. Если она ещё не пришла из один-эс, впишите номер в комментарий.", "Накладної {n} у цього покупця немає. Якщо вона ще не прийшла з один-ес, впишіть номер у коментар.", "This buyer has no invoice {n}. If it has not come from 1C yet, put the number in the comment.").replace("{n}", s.none)
      : !s.L.length ? T("Непогашенных накладных нет. За 60 дней можно найти по номеру.", "Непогашених накладних немає. За 60 днів можна знайти за номером.", "No unpaid invoices. Find one of the last 60 days by number.") : "";
    return s.L.map((d) => chip(D, d, p)).join("") + (s.more ? `<button type="button" class="cb-m" data-bm>${esc(T("ещё", "ще", "more"))} ${s.more}</button>` : "") + (none ? `<span class="cb-n">${esc(none)}</span>` : "") + (S.length ? `<span class="cb-s">${esc(S.join(" · "))}</span>` : "") + (D.hidden ? `<span class="cb-n">${esc(T("Закрытых для вас накладных: {n}", "Закритих для вас накладних: {n}", "Invoices closed to you: {n}").replace("{n}", D.hidden))}</span>` : "");
  }
  const PH = T("№ накладной", "№ накладної", "invoice №"), LBL = T("Накладные", "Накладні", "Invoices");
  const pickOne = (D, b) => { const q = String(b.q || "").replace(/\D/g, ""); if (!D || !q) return null; const L = D.docs.filter((d) => num(d).includes(q)), e = L.find((d) => num(d) === q); return e || (L.length === 1 ? L[0] : null); };
  const flip = (b, k, on) => { b.man = 1; b.on = b.on.filter((x) => x !== k); if (on) b.on.push(k); };

  /* ---------- в карточке ордера: сумма уже есть, выбирают только накладные ---------- */
  function edit(el, q, had, save) {
    const b = { ...blank(), man: (had || []).length ? 1 : 0, on: (had || []).filter((x) => x.doc).map((x) => x.contract + "|" + x.doc) }; let D = null;
    const go = () => { if (!el.isConnected) return; D = get(q, go); if (D) (had || []).forEach((x) => { if (x.doc && !D.docs.some((d) => id(d) === x.contract + "|" + x.doc)) D.docs.push({ ...x, amt: x.sum, debt: 0 }); }); sync(D, b, q.amount); el.innerHTML = `<div class="cb cb-w"><input class="input in-sm" data-bq inputmode="numeric" placeholder="${esc(PH)}" aria-label="${esc(PH)}" value="${esc(b.q)}"><div class="cb-l">${body(D, b, q.amount)}</div></div><div class="cb-w-a"><button type="button" class="btn btn-sm btn-primary" data-bs${D && !D.bad ? "" : " disabled"}>${esc(T("Сохранить накладные", "Зберегти накладні", "Save invoices"))}</button></div>`; };
    const re = () => { el.querySelector(".cb-l").innerHTML = body(D, b, q.amount); };
    el.addEventListener("change", (e) => { if (e.target.dataset.bd) { flip(b, e.target.dataset.bd, e.target.checked); re(); } });
    el.addEventListener("input", (e) => { if (e.target.dataset.bq !== undefined) { b.q = e.target.value; if (D) re(); } });
    el.addEventListener("keydown", (e) => { if (e.key !== "Enter" || e.target.dataset.bq === undefined) return; e.preventDefault(); const d = pickOne(D, b); if (!d) return; flip(b, id(d), true); b.q = e.target.value = ""; re(); });
    el.addEventListener("click", (e) => { if (e.target.closest("[data-bm]")) { b.all = 1; return re(); } const s = e.target.closest("[data-bs]"); if (!s || !D || D.bad) return; const w = shortTxt(D, b, q.amount); if (w) return ctx.toast(w); save(split(D, b, q.amount) || [], s); });
    go();
  }
  return { get, forget, blank, sync, plan, split, shortTxt, body, pickOne, flip, id, line, num, edit, PH, LBL, F };
};
