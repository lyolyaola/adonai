// Окно «Отбор и сортировка» для журналов, как в один-эс (JOURNALS-FILTER-001, 24.12.2026).
// Про конкретный журнал ничего не знает: журнал передаёт свои поля, окно возвращает условия [{f, op, v, n, a, b}] и порядок [{f, d}].
// Считает всё сервер (app_private.jr_*): здесь только выбор. В браузере ничего не запоминается.
window.adonaiJrFilter = (ctx) => {
  "use strict";
  const { t, esc, openDrawer, closeDrawer } = ctx, $ = (s, r) => (r || document).querySelector(s), $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  const EMPTY = () => t("не указано"), OPS = {
    id: [["in", () => t("равно")], ["nin", () => t("не равно")]], text: [["has", () => t("содержит")], ["nhas", () => t("не содержит")], ["in", () => t("равно")], ["nin", () => t("не равно")]],
    num: [["btw", () => t("от и до")], ["eq", () => t("равно")], ["ne", () => t("не равно")]], date: [["btw", () => t("от и до")], ["eq", () => t("равно")], ["ne", () => t("не равно")]]
  };
  const opsOf = (f) => [...(f.like ? [OPS.id[0], OPS.id[1], OPS.text[0], OPS.text[1]] : OPS[f.ty]), ...(f.full ? [] : [["empty", () => t("не указано")], ["filled", () => t("указано")]])];
  // «равно» для суммы и даты — это «от и до» с одинаковыми краями
  const uiOp = (c) => ["btw", "nbtw"].includes(c.op) ? (c.op === "nbtw" ? "ne" : c.a != null && c.a === c.b ? "eq" : "btw") : c.op;
  const same = (a, b) => JSON.stringify(a || null) === JSON.stringify(b || null);
  const show = (f, v) => f.ty === "date" ? ctx.fmtD(v) : f.ty === "num" ? ctx.money(v) : v;
  function text(c, f) {
    const L = (c.n && c.n.length ? c.n : c.v || []).join(", "), o = uiOp(c);
    return o === "empty" ? EMPTY() : o === "filled" ? t("указано") : o === "in" ? L : o === "nin" ? t("не") + " " + L : o === "has" ? "…" + c.a + "…" : o === "nhas" ? t("не") + " …" + c.a + "…"
      : o === "eq" ? show(f, c.a) : o === "ne" ? t("не") + " " + show(f, c.a) : [c.a != null ? t("от") + " " + show(f, c.a) : "", c.b != null ? t("до") + " " + show(f, c.b) : ""].filter(Boolean).join(" ");
  }

  function open({ fields, conds, sort, sortable, tab, title, apply }) {
    const F = (k) => fields.find((x) => x.k === k), st = new Map(), S = (sort || []).map((x) => ({ ...x })); let cur = tab || "flt", my = 0;
    fields.forEach((f) => { const c = conds.find((x) => x.f === f.k); st.set(f.k, c ? { on: true, op: uiOp(c), v: [...(c.v || [])], n: [...(c.n || c.v || [])], a: c.a == null ? "" : String(c.a), b: c.b == null ? "" : String(c.b), was: c } : { on: false, op: opsOf(f)[0][0], v: [], n: [], a: "", b: "" }); });
    const dates = (b) => b.querySelectorAll("input[type=date]").forEach((e) => window.adonaiDate.field(e, { hold: 1, empty: 1 }));
    const val = (f, s) => {
      if (["empty", "filled"].includes(s.op)) return "";
      if (["has", "nhas"].includes(s.op)) return `<input class="input in-sm" data-a value="${esc(s.a)}" aria-label="${esc(f.n)}" autocomplete="off">`;
      if (["in", "nin"].includes(s.op)) return `<span class="jf-vals">${s.v.map((v, i) => `<span class="fchip"><b title="${esc(s.n[i])}">${esc(s.n[i])}</b><button type="button" data-x="${i}" aria-label="${esc(t("Убрать отбор"))}">×</button></span>`).join("")}<span class="jf-find"><input class="input in-sm" data-q placeholder="${esc(f.opts || f.find ? t("Выбрать") : t("Впишите значение"))}" aria-label="${esc(f.n)}" autocomplete="off"></span></span>`;
      const i = (k) => f.ty === "date" ? `<input class="input in-sm" type="date" data-${k} value="${esc(s[k])}" aria-label="${esc(f.n)}">` : `<input class="input in-sm num" inputmode="decimal" data-${k} value="${esc(s[k])}" placeholder="${esc(s.op === "btw" ? (k === "a" ? t("от") : t("до")) : "")}" aria-label="${esc(f.n)}">`;
      return s.op === "btw" ? i("a") + "<i>–</i>" + i("b") : i("a");
    };
    const line = (f) => { const s = st.get(f.k); return `<div class="jf-r${s.on ? " on" : ""}" data-f="${f.k}"><label class="jf-n"><input type="checkbox" data-on${s.on ? " checked" : ""}><span>${esc(f.n)}</span></label>${s.on ? `<select class="sel-sm" data-native data-op aria-label="${esc(t("Сравнение"))}">${opsOf(f).map(([k, n]) => `<option value="${k}"${k === s.op ? " selected" : ""}>${esc(n())}</option>`).join("")}</select><div class="jf-v">${val(f, s)}</div>` : ""}</div>`; };
    const sorts = () => [0, 1, 2].slice(0, Math.min(3, S.length + 1)).map((i) => `<div class="jf-s" data-i="${i}"><i>${i + 1}</i><select class="sel-sm" data-native data-sf aria-label="${esc(t("Сортировать по"))}"><option value="">${esc(i ? t("не нужно") : t("как обычно: новые сверху"))}</option>${fields.filter((f) => f.sort !== false).map((f) => `<option value="${f.k}"${S[i] && S[i].f === f.k ? " selected" : ""}${S.some((x, j) => j !== i && x.f === f.k) ? " disabled" : ""}>${esc(f.n)}</option>`).join("")}</select>${S[i] ? `<button type="button" class="btn btn-sm" data-sd>${esc(S[i].d === "d" ? t("по убыванию") + " ↓" : t("по возрастанию") + " ↑")}</button>` : ""}</div>`).join("");
    const tabs = () => sortable === false ? "" : `<div class="seg seg-sm jf-tabs" role="tablist">${[["flt", t("Отбор")], ["srt", t("Сортировка")]].map(([k, n]) => `<button type="button" role="tab" aria-selected="${cur === k}" data-t="${k}" class="${cur === k ? "on" : ""}">${esc(n)}</button>`).join("")}</div>`;
    openDrawer(`<h2 class="d-title">${esc(title || t("Отбор и сортировка"))}</h2><div id="jfWin" class="jf"><div id="jfTabs">${tabs()}</div><div id="jfBody"></div><div class="jf-err" id="jfErr" role="alert"></div>
      <div class="d-actions"><button type="button" class="btn btn-primary" data-go>${esc(t("Показать"))}</button><button type="button" class="btn" data-off>${esc(t("Снять отбор"))}</button></div></div>`);
    const W = $("#jfWin"), B = $("#jfBody"), err = (s) => { $("#jfErr").textContent = s || ""; };
    const draw = () => { B.innerHTML = cur === "srt" ? sorts() : fields.map(line).join(""); dates(B); $("#jfTabs").innerHTML = tabs(); };
    const redo = (k, focus) => { const o = $(`[data-f="${k}"]`, B); if (!o) return; const x = document.createElement("div"); x.innerHTML = line(F(k)); dates(x); o.replaceWith(x.firstElementChild); if (focus) { const i = $(`[data-f="${k}"] ${focus}`, B); if (i) i.focus(); } };
    const drop = () => { $$(".jf-sug", W).forEach((x) => x.remove()); };
    async function sug(inp, force) {
      const f = F(inp.closest("[data-f]").dataset.f), s = st.get(f.k), n = ++my, q = inp.value.trim(); let L = [], bad = "";
      if (f.opts) L = f.opts().map(([v, name]) => ({ v: String(v), n: name })).filter((x) => !q || x.n.toLowerCase().includes(q.toLowerCase()));
      else if (f.find) { try { L = (await f.find(q)) || []; } catch (e) { bad = ctx.errText ? ctx.errText(e) : t("Не получилось. Попробуйте ещё раз."); } } else return;
      if (n !== my || !inp.isConnected || (!force && document.activeElement !== inp)) return;
      drop(); const box = document.createElement("div"); box.className = "jf-sug fpick-list"; L = L.filter((x) => !s.v.includes(x.v)).slice(0, 60); inp._L = L; box._L = L;
      box.innerHTML = bad ? `<div class="fpick-none">${esc(bad)}</div>` : L.map((x, i) => `<button type="button" tabindex="-1" data-p="${i}"><b>${esc(x.n)}</b>${x.sub ? `<i>${esc(x.sub)}</i>` : ""}</button>`).join("") || `<div class="fpick-none">${esc(t("Ничего не найдено"))}</div>`;
      inp.parentElement.appendChild(box);
    }
    const take = (k, x) => { const s = st.get(k), f = F(k); if (f.one) { s.v = []; s.n = []; } if (!s.v.includes(x.v)) { s.v.push(x.v); s.n.push(x.n); } err(""); redo(k, "[data-q]"); };
    // напечатано, но не выбрано: у списка — первая подходящая строка, у простого текста — сам текст
    const enter = async (inp) => { const k = inp.closest("[data-f]").dataset.f, f = F(k), q = inp.value.trim(); if (!q) return false; if (f.opts || f.find) { if (!inp._L) await sug(inp, true); if (!inp._L || !inp._L.length) return false; take(k, inp._L[0]); } else take(k, { v: q, n: q }); return true; };
    draw();
    let tm = null;
    W.addEventListener("click", (e) => {
      const el = (s) => e.target.closest(s), r = el("[data-f]"), k = r && r.dataset.f; let x;
      if ((x = el("[data-t]"))) { cur = x.dataset.t; err(""); return draw(); }
      if ((x = el("[data-p]"))) return take(k, x.closest(".jf-sug")._L[Number(x.dataset.p)]);
      if ((x = el("[data-x]"))) { const s = st.get(k); s.v.splice(Number(x.dataset.x), 1); s.n.splice(Number(x.dataset.x), 1); return redo(k, "[data-q]"); }
      if ((x = el("[data-sd]"))) { const s = S[Number(x.closest("[data-i]").dataset.i)]; s.d = s.d === "d" ? "a" : "d"; return draw(); }
      if (el("[data-off]")) { closeDrawer(); return apply([], S, true); }
      if (el("[data-go]")) return go();
      if (!el(".jf-find")) drop();
    });
    W.addEventListener("change", (e) => {
      const r = e.target.closest("[data-f]"), i = e.target.closest("[data-i]");
      if (r) { const k = r.dataset.f, s = st.get(k); if (e.target.matches("[data-on]")) { s.on = e.target.checked; err(""); return redo(k, "input:not([type=checkbox])"); } if (e.target.matches("[data-op]")) { s.op = e.target.value; return redo(k, "[data-op]"); } }
      if (i && e.target.matches("[data-sf]")) { const n = Number(i.dataset.i), v = e.target.value; if (v) S[n] = { f: v, d: F(v).desc ? "d" : "a" }; else S.splice(n, 1); draw(); }
    });
    W.addEventListener("input", (e) => {
      const r = e.target.closest("[data-f]"); if (!r) return; const s = st.get(r.dataset.f);
      if (e.target.matches("[data-a]")) s.a = e.target.value; else if (e.target.matches("[data-b]")) s.b = e.target.value;
      else if (e.target.matches("[data-q]")) { e.target._L = null; clearTimeout(tm); tm = setTimeout(() => sug(e.target), F(r.dataset.f).find ? 200 : 0); }
    });
    W.addEventListener("focusin", (e) => { if (e.target.matches("[data-q]")) sug(e.target); else if (!e.target.closest(".jf-sug")) drop(); });
    W.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && $(".jf-sug", W)) { e.preventDefault(); e.stopPropagation(); return drop(); }
      if (e.key !== "Enter" || !e.target.matches("input:not([type=checkbox])")) return; e.preventDefault();
      if (e.target.matches("[data-q]") && e.target.value.trim()) { enter(e.target); return; } go();
    });
    async function go() {
      const out = [];
      for (const inp of $$("[data-q]", B)) if (inp.value.trim() && !(await enter(inp))) return err(t("Выберите значение из списка: {x}", { x: F(inp.closest("[data-f]").dataset.f).n }));
      for (const f of fields) {
        const s = st.get(f.k); if (!s.on) continue; let c = null; const miss = () => t("Укажите значение: {x}", { x: f.n });
        if (["empty", "filled"].includes(s.op)) c = { f: f.k, op: s.op };
        else if (["in", "nin"].includes(s.op)) { if (!s.v.length) return err(miss()); c = { f: f.k, op: s.op, v: [...s.v], n: [...s.n] }; }
        else if (["has", "nhas"].includes(s.op)) { if (!s.a.trim()) return err(miss()); c = { f: f.k, op: s.op, a: s.a.trim() }; }
        else {
          const g = (x) => { x = String(x).trim(); if (!x) return null; if (f.ty === "date") return x; const n = Number(x.replace(/\s/g, "").replace(",", ".")); return Number.isFinite(n) ? String(n) : NaN; }; let a = g(s.a), b = s.op === "btw" ? g(s.b) : a;
          if (Number.isNaN(a) || Number.isNaN(b)) return err(t("Проверьте сумму.")); if (a == null && b == null) return err(miss());
          if (a != null && b != null && (f.ty === "date" ? a > b : Number(a) > Number(b))) [a, b] = [b, a];
          c = { f: f.k, op: s.op === "ne" ? "nbtw" : "btw", ...(a != null ? { a } : {}), ...(b != null ? { b } : {}) };
        }
        out.push(s.was && same(strip(s.was), strip(c)) ? s.was : c);
      }
      closeDrawer(); apply(out, S, false);
    }
  }
  const strip = (c) => { const o = { f: c.f, op: c.op }; if (c.v) o.v = c.v; if (c.a != null) o.a = c.a; if (c.b != null) o.b = c.b; return o; };
  return { open, text, strip };
};
