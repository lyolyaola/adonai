/* Поля выбора с поиском (Оля, Dec 12): вместо системного списка на весь экран —
   поле, в котором набираешь часть названия, и под ним короткий список совпадений.
   Работает поверх обычного <select>: он остаётся источником значения, поэтому
   весь остальной код (value, change) не меняется. Не трогаем select с атрибутом
   data-native, multiple или size > 1. */
(() => {
  const tr = (s) => (window.t ? window.t(s) : s);
  const norm = (s) => String(s || "").toLowerCase().replace(/ё/g, "е").replace(/[іїи]/g, "и").replace(/[єе]/g, "е").replace(/ґ/g, "г").replace(/['’`ʼ]/g, "").replace(/\s+/g, " ").trim();
  // Looser match, used only when the exact one finds nothing (Оля, Dec 14): «Кременчуг» finds «Кременчук».
  // Russian and Ukrainian spellings differ in г/ґ/к/х, ы/и, э/е and the soft sign.
  const loose = (s) => norm(s).replace(/[гґкх]/g, "к").replace(/ы/g, "и").replace(/э/g, "е").replace(/[ъь]/g, "");
  const escH = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const proto = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
  const protoIdx = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "selectedIndex");
  const MAX = 40;
  let open = null; // the combo whose list is shown

  function skip(sel) {
    return sel.multiple || sel.size > 1 || sel.hasAttribute("data-native") || sel.closest("[data-native]");
  }

  function enhance(sel) {
    if (sel._combo || skip(sel)) return;
    const R = window.AdRef, ref = sel.dataset.ref, hasRef = !!(ref && R && R.has(ref));
    const wrap = document.createElement("span");
    wrap.className = "combo cp-pick" + (sel.classList.contains("sel-sm") ? " combo-sm" : "");
    const inp = document.createElement("input");
    inp.type = "text";
    inp.className = hasRef ? ((sel.className || "").replace(/\bselect\b/g, "") + " combo-in combo-ref").replace(/\s+/g, " ").trim()
      : ((sel.className || "") + " combo-in" + (/\bselect\b/.test(sel.className) ? "" : " select")).trim();
    inp.autocomplete = "off";
    inp.spellcheck = false;
    inp.setAttribute("role", "combobox");
    inp.setAttribute("aria-autocomplete", "list");
    inp.setAttribute("aria-expanded", "false");
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = hasRef ? "fld-ref" : "combo-btn"; btn.tabIndex = -1;
    btn.setAttribute("aria-label", hasRef ? tr("Выбрать из справочника") : tr("Показать список"));
    if (hasRef) { btn.title = tr("Выбрать из справочника"); btn.innerHTML = R.dotsIcon(); }
    const list = document.createElement("div");
    list.className = "cp-sug combo-list hidden"; list.setAttribute("role", "listbox");
    sel.parentNode.insertBefore(wrap, sel);
    wrap.append(sel, inp, btn, list);
    sel.classList.add("combo-src");
    sel.tabIndex = -1;
    sel.setAttribute("aria-hidden", "true");
    let lbl = null;
    if (sel.id) { lbl = document.querySelector(`label[for="${(window.CSS && CSS.escape) ? CSS.escape(sel.id) : sel.id}"]`); if (lbl) { inp.id = sel.id + "__q"; lbl.htmlFor = inp.id; } }
    if (!lbl) { const f = wrap.parentElement; const l = f && f.querySelector(":scope > label"); if (l && !l.htmlFor) lbl = l; }
    // The arrow next to the field's name opens the card of what is picked (unless the form already has its own).
    let ob = null;
    if (hasRef && R.canOpen(ref) && lbl && !lbl.querySelector(".fld-open")) {
      ob = document.createElement("button");
      ob.type = "button"; ob.className = "fld-open hidden"; ob.title = tr("Открыть карточку"); ob.setAttribute("aria-label", tr("Открыть карточку"));
      ob.innerHTML = R.openIcon();
      ob.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); if (sel.value) R.open(ref, sel.value); });
      lbl.appendChild(ob);
    }

    let rows = [], at = -1, typed = false;
    const opts = () => [...sel.options].filter((o) => !o.hidden);
    const cur = () => sel.selectedIndex >= 0 ? sel.options[sel.selectedIndex] : null;
    const isBlank = (o) => !o || o.value === "";
    const show = () => {
      const o = cur();
      const shown = isBlank(o) && o && o.hasAttribute("data-show");
      inp.value = isBlank(o) && !shown ? "" : o.textContent.trim();
      inp.placeholder = isBlank(o) && !shown ? (o && o.textContent.trim()) || tr("Начните вводить…") : "";
      inp.disabled = sel.disabled;
      ["bad", "need", "warn", "ok"].forEach((c) => inp.classList.toggle(c, sel.classList.contains(c)));
      wrap.classList.toggle("hidden", sel.classList.contains("hidden"));
      wrap.classList.toggle("is-dis", sel.disabled);
      if (ob) ob.classList.toggle("hidden", isBlank(o));
    };
    const close = () => { list.classList.add("hidden"); inp.setAttribute("aria-expanded", "false"); if (open === api) open = null; };
    const draw = () => {
      const q = typed ? norm(inp.value) : "";
      const words = q ? q.split(" ") : [];
      const all = opts().filter((o) => !o.disabled || o.value === "");
      let hit = words.length ? all.filter((o) => o.value !== "" && words.every((w) => norm(o.textContent).includes(w))) : all;
      if (words.length && !hit.length) { const lw = loose(q).split(" "); hit = all.filter((o) => o.value !== "" && lw.every((w) => loose(o.textContent).includes(w))); }
      rows = hit.slice(0, MAX);
      const curV = sel.value;
      if (at >= rows.length) at = rows.length - 1;
      list.innerHTML = rows.length
        ? rows.map((o, i) => `<button type="button" class="cp-sug-row${i === at ? " on" : ""}${o.value === curV && o.value !== "" ? " is-cur" : ""}" role="option" data-i="${i}"><b>${escH(o.textContent.trim() || "—")}</b></button>`).join("")
        : `<div class="cp-sug-empty muted">${escH(tr("Ничего не найдено"))}</div>`;
      list.classList.remove("hidden");
      inp.setAttribute("aria-expanded", "true");
      if (open && open !== api) open.close();
      open = api;
      const on = list.querySelector(".on"); if (on && on.scrollIntoView) on.scrollIntoView({ block: "nearest" });
    };
    const pick = (o) => {
      typed = false;
      if (o && sel.value !== o.value) {
        proto.set.call(sel, o.value);
        sel.dispatchEvent(new Event("input", { bubbles: true }));
        sel.dispatchEvent(new Event("change", { bubbles: true }));
      }
      show(); close();
    };
    inp.addEventListener("focus", () => { typed = false; at = -1; if (!sel.disabled) { draw(); setTimeout(() => { try { inp.select(); } catch (_) {} }, 0); } });
    inp.addEventListener("click", () => { if (list.classList.contains("hidden") && !sel.disabled) { typed = false; draw(); } });
    inp.addEventListener("input", () => { typed = true; at = 0; draw(); });
    inp.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); if (list.classList.contains("hidden")) draw(); at = Math.min(rows.length - 1, at + 1); draw(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); at = Math.max(0, at - 1); draw(); }
      else if (e.key === "Enter") { if (!list.classList.contains("hidden") && rows[at]) { e.preventDefault(); pick(rows[at]); } }
      else if (e.key === "Escape") { if (!list.classList.contains("hidden")) { e.stopPropagation(); show(); close(); } }
      else if (e.key === "Tab") { if (typed && rows.length === 1) pick(rows[0]); }
    });
    inp.addEventListener("blur", () => { setTimeout(() => {
      if (document.activeElement === inp) return;
      if (typed && inp.value.trim() && rows.length) {
        const q = norm(inp.value), same = rows.find((o) => norm(o.textContent) === q);
        if (same || rows.length === 1) { pick(same || rows[0]); return; }
      }
      typed = false; show(); close();
    }, 150); });
    // pointerdown keeps focus on the field while choosing a row (no keyboard flicker on phones)
    list.addEventListener("pointerdown", (e) => e.preventDefault());
    list.addEventListener("mousedown", (e) => e.preventDefault());
    list.addEventListener("click", (e) => { const b = e.target.closest("[data-i]"); if (b) pick(rows[Number(b.dataset.i)]); });
    btn.addEventListener("pointerdown", (e) => e.preventDefault());
    btn.addEventListener("click", () => {
      if (sel.disabled) return;
      if (hasRef) {
        close();
        const rows = opts().filter((o) => o.value !== "" && !o.disabled).map((o) => ({ id: o.value, name: o.textContent.trim() }));
        R.pick(ref, rows, sel.value, (r) => { const o = [...sel.options].find((x) => x.value === String(r.id)); if (o) pick(o); });
        return;
      }
      if (list.classList.contains("hidden")) { typed = false; inp.focus(); draw(); } else close();
    });

    // keep the field in step when code changes the select
    new MutationObserver(() => { show(); if (open === api && document.activeElement === inp) draw(); }).observe(sel, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "selected", "class"] });
    sel.addEventListener("change", show);
    const api = { close, sel, show };
    sel._combo = api;
    show();
  }

  // keep the field in step when code sets select.value / selectedIndex
  Object.defineProperty(HTMLSelectElement.prototype, "value", { configurable: true, enumerable: proto.enumerable, get() { return proto.get.call(this); }, set(v) { proto.set.call(this, v); if (this._combo) this._combo.show(); } });
  Object.defineProperty(HTMLSelectElement.prototype, "selectedIndex", { configurable: true, enumerable: protoIdx.enumerable, get() { return protoIdx.get.call(this); }, set(v) { protoIdx.set.call(this, v); if (this._combo) this._combo.show(); } });
  const pFocus = HTMLSelectElement.prototype.focus;
  HTMLSelectElement.prototype.focus = function (o) { if (this._combo) { const i = this.parentNode && this.parentNode.querySelector(".combo-in"); if (i) return i.focus(o); } return pFocus.call(this, o); };
  const scan = (root) => { if (!root || !root.querySelectorAll) return; if (root.tagName === "SELECT") enhance(root); root.querySelectorAll("select").forEach(enhance); };
  new MutationObserver((ms) => { for (const m of ms) m.addedNodes.forEach((n) => { if (n.nodeType === 1) scan(n); }); }).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener("pointerdown", (e) => { if (open && !e.target.closest(".combo")) open.close(); }, true);
  window.Combo = { scan, enhance };
  if (document.readyState !== "loading") scan(document); else document.addEventListener("DOMContentLoaded", () => scan(document));
})();
