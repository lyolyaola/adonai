// «Расшифровка платежа» в ПКО «Оплата от покупателя», как в один-эс (CASH-SETTLE-001, 24.12.2026).
// Одна оплата — несколько накладных и договоров, остаток явно авансом. Долги и проверки считает сервер (cash_split), здесь только ввод.
window.adonaiCashSplit = (ctx) => {
  "use strict";
  const { t, esc, money, Api, fmtD } = ctx, $ = (s, r) => r.querySelector(s), $$ = (s, r) => [...r.querySelectorAll(s)];
  const c2 = (x) => Math.round(Number(x || 0) * 100) / 100, num = (v) => { const s = String(v || "").replace(/\s/g, "").replace(",", "."); return s === "" ? 0 : Number(s); }, put = (n) => n ? String(c2(n)).replace(".", ctx.decimal) : "";
  const KIND = { "Документ.РеализацияТоваровУслуг": t("Реализация"), "Документ.КорректировкаДолга": t("Корректировка долга"), "Документ.РеализацияУслугПоПереработке": t("Переработка"), "Остаток": t("Долг на 01.01.2026") };
  const name = (x) => x.kind === "Остаток" ? KIND["Остаток"] : [KIND[x.kind] && x.kind !== "Документ.РеализацияТоваровУслуг" ? KIND[x.kind] : "", x.no ? "№ " + x.no : t("без номера"), x.at ? t("от") + " " + fmtD(String(x.at).slice(0, 10)) : ""].filter(Boolean).join(" ");

  /* ---------- в форме ---------- */
  // el — место в форме; get() → {kind, desk, company, cp, amount}; src — {op} правка, {copy} копия
  function form(el, get, src, onMode) {
    let mode = "one", R = null, was = "", seq = 0, amt = new Map(), adv = [], gone = [], ct = "", first = true, bad = "", off = false;
    const cname = (id) => { const c = ((R && R.contracts) || []).find((x) => x.id === id); return c ? c.name || c.code : ""; };
    const lines = () => [...((R && R.docs) || []).filter((d) => num(amt.get(d.doc)) > 0).map((d) => ({ contract: d.contract, doc: d.doc, amt: c2(num(amt.get(d.doc))) })), ...adv.filter((a) => num(a.amt) > 0).map((a) => ({ contract: a.contract, amt: c2(num(a.amt)) }))];
    const sum = () => c2(lines().reduce((s, x) => s + x.amt, 0));
    async function upd() {
      const g = get(), on = g.kind === "buyer" && !!g.cp, key = on ? [g.cp, g.desk, g.company].join() : "";
      // контрагента сейчас меняют: раздел прячем, но помним, чтобы потом сказать, какие строки сняты
      if (g.kind === "buyer" && !g.cp && was) { off = true; el.classList.add("hidden"); onMode(false); return; }
      if (off) { off = false; el.classList.remove("hidden"); onMode(mode === "list"); }
      if (key === was) { foot(); return; } const change = was && key; was = key; const my = ++seq;
      if (!on) { R = null; mode = "one"; amt = new Map(); adv = []; gone = []; draw(); return; }
      let r = null, cp = null; bad = "";
      try {
        r = await Api.rpc("cash_split", { p: { action: "docs", cp: g.cp, desk: g.desk, company: g.company || null, op: src.op || null } });
        if (first && src.copy) cp = await Api.rpc("cash_split", { p: { action: "copy", op: src.copy } });
      } catch (e) { bad = ctx.errText(e); }
      if (my !== seq || !el.isConnected) return;
      const had = lines(); R = r; const L = first && !change ? (src.op ? (r && r.lines) || [] : cp || []) : [];
      if (change) {  // другой контрагент или организация: чужие накладные снимаем и говорим об этом
        const ok = new Set(((r && r.docs) || []).map((d) => d.doc)), lost = had.filter((x) => !x.doc || !ok.has(x.doc)).length;
        amt = new Map([...amt].filter(([k]) => ok.has(k))); adv = []; gone = [];
        if (lost && mode === "list") ctx.toast(t("Контрагент или организация другие: прежние накладные сняты с расшифровки."));
      }
      first = false;
      if (L.length) {
        mode = "list"; const open = new Set(((r && r.docs) || []).map((d) => d.doc));
        L.forEach((x) => { if (x.locked) gone.push({ locked: true }); else if (!x.doc) adv.push({ contract: x.contract, amt: put(x.amt) }); else if (open.has(x.doc)) amt.set(x.doc, put(src.op ? x.amt : Math.min(Number(x.amt), Number(x.debt)))); else gone.push(x); });
      }
      if (ct && !((r && r.contracts) || []).some((c) => c.id === ct)) ct = "";
      draw();
    }
    function draw() {
      if (!R) { el.innerHTML = bad ? `<div class="field-note cf-diff bad">${esc(t("Накладные не загрузились: {x}", { x: bad }))}</div>` : ""; onMode(false); return; }
      const cs = R.contracts || [], many = cs.length > 1;
      if (!cs.length) { el.innerHTML = ""; onMode(false); return; }
      onMode(mode === "list");
      const D = (R.docs || []).filter((d) => !ct || d.contract === ct || num(amt.get(d.doc)) > 0);
      el.innerHTML = `<div class="field cs"><label>${esc(t("Расшифровка платежа"))}</label>
        <div class="seg seg-sm" data-cs="mode">${[["one", t("Без разбивки")], ["list", t("Списком")]].map(([k, n]) => `<button type="button" data-m="${k}" class="${mode === k ? "on" : ""}">${esc(n)}</button>`).join("")}</div>
        ${mode === "one" ? `<div class="field-note">${esc(t("Деньги закроют самые старые накладные по договору."))}</div>` : `
        <div class="cs-tools">${many ? `<select class="sel-sm" data-native data-cs="ct" aria-label="${esc(t("Договор"))}"><option value="">${esc(t("Все договоры"))}</option>${cs.map((c) => `<option value="${esc(c.id)}"${c.id === ct ? " selected" : ""}>${esc([c.name, c.code].filter(Boolean).join(" · "))}</option>`).join("")}</select>` : ""}
          <button type="button" class="btn btn-sm" data-cs="fill" title="${esc(t("Разложить сумму по накладным, начиная с самой старой"))}">${esc(t("Заполнить"))}</button><button type="button" class="btn btn-sm" data-cs="clear">${esc(t("Очистить"))}</button></div>
        <div class="cs-list">${gone.map((x, i) => `<div class="cs-r cs-off"><span><b>${esc(x.locked ? t("Накладная закрыта для вас") : name(x))}</b>${x.locked ? "" : `<i>${esc(t("уже оплачена, в новый ордер не попадёт"))}</i>`}</span><button type="button" class="cs-x" data-gx="${i}" aria-label="${esc(t("Убрать строку"))}">×</button></div>`).join("")}
          ${D.map((d) => `<label class="cs-r${num(amt.get(d.doc)) > 0 ? " on" : ""}" data-d="${esc(d.doc)}"><span><b>${esc(name(d))}</b><i>${many ? esc(cname(d.contract)) + " · " : ""}${esc(t("долг"))} <u class="num">${money(d.debt)}</u></i></span><input class="input in-sm num" inputmode="decimal" value="${esc(amt.get(d.doc) || "")}" aria-label="${esc(t("Оплатить по накладной {x}", { x: d.no || "" }))}" autocomplete="off"></label>`).join("") || (gone.length ? "" : `<div class="cs-r cs-off"><span>${esc(t("Непогашенных накладных нет."))}</span></div>`)}
          ${adv.map((a, i) => `<div class="cs-r on" data-a="${i}"><span><b>${esc(t("Аванс, без накладной"))}</b>${many ? `<select class="sel-sm" data-native aria-label="${esc(t("Договор аванса"))}">${cs.map((c) => `<option value="${esc(c.id)}"${c.id === a.contract ? " selected" : ""}>${esc(c.name || c.code)}</option>`).join("")}</select>` : ""}</span><input class="input in-sm num" inputmode="decimal" value="${esc(a.amt)}" aria-label="${esc(t("Сумма аванса"))}" autocomplete="off"><button type="button" class="cs-x" aria-label="${esc(t("Убрать строку"))}">×</button></div>`).join("")}</div>
        ${R.hidden ? `<div class="field-note">${esc(t("Ещё накладных, которые вам не открыты: {n}. Их оплату оставьте авансом.", { n: R.hidden }))}</div>` : ""}${R.more ? `<div class="field-note">${esc(t("Показаны 500 самых старых накладных."))}</div>` : ""}
        <div class="cs-foot"><button type="button" class="link-btn" data-cs="adv">${esc(t("+ Аванс"))}</button><span data-cs="foot"></span></div>${many ? `<div class="field-note hidden" data-cs="own">${esc(t("Договоров несколько: статья у каждой строки своя, из её договора, если не выбрать другую."))}</div>` : ""}`}</div>`;
      foot();
    }
    function foot() {
      const f = $('[data-cs="foot"]', el); if (!f) return; const g = c2(get().amount), s = sum(), d = c2(g - s);
      const own = $('[data-cs="own"]', el); if (own) own.classList.toggle("hidden", new Set(lines().map((x) => x.contract)).size < 2);
      f.innerHTML = `${esc(t("По строкам"))} <b class="num">${money(s)}</b>${d ? ` · <b class="num out-text">${esc(d > 0 ? t("не разложено") : t("больше ордера на"))} ${money(Math.abs(d))}</b>` : ` <b class="in-text">✓</b>`}`;
      $$("[data-d]", el).forEach((r) => { const x = R.docs.find((y) => y.doc === r.dataset.d), v = num(amt.get(x.doc)); r.classList.toggle("on", v > 0); r.classList.toggle("over", v > Number(x.debt)); });
    }
    // «Заполнить»: сумма ордера по порядку от старых накладных к новым (внутри выбранного договора), остаток — авансом
    function fill() {
      let left = c2(get().amount); if (!(left > 0)) { ctx.toast(t("Сначала впишите сумму ордера.")); return; } amt = new Map(); adv = []; gone = [];
      const D = R.docs.filter((d) => !ct || d.contract === ct); D.forEach((d) => { const x = Math.min(left, Number(d.debt)); if (x > 0) { amt.set(d.doc, put(x)); left = c2(left - x); } });
      if (left > 0) adv.push({ contract: ct || (D.length ? D[D.length - 1].contract : R.contracts[0].id), amt: put(left) }); draw();
    }
    el.addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b || !el.contains(b)) return; const k = b.dataset.cs;
      if (b.dataset.m) { mode = b.dataset.m; draw(); } else if (k === "fill") fill(); else if (k === "clear") { amt = new Map(); adv = []; gone = []; draw(); }
      else if (k === "adv") { const d = c2(get().amount - sum()); adv.push({ contract: ct || R.contracts[0].id, amt: d > 0 ? put(d) : "" }); draw(); const L = $$("[data-a] input", el); L[L.length - 1].focus(); }
      else if (b.dataset.gx) { gone.splice(Number(b.dataset.gx), 1); draw(); } else if (b.closest("[data-a]")) { adv.splice(Number(b.closest("[data-a]").dataset.a), 1); draw(); }
    });
    el.addEventListener("input", (e) => { const d = e.target.closest("[data-d]"), a = e.target.closest("[data-a]"); if (e.target.tagName !== "INPUT") return; if (d) amt.set(d.dataset.d, e.target.value); else if (a) adv[Number(a.dataset.a)].amt = e.target.value; foot(); });
    // двойной щелчок по накладной: оплатить её целиком или на то, что ещё не разложено
    el.addEventListener("dblclick", (e) => { const r = e.target.closest("[data-d]"); if (!r || e.target.tagName === "INPUT") return; const d = R.docs.find((x) => x.doc === r.dataset.d), own = num(amt.get(d.doc)), left = c2(get().amount - sum() + own); amt.set(d.doc, put(Math.min(Number(d.debt), left > 0 ? left : Number(d.debt)))); draw(); });
    el.addEventListener("change", (e) => { if (e.target.dataset.cs === "ct") { ct = e.target.value; draw(); } else { const a = e.target.closest("[data-a]"); if (a && e.target.tagName === "SELECT") adv[Number(a.dataset.a)].contract = e.target.value; } e.stopPropagation(); });
    // что записать: null — раздела нет, [] — без разбивки; {err} — сказать человеку
    function value() {
      if (off || get().kind !== "buyer" || !R) return src.op && !R && bad ? { err: bad } : { split: [] };
      if (mode === "one") return { split: [] };
      const L = lines(), vals = [...amt.values(), ...adv.map((a) => a.amt)].map(num); if (vals.some((x) => !Number.isFinite(x) || x < 0)) return { err: t("Проверьте сумму.") };
      if (!L.length) return { err: t("Впишите суммы по накладным или выберите «Без разбивки».") };
      const d = c2(get().amount - sum()); if (d) return { err: d > 0 ? t("Не разложено {x}: впишите по накладным или нажмите «+ Аванс».", { x: money(d) }) : t("По строкам больше, чем в ордере, на {x}.", { x: money(-d) }) };
      return { split: L };
    }
    return { upd, foot, value };
  }
  // «уже оплачена»: деньги провести можно, долг второй раз не гасится
  const overAsk = (e) => {
    let L = []; try { L = JSON.parse(e.details || "[]"); } catch (_) { L = []; } const x = c2(L.reduce((s, r) => s + Number(r.amt) - Number(r.debt), 0));
    return confirm(L.slice(0, 5).map((r) => Number(r.debt) > 0 ? t("Накладная {n}: долг {d}, а вписано {a}.", { n: name(r), d: money(r.debt), a: money(r.amt) }) : t("Накладная {n} уже оплачена.", { n: name(r) })).join("\n") + (L.length > 5 ? "\n…" : "") + "\n" + t("Долг второй раз не погасится. Провести ордер, а {x} оставить авансом по договору?", { x: money(x) }));
  };
  // в карточке ордера
  async function box(el, op) {
    let L = []; try { L = (await Api.rpc("cash_split", { p: { action: "view", op } })) || []; } catch (_) { return; } if (!el.isConnected || !L.length) return;
    el.innerHTML = `<div class="op-pays"><div class="op-pays-h">${esc(t("Расшифровка платежа"))}</div>${L.map((x) => `<div class="op-pay"><span>${esc(x.adv ? t("Аванс, без накладной") : x.locked ? t("Накладная закрыта для вас") : name(x))}${x.contract ? `<i>${esc(x.contract)}</i>` : ""}</span><b class="num">${money(x.amt)}</b></div>`).join("")}</div>`;
  }
  return { form, box, overAsk };
};
