// Адонай — учёт. Single-page app: login, sections menu with roles, bank balances and statements.
(function () {
  "use strict";

  /* ---------------- helpers ---------------- */
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const root = $("#root");
  const KYIV = "Europe/Kyiv";
  const nf = new Intl.NumberFormat(L.numLocale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const nf0 = new Intl.NumberFormat(L.numLocale, { maximumFractionDigits: 0 });
  const money = (n) => nf.format(Number(n) || 0);
  const CUR = { UAH: "₴", USD: "$", EUR: "€", PLN: "zł", GBP: "£" };
  const cur = (c) => CUR[c] || c || "₴";
  const isoToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: KYIV }).format(new Date());
  const addDays = (iso, d) => { const t = new Date(iso + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };
  const dayLabel = (iso) => {
    const td = isoToday();
    if (iso === td) return t("Сегодня");
    if (iso === addDays(td, -1)) return t("Вчера");
    const d = new Date(iso + "T12:00:00Z");
    const s = d.toLocaleDateString(L.locale, { day: "numeric", month: "long", year: iso.slice(0, 4) === td.slice(0, 4) ? undefined : "numeric", timeZone: "UTC" });
    const w = d.toLocaleDateString(L.locale, { weekday: "short", timeZone: "UTC" });
    return s + ", " + w;
  };
  const longDate = (iso) => new Date(iso + "T12:00:00Z").toLocaleDateString(L.locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const timeOf = (ts) => ts ? new Date(ts).toLocaleTimeString(L.locale, { hour: "2-digit", minute: "2-digit", timeZone: KYIV }) : "";
  const ago = (ts) => {
    if (!ts) return t("ещё не было");
    const m = Math.round((Date.now() - new Date(ts).getTime()) / 60000);
    if (m < 1) return t("только что");
    if (m < 60) return t("{n} мин назад", { n: m });
    const h = Math.round(m / 60);
    if (h < 24) return t("{n} ч назад", { n: h });
    return new Date(ts).toLocaleString(L.locale, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: KYIV });
  };
  const plainEmail = (e) => esc(String(e || "").replace("@", "@\u2060").replace(/\./g, ".\u2060"));
  const ibanTail = (a) => a ? "•••• " + String(a).slice(-4) : "";
  const initials = (name) => {
    const clean = String(name || "").replace(/["«»'“”]/g, " ").replace(/\b(ФОП|ТОВ|ТзОВ|ПП|ПрАТ|АТ|КП|ФІЗИЧНА ОСОБА|ПІДПРИЄМЕЦЬ)\b/gi, " ").trim();
    const w = clean.split(/\s+/).filter((x) => /[\p{L}\p{N}]/u.test(x));
    if (!w.length) return "₴";
    return (w[0][0] + (w[1] ? w[1][0] : "")).toUpperCase();
  };
  // Document numbers: each kind has its own prefix, the database gives the number.
  const DOC_PFX = { spend: ["ЗР", "ЗВ", "ER"], cash_in: ["ПКО", "ПКО", "CR"], cash_out: ["РКО", "ВКО", "CP"], bank: ["БО", "БО", "BT"], cp: ["К", "К", "C"], fb: ["З", "З", "F"] };
  const docNo = (kind, n) => n == null || n === "" ? "" : (DOC_PFX[kind] || [""])[L.lang === "uk" ? 1 : L.lang === "en" ? 2 : 0] + "-" + n;
  // «ПКО-12», «№ 1001», «зр1001», «1001» → 1001; anything else → null.
  const docNum = (q) => { const m = String(q || "").trim().match(/^(?:№\s*)?(?:[A-Za-zА-Яа-яІіЇїЄєҐґ]{1,4}\s*[-–—]?\s*)?(\d{1,9})$/); return m ? Number(m[1]) : null; };
  // Two date boxes «с … по …»: a tap opens the phone's date picker, the chosen day stays written in the box.
  const fmtD = (iso) => iso ? iso.slice(8, 10) + "." + iso.slice(5, 7) + "." + iso.slice(2, 4) : "";
  const dateRange = (id, from, to) => `<span class="dr" id="${id}">${[["from", t("с"), from], ["to", t("по"), to]].map(([k, l, v]) =>
    `<label class="dr-f${v ? " set" : ""}"><span class="dr-l">${l}</span><span class="dr-v">${v ? esc(fmtD(v)) : "—"}</span><input type="date" data-dr="${k}" value="${esc(v || "")}" aria-label="${esc(k === "from" ? t("Дата с") : t("Дата по"))}"></label>`).join("")}</span>`;
  function wireRange(id, cb) {
    const box = document.getElementById(id); if (!box) return;
    $$("input[data-dr]", box).forEach((inp) => {
      let last = inp.value;
      const fire = () => {
        if (inp.value === last) return; last = inp.value;
        const fld = inp.closest(".dr-f"); fld.classList.toggle("set", !!inp.value); $(".dr-v", fld).textContent = inp.value ? fmtD(inp.value) : "—";
        cb(inp.dataset.dr, inp.value);
      };
      inp.addEventListener("change", fire); inp.addEventListener("blur", fire);
      inp.addEventListener("click", () => { try { if (inp.showPicker) inp.showPicker(); } catch (_) { /* the browser opens its own */ } });
    });
  }
  let toastTimer;
  // Photos are made smaller in the browser before upload (Оля, Dec 12): long side 1600 px, JPEG 0.8.
  // HEIC turns into JPEG where the browser can read it. PDF and other files stay as they are.
  async function photoSmall(file) {
    if (!file || !/^image\//.test(file.type || "") && !/\.(jpe?g|png|webp|heic|heif|gif|bmp)$/i.test(file.name || "")) return file;
    if (/gif|svg/i.test(file.type || "")) return file;
    try {
      const blob = await new Promise((res, rej) => {
        const url = URL.createObjectURL(file), img = new Image();
        img.onload = () => {
          const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
          const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
          const g = c.getContext("2d"); URL.revokeObjectURL(url);
          if (!g) { rej(new Error("canvas")); return; }
          g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
          c.toBlob((b) => b ? res(b) : rej(new Error("blob")), "image/jpeg", 0.8);
        };
        img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("img")); };
        img.src = url;
      });
      const isJpeg = /jpe?g/i.test(file.type || "");
      if (isJpeg && blob.size >= file.size) return file;
      const name = String(file.name || "photo").replace(/\.[^.]*$/, "") + ".jpg";
      return new File([blob], name, { type: "image/jpeg", lastModified: Date.now() });
    } catch (_) { return file; }
  }
  // A director only looks: the database refuses a change with read_only, and this line replaces the generic error.
  window.addEventListener("adonai-readonly", () => toast(t("Директор только смотрит")));
  function toast(text, ms) {
    let t = $(".toast");
    if (!t) { t = document.createElement("div"); t.className = "toast"; document.body.appendChild(t); }
    t.innerHTML = I.check + esc(text);
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), ms > 1 ? ms : 1800);
  }
  async function copyText(v) {
    try { await navigator.clipboard.writeText(v); toast(t("Скопировано")); } catch (_) { toast(t("Не получилось скопировать")); }
  }

  /* ---------- «Учёт»: Бух и Упр or only Упр, and the document's postings ---------- */
  const ACC_N = { both: () => t("Бух и Упр"), mgmt: () => t("Только Упр") };
  // the server's refusal when the accounting would go below zero; null for any other error
  function glErr(e) {
    const m = String((e && e.message) || "");
    if (m.includes("gl_no_cash")) {
      let d = {}; try { d = JSON.parse((e && e.details) || "{}") || {}; } catch (_) { d = {}; }
      return d.company ? t("В бухучёте у «{c}» не хватит денег: на {at} будет минус {s} грн. Документ не проведён.", { c: d.company, at: d.at || "", s: money(d.short) }) : t("В бухучёте не хватит денег. Документ не проведён.");
    }
    if (m.includes("gl_no_desk") || m.includes("gl_no_bank")) {
      let d = {}; try { d = JSON.parse((e && e.details) || "{}") || {}; } catch (_) { d = {}; }
      if (m.includes("gl_no_desk")) return t("В кассе «{d}» не хватит денег: на {at} будет минус {s} грн. Документ не проведён.", { d: d.desk || "", at: d.at || "", s: money(d.short) });
      return t("На счёте …{a} у «{c}» в бухучёте не хватит денег: на {at} будет минус {s} грн. Учёт не изменён.", { a: d.account || "", c: d.company || "", at: d.at || "", s: money(d.short) });
    }
    if (m.includes("need_company")) return t("Для бухучёта выберите организацию.");
    const fk = Object.keys(ACC_FIX).find((k) => m.includes(k)); if (fk) return ACC_FIX[fk]();
    return null;
  }
  // a cash desk without a company, or of another company: the document is only in management accounting
  const ACC_FIX = { desk_no_company: () => t("Касса МК: только управленческий учёт."), desk_other_company: () => t("Касса другой организации: только управленческий учёт.") };
  async function glBlock(box, ref, canEdit, changed) {
    if (!box) return;
    let r;
    try { r = await Api.rpc("doc_postings", { p: ref }); } catch (_) { box.innerHTML = ""; return; }
    if (!box.isConnected || !r) return;
    const nm = (c) => { const n = r.names && r.names[c]; return n ? n[L.lang] || n.ru || "" : ""; };
    const lines = r.lines || [];
    const both = r.acc === "both";
    box.innerHTML = `<div class="d-section">${t("Учёт")}</div>
      <div class="gl-acc">${canEdit && !r.fixed ? `<div class="seg seg-sm" id="glAccSeg">${["both", "mgmt"].map((k) => `<button type="button" data-k="${k}" class="${r.acc === k ? "on" : ""}">${esc(ACC_N[k]())}</button>`).join("")}</div>`
        : `<span class="flag ${both ? "info" : "idle"}">${esc(ACC_N[both ? "both" : "mgmt"]())}</span>`}</div>
      ${both ? (lines.length ? `<div class="gl-lines">${lines.map((l) => `<div class="gl-ln"><span class="gl-dk">${esc(t("Дт"))} <b class="num">${esc(l.dt)}</b></span><span class="gl-dk">${esc(t("Кт"))} <b class="num">${esc(l.ct)}</b></span><span class="gl-sum num">${money(l.amount)}</span><i class="gl-nm">${esc(nm(l.dt))} → ${esc(nm(l.ct))}</i></div>`).join("")}</div>`
        : `<div class="field-note">${esc(t("Проводок нет."))}</div>`) : `<div class="field-note">${esc(r.fixed && ACC_FIX[r.fixed] ? ACC_FIX[r.fixed]() : t("Только управленческий учёт: в бухучёт не попадает."))}</div>`}`;
    const seg = $("#glAccSeg", box);
    if (seg) seg.onclick = async (e) => {
      const b = e.target.closest("[data-k]"); if (!b || b.dataset.k === r.acc) return;
      $$("button", seg).forEach((x) => { x.disabled = true; });
      try {
        await Api.rpc("doc_acc_set", { p: Object.assign({ acc: b.dataset.k }, ref) });
        toast(b.dataset.k === "both" ? t("Документ в бухучёте и упручёте") : t("Документ только в упручёте"));
        if (changed) changed(b.dataset.k);
        glBlock(box, ref, canEdit, changed);
      } catch (ex) {
        toast(glErr(ex) || (/not_allowed/.test(String(ex.message)) ? t("Нет прав на это действие.") : t("Не получилось. Попробуйте ещё раз.")));
        $$("button", seg).forEach((x) => { x.disabled = false; });
      }
    };
  }

  /* ---------------- icons ---------------- */
  const ic = (paths) => '<svg class="i" viewBox="0 0 24 24" aria-hidden="true">' + paths + "</svg>";
  const I = {
    mail: ic('<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m4 7.5 8 6 8-6"/>'),
    hBack: ic('<path d="M15 5l-7 7 7 7"/>'),
    hFwd: ic('<path d="M9 5l7 7-7 7"/>'),
    logo: ic('<path d="M4 20 12 4l8 16"/><path d="M8 14h8"/>'),
    note: ic('<path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z"/>'),
    pen: ic('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>'),
    bank: ic('<path d="M12 3 3 8h18z"/><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8"/><path d="M3 21h18"/>'),
    cash: ic('<rect x="2" y="6" width="20" height="12" rx="2.5"/><circle cx="12" cy="12" r="2.6"/><path d="M6 10v.01M18 14v.01"/>'),
    store: ic('<path d="M3 9 4.5 4h15L21 9"/><path d="M4 9v11h16V9"/><path d="M3 9c0 1.7 1.3 3 3 3s3-1.3 3-3c0 1.7 1.3 3 3 3s3-1.3 3-3c0 1.7 1.3 3 3 3s3-1.3 3-3"/><path d="M10 20v-5h4v5"/>'),
    warehouse: ic('<path d="M3 21V8l9-5 9 5v13"/><path d="M7 21v-9h10v9"/><path d="M7 15h10M7 18h10"/>'),
    swap: ic('<path d="M7 4 3 8l4 4"/><path d="M3 8h14"/><path d="m17 20 4-4-4-4"/><path d="M21 16H7"/>'),
    factory: ic('<path d="M2 20V10l6 3.5V10l6 3.5V6h3l1 0V4h2v16z"/><path d="M2 20h20"/><path d="M7 17h2M12 17h2"/>'),
    truck: ic('<path d="M2 6h12v10H2z"/><path d="M14 9h4l3.5 3.5V16H14"/><circle cx="6.5" cy="17.5" r="2"/><circle cx="17.5" cy="17.5" r="2"/>'),
    route: ic('<circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="5" r="2.5"/><path d="M8.5 19H17a3.5 3.5 0 0 0 0-7H7a3.5 3.5 0 0 1 0-7h8.5"/>'),
    building: ic('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M9 7h1M14 7h1M9 11h1M14 11h1M9 15h1M14 15h1"/><path d="M10 21v-3h4v3"/>'),
    users: ic('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.4 2.9-5.6 6.5-5.6s6.5 2.2 6.5 5.6"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8"/><path d="M21.5 20c0-2.6-1.5-4.5-3.8-5.3"/>'),
    box: ic('<path d="M12 3 3 7.5v9L12 21l9-4.5v-9z"/><path d="m3 7.5 9 4.5 9-4.5"/><path d="M12 12v9"/>'),
    handshake: ic('<path d="m11 17 2 2a1.4 1.4 0 0 0 2-2"/><path d="m14 14 2.5 2.5a1.4 1.4 0 0 0 2-2l-3.9-3.9a3 3 0 0 0-4.2 0l-.9.9a1.4 1.4 0 0 1-2-2l2.8-2.8a5 5 0 0 1 6 -.8l.5.3a2 2 0 0 0 1.5.2L21 6"/><path d="m21 3 1 11h-2"/><path d="M3 3 2 14l6.5 6.5a1.4 1.4 0 0 0 2-2"/><path d="M3 4h8"/>'),
    chart: ic('<path d="M3 3v18h18"/><path d="M7 15l4-5 3 3 5-7"/>'),
    search: ic('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
    sync: ic('<path d="M20 11a8 8 0 0 0-14.9-3.9L3 9"/><path d="M3 4v5h5"/><path d="M4 13a8 8 0 0 0 14.9 3.9L21 15"/><path d="M21 20v-5h-5"/>'),
    download: ic('<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>'),
    sun: ic('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
    moon: ic('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>'),
    logout: ic('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>'),
    menu: ic('<path d="M4 7h16M4 12h16M4 17h10"/>'),
    x: ic('<path d="M6 6l12 12M18 6 6 18"/>'),
    copy: ic('<rect x="9" y="9" width="12" height="12" rx="2.5"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>'),
    check: ic('<path d="m5 12 5 5 9-10"/>'),
    inArrow: ic('<path d="M17 7 7 17"/><path d="M17 17H7V7"/>'),
    outArrow: ic('<path d="M7 17 17 7"/><path d="M7 7h10v10"/>'),
    eye: ic('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
    filter: ic('<path d="M3 5h18l-7 8v6l-4-2v-4z"/>'),
    lock: ic('<rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
    receipt: ic('<path d="M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/>'),
    key: ic('<circle cx="8" cy="15" r="4"/><path d="M10.8 12.2 20 3"/><path d="m17 6 2.5 2.5M14.5 8.5 17 11"/>'),
    layers: ic('<path d="m12 2 10 5-10 5L2 7z"/><path d="m2 17 10 5 10-5"/><path d="m2 12 10 5 10-5"/>'),
    sliders: ic('<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>'),
    up: ic('<path d="M6 15l6-6 6 6"/>'),
    down: ic('<path d="M6 9l6 6 6-6"/>'),
    home: ic('<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v10h13V10"/><path d="M10 20v-5h4v5"/>'),
    clock: ic('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
    wallet: ic('<path d="M3 7a2 2 0 0 1 2-2h13v4"/><rect x="3" y="7" width="18" height="13" rx="2.5"/><path d="M16 13.5h2"/>'),
    back: ic('<path d="M15 18l-6-6 6-6"/>'),
    dots: ic('<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>'),
    open: ic('<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>'),
    chevron: ic('<path d="M9 18l6-6-6-6"/>'),
    clipboard: ic('<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1"/><path d="M9 10h6M9 14h6M9 18h3"/>'),
    chat: ic('<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>'),
    plus: ic('<path d="M12 5v14M5 12h14"/>'),
    send: ic('<path d="M21 3 10 14"/><path d="M21 3 14.5 21 10 14 3 9.5z"/>'),
    camera: ic('<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.6"/>'),
    clip: ic('<path d="M20 11.5 12 19.5a5 5 0 0 1-7-7l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4L15 7"/>'),
    sparkle: ic('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 17v4M17 19h4"/>'),
    mic: ic('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0"/><path d="M12 17.5V21"/>'),
    speaker: ic('<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6"/><path d="M18 6.5a7.5 7.5 0 0 1 0 11"/>'),
    trash: ic('<path d="M4 7h16"/><path d="M9 7V4.5h6V7"/><path d="M6 7l1 13h10l1-13"/>'),
    user: ic('<circle cx="12" cy="8" r="4"/><path d="M4.5 20c0-3.6 3.3-6 7.5-6s7.5 2.4 7.5 6"/>')
  };

  /* ---------------- sections & roles ---------------- */
  // ERP-style structure: documents and movements grouped by area, reference books, reports.
  // 8 независимых модулей-блоков (одинаковые в меню слева, в правах и в будущей продаже как конструктор)
  const ALL_MODS = ["finance", "hr", "wholesale", "retail", "warehouse", "fleet", "production", "accounting"];
  const enabledMods = new Set(Array.isArray(window.ADONAI_CONFIG && window.ADONAI_CONFIG.modules) ? window.ADONAI_CONFIG.modules : ALL_MODS);
  const setEnabledMods = (arr) => { if (!Array.isArray(arr)) return; enabledMods.clear(); arr.forEach((m) => { if (ALL_MODS.includes(m)) enabledMods.add(m); }); };
  const modOn = (m) => !m || enabledMods.has(m);

  const NAV = [
    { title: "", items: [
      { id: "home", name: t("Главная"), icon: "home", ready: true, perm: "any" },
      { id: "cabinet", name: L.lang === "uk" ? "Мій кабінет" : L.lang === "en" ? "My cabinet" : "Мой кабинет", icon: "user", ready: true, perm: "any" },
      { id: "tasks", name: t("Задания"), icon: "check", ready: true, perm: "any" },
      { id: "chat", name: L.lang === "uk" ? "Чат" : L.lang === "en" ? "Chat" : "Чат", icon: "chat", ready: true, perm: "any" },
      { id: "mail", name: L.lang === "uk" ? "Пошта фірми" : L.lang === "en" ? "Company mail" : "Почта фирмы", icon: "mail", ready: true },
      { id: "contacts", name: L.lang === "uk" ? "Робочі контакти" : L.lang === "en" ? "Work contacts" : "Рабочие контакты", icon: "users", ready: true, perm: "any" }
    ]},
    { title: t("Финансы"), mod: "finance", items: [
      { id: "bank", name: t("Банк"), icon: "bank", ready: true, perm: ["bank"] },
      { id: "cash", name: t("Касса"), icon: "cash", ready: true, perm: ["cash"] },
      { id: "advdoc", name: L.lang === "uk" ? "Авансові звіти" : L.lang === "en" ? "Advance reports" : "Авансовые отчёты", icon: "clipboard", ready: true, perm: ["cash", "reports", "payments"] },
      { id: "expdoc", name: L.lang === "uk" ? "Універсальний видаток" : L.lang === "en" ? "Universal expense" : "Универсальный расход", icon: "receipt", ready: true, perm: ["cash", "reports", "payments"] },
      { id: "spend", name: t("Заявки на расходы"), icon: "clipboard", ready: true, perm: ["requests", "payments"] },
      { id: "reconcile", name: L.lang==="uk"?"Акти звірок":L.lang==="en"?"Reconciliation":"Акты сверок", icon: "clipboard", ready: true, perm: ["bank"] }
    ]},
    { title: t("Кадры и Зарплата"), mod: "hr", items: [
      { id: "payroll", name: t("Зарплата"), icon: "wallet", ready: true, perm: ["salary"] },
      { id: "staff", name: t("Сотрудники"), icon: "users", ready: true, perm: ["salary"] },
      { id: "workday", name: L.lang === "uk" ? "Фотографія дня" : L.lang === "en" ? "Workday photo" : "Фотография дня", icon: "clock", ready: true, perm: ["salary"] }
    ]},
    { title: t("Оптовая торговля"), mod: "wholesale", items: [
      { id: "sales", name: L.lang==="uk"?"Замовлення та реалізації":L.lang==="en"?"Orders and sales":"Заказы и реализации", icon: "receipt", ready: true, perm: ["sales"] },
      { id: "prices", name: L.lang==="uk"?"Прайси й залишки":L.lang==="en"?"Prices & stock":"Прайсы и остатки", icon: "box", ready: true, perm: ["sales"] },
      { id: "saleskpi", name: L.lang==="uk"?"Мотивація продажів":L.lang==="en"?"Sales motivation":"Мотивация продаж", icon: "chart", ready: true, perm: ["sales", "salary"] }
    ]},
    { title: t("Розничная сеть"), mod: "retail", items: [
      { id: "handover", name: t("Сдача выручки"), icon: "cash", ready: true, perm: ["shops", "cash"] }
    ]},
    { title: t("Склад"), mod: "warehouse", items: [
      { id: "receipts", name: L.lang==="uk"?"Надходження товарів і послуг":L.lang==="en"?"Goods & services receipts":"Поступление товаров и услуг", icon: "box", ready: true, perm: ["stock", "cash", "bank", "payments", "reports", "production"] },
      { id: "transfers", name: t("Перемещения"), icon: "swap", ready: true, perm: [] },
      { id: "stock", name: L.lang==="uk"?"Залишки й ціни":L.lang==="en"?"Stock & prices":"Остатки и цены", icon: "warehouse", ready: true, perm: ["stock"] }
    ]},
    { title: t("Автопарк и логистика"), mod: "fleet", items: [
      { id: "fleet", name: t("Автопарк"), icon: "truck", ready: true, perm: ["fleet"] },
      { id: "trips", name: t("Путевые листы"), icon: "route", ready: true, perm: ["fleet"] },
      { id: "crews", name: L.lang === "uk" ? "Екіпажі" : L.lang === "en" ? "Crews" : "Экипажи", icon: "users", ready: true, perm: ["fleet", "cash", "salary"] }
    ]},
    { title: t("Производство"), mod: "production", items: [
      { id: "lab", name: L.lang==="uk"?"Замір жирності":L.lang==="en"?"Milk fat test":"Замер жирности", icon: "factory", ready:true, perm: [] },
      { id: "milk", name: L.lang==="uk"?"Молочна сировина":L.lang==="en"?"Dairy intake":"Молочное сырьё", icon: "factory", ready:true, perm: [] },
      { id: "production", name: t("Производство"), icon: "factory", perm: ["production"] }
    ]},
    { title: t("Бухгалтерия и отчёты"), mod: "accounting", items: [
      { id: "ledger", name: L.lang === "uk" ? "Бухгалтерія" : L.lang === "en" ? "Accounting" : "Бухгалтерия", icon: "clipboard", ready: true, perm: ["reports"] },
      { id: "buhaudit", name: L.lang === "uk" ? "Аудит бухгалтерії" : L.lang === "en" ? "Accounting audit" : "Аудит бухгалтерии", icon: "check", ready: true, perm: ["reports"] },
      { id: "taxnews", name: L.lang === "uk" ? "Податкові зміни" : L.lang === "en" ? "Tax legislation" : "Налоговые изменения", icon: "clipboard", ready: true, perm: ["reports"] },
      { id: "reports", name: t("Отчёты"), icon: "chart", ready: true, perm: ["reports"] }
    ]},
    { title: t("Справочники"), items: [
      { id: "companies", name: t("Организации"), icon: "building", ready: true, perm: ["bank"] },
      { id: "counterparties", name: t("Контрагенты"), icon: "handshake", ready: true, perm: ["bank", "payments"] },
      { id: "desks", name: t("Кассы"), icon: "cash", ready: true, perm: ["cash"] },
      { id: "items", name: t("Номенклатура"), icon: "box", ready: true, perm: ["stock", "production", "sales"] }
    ]},
    { title: t("Администрирование"), items: [
      { id: "users", name: t("Пользователи"), icon: "users", ready: true },
      { id: "modules", name: L.lang === "uk" ? "Модулі компанії" : L.lang === "en" ? "Modules" : "Модули компании", icon: "layers", ready: true },
      { id: "audit", name: t("Журнал регистрации"), icon: "clock", ready: true, perm: "any" },
      { id: "feedback", name: t("Замечания"), icon: "clipboard", ready: true, perm: "any" },
      { id: "security", name: L.lang === "uk" ? "Безпека" : L.lang === "en" ? "Security" : "Безопасность", icon: "lock", ready: true }
    ]}
  ];
  const sectionMod = Object.fromEntries(NAV.flatMap((g) => g.items.map((it) => [it.id, g.mod || ""])));
  // Access is given by sections (checkboxes). The database checks the same sections.
  const PERMS = [
    { id: "bank", name: t("Банк"), icon: "bank", about: t("Счета, выписки, организации") },
    { id: "requests", name: t("Заявки на расходы"), icon: "clipboard", about: t("Подавать заявки на оплату и видеть свои") },
    { id: "payments", name: t("Платежи"), icon: "wallet", about: t("Все заявки, кассы, платежи в Приват") },
    { id: "sales", name: t("Продажи"), icon: "receipt", about: t("Заказы, покупатели, выручка") },
    { id: "cash", name: t("Касса"), icon: "cash", about: t("Наличные и инкассация") },
    { id: "shops", name: t("Магазины и точки"), icon: "store", about: t("Смены и выручка точек") },
    { id: "stock", name: t("Склады"), icon: "warehouse", about: t("Остатки, приход, перемещения") },
    { id: "production", name: t("Производство"), icon: "factory", about: t("Выпуск, сырьё, рецептуры") },
    { id: "fleet", name: t("Автопарк"), icon: "truck", about: t("Машины, путевые листы, топливо") },
    { id: "salary", name: t("Зарплата"), icon: "wallet", about: t("Сотрудники, ставки, табель") },
    { id: "reports", name: t("Отчёты"), icon: "chart", about: t("Сводки по всей фирме") }
  ];
  const PERM_NAME = Object.fromEntries(PERMS.map((x) => [x.id, x.name]));
  const TEMPLATES = [
    { name: t("Бухгалтерия"), perms: ["bank", "cash", "reports", "requests", "payments", "salary"] },
    { name: t("Менеджер продаж"), perms: ["sales", "shops", "requests"] },
    { name: t("Магазин / точка"), perms: ["shops", "requests"] },
    { name: t("Кладовщик"), perms: ["stock", "requests"] },
    { name: t("Производство"), perms: ["production", "stock", "requests"] },
    { name: t("Водитель"), perms: ["fleet", "requests"] },
    { name: L.lang==="uk"?"Торговий":L.lang==="en"?"Sales agent":"Торговый", perms: ["sales"] },
    { name: t("Управляющий"), perms: PERMS.map((x) => x.id) }
  ];
  const permList = (arr) => (arr || []).filter((x) => PERM_NAME[x]).map((x) => PERM_NAME[x]);
  const isBoss = () => state.role === "owner" || !!state.admin;
  // владелец: всё; остальные — только по строкам карточки прав (администратор не видит данные без своих строк)
  const isOwnerRole = () => state.role === "owner";
  const accView = (code) => isOwnerRole() || !!(state.areas && state.areas[code]);
  const accEdit = (code) => isOwnerRole() || !!(state.areas && state.areas[code] === "e");
  const seesJournal = () => isOwnerRole() || !!state.journal;
  const accessLabel = () => state.role === "owner" ? t("Владелец") : state.admin ? t("Администратор") : state.director ? t("Директор") : (permList(state.sections).join(", ") || t("Разделы не открыты"));

  const SOON = {
    cash: { lead: t("Наличные по всем точкам в одном месте, вместе с безналом из банка."), list: [[t("Приход и расход"), t("по каждой точке и кассиру")], [t("Инкассация"), t("сдача выручки и её путь до банка")], [t("Сверка с терминалами"), t("наличные плюс оплаты картой за день")]] },
    shops: { lead: t("Продажи, выручка и смены по каждой точке. У каждой точки свой вход и только свои данные."), list: [[t("Смены и выручка"), t("открытие и закрытие дня")], [t("План и факт"), t("по точкам и месяцам")], [t("Возвраты"), t("и списания")]] },
    stock: { lead: t("Сколько чего лежит на каждом складе и в каждой точке прямо сейчас."), list: [[t("Остатки"), t("по складам и точкам")], [t("Приход товара"), t("от поставщиков")], [t("Инвентаризация"), t("с телефона")]] },
    transfers: { lead: t("Перемещения товара между складами и точками: кто отправил, кто принял, что в пути."), list: [[t("Накладная перемещения"), t("со сканом и подписью")], [t("В пути"), t("что ещё не принято")], [t("Расхождения"), t("недостачи при приёмке")]] },
    sales: { lead: t("Продажи по всей фирме: заказы, покупатели, выручка и оплаты."), list: [[t("Заказы"), t("от покупателей и точек")], [t("Выручка"), t("по дням, точкам и менеджерам")], [t("Оплаты"), t("сверка с банком и кассой")]] },
    production: { lead: t("Что произвели, из какого сырья и во что это обошлось."), list: [[t("Рецептуры"), t("нормы сырья на продукт")], [t("Выпуск"), t("по дням и сменам")], [t("Себестоимость"), t("по каждому продукту")]] },
    fleet: { lead: t("Все машины, документы и расходы. Водители вносят данные со своего телефона."), list: [[t("Машины"), t("документы, страховки, сроки")], [t("Топливо и пробег"), t("по каждой машине")], [t("Ремонты"), t("и плановое ТО")]] },
    trips: { lead: t("Путевые листы, которые водитель заполняет с телефона, и сразу видно в базе."), list: [[t("Выезд и возврат"), t("время, пробег, маршрут")], [t("Чеки на топливо"), t("фото с телефона")], [t("Доставки"), t("какие точки объехал")]] },
    counterparties: { lead: t("Единый список покупателей и поставщиков с реквизитами из банковских выписок."), list: [[t("Карточка контрагента"), t("реквизиты, счета, история")], [t("Обороты"), t("сколько пришло и ушло")], [t("Долги"), t("кто кому должен")]] },
    items: { lead: t("Единый список товаров, сырья и продукции с единицами и ценами."), list: [[t("Товары и сырьё"), t("с артикулами и единицами")], [t("Цены"), t("закупка и продажа")], [t("Группы"), t("для отчётов")]] },
    staff: { lead: t("Сотрудники, их роли и доступ к сайту: точкам, складу и водителям свой вход."), list: [[t("Сотрудники"), t("контакты и должности")], [t("Доступ"), t("кто какие разделы видит")], [t("Точки"), t("кто где работает")]] },
    reports: { lead: t("Управленческие отчёты по всей фирме: деньги, продажи, склад, производство."), list: [[t("Движение денег"), t("по организациям и статьям")], [t("Прибыль"), t("по точкам и месяцам")], [t("Сводка дня"), t("главное на одном экране")]] }
  };
  const allSections = NAV.flatMap((g) => g.items);
  const canSee = (role, id) => {
    if (sectionMod[id] && !modOn(sectionMod[id])) return false;
    // A sales agent (торговый) sees only his orders, prices/stock, and his own motivation.
    if (state.agent && role !== "owner" && !state.director) return ["sales", "prices", "saleskpi", "cabinet", "tasks", "feedback", "chat", "contacts"].includes(id);
    if (id === "security" || id === "modules" || id === "mail") return role === "owner";   // почту фирмы видит только владелец: кому открыть, решает Оля
    if (id === "lab") return role==="owner" || accView("milk.lab") || !!state.milkLab;
    if (id === "users") return role === "owner" || accView("sys.users");
    // Поступления — по строкам документов один-эс (doc.*), а не по старым разделам
    if (id === "receipts") return role === "owner" || ["doc.receipt", "doc.receipt_ntt", "doc.receipt_proc", "doc.retsup", "doc.retntt"].some(accView);
    // Заказы, реализации и возвраты покупателей — в одном журнале «Продаж»; перемещения — своей строкой прав (JOURNALS-001)
    if (id === "sales") return role === "owner" || ["sales.orders", "doc.sale", "doc.ret"].some(accView);
    if (id === "prices") return role === "owner" || ["sales.orders", "doc.sale", "ref.goods"].some(accView);
    if (id === "saleskpi") return role === "owner" || ["sales.orders", "doc.sale", "salary.sheet"].some(accView);
    if (id === "stock") return role === "owner" || ["doc.receipt", "doc.move", "doc.count", "ref.goods", "sales.orders"].some(accView);
    if (id === "buhaudit") return role === "owner" || ["acc.ledger", "acc.rules", "acc.reports", "bank.journal"].some(accView);
    if (id === "taxnews") return role === "owner" || !!state.accountant;
    if (id === "transfers") return role === "owner" || ["doc.move", "doc.writeoff", "doc.gain", "doc.count", "doc.prod"].some(accView);
    // Молочное сырьё: Оля 21.12.2026 «чтобы девочки смогли не с таблицей работать, а уже тут» — всем с «Производство».
    if (id === "milk") return role === "owner" || (state.view || []).includes("production");
    const sec = allSections.find((x) => x.id === id);
    if (sec && sec.perm === "any") return !!role;
    if (role === "owner") return true;
    // Разделы — по строкам «смотрит» (state.view); директор только смотрит (state.sections пуст).
    return !!(role && sec && sec.perm && sec.perm.some((x) => (state.view || state.sections).includes(x)));
  };

  /* ---------------- app state ---------------- */
  const state = { role: null, sections: [], title: "", companies: [], route: null, companiesReady: null };

  /* Type-ahead like in 1C: a small list drops right under the field as you type; arrows, Enter and Esc work.
     get(q) returns rows (or a promise of them); row(r) gives {name, sub}; pick(r) is called on a choice. */
  /* «Отбор по значению», as in 1С (Оля, Dec 20): right-click a cell of a journal row (a long press on a phone), and a small menu
     offers to show only the documents with the same value, to copy the document, to open it. items(row, cell) gives the menu:
     [{label, val, main, run}] or {sep: true}; a cell is the element with data-cf under the pointer. */
  let cmenuOff = null;
  function cmenuClose() { const m = document.getElementById("cMenu"); if (m) m.remove(); if (cmenuOff) { cmenuOff(); cmenuOff = null; } }
  function cmenuOpen(x, y, list) {
    cmenuClose();
    if (!list.length) return;
    const m = document.createElement("div"); m.className = "cmenu"; m.id = "cMenu"; m.setAttribute("role", "menu");
    m.innerHTML = list.map((it, i) => it.sep ? `<hr>` : it.head ? `<div class="cmenu-h">${esc(it.head)}</div>`
      : `<button type="button" role="menuitem" data-ci="${i}" class="${it.main ? "on" : ""}"><span>${esc(it.label)}</span>${it.val ? `<b>${esc(it.val)}</b>` : ""}</button>`).join("");
    document.body.appendChild(m);
    const w = m.offsetWidth, h = m.offsetHeight;
    m.style.left = Math.max(6, Math.min(x, innerWidth - w - 6)) + "px";
    m.style.top = Math.max(6, y + h > innerHeight - 6 ? y - h : y) + "px";
    m.onclick = (e) => { const b = e.target.closest("[data-ci]"); if (!b) return; const it = list[Number(b.dataset.ci)]; cmenuClose(); it.run(); };
    const btns = () => [...m.querySelectorAll("[data-ci]")];
    const off = (e) => { if (!m.contains(e.target)) cmenuClose(); };
    const key = (e) => {
      if (e.key === "Escape") { e.preventDefault(); cmenuClose(); return; }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const b = btns(), i = b.indexOf(document.activeElement); const n = b[(i + (e.key === "ArrowDown" ? 1 : b.length - 1)) % b.length]; if (n) n.focus(); }
    };
    const go = (e) => { if (!m.contains(e.target)) cmenuClose(); };
    const later = setTimeout(() => document.addEventListener("pointerdown", off, true), 0);
    document.addEventListener("keydown", key, true); addEventListener("scroll", go, true); addEventListener("resize", cmenuClose);
    cmenuOff = () => { clearTimeout(later); document.removeEventListener("pointerdown", off, true); document.removeEventListener("keydown", key, true); removeEventListener("scroll", go, true); removeEventListener("resize", cmenuClose); };
    const f = m.querySelector("[data-ci]"); if (f) f.focus({ preventScroll: true });
  }
  function cellMenu(box, rowSel, items) {
    if (!box || box.dataset.cmenu) return; box.dataset.cmenu = "1";
    let lp = null, sx = 0, sy = 0, lpAt = 0, touching = false;
    const show = (target, x, y) => {
      const row = target.closest && target.closest(rowSel); if (!row || !box.contains(row)) return false;
      const list = items(row, target.closest("[data-cf]"), target); if (!list || !list.length) return false;
      cmenuOpen(x, y, list); return true;
    };
    const stop = () => { clearTimeout(lp); lp = null; };
    box.addEventListener("contextmenu", (e) => {
      if (Date.now() - lpAt < 800) { e.preventDefault(); return; }  // the long press has already opened it
      stop();
      if (show(e.target, e.clientX, e.clientY)) { e.preventDefault(); if (touching) lpAt = Date.now(); }
    });
    box.addEventListener("touchstart", (e) => {
      if (e.touches.length !== 1) { stop(); return; }
      const p = e.touches[0], tg = e.target; sx = p.clientX; sy = p.clientY; stop(); touching = true;
      lp = setTimeout(() => { lp = null; if (show(tg, sx, sy)) { lpAt = Date.now(); if (navigator.vibrate) navigator.vibrate(15); } }, 550);
    }, { passive: true });
    box.addEventListener("touchmove", (e) => { const p = e.touches[0]; if (p && (Math.abs(p.clientX - sx) > 10 || Math.abs(p.clientY - sy) > 10)) stop(); }, { passive: true });
    const end = () => { stop(); setTimeout(() => { touching = false; }, 400); };
    box.addEventListener("touchend", end); box.addEventListener("touchcancel", end);
    // the click that ends a long press must not open the document under the menu
    box.addEventListener("click", (e) => { if (Date.now() - lpAt < 800) { e.preventDefault(); e.stopPropagation(); } }, true);
  }

  function miniSug(input, get, pick, row) {
    const wrap = input.parentElement; wrap.classList.add("cp-pick");
    const box = document.createElement("div"); box.className = "cp-sug mini hidden"; box.setAttribute("role", "listbox");
    wrap.appendChild(box);
    let rows = [], at = -1, timer = null, req = 0;
    const hide = () => { box.classList.add("hidden"); input.setAttribute("aria-expanded", "false"); at = -1; };
    const draw = () => {
      if (!rows.length) { hide(); return; }
      box.innerHTML = rows.map((r, i) => { const v = row(r); return `<button type="button" class="cp-sug-row${i === at ? " on" : ""}" role="option" data-i="${i}"><b>${esc(v.name)}</b>${v.sub ? `<span class="num">${esc(v.sub)}</span>` : ""}</button>`; }).join("");
      box.classList.remove("hidden"); input.setAttribute("aria-expanded", "true");
      const on = box.querySelector(".on"); if (on && on.scrollIntoView) on.scrollIntoView({ block: "nearest" });
    };
    const load = (q, wait) => {
      clearTimeout(timer);
      if (!q) { rows = []; hide(); return; }
      timer = setTimeout(async () => { const my = ++req; try { const r = await get(q); if (my !== req) return; rows = (Array.isArray(r) ? r : []).slice(0, 30); at = -1; draw(); } catch (_) { rows = []; hide(); } }, wait);
    };
    input.setAttribute("autocomplete", "off"); input.setAttribute("role", "combobox"); input.setAttribute("aria-expanded", "false");
    input.addEventListener("input", () => load(input.value.trim(), 200));
    input.addEventListener("keydown", (e) => {
      if (box.classList.contains("hidden")) { if (e.key === "ArrowDown" && input.value.trim()) { e.preventDefault(); load(input.value.trim(), 0); } return; }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); at = (at + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length; draw(); }
      else if (e.key === "Enter" && at >= 0) { e.preventDefault(); const r = rows[at]; hide(); pick(r); }
      else if (e.key === "Escape") { e.stopPropagation(); hide(); }
    });
    input.addEventListener("blur", () => setTimeout(hide, 120));
    box.addEventListener("mousedown", (e) => e.preventDefault());
    box.onclick = (e) => { const b = e.target.closest("[data-i]"); if (!b) return; const r = rows[Number(b.dataset.i)]; hide(); pick(r); };
    return { hide };
  }
  const cpSub = (c) => [c.code ? (String(c.code).length === 10 ? "ІПН " : "ЄДРПОУ ") + c.code : "", c.accounts && c.accounts[0] ? "··" + String(c.accounts[0].iban).slice(-4) : ""].filter(Boolean).join(" · ");

  /* ---------------- language ---------------- */
  const langSwitch = () => `<div class="seg lang-sw" role="group" aria-label="${t("Язык")}">${L.langs.map((x) =>
    `<button type="button" data-lang="${x.id}" class="${x.id === L.lang ? "on" : ""}" title="${esc(x.name)}" lang="${x.id}">${x.short}</button>`).join("")}</div>`;
  // Signed in: save to the profile too, so other devices open in the same language.
  async function chooseLang(id) {
    if (id === L.lang) return;
    if (Api.signedIn) { try { await Api.rpc("app_set_lang", { p: id }); } catch (_) { /* the browser still remembers */ } L.set(id); }
    else L.set(id, { pending: true });
  }
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-lang]"); if (b) chooseLang(b.dataset.lang); });
  async function syncLang() {
    try {
      if (L.takePush()) { await Api.rpc("app_set_lang", { p: L.lang }); return; }
      const { data } = await Api.select("app_users", [["select", "lang"], ["user_id", "eq." + Api.user.id]]);
      const saved = data && data[0] ? data[0].lang : null;
      if (saved && saved !== L.lang) L.set(saved);
      else if (!saved) await Api.rpc("app_set_lang", { p: L.lang });
    } catch (_) { /* keep the browser's choice */ }
  }

  /* ---------------- boot ---------------- */
  /* Нет связи при загрузке (Оля, 27.12.2026: «Исправить и выпустить»): вход остаётся, сайт сам пробует ещё раз. Раньше любой оборванный
     запрос закрывал вход и показывал страницу входа. Настоящий отказ сервера сюда не попадает (Api.temporary). */
  let bootNo = 0, linkTry = 0, linkTimer = null;
  const inTime = (p) => { let h; return Promise.race([p, new Promise((_, no) => { h = setTimeout(() => no(Object.assign(new Error("timeout"), { name: "TimeoutError" })), 20000); })]).finally(() => clearTimeout(h)); };
  function noLink(e) {
    const n = linkTry++, again = () => { if (linkTimer) boot(); };
    linkTimer = setTimeout(again, [700, 2000, 4000, 8000, 15000][n] || 30000);
    if (n < 2 && navigator.onLine !== false && e.name !== "TimeoutError" || $("#noLink")) return; // короткий обрыв: просто ждём на заставке
    statusScreen({ icon: "clock", title: t("Нет связи с сервером"), text: t("Вход сохранён, пароль вводить не нужно. Когда связь появится, сайт откроется сам."),
      art: [t("Ждём связь"), t("Проверьте интернет.")], extra: '<i id="noLink" hidden></i>' });
    $("#reload").onclick = again;
    $("#out").onclick = async () => { bootNo++; clearTimeout(linkTimer); linkTimer = null; linkTry = 0; await Api.signOut(); renderLogin(); };
    hideSplash();
  }
  window.addEventListener("online", () => { if (linkTimer) boot(); });
  async function boot() {
    const my = ++bootNo, old = () => my !== bootNo; // начата новая попытка или человек вышел: эта больше ничего не рисует
    clearTimeout(linkTimer); linkTimer = null;
    stopForgot();
    await Api.ready;
    if (Api.recovery) { renderNewPassword(); hideSplash(); return; }
    if (Api.googleError) {
      Api.clearGoogleError();
      if (!Api.signedIn) { renderLogin(t("Не получилось войти через Google. Повторите вход или используйте почту и пароль.")); hideSplash(); return; }
    }
    if (Api.linkError) {
      Api.doneRecovery();
      if (!Api.signedIn) { renderLogin(t("Ссылка для смены пароля устарела или уже использована. Нажмите «Забыли пароль?» ещё раз.")); hideSplash(); return; }
    }
    if (!Api.signedIn) {
      let bye = null; try { bye = sessionStorage.getItem("adonai.bye"); sessionStorage.removeItem("adonai.bye"); } catch (_) {}
      renderLogin(bye, /^#\/register/.test(location.hash) ? "register" : "login"); hideSplash(); return;
    }
    syncLang();
    // Code from the phone: someone who turned it on is asked for it after the password, also after a reload.
    // Код из письма (Оля, 20.12: «Да, код по почте»): a new device gets a code by mail after the password; a known one is remembered 90 days.
    let dev = null; try { dev = await inTime(Api.rpc("security_device_state", { p: { device: Api.device.get() } })); } catch (e) { if (old()) return; if (Api.temporary(e)) return noLink(e); dev = null; }
    if (old()) return;
    if (dev && dev.required && !dev.trusted) { renderEmailCode(dev.email || (Api.user && Api.user.email) || ""); hideSplash(); return; }
    if (dev && dev.remember) { try { const r = await Api.rpc("security_device_trust", { p: {} }); if (r && r.device) Api.device.set(r.device); } catch (_) {} }
    try {
      const acc = await inTime(Api.rpc("app_my_access"));
      if (old()) return;
      state.role = acc ? acc.role : null;
      state.admin = !!(acc && acc.admin);
      state.accountant = !!(acc && acc.accountant);
      state.journal = !!(acc && acc.journal);
      state.charts = acc && Array.isArray(acc.charts) ? acc.charts : [];
      state.chartsDefault = !!(acc && acc.charts_default);
      state.director = !!(acc && acc.director);
      state.agent = acc && acc.agent ? acc.agent : null;
      state.view = acc && Array.isArray(acc.sections) ? acc.sections : [];
      // Права по журналам (22.12.2026, Оля: «смотрит / меняет»): sections = разделы, где хоть что-то «меняет»
      state.areas = acc && acc.areas && typeof acc.areas === "object" ? acc.areas : {};
      state.scopes = acc && acc.scopes ? acc.scopes : {};
      state.sections = state.director ? [] : (acc && Array.isArray(acc.edit_sections) ? acc.edit_sections : state.view);
      state.title = acc && typeof acc.title === "string" ? acc.title : "";
    } catch (e) {
      if (old()) return;
      if (Api.temporary(e)) return noLink(e);
      await Api.signOut(); renderLogin(); hideSplash(); return;
    }
    linkTry = 0;
    if (!state.role) { await renderWaiting(); hideSplash(); return; }
    state.milkLab=false;
    if(state.role!=="owner"&&!state.director){try{state.milkLab=(await Api.rpc("milk_camera",{p:{action:"access"}}))===true}catch{}}
    try { const cm = await Api.rpc("company_modules_get"); if (cm && Array.isArray(cm.modules)) setEnabledMods(cm.modules); } catch (_) {}
    if (old()) return;   // нажали «Выйти», пока сайт открывался: страница входа остаётся
    try { if (!sessionStorage.getItem("adonai.login")) { sessionStorage.setItem("adonai.login", "1"); Api.rpc("app_log_login").catch(() => {}); } } catch (_) {}
    try { if (!sessionStorage.getItem("adonai.hello")) { sessionStorage.setItem("adonai.hello", "1"); Api.rpc("security_hello", { p: {} }).catch(() => {}); } } catch (_) {}
    pushBind();
    renderShell();
    hideSplash();
    window.addEventListener("hashchange", route);
    route();
    if (window.AdonaiRefresh) window.AdonaiRefresh.hello({ lang: L.lang, toast });
  }
  const hideSplash = () => { const s = $("#splash"); if (s) { s.classList.add("gone"); setTimeout(() => s.remove(), 450); } };

  /* ---------------- login and registration ---------------- */
  const eyeBtn = (id) => `<button type="button" class="pw-eye" data-eye="${id}" aria-label="${t("Показать пароль")}">${I.eye}</button>`;
  // A phone or tablet: there the browser may keep the password and fill it after Face ID or a fingerprint.
  const MOBILE = /iPhone|iPad|iPod|Android|Mobile|Tablet/i.test(navigator.userAgent || "") || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
    || !!(window.matchMedia && matchMedia("(pointer: coarse)").matches && !matchMedia("(any-pointer: fine)").matches);
  const pwField = (id, ac) => `<input class="input" id="${id}" type="password" autocomplete="${ac}" placeholder="${esc(t("Буквы и цифры, от 6 символов"))}" required>`;
  const flipEye = (i) => { i.type = i.type === "password" ? "text" : "password"; };
  const wireEyes = (scope) => $$("[data-eye]", scope).forEach((b) => b.onclick = () => flipEye($("#" + b.dataset.eye)));
  // A real form, so the browser can offer to keep the password.
  const FORM = "form";
  const onSend = (box, btn, go) => {
    if (box.tagName === "FORM") { box.onsubmit = (e) => { e.preventDefault(); go(); }; return; }
    btn.onclick = go;
    box.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("input")) { e.preventDefault(); go(); } });
  };
  const pwState = (a, b) => ({ len: a.length >= 6, mix: /\p{L}/u.test(a) && /\d/.test(a), same: a.length > 0 && a === b });

  // «Сохранить пароль»: чего не хватает, видно у кнопки; введённый, но не сохранённый пароль сайт не выдаёт за новый (27.12.2026).
  function pwWatch(box, p1, p2, err) {
    const say = (text, hint) => { err.textContent = text || ""; err.classList.toggle("is-hint", !!hint); err.classList.toggle("hidden", !text); };
    const state = () => { const ok = pwState(p1.value, p2.value); $$(".pw-rules li", box).forEach((li) => { li.classList.toggle("ok", ok[li.dataset.rule]); if (ok[li.dataset.rule]) li.classList.remove("bad"); }); return ok; };
    const typed = () => { const ok = state(); say(ok.len && ok.mix && ok.same ? t("Новый пароль ещё не сохранён. Нажмите «Сохранить пароль».") : "", true); };
    p1.oninput = typed; p2.oninput = typed;
    const check = () => {
      const ok = state(); if (ok.len && ok.mix && ok.same) return true;
      $$(".pw-rules li", box).forEach((li) => li.classList.toggle("bad", !ok[li.dataset.rule]));
      say(t("Пароль не сохранён: ") + (!p1.value ? t("впишите новый пароль в оба поля.") : !ok.len ? t("нужно не меньше 6 символов.") : !ok.mix ? t("нужны и буквы, и цифры.") : t("поля не совпадают.")));
      (ok.len && ok.mix ? p2 : p1).focus({ preventScroll: true }); err.scrollIntoView({ block: "nearest" });
      return false;
    };
    return { check, say: (text) => { say(text); if (text) err.scrollIntoView({ block: "nearest" }); } };
  }

  // Section checkboxes with ready-made sets. compact = small toggles for the users page.
  function picker(key, selected, compact) {
    const sel = new Set(selected || []);
    const tpl = `<div class="tpl-row" data-tpl-row="${esc(key)}">${TEMPLATES.map((t, i) => `<button type="button" class="chip" data-tpl="${i}">${esc(t.name)}</button>`).join("")}</div>`;
    const boxes = PERMS.map((x) => compact
      ? `<label class="perm-chip"><input type="checkbox" value="${x.id}"${sel.has(x.id) ? " checked" : ""}><span>${I[x.icon]}${esc(x.name)}</span></label>`
      : `<label class="role-opt"><input type="checkbox" value="${x.id}"${sel.has(x.id) ? " checked" : ""}>
          <span class="role-ico">${I[x.icon]}</span>
          <span class="role-txt"><b>${esc(x.name)}</b><span>${esc(x.about)}</span></span><span class="tick">${I.check}</span></label>`).join("");
    return `<div class="picker${compact ? " compact" : ""}" data-picker="${esc(key)}">
      <div class="picker-cap">${t("Готовые наборы")}</div>${tpl}
      <div class="picker-cap">${t("Разделы")}</div><div class="${compact ? "perm-chips" : "role-pick"}">${boxes}</div></div>`;
  }
  const pickerValue = (el) => $$("input[type=checkbox]", el).filter((c) => c.checked).map((c) => c.value);
  function wirePicker(el, onChange) {
    const sync = () => {
      const v = pickerValue(el).sort().join(",");
      $$("[data-tpl]", el).forEach((b) => b.classList.toggle("on", TEMPLATES[b.dataset.tpl].perms.slice().sort().join(",") === v));
      if (onChange) onChange(pickerValue(el));
    };
    $$("[data-tpl]", el).forEach((b) => b.onclick = () => {
      const want = new Set(TEMPLATES[b.dataset.tpl].perms);
      $$("input[type=checkbox]", el).forEach((c) => { c.checked = want.has(c.value); });
      sync();
    });
    $$("input[type=checkbox]", el).forEach((c) => c.onchange = sync);
    sync();
  }

  function renderLogin(message, mode) {
    stopForgot();
    document.querySelectorAll(".wd-gate-bg").forEach((x) => x.remove());
    mode = mode === "register" ? "register" : "login";
    const reg = mode === "register";
    root.innerHTML = `
      <div class="login">
        <section class="login-art">
          <div class="brand"><div class="logo-mark">${I.logo}</div><div class="brand-name">${t("Адонай")}</div></div>
          <div>
            <h1>${t("Вся фирма на одном экране")}</h1>
            <p>${t("Счета и выписки всех организаций, а дальше касса, склады, производство и автопарк. Данные обновляются сами.")}</p>
            <div class="login-tags"><span>${t("Банк")}</span><span>${t("Касса")}</span><span>${t("Магазины")}</span><span>${t("Склады")}</span><span>${t("Производство")}</span><span>${t("Автопарк")}</span></div>
          </div>
          <div class="faint">© ${t("Адонай")}</div>
        </section>
        <section class="login-form-wrap">
          <div class="lang-row">${langSwitch()}</div>
          <div class="login-card${reg ? " reg-card" : ""} fade-in">
            <div class="seg auth-tabs" role="tablist">
              <button type="button" data-mode="login" class="${reg ? "" : "on"}" role="tab" aria-selected="${!reg}">${t("Вход")}</button>
              <button type="button" data-mode="register" class="${reg ? "on" : ""}" role="tab" aria-selected="${reg}">${t("Регистрация")}</button>
            </div>
            ${reg ? registerForm() : loginForm(message)}
          </div>
        </section>
      </div>`;
    $$("[data-mode]").forEach((b) => b.onclick = () => {
      history.replaceState(null, "", b.dataset.mode === "register" ? "#/register" : location.pathname + location.search);
      renderLogin(null, b.dataset.mode);
    });
    wireEyes(root);
    if (reg) wireRegister(); else wireLogin();
  }

  function googleAuthForm(reg) {
    if (!Api.googleEnabled) return "";
    return `<button class="btn btn-google" id="${reg ? "googleRegisterBtn" : "googleLoginBtn"}" type="button"><img src="assets/vendor/google-g-logo.png" alt="" aria-hidden="true">${t(reg ? "Зарегистрироваться через Google" : "Войти через Google")}</button>
      <p class="google-auth-notice">${esc(t("Google передаёт данные профиля только для входа и заявки. Gmail и Google Диск недоступны Адонаю."))} <a href="privacy.html" target="_blank" rel="noopener noreferrer">${esc(t("Как используются данные"))}</a>.</p>${reg ? `<p class="lead">${esc(t("После регистрации владелец проверит заявку. Доступ не открывается автоматически."))}</p>` : ""}`;
  }
  function wireGoogleAuth(buttonId, errorId) {
    const googleBtn = $(buttonId);
    if (!googleBtn) return;
    googleBtn.onclick = async () => {
      const err = $(errorId);
      googleBtn.disabled = true; err.classList.add("hidden");
      try { await Api.googleSignIn(); }
      catch (_) {
        if (!googleBtn.isConnected) return;
        err.textContent = t("Не получилось войти через Google. Повторите вход или используйте почту и пароль.");
        err.classList.remove("hidden"); googleBtn.disabled = false;
      }
    };
    window.addEventListener("pageshow", () => { if (googleBtn.isConnected) googleBtn.disabled = false; }, { once: true });
  }

  function loginForm(message) {
    return `<${FORM} id="loginForm" class="login-box" novalidate>
      <h2>${t("Вход")}</h2>
      <p class="lead">${t("Войдите, чтобы увидеть данные.")}</p>
      ${message ? `<div class="form-error">${esc(message)}</div>` : ""}
      <div class="form-error hidden" id="loginError"></div>
      <div class="field"><label for="email">${t("Почта")}</label>
        <input class="input" id="email" type="email" autocomplete="username" autocapitalize="off" spellcheck="false" inputmode="email" required></div>
      <div class="field"><label for="password">${t("Пароль")}</label>
        <div class="pw-wrap">${pwField("password", "current-password")}${eyeBtn("password")}</div>
        <button type="button" class="link-btn forgot-link" id="toForgot">${t("Забыли пароль?")}</button></div>
      <button class="btn btn-primary" id="loginBtn" type="submit">${t("Войти")}</button>
      ${googleAuthForm(false)}
      <div class="login-foot">${I.users}<span>${t("Нет доступа? Откройте «Регистрация» и отправьте заявку.")}</span></div>
    </${FORM}>`;
  }
  function wireLogin() {
    $("#toForgot").onclick = () => renderForgot();
    wireGoogleAuth("#googleLoginBtn", "#loginError");
    onSend($("#loginForm"), $("#loginBtn"), async () => {
      const pw = $("#password"), email = $("#email").value.trim(), password = pw.value;
      const err = $("#loginError"), btn = $("#loginBtn");
      if (!email || !password) { err.textContent = t("Введите почту и пароль."); err.classList.remove("hidden"); return; }
      btn.disabled = true; btn.textContent = t("Входим…"); err.classList.add("hidden");
      try {
        await Api.signIn(email, password);
        history.replaceState(null, "", location.pathname + location.search);
        boot();
      } catch (ex) {
        const m = String(ex.code || "") + " " + String(ex.message || "");
        err.textContent = /banned/i.test(m) ? t("Доступ закрыт владельцем.") : /invalid/i.test(m) ? t("Неверная почта или пароль.") : /confirm/i.test(m) ? t("Почта ещё не подтверждена. Откройте письмо от сайта и нажмите ссылку.") : /fetch|network/i.test(m) ? t("Нет связи с сервером. Проверьте интернет.") : t("Не получилось войти. Попробуйте ещё раз.");
        err.classList.remove("hidden");
        btn.disabled = false; btn.textContent = t("Войти");
      }
    });
  }

  // A new device: the code from the letter (sent by the site's own mail, Adonaytov@gmail.com). After it the device is remembered.
  function renderEmailCode(email) {
    stopForgot();
    root.innerHTML = `
      <div class="login"><section class="login-form-wrap">
        <div class="lang-row">${langSwitch()}</div>
        <div class="login-card fade-in">
          <${FORM} id="codeForm" class="login-box" novalidate>
            <h2>${t("Код из письма")}</h2>
            <p class="lead">${t("Это новое устройство. Мы отправили код на почту")} <b>${esc(email)}</b>. ${t("Введите его здесь, и это устройство сайт запомнит.")}</p>
            <div class="form-error hidden" id="codeError"></div>
            <div class="field"><label for="codeIn">${t("Код")}</label>
              <input class="input mfa-code" id="codeIn" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="8" pattern="[0-9]*" required></div>
            <button class="btn btn-primary" id="codeBtn" type="submit">${t("Войти")}</button>
            <div class="code-links"><button type="button" class="link-btn" id="codeAgain" disabled>${t("Отправить ещё раз")}</button>
              <button type="button" class="link-btn" id="codeOut">${t("Выйти")}</button></div>
            <div class="login-foot">${I.lock}<span>${t("Письма нет? Посмотрите в папке «Спам». Код никому не говорите.")}</span></div>
          </${FORM}>
        </div></section></div>`;
    const inp = $("#codeIn"), err = $("#codeError"), btn = $("#codeBtn"), again = $("#codeAgain");
    const show = (m) => { err.textContent = m; err.classList.remove("hidden"); };
    let wait = null;
    const send = async () => {
      again.disabled = true; clearInterval(wait);
      try { await Api.emailCode.send(email); err.classList.add("hidden"); }
      catch (ex) {
        const m = String(ex.code || "") + " " + String(ex.message || "");
        if (!/rate|seconds|429/i.test(m)) show(/fetch|network/i.test(m) ? t("Нет связи с сервером. Проверьте интернет.") : t("Не получилось отправить письмо. Попробуйте ещё раз через минуту."));
      }
      let n = 60; again.textContent = t("Отправить ещё раз") + " · " + n;
      wait = setInterval(() => { n--; if (!again.isConnected) { clearInterval(wait); return; } if (n <= 0) { clearInterval(wait); again.disabled = false; again.textContent = t("Отправить ещё раз"); } else again.textContent = t("Отправить ещё раз") + " · " + n; }, 1000);
    };
    again.onclick = send;
    $("#codeOut").onclick = async () => { clearInterval(wait); await Api.signOut(); renderLogin(); };
    setTimeout(() => inp.focus(), 200);
    send();
    const go = async () => {
      if (btn.disabled) return;
      const code = inp.value.replace(/\D/g, "");
      if (code.length < 6) { show(t("Введите цифры из письма.")); return; }
      btn.disabled = true; btn.textContent = t("Входим…"); err.classList.add("hidden");
      try {
        await Api.emailCode.verify(email, code);
        try { const r = await Api.rpc("security_device_trust", { p: {} }); if (r && r.device) Api.device.set(r.device); } catch (_) {}
        clearInterval(wait); boot();
      } catch (ex) {
        const m = String(ex.code || "") + " " + String(ex.message || "");
        show(/expired|invalid|otp|token/i.test(m) ? t("Код не подошёл или устарел. Нажмите «Отправить ещё раз».") : /fetch|network/i.test(m) ? t("Нет связи с сервером. Проверьте интернет.") : t("Не получилось войти. Попробуйте ещё раз."));
        inp.value = ""; inp.focus(); btn.disabled = false; btn.textContent = t("Войти");
      }
    };
    inp.oninput = () => { if (inp.value.replace(/\D/g, "").length === 6) go(); };
    onSend($("#codeForm"), btn, go);
  }

  function registerForm() {
    return `<${FORM} id="regForm" class="login-box" novalidate>
      <h2>${t("Заявка на доступ")}</h2>
      <p class="lead">${t("Владелец проверит заявку и откроет нужные разделы.")}</p>
      <div class="form-error hidden" id="regError"></div>
      ${googleAuthForm(true)}
      <div class="field"><label for="rName">${t("Имя и фамилия")}</label>
        <input class="input" id="rName" type="text" autocomplete="name" maxlength="120" required></div>
      <div class="field"><label for="rEmail">${t("Почта")}</label>
        <input class="input" id="rEmail" type="email" autocomplete="email" inputmode="email" autocapitalize="off" spellcheck="false" required></div>
      <div class="field"><label for="rPhone">${t("Телефон")} <span class="opt">${t("необязательно")}</span></label>
        <input class="input" id="rPhone" type="tel" autocomplete="tel" inputmode="tel" maxlength="40"></div>
      <div class="field"><label for="rPw1">${t("Придумайте пароль")}</label>
        <div class="pw-wrap">${pwField("rPw1", "new-password")}${eyeBtn("rPw1")}</div></div>
      <ul class="pw-rules"><li data-rule="len">${t("Не короче 6 символов")}</li><li data-rule="mix">${t("Есть буквы и цифры")}</li></ul>
      <button class="btn btn-primary" id="regBtn" type="submit">${t("Отправить заявку")}</button>
      <div class="login-foot">${I.lock}<span>${t("Пароль вводится только здесь. Никому его не отправляйте.")}</span></div>
    </${FORM}>`;
  }
  function wireRegister() {
    wireGoogleAuth("#googleRegisterBtn", "#regError");
    const p1 = $("#rPw1"), err = $("#regError"), btn = $("#regBtn");
    const check = () => {
      const ok = pwState(p1.value, p1.value);
      $$(".pw-rules li").forEach((li) => li.classList.toggle("ok", ok[li.dataset.rule]));
      return ok.len && ok.mix;
    };
    p1.oninput = check;
    const fail = (t) => { err.textContent = t; err.classList.remove("hidden"); err.scrollIntoView({ block: "center", behavior: "smooth" }); };
    onSend($("#regForm"), btn, async () => {
      err.classList.add("hidden");
      const name = $("#rName").value.trim(), email = $("#rEmail").value.trim(), phone = $("#rPhone").value.trim();
      if (!name) return fail(t("Напишите имя и фамилию."));
      if (!/^\S+@\S+\.\S+$/.test(email)) return fail(t("Проверьте почту."));
      if (!check()) return fail(t("В пароле нужны буквы и цифры, не меньше 6 символов."));
      btn.disabled = true; btn.textContent = t("Отправляем…");
      try {
        const r = await Api.signUp(email, p1.value, { full_name: name, phone, lang: L.lang });
        p1.value = "";
        history.replaceState(null, "", location.pathname + location.search);
        if (r.session) { boot(); return; }
        renderCheckMail(email);
      } catch (ex) {
        const c = String(ex.code || "") + " " + String(ex.message || "");
        fail(/already|exists|registered/i.test(c) ? t("Эта почта уже зарегистрирована. Откройте «Вход».")
          : /weak|pwned|leaked/i.test(c) ? t("Пароль слишком простой. Придумайте посложнее.")
          : /rate|limit|429/i.test(c) ? t("Сейчас слишком много заявок. Попробуйте через час.")
          : /disabled|not allowed/i.test(c) ? t("Регистрация сейчас закрыта. Обратитесь к владельцу.")
          : /fetch|network/i.test(c) ? t("Нет связи с сервером. Проверьте интернет.")
          : t("Не получилось отправить заявку. Попробуйте ещё раз."));
        btn.disabled = false; btn.textContent = t("Отправить заявку");
      }
    });
  }

  function statusScreen({ icon, title, text, art, extra = "" }) {
    root.innerHTML = `
      <div class="login"><section class="login-art">
        <div class="brand"><div class="logo-mark">${I.logo}</div><div class="brand-name">${t("Адонай")}</div></div>
        <div><h1>${esc(art[0])}</h1><p>${esc(art[1])}</p></div><div></div></section>
        <section class="login-form-wrap"><div class="lang-row">${langSwitch()}</div><div class="login-card fade-in">
          <div class="empty"><div class="big">${I[icon]}</div><h3>${esc(title)}</h3><p>${text}</p></div>
          ${extra}
          <button class="btn btn-primary" id="reload">${t("Проверить ещё раз")}</button>
          <div class="login-foot"><button class="link-btn" id="out">${I.logout} ${t("Выйти")}</button></div>
        </div></section></div>`;
    $("#reload").onclick = () => location.reload();
    $("#out").onclick = async () => { await Api.signOut(); renderLogin(); };
  }
  /* ---------------- «Забыл пароль» and «Новый пароль» ---------------- */
  // The page around a login card, with its own heading on the left.
  const authPage = (h, p, inner) => {
    root.innerHTML = `<div class="login"><section class="login-art">
      <div class="brand"><div class="logo-mark">${I.logo}</div><div class="brand-name">${t("Адонай")}</div></div>
      <div><h1>${h}</h1><p>${p}</p></div><div></div></section>
      <section class="login-form-wrap"><div class="lang-row">${langSwitch()}</div><div class="login-card fade-in">${inner}</div></section></div>`;
  };
  const newPwFields = () => `
    <div class="field"><label for="np1">${t("Новый пароль")}</label><div class="pw-wrap">${pwField("np1", "new-password")}${eyeBtn("np1")}</div></div>
    <div class="field"><label for="np2">${t("Повторите пароль")}</label><div class="pw-wrap">${pwField("np2", "new-password")}${eyeBtn("np2")}</div></div>
    <ul class="pw-rules"><li data-rule="len">${t("Не короче 6 символов")}</li><li data-rule="mix">${t("Есть буквы и цифры")}</li><li data-rule="same">${t("Оба поля совпадают")}</li></ul>
    <div class="form-error pw-msg hidden" id="npErr" role="alert"></div>
    <button class="btn btn-primary" id="npSave" type="submit">${t("Сохранить пароль")}</button>`;
  // Checks the two boxes as they are typed; save(password) does the rest and throws a text to show.
  function wireNewPw(box, save) {
    const p1 = $("#np1"), p2 = $("#np2"), err = $("#npErr"), btn = $("#npSave");
    const w = pwWatch(box, p1, p2, err);
    wireEyes(box);
    setTimeout(() => p1.focus(), 300);
    onSend(box, btn, async () => {
      if (!w.check()) return;
      w.say("");
      btn.disabled = true; btn.textContent = t("Сохраняем…");
      try { await save(p1.value); }
      catch (ex) { w.say(String(ex && ex.message || t("Не получилось сменить пароль. Попробуйте ещё раз."))); btn.disabled = false; btn.textContent = t("Сохранить пароль"); }
    });
  }
  const pwErrText = (c) => /same_password|different from the old/i.test(c) ? t("Новый пароль совпадает со старым. Придумайте другой.")
    : /weak|pwned|leaked/i.test(c) ? t("Пароль слишком простой. Придумайте посложнее.")
    : /fetch|network/i.test(c) ? t("Нет связи с сервером. Проверьте интернет.") : t("Не получилось сменить пароль. Попробуйте ещё раз.");
  // After the link in the reset email («Забыли пароль?»).
  function renderNewPassword() {
    authPage(t("Новый пароль"), t("Придумайте новый пароль для входа."), `<${FORM} id="npBox" class="login-box" novalidate><h2>${t("Новый пароль")}</h2>
      <p class="lead">${plainEmail((Api.user && Api.user.email) || "")}</p>${newPwFields()}</${FORM}>`);
    wireNewPw($("#npBox"), async (pw) => {
      try { await Api.updatePassword(pw); } catch (ex) { throw new Error(pwErrText(String(ex.code || "") + " " + String(ex.message || ""))); }
      await Api.rpc("app_log_auth", { p_kind: "password" }).catch(() => {});
      Api.doneRecovery();
      toast(t("Пароль изменён"));
      boot();
    });
  }
  // v103 (Оля, Dec 20: «Да, делай»): «Забыли пароль?» sends the reset email to the person; no approval by the owner.
  // The link in the email opens renderNewPassword() above. A request kept in this browser by the old way is dropped.
  const RKEY = "adonai.reset";
  let forgotTimer = null;
  function stopForgot() { clearInterval(forgotTimer); forgotTimer = null; }
  try { localStorage.removeItem(RKEY); } catch (_) {}
  function renderForgot(prefill) {
    stopForgot();
    authPage(t("Забыли пароль?"), t("Пришлём письмо со ссылкой. По ней вы сами зададите новый пароль."), `
      <${FORM} id="fgBox" class="login-box" novalidate><h2>${t("Забыли пароль?")}</h2>
      <p class="lead">${t("Введите почту, с которой входите.")}</p>
      <div class="form-error hidden" id="fgErr"></div>
      <div class="field"><label for="fgEmail">${t("Почта")}</label><input class="input" id="fgEmail" type="email" autocomplete="username" autocapitalize="off" spellcheck="false" inputmode="email" required></div>
      <button class="btn btn-primary" id="fgSend" type="submit">${t("Прислать письмо")}</button>
      <button type="button" class="link-btn" id="fgBack">${t("Ко входу")}</button></${FORM}>`);
    $("#fgBack").onclick = () => renderLogin();
    if (prefill) $("#fgEmail").value = prefill;
    setTimeout(() => $("#fgEmail") && $("#fgEmail").focus(), 300);
    onSend($("#fgBox"), $("#fgSend"), async () => {
      const email = $("#fgEmail").value.trim(), err = $("#fgErr"), btn = $("#fgSend");
      err.classList.add("hidden");
      if (!/^\S+@\S+\.\S+$/.test(email)) { err.textContent = t("Проверьте почту."); err.classList.remove("hidden"); return; }
      btn.disabled = true; btn.textContent = t("Отправляем…");
      const d = await Api.publicFn("pw-reset", { action: "request", email, device: `${MOBILE ? "mobile" : "desktop"} · ${(navigator.userAgent || "").slice(0, 160)}` }).catch(() => ({ error: "network" }));
      if (!d.ok) { err.textContent = d.error === "network" ? t("Нет связи с сервером. Проверьте интернет.") : t("Не получилось отправить письмо. Попробуйте ещё раз."); err.classList.remove("hidden"); btn.disabled = false; btn.textContent = t("Прислать письмо"); return; }
      renderForgotSent(email);
    });
  }
  // The same answer for any address, so nobody learns which addresses are on the site.
  function renderForgotSent(email) {
    stopForgot();
    authPage(t("Письмо отправлено"), t("Откройте почту и нажмите кнопку в письме."), `
      <div class="empty fg-wait"><div class="big">${I.check}</div><h3>${t("Проверьте почту")}</h3>
      <p>${t("Если {email} есть на сайте, туда придёт письмо «Смена пароля в Адонае». Нажмите в нём кнопку и придумайте новый пароль.", { email: "<b>" + plainEmail(email) + "</b>" })}</p>
      <p class="muted">${t("Письма нет через пару минут? Загляните в «Спам». Ссылка работает один раз.")}</p></div>
      <button class="btn btn-primary" id="fgBack">${t("Ко входу")}</button>
      <button type="button" class="link-btn" id="fgAgain" disabled>${t("Отправить ещё раз")} <span class="num" id="fgLeft">60</span></button>`);
    $("#fgBack").onclick = () => renderLogin();
    const again = $("#fgAgain"), left = $("#fgLeft");
    let n = 60;
    forgotTimer = setInterval(() => {
      n -= 1;
      if (n > 0) { left.textContent = n; return; }
      stopForgot(); left.remove(); again.disabled = false;
    }, 1000);
    again.onclick = () => renderForgot(email);
  }
  function renderCheckMail(email) {
    root.innerHTML = `
      <div class="login"><section class="login-art">
        <div class="brand"><div class="logo-mark">${I.logo}</div><div class="brand-name">${t("Адонай")}</div></div>
        <div><h1>${t("Заявка создана")}</h1><p>${t("Осталось подтвердить почту.")}</p></div><div></div></section>
        <section class="login-form-wrap"><div class="lang-row">${langSwitch()}</div><div class="login-card fade-in">
          <div class="empty"><div class="big">${I.check}</div><h3>${t("Проверьте почту")}</h3>
          <p>${t("На {email} придёт письмо. Нажмите в нём ссылку, потом войдите на сайт.", { email: "<b>" + plainEmail(email) + "</b>" })}</p></div>
          <button class="btn btn-primary" id="toLogin">${t("Ко входу")}</button>
        </div></section></div>`;
    $("#toLogin").onclick = () => renderLogin();
  }
  async function renderWaiting() {
    const email = (Api.user && Api.user.email) || "";
    let me = null;
    try { const { data } = await Api.select("app_users", [["select", "status,requested_sections,full_name"], ["user_id", "eq." + Api.user.id]]); me = data[0] || null; } catch (_) { /* show generic */ }
    const st = me ? me.status : "pending";
    const who = `<b>${esc((me && me.full_name) || "")}</b>${me && me.full_name ? ", " : ""}${plainEmail(email)}`;
    if (st === "rejected") return statusScreen({ icon: "x", title: t("Заявка отклонена"), text: `${who}. ${t("Если это ошибка, свяжитесь с владельцем.")}`, art: [t("Доступ не открыт"), t("Владелец отклонил заявку.")] });
    if (st === "disabled") return statusScreen({ icon: "lock", title: t("Доступ отключён"), text: `${who}. ${t("Владелец отключил этот вход. Если это ошибка, свяжитесь с ним.")}`, art: [t("Доступ отключён"), t("Данные сейчас недоступны.")] });
    const asked = permList(me && me.requested_sections).join(", ");
    statusScreen({
      icon: "clock", title: t("Заявка на рассмотрении"),
      text: `${who}. ${t("Владелец увидит заявку и откроет доступ. После этого нажмите «Проверить ещё раз».")}`,
      art: [t("Почти готово"), t("Заявка отправлена владельцу.")],
      extra: asked ? `<div class="hint wait-role">${I.layers} ${t("Запрошены разделы:")} <b>${esc(asked)}</b></div>` : ""
    });
  }



  /* ---------------- when statements were last loaded ---------------- */
  async function lastSync() {
    let at = null;
    try { at = await Api.rpc("app_last_sync"); } catch (_) { return; }
    if (!at) return;
    const d = new Date(at), today = new Date().toLocaleDateString("en-CA", { timeZone: KYIV }) === d.toLocaleDateString("en-CA", { timeZone: KYIV });
    const hm = d.toLocaleTimeString(L.locale, { hour: "2-digit", minute: "2-digit", timeZone: KYIV });
    const txt = t("Обновлено: {when}", { when: today ? hm : d.toLocaleDateString(L.locale, { day: "numeric", month: "short", timeZone: KYIV }) + ", " + hm });
    $$("[data-upd]").forEach((el) => { el.textContent = txt; el.title = t("Днём выписки загружаются сами каждые 15 минут, ночью один раз"); });
  }
  /* ---------------- the site's name, each person's own ---------------- */
  const siteName = () => state.title || t("Адонай");
  const nameBox = () => `<div class="site-name"><button type="button" class="brand-name" data-act="rename" title="${t("Переименовать")}">${esc(siteName())}</button><button type="button" class="name-pen" data-act="rename" aria-label="${t("Переименовать")}" title="${t("Переименовать")}">${I.pen}</button></div>`;
  function setTabTitle() { document.title = state.title ? state.title : t("Адонай") + " — " + t("учёт"); }
  function editName(box) {
    if (!box || box.querySelector("[data-name-in]")) return;
    box.innerHTML = `<input class="name-in" data-name-in maxlength="40" value="${esc(state.title)}" placeholder="${esc(t("Адонай"))}" aria-label="${t("Название сайта")}">`;
    const i = box.firstChild; i.focus(); i.select();
  }
  function onNameKey(e) {
    if (!e.target.matches("[data-name-in]")) return;
    if (e.key === "Enter") { e.preventDefault(); e.target.blur(); }
    if (e.key === "Escape") { e.preventDefault(); e.target.dataset.cancel = "1"; e.target.blur(); }
  }
  async function saveName(i) {
    if (i.dataset.done) return; i.dataset.done = "1";
    const v = [...i.value.replace(/[\u0000-\u001f\u007f]/g, "").trim()].slice(0, 40).join("");
    const before = state.title;
    if (!i.dataset.cancel && v !== before) {
      state.title = v;
      try { const r = await Api.rpc("app_set_title", { p: v }); state.title = typeof r === "string" ? r : ""; }
      catch (_) { state.title = before; toast(t("Не удалось сохранить название")); }
    }
    $$(".site-name").forEach((b) => { b.outerHTML = nameBox(); });
    setTabTitle();
  }
  /* ---------------- AI helper: answers about the site's data, changes nothing ---------------- */
  const aiErr = (code) => ({
    privacy_hold: aiPause(),
    no_key: t("ИИ ещё не подключён."),
    no_balance: t("На счёте Anthropic закончились деньги. Пополните его в console.anthropic.com."),
    bad_key: t("Ключ ИИ не подходит."),
    busy: t("Donai сейчас занят. Попробуйте через минуту."),
    refused: t("Donai не стал отвечать на этот вопрос."),
    net: t("Нет связи с сервером. Проверьте интернет."),
    not_allowed: t("Нет доступа к этому разделу."),
    file_size: t("Файл слишком большой, ИИ читает до 5 МБ."),
    file_type: t("Этот файл ИИ не читает. Нужен PDF или фото."),
    unreadable: t("ИИ не смог прочитать счёт."),
    no_pics: t("Снимок не дошёл до помощника. Попробуйте ещё раз.")
  })[code] || t("Donai не смог ответить. Попробуйте ещё раз.");
  // Куда уходят голос и снимок: то же место, где написано про внешний ИИ
  const aiInp = () => t("Снимки к вопросу уходят туда же, на сайте они не хранятся. Голос в текст переводит браузер: Chrome через Google, Safari через Apple.");
  const speechLang = () => ({ uk: "uk-UA", en: "en-US" })[L.lang] || "ru-RU";
  async function aiCall(body) {
    try { return (await Api.fn("ai", body)) || { error: "failed" }; } catch (_) { return { error: "net" }; }
  }
  // Said wherever someone can ask the assistant: the question and the data for the answer go to an outside AI.
  const aiExt = () => L.lang === "uk" ? "Питання й потрібні для відповіді дані йдуть у зовнішній ШІ (Claude, компанія Anthropic). Паролі й токени банку він не бачить." : L.lang === "en" ? "Questions and the data needed for the answer go to an outside AI (Claude by Anthropic). It never sees passwords or bank tokens." : "Вопросы и нужные для ответа данные уходят во внешний ИИ (Claude, компания Anthropic). Пароли и токены банка он не видит.";
  const aiPause = () => L.lang === "uk" ? "Для захисту даних ШІ тимчасово вимкнено. Ви можете залишити зауваження." : L.lang === "en" ? "AI is paused to protect your data. You can still leave feedback." : "Для защиты данных ИИ временно отключён. Вы можете оставить замечание.";
  const Ai = (() => {
    const KEY = "adonai.ai.chat", SPK = "adonai.ai.voice";
    let msgs = [], busy = false, big = false, fb = null, about = null;
    const seen = new WeakMap(); // снимки к вопросам живут только в этой вкладке
    const mq = (q) => !!(window.matchMedia && window.matchMedia(q).matches);
    const phone = () => mq("(max-width: 640px)");
    const touch = () => mq("(pointer: coarse)");
    // The conversation stays on this device for this person, also after the page is closed.
    let owner = null, live = null;
    const keyFor = () => KEY + "." + ((Api.user && Api.user.id) || "anon");
    function load() {
      const k = keyFor(); if (owner === k) return; owner = k;
      try { msgs = JSON.parse(localStorage.getItem(k) || "[]").filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.text === "string").slice(-40); } catch (_) { msgs = []; }
      pull(msgs);
    }
    // Память на сервере (assets/donai-mem.js): разговор берём оттуда, из этого браузера стираем
    const memo = window.adonaiDonaiMem ? window.adonaiDonaiMem({ Api, esc, I, lang: () => L.lang, toast }) : null;
    let pulled = 0;
    async function pull(local) {
      if (!memo) return; const my = ++pulled, k = keyFor(), was = msgs, n = was.length, r = await memo.pull(local && local.slice());
      if (!r || my !== pulled || owner !== k || msgs !== was) return;
      r.msgs.forEach((m) => { const o = m.pics && was.find((w) => w.text === m.text && seen.get(w)); if (o) seen.set(m, seen.get(o)); });
      msgs = r.msgs.concat(was.slice(n)); store(); draw();   // вопрос, заданный, пока память грузилась, остаётся последним
    }
    const store = () => { try { if (memo && memo.on()) { localStorage.removeItem(owner || keyFor()); return; } localStorage.setItem(owner || keyFor(), JSON.stringify(msgs.slice(-40))); } catch (_) {} };
    const externalAiEnabled = true; // paused 16.12 «для защиты данных», switched back on 20.12 (Оля: «Да, включаем»)
    const canSay = false;
    let speak = false; // reading answers aloud was taken out (Dec 12): she found it confusing
    const fmt = (s) => esc(s).replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br>");
    const box = () => $("#aiBox");
    // Расход на ИИ (assets/ai-cost.js): цена под ответом и строка расхода. Каждому свои обращения, владельцу все
    const costs = window.adonaiAiCost ? window.adonaiAiCost({ Api, esc, lang: () => L.lang }) : null;
    // Donai (assets/donai.js): где что находится. Меню, готовность и права берутся с сайта в момент вопроса и ещё раз при показе кнопки
    const nav = () => ({ lang: L.lang, today: isoToday(), sections: allSections, see: (id) => canSee(state.role, id), area: (c) => c === "home.costs" ? (state.role === "owner" || !!state.director) && accView("acc.reports") : c.endsWith("!") ? accEdit(c.slice(0, -1)) || !!state.director : accView(c), onPage: (w) => !!pageAt && pageAt.has(w) });
    // где человек сейчас: раздел, вкладка, открытое окно, кнопки (assets/donai-page.js); уходит вместе с вопросом
    const pageAt = window.adonaiDonaiPage ? window.adonaiDonaiPage({ route: () => state.route, name: () => here().name, rec: () => drawerRec }) : null;
    const screenOf = () => { try { return { screen: pageAt ? pageAt.look() : null, menu: window.Donai ? Donai.fresh(nav()) : [] }; } catch (_) { return {}; } };
    // «Итог дня» (assets/workday-help.js): текст уже в полях формы; кнопка ведёт к ней, если её не видно
    const wdH = window.adonaiWorkdayHelp;
    const wdBtn = (m) => wdH && m.wd && m === [...msgs].reverse().find((x) => x.wd) && (phone() || !wdH.isOpen(m.wd)) ? `<div class="ai-go"><button type="button" class="btn" data-wdh-go="${esc(m.wd)}">${I.open}<span>${t("Открыть «Мой день»")}</span></button></div>` : "";
    const goBtns = (m) => wdBtn(m) + slBtn(m) + goList(m);
    const slBtn = (m) => window.adonaiStaffLink && m.sl && m === [...msgs].reverse().find((x) => x.sl) ? `<div class="ai-go"><button type="button" class="btn" data-ai-sl>${I.open}<span>${t("Проверить и привязать")}</span></button></div>` : "";
    const goList = (m) => { if (!window.Donai || !Array.isArray(m.go)) return ""; const c = nav(); Donai.fresh(c); const L1 = m.go.filter((g) => !(m.wd && g && g.id === "cabinet.myday")).map((g) => [g, Donai.find(g && g.id)]).filter(([, x]) => x && Donai.open(x, c));
      return L1.length ? `<div class="ai-go">${L1.map(([g, x]) => `<button type="button" class="btn" data-go="${esc(JSON.stringify({ id: x.id, from: g.from, to: g.to }))}">${I.open}<span>${m.go.length > 1 ? esc(Donai.title(x, c)) : t("Открыть")}</span></button>`).join("")}</div>` : ""; };
    function draw() {
      const log = $("#aiLog"); if (!log) return;
      const f = $("#aiForm"); if (f) f.classList.toggle("hidden", !!fb);
      if (fb) $("#aiPics").classList.add("hidden"); else pics.paint();
      drawAbout();
      const fbBtn = $('[data-ai="fb"]'); if (fbBtn) fbBtn.classList.toggle("on", !!fb);
      const mb = $('[data-ai="memo"]'); if (mb) mb.classList.toggle("on", !!(memo && memo.shown()));
      if (memo && memo.shown() && !fb) { if (f) f.classList.add("hidden"); log.innerHTML = memo.html(); const i = $("[data-dm-f] input", log); if (i && !touch() && i.value) i.focus(); return; }
      if (fb) { drawFb(log); return; }
      const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
      const think = (st) => `<span class="ai-think"><i></i><i></i><i></i>${st ? `<em>${esc(st)}</em>` : ""}</span>`;
      const typing = busy ? (live && live.text ? `<div class="ai-msg ai-live">${fmt(live.text)}${live.st ? `<div>${think(live.st)}</div>` : ""}</div>`
        : `<div class="ai-msg typing">${think(live && live.st ? live.st : t("Думаю…"))}</div>`) : "";
      log.innerHTML = `<div class="ai-intro ai-ext">${esc(aiExt())} ${esc(aiInp())}</div>` + (msgs.length || busy ? msgs.map((m, idx) => `<div class="ai-msg ${m.role === "user" ? "me" : m.err || m.hid ? "err" : ""}">${m.about ? `<small class="ai-re">${esc(m.about)}</small>` : ""}${m.pics ? seen.get(m) ? `<span class="ai-pics-in">${seen.get(m).map((p) => `<img src="${p.url}" alt="">`).join("")}</span>` : `<small class="ai-re">${esc(t("Снимков: {n}", { n: m.pics }))}</small>` : ""}${fmt(m.text)}${costs ? costs.price(m) : ""}<button type="button" class="msg-actions-btn" data-ai="msg-actions" data-msg-index="${idx}" title="${esc(L.lang === "uk" ? "Дії з повідомленням" : L.lang === "en" ? "Message actions" : "Действия с сообщением")}" aria-label="${esc(L.lang === "uk" ? "Дії з повідомленням" : L.lang === "en" ? "Message actions" : "Действия с сообщением")}">···</button></div>${goBtns(m)}`).join("") + typing
        : about ? "" : `<div class="ai-intro">${t("Спрашивайте про деньги, операции, заявки и кассы: отвечу цифрами. Попросите график, и я поставлю его на главную. Ничего не плачу и не отправляю.")}</div>
           <div class="ai-hints">${[t("Где акты сверки?"), t("Сколько денег на счетах?"), t("Топ-10 получателей платежей за месяц"), t("Приход по каждому ФОП по неделям за 3 месяца"), t("Расходы по контрагентам за прошлый месяц, круговая"), t("Заявки на согласовании")].map((h) => `<button type="button" class="chip" data-ai-hint>${esc(h)}</button>`).join("")}</div>
`);
      if (stick || !busy) log.scrollTop = log.scrollHeight;
    }
    // «Спросить у ИИ» о записи: о чём речь, видно над полем; × убирает. Уходит вместе со следующим вопросом (assets/ai-ask.js).
    function drawAbout() {
      const el = $("#aiAbout"); if (!el) return;
      el.classList.toggle("hidden", !about || !!fb); if (!about) { el.innerHTML = ""; return; }
      el.innerHTML = `<div class="ai-ab"><span>${esc(about.kind)}</span><b title="${esc(about.name)}">${esc(about.name)}</b><button type="button" data-ai="noabout" aria-label="${esc(t("Убрать"))}">${I.x}</button></div>
        ${about.cell ? `<div class="ai-ab-c">${esc(about.cell)}</div>` : ""}
        <div class="ai-hints">${about.hints.map((h) => `<button type="button" class="chip" data-ai-hint>${esc(h)}</button>`).join("")}</div>`;
    }
    function ask4(rec4) { open(); if (fb) { fb = null; } about = rec4; status(""); draw(); const i = $("#aiIn"); if (i) i.focus({ preventScroll: true }); }
    // The field grows with the text, up to about a third of the screen.
    function sizeIn() {
      const i = $("#aiIn"); if (!i) return;
      i.style.height = "auto";
      const max = Math.max(96, Math.round((window.visualViewport ? visualViewport.height : window.innerHeight) * 0.32));
      i.style.height = Math.min(max, i.scrollHeight + 2) + "px";
      i.style.overflowY = i.scrollHeight + 2 > max ? "auto" : "hidden";
    }
    function open() {
      if (owner === keyFor() && memo && memo.on() && !box()) pull(null); else load();   // на другом устройстве разговор мог продолжиться
      if (box()) { $("#aiIn").focus(); return; }
      const el = document.createElement("section");
      el.id = "aiBox"; el.className = "ai"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "Donai");
      el.innerHTML = `<div class="ai-grab" data-ai="grow" aria-hidden="true"></div><div class="ai-head">${I.sparkle}<b>Donai</b>
        <button type="button" class="chip ai-fb" data-ai="fb" title="${t("Сообщить о проблеме или идее")}">${I.pen}<span>${t("Замечание")}</span></button>
        ${memo ? `<button type="button" class="icon-btn" data-ai="memo" title="${esc(memo.title())}" aria-label="${esc(memo.title())}">${I.note}</button>` : ""}
        <button type="button" class="icon-btn" data-ai="clear" title="${t("Новый разговор")}" aria-label="${t("Новый разговор")}">${I.plus}</button>
        <button type="button" class="icon-btn ai-grow" data-ai="grow" title="${t("Развернуть")}" aria-label="${t("Развернуть")}">${I.chevron || "↕"}</button>
        <button type="button" class="icon-btn" data-ai="close" aria-label="${t("Закрыть")}">${I.x}</button></div>
        <div class="ai-log" id="aiLog" aria-live="polite"></div>
        <div class="ai-about hidden" id="aiAbout"></div>${costs ? costs.html : ""}
        <div class="ai-st hidden" id="aiSt" role="status"></div>
        <div class="ai-mic hidden" id="aiMic"></div>
        <div class="ai-pics hidden" id="aiPics"></div>
        <form class="ai-form" id="aiForm"><button type="button" class="icon-btn ai-tool" data-ai="pic" title="${esc(t("Фото, файл или скриншот ({k})", { k: pasteKeys() }))}" aria-label="${esc(t("Прикрепить снимок"))}">${I.clip}</button><textarea class="input" id="aiIn" rows="2" maxlength="3500" enterkeyhint="send" placeholder="${esc(t("Спросите или попросите график…"))}" aria-label="${esc(t("Вопрос"))}"></textarea>
          <button type="button" class="icon-btn ai-tool" data-ai="mic" aria-pressed="false" title="${esc(t("Сказать голосом"))}" aria-label="${esc(t("Сказать голосом"))}">${I.mic}</button>
          <button type="submit" class="icon-btn ai-send" aria-label="${t("Отправить")}">${I.send}</button></form>`;
      document.body.appendChild(el);
      document.body.classList.add("ai-open");
      el.addEventListener("click", onClick); if (memo) el.addEventListener("submit", memo.submit);
      document.addEventListener("paste", onPaste); pics.wire(el);
      // Swipe the top edge: up opens it taller, down makes it smaller or closes it.
      let y0 = null;
      const head = $(".ai-head", el), grab = $(".ai-grab", el);
      [head, grab].forEach((h) => {
        h.addEventListener("touchstart", (e) => { y0 = e.touches[0].clientY; }, { passive: true });
        h.addEventListener("touchend", (e) => {
          if (y0 === null) return; const dy = e.changedTouches[0].clientY - y0; y0 = null;
          if (dy < -30) grow(true); else if (dy > 40) { if (big) grow(false); else close(); }
        }, { passive: true });
      });
      if (window.visualViewport) { visualViewport.addEventListener("resize", fit); visualViewport.addEventListener("scroll", fit); }
      fit();
      $("#aiForm").onsubmit = (e) => { e.preventDefault(); send(); };
      $("#aiIn").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
      $("#aiIn").addEventListener("input", () => { voice.drop(); sizeIn(); }); // правит руками: микрофон выключаем
      draw(); sizeIn(); if (costs) costs.load();
      // The field is ready to type in at once, on a phone too (the panel keeps above the keyboard).
      const fi = $("#aiIn"); if (fi) { try { fi.focus({ preventScroll: true }); } catch (_) { fi.focus(); } }
    }
    function grow(on) {
      const b = box(); if (!b) return;
      big = on === undefined ? !big : on;
      b.classList.toggle("big", big);
      const g = $(".ai-grow", b); if (g) { g.title = big ? t("Свернуть") : t("Развернуть"); g.setAttribute("aria-label", g.title); }
      fit();
    }
    // iPhone: keep the panel above the keyboard.
    function fit() {
      const b = box(); if (!b) return;
      const vv = window.visualViewport;
      if (!vv || !phone()) { b.style.bottom = ""; b.style.maxHeight = ""; return; }
      const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      b.style.bottom = kb + "px"; b.style.maxHeight = Math.max(200, vv.height - 12) + "px";
    }
    function status(text, warn) {
      const el = $("#aiSt"); if (!el) return;
      el.textContent = text || ""; el.classList.toggle("hidden", !text); el.classList.toggle("warn", !!warn);
    }
    // No speech service, or it failed: the keyboard's own microphone still works.
    function typeInstead(text) {
      status(text + " " + (touch() ? t("Нажмите на поле вопроса, потом микрофон на клавиатуре, и говорите.") : fb ? t("Напишите текст.") : t("Напишите вопрос.")), true);
      const i = input(); if (i) i.focus();
    }
    const input = () => fb ? $("#fbText") : $("#aiIn");
    // Скриншот из буфера попадает туда, где человек пишет: в вопрос, а при открытом замечании в замечание.
    function onPaste(e) {
      const b = box(), el = e.target; if (!b || (!b.contains(el) && el.closest && el.closest("input, textarea, [contenteditable]"))) return;
      const f = pastedImage(e); if (!f) return;
      if (fb) addPhoto(Promise.resolve(f)); else pics.add([f]);
    }
    const voice = window.adonaiAiVoice({ t, $, esc, lang: () => L.lang, touch, field: () => $("#aiIn"), grew: sizeIn, note: status, fallback: typeInstead });
    const pics = window.adonaiAiPics({ t, $, esc, I, shrink, b64: (x) => b64(x), note: status });
    /* Feedback from testers: text or voice, a photo or a screenshot; the site adds who, where and when. */
    const here = () => { const id = state.route || ""; const s = allSections.find((x) => x.id === id); return { section: id, name: s ? s.name : "" }; };
    function openFb() {
      fb = { text: "", photo: null, preview: "", busy: false };
      draw();
      if (!touch()) setTimeout(() => { const i = $("#fbText"); if (i) i.focus(); }, 50);
    }
    function drawFb(log) {
      const keep = $("#fbText"); if (keep) fb.text = keep.value;
      const h = here();
      log.innerHTML = `<div class="fb-form">
        <div class="fb-tip">${t("Опишите проблему или идею. Сайт сам запомнит, кто, когда и на какой странице.")}${h.name ? ` <b>${esc(h.name)}</b>` : ""}</div>
        <textarea class="input" id="fbText" rows="4" maxlength="4000" placeholder="${esc(t("Что не так или что улучшить? Скриншот можно вставить сюда: {k}", { k: pasteKeys() }))}" aria-label="${esc(t("Текст замечания"))}">${esc(fb.text)}</textarea>
        <div class="fb-acts">
          <button type="button" class="chip" data-ai="fbatt" title="${t("Фото, файл или скриншот ({k})", { k: pasteKeys() })}">${I.clip}<span>${t("Прикрепить")}</span></button>
          ${fb.preview ? `<span class="fb-thumb"><img src="${fb.preview}" alt=""><button type="button" data-ai="fbnophoto" aria-label="${t("Убрать фото")}">${I.x}</button></span>` : ""}
        </div>
        <div class="fb-foot"><button type="button" class="btn" data-ai="fbcancel">${t("Отмена")}</button>
          <button type="button" class="btn primary" data-ai="fbsend" ${fb.busy ? "disabled" : ""}>${fb.busy ? t("Отправляю…") : t("Отправить")}</button></div></div>`;
    }
    async function addPhoto(pick) {
      const file = await pick; if (!file || !fb) return;
      if (!/^image\//.test(file.type || "image/")) { status(t("Нужна фотография или картинка"), true); return; }
      try { fb.photo = await shrink(file); fb.preview = "data:image/jpeg;base64," + await b64(fb.photo); }
      catch (_) { status(t("Не получилось прочитать фото"), true); return; }
      status(""); drawFb($("#aiLog"));
    }
    async function sendFb() {
      if (!fb || fb.busy) return;
      const i = $("#fbText"); const text = (i ? i.value : fb.text).trim(); fb.text = text;
      if (!text) { status(t("Напишите, что не так."), true); if (i) i.focus(); return; }
      voice.drop(); fb.busy = true; status(""); drawFb($("#aiLog"));
      let path = null;
      if (fb.photo) {
        path = Api.user.id + "/" + Date.now() + "-" + Math.random().toString(36).slice(2, 8) + ".jpg";
        try { await Api.upload("feedback-files", path, fb.photo); }
        catch (_) { fb.busy = false; drawFb($("#aiLog")); status(t("Фото не загрузилось. Попробуйте ещё раз или уберите фото."), true); return; }
      }
      const h = here();
      let r;
      try {
        r = await Api.rpc("feedback_add", { p: { text, page: location.hash || "#/", section: h.section, lang: L.lang, source: "button",
          device: `${window.innerWidth}×${window.innerHeight} · ${navigator.userAgent}`, screenshot_path: path } });
      } catch (_) { fb.busy = false; drawFb($("#aiLog")); status(t("Не получилось. Попробуйте ещё раз."), true); return; }
      fb = null;
      msgs.push({ role: "assistant", text: t("Замечание {n} записано. Спасибо!", { n: docNo("fb", r && r.doc_no) }) }); store(); if (memo) memo.add([msgs[msgs.length - 1]]);
      draw(); Fb.count();
    }
    function close() {
      const b = box(); if (!b) return;
      voice.drop(); pics.clear(); document.removeEventListener("paste", onPaste);
      if (canSay) speechSynthesis.cancel();
      fb = null; about = null; if (memo) memo.shut();
      if (window.visualViewport) { visualViewport.removeEventListener("resize", fit); visualViewport.removeEventListener("scroll", fit); }
      big = false;
      b.remove(); document.body.classList.remove("ai-open");
    }
    function onClick(e) {
      if (costs && costs.click(e)) return;
      const wg = e.target.closest("[data-wdh-go]");
      if (wg) { if (phone()) close(); if (!wdH.go(wg.dataset.wdhGo)) Donai.go({ id: "cabinet.myday" }); return; }
      if (e.target.closest("[data-ai-sl]")) { const m = [...msgs].reverse().find((x) => x.sl); if (m) { if (phone()) close(); staffLink({ subject: m.sl.subject, to: m.sl.to }); } return; }
      const g = e.target.closest("[data-go]");
      if (g) { let x = null; try { x = JSON.parse(g.dataset.go); } catch (_) {} if (x) { if (phone()) close(); Donai.go(x); } return; }
      if (e.target.closest("[data-dm]")) { if (memo) memo.click(e); return; }
      const h = e.target.closest("[data-ai-hint]");
      if (h) { $("#aiIn").value = h.textContent; send(); return; }
      const lg = e.target.closest("[data-ai-lang]"); if (lg) { voice.setLang(lg.dataset.aiLang); return; }
      const np = e.target.closest("[data-ai-nopic]"); if (np) { pics.drop(Number(np.dataset.aiNopic)); return; }
      const b = e.target.closest("[data-ai]"); if (!b) return;
      const a = b.dataset.ai;
      if (a === "msg-actions") {
        const m = msgs[Number(b.dataset.msgIndex)]; if (!m || owner !== keyFor()) return;
        window.adonaiMessageActions?.({Api, lang:L.lang, toast, text:m.text, source:m.role === "assistant" ? "Donai" : (L.lang === "uk" ? "Моє питання до Donai" : L.lang === "en" ? "My question to Donai" : "Мой вопрос Donai"),reply: (text) => {
          const i = $("#aiIn"); if(!i || owner !== keyFor())return;
          const quoted = "> " + text.replace(/\n/g, "\n> ") + "\n\n" + i.value;
          if(quoted.length > i.maxLength) { toast(L.lang === "uk" ? "Цитата задовга" : L.lang === "en" ? "Quote too long" : "Цитата слишком длинная"); return; }
          i.value=quoted;sizeIn();i.focus();
        }});
        return;
      }
      if (a === "close") close();
      if (a === "grow") grow();
      if (a === "memo") { if (busy) return; voice.drop(); status(""); fb = null; if (memo.shown()) { memo.shut(); draw(); } else memo.open({ draw, reload: async () => { msgs = []; await pull(null); draw(); } }); return; }
      if (a === "clear") { if (busy) return; pulled++; if (memo) { memo.shut(); memo.fresh(); } msgs = []; store(); if (canSay) speechSynthesis.cancel(); draw(); $("#aiIn").focus(); }
      if (a === "speak") {
        speak = !speak; try { localStorage.setItem(SPK, speak ? "1" : "0"); } catch (_) {}
        b.classList.toggle("on", speak); b.setAttribute("aria-pressed", String(speak));
        if (!speak) speechSynthesis.cancel();
      }
      if (a === "mic") voice.toggle();
      if (a === "pic") attachPick(b).then((f) => { if (f) pics.add([f]); });
      if (a === "noabout") { about = null; draw(); $("#aiIn").focus(); }
      if (a === "fb") { voice.drop(); status(""); if (memo) memo.shut(); if (fb) { fb = null; draw(); } else openFb(); }
      if (a === "fbcancel") { voice.drop(); status(""); fb = null; draw(); }
      if (a === "fbatt") addPhoto(attachPick(b));
      if (a === "fbnophoto") { fb.photo = null; fb.preview = ""; drawFb($("#aiLog")); }
      if (a === "fbsend") sendFb();
    }
    async function send() {
      const i = $("#aiIn"); if (!i || busy) return;
      if (pics.busy()) return status(t("Снимок ещё готовится…"));
      const q = i.value.trim() || (pics.count() ? t("Что на снимке?") : ""); if (!q) return;
      if (costs) costs.shut();
      // простой вопрос «где это» — сразу из справочника: без ИИ, без сети и бесплатно; вопрос о записи или со снимком — всегда к ИИ
      const local = window.Donai && !about && !pics.count() ? Donai.answer(q, nav()) : null;
      if (local) { voice.drop(); status(""); i.value = ""; sizeIn(); msgs.push({ role: "user", text: q }, { role: "assistant", text: local.text, go: local.go }); store(); if (memo) memo.add(msgs.slice(-2)); draw(); return; }
      if (!externalAiEnabled) return status(aiPause(), true);
      voice.drop(); status("");
      const shots = pics.take();
      i.value = ""; sizeIn(); msgs.push({ role: "user", text: q, ...(about ? { about: about.kind + " · " + about.name + (about.cell ? " · " + about.cell : ""), lead: about.lead } : {}), ...(shots.length ? { pics: shots.length } : {}) }); if (shots.length) seen.set(msgs[msgs.length - 1], shots); about = null; busy = true; live = { text: "", st: "" }; store(); draw();
      if (memo) await memo.ready();
      // последние снимки разговора уходят снова, чтобы можно было переспросить; не больше четырёх
      let room = 4; const keep = new Map(); const turns = msgs.filter((m) => !m.err).slice(-20);
      [...turns].reverse().forEach((m) => { const l = seen.get(m); if (l && l.length <= room) { keep.set(m, l); room -= l.length; } });
      const hist = turns.map((m) => ({ role: m.role, text: (m.lead ? m.lead + "\n" : "") + (m.pics && !keep.has(m) ? "[К этому вопросу был снимок, сейчас его уже не видно.]\n" : "") + m.text, ...(keep.has(m) ? { images: keep.get(m).map((p) => p.data) } : {}) }));
      const sentPics = 4 - room, me4 = msgs[msgs.length - 1] || {}, askOf = { conv: memo ? memo.conv() : null, text: q, about: me4.about || null, lead: me4.lead || null };
      const h = here(), sc = screenOf();
      let wd = null; const setDay = (x) => { if (!wd && wdH && x) wd = wdH.fill(x); };
      const setCharts = (list) => { if (!Array.isArray(list)) return; state.charts = list; state.chartsDefault = false; if (state.route === "home") Home.render($("#main")); };
      let paint = 0;
      const later = () => { if (!paint) paint = requestAnimationFrame(() => { paint = 0; draw(); }); };
      let r;
      try {
        r = await Api.fnStream("ai", { lang: L.lang, messages: hist, ...(memo && memo.on() ? { ask: askOf } : {}), page: location.hash || "#/", section: h.section, ...sc, device: `${window.innerWidth}×${window.innerHeight} · ${navigator.userAgent}`, ...(wdH && wdH.state() ? { workday: wdH.state() } : {}) }, (ev) => {
          if (ev.t === "delta" && typeof ev.d === "string") { live.text += ev.d; live.st = ""; later(); }
          else if (ev.t === "status") { if (ev.br && live.text && !/\n\n$/.test(live.text)) live.text += "\n\n"; live.st = String(ev.s || ""); later(); }
          else if (ev.t === "charts") setCharts(ev.charts);
          else if (ev.t === "workday") { wd = null; setDay(ev.fill); }
        });
      } catch (_) { r = { error: "net" }; }
      busy = false; live = null; if (costs) costs.after();
      if (sentPics && r && !r.error && r.pics !== sentPics) r = { error: "no_pics" }; // ответ без снимка хуже, чем честная ошибка
      if (shots.length && r && r.error) pics.back(shots);
      if (r && typeof r.text === "string" && r.text.trim()) { setDay(r.workday); if (memo) memo.seen(r.mem); msgs.push({ ...marks(r.text.trim()), ...(wd ? { wd: wd.day } : {}), ...(r.slink ? { sl: r.slink } : {}), ...(typeof r.usd === "number" ? { usd: r.usd, ...(typeof r.uah === "number" ? { uah: r.uah } : {}) } : {}) }); if (speak) say(r.text); if (r.saved_feedback) Fb.count(); setCharts(r.charts); }
      else msgs.push({ role: "assistant", text: aiErr(r && r.error), err: true });
      store(); draw();
    }
    // ИИ ставит в ответ [[пункт справочника]]: превращаем в кнопки, незнакомые и закрытые пункты просто убираем
    function marks(text) { const go = []; const x = text.replace(/\s*\[\[([a-z.]{2,24})\]\]/g, (_, id) => { if (window.Donai && Donai.find(id) && go.length < 3) go.push({ id }); return ""; }).trim(); return go.length ? { role: "assistant", text: x, go } : { role: "assistant", text: x }; }
    function say(text) {
      try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(String(text).replace(/\*\*/g, "")); u.lang = speechLang(); speechSynthesis.speak(u); } catch (_) {}
    }
    // Reads an invoice or a receipt (PDF or photo) and returns the fields of a payment request.
    const b64 = (blob) => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(",")[1] || ""); fr.onerror = rej; fr.readAsDataURL(blob); });
    function shrink(file, side = 1600, q = 0.8) {
      return new Promise((res, rej) => {
        const url = URL.createObjectURL(file), img = new Image();
        img.onload = () => {
          const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
          const c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
          const g = c.getContext("2d"); URL.revokeObjectURL(url);
          if (!g) { rej(new Error("canvas")); return; }
          g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
          c.toBlob((b) => b ? res(b) : rej(new Error("blob")), "image/jpeg", q);
        };
        img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("img")); };
        img.src = url;
      });
    }
    async function readInvoice(file) {
      if (!externalAiEnabled) return {error:"privacy_hold"};
      let blob = file, media = file.type;
      if (/^image\//.test(media)) { try { blob = await shrink(file); media = "image/jpeg"; } catch (_) { return { error: "file_type" }; } }
      else if (media !== "application/pdf") return { error: "file_type" };
      if (blob.size > 5 * 1024 * 1024) return { error: "file_size" };
      let data; try { data = await b64(blob); } catch (_) { return { error: "unreadable" }; }
      return aiCall({ mode: "photo", lang: L.lang, file: { media_type: media, data } });
    }
    // Opens the assistant and sends a ready phrase, e.g. a chart hint from the home page.
    function ask(text) { open(); if (busy || !text) return; about = null; if (fb) { fb = null; draw(); } const i = $("#aiIn"); if (!i) return; i.value = text; send(); }
    // кнопка «Помочь написать» у формы «Мой день»: открыть Donai и сразу спросить
    function start(q) { open(); if (busy) return status(t("Donai ещё отвечает…")); fb = null; about = null; draw(); $("#aiIn").value = q; send(); }
    if (wdH) wdH.wire({ uid: () => Api.user && Api.user.id, ask: externalAiEnabled ? start : null });
    return { open, close, readInvoice, ask, about: ask4, shrink, b64, on: externalAiEnabled, err: aiErr, ext: aiExt };
  })();
  /* ---------------- profile photos: a small round picture per person ---------------- */
  const Photos = (() => {
    let map = {}, loaded = null;
    const inner = (uid, name, txt) => uid && map[uid] ? `<img src="${esc(map[uid])}" alt="">` : esc(txt || initials(name));
    // txt — буквы вместо обычных двух, если фото нет (в чате одна буква).
    const ava = (uid, name, cls, txt) => `<span class="avatar ava ${cls || ""}${uid && map[uid] ? " has-img" : ""}" data-ava="${esc(uid || "")}" data-ava-name="${esc(name || "")}"${txt ? ` data-ava-txt="${esc(txt)}"` : ""}>${inner(uid, name, txt)}</span>`;
    function paint() { $$("[data-ava]").forEach((el) => { const uid = el.dataset.ava; if (!uid) return; el.innerHTML = inner(uid, el.dataset.avaName, el.dataset.avaTxt); el.classList.toggle("has-img", !!map[uid]); }); }
    const load = () => loaded || (loaded = Api.select("user_photos", [["select", "user_id,img"]])
      .then(({ data }) => { map = {}; (data || []).forEach((r) => { if (r.img) map[r.user_id] = r.img; }); paint(); })
      .catch(() => { loaded = null; }));
    // A square, 192 px, jpg: about 15 KB, so every list can show it.
    const square = (file) => new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onerror = rej;
      fr.onload = () => {
        const img = new Image();
        img.onerror = rej;
        img.onload = () => {
          const side = Math.min(img.naturalWidth, img.naturalHeight); if (!side) { rej(new Error("size")); return; }
          const c = document.createElement("canvas"); c.width = c.height = 192;
          const g = c.getContext("2d"); if (!g) { rej(new Error("canvas")); return; }
          g.fillStyle = "#fff"; g.fillRect(0, 0, 192, 192);
          g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 192, 192);
          res(c.toDataURL("image/jpeg", 0.82));
        };
        img.src = String(fr.result);
      };
      fr.readAsDataURL(file);
    });
    async function save(file) {
      if (!file) return false;
      if (!/^image\//.test(file.type || "image/")) { toast(t("Нужна фотография или картинка")); return false; }
      let img; try { img = await square(file); } catch (_) { toast(t("Не получилось прочитать фото")); return false; }
      try { await Api.rpc("set_my_photo", { p_img: img }); } catch (_) { toast(t("Не получилось сохранить фото")); return false; }
      map[Api.user.id] = img; paint(); toast(t("Фото сохранено")); return true;
    }
    async function remove() {
      try { await Api.rpc("set_my_photo", { p_img: null }); } catch (_) { toast(t("Не получилось. Попробуйте ещё раз.")); return false; }
      delete map[Api.user.id]; paint(); return true;
    }
    return { load, ava, save, remove, square, has: (uid) => !!map[uid] };
  })();
  const pickFile = (accept) => new Promise((resolve) => {
    const inp = document.createElement("input");
    inp.type = "file"; inp.accept = accept; inp.hidden = true;
    inp.onchange = () => { const f = inp.files[0]; inp.parentNode && inp.parentNode.removeChild(inp); resolve(f || null); };
    document.body.appendChild(inp); inp.click();
  });
  /* Одна кнопка вложения (Оля, 21.12): «Сфотографировать» или «Выбрать файл» в одном меню,
     а скриншот программы вставляется в поле сообщения через Ctrl+V (⌘+V на Маке). Отдаёт File или null. */
  const isMac = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
  const pasteKeys = () => isMac ? "⌘+V" : "Ctrl+V";
  function attachPick(btn, accept = "image/*") {
    document.querySelectorAll(".att-menu").forEach((m) => m.remove());
    return new Promise((resolve) => {
      const touch = matchMedia("(pointer: coarse)").matches;
      const m = document.createElement("div"); m.className = "att-menu"; m.setAttribute("role", "menu");
      m.innerHTML = `<button type="button" role="menuitem" data-att="cam">${I.camera}<span>${t("Сфотографировать")}</span></button>
        <button type="button" role="menuitem" data-att="file">${I.clip}<span>${t("Выбрать файл")}</span></button>
        ${touch ? "" : `<div class="att-tip">${t("Скриншот: скопируйте его и нажмите {k} в поле сообщения", { k: pasteKeys() })}</div>`}`;
      document.body.appendChild(m);
      const r = btn.getBoundingClientRect(), h = m.offsetHeight, w = m.offsetWidth;
      m.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + "px";
      m.style.top = (r.top - h - 6 > 8 ? r.top - h - 6 : Math.min(r.bottom + 6, innerHeight - h - 8)) + "px";
      let done = false;
      const end = (v) => { if (done) return; done = true; m.remove(); document.removeEventListener("pointerdown", out, true); document.removeEventListener("keydown", esc_, true); resolve(v); };
      const out = (e) => { if (!m.contains(e.target)) end(null); };
      const esc_ = (e) => { if (e.key === "Escape") end(null); };
      setTimeout(() => { document.addEventListener("pointerdown", out, true); document.addEventListener("keydown", esc_, true); }, 0);
      m.onclick = (e) => { const b = e.target.closest("[data-att]"); if (!b) return;
        const pick = b.dataset.att === "cam" ? takePhoto("environment") : pickFile(accept);
        done = true; m.remove(); document.removeEventListener("pointerdown", out, true); document.removeEventListener("keydown", esc_, true); pick.then(resolve); };
    });
  }
  // Картинка из буфера обмена при вставке (скриншот). File или null; текст вставляется как обычно.
  function pastedImage(e) {
    const items = [...((e.clipboardData && e.clipboardData.items) || [])];
    const it = items.find((x) => x.kind === "file" && /^image\//.test(x.type)); if (!it) return null;
    const f = it.getAsFile(); if (!f) return null;
    e.preventDefault();
    return new File([f], "screenshot-" + Date.now() + "." + ((f.type.split("/")[1] || "png").replace("jpeg", "jpg")), { type: f.type });
  }

  // Безопасность: unseen alerts on the menu item (the owner only).
  async function secCount() {
    if (!window.adonaiSecurityBadge) return;
    const n = await window.adonaiSecurityBadge(Api);
    $$("[data-sec-badge]").forEach((b) => { b.textContent = n || 0; b.classList.toggle("hidden", !n); });
  }
  // Чат: unread messages in the person's own chats, on the menu item.
  async function chatCount() {
    if (!window.adonaiChatUnread) return;
    const n = await window.adonaiChatUnread(Api);
    $$("[data-chat-badge]").forEach((b) => { b.textContent = n || 0; b.classList.toggle("hidden", !n); });
  }

  /* ---------------- shell ---------------- */
  function buildNavHtml() {
    return NAV.map((g) => {
      const items = g.items.filter((it) => it.ready && canSee(state.role, it.id));
      if (!items.length) return "";
      return `<div class="nav-group">${g.title ? `<div class="nav-title">${esc(g.title)}</div>` : ""}${items.map((it) => `
        <a class="nav-item" href="#/${it.id}" data-nav="${it.id}">${I[it.icon]}<span>${esc(it.name)}</span>${it.id === "companies" ? '<span class="dot hidden" data-token-dot></span>' : it.id === "users" ? '<span class="badge-count hidden" data-users-badge></span>' : it.id === "spend" ? '<span class="badge-count hidden" data-spend-badge></span>' : it.id === "feedback" ? '<span class="badge-count hidden" data-fb-badge></span>' : it.id === "chat" ? '<span class="badge-count hidden" data-chat-badge></span>' : it.id === "tasks" ? '<span class="badge-count hidden" data-tasks-badge></span>' : it.id === "mail" ? '<span class="badge-count hidden" data-mail-badge></span>' : it.id === "security" ? '<span class="badge-count sec-badge hidden" data-sec-badge></span>' : ""}</a>`).join("")}</div>`;
    }).join("");
  }
  function refreshNav() {
    const el = $("#sidebar .nav");
    if (!el) return;
    el.innerHTML = buildNavHtml();
    $$(".nav-item").forEach((n) => n.classList.toggle("active", n.dataset.nav === state.route));
  }
  // всё вокруг раздела: организации, время загрузки выписок, счётчики в меню
  function shellCounts() {
    state.companiesReady = loadCompanies();
    return Promise.allSettled([state.companiesReady, lastSync(), isBoss() && Users.count(), (accView("spend.all") || accView("spend.own")) && Spend.count(), Fb.count(), Tasks.count(), chatCount(), state.role === "owner" && secCount(), state.role === "owner" && window.adonaiMailCount && window.adonaiMailCount(Api)]);
  }
  // «Обновить»: раздел открывается заново на том же месте. День из ссылки письма и номер карточки уже сработали при первом открытии:
  // второй раз они сбили бы отборы, которые человек выбрал потом.
  function reopen() {
    let h = location.hash.replace(/\?.*$/, "").replace(/^(#\/companies)\/[^/]+$/, "$1").replace(/^(#\/spend)\/\d+$/, "$1");
    // The organization of a bank journal is a navigation target, not a temporary date hint.
    if (h === "#/bank/all") {
      const co = new URLSearchParams(location.hash.split("?")[1] || "").get("co");
      if (co) h += "?co=" + encodeURIComponent(co);
    }
    if (h !== location.hash) history.replaceState(history.state, "", h);
    return route();
  }
  function renderShell() {
    const email = (Api.user && Api.user.email) || "";
    const nav = buildNavHtml();
    root.innerHTML = `
      <div class="app">
        <aside class="sidebar" id="sidebar">
          <div class="brand"><div class="logo-mark">${I.logo}</div><div class="brand-txt">${nameBox()}<div class="brand-sub">${t("Управленческий учёт")}</div><div class="lang-mini">${langSwitch()}</div></div></div>
          <button type="button" class="qk-side-btn" data-act="qsearch" aria-label="${t("Поиск")}">${I.search}<span>${t("Быстрый поиск")}</span><kbd>⌘K</kbd></button>
          <div class="upd side-upd" data-upd></div>
          <nav class="nav">${nav}</nav>
          <div class="side-foot">
            <div class="me-row"><button type="button" class="me" data-act="profile" title="${t("Профиль")}">${Photos.ava(Api.user && Api.user.id, email, "me-ava")}<div class="me-text"><div class="me-name" data-my-name>${plainEmail(email)}</div><div class="me-role">${esc(accessLabel())}</div></div></button>
              <button type="button" class="icon-btn me-out" data-act="logout" title="${t("Выйти")}" aria-label="${t("Выйти")}">${I.logout}</button></div>
          </div>
        </aside>
        <div class="col">
          <header class="topbar">
            <button class="icon-btn" data-act="menu" aria-label="${t("Меню")}">${I.menu}</button>
            <div class="nav-hist"><button type="button" class="icon-btn" data-act="hback" aria-label="${t("Назад")}" title="${t("Назад")}">${I.hBack}</button><button type="button" class="icon-btn" data-act="hfwd" aria-label="${t("Вперёд")}" title="${t("Вперёд")}">${I.hFwd}</button>${window.AdonaiRefresh ? `<button type="button" class="icon-btn re-btn" data-act="refresh" aria-label="${t("Обновить")}" title="${t("Обновить")}">${I.sync}</button>` : ""}</div>
            <div class="brand"><div class="logo-mark">${I.logo}</div>${nameBox()}</div>
            <div class="lang-mini lang-top">${langSwitch()}</div>
            <span class="upd" data-upd></span>
            <button class="icon-btn qk-top-btn" data-act="qsearch" aria-label="${t("Поиск")}" title="${t("Быстрый поиск")} (⌘K)">${I.search}</button>
            <div class="top-actions"><button class="icon-btn ai-top" data-act="ai" aria-label="Donai" title="Donai">${I.sparkle}</button></div>
          </header>
          <div class="wd-sbar-host" id="wdShiftBar"></div>
          <main class="main" id="main"></main>
        </div>
        <button type="button" class="ai-float" id="aiFloat" data-act="ai" aria-label="Donai" title="Donai · ${t("Кнопку можно перетащить")}">${I.sparkle}<b>Donai</b></button>
      </div>
      <div class="scrim" id="scrim"></div>
      <aside class="drawer" id="drawer" aria-hidden="true"><div class="drawer-head"><div></div><button class="icon-btn" data-act="close" title="${t("Закрыть")}" aria-label="${t("Закрыть")}">${I.x}</button></div><div class="drawer-body" id="drawerBody"></div></aside>`;
    setTabTitle();
    if (window.adonaiAiFloat) window.adonaiAiFloat($("#aiFloat"), Api.user && Api.user.id, () => { closeMenu(); Ai.open(); });
    if (Ask) Ask.wire($("#main"), $("#drawerBody"));
    Photos.load();
    root.addEventListener("click", onShellClick);
    const markDirty = (e) => { if ((e.isTrusted || e.target.adPick) && e.target.closest && e.target.closest("#drawerBody") && !e.target.closest("#jfWin") && e.target.matches("input, textarea, select")) drawerDirty = true; };
    root.addEventListener("input", markDirty); root.addEventListener("change", markDirty);
    root.addEventListener("keydown", onNameKey);
    root.addEventListener("focusout", (e) => { if (e.target.matches("[data-name-in]")) saveName(e.target); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !e.target.matches("[data-name-in]")) { if (window.AdonaiMorning && window.AdonaiMorning.isSearchOpen()) { window.AdonaiMorning.closeSearch(); return; } if (e.target.closest("#aiBox")) { Ai.close(); return; } userCloseTop(); closeMenu(); } });
    if (window.AdonaiMorning) {
      window.AdonaiMorning.initSearch({
        Api, esc, I, refNorm, refLoose,
        lang: () => L.lang,
        canSee: (id) => canSee(state.role, id),
        sections: () => allSections.filter((it) => it.ready && canSee(state.role, it.id)),
        companies: () => state.companies || [],
        getCps: () => Cps.list(),
        openCompany: (id) => Cps.peekCompany(id),
        openCp: (id) => Cps.peek(id),
        openDesk: (id) => Cash.peekDesk(id),
        closeMenu
      });
    }
    shellCounts(); setInterval(lastSync, 60000);
    Activity.start();
    if (window.adonaiShiftEntry) {
      window.adonaiShiftEntry($("#wdShiftBar"), {
        Api, esc, toast, lang: L.lang,
        openMyDay: () => {
          try { sessionStorage.setItem("adonai.go", JSON.stringify({ s: "cabinet", tab: "myday" })); } catch (_) {}
          if (location.hash === "#/cabinet") route();
          else location.hash = "#/cabinet";
        }
      });
    }
    setInterval(() => { if (document.visibilityState === "visible") chatCount(); }, 30000);
    if (state.role === "owner") { setInterval(() => { if (document.visibilityState === "visible") secCount(); }, 60000); }
    myName();
  }
  /* Доступ закрыт владельцем (SEC-001): сразу убираем с экрана и из браузера всё, что было открыто. Уже скачанные файлы отозвать нельзя. */
  window.addEventListener("adonai-closed", async (e) => {
    const why = e.detail;
    document.body.replaceChildren(); document.title = t("Адонай");
    // Человек сам вышел в соседней вкладке: просто экран входа, начатые черновики остаются, как и раньше.
    if (why === "out") { try { sessionStorage.removeItem("adonai.login"); } catch (_) {} location.hash = ""; location.reload(); return; }
    try { Api.device.set(""); } catch (_) {} Api.forget();
    try { Object.keys(localStorage).filter((k) => /^adonai\./.test(k) && !/^adonai\.(lang|theme|device|session)/.test(k)).forEach((k) => localStorage.removeItem(k)); } catch (_) {}
    try {
      sessionStorage.clear();
      sessionStorage.setItem("adonai.bye", why === "blocked" ? t("Доступ закрыт владельцем.") : why === "lock" ? t("Доступ временно остановлен владельцем. Попробуйте позже.") : t("Вход на этом устройстве закрыт. Войдите заново."));
    } catch (_) {}
    try { if (window.caches) for (const k of await caches.keys()) await caches.delete(k); } catch (_) {}
    history.replaceState(null, "", location.pathname + location.search); location.reload();
  });
  // Уведомления этого устройства привязываем к текущему входу: закроют вход — они перестанут приходить сюда.
  async function pushBind() {
    try {
      if (!("Notification" in window) || Notification.permission !== "granted" || !navigator.serviceWorker) return;
      const reg = await navigator.serviceWorker.getRegistration(), sub = reg && await reg.pushManager.getSubscription();
      if (sub) { const j = sub.toJSON(); await Api.rpc("chat_push_save", { p: { endpoint: j.endpoint, keys: j.keys } }); }
    } catch (_) { /* уведомлений на этом устройстве нет */ }
  }
  // Writes the sign-out to the journal while the login still works, then ends it.
  async function signOutNow(kind, note) {
    try { await Promise.race([Api.rpc("app_log_auth", { p_kind: kind }), new Promise((r) => setTimeout(r, 2500))]); } catch (_) {}
    await Api.signOut(kind === "logout_all");
    try { sessionStorage.removeItem("adonai.login"); if (note) sessionStorage.setItem("adonai.bye", note); } catch (_) {}
    location.hash = ""; location.reload();
  }
  let myFullName = "";
  async function myName() {
    try {
      const { data } = await Api.select("app_users", [["select", "full_name"], ["user_id", "eq." + Api.user.id]]);
      myFullName = (data && data[0] && (data[0].full_name || "").trim()) || "";
      if (myFullName) $$("[data-my-name]").forEach((el) => { el.textContent = myFullName; });
    } catch (_) { /* the email stays */ }
  }
  // «Назад» в шапке (Оля, 20.12.2026: «нет кнопочки назад, вперёд… как оттуда выйти»): сначала закрывает открытую карточку
  // или меню, потом шаг назад внутри раздела (например, из акта в журнал актов), потом предыдущий раздел сайта.
  function goBack() {
    if ($("#sidebar") && $("#sidebar").classList.contains("open")) { closeMenu(); return; }
    const d = $("#drawer"); if (d && d.classList.contains("show")) { userCloseTop(); return; }
    const inner = $("#main [data-inner-back]"); if (inner) { inner.click(); return; }
    if (history.state && history.state.adDup) { history.go(-2); return; }
    if (history.length > 1) history.back();
  }
  async function onShellClick(e) {
    const a = e.target.closest("[data-act]");
    if (a) {
      const act = a.dataset.act;
      if (act === "logout") await signOutNow("logout");
      if (act === "logout_all") { if (confirm(t("Выйти на всех устройствах? На телефонах и других компьютерах тоже нужно будет войти заново."))) await signOutNow("logout_all"); }
      if (act === "menu") openMenu();
      if (act === "hback") goBack();
      if (act === "hfwd") { closeMenu(); history.forward(); }
      if (act === "refresh") { closeMenu(); window.AdonaiRefresh.run(a, { main: $("#main"), lang: L.lang, toast, idle: Api.idle, lost: Api.lost, counts: shellCounts, reopen }); }
      if (act === "close" || act === "back") userCloseTop();
      if (act === "profile") { closeMenu(); openProfile(); }
      if (act === "rename") editName(a.closest(".site-name"));
      if (act === "ai") { closeMenu(); Ai.open(); }
      if (act === "askrec" && Ask && drawerRec) Ask.start(drawerRec);
      if (act === "qsearch") { closeMenu(); if (window.AdonaiMorning) window.AdonaiMorning.openSearch(); }
      return;
    }
    if (e.target.id === "scrim" && e.timeStamp - drawerAt > 500) { userCloseTop(); closeMenu(); }  // второй щелчок двойного не закрывает то, что открыл первый
    if (e.target.closest(".nav-item, .nav-sub-item")) closeMenu();
  }
  const openMenu = () => { $("#sidebar").classList.add("open"); $("#scrim").classList.add("show"); };
  const closeMenu = () => { const s = $("#sidebar"); if (s && s.classList.contains("open")) { s.classList.remove("open"); if (!$("#drawer").classList.contains("show")) $("#scrim").classList.remove("show"); } };
  // Drawer layers, as in 1C: a card opened from a form field lays over the form; Back returns to the form
  // exactly as it was (the form's own elements are kept aside, with what was typed and their handlers).
  const drawerStack = [];
  // запись открытой карточки для «Спросить у ИИ»; формы и закрытые документы её не ставят
  let drawerRec = null;
  const Ask = window.adonaiAiAsk && Ai.on ? window.adonaiAiAsk({ t, fmtD, cellMenu, sees: (a) => a.some(accView), about: Ai.about, rec: () => drawerRec }) : null;
  const askRec = (k, x) => { drawerRec = Ask ? Ask.R[k](x) : null; drawerBack(); };
  function drawerBack() {
    const h = $("#drawer .drawer-head > div"); if (!h) return;
    h.innerHTML = `<button type="button" class="d-back" data-act="back" title="${esc(t("Назад"))}">${I.back}<span>${esc(t("Назад"))}</span></button>${drawerRec ? `<button type="button" class="d-ask" data-act="askrec">${I.sparkle}<span>${esc(t("Спросить у Donai"))}</span></button>` : ""}`;
  }
  // Phone «назад» and unsaved forms (Оля, 20.12.2026: «захожу в приходный, хочу выйти с него, не сохраняя»).
  let drawerDirty = false, drawerTok = 0, drawerAt = 0;
  const ownEntry = () => !!drawerTok && !!history.state && history.state.adDrawer === drawerTok;
  const drawerEntry = () => { if (ownEntry()) return; drawerTok = Date.now() + Math.random(); history.pushState({ adDrawer: drawerTok }, "", location.href); };
  function userCloseTop() {
    const d = $("#drawer"); if (!d || !d.classList.contains("show")) return;
    if (drawerDirty && !confirm(t("Выйти без сохранения?"))) return;
    drawerDirty = false;
    const mine = ownEntry();
    closeTop();
    if (!d.classList.contains("show") && mine) history.back();
  }
  addEventListener("popstate", () => {
    const d = $("#drawer"); if (!d || !d.classList.contains("show")) return;
    if (drawerDirty && !confirm(t("Выйти без сохранения?"))) { drawerEntry(); return; }
    drawerDirty = false;
    if (popDrawer()) { drawerEntry(); return; }
    closeDrawer();
  });
  function openDrawer(html) { drawerAt = performance.now(); requestAnimationFrame(() => { drawerAt = performance.now(); }); drawerDirty = false; drawerRec = null; drawerEntry(); drawerStack.length = 0; drawerBack(); $("#drawerBody").innerHTML = html; $("#drawer").classList.add("show"); $("#drawer").setAttribute("aria-hidden", "false"); $("#scrim").classList.add("show"); }
  function pushDrawer(html) {
    const b = $("#drawerBody"), keep = document.createDocumentFragment();
    while (b.firstChild) keep.appendChild(b.firstChild);
    drawerStack.push({ keep, top: b.scrollTop, dirty: drawerDirty, rec: drawerRec }); drawerDirty = false; drawerRec = null;
    b.innerHTML = html; b.scrollTop = 0; drawerBack();
  }
  function popDrawer() {
    const s = drawerStack.pop(); if (!s) return false; drawerDirty = !!s.dirty; drawerRec = s.rec || null;
    const b = $("#drawerBody"); b.innerHTML = ""; b.appendChild(s.keep); b.scrollTop = s.top; drawerBack();
    return true;
  }
  const closeTop = () => { if (!popDrawer()) closeDrawer(); };
  // Наличные чеки в обороте ФОП (assets/fop-cash.js): окно загрузки и подпись «банк, наличные, за какие дни»
  const openFopCash = (id, changed) => window.FopCash.open({ Api, esc, openDrawer, toast, isoToday, lang: L.lang, changed }, id || null);
  const cashParts = (r) => { const n = (v) => new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(Number(v) || 0), d = (x) => String(x).slice(8, 10) + "." + String(x).slice(5, 7);
    return t("банк {b} ₴, ", { b: n(r.bank) }) + (Number(r.sick) > 0 ? t("без больничных {k} ₴, ", { k: n(r.sick) }) : "") + (Number(r.back) > 0 ? t("без вернувшихся платежей {k} ₴, ", { k: n(r.back) }) : "") + (Number(r.fee) > 0 || r.fee_miss ? t("комиссия банка {k} ₴, ", { k: n(r.fee) + (r.fee_miss ? "?" : "") }) : "") + (r.cash === null ? t("наличные чеки не загружены") : t("наличные чеки {c} ₴ за {f}–{e}", { c: n(r.cash), f: d(r.cash_from), e: d(r.cash_to) }) + ((r.miss || []).length ? t(", не за все месяцы") : "")); };
  const cashLine = (r) => r.cash === undefined || r.cash === null && !(r.miss || []).length ? "" : `<div class="co-lim-sub">${esc(cashParts(r).replace(/^./, (x) => x.toUpperCase()))} <button type="button" class="link-btn" data-fopcash="${esc(r.id)}">${esc(t("Наличные чеки"))}</button></div>`;
  // Подбор человека из один-эс для логина или входа (assets/staff-link.js): из «Фотографии дня» и из ответа Donai
  const staffLink = (o) => window.adonaiStaffLink && window.adonaiStaffLink({ Api, esc, toast, openDrawer, closeDrawer, lang: L.lang, ...o,
    newCard: accEdit("salary.sheet") || accEdit("ref.staff") ? async (p) => { await Pay.openCard(null); const f = $("#stForm"); if (f) { f.elements.fio.value = p.name || ""; f.elements.pos.value = p.position || ""; } } : null });
  function closeDrawer() { drawerDirty = false; drawerRec = null; if (ownEntry()) history.replaceState({ adDup: 1 }, "", location.href); drawerTok = 0; drawerStack.length = 0; drawerBack(); const d = $("#drawer"); if (!d) return; d.classList.remove("show"); d.setAttribute("aria-hidden", "true"); if (!$("#sidebar").classList.contains("open")) $("#scrim").classList.remove("show"); }
  // A small arrow next to a field's label that opens the card of what is picked in it.
  const openBtn = (id) => `<button type="button" class="fld-open hidden" id="${id}" title="${esc(t("Открыть карточку"))}" aria-label="${esc(t("Открыть карточку"))}">${I.open}</button>`;
  // «…» inside a field: the whole directory to choose from, as in 1C.
  const refBtn = (id) => `<button type="button" class="fld-ref" id="${id}" tabindex="-1" title="${esc(t("Выбрать из справочника"))}" aria-label="${esc(t("Выбрать из справочника"))}">${I.dots}</button>`;

  /* Справочник из поля, как в 1С (Оля, Dec 12): «…» в поле открывает весь справочник с поиском, выбранная строка
     возвращается в поле; стрелка у названия поля открывает карточку выбранного. combo.js зовёт это через window.AdRef
     для <select data-ref="…">. */
  const refNorm = (s) => String(s || "").toLowerCase().replace(/ё/g, "е").replace(/[іїи]/g, "и").replace(/[єе]/g, "е").replace(/ґ/g, "г").replace(/['’`ʼ]/g, "").replace(/\s+/g, " ").trim();
  // Looser match when the exact one finds nothing (Оля, Dec 14): «Кременчуг» finds «Кременчук».
  const refLoose = (s) => refNorm(s).replace(/[гґкх]/g, "к").replace(/ы/g, "и").replace(/э/g, "е").replace(/[ъь]/g, "");
  const REF = {
    cp: { title: () => t("Контрагенты"), open: (id) => Cps.peek(id), rows: async () => (await Cps.list()).map((c) => {
      // site_counterparties gives only how many accounts there are, not the list
      const accounts = Array.isArray(c.accounts) ? c.accounts.map((a) => typeof a === "string" ? { iban: a } : a) : [];
      const x = { ...c, accounts };
      return { id: c.id, name: c.name, sub: [c.no_1c ? "№ " + c.no_1c : "", Cps.kindName(c.kind), cpSub(x)].filter(Boolean).join(" · "), key: [c.name, c.code, c.no_1c, ...accounts.map((a) => a.iban)].join(" "), raw: x };
    }) },
    co: { title: () => t("Организации"), open: (id) => Cps.peekCompany(id) },
    desk: { title: () => t("Кассы"), open: (id) => Cash.peekDesk(id) },
    acc: { title: () => t("Счета") },
    item: { title: () => t("Статьи") }
  };
  // rows: array or async function giving {id, name, sub?, key?, raw?}; onPick(row) gets the chosen one.
  async function refPick(type, rows, cur, onPick) {
    const R = REF[type]; if (!R) return;
    const inDrawer = $("#drawer").classList.contains("show");
    const html = `<h2 class="d-title">${esc(R.title())}</h2><div class="ref-pk"><input class="input" id="refQ" type="search" autocomplete="off" spellcheck="false" placeholder="${esc(t("Поиск по названию или коду"))}"><div class="ref-list" id="refList"><div class="sk sk-line"></div><div class="sk sk-line"></div></div></div>`;
    if (inDrawer) pushDrawer(html); else openDrawer(html);
    const box = $("#refList"), q = $("#refQ");
    let all = [];
    try { all = await (typeof rows === "function" ? rows() : rows); } catch (ex) { if (box.isConnected) box.innerHTML = `<div class="muted">${esc(/fetch|network/i.test(String(ex && ex.message)) ? t("Нет связи с сервером. Проверьте интернет.") : t("Не получилось. Попробуйте ещё раз."))}</div>`; return; }
    if (!box.isConnected) return;
    all = (all || []).filter((r) => r && r.id !== "" && r.id != null);
    all.forEach((r) => { r._k = refNorm((r.name || "") + " " + (r.key || r.sub || "")); });
    const MAX = 150;
    let shown = [];
    const draw = () => {
      const w = refNorm(q.value).split(" ").filter(Boolean);
      let hit = w.length ? all.filter((r) => w.every((x) => r._k.includes(x))) : all;
      if (w.length && !hit.length) { const lw = refLoose(q.value).split(" ").filter(Boolean); hit = all.filter((r) => { r._l = r._l || refLoose(r._k); return lw.every((x) => r._l.includes(x)); }); }
      shown = hit.slice(0, MAX);
      box.innerHTML = shown.length ? shown.map((r, i) => `<div class="ref-row${String(r.id) === String(cur) ? " is-cur" : ""}"><button type="button" class="ref-pick" data-i="${i}"><b>${esc(r.name || "—")}</b>${r.sub ? `<span class="num">${esc(r.sub)}</span>` : ""}</button>${R.open ? `<button type="button" class="fld-open" data-o="${i}" title="${esc(t("Открыть карточку"))}" aria-label="${esc(t("Открыть карточку"))}">${I.open}</button>` : ""}</div>`).join("")
        + (hit.length > MAX ? `<div class="ref-more muted">${esc(t("Ещё {n}. Уточните поиск.", { n: hit.length - MAX }))}</div>` : "")
        : `<div class="ref-more muted">${esc(t("Ничего не найдено"))}</div>`;
    };
    const choose = (r) => { if (!r) return; if (inDrawer) popDrawer(); else closeDrawer(); onPick(r); };
    box.onclick = (e) => {
      const o = e.target.closest("[data-o]"); if (o) { const r = shown[Number(o.dataset.o)]; if (r) R.open(r.id); return; }
      const b = e.target.closest("[data-i]"); if (b) choose(shown[Number(b.dataset.i)]);
    };
    q.addEventListener("input", draw);
    q.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); choose(shown[0]); } });
    draw();
    const on = box.querySelector(".is-cur"); if (on && on.scrollIntoView) on.scrollIntoView({ block: "center" });
    if (window.matchMedia && matchMedia("(pointer: fine)").matches) q.focus();
  }
  window.AdRef = {
    has: (type) => !!REF[type], canOpen: (type) => !!(REF[type] && REF[type].open), open: (type, id) => REF[type].open(id),
    pick: refPick, openIcon: () => I.open, dotsIcon: () => I.dots,
    tr: (s) => t(s)
  };

  /* ---------------- profile: change password ---------------- */
  function openProfile() {
    const email = (Api.user && Api.user.email) || "";
    openDrawer(`
      <div class="d-hero">
        ${Photos.ava(Api.user && Api.user.id, email, "avatar-lg")}
        <div class="d-amount d-name">${myFullName ? esc(myFullName) : plainEmail(email)}</div>
        <div class="d-sub">${myFullName ? plainEmail(email) + " · " : ""}${esc(accessLabel())}</div>
        <div class="ph-btns"><button type="button" class="btn btn-sm" data-ph="shot">${I.camera}${t("Сфотографировать")}</button>
          <button type="button" class="btn btn-sm" data-ph="file">${I.clip}${t("Выбрать файл")}</button>
          <button type="button" class="link-btn${Photos.has(Api.user && Api.user.id) ? "" : " hidden"}" data-ph="del">${t("Удалить фото")}</button></div>
      </div>
      <div class="prof-row"><span>${t("Язык")}</span>${langSwitch()}</div>
      <div id="dgProf"></div>
      <div id="tgProf"></div>
      <div class="prof-row"><a class="btn btn-sm" href="#/cabinet" id="profCabLink">${I.user}${L.lang === "uk" ? "Мій кабінет" : L.lang === "en" ? "My cabinet" : "Мой кабинет"}</a></div>
      <${FORM} class="pw-form" id="pwForm" novalidate>
        <div class="d-section">${t("Сменить пароль")}</div>
        <p class="muted pw-note">${t("Новый пароль вводится только здесь. Никому его не отправляйте.")}</p>
        <div class="field"><label for="pw1">${t("Новый пароль")}</label>
          <div class="pw-wrap">${pwField("pw1", "new-password")}
          <button type="button" class="pw-eye" data-eye="pw1" aria-label="${t("Показать пароль")}">${I.eye}</button></div></div>
        <div class="field"><label for="pw2">${t("Повторите пароль")}</label>
          <div class="pw-wrap">${pwField("pw2", "new-password")}
          <button type="button" class="pw-eye" data-eye="pw2" aria-label="${t("Показать пароль")}">${I.eye}</button></div></div>
        <ul class="pw-rules"><li data-rule="len">${t("Не короче 6 символов")}</li><li data-rule="mix">${t("Есть буквы и цифры")}</li><li data-rule="same">${t("Оба поля совпадают")}</li></ul>
        <div class="form-error pw-msg hidden" id="pwError" role="alert"></div>
        <button class="btn btn-primary" id="pwSave" type="submit">${t("Сохранить пароль")}</button>
      </${FORM}>
      <div id="profSes"></div>
      <div class="prof-out">
        <button type="button" class="btn" data-act="logout">${I.logout}${t("Выйти")}</button>
        <button type="button" class="btn" data-act="logout_all">${I.lock}${t("Выйти на всех устройствах")}</button>
      </div>`);
    const pcl = $("#profCabLink"); if (pcl) pcl.onclick = () => closeDrawer();
    $$("[data-ph]").forEach((b) => b.onclick = async () => {
      const k = b.dataset.ph, del = $('[data-ph="del"]');
      if (k === "del") { if (await Photos.remove()) del.classList.add("hidden"); return; }
      const file = k === "shot" ? await takePhoto("user") : await pickFile("image/*");
      if (file && await Photos.save(file)) del.classList.remove("hidden");
    });
    if (window.AdonaiDigest) window.AdonaiDigest.profileRow($("#dgProf"), { Api, esc, lang: L.lang, toast });
    if (window.AdonaiTg) window.AdonaiTg.profileRow($("#tgProf"), { Api, esc, lang: L.lang, toast });
    if (window.adonaiMySessions) window.adonaiMySessions($("#profSes"), { Api, esc, toast, lang: L.lang });
    const p1 = $("#pw1"), p2 = $("#pw2"), err = $("#pwError"), btn = $("#pwSave");
    $$("[data-eye]").forEach((b) => b.onclick = () => flipEye($("#" + b.dataset.eye)));
    const w = pwWatch($("#pwForm"), p1, p2, err);
    setTimeout(() => p1.focus(), 350);
    onSend($("#pwForm"), btn, async () => {
      if (!w.check()) return;
      w.say("");
      btn.disabled = true; btn.textContent = t("Сохраняем…");
      try {
        await Api.updatePassword(p1.value);
        p1.value = ""; p2.value = "";
        Api.rpc("app_log_auth", { p_kind: "password" }).catch(() => {});
        closeDrawer();
        toast(t("Пароль изменён"));
      } catch (ex) {
        const c = String(ex.code || "") + " " + String(ex.message || "");
        w.say(/same_password|different from the old/i.test(c) ? t("Новый пароль совпадает со старым. Придумайте другой.")
          : /weak|pwned|leaked/i.test(c) ? t("Пароль слишком простой. Придумайте посложнее.")
          : /reauth/i.test(c) ? t("Для смены пароля нужно войти заново. Выйдите и войдите, потом повторите.")
          : /fetch|network/i.test(c) ? t("Нет связи с сервером. Проверьте интернет.")
          : t("Не получилось сменить пароль. Попробуйте ещё раз."));
      }
      btn.disabled = false; btn.textContent = t("Сохранить пароль");
    });
  }

  /* Предприятие → банк → счета (Оля, 31.12.2026: «понять надо, у какого банка токена нет»). Токен один на пару «предприятие и банк»;
     token_status — это только токен Привата. Банк не подключён (Приват выключен и токена не было) — его в списке нет, и это не ошибка. */
  function banksOf(c) {
    const out = [], s = c.token_status, a = (state.abank || {})[String(c.code)];
    if (s && !(c.active === false && s === "нет токена")) out.push({ id: "privat", name: "ПриватБанк", short: "Приват", last: c.last_success_at,
      cls: s === "работает" ? "ok" : s === "не проверен" ? "wait" : "bad",
      text: s === "работает" ? t("токен работает") : s === "не проверен" ? t("проверяем токен") : s === "нет токена" ? t("нет токена") : t("нужен новый токен") });
    if (a && a.status && a.status !== "выключено") out.push({ id: "abank", name: "А-Банк", short: "А-Банк", last: a.last_payments_at || a.last_ok_at,
      cls: a.status === "работает" ? "ok" : a.status === "ждёт активации" ? "wait" : "bad",
      text: a.status === "работает" ? t("токен работает") : a.status === "ждёт активации" ? t("токен ждёт включения банком") : a.status === "нет токена" ? t("нет токена") : t("токен не принимается") });
    return out;
  }
  const lastLoad = (c) => banksOf(c).map((b) => b.last).filter(Boolean).sort((x, y) => new Date(x) - new Date(y)).pop() || c.last_success_at;

  async function loadCompanies() {
    try {
      // у А-Банка свой токен и своё состояние; кому «Банк» не открыт, тому сервер его не отдаёт
      const [{ data }, ab] = await Promise.all([Api.select("site_companies", [["select", "*"], ["order", "name.asc"]]),
        accView("bank.journal") ? Api.rpc("abank_status", {}).catch(() => null) : null]);
      state.abank = Object.fromEntries(((ab && ab.companies) || []).map((r) => [String(r.tax_id), r]));
      state.companies = data;
      const bad = data.some((c) => banksOf(c).some((b) => b.cls === "bad"));
      $$("[data-token-dot]").forEach((d) => d.classList.toggle("hidden", !bad));
      drawBankSub();
    } catch (_) { /* shown later on the page */ }
  }

  // Under «Банк»: every company (ФОП, ТОВ). Opens that company's accounts on the right.
  // The company list under «Банк» was removed at Оля's request: «Банк» shows every account in one list.
  function drawBankSub() {}

  /* ---------------- router ---------------- */
  /* A photo from the camera. Phone or tablet: the system camera. Computer: a window with the webcam.
     Resolves to a jpg File, or null when the person closed it. */
  function takePhoto(facing = "environment") {
    const stamp = () => { const d = new Date(), z = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`; };
    const touch = matchMedia("(pointer: coarse)").matches || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    if (touch || !(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) {
      return new Promise((resolve) => {
        const inp = document.createElement("input");
        inp.type = "file"; inp.accept = "image/*"; inp.setAttribute("capture", facing); inp.hidden = true;
        inp.onchange = () => { const f = inp.files[0]; inp.parentNode && inp.parentNode.removeChild(inp); resolve(f || null); };
        document.body.appendChild(inp); inp.click();
      });
    }
    return new Promise(async (resolve) => {
      let stream = null;
      try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false }); }
      catch (e) {
        toast(e && e.name === "NotAllowedError" ? t("Браузер не дал доступ к камере. Разрешите камеру для этого сайта и попробуйте ещё раз.")
          : e && (e.name === "NotFoundError" || e.name === "OverconstrainedError") ? t("Камера не найдена. Подключите камеру или выберите готовый файл.")
          : t("Не получилось включить камеру. Выберите готовый файл."));
        resolve(null); return;
      }
      const box = document.createElement("div");
      box.className = "cam"; box.setAttribute("role", "dialog"); box.setAttribute("aria-label", t("Сфотографировать"));
      box.innerHTML = `<div class="cam-card"><div class="cam-view"><video playsinline autoplay muted></video><canvas class="hidden"></canvas></div>
        <div class="cam-btns"><button type="button" class="btn" data-c="cancel">${t("Отмена")}</button>
          <button type="button" class="btn hidden" data-c="again">${t("Переснять")}</button>
          <button type="button" class="btn btn-primary btn-auto" data-c="shot">${I.camera}${t("Снять")}</button>
          <button type="button" class="btn btn-primary btn-auto hidden" data-c="done">${t("Готово")}</button></div></div>`;
      document.body.appendChild(box);
      const v = box.querySelector("video"), cv = box.querySelector("canvas"), b = (k) => box.querySelector(`[data-c="${k}"]`);
      v.srcObject = stream;
      const close = (file) => { stream.getTracks().forEach((tr) => tr.stop()); document.removeEventListener("keydown", onKey, true); box.parentNode && box.parentNode.removeChild(box); resolve(file); };
      const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(null); } };
      document.addEventListener("keydown", onKey, true);
      const shot = (on) => { v.classList.toggle("hidden", on); cv.classList.toggle("hidden", !on); b("shot").classList.toggle("hidden", on); b("again").classList.toggle("hidden", !on); b("done").classList.toggle("hidden", !on); };
      b("cancel").onclick = () => close(null);
      b("shot").onclick = () => { cv.width = v.videoWidth || 1280; cv.height = v.videoHeight || 720; cv.getContext("2d").drawImage(v, 0, 0, cv.width, cv.height); shot(true); };
      b("again").onclick = () => shot(false);
      b("done").onclick = () => cv.toBlob((blob) => close(blob ? new File([blob], "photo-" + stamp() + ".jpg", { type: "image/jpeg" }) : null), "image/jpeg", 0.88);
    });
  }

  /* Which field of a counterparty's card matched a search, as a short line under the name. */
  function hitText(hit) {
    if (!hit || hit === "name") return "";
    const i = hit.indexOf(":"), k = hit.slice(0, i), v = hit.slice(i + 1);
    if (k === "code") return t("Код") + " " + v;
    if (k === "n1c") return t("Код один-эс") + " " + v;
    if (k === "iban") return "IBAN ··" + v.slice(-8);
    if (k === "alias") return t("Другое название") + ": " + v;
    if (k === "note") return t("Заметка") + ": " + v;
    if (k === "parent") return t("входит в {name}", { name: v });
    return "";
  }
  /* A button that floats over the page: a tap runs it, a drag moves it, the place is remembered. */
  function floatBtn(btn, key, onTap) {
    const clamp = (x, y) => [Math.min(Math.max(8, x), innerWidth - btn.offsetWidth - 8), Math.min(Math.max(8, y), innerHeight - btn.offsetHeight - 8)];
    const place = (x, y) => { [x, y] = clamp(x, y); Object.assign(btn.style, { left: x + "px", top: y + "px", right: "auto", bottom: "auto" }); };
    try { const p = JSON.parse(localStorage.getItem(key) || "null"); if (p && isFinite(p.x) && isFinite(p.y)) place(p.x, p.y); } catch (_) { /* default corner */ }
    let st = null, moved = false;
    btn.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      const r = btn.getBoundingClientRect();
      st = { dx: e.clientX - r.left, dy: e.clientY - r.top, x0: e.clientX, y0: e.clientY }; moved = false;
      try { btn.setPointerCapture(e.pointerId); } catch (_) { /* old browser */ }
    });
    btn.addEventListener("pointermove", (e) => {
      if (!st) return;
      if (!moved && Math.hypot(e.clientX - st.x0, e.clientY - st.y0) < 6) return;
      moved = true; btn.classList.add("dragging"); place(e.clientX - st.dx, e.clientY - st.dy);
    });
    const end = () => {
      if (!st) return; st = null; btn.classList.remove("dragging");
      if (moved) try { localStorage.setItem(key, JSON.stringify({ x: parseFloat(btn.style.left), y: parseFloat(btn.style.top) })); } catch (_) { /* private mode */ }
    };
    btn.addEventListener("pointerup", end); btn.addEventListener("pointercancel", end);
    btn.addEventListener("click", (e) => { if (moved) { moved = false; e.preventDefault(); return; } onTap(); });
    const onResize = () => { if (!btn.isConnected) { removeEventListener("resize", onResize); return; } if (btn.style.left) place(parseFloat(btn.style.left), parseFloat(btn.style.top)); };
    addEventListener("resize", onResize);
  }

  // «Поступление товаров и услуг» (assets/receipts.js): что ему нужно от сайта
  const rcCtx = () => ({ Api, esc, isoToday, toast, openDrawer, pushDrawer, closeDrawer, cpPeek: (id) => Cps.peek(id), coPeek: (id) => Cps.peekCompany(id), askRec });
  const amCtx = () => ({ Api, esc, toast, pushDrawer, lang: L.lang });
  // общий журнал документов (assets/docs-journal.js): что ему нужно от сайта
  function docsCtx(id) {
    const ord = () => window.adonaiOrders(document.createElement("div"), { Api, esc, money, isoToday, lang: L.lang, openDrawer, closeDrawer, toast, askRec, view: "hooks" });
    let cp = null; if (id === "receipts") try { cp = sessionStorage.getItem("adonai.receipts.cp"); sessionStorage.removeItem("adonai.receipts.cp"); } catch (_) { /* private mode */ }
    return { t, esc, money, Api, isoToday, fmtD, errText: (e) => /not_allowed/.test(String((e && e.message) || e)) ? t("Нет доступа к этим документам.") : t("Не получилось. Попробуйте ещё раз."), toast, openDrawer, closeDrawer, cellMenu, menuOpen: cmenuOpen, cp, day: linkDay(), kind: linkKind(), free: accView("data.free_text"),
      askItem: (d, c) => Ask ? Ask.item(Ask.R.doc(d), c ? Ask.cellOf(c[0], c[1]) : null) : [],
      openOnec: (kind, did) => window.adonaiReceipts.openDoc(rcCtx(), kind, did), openSite: async (oid, done) => (await ord()).open(oid, done),
      actions: id !== "sales" || !accView("sales.orders") ? null : (el, done) => {
        el.innerHTML = `<a class="btn btn-sm" href="#/sales/agents">${esc(t("Торговые и маршруты"))}</a>${accEdit("sales.orders") && !state.director ? `<button type="button" class="btn btn-sm btn-primary">+ ${esc(t("Новый заказ"))}</button>` : ""}`;
        const b = $("button", el); if (b) b.onclick = async () => (await ord()).open(null, done);
      } };
  }
  let pageTimer = null;
  // ссылка из письма: #/cash?d=2026-12-23 — журнал за этот день (права проверяются при открытии, как всегда)
  const linkDay = () => { const m = location.hash.match(/[?&]d=(\d{4}-\d{2}-\d{2})(?:&|$)/); return m && m[1] <= isoToday() ? m[1] : ""; };
  const linkKind = () => (location.hash.match(/[?&]k=([a-z]+)(?:&|$)/) || [])[1] || "";
  function route() {
    clearInterval(pageTimer);
    $$(".fab").forEach((b) => b.parentNode.removeChild(b));
    closeDrawer();
    let id = (location.hash.match(/^#\/([a-z]+)/) || [])[1];
    // a seller of a point opens straight on «Сдача выручки»: that is their whole job here
    const seller = !isOwnerRole() && state.sections.includes("shops") && !state.sections.includes("cash") && canSee(state.role, "handover");
    const agentFirst = state.agent && canSee(state.role, "sales") && allSections.find((s) => s.id === "sales");
    // a driver opens straight on his trip sheet (Оля, 22.12.2026: «весь отчёт у него», очень просто)
    const driverFirst = !isBoss() && !state.director && state.sections.includes("fleet") && !state.sections.some((x) => ["bank", "cash", "payments", "sales"].includes(x)) && canSee(state.role, "trips") && allSections.find((s) => s.id === "trips");
    const first = agentFirst || driverFirst || (seller && allSections.find((s) => s.id === "handover")) || allSections.find((s) => canSee(state.role, s.id) && s.ready) || allSections.find((s) => canSee(state.role, s.id));
    if (!first) { renderNothing($("#main")); return; }
    const sid = id === "cashbook" || id === "cashday" ? "cash" : id === "paysheet" || id === "privpay" ? "payroll" : id;
    if (id === "profile") { history.replaceState(null, "", "#/" + first.id); route(); openProfile(); return; }   // «Отключить письма» из сводки
    if (!id || !allSections.some((s) => s.id === sid) || !canSee(state.role, sid)) { location.replace("#/" + first.id); return; }
    if (id === "feedback" && state.route !== "feedback") state.fromRoute = state.route;
    state.route = id;
    $$(".nav-item").forEach((n) => n.classList.toggle("active", n.dataset.nav === sid));
    drawBankSub(id === "bank" ? undefined : "");
    const main = $("#main"); main.adFresh = null;   // своё обновление раздел ставит сам, см. assets/refresh.js
    main.scrollTop = 0; window.scrollTo(0, 0);
    // журнал кассы — на всю ширину окна, как в один-эс (Оля, 23.12.2026)
    main.classList.toggle("main-full", ["cash", "cashday", "receipts", "transfers"].includes(id) || id === "sales" && !state.agent);
    if (id !== "cash" && id !== "cashday") document.body.classList.remove("jg-max");
    if (id === "bank") return Bank.render(main);
    if (id === "reconcile") return window.adonaiReconcile(main, { Api, esc, money, isoToday, lang: L.lang, companies: state.companies, companiesReady: state.companiesReady, toast });
    if (id === "companies") return Companies.render(main);
    if (id === "users") return Users.render(main);
    if (id === "modules") return window.adonaiModules(main, { Api, esc, lang: L.lang, toast, onModulesChanged: (mods) => { setEnabledMods(mods); refreshNav(); } });
    if (id === "prices") return window.adonaiWholesalePrices(main, { Api, esc, money, lang: L.lang, openDrawer, closeDrawer, toast, mode: "wholesale" });
    if (id === "stock") return window.adonaiWholesalePrices(main, { Api, esc, money, lang: L.lang, openDrawer, closeDrawer, toast, mode: "stock" });
    if (id === "saleskpi") return window.adonaiSalesKpi(main, { Api, esc, money, lang: L.lang, openDrawer, closeDrawer, toast });
    if (id === "spend") return Spend.render(main);
    if (id === "lab") return window.milkCamera(main,{Api,esc,owner:state.role==="owner",viewer:state.role==="owner"||state.director,toast});
    if (id === "milk") return window.milkPage(main,{check:accView("milk.check"),owner:isOwnerRole(),Api,esc,isoToday,edit:accEdit("milk.docs")&&!state.director,openDrawer,closeDrawer,toast,openOnec:(id,push)=>window.adonaiReceipts.openDoc(rcCtx(),"main",id,{push,tab:"milk"})});
    if (id === "counterparties") return Cps.render(main);
    if (id === "receipts" || id === "transfers") return window.adonaiDocs(main, docsCtx(id), id);
    if (id === "sales" && !state.agent && !/^#\/sales\/agents/.test(location.hash)) return window.adonaiDocs(main, docsCtx(id), id);
    if (id === "trips") return window.adonaiTrips(main, { day: linkDay(), Api, esc, money, isoToday, lang: L.lang, openDrawer, closeDrawer, toast, shrink: Ai.shrink, b64: Ai.b64, card: (cid) => Cps.peek(cid) });
    if (id === "fleet") return window.adonaiFleet(main, { Api, esc, money, lang: L.lang, openDrawer, closeDrawer, toast, card: (cid) => Cps.peek(cid), cps: () => Cps.list(), shrink: Ai.shrink });
    if (id === "sales" || id === "items") return window.adonaiOrders(main, { day: linkDay(), Api, esc, money, isoToday, lang: L.lang, openDrawer, closeDrawer, toast, askRec, view: id === "items" ? "items" : "orders", journal: state.agent ? "" : "#/sales" });
    if (id === "home") return Home.render(main);
    if (id === "cabinet") return window.adonaiCabinet(main, { Api, esc, money, lang: L.lang, takePhoto, pickFile, shrink: Ai.shrink, openDrawer, closeDrawer, toast, openProfile, ava: Photos.ava });
    if (id === "audit") return Audit.render(main);
    if (id === "cash") return Cash.render(main);
    if (id === "advdoc") return window.adonaiAdvDoc(main, { Api, esc, toast, lang: L.lang });
    if (id === "expdoc") return window.adonaiExpDoc(main, { Api, esc, toast, lang: L.lang });
    if (id === "desks") return Cash.renderDesks(main);
    if (id === "terminals") return Terms.render(main);
    if (id === "cashbook") return Cash.renderBook(main);
    if (id === "cashday") return Cash.renderDay(main);
    if (id === "ledger") return window.renderLedger(main,{Api,esc,money,isoToday,fmtD,lang:L.lang});
    if (id === "buhaudit") return window.adonaiBuhAudit(main, { Api, esc, money, lang: L.lang, openDrawer, closeDrawer, toast, askAi: (txt) => Ai.ask(txt) });
    if (id === "taxnews") return window.adonaiTaxNews(main, { Api, esc, lang: L.lang, toast, active: () => state.route === "taxnews" && !!state.role });
    if (id === "reports") return Reports.render(main);
    if (id === "handover") return Handover.render(main);
    if (id === "feedback") return Fb.render(main);
    if (id === "chat") return window.adonaiChat(main, { Api, esc, toast, lang: L.lang, takePhoto, pickFile, attachPick, pastedImage, pasteKeys, shrink: Ai.shrink, ai: Ai.on, aiErr, aiExt, openDrawer, closeDrawer, me: () => Api.user && Api.user.id, myName: () => myFullName, ava: Photos.ava, square: Photos.square, icons: I, route: () => state.route, count: chatCount });
    if (id === "mail") return window.adonaiMail(main, { Api, esc, toast, openDrawer, pushDrawer, closeDrawer, lang: L.lang, cpPeek: (cid) => Cps.peek(cid), pickCp: (cur, done) => refPick("cp", REF.cp.rows, cur, (row) => done(row.raw)) });
    if (id === "contacts") return window.adonaiWorkContacts(main, { Api, lang:L.lang, route:()=>state.route });
    if (id === "tasks") return Tasks.render(main);
    if (id === "security") return window.adonaiSecurity(main, { Api, esc, toast, openDrawer, closeDrawer, lang: L.lang, route: () => state.route });
    if (id === "staff") return Pay.renderStaff(main);
    if (id === "workday") return window.adonaiWorkday(main, { Api, esc, toast, openDrawer, closeDrawer, lang: L.lang, owner: state.role === "owner", openEmpCard: (eid) => Pay.openCard(eid), staffLink, askAi: (txt) => Ai.ask(txt) });
    if (id === "crews") return window.adonaiCrews(main, { Api, esc, toast, lang: L.lang });
    if (id === "payroll") return Pay.render(main);
    if (id === "paysheet") return Pay.renderSheet(main);
    if (id === "privpay") return Pay.renderBank(main);
    renderSoon(main, allSections.find((s) => s.id === id));
  }

  function renderNothing(main) {
    main.innerHTML = `<div class="card empty fade-in"><div class="big">${I.lock}</div><h3>${t("Разделы пока не открыты")}</h3><p>${t("Вход одобрен, но разделы ещё не отмечены. Владелец откроет нужные разделы, потом обновите страницу.")}</p></div>`;
  }

  function renderSoon(main, sec) {
    const info = SOON[sec.id] || { lead: "", list: [] };
    main.innerHTML = `
      <div class="page-head fade-in"><div><h1 class="page-title">${esc(sec.name)}</h1><div class="page-sub">${t("Раздел готовится")}</div></div></div>
      <div class="card soon-hero fade-in"><div class="soon-ico">${I[sec.icon]}</div><h2>${t("Скоро здесь")}</h2><p>${esc(info.lead)}</p></div>
      <div class="soon-list stagger">${info.list.map(([b, s]) => `<div class="card soon-item"><div class="acc-ico">${I.sparkle}</div><div><b>${esc(b)}</b><span>${esc(s)}</span></div></div>`).join("")}</div>`;
  }

  /* ================= BANK ================= */
  // A shop (counterparty «Торговая точка») has its own numbering: ТТ-0007.
  const ttNo = (n) => n ? "ТТ-" + String(n).padStart(4, "0") : "";
  /* Bank account helpers, shared by «Банк» and «Заявки». */
  const BANKS = { "305299": t("ПриватБанк"), "307770": "А-Банк", "334851": t("ПУМБ"), "320478": t("Укргазбанк"), "322001": "monobank", "300465": t("Ощадбанк"), "380805": t("Райффайзен Банк"), "300528": t("ОТП Банк"), "351005": t("УкрСиббанк") };
  const bankOf = (iban) => BANKS[String(iban || "").slice(4, 10)] || t("Банк");
  const ibanFull = (a) => String(a || "").replace(/(.{4})/g, "$1 ").trim();
  const accKind = (name) => {
    const n = String(name || "");
    if (/ЗП|зарплат/i.test(n)) return t("Зарплатный");
    if (/Мас\.?\s*вип/i.test(n)) return t("Массовые выплаты");
    if (/Ціл|цільов/i.test(n)) return t("Целевые зачисления");
    if (/депоз/i.test(n)) return t("Депозит");
    if (/Соц\.?\s*страх/i.test(n)) return t("Соцстрах");
    if (/карт/i.test(n)) return t("Карточный");
    return t("Текущий счёт");
  };
  // The bank's own short name of an account («РКО ЗП», «Мас.вип.»): one ФОП can have three accounts of one kind (Оля, 20.12.2026).
  const accPre = (name) => { const m = String(name || "").match(/^\s*(РКО[ .]*ЗП|РКО[ .]*Мас\.?\s*вип\.?|Мас\.?\s*вип\.?)/i); return m ? m[1].replace(/\s+/g, " ").trim() : ""; };
  const accFull = (name) => { const k = accKind(name), p = accPre(name); return p && p.toLowerCase() !== k.toLowerCase() ? k + " · " + p : k; };
  const Bank = (() => {
    const PERIODS = [
      ["today", t("Сегодня")], ["yesterday", t("Вчера")], ["7d", t("7 дней")], ["30d", t("30 дней")],
      ["month", t("Этот месяц")], ["prev", t("Прошлый месяц")], ["year", t("Этот год")], ["all", t("Всё время")]
    ];
    const f = { period: "today", from: "", to: "" }; // the period of the account rows
    let balances = [], pendingBalances = [], pendingError = false, topReqId = 0, accStats = {}, accErr = {}, ops = [], total = 0, reqId = 0;
    let topFor = ""; // чьим входом загружены balances
    const bankAccountList = () => balances.concat(pendingBalances);
    function pendingAccounts(rows, known, companies) {
      const existing = new Set(known.map(b => b.account)), byId = new Map(companies.map(c => [String(c.id), c]));
      const pending = [], seen = new Set(); let incomplete = false;
      for (const r of rows) {
        const account = String(r.account || "");
        if (!account || seen.has(account)) { incomplete = true; continue; }
        seen.add(account);
        if (existing.has(account)) continue;
        const co = byId.get(String(r.company_id));
        if (!co || !co.code) { incomplete = true; continue; }
        pending.push({ account, account_name: r.name || "", company_code: co.code, company: co.name || "", provider: r.provider, balance: null, missing_balance: true });
      }
      return { pending, incomplete };
    }
    let mode = "list", listCo = "", jAcc = "", seenBank = false, bankConnections = [], connectionListOK = false;
    const cmpSelected = new Map(); // list: account rows (all or one company); all: the journal of every account; acc: the journal of one account (jAcc)
    const PAGE = 50;

    function periodRange(p) {
      const t = isoToday(), y = t.slice(0, 4), m = t.slice(0, 7);
      switch (p) {
        case "today": return [t, t];
        case "yesterday": return [addDays(t, -1), addDays(t, -1)];
        case "7d": return [addDays(t, -6), t];
        case "30d": return [addDays(t, -29), t];
        case "month": return [m + "-01", t];
        case "prev": { const first = addDays(m + "-01", -1).slice(0, 7) + "-01"; return [first, addDays(m + "-01", -1)]; }
        case "year": return [y + "-01-01", t];
        default: return ["", ""];
      }
    }
    function applyPeriod(p) { f.period = p; [f.from, f.to] = periodRange(p); }
    applyPeriod(f.period);

    const accHref = (a) => "#/bank/" + encodeURIComponent(a);
    const companyOf = (code) => state.companies.find((c) => c.code === code) || {};
    const journalHref = (code) => "#/bank/all" + (code ? "?co=" + encodeURIComponent(code) : "");
    const isAB = (b) => bankOf(b.account) === "А-Банк" || b.provider === "abank";
    const inheritPeriod = (dst, src) => Object.assign(dst, { period: src.period, from: src.from, to: src.to });
    const subPath = () => { const m = location.hash.match(/^#\/bank\/([^?#]+)/); return m ? decodeURIComponent(m[1]) : ""; };
    // «Закрыт» — только если банк так пометил и счётом правда не пользуются: у рабочего счёта с деньгами бывает другая пометка (31.12.2026).
    const isClosed = (b) => !!b.state && b.state !== "a" && Number(b.balance || 0) === 0 && !(String((accStats[b.account] || {}).last_op_date || "") >= addDays(isoToday(), -180));
    // What a card should warn about: closed, idle, or a statement that stopped loading.
    // noBank — в списке счетов: там беда с токеном стоит в строке банка
    function accFlags(b, noBank) {
      const out = [];
      const st = accStats[b.account] || {};
      const co = companyOf(b.company_code);
      if (isClosed(b)) out.push(["bad", t("Счёт закрыт")]);
      const bk = banksOf(co).find((x) => x.name === bankOf(b.account)); // только банк этого счёта
      if (accErr[b.account]) out.push(["bad", t("Счёт не загружается"), accErr[b.account]]);
      if (bk && bk.cls === "bad") { if (!noBank) out.push(["bad", bk.name + ": " + bk.text]); }
      else if (b.balance_date && b.balance_date < addDays(isoToday(), -2)) out.push(["wait", t("Остаток на {date}", { date: longDate(b.balance_date) })]);
      if (!st.last_op_date) out.push(["idle", t(isAB(b) ? "Нет загруженных операций" : "Операций не было")]);
      else if (st.last_op_date < addDays(isoToday(), -180)) out.push(["idle", t("Без движений полгода")]);
      return out;
    }

    function render(main) {
      const sub = subPath(), go = window.donaiGo && donaiGo("bank");
      const priorMode = mode, hadView = seenBank;
      seenBank = true;
      // «Личная карта» переехала в «Кассы» (Оля, 31.12.2026); старая ссылка ведёт туда
      if (sub === "card") { location.replace(isOwnerRole() ? "#/desks/card" : "#/bank"); return; }
      listCo = sub.startsWith("co/") ? sub.slice(3) : "";
      mode = !sub || listCo ? "list" : sub === "all" ? "all" : "acc";
      if (mode === "list") {
        if (hadView && priorMode !== "list") inheritPeriod(f, jf);
        return renderList(main);
      }
      if (hadView && priorMode === "list") inheritPeriod(jf, f);
      if (go && go.from) Object.assign(jf, { period: "custom", from: go.from, to: go.to });
      const ld = linkDay(); if (ld) { jf.period = "custom"; jf.from = jf.to = ld; }
      const co = mode === "all" ? (new URLSearchParams(location.hash.split("?")[1] || "").get("co") || "") : "";
      const seed = (hadView || ld || (go && go.from)) ? { from: jf.from, to: jf.to } : null;
      return renderJournal(main, mode === "acc" ? sub : "", co, seed);
    }

    // «Банк» (Оля, 31.12.2026): снаружи владельцы — ТОВ и ФОП, одна строка на каждого; внутри (#/bank/co/<код>) его счета по банкам и «Скрыть нулевые».
    function renderList(main) {
      main.innerHTML = `
        <div class="page-head bank-head fade-in">
          <div>${listCo ? `<a class="back-link" href="#/bank">${I.back}${t("Банк")}</a>` : ""}<h1 class="page-title" id="listTitle">${listCo ? esc(companyOf(listCo).name || t("Организация")) : t("Банк")}</h1><div class="page-sub"><span class="live"></span><span id="updated">${t("Загружаем…")}</span><button type="button" class="sync-btn" data-sync title="${t("Загрузить выписки из банка прямо сейчас")}">${I.sync}<span>${t("Обновить")}</span></button></div></div>
          <div class="pc-acts"><a class="btn" href="${esc(journalHref(listCo))}" id="bAllOps" aria-pressed="false" title="${esc(t("Все платёжки всех счетов по времени"))}">${I.layers}<span class="al-x">${listCo ? t("Выписка по организации") : t("Журнал банковских документов")}</span><span class="al-s">${listCo ? t("Выписка") : t("Журнал")}</span></a></div>
        </div>
        <div class="card totals-bar fade-in" id="curTotals"><div class="sk sk-line"></div></div>
        <div class="card al-period fade-in" id="alPeriod"></div>
        <div id="accGroups" class="stagger">${[1, 2, 3].map(() => '<div class="card al-sk"><div class="sk sk-line"></div></div>').join("")}</div>${listCo ? `<div id="coReport"></div>` : ""}`;
      drawPeriod();
      wireSync();
      if (topFor && topFor === (Api.user && Api.user.id)) drawList(); // уже загружено этим же человеком: показать сразу, свежее придёт следом
      $("#bAllOps").onclick = () => { jAcc = ""; jClear(); if (listCo) jf.cos = [listCo]; };
      if (listCo) loadCoReport(listCo);
      loadTop();
      pageTimer = setInterval(() => { if (document.visibilityState === "visible") loadTop(true); }, 5 * 60 * 1000);
    }

    async function loadCoReport(code) {
      const box = $("#coReport");
      if (!box) return;
      try {
        await state.companiesReady;
        const co = companyOf(code);
        const limRes = await Api.rpc("app_tax_limits").catch(() => null);
        if (!box.isConnected || listCo !== code) return;
        const rows = (limRes && Array.isArray(limRes.rows)) ? limRes.rows : [];
        const row = rows.find((r) => String(r.code) === String(code)) || null;
        const yr = (limRes && limRes.year) || new Date().getFullYear();
        const grpTxt = co.tax_group ? `${co.tax_group} ${t("группа")}` : t("общая система");
        const vatTxt = co.vat_payer === true ? t("плательщик НДС") : co.vat_payer === false ? t("без НДС") : "";
        const stBad = banksOf(co).filter((b) => b.cls === "bad");
        let limHtml = "";
        if (row && Number(row.lim) > 0) {
          const pct = Number(row.pct || 0);
          const left = Number(row.lim) - Number(row.v || 0);
          const cls = pct >= 95 ? "bad" : pct >= 85 ? "warn" : "";
          const leftTxt = left < 0
            ? t("Превышен на {s} ₴ — срочно переведите новые поступления на другой ФОП", { s: money(Math.abs(left)) })
            : t("Осталось {s} ₴ до годового лимита {lim} ₴", { s: money(left), lim: money(row.lim) });
          limHtml = `<div class="co-lim-box ${cls}">
            <div class="co-lim-row">
              <b>${t("Годовой лимит ФОП ({y})", { y: yr })}</b>
              <span class="co-lim-pct num">${pct.toFixed(1)}%</span>
            </div>
            <progress class="co-lim-bar" max="100" value="${Math.min(100, Math.max(0, pct))}"></progress>
            <div class="co-lim-sub num">${t("Оборот с начала года:")} <b>${money(row.v || 0)} ₴</b> · ${esc(leftTxt)}</div>
            ${cashLine(row)}
          </div>`;
        } else if (row) {
          limHtml = `<div class="co-lim-box">
            <div class="co-lim-row"><b>${t("Поступления за {y} год", { y: yr })}</b><b class="num">${money(row.v || 0)} ₴</b></div>
          </div>`;
        }
        box.innerHTML = `<div class="card co-rep fade-in">
          <div class="co-rep-top">
            <div class="co-rep-meta">
              <span class="num">${t("Код")}: <b>${esc(code)}</b></span>
              <span class="dot-sep"></span>
              <span>${esc(grpTxt)}${vatTxt ? " · " + esc(vatTxt) : ""}</span>
              ${stBad.map((b) => `<span class="flag bad">${esc(b.name + ": " + b.text)}</span>`).join("")}
            </div>
            <div class="co-rep-acts">
              <a class="btn btn-sm" href="${esc(journalHref(code))}" id="coRepOps">${I.layers}${t("Выписка (все операции)")}</a>
              ${co.id ? `<button type="button" class="btn btn-sm" id="coRepCard">${I.building}${t("Карточка и реквизиты")}</button>` : ""}
              ${canSee(state.role, "reports") ? `<a class="btn btn-sm" href="#/reports">${I.chart}${t("Отчёты и ОСВ")}</a>` : ""}
            </div>
          </div>
          ${limHtml}
        </div>`;
        const opsBtn = $("#coRepOps", box);
        if (opsBtn) opsBtn.onclick = () => { jAcc = ""; jClear(); jf.cos = [code]; };
        const fcBtn = $("[data-fopcash]", box);
        if (fcBtn) fcBtn.onclick = () => openFopCash(fcBtn.dataset.fopcash, () => { if (box.isConnected) loadCoReport(code); });
        const cardBtn = $("#coRepCard", box);
        if (cardBtn && co.id) cardBtn.onclick = () => Cps.peekCompany(co.id);
      } catch (_) { /* optional summary */ }
    }

    let periodRows = {}, periodKey = "";
    async function loadPeriod() {
      const key = (f.from || "") + "|" + (f.to || "");
      const res = await Api.rpc("site_account_period", { p_from: f.from || null, p_to: f.to || null });
      if (key !== (f.from || "") + "|" + (f.to || "")) return;
      periodRows = Object.fromEntries((res || []).map((r) => [r.account, r]));
      periodKey = key;
    }
    function drawPeriod() {
      const box = $("#alPeriod"); if (!box) return;
      box.innerHTML = `<div class="chips al-chips">${PERIODS.map(([v, n]) => `<button type="button" class="chip ${f.period === v ? "on" : ""}" data-p="${v}">${n}</button>`).join("")}</div>
        <select class="select sel-sm al-psel" id="alPsel" aria-label="${t("Период")}">${PERIODS.map(([v, n]) => `<option value="${v}"${f.period === v ? " selected" : ""}>${esc(n)}</option>`).join("")}${f.period === "custom" ? `<option value="custom" selected>${t("Свои даты")}</option>` : ""}</select>
        ${dateRange("alDates", f.from, f.to)}`;
      const go = async () => { drawPeriod(); const g = $("#accGroups"); if (g) g.classList.add("al-busy"); try { await loadPeriod(); } catch (_) { toast(t("Не получилось. Попробуйте ещё раз.")); } if (g) g.classList.remove("al-busy"); drawList(); };
      $$(".chip", box).forEach((b) => b.onclick = () => { applyPeriod(b.dataset.p); go(); });
      $("#alPsel").onchange = (e) => { if (e.target.value !== "custom") { applyPeriod(e.target.value); go(); } };
      wireRange("alDates", (k, v) => { f[k] = v; f.period = "custom"; go(); });
    }

    const HIDE_KEY = "adonai.bank.hide";
    const hide = (() => { try { return Object.assign({ zero: true, idle: true }, JSON.parse(localStorage.getItem(HIDE_KEY) || "{}")); } catch (_) { return { zero: true, idle: true }; } })();
    const saveHide = () => { try { localStorage.setItem(HIDE_KEY, JSON.stringify(hide)); } catch (_) { /* private mode */ } };
    const isZero = (b) => Number(b.balance || 0) === 0;
    const isIdle = (b) => { const st = accStats[b.account] || {}; return isClosed(b) || !st.last_op_date || st.last_op_date < addDays(isoToday(), -180); };
    // Для подключённого А-Банка отсутствие загруженных движений не означает, что счёт неактивен.
    const hidden = (b) => !(isAB(b) && !isClosed(b)) && ((hide.zero && isZero(b)) || (hide.idle && isIdle(b)));

    function drawList() {
      const box = $("#accGroups"); if (!box) return;
      const all = listCo ? balances.filter((b) => b.company_code === listCo) : balances;
      const pending = listCo ? pendingBalances.filter((b) => b.company_code === listCo) : pendingBalances;
      const partial = pending.length > 0 || pendingError;
      if (listCo) { const lt = $("#listTitle"); if (lt) lt.textContent = companyOf(listCo).name || (all[0] && all[0].company) || t("Организация"); }
      const P = (b) => periodRows[b.account] || {};
      const hasP = periodKey === (f.from || "") + "|" + (f.to || "");
      // Totals by currency: money now, and in / out for the period.
      const byCur = {};
      all.forEach((b) => {
        const c = byCur[b.currency] = byCur[b.currency] || { bal: 0, i: 0, e: 0 };
        c.bal += Number(b.balance || 0); c.i += Number(P(b).income || 0); c.e += Number(P(b).expense || 0);
      });
      const curs = Object.keys(byCur).sort((a, b) => (a === "UAH" ? -1 : b === "UAH" ? 1 : a.localeCompare(b)));
      const accN = (n) => `${n} ${pl("счёт|счёта|счетов", n)}`;
      // Остаток прислали не все банки: рядом с каждой суммой сказано, кого в ней нет (Оля, 31.12.2026: «Это общий остаток?»)
      const bankIs = (n) => (b) => bankOf(b.account) === n, shortBank = (n) => n.replace(/^ПриватБанк$/, "Приват");
      const missBanks = (rows) => [...new Set(rows.filter((b) => b.missing_balance).map((b) => bankOf(b.account)))];
      const notIn = (rows) => [...new Set(missBanks(rows).map((n) => rows.some((b) => bankIs(n)(b) && !b.missing_balance) ? t("не все счета") : n === "А-Банк" ? t("без А-Банка") : n === "ПриватБанк" ? t("без Привата") : t("не все счета")))].join(", ");
      const noBal = `<span class="al-none">${esc(t("банк не прислал"))}</span>`;
      // Операции А-Банка загружены не с начала времён: приход и расход раньше этого дня неполные. Его остаток приходит дважды в сутки — рядом час, на который он верен.
      const dm = (d) => d.slice(8, 10) + "." + d.slice(5, 7);
      const since = (rows) => { const r = rows.find((b) => b.history_from && (!f.from || f.from < b.history_from)); return r ? t("А-Банк с {date}", { date: dm(r.history_from) }) : ""; };
      const atNote = (rows) => {
        const r = rows.filter((b) => b.history_from); if (!r.length || r.length !== rows.length || (f.to && f.to < isoToday())) return "";
        const b = r.slice().sort((x, y) => String(x.fetched_at).localeCompare(String(y.fetched_at)))[0], d = new Date(b.fetched_at).toLocaleDateString("en-CA", { timeZone: KYIV });
        const av = r.every((x) => x.available != null && x.currency === b.currency) ? r.reduce((n, x) => n + Number(x.available), 0) : null, bal = r.reduce((n, x) => n + Number(x.balance || 0), 0);
        return `<div class="al-at">${esc(t("на {date}", { date: dm(d) + ", " + timeOf(b.fetched_at) }))}</div>${av != null && Math.abs(av - bal) > 0.005 ? `<div class="al-at">${esc(t("доступно {n}", { n: money(av) }))}</div>` : ""}`;
      };
      // Минус на счёте с лимитом — взятый кредит (Оля, 01.01.2027: «Подпиши лимит»). Лимит банк отдельно не шлёт: это «доступно» минус остаток, число пишем, только если оно круглое (иначе в нём ещё и заблокированные суммы).
      const credit = (rows) => {
        if (f.to && f.to < isoToday()) return "";
        const r = rows.filter((b) => b.available != null && Number(b.available) - Number(b.balance || 0) >= 0.01); if (!r.length || r.some((b) => b.currency !== r[0].currency)) return "";
        const lim = r.map((b) => Math.round((Number(b.available) - Number(b.balance || 0)) * 100) / 100), ok = lim.every((n) => n >= 1000 && n % 1000 === 0), n = { n: nf0.format(lim.reduce((x, y) => x + y, 0)) };
        const txt = r.some((b) => Number(b.balance) < 0) ? (ok ? t("взят кредит, лимит {n}", n) : t("взят кредит")) : ok ? t("кредитный лимит {n}", n) : "";
        return txt ? `<span class="al-cr">${esc(txt)}</span>` : "";
      };
      const allMiss = all.length ? notIn(pending.concat(all)) : "";
      $("#curTotals").innerHTML = `<div class="tb-label">${I.wallet} ${esc(t(pendingError ? "Остатки загруженных счетов" : "Всего на счетах") + (allMiss ? " · " + allMiss : ""))}</div>
        <div class="tb-sums">${curs.map((c) => `<div class="tb-sum num">${money(byCur[c].bal)}<span class="cur">${esc(cur(c))}</span></div>`).join("") || (partial ? '<div class="tb-sum num">—</div>' : `<div class="tb-sum num">${money(0)}<span class="cur">₴</span></div>`)}</div>
        <div class="tb-meta">${accN(all.length + pending.length)}${listCo ? "" : ((n) => ` · ${n} ${pl("организация|организации|организаций", n)}`)(new Set(all.concat(pending).map((b) => b.company_code)).size)}
          ${missBanks(pending).map((n) => ` · <span class="flag wait">${esc(t("{b} не прислал остаток: {n}", { b: shortBank(n), n: accN(pending.filter(bankIs(n)).length) }))}</span>`).join("")}
          ${pendingError ? ` <span class="flag wait">${esc(t("Не удалось проверить список подключённых счетов"))}</span>` : ""}
          ${hasP ? curs.map((c) => `<div class="tb-flow num">+${money(byCur[c].i)} · −${money(byCur[c].e)} ${esc(cur(c))} ${esc(periodName())}${since(all) ? " · " + esc(since(all)) : ""}</div>`).join("") : ""}</div>`;
      const amt = (v, sign, cls) => v == null ? `<span class="faint">—</span>` : `<span class="num ${cls || ""}">${sign || ""}${money(v)}</span>`;
      const zeroAmt = `<span class="faint">0</span>`, dots = `<span class="faint">…</span>`, dash = `<span class="faint">—</span>`;
      const lastTxt = (st, b) => !st.last_op_date ? t(b && isAB(b) ? "Нет загруженных операций" : "Операций ещё не было")
        : (st.last_op_date === isoToday() ? t("сегодня") : st.last_op_date === addDays(isoToday(), -1) ? t("вчера") : fmtD(st.last_op_date)) + (st.last_op_at ? ", " + timeOf(st.last_op_at) : "");
      const opsTxt = (n) => hasP ? esc(nf0.format(n) + " " + pl("операция|операции|операций", n)) : ""; // период назван наверху
      const copyBtn = (b) => `<b class="al-tail num" title="${esc(ibanFull(b.account))}">${esc(String(b.account || "").slice(-4))}</b><button type="button" class="copy" data-copy="${esc(b.account)}" title="${t("Скопировать номер счёта")}">${I.copy}</button>`;
      // Суммы набора счетов по валютам: валюты не складываются, у каждой своя строка в ячейке.
      const sums = (rows) => curs.filter((c) => rows.some((b) => b.currency === c)).map((c) => {
        const r = rows.filter((b) => b.currency === c), s = (k) => r.reduce((n, b) => n + Number(P(b)[k] || 0), 0);
        return { c, open: r.some((b) => P(b).opening == null) ? null : s("opening"), inc: s("income"), exp: s("expense"),
          close: hasP ? (r.some((b) => P(b).account && P(b).closing == null) ? null : s("closing")) : r.reduce((n, b) => n + Number(b.balance || 0), 0) };
      });
      const cells = (rows, none, note) => {
        const S = sums(rows), col = (f) => S.map((x) => `<div>${f(x)}</div>`).join("") || dash;
        const inc = (x) => x.inc ? amt(x.inc, "+", "in-text") : zeroAmt, exp = (x) => x.exp ? amt(x.exp, "−", "out-text") : zeroAmt;
        return `<div class="al-num al-open" data-l="${esc(t("На начало"))}">${hasP || !S.length ? col((x) => amt(x.open)) : dots}</div>
          <div class="al-num" data-l="${esc(t("Пришло"))}">${hasP || !S.length ? col(inc) : dots}${hasP && since(rows) ? `<div class="al-at">${esc(since(rows))}</div>` : ""}</div>
          <div class="al-num" data-l="${esc(t("Ушло"))}">${hasP || !S.length ? col(exp) : dots}</div>
          <div class="al-num al-close" data-l="${esc(t("На конец"))}">${col((x) => amt(x.close) + `<span class="cur">${esc(cur(x.c))}</span>`).replace(dash, none || dash)}${note && S.length ? `<div class="al-only">${esc(note)}</div>` : ""}${atNote(rows)}</div>
          ${hasP && S.length ? `<div class="al-flow">${S.map((x) => `<span>${esc(t("На начало"))} ${amt(x.open)}</span>${x.inc ? `<span>${amt(x.inc, "+", "in-text")}</span>` : ""}${x.exp ? `<span>${amt(x.exp, "−", "out-text")}</span>` : ""}`).join("")}</div>` : ""}`;
      };
      const totalRow = (rows, sub, note) => curs.map((c) => {
        const r = rows.filter((b) => b.currency === c);
        return !r.length || r.length < 2 && !note ? "" : `<div class="al-row al-total"><div class="al-acc"><div class="al-name"><b>${t("Итого")} · ${esc(c)}</b></div><div class="al-sub">${sub(r)}</div></div>${cells(r, "", note)}<div class="al-last"></div><span></span></div>`;
      }).join("");
      const headRow = (name) => `<div class="al-head"><span>${name}</span><span>${t("На начало")}</span><span>${t("Пришло")}</span><span>${t("Ушло")}</span><span>${t("На конец")}</span><span>${t("Последняя операция")}</span><span></span></div>`;
      const listErr = `<div class="card empty"><h3>${esc(t("Не удалось проверить список подключённых счетов"))}</h3></div>`;
      const noAcc = `<div class="card empty"><div class="big">${I.bank}</div><h3>${t("Счетов пока нет")}</h3><p>${t("Они появятся после первой загрузки из банка.")}</p></div>`;
      const wire = () => {
        $$("[data-copy]", box).forEach((b) => b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); copyText(b.dataset.copy); });
        $$("[data-open-co]", box).forEach((b) => b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); Cps.peekCompany(b.dataset.openCo); });
      };

      // Снаружи: владельцы. Скрытых здесь нет: в сумму строки входят все счета владельца, и нулевые, и неактивные.
      if (!listCo) {
        const own = new Map();
        all.concat(pending).forEach((b) => { const k = String(b.company_code || ""); if (!own.has(k)) own.set(k, []); own.get(k).push(b); });
        const nameOf = (k, r) => companyOf(k).name || r[0].company || "";
        const isFop = (k, r) => /^\d{10}$/.test(k) || /^ФОП/i.test(nameOf(k, r));
        const list = [...own].sort(([a, x], [b, y]) => isFop(a, x) - isFop(b, y) || nameOf(a, x).localeCompare(nameOf(b, y), "uk"));
        // На телефоне без «ТОВ/ФОП» (они в заголовке группы) и без отчества; если так совпали двое, имя остаётся полным.
        const parts = (k, r) => { const m = /^(ТОВ |ФОП )?(.*)$/i.exec(nameOf(k, r)), w = m[2].split(" "); return isFop(k, r) && w.length === 3 ? [m[1] || "", w[0] + " " + w[1], " " + w[2]] : [m[1] || "", m[2], ""]; };
        const same = {}; list.forEach(([k, r]) => { const n = parts(k, r)[1]; same[n] = (same[n] || 0) + 1; });
        const x = (v) => v ? `<span class="al-x">${esc(v)}</span>` : "";
        const ownerRow = ([k, r]) => {
          const co = companyOf(k), got = r.filter((b) => !b.missing_balance), [pre, short, rest] = parts(k, r);
          // пометки счетов, которыми пользуются; «без движений» — забота страницы владельца
          const flags = [...new Map(got.filter((b) => !isZero(b) || !isIdle(b)).flatMap((b) => accFlags(b, true)).filter(([y]) => y !== "idle").map((y) => [y[1], y])).values()];
          const bk = banksOf(co), bad = bk.filter((y) => y.cls === "bad");
          flags.unshift(...bad.map((y) => ["bad", y.short + ": " + y.text]));
          const banks = [...new Set(r.map((b) => bankOf(b.account)))], href = esc(k ? "#/bank/co/" + encodeURIComponent(k) : accHref(r[0].account));
          const isBad = (n) => bad.some((y) => y.name === n) ? "bad" : "";
          const lastCell = (rows) => {
            const l = rows.map((b) => accStats[b.account] || {}).filter((y) => y.last_op_date).sort((y, z) => String(y.last_op_at || y.last_op_date).localeCompare(String(z.last_op_at || z.last_op_date))).pop() || {}, g = rows.filter((b) => !b.missing_balance);
            return `<div class="al-last"${g.length ? ` title="${opsTxt(g.reduce((n, b) => n + Number(P(b).ops || 0), 0))}"` : ""}><span>${l.last_op_date ? esc(lastTxt(l)) : dash}</span></div>`;
          };
          // Банков больше одного: под организацией строка на каждый банк, у каждого свой остаток
          const cr = banks.length < 2 ? credit(got) : "";
          const byBank = banks.length < 2 ? "" : banks.map((n) => {
            const m = r.filter(bankIs(n)), g = m.filter((b) => !b.missing_balance);
            return `<a class="al-row al-sb" href="${href}"><div class="al-name"><b class="al-co ${isBad(n)}">${esc(shortBank(n))}</b>${credit(g)}</div><div class="al-bk">${accN(m.length)}</div>${cells(g, noBal, notIn(m))}${lastCell(m)}<span class="acc2-go">${I.chevron}</span></a>`;
          }).join("");
          return `<a class="al-row al-owner ${got.every(isZero) ? "zero" : ""}" href="${href}">
            <div class="al-name" title="${esc(nameOf(k, r))}"><b class="al-co">${x(pre)}${esc(short)}${same[short] > 1 ? esc(rest) : x(rest)}</b>${co.id ? `<button type="button" class="copy" data-open-co="${esc(co.id)}" title="${t("Открыть карточку организации")}">${I.open}</button>` : ""}</div>
            <div class="al-bk">${banks.length < 2 ? `<span class="${isBad(banks[0])}">${esc(shortBank(banks[0]))} <b>${r.length}</b></span>` : accN(r.length)}</div>
            ${cells(got, noBal, notIn(r))}
            ${lastCell(r)}
            <span class="acc2-go">${I.chevron}</span>
            ${flags.length || cr ? `<div class="al-fl">${cr}${flags.map(([y, z]) => `<span class="flag ${y}">${esc(z)}</span>`).join("")}</div>` : ""}
          </a>${byBank}`;
        };
        // Сверху ТОВ, ниже ФОП; у каждой группы своя строка с суммой (Оля, 31.12.2026)
        const group = (name, l) => {
          if (!l.length) return "";
          const r = l.flatMap(([, y]) => y);
          return `<div class="al-row al-bank al-grp"><div class="al-name"><b>${name}</b><span>${l.length}</span></div><div class="al-bk">${accN(r.length)}</div>${cells(r.filter((b) => !b.missing_balance), "", notIn(r))}<div class="al-last"></div><span></span></div>${l.map(ownerRow).join("")}`;
        };
        const head = `<div class="al-head"><span>${t("Организация")}</span><span>${t("Банк, счетов")}</span><span>${t("На начало")}</span><span>${t("Пришло")}</span><span>${t("Ушло")}</span><span>${t("Остаток")}</span><span title="${esc(t("Последняя операция"))}">${t("Последняя")}</span><span></span></div>`;
        box.innerHTML = list.length ? `<div class="card al-table al-own al-out">${head}${group(t("ТОВ"), list.filter(([k, r]) => !isFop(k, r)))}${group(t("ФОП"), list.filter(([k, r]) => isFop(k, r)))}</div>` : pendingError ? listErr : noAcc;
        wire();
        return;
      }

      // Внутри: счета владельца. Банков больше одного — у каждого своя строка с суммой, под ней его счета.
      const busy = (b) => Number(P(b).ops || 0) > 0;
      const shown = all.filter((b) => busy(b) || !hidden(b));
      const nHidden = all.length - shown.length;
      const tgl = (key, label) => `<button type="button" class="tgl ${hide[key] ? "on" : ""}" data-hide="${key}" role="switch" aria-checked="${hide[key]}"><span class="tgl-track"><span class="tgl-dot"></span></span>${label}</button>`;
      const bar = `<div class="acc-filter">${tgl("zero", t("Скрыть нулевые"))}${tgl("idle", t("Скрыть неактивные"))}
        ${nHidden ? `<button type="button" class="link-btn hidden-count" id="showAllAcc">${t("Скрыто {n} · показать", { n: nHidden })}</button>` : ""}</div>`;
      // предприятие → банк → счета: строка банка есть всегда, в ней его токен, число счетов и сумма
      const bst = banksOf(companyOf(listCo));
      const banks = [...new Set(bst.map((b) => b.name).concat(all.concat(pending).map((b) => bankOf(b.account))))];
      const row = (b) => {
        const st = accStats[b.account] || {}, miss = !!b.missing_balance;
        const flags = accFlags(b, true).filter(([k]) => !miss || k === "bad");
        const sub = [accFull(b.account_name), b.currency && b.currency !== "UAH" ? b.currency : ""].filter(Boolean).join(" · "), cr = miss ? "" : credit([b]);
        return `<a class="al-row ${!miss && isZero(b) ? "zero" : ""}${Number(P(b).ops || 0) ? "" : " still"}" href="${esc(accHref(b.account))}">
          <div class="al-acc">
            <div class="al-name"><b class="al-co">${esc(shortBank(bankOf(b.account)))}</b>${copyBtn(b)}</div>
            ${sub || cr || flags.length ? `<div class="al-sub">${sub ? `<span>${esc(sub)}</span>` : ""}${cr}${flags.map(([k, x, h]) => `<span class="flag ${k}"${h ? ` title="${esc(h)}"` : ""}>${esc(x)}</span>`).join("")}</div>` : ""}
          </div>
          ${cells(miss ? [] : [b], noBal)}
          <div class="al-last"><span>${esc(lastTxt(st, b))}</span><span class="faint">${miss ? "" : opsTxt(Number(P(b).ops || 0))}</span></div>
          <span class="acc2-go">${I.chevron}</span>
        </a>`;
      };
      const order = (a, b) => (Number(b.balance || 0) !== 0) - (Number(a.balance || 0) !== 0)
        || String((accStats[b.account] || {}).last_op_at || "").localeCompare(String((accStats[a.account] || {}).last_op_at || ""));
      const bankRows = (n) => {
        const at = (x) => bankOf(x.account) === n, mine = all.filter(at), wait = pending.filter(at), vis = shown.filter(at).sort(order).concat(wait.slice().sort(order));
        const hid = mine.length + wait.length - vis.length;
        const st = bst.find((b) => b.name === n), cnt = mine.length + wait.length;
        const sub = [st ? `<span class="al-tok ${st.cls}">${esc(st.text)}</span>` : "", `<span>${accN(cnt)}${hid ? " · " + esc(t("скрыто {n}", { n: hid })) : ""}</span>`].filter(Boolean).join("");
        return `<div class="al-row al-bank"><div class="al-acc"><div class="al-name"><b>${esc(n)}</b></div><div class="al-sub">${sub}</div></div>${cells(mine, wait.length ? noBal : "", notIn(mine.concat(wait)))}<div class="al-last"></div><span></span></div>` + vis.map(row).join("");
      };
      // «Итого» — по всем счетам владельца, как наверху и в его строке снаружи; скрытые названы числом
      const foot = banks.length > 1 || all.filter((b) => shown.includes(b) || !isZero(b)).length > 1 ? totalRow(all, (r) => { const h = r.filter((b) => !shown.includes(b)).length; return accN(r.length) + (h ? " · " + esc(t("скрыто {n}", { n: h })) : ""); }, notIn(all.concat(pending))) : "";
      const allHid = `<div class="card empty"><div class="big">${I.eye}</div><h3>${t("Все счета скрыты")}</h3><p>${t("Нажмите «показать», чтобы увидеть нулевые и неактивные счета.")}</p></div>`;
      box.innerHTML = (all.length ? bar : "") + (shown.length || pending.length || bst.some((b) => b.cls !== "ok") ? `<div class="card al-table al-own al-in">${headRow(t("Счёт"))}${banks.map(bankRows).join("")}${foot}</div>`
        : all.length ? allHid : pendingError ? listErr : noAcc);
      wire();
      $$("[data-hide]", box).forEach((b) => b.onclick = () => { hide[b.dataset.hide] = !hide[b.dataset.hide]; saveHide(); drawList(); });
      const sa = $("#showAllAcc"); if (sa) sa.onclick = () => { hide.zero = false; hide.idle = false; saveHide(); drawList(); };
    }
    function periodName() {
      const p = PERIODS.find(([v]) => v === f.period);
      if (p) return "· " + p[1].toLowerCase();
      const d = (iso) => iso ? new Date(iso + "T12:00:00Z").toLocaleDateString(L.locale, { day: "numeric", month: "short", timeZone: "UTC" }) : "…";
      return "· " + d(f.from) + " – " + d(f.to);
    }

    function drawAccHead() {
      const title = $("#accTitle"); if (!title) return;
      const b = bankAccountList().find((x) => x.account === jAcc);
      if (!b) { title.textContent = t(pendingError ? "Не удалось проверить список подключённых счетов" : "Счёт не найден"); $("#accSub").innerHTML = ""; return; }
      const co = companyOf(b.company_code);
      title.textContent = co.name || b.company || t("Счёт");
      const bk = $("#accBack"); if (bk && b.company_code) { bk.href = "#/bank/co/" + encodeURIComponent(b.company_code); $("span", bk).textContent = t("Все счета организации"); }
      $("#accSub").innerHTML = `${co.id ? `<button type="button" class="copy" id="accCoOpen" title="${t("Открыть карточку организации")}">${I.open}</button><span class="dot-sep"></span>` : ""}<span>${esc(accFull(b.account_name))}</span><span class="dot-sep"></span><span>${esc(bankOf(b.account))}</span><span class="dot-sep"></span>
        <span class="num">${esc(ibanFull(b.account))}</span><button type="button" class="copy" id="copyIban" title="${t("Скопировать номер счёта")}">${I.copy}</button>
        ${b.missing_balance ? `<span class="flag wait">${esc(t("Банк не прислал остаток"))}</span>` : ""}
        ${accFlags(b).map(([k, x, h]) => `<span class="flag ${k}"${h ? ` title="${esc(h)}"` : ""}>${esc(x)}</span>`).join("")}`;
      $("#copyIban").onclick = () => copyText(b.account);
      const o = $("#accCoOpen"); if (o) o.onclick = () => Cps.peekCompany(co.id);
    }

    // «Обновить»: asks the database to load statements now, waits for that run, then redraws.
    let syncing = false;
    function wireSync() {
      const b = $("[data-sync]"); if (!b) return;
      if (syncing) b.classList.add("busy"), b.disabled = true;
      b.onclick = syncNow;
    }
    async function syncNow() {
      if (syncing) return;
      const setBtn = (on) => { const b = $("[data-sync]"); if (!b) return; b.disabled = on; b.classList.toggle("busy", on); $("span", b).textContent = on ? t("Обновляю…") : t("Обновить"); };
      syncing = true; setBtn(true);
      let st = null, ok = false;
      try {
        st = await Api.rpc("bank_refresh_now");
        const asked = st && st.requested_at;
        for (let i = 0; i < 60; i++) {
          await new Promise((r) => setTimeout(r, 5000));
          st = await Api.rpc("bank_sync_state");
          if (st && asked && st.finished_at && new Date(st.finished_at) >= new Date(asked)) { ok = true; break; }
        }
      } catch (_) { syncing = false; setBtn(false); toast(t("Не получилось. Попробуйте ещё раз.")); return; }
      syncing = false; setBtn(false);
      if (state.route !== "bank") return;
      if (ok) { await loadTop(true); if (mode !== "list") jReload(true); lastSync(); toast(t("Выписки обновлены")); }
      else toast(t("Банк отвечает долго. Выписки появятся сами, как только загрузятся."));
    }

    async function loadTop(silent) {
      const rid = ++topReqId;
      try {
        const [bal, stats, connected] = await Promise.all([
          Api.select("site_balances", [["select", "*"], ["order", "balance.desc.nullslast"]]),
          Api.select("site_account_stats", [["select", "*"]]),
          Api.select("bank_connections", [["select", "id,account,name,provider,company_id,last_error,last_error_at,last_ok_at"]]).catch(() => null)
        ]);
        await state.companiesReady;
        if (rid !== topReqId || state.route !== "bank") return;
        const rows = Array.isArray(bal.data) ? bal.data : [];
        // Keep only the connection identifiers and display mapping already allowed by the server.
        connectionListOK = !!connected && Array.isArray(connected.data);
        bankConnections = connectionListOK ? connected.data.filter(c => c.id && c.account) : [];
        balances = rows.filter(b => b.balance != null);
        accErr = Object.fromEntries(((connected && Array.isArray(connected.data) && connected.data) || []).filter((c) => c.last_error && !(c.last_ok_at && c.last_ok_at > (c.last_error_at || ""))).map((c) => [c.account, String(c.last_error)]));
        const model = pendingAccounts(connected && Array.isArray(connected.data) ? connected.data : [], balances, state.companies);
        const knownNull = rows.filter(b => b.balance == null).map(b => ({...b, missing_balance: true}));
        pendingBalances = [...knownNull, ...model.pending.filter(b => !knownNull.some(n => n.account === b.account))];
        pendingError = !connected || !Array.isArray(connected.data) || model.incomplete;
        if (mode === "list") { try { await loadPeriod(); } catch (_) { /* rows show without period figures */ } }
        if (rid !== topReqId) return;
        accStats = Object.fromEntries(stats.data.map((x) => [x.account, x]));
        topFor = (Api.user && Api.user.id) || "";
        if (!$("#main") || state.route !== "bank") return;
        if (mode === "list") { drawList(); }
        else if (mode === "acc") { drawAccHead(); jDraw(); }
        const last = state.companies.map((c) => c.last_success_at).filter(Boolean).sort().pop();
        const up = $("#updated"); if (up) up.textContent = t("Обновлено {ago}", { ago: ago(last) });
      } catch (e) {
        if (rid !== topReqId || state.route !== "bank") return;
        balances = []; pendingBalances = []; bankConnections = []; connectionListOK = false; pendingError = true; topFor = "";
        if (mode !== "list") { if (mode === "acc") { drawAccHead(); jDraw(); } return; }
        if ($("#curTotals")) $("#curTotals").innerHTML = `<div class="tb-label">${esc(t("Не удалось загрузить счета"))}</div>`;
        { const g = $("#accGroups"); if (g) g.innerHTML = `<div class="card empty"><div class="big">${I.x}</div><h3>${t("Не удалось загрузить счета")}</h3><p>${t("Проверьте интернет и обновите страницу.")}</p></div>`; return; }
      }
    }

    function skeletonRows() {
      return Array.from({ length: 6 }, () => `<div class="op"><div class="sk op-ava"></div><div><div class="sk sk-line"></div><div class="sk sk-line short"></div></div><div class="sk sk-sum"></div></div>`).join("");
    }

    // Every list of «Банк» operations is the journal now (all accounts, or one account).
    function renderOps() { return jDraw(); }

    // Acquiring: the shop and terminal of a card payment. «Статья»: what an expense is for, remembered by counterparty.
    const acq = new Map(), itm = new Map(), asked = new Set();
    let bItems = null, bPoints = null;
    const BERR = { not_allowed: t("Нет прав на это действие."), bad_point: t("Выберите магазин из списка."), bad_terminal: t("Номер терминала: латинские буквы и цифры, от 4 знаков."),
      not_acq: t("Это не платёж эквайринга."), bad_item: t("Выберите статью затрат."), not_found: t("Запись не найдена. Обновите страницу."),
      locked: t("Ведомость отправлена на утверждение, менять нельзя. Сначала верните её в черновик."), no_rate: t("У кого-то есть часы, но нет ставки. Укажите ставку в карточке сотрудника."),
      bad_amount: t("Сумма не может быть меньше нуля."), bad_status: t("Статус ведомости уже изменился. Обновите страницу.") };
    const bErr = (e) => { const g = glErr(e); if (g) return g; const m = String((e && e.message) || ""); const k = Object.keys(BERR).find((x) => m.includes(x)); return k ? BERR[k] : /fetch|network/i.test(m) ? t("Нет связи с сервером. Проверьте интернет.") : t("Не получилось. Попробуйте ещё раз."); };
    async function bankItems() {
      if (bItems) return bItems;
      try { const { data } = await Api.select("expense_items", [["select", "*"], ["order", "sort.asc"]]); bItems = Array.isArray(data) ? data : []; } catch (_) { bItems = []; }
      return bItems;
    }
    const bItemName = (id) => { const i = (bItems || []).find((x) => String(x.id) === String(id)); return i ? (i["name_" + L.lang] || i.name_ru) : ""; };
    const bItemOpts = (sel) => `<option value="">${esc(t("Не выбрана"))}</option>` + (bItems || []).filter((i) => i.active || String(i.id) === String(sel))
      .map((i) => `<option value="${i.id}"${String(i.id) === String(sel) ? " selected" : ""}>${esc(i["name_" + L.lang] || i.name_ru)}</option>`).join("") + `<option value="__new">${esc(t("+ Новая статья"))}</option>`;
    async function bankPoints() {
      if (bPoints) return bPoints;
      try { const r = await Api.rpc("cash_points_list"); bPoints = (r && r.points) || []; } catch (_) { bPoints = []; }
      return bPoints;
    }
    const shopText = (a) => [a.shop_no ? ttNo(a.shop_no) : "", a.point || ""].filter(Boolean).join(" · ");
    function extraMeta(o) {
      let h = "";
      const a = acq.get(o.id);
      if (a) h += a.point_id
        ? `<span class="acq-tag">${I.store}<span>${esc(shopText(a))}</span>${a.terminal ? `<span class="num acq-term">${esc(t("терм."))} ${esc(a.terminal)}</span>` : ""}</span>`
        : `<span class="acq-none">${esc(t("Привязать к точке"))}${a.bank_name ? " · " + esc(a.bank_name) : ""}</span>`;
      const it = itm.get(o.id);
      if (it) h += `<span class="item-tag">${esc(bItemName(it))}</span>`;
      return h;
    }
    // After the list is drawn: ask once for the shops and items of the rows on screen, then draw again.
    async function enrich() {
      const ids = ops.map((o) => o.id).filter((id) => !asked.has(id));
      if (!ids.length) return;
      ids.forEach((id) => asked.add(id));
      const out = new Set(ops.filter((o) => o.direction === "D").map((o) => o.id));
      let got = false;
      for (let i = 0; i < ids.length; i += 200) {
        const part = ids.slice(i, i + 200), pexp = part.filter((x) => out.has(x));
        try {
          const [a, b] = await Promise.all([Api.rpc("bank_acq_info", { p: { ids: part } }), pexp.length ? Api.rpc("bank_tx_items_of", { p: { ids: pexp } }) : []]);
          (Array.isArray(a) ? a : []).forEach((x) => { acq.set(x.id, x); got = true; });
          if (Array.isArray(b) && b.length) { await bankItems(); b.forEach((x) => { itm.set(x.id, x.item_id); got = true; }); }
        } catch (_) { /* the list stays without these marks */ }
      }
      if (got && state.route === "bank") renderOps();
    }
    const refresh = () => { asked.clear(); itm.clear(); if (state.route === "bank") enrich(); };
    const askBox = (q, btns) => `<div class="ask-box"><div class="ask-q">${esc(q)}</div><div class="ask-btns">${btns.map(([k, n, primary]) => `<button type="button" class="btn btn-sm${primary ? " btn-primary" : ""}" data-ans="${k}">${esc(n)}</button>`).join("")}</div></div>`;

    // In the payment card: «Эквайринг» (shop, terminal, re-binding) and «Статья».
    async function extraDetail(o, box) {
      let a = null, ti = null;
      try {
        const [ai, it] = await Promise.all([
          Api.rpc("bank_acq_info", { p: { ids: [o.id] } }),
          o.direction === "D" ? Api.rpc("bank_tx_item", { p: { tx: o.id } }) : null,
          o.direction === "D" ? bankItems() : null]);
        a = (Array.isArray(ai) && ai.find((x) => x.id === o.id)) || null; ti = it;
        if (a && (isOwnerRole() || (state.view || state.sections).includes("cash"))) await bankPoints();
      } catch (_) { return; }
      if (!box.isConnected) return;
      if (a) acq.set(o.id, a);
      if (ti) { if (ti.item_id) itm.set(o.id, ti.item_id); else itm.delete(o.id); }
      const row = (k, v) => v ? `<dl class="kv"><dt>${esc(k)}</dt><dd><span>${esc(v)}</span></dd></dl>` : "";
      let h = "";
      if (a) {
        const pts = bPoints || [];
        const cities = [...new Set(pts.map((p) => p.city || ""))];
        const opts = cities.map((c) => `<optgroup label="${esc(c || t("Без города"))}">${pts.filter((p) => (p.city || "") === c).map((p) => `<option value="${esc(p.id)}"${p.id === a.point_id ? " selected" : ""}>${esc(p.name)}${p.active === false ? " · " + esc(t("закрыта")) : ""}</option>`).join("")}</optgroup>`).join("");
        h += `<div class="d-section">${t("Эквайринг")}</div>
          ${row(t("Точка в банке"), a.bank_name)}
          ${row(t("Терминал"), a.terminal || t("неизвестен"))}
          <dl class="kv"><dt>${esc(t("Магазин"))}</dt><dd>${a.shop_cp ? `<button type="button" class="link-btn" data-shop="${a.shop_cp}">${esc(shopText(a))}</button>${a.city ? `<span class="muted"> · ${esc(a.city)}</span>` : ""}` : `<span class="acq-none">${esc(t("Не привязан"))}</span>`}</dd></dl>
          ${a.manual ? `<div class="field-note">${esc(t("Этот платёж привязан к магазину вручную."))}</div>` : ""}
          ${pts.length ? `<div class="field acq-fix"><label for="dPoint">${a.point_id ? t("Перепривязать к магазину") : t("Привязать к магазину")}</label><select class="select input" id="dPoint"><option value="">${esc(t("Выберите магазин"))}</option>${opts}</select></div><div id="dPointAsk"></div>` : ""}`;
      }
      if (ti) {
        const src = ti.source === "manual" ? t("Выбрано вручную{w}", { w: ti.set_by ? ": " + ti.set_by : "" })
          : ti.source === "rule" ? (ti.by === "acq" ? t("Запомнено для точки «{n}»", { n: ti.label || "" }) : t("Запомнено для контрагента «{n}»", { n: ti.label || "" }))
          : ti.source === "kept" ? t("Оставлена как была до смены правила")
          : t("Не выбрана. Выберите, и для этого контрагента запомню.");
        h += `<div class="d-section">${t("Статья")}</div>
          <div class="field"><select class="select input" id="dItem">${bItemOpts(ti.item_id)}</select><div class="field-note" id="dItemNote">${esc(src)}</div></div><div id="dItemAsk"></div>`;
      }
      box.innerHTML = h;
      const sh = $("[data-shop]", box); if (sh) sh.onclick = () => Cps.peek(Number(sh.dataset.shop));
      const ps = $("#dPoint", box);
      if (ps) ps.onchange = () => {
        const ask = $("#dPointAsk", box); const pid = ps.value;
        if (!pid) { ask.innerHTML = ""; return; }
        const pn = ((bPoints || []).find((p) => p.id === pid) || {}).name || "";
        const q = a.terminal ? t("Перепривязать терминал {t} к магазину {p}?", { t: a.terminal, p: pn }) : t("Привязать точку «{n}» к магазину {p}?", { n: a.bank_name || "", p: pn });
        ask.innerHTML = askBox(q, [["link", a.terminal ? t("Да, терминал") : t("Да, всегда"), true], ["one", t("Только этот платёж")], ["no", t("Отмена")]]);
        ask.onclick = async (e) => {
          const b = e.target.closest("[data-ans]"); if (!b) return;
          if (b.dataset.ans === "no") { ask.innerHTML = ""; ps.value = ""; return; }
          $$("button", ask).forEach((x) => { x.disabled = true; });
          try {
            const r = await Api.rpc("bank_acq_bind", { p: { tx: o.id, point: pid, scope: b.dataset.ans } });
            const na = (Array.isArray(r) && r.find((x) => x.id === o.id)) || null;
            if (b.dataset.ans === "link") [...acq.keys()].forEach((k) => { const x = acq.get(k); if (x.bank_name === a.bank_name || (a.terminal && x.terminal === a.terminal)) { acq.delete(k); asked.delete(k); } });
            if (na) acq.set(o.id, na);
            toast(b.dataset.ans === "link" ? t("Запомнила: дальше эти платежи идут в «{p}»", { p: pn }) : t("Платёж привязан к «{p}»", { p: pn }));
            renderOps(); extraDetail(o, box);
          } catch (ex) { toast(bErr(ex)); $$("button", ask).forEach((x) => { x.disabled = false; }); }
        };
      };
      const is = $("#dItem", box);
      if (is) is.onchange = async () => {
        if (is.disabled) return;
        let v = is.value;
        if (v === "__new") {
          const n = (prompt(t("Название новой статьи затрат"), "") || "").trim();
          if (!n) { is.value = ti.item_id ? String(ti.item_id) : ""; return; }
          is.disabled = true;
          try { v = String(await Api.rpc("expense_item_add", { p: { name: n } })); bItems = null; await bankItems(); is.innerHTML = bItemOpts(v); is.value = v; }
          catch (ex) { is.disabled = false; toast(bErr(ex)); is.value = ti.item_id ? String(ti.item_id) : ""; return; }
        }
        is.disabled = true;
        let r;
        try {
          r = await Api.rpc("bank_tx_item_set", { p: { tx: o.id, item: v ? Number(v) : null } });
        } catch (ex) {
          is.value = ti.item_id ? String(ti.item_id) : "";
          is.disabled = false;
          toast(bErr(ex));
          return;
        }
        if (r && r.item_id) itm.set(o.id, r.item_id); else itm.delete(o.id);
        if (state.route === "bank") renderOps();
        if (state.route === "home") $(".ar-panel")?.onreviewchange?.();
        if (!box.isConnected) return;
        ti = r || {};
        is.innerHTML = bItemOpts(ti.item_id);
        is.value = ti.item_id ? String(ti.item_id) : "";
        is.disabled = false;
        $("#dItemNote", box).textContent = ti.source === "manual" ? t("Выбрано вручную{w}", { w: ti.set_by ? ": " + ti.set_by : "" }) : t("Не выбрана");
        updateBankPostings(o);
        {
          const ask = $("#dItemAsk", box);
          ask.innerHTML = "";
          ask.onclick = null;
          if (r && Number(r.others) > 0) {
            const q = (r.by === "acq" ? t("Переписать и прошлые платежи этой точки без ручной статьи?") : t("Переписать и прошлые платежи этого контрагента без ручной статьи?")) + " " + t("Таких {n}.", { n: nf0.format(r.others) });
            ask.innerHTML = askBox(q, [["yes", t("Да, переписать"), true], ["no", t("Нет, только новые")]]);
            ask.onclick = async (e) => {
              const b = e.target.closest("[data-ans]"); if (!b) return;
              if (is.disabled) return;
              is.disabled = true;
              $$("button", ask).forEach((x) => { x.disabled = true; });
              try {
                await Api.rpc("bank_item_rule", { p: { tx: o.id, past: b.dataset.ans === "yes" } });
                if (state.route === "home") $(".ar-panel")?.onreviewchange?.();
                toast(b.dataset.ans === "yes" ? t("Прошлые платежи переписаны, новые пойдут так же") : t("Прошлые остались как были, новые пойдут так"));
                refresh(); extraDetail(o, box);
              } catch (ex) { toast(bErr(ex)); $$("button", ask).forEach((x) => { x.disabled = false; }); }
              finally { is.disabled = false; }
            };
          } else {
            toast(v ? t("Статья сохранена и запомнена") : t("Статья убрана"));
            refresh(); extraDetail(o, box);
          }
        }
      };
    }

    function updateBankPostings(o) {
      if (!$("#dGl")) return;
      glBlock($("#dGl"), { tx: o.id }, isOwnerRole() || accEdit("bank.journal"), (acc) => { const x = ops.find((y) => String(y.id) === String(o.id)); if (x) { x.acc = acc; renderOps(); } });
    }
    const askOp = (o) => ({ no: o.doc_no ? docNo("bank", o.doc_no) : "", at: o.op_date, sum: (o.direction === "C" ? "+" : "−") + money(o.amount) + " " + cur(o.currency), who: o.counterparty, co: o.company, dir: o.direction === "C" ? "in" : "out" });
    async function detail(id) {
      openDrawer(`<div class="d-hero"><div class="sk op-ava"></div><div class="sk sk-line"></div></div>`);
      try {
        const { data } = await Api.select("site_operations", [["select", "*"], ["id", "eq." + id]]);
        const o = data[0]; if (!o) { closeDrawer(); return; }
        const inc = o.direction === "C";
        const row = (k, v, copy, open) => v ? `<dl class="kv"><dt>${esc(k)}</dt><dd><span>${esc(v)}</span>${open ? `<button class="copy" data-open="${esc(open)}" title="${t("Открыть карточку")}">${I.open}</button>` : ""}${copy ? `<button class="copy" data-copy="${esc(v)}" title="${t("Скопировать")}">${I.copy}</button>` : ""}</dd></dl>` : "";
        const coId = companyOf(o.company_code).id;
        $("#drawerBody").innerHTML = `
          <div class="d-hero">
            <div class="op-ava ${inc ? "in" : "out"}">${esc(initials(o.counterparty))}</div>
            <div class="d-amount num ${inc ? "in" : ""}">${inc ? "+" : "−"}${money(o.amount)} ${esc(cur(o.currency))}</div>
            <div class="d-sub">${o.doc_no ? `<b class="doc-no">${esc(docNo("bank", o.doc_no))}</b> · ` : ""}${inc ? t("Приход") : t("Расход")} · ${esc(longDate(o.op_date))}${o.op_at ? ", " + esc(timeOf(o.op_at)) : ""}</div>
            ${o.purpose ? `<div class="d-purpose">${esc(o.purpose)}</div>` : ""}
          </div>
          <div id="dExtra"></div>
          <div id="dGl"></div>
          <div class="d-section">${t("Контрагент")}</div>
          ${row(t("Название"), o.counterparty, true, o.counterparty_id ? "cp:" + o.counterparty_id : "")}
          ${row(t("Код ЕДРПОУ / ИНН"), o.counterparty_code, true)}
          ${row(t("Счёт"), o.counterparty_account, true)}
          ${row(t("Банк"), o.counterparty_bank)}
          <div class="d-section">${t("Наш счёт")}</div>
          ${row(t("Организация"), o.company, false, coId ? "co:" + coId : "")}
          ${row(t("Счёт"), o.account, true, o.account ? "acc:" + o.account : "")}
          ${row(t("Название счёта"), o.account_name ? accKind(o.account_name) + " · " + o.account_name : "")}
          <div class="d-section">${t("Документ")}</div>
          ${row(t("Номер в учёте"), docNo("bank", o.doc_no), true)}
          ${row(t("Номер в банке"), o.doc_number, true)}
          ${row(t("Референс банка"), o.bank_ref, true)}
          ${row(t("Сумма в гривнах"), o.amount_uah != null && o.currency !== "UAH" ? money(o.amount_uah) + " ₴" : "")}
          ${row(t("Статус"), o.status === "r" ? t("Проведена") : o.status)}`;
        $$("[data-copy]", $("#drawerBody")).forEach((b) => b.onclick = () => copyText(b.dataset.copy));
        $$("[data-open]", $("#drawerBody")).forEach((b) => b.onclick = () => {
          const v = b.dataset.open, k = v.slice(0, v.indexOf(":")), id = v.slice(v.indexOf(":") + 1);
          if (k === "cp") Cps.peek(id); else if (k === "co") Cps.peekCompany(id); else if (k === "acc") { closeDrawer(); location.hash = accHref(id); }
        });
        extraDetail(o, $("#dExtra"));
        updateBankPostings(o);
        askRec("bank", askOp(o));
      } catch (e) {
        $("#drawerBody").innerHTML = `<div class="empty"><h3>${t("Не удалось открыть операцию")}</h3></div>`;
      }
    }

    /* ---------- «Журнал банковских документов»: every payment of every account, one line each, newest first ---------- */
    const jf = { q: "", dir: "", acc: "", period: "today", from: "", to: "", cos: [], accs: [], items: [], cp: null, amin: "", amax: "" };
    [jf.from, jf.to] = periodRange(jf.period);
    let jSum = null, jBusy = false, jPickOff = null, journalScope = "";
    const jNum = (v) => { const s = String(v || "").replace(/\s/g, "").replace(",", "."); return s === "" ? null : Number(s); };
    const jAny = () => !!(jf.dir || jf.acc || jf.q || jf.cos.length || jf.accs.length || jf.items.length || jf.cp || jf.amin || jf.amax);
    function jArgs(off, lim) {
      const p = { off, lim };
      ["from", "to", "dir", "acc", "q", "amin", "amax"].forEach((k) => { if (jf[k]) p[k] = jf[k]; });
      ["cos", "accs", "items"].forEach((k) => { if (jf[k].length) p[k] = jf[k]; });
      if (jf.cp) { if (jf.cp.id) p.cp = jf.cp.id; else p.cpn = jf.cp.name; }
      if (jAcc) { p.accs = [jAcc]; delete p.cos; }
      return p;
    }
    // Clears the journal's selections (not the period): the account page and the journal of all accounts keep their own.
    function jClear() { Object.assign(jf, { q: "", dir: "", acc: "", cos: [], accs: [], items: [], cp: null, amin: "", amax: "" }); jPer = null; }
    let jPer = null; // the account's opening / closing for the journal's period
    async function jLoadPer() {
      if (!jAcc) { jPer = null; return; }
      const key = jAcc + "|" + (jf.from || "") + "|" + (jf.to || "");
      try {
        const res = await Api.rpc("site_account_period", { p_from: jf.from || null, p_to: jf.to || null });
        if (key !== jAcc + "|" + (jf.from || "") + "|" + (jf.to || "")) return;
        jPer = (res || []).find((r) => r.account === jAcc) || null;
      } catch (_) { jPer = null; }
    }
    function renderJournal(main, acc, cmpCompany = "", cmpPeriod = null) {
      const scope = JSON.stringify([acc || "", cmpCompany || ""]);
      if (scope !== journalScope || (acc || "") !== jAcc) { jAcc = acc || ""; journalScope = scope; jClear(); }
      if (!jAcc && cmpCompany) jf.cos = [cmpCompany];
      main.innerHTML = jAcc ? `
        <div class="page-head fade-in acc-head">
          <div><a class="back-link" id="accBack" href="#/bank">${I.back}<span>${t("Банк")}</span></a>
            <h1 class="page-title" id="accTitle">${t("Счёт")}</h1><div class="page-sub" id="accSub"></div></div>
          <div class="bj-acts"><button class="btn" id="exportBtn">${I.download}${t("Скачать")}</button></div>
        </div>
        <div class="r-flt fade-in" id="bjFlt"></div>
        <div class="bj-tot" id="bjTot"></div>
        <div id="bjList"><div class="card journal">${skeletonRows()}</div></div>` : `
        <div class="page-head fade-in">
          <div><h1 class="page-title">${t("Журнал банковских документов")}</h1><div class="page-sub"><span class="live"></span><span id="updated">${t("Загружаем…")}</span><button type="button" class="sync-btn" data-sync title="${t("Загрузить выписки из банка прямо сейчас")}">${I.sync}<span>${t("Обновить")}</span></button></div></div>
          <div class="bj-acts"><button class="btn" id="exportBtn">${I.download}${t("Скачать")}</button><a class="btn btn-lit" href="#/bank" aria-pressed="true" title="${esc(t("Нажато: журнал. Нажмите, чтобы вернуться к счетам по организациям"))}">${I.layers}${t("Журнал банковских документов")}</a></div>
        </div>
        <div class="r-flt fade-in" id="bjFlt"></div>
        <div class="bj-tot" id="bjTot"></div>
        <div id="bjList"><div class="card journal">${skeletonRows()}</div></div>`;
      $("#exportBtn").onclick = jExport;
      wireSync();
      jFilters();
      if (jAcc && topFor && topFor === (Api.user && Api.user.id)) drawAccHead();
      const marker = $("#bjFlt"), hash = location.hash, account = jAcc;
      const top = loadTop();
      jReload();
      if ((isOwnerRole() || state.accountant || state.director) && accView('bank.journal') && window.mountOwnerBankComparison) top.then(() => {
        if (!marker.isConnected || location.hash !== hash || state.route !== "bank") return;
        const con = topFor && topFor === (Api.user && Api.user.id) ? bankConnections : [];
        const co = cmpCompany && companyOf(cmpCompany);
        const level = account ? "account" : cmpCompany ? "company" : "all";
        const candidates = con.filter(c => account ? c.account === account : cmpCompany ? co && co.id && String(c.company_id) === String(co.id) : true);
        const refs = (account && candidates.length !== 1 ? [] : candidates).map(c => "bank:" + c.id);
        const meta = Object.fromEntries(con.map(c => {
          const b = bankAccountList().find(x => x.account === c.account) || {};
          return ["bank:" + c.id, {provider: c.provider, history_from: b.history_from, last_op_date: (accStats[c.account] || {}).last_op_date}];
        }));
        const companyName = connectionListOK && co && co.name && state.companies.filter(c => c.name === co.name).length === 1 ? co.name : "";
        const cmpKey = JSON.stringify([Api.user?.id, level, account || cmpCompany]);
        const nav = { level, refs, companyName, meta, period: cmpPeriod, preferred:cmpSelected.get(cmpKey),
          getPeriod: () => ({from:jf.from,to:jf.to}),
          autoOpen: !account || isAB({account, provider: candidates[0]?.provider}),
          onPeriod: (from, to) => { if (marker.isConnected && from && to && from <= to) { Object.assign(jf, {period: "custom", from, to}); inheritPeriod(f, jf); } },
          onAccount: (ref) => {
            if (!marker.isConnected) return;
            cmpSelected.set(cmpKey, ref);
            if (account) return;
            const c = con.find(x => "bank:" + x.id === ref);
            if (c) jf.accs = [c.account]; else jf.accs = [];
          },
          onBankOnly: () => { if (marker.isConnected) {jFilters(); jReload();} }
        };
        window.mountOwnerBankComparison(main, Api, L.lang, isoToday, account, nav);
      });
      pageTimer = setInterval(() => { if (document.visibilityState === "visible") { loadTop(true); jReload(true); } }, 5 * 60 * 1000);
    }
    async function jReload(silent) {
      const id = ++reqId;
      if (!silent) { const b = $("#bjList"); if (b) b.classList.add("al-busy"); }
      try {
        const [r] = await Promise.all([Api.rpc("bank_journal", { p: jArgs(0, PAGE) }), jLoadPer()]);
        if (id !== reqId) return;
        ops = (r && r.rows) || []; total = Number((r && r.count) || 0); jSum = r;
      } catch (e) {
        if (id !== reqId) return;
        ops = []; total = 0; jSum = null; toast(bErr(e));
      }
      const b = $("#bjList"); if (b) b.classList.remove("al-busy");
      jDraw();
    }
    async function jMore(btn) {
      if (jBusy) return; jBusy = true; btn.disabled = true; btn.textContent = t("Загружаем…");
      const id = reqId;
      try { const r = await Api.rpc("bank_journal", { p: jArgs(ops.length, PAGE) }); if (id === reqId) { ops = ops.concat((r && r.rows) || []); jDraw(); } }
      catch (e) { toast(bErr(e)); btn.disabled = false; }
      finally { jBusy = false; }
    }
    function jDraw() {
      const tot = $("#bjTot"), box = $("#bjList"); if (!box || !tot) return;
      const s = jSum;
      const ab = jAcc ? balances.find((x) => x.account === jAcc) : null, ac = ab ? " " + cur(ab.currency) : "";
      const missing = !!(jAcc && pendingBalances.some(b => b.account === jAcc));
      const unresolved = !!(jAcc && !ab && !missing && pendingError);
      const missingNote = missing ? `<span class="flag wait">${esc(t("Остаток не получен"))}</span> <span class="faint">${esc(t("По загруженным операциям"))}</span>` : unresolved ? `<span class="flag wait">${esc(t("Не удалось проверить список подключённых счетов"))}</span>` : "";
      tot.innerHTML = missingNote + (s ? `${ab && jPer && jPer.opening != null ? `<span>${esc(t("На начало"))} <b class="num">${money(jPer.opening)}${esc(ac)}</b></span>` : ""}<span><b class="num">${nf0.format(Number(s.count))}</b> ${esc(pl("документ|документа|документов", Number(s.count)))}</span>
        <span class="in-text num">+${money(s.income)}</span><span class="out-text num">−${money(s.expense)}</span>${ab && !(jPer && jPer.closing == null) ? `<span>${esc(t("На конец"))} <b class="num">${money(jPer && jPer.closing != null ? jPer.closing : ab.balance)}${esc(ac)}</b></span>` : ""}
        ${Number(s.curs) > 1 ? `<span class="faint">${esc(t("суммы в разных валютах"))}</span>` : ""}` : "");
      if (!ops.length) {
        box.innerHTML = `<div class="card empty"><div class="big">${I.search}</div><h3>${jAny() ? t("Нет платежей по этим отборам.") : t(jAcc && isAB({account:jAcc}) ? "За этот период нет загруженных операций" : "За этот период платежей нет")}</h3>${jAny() ? `<p><button type="button" class="btn" data-reset>${t("Сбросить")}</button></p>` : ""}</div>`;
        const r = $("[data-reset]", box); if (r) r.onclick = jReset;
        return;
      }
      const days = new Map();
      ops.forEach((o) => { const k = o.op_date; if (!days.has(k)) days.set(k, []); days.get(k).push(o); });
      let html = "";
      days.forEach((list, day) => {
        const net = list.reduce((a, o) => a + Number(o.income || 0) - Number(o.expense || 0), 0);
        html += `<div class="cj-day"><span>${esc(dayLabel(day))}</span><span class="num">${net >= 0 ? "+" : "−"}${money(Math.abs(net))}</span></div>`;
        html += list.map((o) => {
          const inc = o.direction === "C", tags = extraMeta(o);
          return `<button type="button" class="cj bj" data-op="${esc(o.id)}">
            <span class="cj-tm num" data-cf="tm">${esc(timeOf(o.op_at))}</span>
            <span class="cj-no num ${inc ? "in" : "out"}" data-cf="no">${o.doc_no ? esc(docNo("bank", o.doc_no)) : esc(o.doc_number || "")}</span>
            <span class="cj-who"><b data-cf="who">${esc(o.counterparty || t("Без контрагента"))}</b><i>${esc(o.purpose || "")}</i>${tags ? `<em class="bj-tags">${tags}</em>` : ""}</span>
            <span class="cj-co">${o.acc === "mgmt" ? `<span class="acc-tag" data-cf="acc" title="${esc(t("Только управленческий учёт"))}">${esc(t("Упр"))}</span> ` : ""}<b data-cf="co">${esc(o.company || "")}</b> · <span class="num" data-cf="accs">${esc(String(o.account || "").slice(-4))}</span></span>
            <span class="cj-sum num ${inc ? "in" : ""}" data-cf="sum">${inc ? "+" : "−"}${money(o.amount)}${o.currency !== "UAH" ? `<span class="cur">${esc(cur(o.currency))}</span>` : ""}</span>
          </button>`;
        }).join("");
      });
      box.innerHTML = `<div class="card journal">${html}</div>${ops.length < total ? `<div class="list-foot"><button class="btn" id="moreOps">${t("Показать ещё · осталось {n}", { n: nf0.format(total - ops.length) })}</button></div>` : ""}`;
      $$("[data-op]", box).forEach((el) => el.onclick = () => detail(el.dataset.op));
      cellMenu(box, "[data-op]", jRowMenu);
      const mb = $("#moreOps"); if (mb) mb.onclick = () => jMore(mb);
      enrich();
    }
    // right-click (a long press on a phone) on a cell: «Отбор» by its value, as in 1С; the cell's own value comes first
    function jRowMenu(el, cell) {
      const o = ops.find((x) => String(x.id) === el.dataset.op); if (!o) return [];
      const go = () => { jClosePick(); jFilters(); jReload(); };
      const push = (k, v) => { if (v && !jf[k].includes(v)) jf[k] = [...jf[k], v]; };
      const opts = [
        ["tm", t("Дата"), o.op_date ? fmtD(o.op_date) : "", () => { jf.period = "custom"; jf.from = o.op_date; jf.to = o.op_date; }],
        ["no", t("Вид документа"), o.direction === "C" ? t("Приход") : t("Расход"), () => { jf.dir = o.direction; }],
        ["who", t("Контрагент"), o.counterparty || "", () => { jf.cp = { id: o.counterparty_id || null, name: o.counterparty }; }],
        ["co", t("Организация"), o.company_code ? o.company || "" : "", () => push("cos", o.company_code)],
        ["accs", t("Счёт"), o.account ? (o.account_name ? o.account_name + " · " : "") + ibanTail(o.account) : "", () => push("accs", o.account)],
        ["sum", t("Сумма"), money(o.amount), () => { jf.amin = String(o.amount); jf.amax = String(o.amount); }],
        ["acc", t("Учёт"), o.acc && ACC_N[o.acc] ? ACC_N[o.acc]() : "", () => { jf.acc = o.acc; }]
      ].filter((x) => x[2] && (!jAcc || (x[0] !== "co" && x[0] !== "accs")));
      const f = cell && cell.dataset.cf, i = opts.findIndex((x) => x[0] === f);
      if (i > 0) opts.unshift(opts.splice(i, 1)[0]);
      const list = [{ head: t("Отобрать по значению") }, ...opts.map(([k, l, v, run], n) => ({ label: l, val: v, main: n === 0 && i >= 0, run: () => { run(); go(); } }))];
      if (jAny()) list.push({ label: t("Снять все отборы"), run: jReset });
      list.push({ sep: true }, { label: t("Открыть"), run: () => detail(o.id) });
      if (Ask) list.push(...Ask.item(Ask.R.bank(askOp(o)), i >= 0 ? Ask.cellOf(opts[0][1], opts[0][2]) : null).slice(1));
      return list;
    }
    function jChips() {
      const out = [];
      jf.cos.forEach((c) => out.push(["cos:" + c, t("Организация"), companyOf(c).name || c]));
      jf.accs.forEach((a) => { const b = bankAccountList().find((x) => x.account === a) || {}; out.push(["accs:" + a, t("Счёт"), (b.account_name ? accFull(b.account_name) + " · " : "") + ibanTail(a)]); });
      if (jf.cp) out.push(["cp", t("Контрагент"), jf.cp.name]);
      if (jf.amin || jf.amax) out.push(["sum", t("Сумма"), [jf.amin ? t("от") + " " + money(jf.amin) : "", jf.amax ? t("до") + " " + money(jf.amax) : ""].filter(Boolean).join(" ")]);
      jf.items.forEach((i) => out.push(["items:" + i, t("Статья"), bItemName(i) || "…"]));
      if (jf.acc) out.push(["acc", t("Учёт"), ACC_N[jf.acc] ? ACC_N[jf.acc]() : jf.acc]);
      return out;
    }
    function jDrop(k) {
      const m = k.match(/^(cos|accs|items):(.*)$/);
      if (m) jf[m[1]] = jf[m[1]].filter((v) => String(v) !== m[2]);
      else if (k === "sum") { jf.amin = ""; jf.amax = ""; } else jf[k] = k === "cp" ? null : "";
      jFilters(); jReload();
    }
    function jReset() {
      jClear();
      jf.period = "today"; [jf.from, jf.to] = periodRange("today");
      jFilters(); jReload();
    }
    function jClosePick() { const p = $("#bjPick"); if (p) p.remove(); if (jPickOff) { document.removeEventListener("mousedown", jPickOff, true); jPickOff = null; } }
    function jOpenPick(btn) {
      jClosePick();
      const pop = document.createElement("div"); pop.className = "fpick"; pop.id = "bjPick";
      btn.parentElement.appendChild(pop);
      jPickOff = (e) => { if (!pop.contains(e.target) && !btn.contains(e.target)) jClosePick(); };
      document.addEventListener("mousedown", jPickOff, true);
      pop.addEventListener("keydown", (e) => { if (e.key === "Escape") { jClosePick(); btn.focus(); } });
      const done = () => { jClosePick(); jFilters(); jReload(); };
      const add = (k, v) => { if (!jf[k].map(String).includes(String(v))) jf[k] = [...jf[k], v]; done(); };
      const list = (title, get, pick) => {
        pop.innerHTML = `<div class="fpick-h"><button type="button" class="fpick-back" aria-label="${esc(t("Назад"))}">‹</button><span>${esc(title)}</span></div>
          <input class="input in-sm" id="bjPickQ" placeholder="${esc(t("Найти"))}" autocomplete="off"><div class="fpick-list"></div>`;
        $(".fpick-back", pop).onclick = menu;
        const q = $("#bjPickQ", pop), box = $(".fpick-list", pop); let items = [], my = 0, tm;
        const draw = async () => {
          const n = ++my; let r = [];
          try { r = await get(q.value.trim()); } catch (e) { r = []; }
          if (n !== my || !pop.isConnected) return;
          items = r.slice(0, 60);
          box.innerHTML = items.map((i, k) => `<button type="button" data-i="${k}"><b>${esc(i.name)}</b>${i.sub ? `<i>${esc(i.sub)}</i>` : ""}</button>`).join("") || `<div class="fpick-none">${esc(t("Ничего не найдено"))}</div>`;
        };
        q.oninput = () => { clearTimeout(tm); tm = setTimeout(draw, 200); };
        q.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); const b = $("[data-i]", box); if (b) b.click(); } };
        box.onclick = (e) => { const b = e.target.closest("[data-i]"); if (b) pick(items[Number(b.dataset.i)]); };
        draw(); q.focus();
      };
      const local = (arr) => async (s) => { s = s.toLowerCase(); return arr.filter((i) => !s || (i.name + " " + (i.sub || "")).toLowerCase().includes(s)); };
      const STEP = {
        cos: () => list(t("Организация"), local(state.companies.map((c) => ({ v: c.code, name: c.name, sub: c.code })).sort((a, b) => a.name.localeCompare(b.name))), (i) => add("cos", i.v)),
        accs: () => list(t("Счёт"), local(bankAccountList().filter((b) => !jf.cos.length || jf.cos.includes(b.company_code)).map((b) => ({ v: b.account, name: (companyOf(b.company_code).name || b.company || "") + " · " + ibanTail(b.account), sub: [accFull(b.account_name), b.missing_balance ? t("Остаток не получен") : b.currency !== "UAH" ? b.currency : ""].filter(Boolean).join(" · ") }))), (i) => add("accs", i.v)),
        cp: () => list(t("Контрагент"), async (s) => ((await Api.rpc("bank_journal_cps", { p: { q: s } })) || []).map((r) => ({ v: r, name: r.name, sub: r.code || "" })), (i) => { jf.cp = { id: i.v.id || null, name: i.v.name }; done(); }),
        items: async () => { await bankItems(); list(t("Статья"), local((bItems || []).map((i) => ({ v: i.id, name: i["name_" + L.lang] || i.name_ru }))), (i) => add("items", i.v)); },
        acc: () => list(t("Учёт"), local(["both", "mgmt"].map((k) => ({ v: k, name: ACC_N[k]() }))), (i) => { jf.acc = i.v; done(); }),
        sum: () => {
          pop.innerHTML = `<div class="fpick-h"><button type="button" class="fpick-back" aria-label="${esc(t("Назад"))}">‹</button><span>${esc(t("Сумма"))}</span></div>
            <form class="fpick-sum"><input class="input in-sm num" id="bjAmin" inputmode="decimal" placeholder="${esc(t("от"))}" value="${esc(jf.amin)}"><span>–</span><input class="input in-sm num" id="bjAmax" inputmode="decimal" placeholder="${esc(t("до"))}" value="${esc(jf.amax)}"><button class="btn btn-primary btn-sm">OK</button></form>`;
          $(".fpick-back", pop).onclick = menu;
          const a = $("#bjAmin", pop); a.focus();
          $(".fpick-sum", pop).onsubmit = (e) => {
            e.preventDefault();
            const lo = jNum(a.value), hi = jNum($("#bjAmax", pop).value);
            if ((lo !== null && !(lo >= 0)) || (hi !== null && !(hi >= 0))) { toast(t("Проверьте сумму.")); return; }
            jf.amin = lo === null ? "" : String(lo); jf.amax = hi === null ? "" : String(hi); done();
          };
        }
      };
      const ITEMS = [["cos", t("Организация")], ["accs", t("Счёт")], ["cp", t("Контрагент")], ["sum", t("Сумма")], ["items", t("Статья")], ["acc", t("Учёт")]].filter(([k]) => !jAcc || (k !== "cos" && k !== "accs"));
      function menu() {
        pop.innerHTML = ITEMS.map(([k, n]) => `<button type="button" class="fpick-it" data-fk="${k}">${esc(n)}</button>`).join("");
        pop.onclick = (e) => { const b = e.target.closest("[data-fk]"); if (b && STEP[b.dataset.fk]) { pop.onclick = null; STEP[b.dataset.fk](); } };
        const f0 = $("[data-fk]", pop); if (f0) f0.focus();
      }
      menu();
    }
    function jFilters() {
      jClosePick();
      const box = $("#bjFlt"); if (!box) return;
      const opt = (v, l, c) => `<option value="${esc(v)}"${String(c) === String(v) ? " selected" : ""}>${esc(l)}</option>`;
      const ch = jChips();
      box.innerHTML = `<select class="sel-sm" id="bjPer" aria-label="${esc(t("Период"))}">${PERIODS.map(([k, n]) => opt(k, n, jf.period)).join("")}${opt("custom", t("Свои даты"), jf.period)}</select>${dateRange("bjDates", jf.from, jf.to)}
        <div class="seg seg-sm" id="bjDir">${[["", t("Все")], ["C", t("Приход")], ["D", t("Расход")]].map(([k, n]) => `<button type="button" data-k="${k}" class="${jf.dir === k ? "on" : ""}">${n}</button>`).join("")}</div>
        <input class="input in-sm au-q" id="bjQ" type="search" placeholder="${esc(t("Поиск: №, контрагент, назначение"))}" autocomplete="off">
        <span class="fadd"><button type="button" class="fadd-btn" id="bjAdd" aria-haspopup="true">${I.plus}${t("Отбор")}</button></span>
        ${ch.map(([k, l, v]) => `<span class="fchip" title="${esc(l + ": " + v)}"><i>${esc(l)}:</i><b>${esc(v)}</b><button type="button" data-drop="${esc(k)}" aria-label="${esc(t("Убрать отбор"))}">×</button></span>`).join("")}
        <button type="button" class="link-btn ${jAny() || jf.period !== "today" ? "" : "hidden"}" id="bjReset">${t("Сбросить")}</button>`;
      $("#bjDir").onclick = (e) => { const b = e.target.closest("[data-k]"); if (!b) return; jf.dir = b.dataset.k; jFilters(); jReload(); };
      $("#bjAdd").onclick = (e) => { if ($("#bjPick")) jClosePick(); else jOpenPick(e.currentTarget); };
      box.onclick = (e) => { const b = e.target.closest("[data-drop]"); if (b) jDrop(b.dataset.drop); };
      const q = $("#bjQ"); q.value = jf.q; let qt;
      q.oninput = () => { clearTimeout(qt); qt = setTimeout(() => { const v = q.value.trim(); if (v !== jf.q) { jf.q = v; $("#bjReset").classList.remove("hidden"); jReload(); } }, 350); };
      $("#bjReset").onclick = jReset;
      $("#bjPer").onchange = (e) => { if (e.target.value === "custom") return; jf.period = e.target.value; [jf.from, jf.to] = periodRange(jf.period); jFilters(); jReload(); };
      wireRange("bjDates", (k, v) => { jf[k] = v; jf.period = "custom"; $("#bjPer").value = "custom"; $("#bjReset").classList.remove("hidden"); jReload(); });
      if (jf.items.length && !bItems) bankItems().then(() => { if ($("#bjFlt") && mode !== "list") jFilters(); });
    }
    async function jExport() {
      const btn = $("#exportBtn"); btn.disabled = true; const old = btn.innerHTML; btn.innerHTML = I.download + t("Готовим файл…");
      try {
        let rows = [];
        while (rows.length < 20000) {
          const r = await Api.rpc("bank_journal", { p: jArgs(rows.length, 1000) });
          const part = (r && r.rows) || []; rows = rows.concat(part);
          if (part.length < 1000) break;
        }
        rows.reverse();
        const cell = (v) => { let x = String(v == null ? "" : v); if (/^[=+\-@\t\r]/.test(x)) x = "'" + x; return '"' + x.replace(/"/g, '""') + '"'; };
        const n2 = (v) => v == null ? "" : Number(v).toFixed(2).replace(".", ",");
        const head = [t("Дата"), t("Время"), t("Номер в учёте"), t("Номер документа"), t("Организация"), t("Код организации"), t("Счёт"), t("Название счёта"), t("Контрагент"), t("Код контрагента"), t("Назначение платежа"), t("Приход"), t("Расход"), t("Валюта"), t("Учёт")];
        const lines = [head.map(cell).join(";")].concat(rows.map((o) => [
          o.op_date ? o.op_date.split("-").reverse().join(".") : "", timeOf(o.op_at), o.doc_no ? docNo("bank", o.doc_no) : "", o.doc_number, o.company, o.company_code, o.account, o.account_name,
          o.counterparty, o.counterparty_code, o.purpose].map(cell).concat([n2(o.income), n2(o.expense), cell(o.currency), cell(ACC_N[o.acc] ? ACC_N[o.acc]() : "")]).join(";")));
        const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = (jAcc ? "vypiska_" + jAcc.slice(-4) + "_" : "bank_journal_") + (jf.from || "nachalo") + "_" + (jf.to || isoToday()) + ".csv";
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        toast(t("Файл готов: {n}", { n: rows.length + " " + pl("операция|операции|операций", rows.length) }));
      } catch (e) { toast(t("Не получилось скачать")); }
      btn.disabled = false; btn.innerHTML = old;
    }

    return { render, detail };
  })();

  /* ================= COMPANIES ================= */
  const Companies = (() => {
    let bal = [], conns = [];
    // ЄДРПОУ has 8 digits (a legal entity), РНОКПП has 10 (a person, so a ФОП)
    const kind = (c) => /^\d{10}$/.test(String(c.code || "")) ? "fop" : /^\d{8}$/.test(String(c.code || "")) ? "tov" : /^ФОП/i.test(c.name || "") ? "fop" : "tov";
    const KIND = { tov: t("ТОВ"), fop: t("ФОП") };
    // каждый банк назван: у организации их бывает два, и состояние у каждого своё
    const stChips = (c) => { const l = banksOf(c); return `<span class="co-st">${l.map((b) => `<span class="status ${b.cls}" title="${esc(b.name + ": " + b.text)}"><span class="st-b">${esc(b.short)}</span><span class="st-t">${esc(b.text)}</span></span>`).join("") || `<span class="status idle">${esc(t("Банк не подключён"))}</span>`}</span>`; };
    const grp = (c) => c.tax_group ? t("{n} гр.", { n: c.tax_group }) : t("общая");
    const canEdit = () => accEdit("ref.companies");
    const accsOf = (c) => bal.filter((b) => b.company_code === c.code);
    const sumBy = (rows) => { const m = {}; rows.forEach((b) => { const k = b.currency || "UAH"; m[k] = (m[k] || 0) + (Number(b.balance) || 0); }); return Object.entries(m).sort((x, y) => (x[0] === "UAH" ? -1 : y[0] === "UAH" ? 1 : x[0].localeCompare(y[0]))); };
    const sumTxt = (rows) => sumBy(rows).map(([k, v]) => `${money(v)} ${cur(k)}`).join(" · ");

    function tags(c) {
      const k = kind(c);
      return `<span class="co-tag ${k}">${KIND[k]}</span>`
        + (k === "fop" || c.tax_group ? `<span class="co-tag grp${c.tax_group ? "" : " gen"}${c.tax_group_confirmed ? "" : " unc"}" title="${esc(c.tax_group_confirmed ? t("Группа единого налога") : t("Группа не проверена"))}">${esc(grp(c))}${c.tax_group_confirmed ? "" : "?"}</span>` : "")
        + (c.vat_payer === true ? `<span class="co-tag vat">${t("НДС")}</span>` : c.vat_payer === false ? `<span class="co-tag novat">${t("без НДС")}</span>` : "")
        + (c.active === false && !banksOf(c).length ? `<span class="co-tag off">${t("выключена")}</span>` : "");
    }

    function summary(list) {
      const n = list.length, accs = list.reduce((x, c) => x + (Number(c.accounts) || 0), 0);
      const tov = list.filter((c) => kind(c) === "tov").length, fop = n - tov;
      const groups = {}; list.forEach((c) => { if (kind(c) === "fop" || c.tax_group) { const g = c.tax_group || 0; groups[g] = (groups[g] || 0) + 1; } });
      const unc = list.filter((c) => (kind(c) === "fop" || c.tax_group) && !c.tax_group_confirmed).length;
      const vatY = list.filter((c) => c.vat_payer === true).length, vatN = list.filter((c) => c.vat_payer === false).length, vatU = n - vatY - vatN;
      const st = list.map(banksOf), ok = st.filter((l) => l.length && l.every((b) => b.cls === "ok")).length, none = st.filter((l) => !l.length).length, bad = n - ok - none;
      const it = (v, l, c) => `<span class="cs-i${c ? " " + c : ""}"><b class="num">${v}</b>${esc(l)}</span>`;
      const g = Object.keys(groups).sort().map((k) => it(groups[k], k === "0" ? t("общая") : t("{n} гр.", { n: k }), "grp")).join("");
      return `<div class="co-sum card">
        <div class="cs-row">${it(n, pl("организация|организации|организаций", n))}${it(accs, pl("счёт|счёта|счетов", accs))}${bal.length ? `<span class="cs-i cs-money"><b class="num">${esc(sumTxt(bal))}</b>${t("на счетах")}</span>` : ""}</div>
        <div class="cs-row">${it(tov, t("ТОВ"), "tov")}${it(fop, t("ФОП"), "fop")}${g}${unc ? it(unc, t("группа не проверена"), "warn") : ""}
          ${it(vatY, t("плательщик НДС"), "vat")}${vatN ? it(vatN, t("без НДС")) : ""}${vatU ? it(vatU, t("НДС не указан"), "muted") : ""}
          ${it(ok, t("банк работает"), "ok")}${bad ? it(bad, t("банк не загружает"), "bad") : ""}${none ? it(none, t("банк не подключён"), "muted") : ""}</div>
      </div>`;
    }

    function row(c) {
      return `
        <div class="card co ${kind(c)}${c.active === false && !banksOf(c).length ? " off" : ""}" data-co="${esc(c.id)}" role="button" tabindex="0" title="${esc(t("Открыть карточку"))}">
          <div class="co-top"><div class="acc-ico">${I.building}</div><div class="co-txt"><div class="co-name">${esc(c.name)}</div><div class="co-code num"><span class="co-lbl">${t("Код")} </span>${esc(c.code)}</div><div class="co-tags">${tags(c)}</div></div></div>
          ${stChips(c)}
          <div class="co-facts"><div class="co-n"><b class="num">${esc(c.accounts)}</b>${pl("счёт|счёта|счетов", Number(c.accounts) || 0)}</div><div class="co-last"><b>${esc(ago(lastLoad(c)))}</b>${t("последняя загрузка")}</div></div>
          ${banksOf(c).some((b) => b.id === "privat" && b.cls === "bad") && c.active !== false ? `<div class="hint">${I.key} ${t("Банк не принимает токен. Вставьте новый токен в Supabase: Integrations → Vault, секрет этой организации. Загрузка продолжится сама.")}</div>` : ""}
        </div>`;
    }

    function card(c) {
      const k = kind(c), accs = accsOf(c);
      const when = (ts) => ts ? new Date(ts).toLocaleString(L.locale, { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: KYIV }) : "—";
      const day = (d) => d ? new Date(d + "T12:00:00Z").toLocaleDateString(L.locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "—";
      const kv = (l, v, copy) => `<dl class="kv"><dt>${esc(l)}</dt><dd><div class="co-v">${v}</div>${copy ? `<button type="button" class="copy" data-copy="${esc(copy)}" title="${t("Скопировать")}">${I.copy}</button>` : ""}</dd></dl>`;
      const seg = (attr, opts, cur) => `<div class="seg seg-sm co-seg">${opts.map(([v, l]) => `<button type="button" ${attr}="${v}" class="${String(cur) === String(v) ? "on" : ""}">${esc(l)}</button>`).join("")}</div>`;
      const grpVal = canEdit() ? seg("data-g", [[0, t("общая")], [1, "1"], [2, "2"], [3, "3"]], c.tax_group || 0) + (c.tax_group_confirmed ? "" : `<div class="co-note">${t("Группа не проверена: нажмите нужную, чтобы подтвердить")}</div>`)
        : esc(grp(c)) + (c.tax_group_confirmed ? "" : ` <span class="muted">(${t("не проверена")})</span>`);
      const vatTxt = c.vat_payer === true ? t("Да") : c.vat_payer === false ? t("Нет") : t("не указано");
      const vatVal = canEdit() ? seg("data-vat", [["1", t("Да")], ["0", t("Нет")], ["", t("не знаю")]], c.vat_payer === true ? "1" : c.vat_payer === false ? "0" : "") + `<div class="co-note">${t("Проверьте в реестре плательщиков НДС на сайте налоговой")}</div>` : esc(vatTxt);
      const pv = banksOf(c).find((b) => b.id === "privat"), ab = banksOf(c).find((b) => b.id === "abank");
      const stOne = (b) => `<span class="status ${b.cls}">${esc(b.text)}</span>`;
      const wait = conns.filter((x) => String(x.company_id) === String(c.id) && !accs.some((b) => b.account === x.account)); // счёт есть, остаток банк не прислал
      const accRows = accs.map((b) => `<a class="co-acc" href="#/bank/${encodeURIComponent(b.account)}"><span><b>${esc(b.account_name || "")}</b><i class="num">${esc(b.account)}</i></span><b class="num">${b.balance == null ? esc(t("банк не прислал")) : `${esc(money(b.balance))} ${esc(cur(b.currency))}`}</b></a>`).join("")
        + wait.map((x) => `<a class="co-acc" href="#/bank/${encodeURIComponent(x.account)}"><span><b>${esc(bankOf(x.account))}</b><i class="num">${esc(x.account)}</i></span><b class="muted">${esc(t("банк не прислал"))}</b></a>`).join("");
      return `<div class="co-card" data-cid="${esc(c.id)}">
        <div class="co-card-h ${k}"><div class="acc-ico">${I.building}</div><div><div class="co-name">${esc(c.name)}</div><div class="co-tags">${tags(c)}</div></div></div>
        ${kv(k === "fop" ? t("РНОКПП") : t("Код ЄДРПОУ"), `<span class="num">${esc(c.code)}</span>`, c.code)}
        ${kv(t("Вид"), esc(k === "fop" ? t("ФОП — физическое лицо-предприниматель") : t("ТОВ — юридическое лицо")))}
        ${kv(t("Группа единого налога"), grpVal)}
        ${kv(t("Плательщик НДС"), vatVal)}
        ${pv ? `<div class="d-section">${t("ПриватБанк")}</div>
        ${kv(t("Токен"), stOne(pv))}
        ${kv(t("Последняя загрузка"), esc(when(c.last_success_at)))}
        ${c.token_checked_at ? kv(t("Токен проверен"), esc(when(c.token_checked_at))) : ""}
        ${kv(t("Выписки загружаются с"), esc(day(c.history_from)))}
        ${c.active === false ? kv(t("Загрузка"), esc(t("выключена"))) : ""}` : ab ? "" : `<div class="d-section">${t("Банк")}</div>${kv(t("Состояние"), `<span class="status idle">${esc(t("Банк не подключён"))}</span>`)}`}
        ${ab && state.role !== "owner" ? `<div class="d-section">А-Банк</div>${kv(t("Токен"), stOne(ab))}${kv(t("Последняя загрузка"), esc(when(ab.last)))}` : ""}
        <div class="d-section">${t("Счета")} · ${esc(c.accounts)}${accs.length ? ` · ${esc(sumTxt(accs))}` : ""}</div>
        <div class="co-accs">${accRows || `<div class="muted">${t("Счетов пока нет")}</div>`}</div>
        ${state.role === "owner" ? `<div class="co-ab" data-ab="${esc(c.code)}"></div>` : ""}
        <div class="co-card-acts"><a class="btn" href="#/bank/co/${encodeURIComponent(c.code)}">${I.bank}${t("Открыть в банке")}</a></div>
      </div>`;
    }

    function open(id) {
      const c = state.companies.find((x) => x.id === id); if (!c) return;
      openDrawer(card(c));
      const box = $("#drawerBody");
      if (window.ABank) ABank.fill(box, c, { Api, t, esc, toast, copyText, I, locale: L.locale, tz: KYIV });
      $$("[data-copy]", box).forEach((b) => b.onclick = (e) => { e.preventDefault(); copyText(b.dataset.copy); });
      $$(".co-acc", box).forEach((a) => a.addEventListener("click", () => closeDrawer()));
      $$("[data-g],[data-vat]", box).forEach((b) => b.onclick = async () => {
        b.parentNode.querySelectorAll("button").forEach((x) => { x.disabled = true; });
        try {
          if (b.dataset.g !== undefined) await Api.rpc("app_company_tax_group_set", { p_company: id, p_group: Number(b.dataset.g) });
          else await Api.rpc("app_company_vat_set", { p_company: id, p_vat: b.dataset.vat === "" ? null : b.dataset.vat === "1" });
          toast(t("Сохранено"));
        } catch (_) { toast(t("Не получилось сохранить. Обновите страницу.")); }
        await loadCompanies(); draw(); if ($("#drawerBody .co-card")) open(id);
      });
    }

    function draw() {
      const list = state.companies, w = $("#cos"); if (!w) return;
      $("#coSum").innerHTML = list.length ? summary(list) : "";
      w.innerHTML = list.map(row).join("") || `<div class="card empty"><div class="big">${I.building}</div><h3>${t("Организаций пока нет")}</h3><p>${t("Организация появится, когда для неё добавят токен банка.")}</p></div>`;
    }

    async function render(main) {
      main.innerHTML = `<div class="page-head fade-in"><div><h1 class="page-title">${t("Организации")}</h1><div class="page-sub">${t("ФОП и ТОВ, подключённые к банку")}</div></div></div><div id="coSum"></div><div class="companies stagger" id="cos"></div>`;
      await Promise.all([loadCompanies(), Api.select("site_balances", [["select", "account,account_name,company_code,currency,balance"], ["order", "balance.desc.nullslast"]]).then((r) => { bal = r.data || []; }).catch(() => { bal = []; }),
        Api.select("bank_connections", [["select", "account,company_id"]]).then((r) => { conns = Array.isArray(r.data) ? r.data : []; }).catch(() => { conns = []; })]);
      if (state.route !== "companies" || !$("#cos")) return;
      draw();
      const go = (e) => { const el = e.target.closest("[data-co]"); if (el) open(el.dataset.co); };
      $("#cos").addEventListener("click", go);
      $("#cos").addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(e); } });
      const cm = location.hash.match(/^#\/companies\/([^?#]+)/);
      if (cm) {
        const key = decodeURIComponent(cm[1]);
        const target = state.companies.find((x) => String(x.id) === key || String(x.code) === key);
        if (target) open(target.id);
      }
    }
    return { render };
  })();

  /* ================= USERS (owner only) ================= */
  const Users = (() => {
    let list = [], resets = [], tab = "", touched = 0, points = [], uDesks = [], pmap = {}, psug = {}, helpers = new Set(), uAcc = {};
    const openedAcc = new Set();
    const meOwner = () => state.role === "owner";
    const TABS = [["pending", t("Заявки")], ["active", t("Активные")], ["off", t("Отключённые")]];
    const inTab = (u, tb) => tb === "off" ? (u.status === "rejected" || u.status === "disabled") : u.status === tb;
    const myId = () => Api.user && Api.user.id;
    const badge = (n) => $$("[data-users-badge]").forEach((b) => { b.textContent = n; b.classList.toggle("hidden", !n); });

    async function load() {
      const since = new Date(Date.now() - 3 * 24 * 3600e3).toISOString();
      const [u, r, ua] = await Promise.all([
        Api.select("app_users", [["select", "user_id,full_name,email,phone,comment,status,role,is_admin,is_director,shift_prompt_exempt,journal_all,is_accountant,point_id,cash_desks,sections,requested_sections,created_at,decided_at"], ["order", "created_at.desc"]]),
        Api.select("password_reset_requests", [["select", "id,email,user_id,user_name,code,device,created_at"], ["status", "eq.pending"], ["created_at", "gte." + since], ["order", "created_at.desc"]]).catch(() => ({ data: [] })),
        Api.select("user_access", [["select", "user_id,area,can_view,can_edit"]]).catch(() => ({ data: [] }))
      ]);
      list = u.data || [];
      resets = (r.data || []).filter((x) => x.user_id);
      uAcc = {}; helpers = new Set();
      (ua.data || []).forEach((x) => {
        if (!x.can_view && !x.can_edit) return;
        const m = uAcc[x.user_id] || (uAcc[x.user_id] = {});
        m[x.area] = { view: !!x.can_view, edit: !!x.can_edit };
        if (x.area === "sys.users" && x.can_edit) helpers.add(x.user_id);
      });
      if (isBoss()) { try { const pr = await Api.rpc("cash_points_list"); points = (pr && pr.points) || []; uDesks = (pr && pr.desks) || []; } catch (_) { points = []; uDesks = []; } }
      if (isBoss()) { try { pmap = (await Api.rpc("person_users")) || {}; } catch (_) { pmap = {}; } }
      if (isBoss()) { try { psug = (await Api.rpc("person_suggest_users")) || {}; } catch (_) { psug = {}; } }
      const pend = list.filter((x) => x.status === "pending").length;
      badge(pend + resets.filter((x) => x.user_id !== myId()).length);
      if (!tab) tab = pend > 0 ? "pending" : "active";
    }
    async function count() { try { await load(); } catch (_) { /* badge stays hidden */ } }

    const when = (ts) => ts ? new Date(ts).toLocaleString(L.locale, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: KYIV }) : "";
    const tags = (arr) => permList(arr).map((n) => `<span class="ptag">${esc(n)}</span>`).join("") || `<span class="muted">${t("ничего")}</span>`;

    // Должности и права разложены строго по 8 модулям сайта (1-в-1 с левым меню и будущей продажей модулей).
    const ROLE_BLOCKS = [
      { mod: "finance", grp: t("1. Финансы"), roles: [
        { id: "cashier", name: t("Кассир"), sub: t("ПКО/РКО, кассовая книга, приём сдачи выручки"),
          closed: t("банк всех ФОП, отправка в Приват, зарплаты, себестоимость"),
          v: ["cash.journal", "cash.book", "cash.transfer", "sales.handover", "ref.desks", "spend.own"],
          e: ["cash.journal", "cash.book", "cash.transfer", "sales.handover", "spend.own"] },
        { id: "acct", name: t("Бухгалтер"), sub: t("Банк, сверки, касса, заявки, 1С, справочники, ОСВ"),
          closed: t("отправка в Приват, чужие ФОП, настройки пользователей"),
          v: ["bank.journal", "bank.recon", "cash.journal", "cash.book", "cash.transfer", "spend.own", "spend.all", "doc.receipt", "doc.receipt_ntt", "doc.receipt_proc", "doc.sale", "doc.ret", "doc.retsup", "doc.retntt", "ref.companies", "ref.cps", "ref.persons", "ref.desks", "acc.ledger", "acc.reports"],
          e: ["bank.recon", "cash.journal", "cash.book", "cash.transfer", "spend.own", "spend.all", "ref.cps", "ref.persons", "ref.desks"] }
      ]},
      { mod: "hr", grp: t("2. Кадры и Зарплата"), roles: [
        { id: "hr", name: t("Кадровик / зарплата"), sub: t("Табель, ведомость зарплаты, сотрудники, физлица"),
          closed: t("банк, касса, продажи, склад, производство"),
          v: ["salary.sheet", "salary.bank", "ref.staff", "ref.persons", "spend.own"],
          e: ["salary.sheet", "ref.staff", "ref.persons", "spend.own"] }
      ]},
      { mod: "wholesale", grp: t("3. Оптовая торговля"), roles: [
        { id: "sales_mgr", name: t("Менеджер по продажам"), sub: t("Все оптовые клиенты и заказы агентов, договоры, акты сверок, долги, остатки и продажные цены"),
          closed: t("себестоимость, розница, банк, касса, чужие зарплаты, автопарк"),
          v: ["sales.orders", "doc.sale", "doc.ret", "doc.receipt", "ref.cps", "ref.goods", "bank.recon", "spend.own"],
          e: ["sales.orders", "ref.cps", "bank.recon", "spend.own"] },
        { id: "agent", name: t("Торговый агент"), sub: t("Только свои заказы, номенклатура, свои заявки"),
          closed: t("чужие клиенты, розница, финансы, зарплаты, склад"),
          v: ["sales.orders", "ref.goods", "spend.own"],
          e: ["sales.orders", "spend.own"] }
      ]},
      { mod: "retail", grp: t("4. Розничная сеть"), roles: [
        { id: "seller", name: t("Продавец"), sub: t("Только сдача выручки своей торговой точки"),
          closed: t("чужие точки, опт, водители, банк, общая касса, зарплаты"),
          v: ["sales.handover", "spend.own"],
          e: ["sales.handover", "spend.own"] },
        { id: "retail_mgr", name: t("Управляющий розницей"), sub: t("Сдача выручки всех точек, касса и терминалы"),
          closed: t("опт, банк всех ФОП, зарплаты, производство"),
          v: ["sales.handover", "cash.journal", "cash.book", "ref.desks", "spend.own"],
          e: ["sales.handover", "cash.journal", "cash.book", "spend.own"] }
      ]},
      { mod: "warehouse", grp: t("5. Склад"), roles: [
        { id: "stock", name: t("Кладовщик"), sub: t("Документы 1С (поступления, перемещения) по своим складам и номенклатура"),
          closed: t("банк, касса, зарплаты, себестоимость"),
          v: ["doc.receipt", "doc.receipt_ntt", "doc.receipt_proc", "doc.sale", "doc.ret", "doc.retsup", "doc.retntt", "doc.move", "doc.writeoff", "doc.gain", "doc.count", "ref.goods", "spend.own"],
          e: ["spend.own"] }
      ]},
      { mod: "fleet", grp: t("6. Автопарк и логистика"), roles: [
        { id: "driver", name: t("Водитель"), sub: t("Только свой путевой лист и точки маршрута на сегодня"),
          closed: t("другие водители, розница, опт, банк, касса"),
          v: ["fleet", "spend.own"],
          e: ["fleet", "spend.own"] },
        { id: "logist", name: t("Логист / диспетчер"), sub: t("Все машины, ремонты, путевые листы водителей"),
          closed: t("банк, касса, розница, зарплаты, себестоимость"),
          v: ["fleet", "ref.cps", "spend.own"],
          e: ["fleet", "spend.own"] }
      ]},
      { mod: "production", grp: t("7. Производство"), roles: [
        { id: "lab", name: t("Лаборант"), sub: t("Только экран «Замер жирности» — ничего лишнего"),
          closed: t("накладные, цены, документы 1С, финансы, все остальные отделы"),
          v: ["milk.lab"],
          e: ["milk.lab"] },
        { id: "milk_op", name: t("Приёмка молока"), sub: t("Накладные молочного сырья и сверка с 1С"),
          closed: t("банк, касса, зарплаты, продажи, себестоимость"),
          v: ["milk.docs", "milk.check", "spend.own"],
          e: ["milk.docs", "milk.check", "spend.own"] },
        { id: "prod_mgr", name: t("Начальник производства"), sub: t("Всё молочное сырьё, замеры, анализ, поступление и выпуск"),
          closed: t("банк, касса, розница, опт, зарплаты"),
          v: ["milk.docs", "milk.check", "milk.report", "milk.lab", "doc.receipt", "doc.receipt_proc", "doc.prod", "ref.goods", "spend.own"],
          e: ["milk.docs", "milk.check", "milk.lab", "spend.own"] }
      ]},
      { mod: "accounting", grp: t("8. Бухгалтерия и отчёты"), roles: [
        { id: "chief_acct", name: t("Главный бухгалтер"), sub: t("Все финансы, зарплата, ОСВ, отчёты, правила проводок"),
          closed: t("отправка в Приват и права пользователей (включаются отдельно)"),
          v: ["bank.journal", "bank.recon", "cash.journal", "cash.book", "cash.transfer", "spend.own", "spend.all", "salary.sheet", "salary.bank", "doc.receipt", "doc.receipt_ntt", "doc.receipt_proc", "doc.sale", "doc.ret", "doc.retsup", "doc.retntt", "ref.companies", "ref.cps", "ref.persons", "ref.desks", "ref.staff", "acc.ledger", "acc.rules", "acc.reports"],
          e: ["bank.recon", "cash.journal", "cash.book", "cash.transfer", "spend.own", "spend.all", "salary.sheet", "ref.cps", "ref.persons", "ref.desks", "ref.staff", "acc.rules"] }
      ]},
      { mod: "", grp: t("Управление (Ядро)"), roles: [
        { id: "helper", name: t("★ Администратор"), sub: t("Одобряет пользователей, настраивает права и помогает по сайту"),
          closed: t("права владельца и отправка платежей в Приват"),
          ownerOnly: true, allAreas: true, except: ["spend.bank", "sales.crm"], allScopes: true }
      ]}
    ];
    const ALL_ROLES = ROLE_BLOCKS.flatMap((b) => b.roles);
    const LOCK_DEFS = [
      { code: "spend.bank", mode: "edit", name: t("Отправка в Приват"), danger: true },
      { code: "spend.approve", mode: "edit", name: t("Одобрение заявок"), danger: true },
      { code: "data.cost", mode: "view", name: t("Себестоимость"), danger: true },
      { code: "data.iban_full", mode: "view", name: t("Полные счета / карты"), danger: true },
      { code: "data.free_text", mode: "view", name: t("Комментарии платежей"), danger: false },
      { code: "sys.tasks", mode: "edit", name: t("Давать задания другим"), danger: false },
      { code: "sys.users", mode: "edit", name: t("Администратор (пользователи)"), danger: true }
    ];
    // Единая раскладка строк прав по тем же 8 модулям + Справочники + Администрирование
    const AREA_MOD_GROUPS = [
      { mod: "finance", name: t("1. Финансы"), codes: ["bank.journal", "bank.recon", "cash.journal", "cash.book", "cash.transfer", "spend.own", "spend.all", "spend.approve", "spend.bank"] },
      { mod: "hr", name: t("2. Кадры и Зарплата"), codes: ["salary.sheet", "salary.bank", "ref.staff", "ref.persons"] },
      { mod: "wholesale", name: t("3. Оптовая торговля"), codes: ["sales.orders", "doc.sale", "doc.ret"] },
      { mod: "retail", name: t("4. Розничная сеть"), codes: ["sales.handover"] },
      { mod: "warehouse", name: t("5. Склад"), codes: ["doc.receipt", "doc.receipt_ntt", "doc.receipt_proc", "doc.retsup", "doc.retntt", "doc.move", "doc.writeoff", "doc.gain", "doc.count"] },
      { mod: "fleet", name: t("6. Автопарк и логистика"), codes: ["fleet"] },
      { mod: "production", name: t("7. Производство"), codes: ["milk.lab", "milk.docs", "milk.check", "milk.report", "doc.prod"] },
      { mod: "accounting", name: t("8. Бухгалтерия и отчёты"), codes: ["acc.ledger", "acc.rules", "acc.reports"] },
      { mod: "", name: t("Справочники"), codes: ["ref.companies", "ref.cps", "ref.desks", "ref.goods"] },
      { mod: "", name: t("Администрирование и скрытые данные"), codes: ["sys.users", "sys.journal", "sys.exchange", "sys.tasks", "data.cost", "data.iban_full", "data.free_text"] }
    ];
    const BLOCK_SUMS = [
      ["finance", t("Финансы"), ["bank.journal", "bank.recon", "cash.journal", "cash.book", "cash.transfer", "spend.all"]],
      ["hr", t("Кадры и Зарплата"), ["salary.sheet", "salary.bank", "ref.staff"]],
      ["wholesale", t("Оптовая торговля"), ["sales.orders", "doc.sale", "doc.ret"]],
      ["retail", t("Розничная сеть"), ["sales.handover"]],
      ["warehouse", t("Склад"), ["doc.receipt", "doc.receipt_ntt", "doc.receipt_proc", "doc.retsup", "doc.retntt", "doc.move", "doc.writeoff", "doc.gain", "doc.count"]],
      ["fleet", t("Автопарк"), ["fleet"]],
      ["production", t("Производство"), ["milk.docs", "milk.check", "milk.report", "milk.lab", "doc.prod"]],
      ["accounting", t("Бухгалтерия"), ["acc.ledger", "acc.rules", "acc.reports"]],
      ["", t("Управление"), ["sys.users", "sys.journal", "sys.exchange"]]
    ];

    function matchRole(areasObj, catalogAreas) {
      const keys = Object.keys(areasObj || {}).filter((k) => areasObj[k] && (areasObj[k].view || areasObj[k].edit));
      if (!keys.length) return null;
      if (areasObj["sys.users"] && areasObj["sys.users"].edit) return ALL_ROLES.find((r) => r.id === "helper") || null;
      const ks = new Set(keys);
      const catSet = catalogAreas ? new Set(catalogAreas.map((a) => a.code)) : null;
      for (const r of ALL_ROLES) {
        if (r.allAreas || !r.v) continue;
        const rv = catSet ? r.v.filter((c) => catSet.has(c)) : r.v;
        if (rv.length === ks.size && rv.every((c) => ks.has(c))) return r;
      }
      return null;
    }

    function blocksOf(areasObj) {
      const a = areasObj || {};
      const open = [], closed = [];
      BLOCK_SUMS.forEach(([mod, name, codes]) => {
        if (!modOn(mod)) return;
        if (codes.some((c) => a[c] && a[c].view)) open.push(name);
        else closed.push(name);
      });
      return { open, closed };
    }

    function cardSummaryHtml(u) {
      if (u.role === "owner" || u.status !== "active") return "";
      const areas = uAcc[u.user_id] || {};
      const entries = Object.values(areas).filter((x) => x && x.view);
      const v = entries.length, e = entries.filter((x) => x.edit).length;
      if (!v) return `<div class="u-acc-sum empty" data-acc-sum="${esc(u.user_id)}">${t("Доступ: прав пока нет — нажмите «Настроить права»")}</div>`;
      const matched = matchRole(areas);
      const { open } = blocksOf(areas);
      const pt = u.point_id && points.find((x) => x.id === u.point_id);
      const locks = LOCK_DEFS.filter((l) => areas[l.code] && (l.mode === "edit" ? areas[l.code].edit : areas[l.code].view) && l.danger).map((l) => l.name);
      const label = matched ? matched.name.replace(/^★\s*/, "") : (open.slice(0, 4).join(" · ") || t("Свой набор"));
      return `<div class="u-acc-sum" data-acc-sum="${esc(u.user_id)}">
        <b>${esc(label)}${pt ? " · " + esc(pt.name) : ""}</b>
        <span class="u-acc-sum-cnt">${t("{v} разд. · {e} меняет", { v, e })}</span>
        ${locks.length ? `<span class="u-acc-sum-locks">${locks.map((x) => `<i>${esc(x)}</i>`).join("")}</span>` : ""}
      </div>`;
    }

    const ACC_ERR = { owner_only_area: t("Эту строку отмечает только владелец"), more_than_mine: t("Нельзя дать больше, чем есть у вас"),
      owner_only_all: t("«Все» отмечает только владелец"), not_allowed: t("Права этого человека меняет только владелец"),
      bad_company: t("Выберите организацию из списка"), bad_desk: t("Выберите кассу из списка"), bad_warehouse: t("Выберите склад из списка") };
    const accErr = (e) => ACC_ERR[String((e && e.message) || "")] || t("Не получилось сохранить. Обновите страницу.");
    const SCOPES = [["company", t("Организации"), "companies"], ["desk", t("Кассы"), "desks"], ["warehouse", t("Склады"), "warehouses"]];
    const Access = (() => {
      let cat = null;
      const summary = (areasObj) => {
        const a = Object.values(areasObj || {}), v = a.length, e = a.filter((x) => x.edit).length;
        return v ? t("Отмечено: {v} смотрит · {e} меняет", { v, e }) : t("Прав нет (ни одна галочка не отмечена)");
      };
      function explainHtml(areasObj, chosenRole) {
        const v = Object.keys(areasObj || {}).length;
        if (!v) return `<div class="acc-exp-row"><b>${t("Сейчас:")}</b> ${t("все разделы закрыты (человек видит только свой личный кабинет и чат).")}</div>`;
        const { open, closed } = blocksOf(areasObj);
        const rolePart = chosenRole ? `<b>${esc(chosenRole.name.replace(/^★\s*/, ""))}:</b> ${esc(chosenRole.sub)}` : `<b>${t("Открыты разделы:")}</b> ${esc(open.join(", ") || t("личные заявки"))}`;
        const closedPart = chosenRole && chosenRole.closed ? chosenRole.closed : (closed.length ? closed.join(", ") : t("всё открыто"));
        return `<div class="acc-exp-row acc-exp-ok">✓ ${rolePart}</div>
          <div class="acc-exp-row acc-exp-no">✕ <b>${t("Закрыто:")}</b> ${esc(closedPart)}</div>`;
      }
      function html(cur) {
        const can = !!cur.can_change, own = !!cat.owner, groups = [];
        const visibleAreas = (cat.areas || []).filter((a) => a.code !== "sales.crm" || (cur.areas && cur.areas["sales.crm"]));
        const areaMeta = Object.fromEntries((cat.areas || []).map((a) => [a.code, a]));
        const placed = new Set(), hiddenByMod = new Set();
        AREA_MOD_GROUPS.forEach((mg) => {
          if (!modOn(mg.mod)) { mg.codes.forEach((c) => hiddenByMod.add(c)); return; }
          const rows = mg.codes.map((c) => areaMeta[c]).filter((a) => a && visibleAreas.includes(a));
          rows.forEach((a) => placed.add(a.code));
          if (rows.length) groups.push({ name: mg.name, rows });
        });
        visibleAreas.forEach((a) => {
          if (placed.has(a.code) || hiddenByMod.has(a.code)) return;
          let g = groups.find((x) => x.name === a.grp);
          if (!g) groups.push(g = { name: a.grp, rows: [] });
          g.rows.push(a);
        });
        const shownAreaTotal = visibleAreas.filter((a) => !hiddenByMod.has(a.code)).length;
        const row = (a) => {
          const c = (cur.areas || {})[a.code] || {}, lock = !can || (a.critical && !own);
          return `<div class="acc-r${a.critical ? " crit" : ""}"><span class="acc-n">${esc(a.name)}${a.critical ? `<i>${t("владелец")}</i>` : ""}</span>
            <label><input type="checkbox" data-av="${esc(a.code)}"${c.view ? " checked" : ""}${lock ? " disabled" : ""}>${t("смотрит")}</label>
            ${a.editable ? `<label><input type="checkbox" data-ae="${esc(a.code)}"${c.edit ? " checked" : ""}${lock || cur.director ? " disabled" : ""}>${t("меняет")}</label>` : `<span></span>`}</div>`;
        };
        const scope = ([k, name, ck]) => {
          const have = ((cur.scopes || {})[k] || []).map(String), listS = cat[ck] || [], all = have.includes("*");
          const known = new Set(listS.map((x) => String(x.id)));
          const other = have.filter((x) => x !== "*" && !known.has(x));
          return `<div class="acc-s"><b>${esc(name)}</b><span class="acc-sl">
            <label class="acc-all"><input type="checkbox" data-sk="${k}" value="*"${all ? " checked" : ""}${!can || !own ? " disabled" : ""}>${t("все, и новые")}</label>
            ${listS.map((x) => `<label><input type="checkbox" data-sk="${k}" value="${esc(String(x.id))}"${have.includes(String(x.id)) ? " checked" : ""}${!can || all ? " disabled" : ""}>${esc(x.name)}</label>`).join("")}
            ${other.map((x) => `<label class="muted"><input type="checkbox" data-sk="${k}" value="${esc(x)}" checked disabled>${t("другая, выдал владелец")}</label>`).join("")}</span></div>`;
        };
        const roleGroupsHtml = can ? `<div class="acc-step">
          <div class="acc-step-h"><span>1</span><b>${t("Выберите должность по модулю")}</b><small>${t("блоки совпадают с левым меню — нужный модуль откроется, чужие будут закрыты")}</small></div>
          <div class="acc-rblocks">${ROLE_BLOCKS.filter((b) => modOn(b.mod)).map((b) => {
            const rs = b.roles.filter((r) => !r.ownerOnly || own);
            if (!rs.length) return "";
            return `<div class="acc-rb"><div class="acc-rb-h">${esc(b.grp)}</div><div class="acc-rb-list">${rs.map((r) =>
              `<button type="button" class="acc-pbtn" data-preset="${r.id}" title="${esc(r.sub)}">${esc(r.name)}</button>`
            ).join("")}</div></div>`;
          }).join("")}</div>
          <div class="acc-rutils">
            <button type="button" class="acc-pbtn acc-pbtn-util" data-preset="viewonly">${t("Только просмотр (убрать «меняет»)")}</button>
            <button type="button" class="acc-pbtn acc-pbtn-util" data-preset="clear">${t("Снять все права")}</button>
          </div>
          <div class="acc-explain" data-acc-explain>${explainHtml(cur.areas, matchRole(cur.areas, cat.areas))}</div>
        </div>` : `<div class="acc-explain" data-acc-explain>${explainHtml(cur.areas, matchRole(cur.areas, cat.areas))}</div>`;

        const locksHtml = `<div class="acc-step">
          <div class="acc-step-h"><span>3</span><b>${t("Особые «замки» безопасности")}</b><small>${t("чувствительные права вынесены отдельно, чтобы всегда были на виду")}</small></div>
          <div class="acc-locks">${LOCK_DEFS.map((l) => {
            const meta = areaMeta[l.code];
            if (!meta || hiddenByMod.has(l.code)) return "";
            const c = (cur.areas || {})[l.code] || {};
            const on = l.mode === "edit" ? !!c.edit : !!c.view;
            const dis = !can || (meta.critical && !own) || (l.mode === "edit" && cur.director);
            return `<label class="acc-lock${on ? " on" : ""}${l.danger ? " danger" : ""}${dis ? " dis" : ""}">
              <input type="checkbox" data-lock-code="${esc(l.code)}" data-lock-mode="${l.mode}"${on ? " checked" : ""}${dis ? " disabled" : ""}>
              <span>${esc(l.name)}</span>
            </label>`;
          }).join("")}</div>
        </div>`;

        const vCount = Object.keys(cur.areas || {}).filter((c) => !hiddenByMod.has(c)).length;
        return `${cur.director ? `<div class="u-self">${t("Директор: только «смотрит», «меняет» не действует.")}</div>` : ""}
          ${roleGroupsHtml}
          <div class="acc-step">
            <div class="acc-step-h"><span>2</span><b>${t("Граница «Только своё» (организации, кассы, склады)")}</b><small>${t("продавец привязывается к точке ниже; водитель — к своей карточке в «Автопарке»")}</small></div>
            <div class="acc-scopes">${SCOPES.map(scope).join("")}</div>
          </div>
          ${locksHtml}
          <details class="acc-adv">
            <summary><span class="acc-adv-t">${t("Тонкая настройка по каждому документу и журналу")}</span><span class="acc-adv-c" data-adv-cnt>${t("отмечено {v} из {n}", { v: vCount, n: shownAreaTotal })}</span></summary>
            <div class="acc-grid">${groups.map((g, gi) => `<div class="acc-g" data-acc-g="${gi}">
              <div class="acc-gh-row"><div class="acc-gh">${esc(g.name)}</div>${can ? `<button type="button" class="acc-g-all" data-gall="${gi}">${t("Отметить все")}</button>` : ""}</div>
              ${g.rows.map(row).join("")}
            </div>`).join("")}</div>
          </details>
          <div class="acc-foot">
            <span class="acc-foot-cnt" data-acc-cnt>${esc(summary(cur.areas))}</span>
            ${can ? `<button type="button" class="btn btn-primary" data-acc-save disabled>${t("Сохранить права")}</button>`
                  : `<span class="muted">${t("Изменить может только владелец.")}</span>`}
          </div>`;
      }
      function collect(box) {
        const areas = {}, scopes = {};
        $$("[data-av]", box).forEach((v) => { const e = $(`[data-ae="${CSS.escape(v.dataset.av)}"]`, box); if (v.checked) areas[v.dataset.av] = { view: true, edit: !!(e && e.checked) }; });
        SCOPES.forEach(([k]) => { const v = $$(`[data-sk="${k}"]`, box).filter((c) => c.checked).map((c) => c.value); scopes[k] = v.includes("*") ? ["*"] : v; });
        return { areas, scopes };
      }
      function wire(panel, cur) {
        const save = $("[data-acc-save]", panel), cntEl = $("[data-acc-cnt]", panel), expEl = $("[data-acc-explain]", panel), advCnt = $("[data-adv-cnt]", panel);
        const totalAreas = $$("[data-av]", panel).length;
        const was = JSON.stringify(collect(panel));
        let lastRole = matchRole(cur.areas, cat.areas);
        const syncDirty = () => {
          const curObj = collect(panel);
          if (cntEl) cntEl.textContent = summary(curObj.areas);
          if (advCnt) advCnt.textContent = t("отмечено {v} из {n}", { v: Object.keys(curObj.areas).length, n: totalAreas });
          if (save) save.disabled = JSON.stringify(curObj) === was;
          // Синхронизировать особые «замки» Шага 3 с таблицей Шага 4
          $$("[data-lock-code]", panel).forEach((lc) => {
            const a = curObj.areas[lc.dataset.lockCode];
            const on = !!(a && (lc.dataset.lockMode === "edit" ? a.edit : a.view));
            lc.checked = on;
            const lbl = lc.closest(".acc-lock");
            if (lbl) lbl.classList.toggle("on", on);
          });
          // Подсветка активной роли (только если реально совпадает!)
          const matched = matchRole(curObj.areas, cat.areas);
          $$("[data-preset]", panel).forEach((b) => {
            const id = b.dataset.preset;
            if (id === "helper") b.classList.toggle("on", !!(curObj.areas["sys.users"] && curObj.areas["sys.users"].edit));
            else if (id === "clear" || id === "viewonly") b.classList.remove("on");
            else b.classList.toggle("on", !!(matched && matched.id === id));
          });
          if (expEl) expEl.innerHTML = explainHtml(curObj.areas, matched || lastRole);
        };
        syncDirty();
        panel.onchange = (e) => {
          touched = Date.now();
          const lc = e.target.closest("[data-lock-code]");
          if (lc) {
            lastRole = null;
            const code = lc.dataset.lockCode, mode = lc.dataset.lockMode, on = lc.checked;
            const av = $(`[data-av="${CSS.escape(code)}"]`, panel), ae = $(`[data-ae="${CSS.escape(code)}"]`, panel);
            if (mode === "edit") {
              if (ae && !ae.disabled) ae.checked = on;
              if (on && av && !av.disabled) av.checked = true;
              if (!on && code === "sys.users" && av && !av.disabled) av.checked = false;
            } else {
              if (av && !av.disabled) av.checked = on;
              if (!on && ae && !ae.disabled) ae.checked = false;
            }
            syncDirty();
            return;
          }
          const v = e.target.closest("[data-av]"), ed = e.target.closest("[data-ae]"), sk = e.target.closest("[data-sk]");
          if (v || ed) lastRole = null;
          if (v && !v.checked) { const x = $(`[data-ae="${CSS.escape(v.dataset.av)}"]`, panel); if (x) x.checked = false; }
          if (ed && ed.checked) { const x = $(`[data-av="${CSS.escape(ed.dataset.ae)}"]`, panel); if (x) x.checked = true; }
          if (sk && sk.value === "*") $$(`[data-sk="${sk.dataset.sk}"]`, panel).forEach((c) => { if (c.value !== "*" && !c.closest(".muted")) c.disabled = sk.checked; });
          syncDirty();
        };
        panel.onclick = (e) => {
          const pb = e.target.closest("[data-preset]");
          if (pb) {
            touched = Date.now();
            const id = pb.dataset.preset;
            if (id === "clear") {
              lastRole = null;
              $$("[data-av]", panel).forEach((c) => { if (!c.disabled) c.checked = false; });
              $$("[data-ae]", panel).forEach((c) => { if (!c.disabled) c.checked = false; });
              syncDirty();
              return;
            }
            if (id === "viewonly") {
              lastRole = null;
              $$("[data-ae]", panel).forEach((c) => { if (!c.disabled) c.checked = false; });
              syncDirty();
              return;
            }
            const pr = ALL_ROLES.find((x) => x.id === id);
            if (!pr) return;
            if (pr.id === "helper" && pb.classList.contains("on")) {
              lastRole = null;
              const uv = $('[data-av="sys.users"]', panel), ue = $('[data-ae="sys.users"]', panel);
              if (ue && !ue.disabled) ue.checked = false;
              if (uv && !uv.disabled) uv.checked = false;
              syncDirty();
              return;
            }
            lastRole = pr;
            if (pr.allAreas) {
              const ex = new Set(pr.except || []);
              $$("[data-av]", panel).forEach((c) => { if (!c.disabled) c.checked = !ex.has(c.dataset.av); });
              $$("[data-ae]", panel).forEach((c) => { if (!c.disabled) c.checked = !ex.has(c.dataset.ae); });
            } else {
              const vs = new Set(pr.v || []), es = new Set(pr.e || []);
              $$("[data-av]", panel).forEach((c) => { if (!c.disabled) c.checked = vs.has(c.dataset.av); });
              $$("[data-ae]", panel).forEach((c) => { if (!c.disabled) c.checked = es.has(c.dataset.ae); });
            }
            if (pr.allScopes) {
              SCOPES.forEach(([k]) => {
                const allBox = $(`[data-sk="${k}"][value="*"]`, panel);
                if (allBox && !allBox.disabled) {
                  allBox.checked = true;
                  $$(`[data-sk="${k}"]`, panel).forEach((c) => { if (c.value !== "*" && !c.closest(".muted")) c.disabled = true; });
                }
              });
            }
            syncDirty();
            return;
          }
          const ga = e.target.closest("[data-gall]");
          if (ga) {
            touched = Date.now();
            lastRole = null;
            const grpEl = $(`[data-acc-g="${ga.dataset.gall}"]`, panel);
            if (!grpEl) return;
            const boxes = $$("[data-av]", grpEl).filter((c) => !c.disabled);
            const turnOn = boxes.some((c) => !c.checked);
            boxes.forEach((c) => {
              c.checked = turnOn;
              if (!turnOn) { const ed = $(`[data-ae="${CSS.escape(c.dataset.av)}"]`, grpEl); if (ed && !ed.disabled) ed.checked = false; }
            });
            syncDirty();
          }
        };
        if (save) save.onclick = async () => {
          save.disabled = true;
          try {
            const res = await Api.rpc("access_set", { p: Object.assign({ user: cur.user }, collect(panel)) });
            uAcc[cur.user] = (res && res.areas) || {};
            const isHelper = !!(uAcc[cur.user]["sys.users"] && uAcc[cur.user]["sys.users"].edit);
            if (isHelper) helpers.add(cur.user); else helpers.delete(cur.user);
            const cardEl = $(`[data-card="${CSS.escape(cur.user)}"]`);
            const nmEl = cardEl && $(".u-name", cardEl);
            if (nmEl) {
              const oldTag = $("[data-helper-tag]", nmEl);
              if (isHelper && !oldTag) nmEl.insertAdjacentHTML("beforeend", ` <span class="ptag adm" data-helper-tag>${t("Администратор")}</span>`);
              else if (!isHelper && oldTag) oldTag.remove();
            }
            const sumEl = cardEl && $(`[data-acc-sum="${CSS.escape(cur.user)}"]`, cardEl);
            const uObj = list.find((x) => x.user_id === cur.user);
            if (sumEl && uObj) sumEl.outerHTML = cardSummaryHtml(uObj);
            toast(t("Права сохранены: {who}", { who: cur.name || "" }));
            show(panel, res);
          } catch (e) { toast(accErr(e)); save.disabled = false; }
        };
      }
      function show(panel, cur) {
        panel.innerHTML = html(cur);
        wire(panel, cur);
      }
      async function open(panel, uid) {
        panel.innerHTML = `<div class="card sk sk-line"></div>`;
        try {
          if (!cat) cat = await Api.rpc("access_catalog");
          show(panel, await Api.rpc("access_get", { p: { user: uid } }));
        } catch (e) { panel.innerHTML = `<div class="muted">${esc(accErr(e))}</div>`; }
      }
      return { open };
    })();

    // Физлицо пользователя одной строкой: ФИО, ІПН, его ФОП, контрагенты, сотрудник; из каждого — в карточку
    function sugRow(u, p) {
      const l = psug[u.user_id] || [];
      if (!l.length) return "";
      const subj = p ? "p:" + p.id : "u:" + u.user_id;
      const one = (x) => {
        const what = p ? (x.kind === "emp" ? t("Сотрудник") : t("Контрагент") + (x.no_1c ? " № " + x.no_1c : "")) : (x.tax_id ? t("ІПН") + " " + x.tax_id : t("Физлицо"));
        return `<span class="u-sg"><span class="fchip u-ps-c"><i>${esc(what)}</i><b>${esc(x.name)}</b></span>
          <button type="button" class="btn btn-sm btn-primary" data-sg-link="${esc(u.user_id)}" data-sg-kind="${esc(p ? x.kind : "user")}" data-sg-id="${esc(String(x.id || x.person_id || ""))}" data-sg-tax="${esc(x.tax_id || "")}" data-sg-name="${esc(x.name)}" data-ps-p="${p ? esc(String(p.id)) : ""}">${t("Связать")}</button>
          <button type="button" class="btn btn-sm" data-sg-skip="${esc(subj)}" data-sg-target="${esc(x.target)}">${t("Не то")}</button></span>`;
      };
      return `<div class="u-ps u-ps-sug"><span class="u-ps-h">${t("Похоже, это тот же человек. Связать?")}</span><span class="u-ps-chips">${l.map(one).join("")}</span></div>`;
    }
    function personRow(u) {
      if (!isBoss()) return "";
      const uid = esc(u.user_id), p = pmap[u.user_id];
      if (!p) return `<div class="u-ps"><span class="u-ps-h">${t("Физлицо")}</span><span class="u-ps-q"><input class="input input-sm" data-ps-q="${uid}" placeholder="${esc(t("Имя, ІПН или код один-эс"))}"></span></div>` + sugRow(u, null);
      const ch = [];
      (p.fops || []).forEach((f) => ch.push(`<button type="button" class="fchip u-ps-c" data-ps-co="${esc(f.id)}"><i>${t("ФОП")}</i><b>${esc(f.name.replace(/^\s*ФОП\s+/i, ""))}</b></button>`));
      (p.cps || []).forEach((c) => ch.push(`<span class="fchip u-ps-c"><a class="lbl-link" data-ps-cp="${esc(String(c.id))}"><i>${t("Контрагент")}${c.no_1c ? " № " + esc(c.no_1c) : ""}</i> <b>${esc(c.name)}</b></a>${c.linked ? `<button type="button" data-ps-cpx="${esc(String(c.id))}" data-ps-p="${esc(String(p.id))}" data-uid="${uid}" aria-label="${esc(t("Отвязать"))}">×</button>` : ""}</span>`));
      (p.staff || []).forEach((e) => ch.push(`<span class="fchip u-ps-c${e.fired ? " off" : ""}"><i>${t("Сотрудник")}</i><b>${esc(e.name)}</b></span>`));
      if (!(p.staff || []).length) ch.push(`<span class="muted u-ps-none">${t("в зарплате нет")}</span>`);
      return `<div class="u-ps"><span class="u-ps-h">${t("Физлицо")}</span><b class="u-ps-n">${esc(p.full_name)}</b>${p.tax_id ? `<span class="num muted">${t("ІПН")} ${esc(p.tax_id)}</span>` : ""}
        <button type="button" class="link-btn u-ps-x" data-ps-un="${uid}" title="${esc(t("Отвязать"))}">×</button>
        <span class="u-ps-chips">${ch.join("")}<span class="u-ps-q"><input class="input input-sm" data-ps-add="${uid}" data-ps-p="${esc(String(p.id))}" placeholder="${esc(t("+ контрагент"))}"></span></span></div>` + sugRow(u, p);
    }
    function wirePersons(box) {
      $$("[data-ps-q]", box).forEach((q) => miniSug(q, (v) => Api.rpc("person_find", { p_q: v }),
        async (c) => {
          try { await Api.rpc("person_link_user", { p_user: q.dataset.psQ, p_person: c.person_id || null, p_tax: c.tax_id || null, p_name: c.name }); toast(t("Физлицо привязано")); }
          catch (_) { toast(t("Не получилось сохранить. Обновите страницу.")); }
          await load().catch(() => {}); draw();
        }, (c) => ({ name: c.name, sub: c.tax_id ? t("ІПН") + " " + c.tax_id : "" })));
      $$("[data-ps-add]", box).forEach((q) => miniSug(q, async (v) => {
          const l = v.toLowerCase();
          return (await Cps.list()).filter((c) => [c.name, c.code, c.no_1c].filter(Boolean).join(" ").toLowerCase().includes(l)).slice(0, 20);
        }, async (c) => {
          try { await Api.rpc("person_link_cp", { p_person: Number(q.dataset.psP), p_cp: c.id, p_on: true }); toast(t("Контрагент привязан")); }
          catch (_) { toast(t("Не получилось сохранить. Обновите страницу.")); }
          await load().catch(() => {}); draw();
        }, (c) => ({ name: c.name, sub: [c.no_1c ? "№ " + c.no_1c : "", c.code || ""].filter(Boolean).join(" · ") })));
      if (box.dataset.psWired) return;
      box.dataset.psWired = "1";
      box.addEventListener("click", async (e) => {
        const sl = e.target.closest("[data-sg-link]");
        if (sl) {
          sl.disabled = true;
          const d = sl.dataset;
          try {
            if (d.sgKind === "cp") await Api.rpc("person_link_cp", { p_person: Number(d.psP), p_cp: Number(d.sgId), p_on: true });
            else if (d.sgKind === "emp") await Api.rpc("person_link_emp", { p_person: Number(d.psP), p_emp: Number(d.sgId), p_on: true });
            else await Api.rpc("person_link_user", { p_user: d.sgLink, p_person: d.sgId ? Number(d.sgId) : null, p_tax: d.sgTax || null, p_name: d.sgName });
            toast(t("Связано"));
          } catch (_) { toast(t("Не получилось сохранить. Обновите страницу.")); }
          await load().catch(() => {}); draw(); return;
        }
        const sk = e.target.closest("[data-sg-skip]");
        if (sk) {
          sk.disabled = true;
          try { await Api.rpc("person_skip", { p_subject: sk.dataset.sgSkip, p_target: sk.dataset.sgTarget }); toast(t("Больше не предложу")); }
          catch (_) { toast(t("Не получилось сохранить. Обновите страницу.")); }
          await load().catch(() => {}); draw(); return;
        }
        const co = e.target.closest("[data-ps-co]"); if (co) { Cps.peekCompany(co.dataset.psCo); return; }
        const cp = e.target.closest("[data-ps-cp]"); if (cp) { Cps.peek(Number(cp.dataset.psCp)); return; }
        const x = e.target.closest("[data-ps-cpx]");
        if (x) {
          if (!confirm(t("Отвязать этого контрагента от физлица?"))) return;
          try { await Api.rpc("person_link_cp", { p_person: Number(x.dataset.psP), p_cp: Number(x.dataset.psCpx), p_on: false }); } catch (_) { toast(t("Не получилось сохранить. Обновите страницу.")); }
          await load().catch(() => {}); draw(); return;
        }
        const un = e.target.closest("[data-ps-un]");
        if (un) {
          if (!confirm(t("Отвязать физлицо от пользователя? Карточка физлица останется."))) return;
          try { await Api.rpc("person_link_user", { p_user: un.dataset.psUn }); } catch (_) { toast(t("Не получилось сохранить. Обновите страницу.")); }
          await load().catch(() => {}); draw();
        }
      });
    }

    function card(u) {
      const self = u.user_id === myId();
      const owner = u.role === "owner";
      const st = { pending: ["wait", t("Ждёт решения")], active: ["ok", t("Доступ открыт")], rejected: ["bad", t("Отклонена")], disabled: ["bad", t("Отключён")] }[u.status] || ["wait", u.status];
      const uid = esc(u.user_id);
      const isOpen = openedAcc.has(u.user_id);
      const p = pmap[u.user_id];

      const accBtn = u.status === "active" && !owner
        ? `<button type="button" class="btn btn-sm u-acc-btn${isOpen ? " on" : ""}" data-toggle-acc="${uid}">${I.sliders}${isOpen ? t("Свернуть права") : t("Настроить права")}</button>` : "";
      const cabBtn = meOwner() && p && p.id && u.status === "active"
        ? `<a class="btn btn-sm" href="#/cabinet/${esc(String(p.id))}">${I.user}${t("Кабинет")}</a>` : "";

      const dirBox = meOwner() && u.status === "active" && !self && !owner
        ? `<label class="u-admin"><input type="checkbox" data-director="${uid}"${u.is_director ? " checked" : ""}><span><b>${t("Режим «Директор» (только просмотр)")}</b><small>${t("отключает все галочки «меняет»: человек только смотрит отмеченные разделы и даёт задания")}</small></span></label>` : "";
      const shiftBox = isBoss() && u.status === "active"
        ? `<label class="u-admin"><input type="checkbox" data-shift-exempt="${uid}"${u.shift_prompt_exempt ? " checked" : ""}><span><b>${t("Отметка «Начать рабочий день» не обязательна")}</b><small>${t("не показывать окно начала смены при входе на сайт")}</small></span></label>` : "";
      const pBox = meOwner() && u.status === "active" && !self && !owner && (points.length || u.point_id)
        ? `<label class="u-admin u-point"><span><b>${t("Точка продавца")}</b><small>${t("магазин для «Сдачи выручки»")}</small></span><select class="sel-sm" data-native="1" data-point="${uid}"><option value="">${t("Не выбрана")}</option>${ptOpts(points, u.point_id)}</select></label>` : "";

      let body = "";
      if (owner) {
        body = `<div class="u-self">${I.sparkle} ${self ? t("Это вы. ") : ""}${t("Владелец — полный доступ ко всему")}</div>${shiftBox ? `<div class="u-extras">${shiftBox}</div>` : ""}`;
      } else if (self) {
        body = `<div class="u-self">${I.sparkle} ${t("Это вы. Свои права меняет владелец.")}</div>
          <div class="u-acc-panel" data-acc-panel="${uid}"${isOpen ? "" : " hidden"}></div>${shiftBox ? `<div class="u-extras">${shiftBox}</div>` : ""}`;
      } else {
        const btns = u.status === "pending"
          ? `<button class="btn btn-primary" data-do="approve" data-id="${uid}">${I.check}${t("Одобрить")}</button><button class="btn" data-do="reject" data-id="${uid}">${t("Отклонить")}</button>`
          : u.status === "active"
            ? `<button class="btn btn-danger" data-do="disable" data-id="${uid}">${t("Отключить доступ")}</button>`
            : `<button class="btn btn-primary" data-do="enable" data-id="${uid}">${I.check}${t("Открыть доступ")}</button>`;
        const extras = (dirBox || shiftBox || pBox) ? `<div class="u-extras">${dirBox}${shiftBox}${pBox}</div>` : "";
        body = `${u.status === "pending" && (u.requested_sections || []).length ? `<div class="u-asked"><span>${t("Просит")}</span><div class="ptags">${tags(u.requested_sections)}</div></div>` : ""}
          ${u.status === "pending" ? `<div class="u-self">${t("После одобрения у человека нет ни одного права — откройте «Настроить права» и отметьте галочки.")}</div>` : ""}
          ${u.status === "active" ? `<div class="u-acc-panel" data-acc-panel="${uid}"${isOpen ? "" : " hidden"}></div>` : ""}
          ${extras}
          <div class="u-actions">${btns}</div>`;
      }

      const isHelper = !owner && helpers.has(u.user_id);
      return `<div class="card u-card" data-card="${uid}">
        <div class="u-top">
          ${Photos.ava(u.user_id, u.full_name || u.email, "u-ava")}
          <div class="u-id">
            <div class="u-name">${esc(u.full_name || t("Без имени"))}${owner ? ` <span class="ptag adm">${t("Владелец")}</span>` : ""}${isHelper ? ` <span class="ptag adm" data-helper-tag>${t("Администратор")}</span>` : ""}${!owner && u.is_director ? ` <span class="ptag adm">${t("Директор")}</span>` : ""}</div>
            <div class="u-mail"><span>${plainEmail(u.email)}</span>${u.phone ? `<span class="num">· ${esc(u.phone)}</span>` : ""}<span>· ${esc(when(u.created_at))}</span></div>
          </div>
          <div class="u-top-right">
            <span class="status ${st[0]}">${esc(st[1])}</span>
            ${accBtn}${cabBtn}
          </div>
        </div>
        ${cardSummaryHtml(u)}
        ${personRow(u)}
        ${u.comment ? `<div class="u-comment"><b>${t("Комментарий из заявки:")}</b>${esc(u.comment)}</div>` : ""}
        ${body}
      </div>`;
    }
    function drawResets() {
      const box = $("#uResets");
      if (!box) return;
      box.innerHTML = resets.length ? `<div class="card rs-card fade-in"><div class="rs-head">${I.lock}<b>${t("Просят сменить пароль")}</b><span>${t("Позвоните человеку и сверьте код, потом разрешите.")}</span></div>
        ${resets.map((r) => `<div class="rs-row" title="${esc(r.device || "")}">
          ${Photos.ava(r.user_id, r.user_name || r.email, "ava-xs")}<span class="rs-who"><b>${esc(r.user_name || r.email)}</b> <span>${plainEmail(r.email)}</span></span>
          <span class="rs-code">${t("Код")} <b class="num">${esc(r.code || "")}</b></span><span class="rs-when">${esc(when(r.created_at))}</span>
          <span class="rs-act">${r.user_id === myId() ? `<span class="muted">${t("Разрешит владелец или другой администратор")}</span>`
            : `<button class="btn btn-sm btn-primary" data-rs="1" data-id="${r.id}">${t("Разрешить")}</button><button class="btn btn-sm" data-rs="0" data-id="${r.id}">${t("Отклонить")}</button>`}</span></div>`).join("")}</div>` : "";
    }
    async function decideReset(b) {
      const ok = b.dataset.rs === "1", r = resets.find((x) => String(x.id) === b.dataset.id);
      if (!r) return;
      if (ok && !confirm(t("Разрешить {who} задать новый пароль? Сверьте код {code} по телефону.", { who: r.user_name || r.email, code: r.code || "" }))) return;
      b.disabled = true;
      try {
        await Api.rpc("pw_reset_decide", { p_id: r.id, p_ok: ok });
        toast(ok ? t("Разрешено. У человека 3 дня, чтобы задать новый пароль.") : t("Запрос отклонён"));
      } catch (_) { toast(t("Не получилось сохранить. Обновите страницу.")); }
      await load().catch(() => {}); draw();
    }
    async function setPoint(sel) {
      const u = list.find((x) => x.user_id === sel.dataset.point);
      if (!u) return;
      const pt = points.find((p) => p.id === sel.value), who = u.full_name || u.email;
      sel.disabled = true;
      try {
        const saved = await Api.patch("app_users", [["user_id", "eq." + u.user_id]], { point_id: sel.value || null });
        if (!saved || !saved.length) throw new Error("not_allowed");
        toast(pt ? t("{who}: точка «{p}»", { who, p: pt.name }) : t("{who}: точка не выбрана", { who }));
      } catch (_) { toast(t("Не получилось сохранить. Обновите страницу.")); }
      await load().catch(() => {}); draw();
    }
    async function setDirector(box) {
      const u = list.find((x) => x.user_id === box.dataset.director);
      if (!u) return;
      const on = box.checked, who = u.full_name || u.email;
      if (on && !confirm(t("Сделать {who} директором? Директор только смотрит то, что отмечено в его правах, даёт задания, но ничего не меняет.", { who }))) { box.checked = false; return; }
      box.disabled = true;
      try {
        const saved = await Api.patch("app_users", [["user_id", "eq." + u.user_id]], { is_director: on });
        if (!saved || !saved.length) throw new Error("not_allowed");
        toast(on ? t("{who} теперь директор", { who }) : t("{who} больше не директор", { who }));
      } catch (_) { toast(t("Не получилось сохранить. Обновите страницу.")); }
      await load().catch(() => {}); draw();
    }
    async function setShiftExempt(box) {
      const u = list.find((x) => x.user_id === box.dataset.shiftExempt);
      if (!u) return;
      const on = box.checked, who = u.full_name || u.email;
      box.disabled = true;
      try {
        await Api.rpc("workday_user_shift_exempt_set", { p: { user_id: u.user_id, exempt: on } });
        toast(on ? t("{who}: отметка начала дня не обязательна", { who }) : t("{who}: отметка начала дня включена", { who }));
        if (window.adonaiShiftRefresh) window.adonaiShiftRefresh();
      } catch (_) { toast(t("Не получилось сохранить. Обновите страницу.")); }
      await load().catch(() => {}); draw();
    }
    function draw() {
      drawResets();
      const shown = list.filter((u) => inTab(u, tab));
      const counts = Object.fromEntries(TABS.map(([tb]) => [tb, list.filter((u) => inTab(u, tb)).length]));
      $("#uTabs").innerHTML = TABS.map(([tb, n]) => `<button type="button" data-tab="${tb}" class="${tb === tab ? "on" : ""}">${n}${counts[tb] ? ` <span class="u-cnt">${counts[tb]}</span>` : ""}</button>`).join("");
      const empty = { pending: [t("Новых заявок нет"), t("Когда новый сотрудник зарегистрируется, его заявка появится здесь.")], active: [t("Пока никого"), t("Одобренные пользователи появятся здесь.")], off: [t("Пусто"), t("Здесь будут отклонённые заявки и отключённые пользователи.")] }[tab];
      $("#uList").innerHTML = shown.map(card).join("") || `<div class="card empty"><div class="big">${I.users}</div><h3>${esc(empty[0])}</h3><p>${esc(empty[1])}</p></div>`;
      if (isBoss()) wirePersons($("#uList"));
      openedAcc.forEach((uid) => {
        const p = $(`[data-acc-panel="${CSS.escape(uid)}"]`, $("#uList"));
        if (p) Access.open(p, uid);
      });
    }
    async function act(btn) {
      const id = btn.dataset.id, what = btn.dataset.do;
      const u = list.find((x) => x.user_id === id);
      if (!u) return;
      const who = u.full_name || u.email;
      let body = null, done = "";
      if (what === "approve" || what === "enable") {
        body = { status: "active" };
        done = t("Вход открыт: {who}. Нажмите «Настроить права» и отметьте галочки.", { who });
      }
      if (what === "reject") { if (!confirm(t("Отклонить заявку: {who}?", { who }))) return; body = { status: "rejected" }; done = t("Заявка отклонена"); }
      if (what === "disable") { if (!confirm(t("Отключить доступ: {who}? Человек сразу перестанет видеть данные.", { who }))) return; body = { status: "disabled" }; done = t("Доступ отключён"); }
      if (!body) return;
      btn.disabled = true;
      try {
        const saved = await Api.patch("app_users", [["user_id", "eq." + id]], body);
        if (!saved || !saved.length) throw new Error("not_allowed");
        if (what === "approve" || what === "enable") { tab = "active"; openedAcc.add(id); }
        await load(); draw(); toast(done);
      } catch (_) {
        toast(t("Не получилось сохранить. Обновите страницу."));
        btn.disabled = false;
      }
    }
    async function render(main) {
      main.innerHTML = `
        <div class="page-head fade-in">
          <div><h1 class="page-title">${t("Пользователи")}</h1><div class="page-sub">${t("Доступ к каждому журналу, документу, организации и кассе")}</div></div>
        </div>
        <div id="uResets"></div>
        <div id="uDigest"></div>
        <div class="seg u-tabs fade-in" id="uTabs" role="tablist"></div>
        <div class="u-list stagger" id="uList"><div class="card sk sk-line"></div><div class="card sk sk-line"></div></div>`;
      $("#uTabs").onclick = (e) => { const b = e.target.closest("[data-tab]"); if (b) { tab = b.dataset.tab; draw(); } };
      $("#uList").onclick = (e) => {
        touched = Date.now();
        const tg = e.target.closest("[data-toggle-acc]");
        if (tg) {
          const uid = tg.dataset.toggleAcc;
          const panel = $(`[data-acc-panel="${CSS.escape(uid)}"]`, $("#uList"));
          if (openedAcc.has(uid)) {
            openedAcc.delete(uid);
            tg.classList.remove("on");
            tg.innerHTML = I.sliders + t("Настроить права");
            if (panel) panel.hidden = true;
          } else {
            openedAcc.add(uid);
            tg.classList.add("on");
            tg.innerHTML = I.sliders + t("Свернуть права");
            if (panel) { panel.hidden = false; Access.open(panel, uid); }
          }
          return;
        }
        const b = e.target.closest("[data-do]"); if (b) act(b);
      };
      $("#uList").onchange = (e) => { touched = Date.now(); const dr = e.target.closest("[data-director]"); if (dr) setDirector(dr); const sx = e.target.closest("[data-shift-exempt]"); if (sx) setShiftExempt(sx); const pt = e.target.closest("[data-point]"); if (pt) setPoint(pt); };
      if (window.AdonaiDigest) window.AdonaiDigest.statusBox($("#uDigest"), { Api, esc, lang: L.lang });
      $("#uResets").onclick = (e) => { const b = e.target.closest("[data-rs]"); if (b) decideReset(b); };
      try { await load(); draw(); }
      catch (_) { $("#uList").innerHTML = `<div class="card empty"><div class="big">${I.users}</div><h3>${t("Не получилось загрузить")}</h3><p>${t("Проверьте интернет и обновите страницу.")}</p></div>`; }
      // Refresh the list every minute, but never while the owner is ticking boxes.
      pageTimer = setInterval(async () => {
        if (state.route !== "users" || Date.now() - touched < 120000 || openedAcc.size) return;
        try { await load(); draw(); } catch (_) { /* next tick */ }
      }, 60000);
    }
    return { render, count };
  })();

  /* ================= SPEND REQUESTS (заявки на расходы) ================= */

  /* ---------------- «Журнал регистрации»: every change, who and when (owner only) ---------------- */
  /* Active time: a minute counts when the person clicked, typed or scrolled in it. The database counts each minute once. */
  const Activity = (() => {
    let busy = false, timer = null;
    const mark = () => { busy = true; };
    function start() {
      if (timer) return;
      ["pointerdown", "keydown", "wheel", "touchstart"].forEach((e) => window.addEventListener(e, mark, { passive: true, capture: true }));
      mark();
      const ping = () => Api.rpc("app_activity_ping", { p: { route: state.route || "" } }).catch(() => {});
      timer = setInterval(() => { if (!busy || !Api.signedIn) return; busy = false; ping(); }, 60e3);
      setTimeout(ping, 3000);
    }
    return { start };
  })();

  /* «Главная»: the day per person, then the journal. The owner and admins see everyone, others only themselves. */
  const Audit = (() => {
    let list = [], users = [], open = null, more = false, busy = false;
    const flt = { user: "", section: "", action: "", from: isoToday(), to: isoToday(), q: "" };
    let rid = 0;
    const SEC = { payments: t("Заявки на расходы"), counterparties: t("Контрагенты"), cash: t("Касса"), users: t("Пользователи"), settings: t("Справочники"), bank: t("Банк"), login: t("Вход и выход"), feedback: t("Замечания"), backup: t("Копия базы"), site: t("Сайт"), system: t("Фоновые задачи"), salary: t("Зарплата"), tasks: t("Задания") };
    const ACTS = { seq_start: t("Восстановление последовательности начато"), seq_done: t("Последовательность проводок восстановлена"), insert: t("Создал(а)"), update: t("Изменил(а)"), delete: t("Удалил(а)"), login: t("Вошёл(ла) на сайт"), import: t("Загрузка выписки"), backup: t("Ночная копия базы"), release: t("Обновление сайта"), job_off: t("Задача выключена после 3 сбоев"),
      logout: t("Вышел(ла)"), auto_logout: t("Автовыход: 15 минут без действий"), logout_all: t("Вышел(ла) на всех устройствах"), password: t("Сменил(а) пароль"), mfa_on: t("Включил(а) код с телефона"), mfa_reset: t("Сбросил(а) код с телефона"), device_forget: t("Забыл(а) устройство"), code_on: t("Включил(а) код из письма для всех"), code_off: t("Выключил(а) код из письма"), mfa_off: t("Выключил(а) код с телефона"), milk_notes_on: t("Включил(а) письма заводу"), milk_notes_off: t("Выключил(а) письма заводу"),
      sec_claude: t("Claude, проверка"), sec_end: t("Закрыл(а) вход"), sec_end_user: t("Закрыл(а) все входы человека"), sec_my_end: t("Закрыл(а) свой вход"), sec_my_end_others: t("Закрыл(а) свои остальные входы"), sec_block: t("Заблокировал(а) доступ"), sec_unblock: t("Разблокировал(а) доступ"), sec_end_all: t("Закрыл(а) входы всем"), sec_lock: t("Остановил(а) доступ всем сотрудникам"), sec_unlock: t("Вернул(а) доступ сотрудникам"),
      reset_request: t("Просит сменить пароль"), reset_approved: t("Разрешил(а) сменить пароль"), reset_rejected: t("Отклонил(а) смену пароля"),
      reset_done: t("Задал(а) новый пароль после разрешения"), reset_mailed: t("Письмо владельцу для смены пароля") };
    const KIND = { spend_requests: t("Заявка"), cash_ops: t("Касса"), cash_points: t("Точка"), cash_handovers: t("Сдача выручки"), shop_shifts: t("Смена продавца"), counterparties: t("Контрагент"), counterparty_accounts: t("Счёт контрагента"), cash_desks: t("Касса"),
      app_users: t("Пользователь"), expense_items: t("Статья расходов"), bank_companies: t("Организация"), bank_connections: t("Счёт в банке"), feedback: t("Замечание"), password_reset_requests: t("Смена пароля") };
    const FIELD = { status: t("Статус"), amount: t("Сумма"), purpose: t("Назначение"), recipient_name: t("Получатель"), recipient_code: t("Код ЕДРПОУ / ИНН"),
      recipient_iban: "IBAN", source_account: t("Счёт"), cash_desk_id: t("Касса"), source_kind: t("Откуда платим"), pay_by: t("Оплатить до"), urgent: t("Срочно"),
      note: t("Комментарий"), comment: t("Комментарий"), decision_note: t("Комментарий к решению"), name: t("Название"), names: t("Другое название"), code: t("Код"), kind: t("Вид"),
      parent_id: t("Главный контрагент"), balance: t("Остаток"), balance_at: t("Остаток на"), active: t("Активна"), role: t("Роль"), sections: t("Разделы"),
      lang: t("Язык"), site_title: t("Название сайта"), full_name: t("Имя"), email: "Email", phone: t("Телефон"), file_name: t("Файл"), expense_item_id: t("Статья расходов"),
      bank_status: t("Статус в банке"), bank_error: t("Ошибка банка"), iban: "IBAN", bank_name: t("Банк"), label: t("Подпись"),
      text: t("Текст"), owner_note: t("Ответ"), screenshot_path: t("Фото"), page: t("Страница"), section: t("Раздел"), device: t("Устройство"), doc_no: t("Номер"), author_name: t("Автор"), is_admin: t("Администратор"), journal_all: t("Видит весь журнал"), is_accountant: t("Бухгалтер"), point_id: t("Точка продавца"), pair_id: t("Перемещение"), day: t("Дата"), cash_op_id: t("ПКО"), desk_id: t("Касса"), main_manual: t("Основной счёт"),
      run_id: t("Запуск"), attempt: t("Попытка"), trigger: t("Как запущено"), failed_step: t("Шаг с ошибкой"), tag: t("Копия"), size_mb: t("Размер копии, МБ"),
      db_mb: t("Размер базы, МБ"), tables: t("Таблиц"), rows: t("Записей"), files: t("Файлов"), problems: t("Что не так") };
    // «11.12 23:07»; another year adds it: «11.12.25 23:07».
    const KYF = new Intl.DateTimeFormat("en-GB", { timeZone: KYIV, day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    const KYD = (ts) => { const p = {}; KYF.formatToParts(new Date(ts)).forEach((x) => { p[x.type] = x.value; }); return `${p.day}.${p.month}${p.year !== isoToday().slice(2, 4) ? "." + p.year : ""} ${p.hour}:${p.minute}`; };
    const numOf = (e) => e.tbl === "spend_requests" ? docNo("spend", e.row_id) : e.tbl === "counterparties" ? docNo("cp", e.row_id)
      : e.tbl === "cash_ops" && e.doc_no ? docNo(e.doc_dir === "in" ? "cash_in" : "cash_out", e.doc_no)
      : e.tbl === "feedback" ? docNo("fb", (e.new_data && e.new_data.doc_no) || (e.old_data && e.old_data.doc_no) || e.row_id) : "";
    const val = (v) => v === null || v === undefined || v === "" ? "—" : v === true ? t("да") : v === false ? t("нет") : Array.isArray(v) ? (v.join(", ") || "—") : typeof v === "object" ? JSON.stringify(v) : String(v);
    const short = (v, n) => { const x = val(v); return x.length > n ? x.slice(0, n - 1) + "…" : x; };
    const fname = (k) => FIELD[k] || k;
    const RQ = { draft: t("Черновик"), pending: t("На согласовании"), approved: t("Одобрена"), sent: t("Создан в Привате"), paid: t("Оплачена"), rejected: t("Отклонена"), cancelled: t("Отменена") };
    const FBS = { new: t("Новое"), discuss: t("В работе"), done: t("Сделано"), rejected: t("Отклонено") };
    const US = { pending: t("Ждёт решения"), active: t("Доступ открыт"), rejected: t("Отклонена"), disabled: t("Отключён") };
    const BS = { deleted: t("Банк удалил платёж"), zabrakovan: t("Банк отклонил платёж"), canceled: t("Платёж отменён в банке"), success: t("Банк провёл платёж"), new: t("В Привате: сохранён, ждёт подписи") };
    const BKS = { ok: t("сделана"), error: t("с ошибками"), missing: t("копии нет") };
    const BSTEP = { tools: t("подготовка"), copy: t("снятие копии"), check: t("проверка восстановления"), keep: t("шифрование и сохранение"), other: t("запуск") };
    const BTRIG = { schedule: t("по расписанию"), workflow_dispatch: t("вручную") };
    const n0 = new Intl.NumberFormat(L.numLocale);
    const fv = (e, k, v) => e.action === "backup" ? (k === "status" ? BKS[v] || v : k === "failed_step" ? BSTEP[v] || v : k === "trigger" ? BTRIG[v] || v
        : typeof v === "number" && k !== "run_id" ? n0.format(v) : v)
      : k === "status" && e.tbl === "feedback" && FBS[v] ? FBS[v] : k === "status" && e.tbl === "spend_requests" && RQ[v] ? RQ[v] : k === "status" && e.tbl === "app_users" && US[v] ? US[v]
      : k === "bank_status" && BS[v] ? BS[v] : k === "sections" && Array.isArray(v) ? permList(v) : k === "source_kind" ? (v === "cash" ? t("Нал") : v === "bank" ? t("Безнал") : v) : v;

    const RL = [["added", "add", t("Добавлено")], ["changed", "chg", t("Изменено")], ["removed", "rem", t("Убрано")]];
    function what(e) {
      if (e.action === "login") return "";
      if (e.action === "release") { const d = e.new_data || {}; return RL.map(([k, , l]) => (d[k] || []).length ? l + ": " + d[k].join("; ") : "").filter(Boolean).join(" · "); }
      if (e.action === "backup") {
        const d = e.new_data || {};
        if (d.status === "missing") return t("копии нет: за ночь запуска не было");
        if (d.status === "error") return [t("с ошибками"), d.failed_step ? t("шаг: {s}", { s: BSTEP[d.failed_step] || d.failed_step }) : "", (d.problems || []).slice(0, 2).join("; ")].filter(Boolean).join(" · ");
        return [BKS.ok, d.size_mb != null ? t("{n} МБ", { n: n0.format(d.size_mb) }) : "", d.tables != null ? t("таблиц {n}", { n: n0.format(d.tables) }) : "",
          d.rows != null ? t("записей {n}", { n: n0.format(d.rows) }) : "", (d.problems || []).length ? (d.problems || []).join("; ") : ""].filter(Boolean).join(" · ");
      }
      if (e.action === "job_off") { const d = e.new_data || {}; return [d.job, d.error].filter(Boolean).join(" · "); }
      if (e.action === "seq_start" || e.action === "seq_done") { const d = e.new_data || {}; return d.from ? t("Проводки с {d}", { d: fmtD(d.from) }) + (d.n == null ? "" : " · " + t("исправлено документов: {n}", { n: d.n })) : ""; }
      if (e.action === "import") { const d = e.new_data || {}; const errs = (d.errors || []).length; return t("новых операций: {n}", { n: d.new_ops || 0 }) + (errs ? " · " + t("ошибки: {list}", { list: d.errors.join(", ") }) : ""); }
      if (e.action === "update") {
        const ks = Object.keys(e.new_data || {});
        return ks.slice(0, 2).map((k) => fname(k) + ": " + short(fv(e, k, (e.old_data || {})[k]), 18) + " → " + short(fv(e, k, e.new_data[k]), 24)).join("; ") + (ks.length > 2 ? " · +" + (ks.length - 2) : "");
      }
      return "";
    }
    function row(e) {
      const attributed = window.adonaiReleaseAuthor?.(e);
      const who = attributed?.name || e.user_name || (e.user_id ? "" : t("Автоматически"));
      const obj = e.action === "job_off" || e.action === "seq_start" || e.action === "seq_done" ? "" : e.action === "release" ? t("Версия {v}", { v: String(e.row_id || "").replace(/^v/, "") }) : [e.tbl ? KIND[e.tbl] || e.tbl : "", numOf(e), e.obj || ""].filter(Boolean).join(" ");
      const bad = e.note === "error" || e.action === "delete";
      return `<button type="button" class="ar ${open === e.id ? "on" : ""}" data-ae="${e.id}">
        <span class="ar-at num">${esc(KYD(e.at))}</span>
        <span class="ar-who" title="${esc(who)}">${e.user_id ? Photos.ava(e.user_id, who, "ava-xs") : ""}<span>${esc(who)}</span></span>
        <span class="ar-act ${bad ? "bad" : e.action}">${esc(ACTS[e.action] || e.action)}</span>
        <span class="ar-sec">${esc(SEC[e.section] || e.section)}</span>
        <span class="ar-obj"><b>${esc(obj)}</b><i>${esc(what(e))}</i></span>
      </button>${open === e.id ? detail(e) : ""}`;
    }
    function detail(e) {
      if (e.action === "login" || e.action === "seq_start" || e.action === "seq_done") return "";
      if (e.action === "job_off") return `<div class="ar-det"><p>${esc(t("Задача «{j}» упала 3 раза подряд и выключена, чтобы не нагружать базу. Claude проверит и включит её снова.", { j: (e.new_data || {}).job || "" }))}</p>${(e.new_data || {}).error ? `<p class="muted">${esc(e.new_data.error)}</p>` : ""}</div>`;
      if (e.action === "release") { const d = e.new_data || {}; const credited = window.adonaiReleaseAuthor?.(e); return `<div class="ar-det">${credited?.corrected ? `<p class="muted">${esc(t("Автор уточнён по истории выпуска"))}: ${esc(credited.name)} · ${esc(credited.evidence)}. ${esc(t("Исходная запись сохранена."))}</p>` : ""}<ul class="rl-list">${RL.map(([k, c, l]) => (d[k] || []).map((x) => `<li class="${c}"><b>${esc(l)}:</b>${esc(x)}</li>`).join("")).join("")}</ul></div>`; }
      const o = e.old_data || {}, n = e.new_data || {};
      const ks = [...new Set([...Object.keys(o), ...Object.keys(n)])].filter((k) => !["id", "created_at", "created_by", "payload"].includes(k));
      if (!ks.length) return "";
      const two = e.action === "update";
      return `<div class="ar-det"><table><thead><tr><th></th>${two || e.action === "delete" ? `<th>${t("Было")}</th>` : ""}${two || e.action !== "delete" ? `<th>${t("Стало")}</th>` : ""}</tr></thead><tbody>
        ${ks.map((k) => `<tr><td>${esc(fname(k))}</td>${two || e.action === "delete" ? `<td>${esc(short(fv(e, k, o[k]), 200))}</td>` : ""}${two || e.action !== "delete" ? `<td>${esc(short(fv(e, k, n[k]), 200))}</td>` : ""}</tr>`).join("")}</tbody></table></div>`;
    }
    const params = (before) => { const p = { limit: 200 }; Object.entries(flt).forEach(([k, v]) => { if (v) p[k] = v; }); if (before) p.before = before; return p; };
    async function load(before) {
      const my = before ? rid : ++rid;
      const data = await Api.rpc("app_audit_list", { p: params(before) });
      if (my !== rid) return false;
      const got = Array.isArray(data) ? data : [];
      list = before ? list.concat(got) : got; more = got.length === 200;
      return true;
    }
    function draw() {
      const box = $("#auList"); if (!box) return;
      box.innerHTML = list.length ? `<div class="card journal">${list.map(row).join("")}</div>${more ? `<button class="btn more-btn" id="auMore">${t("Показать ещё")}</button>` : ""}`
        : `<div class="card empty"><p>${Object.values(flt).some(Boolean) ? t("Нет записей по этим отборам.") : t("Записей пока нет. Здесь появится каждое изменение данных.")}</p></div>`;
      const m = $("#auMore"); if (m) m.onclick = async () => { if (busy) return; busy = true; m.disabled = true; let ok = true; try { ok = await load(list[list.length - 1].id); } catch (_) {} if (!ok) return; busy = false; draw(); };
      $("#auReset").classList.toggle("hidden", !Object.values(flt).some(Boolean));
    }
    // The newest filters win: an answer to older filters is dropped.
    async function reload() { busy = true; let ok = true; try { ok = await load(); } catch (_) { list = []; toast(t("Не получилось. Попробуйте ещё раз.")); } if (!ok) return; busy = false; open = null; draw(); }
    const dur = (m) => m >= 60 ? t("{h} ч {m} мин", { h: Math.floor(m / 60), m: m % 60 }) : t("{m} мин", { m });
    const hm = (ts) => ts ? new Date(ts).toLocaleTimeString(L.locale, { hour: "2-digit", minute: "2-digit", timeZone: KYIV }) : "";
    let dayRid = 0;
    async function loadDay() {
      const box = $("#auDay"); if (!box) return;
      const my = ++dayRid;
      let rows = [];
      try { rows = await Api.rpc("app_activity_summary", { p: { from: flt.from || null, to: flt.to || null } }); } catch (_) { if (my === dayRid) box.innerHTML = ""; return; }
      if (my !== dayRid || !$("#auDay")) return;
      rows = Array.isArray(rows) ? rows : [];
      const sel = $("#auUser");
      if (sel && !isBoss()) rows.forEach((r) => { if (![...sel.options].some((o) => o.value === r.user_id)) sel.insertAdjacentHTML("beforeend", `<option value="${esc(r.user_id)}">${esc(r.name)}</option>`); });
      const one = (flt.from || isoToday()) === (flt.to || isoToday());
      const title = one && (flt.from || isoToday()) === isoToday() ? t("Сегодня") : one ? new Date(flt.from + "T12:00:00Z").toLocaleDateString(L.locale, { day: "numeric", month: "long", timeZone: "UTC" }) : t("За период");
      box.innerHTML = `<div class="card dy">
        <div class="dy-head"><b>${esc(title)}</b><span title="${esc(t("Минута считается, если в ней было нажатие, ввод или прокрутка на сайте"))}">${t("Активное время считается по нажатиям и вводу")}</span></div>
        ${rows.length ? rows.map((r) => `<button type="button" class="dy-row ${flt.user === r.user_id ? "on" : ""}" ${seesJournal() ? `data-dy="${esc(r.user_id)}"` : "disabled"}>
          <span class="dy-who">${Photos.ava(r.user_id, r.name, "ava-xs")}<span>${esc(r.name)}</span></span>
          <span class="dy-n" title="${esc(t("Активное время"))}">${I.clock}<b>${esc(dur(r.minutes))}</b></span>
          <span class="dy-n" title="${esc(t("Документов создано: заявки и касса"))}">${I.receipt}<b>${r.docs}</b><i>${t("док.")}</i></span>
          <span class="dy-n" title="${esc(t("Изменений данных"))}">${I.pen}<b>${r.changes}</b><i>${t("изм.")}</i></span>
          <span class="dy-t num">${r.first_at ? esc(hm(r.first_at) + "–" + hm(r.last_at)) : ""}</span>
        </button>`).join("") : `<div class="dy-empty">${t("За этот день действий нет.")}</div>`}
      </div>`;
    }
    // The day box (#auDay) and the journal (jEl) are blocks of the home page; either may be absent.
    async function mount(jEl) {
      const boss = seesJournal();
      if (!boss) flt.user = "";
      const day = $("#auDay");
      if (day) day.onclick = (ev) => { const b = ev.target.closest("[data-dy]"); if (!b) return; flt.user = flt.user === b.dataset.dy ? "" : b.dataset.dy; const u = $("#auUser"); if (u) u.value = flt.user; if ($("#auList")) reload(); loadDay(); };
      loadDay();
      if (!jEl) return;
      jEl.innerHTML = `
        <div class="r-flt fade-in" id="auFlt">
          ${boss ? `<select class="sel-sm" id="auUser"><option value="">${t("Все пользователи")}</option><option value="auto">${t("Автоматически")}</option></select>` : ""}
          <select class="sel-sm" id="auSec"><option value="">${t("Все разделы")}</option>${Object.entries(SEC).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join("")}</select>
          <select class="sel-sm" id="auAct"><option value="">${t("Все действия")}</option>${Object.entries(ACTS).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join("")}</select>
          <input class="input in-sm au-q" id="auQ" type="search" placeholder="${t("Поиск: № документа, текст")}" autocomplete="off">
          ${dateRange("auDates", flt.from, flt.to)}
          <button type="button" class="link-btn hidden" id="auReset">${t("Сбросить")}</button>
        </div>
        <div id="auList"><div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div><div class="sk sk-line"></div></div></div>`;
      const bind = (id, k) => { const el = $(id); if (!el) return; el.value = flt[k]; el.onchange = () => { flt[k] = el.value; reload(); if (k === "user") loadDay(); }; };
      bind("#auUser", "user"); bind("#auSec", "section"); bind("#auAct", "action");
      wireRange("auDates", (k, v) => { flt[k] = v; reload(); loadDay(); });
      const qi = $("#auQ"); qi.value = flt.q; let qt;
      qi.oninput = () => { clearTimeout(qt); qt = setTimeout(() => { const v = qi.value.trim(); if (v !== flt.q) { flt.q = v; reload(); } }, 350); };
      $("#auReset").onclick = () => { Object.keys(flt).forEach((k) => { flt[k] = ""; }); ["#auUser", "#auSec", "#auAct", "#auQ"].forEach((id) => { if ($(id)) $(id).value = ""; }); $("#auDates").outerHTML = dateRange("auDates", "", ""); wireRange("auDates", (k, v) => { flt[k] = v; reload(); loadDay(); }); reload(); loadDay(); };
      $("#auList").onclick = (ev) => { const b = ev.target.closest("[data-ae]"); if (!b) return; const id = Number(b.dataset.ae); open = open === id ? null : id; draw(); };
      loadDay();
      if (isBoss()) try {
        const { data } = await Api.select("app_users", [["select", "user_id,full_name,email"], ["order", "full_name.asc"]]);
        users = data || [];
        $("#auUser").insertAdjacentHTML("beforeend", users.map((u) => `<option value="${esc(u.user_id)}">${esc(u.full_name || u.email)}</option>`).join(""));
        $("#auUser").value = flt.user;
      } catch (_) { /* the filter keeps «all» */ }
      await reload();
    }
    async function render(main) {
      main.innerHTML = `
        <div class="page-head fade-in"><div><h1 class="page-title">${t("Журнал регистрации")}</h1><div class="page-sub">${seesJournal() ? t("Кто, что и когда изменил. Записи нельзя изменить или удалить.") : t("Ваши действия на сайте")}</div></div></div>
        <div id="auDay" class="fade-in"></div>
        <div id="auJournal"></div>`;
      await mount($("#auJournal"));
    }
    return { mount, render };
  })();

  /* «Главная»: charts. Standard ones until the person changes them; the assistant adds and removes them on request. */
  const Home = (() => {
    // The page's security policy blocks style="" in markup, so chart sizes and colours ride in data-s and are set here.
    const paint = (root) => { root.querySelectorAll("[data-s]").forEach((e) => { e.style.cssText = e.getAttribute("data-s"); }); };
    const PERIOD = () => ({ today: t("сегодня"), "7d": t("за 7 дней"), "30d": t("за 30 дней"), this_month: t("за этот месяц"), last_month: t("за прошлый месяц"), "90d": t("за 90 дней"), this_year: t("с начала года"), "12m": t("за 12 месяцев") });
    const STATUS = () => ({ draft: t("Черновик"), pending: t("На согласовании"), approved: t("Одобрена"), sent: t("Создан в Привате"), paid: t("Оплачена"), rejected: t("Отклонена"), cancelled: t("Отменена") });
    const COLORS = ["var(--accent)", "var(--in)", "var(--out)", "var(--warn)", "#38bdf8", "#c084fc", "#94a3b8"];
    const HINTS = () => [
      ["bank", t("Приход по каждому ФОП по неделям за 3 месяца")],
      ["bank", t("Топ-10 получателей платежей за месяц")],
      ["bank", t("Расходы по контрагентам за прошлый месяц, круговая")],
      ["bank", t("Приход и расход по месяцам за год линией")],
      ["bank", t("На каком ФОП больше всего денег")],
      ["bank", t("Расходы по дням недели за 3 месяца")],
      ["cash", t("Приход и расход по кассам за месяц")],
      ["cash", t("Поступления в кассы: ожидалось и пришло, неделя назад и вперёд")],
      ["requests", t("Заявки по неделям: сколько и на какую сумму")]
    ].filter(([s]) => s === "*" || (s === "requests" ? (canSee(state.role, "spend")) : canSee(state.role, s === "cash" ? "cash" : "bank"))).map(([, h]) => h);
    const short = (n) => { const a = Math.abs(n); return a >= 1e6 ? (n / 1e6).toFixed(a >= 1e7 ? 0 : 1).replace(".", ",") + t(" млн") : a >= 1e3 ? Math.round(n / 1e3) + t(" тыс") : String(Math.round(n)); };
    const unit = (c) => c.source === "requests" ? "" : c.source === "activity" ? "" : " ₴";
    const fmtV = (c, v) => c.source === "activity" ? (v >= 60 ? t("{h} ч {m} мин", { h: Math.floor(v / 60), m: v % 60 }) : t("{m} мин", { m: v })) : c.source === "requests" ? String(v) : money(v) + " ₴";
    const label = (c, k, g) => {
      if (c.source === "requests") return STATUS()[k] || k;
      if (c.source !== "flow") return k;
      const d = new Date(k + "T12:00:00Z");
      return g === "month" ? d.toLocaleDateString(L.locale, { month: "short", year: "2-digit", timeZone: "UTC" }) : d.toLocaleDateString(L.locale, { day: "numeric", month: "short", timeZone: "UTC" });
    };
    const two = (c) => (c.source === "flow" || c.source === "companies") && c.dir !== "in" && c.dir !== "out";
    const val = (c, r) => c.source === "flow" || c.source === "companies" ? (c.dir === "out" ? r.b : r.a) : r.a;
    const sub = (c, d) => {
      const p = ["balances", "cash"].includes(c.source) ? t("сейчас") : (PERIOD()[c.period || "30d"] || "");
      const s = c.source === "flow" || c.source === "companies" ? (c.dir === "in" ? t("приход") : c.dir === "out" ? t("расход") : "") : c.source === "counterparties" ? (c.dir === "in" ? t("поступления") : t("платежи")) : "";
      return [s, p].filter(Boolean).join(" · ");
    };

    function draw(c, d) {
      const rows = (d && d.rows) || [];
      if (!rows.length || rows.every((r) => !Number(r.a) && !Number(r.b))) return `<div class="ch-empty">${t("Нет данных за этот период.")}</div>`;
      const g = d.group;
      if (c.type === "hbar") {
        const n = c.top || 8, show = rows.slice(0, n), rest = rows.slice(n);
        const max = Math.max(...show.map((r) => Math.max(Number(val(c, r)) || 0, two(c) ? Number(r.b) || 0 : 0)), 1);
        const bar = (v, cls) => `<i class="${cls}" data-s="width:${Math.max(0.5, (Number(v) || 0) / max * 100).toFixed(1)}%"></i>`;
        return `<div class="ch-h">${show.map((r) => `<div class="ch-hr" title="${esc(label(c, r.k, g) + ": " + fmtV(c, Number(val(c, r)) || 0) + (two(c) ? " / " + fmtV(c, Number(r.b) || 0) : ""))}">
            <span class="ch-hl">${esc(label(c, r.k, g))}</span><span class="ch-hb">${two(c) ? bar(r.a, "in") + bar(r.b, "out") : bar(val(c, r), "one")}</span>
            <b class="num">${esc(two(c) ? short(Number(r.a) || 0) + " / " + short(Number(r.b) || 0) : short(Number(val(c, r)) || 0))}</b></div>`).join("")}
          ${rest.length ? `<div class="ch-more">${t("и ещё {n}", { n: rest.length })}</div>` : ""}</div>`;
      }
      if (c.type === "pie") {
        const items = rows.map((r) => ({ k: label(c, r.k, g), v: Math.max(0, Number(val(c, r)) || 0) })).filter((x) => x.v > 0);
        const top = items.slice(0, 6), other = items.slice(6).reduce((s, x) => s + x.v, 0);
        if (other > 0) top.push({ k: t("Остальные"), v: other });
        const sum = top.reduce((s, x) => s + x.v, 0) || 1; let a0 = 0;
        const arcs = top.map((x, i) => { const f = x.v / sum, a1 = a0 + f; const r = 15.915; const s = `<circle r="${r}" cx="21" cy="21" fill="none" stroke="${COLORS[i % COLORS.length]}" stroke-width="7" stroke-dasharray="${(f * 100).toFixed(2)} ${(100 - f * 100).toFixed(2)}" stroke-dashoffset="${(25 - a0 * 100).toFixed(2)}"><title>${esc(x.k)}</title></circle>`; a0 = a1; return s; }).join("");
        return `<div class="ch-pie"><svg viewBox="0 0 42 42" class="ch-donut">${arcs}</svg><div class="ch-leg">${top.map((x, i) => `<div><i data-s="background:${COLORS[i % COLORS.length]}"></i><span>${esc(x.k)}</span><b class="num">${esc(c.source === "requests" || c.source === "activity" ? fmtV(c, x.v) : short(x.v))}</b><em>${Math.round(x.v / sum * 100)}%</em></div>`).join("")}</div></div>`;
      }
      const ser = two(c) ? [["a", "in"], ["b", "out"]] : [[c.dir === "out" ? "b" : "a", c.source === "flow" ? (c.dir === "out" ? "out" : "in") : "one"]];
      const max = Math.max(...rows.flatMap((r) => ser.map(([k]) => Number(r[k]) || 0)), 1);
      const step = Math.max(1, Math.ceil(rows.length / 6));
      const axis = `<div class="ch-x">${rows.map((r, i) => `<span>${i % step === 0 ? esc(label(c, r.k, g)) : ""}</span>`).join("")}</div>`;
      const tip = (r) => esc(label(c, r.k, g) + ": " + ser.map(([k]) => fmtV(c, Number(r[k]) || 0)).join(" / "));
      const top = `<div class="ch-max num">${esc(short(max))}${esc(unit(c))}</div>`;
      if (c.type === "line") {
        const pts = (k) => rows.map((r, i) => `${(rows.length === 1 ? 50 : i / (rows.length - 1) * 100).toFixed(2)},${(100 - (Number(r[k]) || 0) / max * 100).toFixed(2)}`).join(" ");
        return `${top}<div class="ch-plot"><svg viewBox="0 0 100 100" preserveAspectRatio="none" class="ch-line">${ser.map(([k, cls]) => `<polyline class="${cls}" points="${pts(k)}" vector-effect="non-scaling-stroke"/>`).join("")}</svg>
          <div class="ch-hit">${rows.map((r) => `<span title="${tip(r)}"></span>`).join("")}</div></div>${axis}`;
      }
      return `${top}<div class="ch-plot ch-cols">${rows.map((r) => `<span class="ch-col" title="${tip(r)}">${ser.map(([k, cls]) => `<i class="${cls}" data-s="height:${((Number(r[k]) || 0) / max * 100).toFixed(1)}%"></i>`).join("")}</span>`).join("")}</div>${axis}`;
    }
    const legend = (c) => two(c) ? `<span class="ch-lg"><i class="in"></i>${t("приход")}<i class="out"></i>${t("расход")}</span>` : "";
    /* Charts made from a query (public.app_chart_query): any grouping, period and measures. */
    const MNAME = () => ({ income: t("приход"), expense: t("расход"), net: t("итог"), count: t("кол-во"), avg: t("средний"), max: t("наибольший"), amount: t("сумма"), balance: t("остаток"), plan: t("ожидается"), came: t("пришло"), left: t("ещё ждём") });
    const WD = () => [t("Пн"), t("Вт"), t("Ср"), t("Чт"), t("Пт"), t("Сб"), t("Вс")];
    const SPAL = ["var(--accent)", "#38bdf8", "var(--in)", "var(--warn)", "#c084fc", "var(--out)", "#94a3b8"];
    const whole = (v) => money(Math.round(Number(v) || 0)).replace(/[,.]00$/, "");
    const fv = (m, v) => m === "count" ? String(Math.round(Number(v) || 0)) : whole(v) + " ₴";
    const sv = (m, v) => m === "count" ? String(Math.round(Number(v) || 0)) : short(Number(v) || 0);
    const dt = (k, o) => new Date(String(k).slice(0, 10) + "T12:00:00Z").toLocaleDateString(L.locale, Object.assign({ timeZone: "UTC" }, o));
    const keyLabel = (x, k) => {
      if (k === null || k === undefined || k === "") return "—";
      if (k === "__other") return t("Остальные");
      if (x === "day" || x === "week") return dt(k, { day: "numeric", month: "short" });
      if (x === "month") return dt(k, { month: "short", year: "2-digit" });
      if (x === "quarter") { const d = new Date(String(k).slice(0, 10) + "T12:00:00Z"); return t("{q} кв. {y}", { q: Math.floor(d.getUTCMonth() / 3) + 1, y: String(d.getUTCFullYear()).slice(2) }); }
      if (x === "year") return String(k).slice(0, 4);
      if (x === "weekday") return WD()[(Number(k) || 1) - 1] || String(k);
      if (x === "status") return STATUS()[k] || String(k);
      if (x === "direction") return k === "in" ? t("приход") : k === "out" ? t("расход") : String(k);
      if (x === "internal" || x === "urgent") return k === "yes" || k === true || k === "true" ? t("да") : t("нет");
      return String(k);
    };
    const span = (d) => {
      if (!d || !d.from || !d.to) return "";
      if (d.from === d.to) return dt(d.from, { day: "numeric", month: "short" });
      const y = d.from.slice(0, 4) !== d.to.slice(0, 4);
      return dt(d.from, y ? { day: "numeric", month: "short", year: "2-digit" } : { day: "numeric", month: "short" }) + " – " + dt(d.to, { day: "numeric", month: "short", year: y ? "2-digit" : undefined });
    };
    const noInternal = (d) => (["ops", "cash"].includes(d.dataset) && d.internal === "exclude") || d.dataset === "kpi" || d.dataset === "forecast";
    function subQ(c, d) {
      if (d.dataset === "limits") return span(d);
      const p = d.dataset === "balances" || d.dataset === "kpi" ? t("сейчас") : d.dataset === "forecast" ? t("оценка") : span(d);
      return [p, noInternal(d) ? t("без внутренних перемещений") : d.internal === "only" ? t("только внутренние перемещения") : ""].filter(Boolean).join(" · ");
    }
    const empty = () => `<div class="ch-empty">${t("Нет данных за этот период.")}</div>`;
    const sw = (color, name) => `<span class="ch-sw"><i data-s="background:${color}"></i>${esc(name)}</span>`;
    const mColor = (m, i) => m === "income" || m === "came" ? "var(--in)" : m === "plan" ? "#94a3b8" : m === "expense" ? "var(--out)" : SPAL[i % SPAL.length];

    function drawKpi(d) {
      const wk = Number(d.week) || 0;
      return `<div class="kpi">
        <div><span>${t("На счетах")}</span><b class="num">${esc(whole(d.balance))} ₴</b></div>
        <div><span>${t("За 7 дней")}</span><b class="num ${wk < 0 ? "neg" : wk > 0 ? "pos" : ""}">${wk > 0 ? "+" : wk < 0 ? "−" : ""}${esc(whole(Math.abs(wk)))} ₴</b></div>
        <div><span>${t("Заявки ждут")}</span><b class="num">${esc(String(Number(d.pending) || 0))}</b>${Number(d.pending_sum) ? `<em class="num">${esc(whole(d.pending_sum))} ₴</em>` : ""}</div></div>`;
    }
    function drawWf(d) {
      const st = Number(d.start) || 0, inc = Number(d.income) || 0, ex = Number(d.expense) || 0, it = Number(d.internal) || 0, end = Number(d.end) || 0;
      const a1 = st + inc, a2 = a1 - ex, a3 = a2 + it;
      const steps = [
        [t("Было"), 0, st, "base", whole(st) + " ₴"],
        [t("Приход"), st, a1, "in", "+" + whole(inc) + " ₴"],
        [t("Расход"), a1, a2, "out", "−" + whole(ex) + " ₴"],
        ...(it ? [[t("Внутренние, не оборот"), a2, a3, "mid", (it > 0 ? "+" : "−") + whole(Math.abs(it)) + " ₴"]] : []),
        [t("Стало"), 0, end, "base", whole(end) + " ₴"]
      ];
      const lo = Math.min(0, ...steps.map((s) => Math.min(s[1], s[2]))), hi = Math.max(1, ...steps.map((s) => Math.max(s[1], s[2])));
      const pc = (v) => ((v - lo) / (hi - lo) * 100).toFixed(2);
      const top = (d.top || []).slice(0, 4);
      return `<div class="wf">${steps.map(([n, a, b, cls, txt]) => `<div class="wf-r"><span class="wf-l">${esc(n)}</span>
          <span class="wf-t"><i class="${cls}" data-s="left:${pc(Math.min(a, b))}%;width:${Math.max(0.6, pc(Math.max(a, b)) - pc(Math.min(a, b))).toFixed(2)}%"></i></span>
          <b class="num">${esc(txt)}</b></div>`).join("")}</div>
        ${top.length ? `<div class="wf-top"><span>${t("Больше всего ушло:")}</span> ${top.map((x) => `<span title="${esc(x.k + ": " + whole(x.v) + " ₴")}">${esc(String(x.k).replace(/^(ТОВ|ФОП)[, ]+/i, ""))} <b class="num">${esc(short(Number(x.v) || 0))}</b></span>`).join(" · ")}</div>` : ""}`;
    }
    function drawFc(d) {
      const rows = (d.rows || []).filter((r) => r && r.b !== null && r.b !== undefined);
      if (rows.length < 2) return empty();
      const vals = rows.map((r) => Number(r.b) || 0), lo = Math.min(...vals), hi = Math.max(...vals), rng = (hi - lo) || 1;
      const xy = (r, i) => `${(i / (rows.length - 1) * 100).toFixed(2)},${(96 - ((Number(r.b) || 0) - lo) / rng * 88).toFixed(2)}`;
      const k = rows.findIndex((r) => r.f), cut = k < 0 ? rows.length : k;
      const past = rows.slice(0, cut).map((r, i) => xy(r, i)).join(" ");
      const fut = k < 0 ? "" : rows.slice(Math.max(0, cut - 1)).map((r, i) => xy(r, i + Math.max(0, cut - 1))).join(" ");
      const xNow = ((cut - 1) / (rows.length - 1) * 100).toFixed(2);
      const last = rows[rows.length - 1], avg = Number(d.avg) || 0;
      return `<div class="fc-head"><span>${t("Сейчас")} <b class="num">${esc(whole(d.balance))} ₴</b></span><span>→ ${esc(dt(last.k, { day: "numeric", month: "short" }))} ≈ <b class="num">${esc(whole(d.end))} ₴</b></span>
          <em>${t("в среднем {v} в день", { v: (avg >= 0 ? "+" : "−") + whole(Math.abs(avg)) + " ₴" })}</em></div>
        <div class="ch-plot fc"><svg viewBox="0 0 100 100" preserveAspectRatio="none" class="ch-line">
          <line x1="${xNow}" x2="${xNow}" y1="0" y2="100" class="now" vector-effect="non-scaling-stroke"/>
          <polyline class="one" points="${past}" vector-effect="non-scaling-stroke"/>${fut ? `<polyline class="one est" points="${fut}" vector-effect="non-scaling-stroke"/>` : ""}</svg>
          <div class="ch-hit">${rows.map((r) => `<span title="${esc(dt(r.k, { day: "numeric", month: "short" }) + ": " + whole(r.b) + " ₴" + (r.f ? " · " + t("оценка") : ""))}"></span>`).join("")}</div></div>
        <div class="ch-x fc-x"><span>${esc(dt(rows[0].k, { day: "numeric", month: "short" }))}</span><span>${t("сегодня")}</span><span>${esc(dt(last.k, { day: "numeric", month: "short" }))}</span></div>
        <div class="fc-note">${t("Пунктир — оценка по среднему за 90 дней, не обещание.")}</div>`;
    }
    // Income since 1 January by company: one bar each, coloured as it nears the single-tax limit.
    function drawLimit(d) {
      const rows = d.rows || [];
      if (!rows.length) return empty();
      const max = Math.max(1, ...rows.map((r) => Number(r.v) || 0));
      const mln = (v) => { const x = Number(v) || 0; return x >= 1e6 ? (x / 1e6).toFixed(2).replace(".", ",") + t(" млн") : Math.round(x / 1e3) + t(" тыс"); };
      const G = [[1, t("1 группа")], [2, t("2 группа")], [3, t("3 группа")], [0, t("без лимита")]];
      return `<div class="lm">${rows.map((r) => {
          const pct = Number(r.pct), lvl = !r.lim ? "free" : pct >= 95 ? "bad" : pct >= 80 ? "warn" : "ok", unsure = r.lim && !r.ok;
          const part = r.cash !== undefined && (r.cash !== null || (r.miss || []).length), more = (r.miss || []).length > 0, cashW = Number(r.cash) > 0 ? Number(r.cash) / max * 100 : 0;
          const tip = `${r.k}: ${whole(r.v)} ₴` + (part ? ` (${cashParts(r)})` : "") + (r.lim ? ` · ${Math.round(pct)}% ${t("лимита")} ${whole(r.lim)} ₴ (${t("{g} группа", { g: r.g })}${unsure ? ", " + t("уточнить") : ""})` : ` · ${t("без лимита")}`);
          return `<div class="lm-r${d.edit ? " ed" : ""}" data-lm="${esc(r.id)}" title="${esc(tip)}">
            <span class="lm-n">${esc(String(r.k).replace(/^(ФОП|ТОВ)[, ]+/i, ""))}${unsure ? `<sup>?</sup>` : ""}</span>
            <span class="lm-b"><i class="${lvl}" data-s="width:${Math.max(0.5, (Number(r.v) || 0) / max * 100 - cashW).toFixed(1)}%"></i>${cashW ? `<i class="cash" data-s="left:${((Number(r.v) || 0) / max * 100 - cashW).toFixed(1)}%;width:${cashW.toFixed(1)}%"></i>` : ""}</span>
            <b class="num ${lvl}">${esc(mln(r.v))}${more ? "+" : ""}</b></div>
            ${d.edit ? `<div class="lm-ed" data-lme="${esc(r.id)}" hidden>${G.map(([g, n]) => `<button type="button" class="chip${(Number(r.g) || 0) === g && (r.ok || !r.lim) ? " on" : ""}" data-tg="${esc(r.id)}" data-g="${g}">${esc(n)}</button>`).join("")}</div>` : ""}`;
        }).join("")}</div>
        <div class="fc-note">${esc(t("Жёлтый — 80% лимита, красный — 95%."))}${d.edit ? " " + esc(t("Нажмите строку, чтобы указать группу.")) : ""}${rows.some((r) => (r.miss || []).length) ? " " + esc(t("Знак + — не все наличные чеки загружены, на деле больше.")) : ""}${d.cash_ok ? ` <button type="button" class="link-btn lm-cash" data-fopcash>${esc(t("Наличные чеки: загружены у {n} из {m} ФОП", { n: rows.filter((r) => r.miss && !r.miss.length).length, m: rows.filter((r) => r.miss).length }))}</button>` : ""}</div>`;
    }
    function drawQ(c, d) {
      if (!d) return empty();
      if (d.dataset === "kpi") return drawKpi(d);
      if (d.dataset === "waterfall") return drawWf(d);
      if (d.dataset === "forecast") return drawFc(d);
      if (d.dataset === "limits") return drawLimit(d);
      const rows = d.rows || [], ms = d.measures && d.measures.length ? d.measures : ["v"], x = d.x;
      if (!rows.length || rows.every((r) => (r.v || []).every((v) => !Number(v)))) return empty();
      const m0 = ms[0], v0 = (r) => Number((r.v || [])[0]) || 0;
      if (c.type === "number" || (!x && c.type !== "table")) {
        const r = rows[0];
        return `<div class="ch-num">${ms.map((m, i) => `<div><span>${esc(MNAME()[m] || m)}</span><b class="num">${esc(fv(m, (r.v || [])[i]))}</b></div>`).join("")}</div>`;
      }
      if (d.split) return drawSplit(c, d);
      if (c.type === "table") {
        return `<div class="ch-tw"><table class="ch-tbl"><thead><tr><th></th>${ms.map((m) => `<th>${esc(MNAME()[m] || m)}</th>`).join("")}</tr></thead><tbody>
          ${rows.map((r) => `<tr><td>${esc(keyLabel(x, r.k))}</td>${ms.map((m, i) => `<td class="num">${esc(fv(m, (r.v || [])[i]))}</td>`).join("")}</tr>`).join("")}
          ${d.rest && d.rest.n ? `<tr class="rest"><td>${t("и ещё {n}", { n: d.rest.n })}</td>${ms.map((m, i) => `<td class="num">${esc(fv(m, (d.rest.v || [])[i]))}</td>`).join("")}</tr>` : ""}</tbody></table></div>`;
      }
      if (c.type === "hbar") {
        const prev = d.prev && d.prev.v ? d.prev.v : null;
        const max = Math.max(1, ...rows.map((r) => Math.max(...ms.map((_, i) => Math.abs(Number((r.v || [])[i]) || 0)), prev && prev[r.k] ? Number(prev[r.k]) : 0)));
        const w = (v) => Math.max(0.5, Math.abs(Number(v) || 0) / max * 100).toFixed(1);
        return `<div class="ch-h">${rows.map((r) => {
            const p = prev ? Number(prev[r.k]) : NaN, cur = v0(r);
            const dlt = prev && p > 0 ? Math.round((cur - p) / p * 100) : null;
            return `<div class="ch-hr${prev ? " cmp" : ""}" title="${esc(keyLabel(x, r.k) + ": " + ms.map((m, i) => fv(m, (r.v || [])[i])).join(" / ") + (prev ? " · " + t("прошлый период: {v}", { v: p > 0 ? fv(m0, p) : "0" }) : ""))}">
              <span class="ch-hl">${esc(keyLabel(x, r.k))}</span>
              <span class="ch-hb">${ms.map((m, i) => `<i data-s="width:${w((r.v || [])[i])}%;background:${mColor(m, i)}"></i>`).join("")}${prev && p > 0 ? `<s data-s="left:${w(p)}%"></s>` : ""}</span>
              <b class="num">${esc(ms.map((m, i) => sv(m, (r.v || [])[i])).join(" / "))}</b>${prev ? `<em class="${!dlt ? "" : (dlt > 0) === (m0 === "expense") ? "bad" : "good"}">${dlt === null ? t("новый") : (dlt > 0 ? "+" : "") + dlt + "%"}</em>` : ""}</div>`;
          }).join("")}
          ${d.rest && d.rest.n ? `<div class="ch-more">${t("и ещё {n} на {v}", { n: d.rest.n, v: sv(m0, (d.rest.v || [])[0]) + (m0 === "count" ? "" : " ₴") })}</div>` : ""}</div>`;
      }
      if (c.type === "pie") {
        const items = rows.map((r) => ({ k: keyLabel(x, r.k), v: Math.max(0, v0(r)) })).filter((i) => i.v > 0);
        const top = items.slice(0, 6), other = items.slice(6).reduce((s, i) => s + i.v, 0) + (d.rest && d.rest.v ? Math.max(0, Number(d.rest.v[0]) || 0) : 0);
        if (other > 0) top.push({ k: t("Остальные"), v: other });
        const sum = top.reduce((s, i) => s + i.v, 0) || 1; let a0 = 0;
        const arcs = top.map((i, n) => { const f = i.v / sum; const s = `<circle r="15.915" cx="21" cy="21" fill="none" stroke="${COLORS[n % COLORS.length]}" stroke-width="7" stroke-dasharray="${(f * 100).toFixed(2)} ${(100 - f * 100).toFixed(2)}" stroke-dashoffset="${(25 - a0 * 100).toFixed(2)}"><title>${esc(i.k)}</title></circle>`; a0 += f; return s; }).join("");
        return `<div class="ch-pie"><svg viewBox="0 0 42 42" class="ch-donut">${arcs}</svg><div class="ch-leg">${top.map((i, n) => `<div title="${esc(i.k + ": " + fv(m0, i.v))}"><i data-s="background:${COLORS[n % COLORS.length]}"></i><span>${esc(i.k)}</span><b class="num">${esc(sv(m0, i.v))}</b><em>${Math.round(i.v / sum * 100)}%</em></div>`).join("")}</div></div>`;
      }
      // Columns or lines, one series per measure.
      const ser = ms.map((m, i) => ({ m, i, color: mColor(m, i) }));
      const all = rows.flatMap((r) => ser.map((s) => Number((r.v || [])[s.i]) || 0));
      return cols(c.type === "line", rows.map((r) => ({ k: keyLabel(x, r.k), vals: ser.map((s) => Number((r.v || [])[s.i]) || 0) })), ser.map((s) => ({ color: s.color, name: MNAME()[s.m] || s.m, m: s.m })), all, false);
    }
    // keys: [{k, vals[]}], ser: [{color, name, m}]
    function cols(line, keys, ser, all, stack) {
      const lo = Math.min(0, ...all), hi = Math.max(0, ...all, 1e-9);
      const top = stack ? Math.max(1e-9, ...keys.map((k) => k.vals.reduce((s, v) => s + Math.max(0, v), 0))) : hi;
      const rng = (top - lo) || 1, m = ser[0].m;
      const step = Math.max(1, Math.ceil(keys.length / 6));
      const axis = `<div class="ch-x">${keys.map((k, i) => `<span>${i % step === 0 ? esc(k.k) : ""}</span>`).join("")}</div>`;
      const tip = (k) => esc(k.k + ": " + ser.map((s, i) => (ser.length > 1 ? s.name + " " : "") + fv(s.m, k.vals[i])).join(" · "));
      const head = `<div class="ch-max num">${esc(sv(m, top))}${m === "count" ? "" : " ₴"}${lo < 0 ? ` · ${esc(sv(m, lo))}` : ""}</div>`;
      if (line) {
        const y = (v) => (100 - (v - lo) / rng * 100).toFixed(2);
        const pts = (i) => keys.map((k, n) => `${(keys.length === 1 ? 50 : n / (keys.length - 1) * 100).toFixed(2)},${y(k.vals[i])}`).join(" ");
        return `${head}<div class="ch-plot"><svg viewBox="0 0 100 100" preserveAspectRatio="none" class="ch-line">${ser.map((s, i) => `<polyline data-s="stroke:${s.color}" points="${pts(i)}" vector-effect="non-scaling-stroke"/>`).join("")}</svg>
          <div class="ch-hit">${keys.map((k) => `<span title="${tip(k)}"></span>`).join("")}</div></div>${axis}`;
      }
      const zero = lo < 0 ? (0 - lo) / rng * 100 : 0;
      return `${head}<div class="ch-plot ch-cols${stack ? " stk" : ""}">${keys.map((k) => `<span class="ch-col" title="${tip(k)}">${stack
          ? `<span class="stk-c">${ser.map((s, i) => k.vals[i] > 0 ? `<i data-s="height:${(k.vals[i] / rng * 100).toFixed(2)}%;background:${s.color}"></i>` : "").join("")}</span>`
          : ser.map((s, i) => { const v = k.vals[i], h = Math.abs(v) / rng * 100; return `<b class="bw"><i data-s="bottom:${(v < 0 ? zero - h : zero).toFixed(2)}%;height:${h.toFixed(2)}%;background:${v < 0 ? "var(--out)" : s.color}"></i></b>`; }).join("")}</span>`).join("")}</div>${axis}`;
    }
    function drawSplit(c, d) {
      const x = d.x, m = (d.measures || ["v"])[0];
      const names = Array.isArray(d.series) && d.series.length ? d.series.slice() : [...new Set((d.rows || []).map((r) => r.s))];
      if (names.includes("__other")) { names.splice(names.indexOf("__other"), 1); names.push("__other"); }
      const ks = [...new Set((d.rows || []).map((r) => r.k))];
      const by = new Map(); (d.rows || []).forEach((r) => by.set(r.k + "\u0001" + r.s, Number((r.v || [])[0]) || 0));
      const ser = names.map((n, i) => ({ name: keyLabel("", n), color: n === "__other" ? "#94a3b8" : SPAL[i % SPAL.length], m }));
      const keys = ks.map((k) => ({ k: keyLabel(x, k), vals: names.map((n) => by.get(k + "\u0001" + n) || 0) }));
      return cols(c.type === "line", keys, ser, keys.flatMap((k) => k.vals), c.type !== "line") +
        `<div class="ch-legs">${ser.map((s) => sw(s.color, String(s.name).replace(/^(ФОП|ТОВ)[, ]+/i, ""))).join("")}</div>`;
    }
    function legendQ(c, d) {
      if (!d || d.split || ["kpi", "waterfall", "forecast", "limits"].includes(d.dataset)) return "";
      const ms = d.measures || [];
      if (c.type === "hbar" && d.prev) return `<span class="ch-lg">${sw("var(--accent)", t("сейчас"))}<span class="ch-sw"><s></s>${t("прошлый")}</span></span>`;
      if (ms.length < 2 || c.type === "number" || c.type === "table" || c.type === "pie") return "";
      return `<span class="ch-lg">${ms.map((m, i) => sw(mColor(m, i), MNAME()[m] || m)).join("")}</span>`;
    }

    // график по журналу, который человеку не открыт: сервер отказывает — пишем это, а не «не получилось»
    const chartErr = (ex) => /not_allowed|42501/.test(String((ex && (ex.message + " " + ex.code)) || "")) ? t("Нет доступа к этим данным.") : t("Не получилось загрузить.");
    async function load(c) {
      const el = $(`[data-ch="${c.id}"] .ch-body`); if (!el) return;
      let d;
      if (c.q && typeof c.q === "object") {
        try { d = await Api.rpc("app_chart_query", { q: Object.assign({}, c.q, { lang: L.lang }) }); }
        catch (ex) { el.innerHTML = `<div class="ch-empty">${chartErr(ex)}</div>`; return; }
        if (!el.isConnected) return;
        try { el.innerHTML = drawQ(c, d); } catch (_) { el.innerHTML = empty(); } paint(el);
        const s = $(`[data-ch="${c.id}"] .ch-sub`); if (s) s.innerHTML = esc(subQ(c, d || {})) + legendQ(c, d); if (s) paint(s);
        return;
      }
      try { d = await Api.rpc("app_chart_data", { p: { source: c.source, type: c.type, period: c.period, group: c.group, dir: c.dir, company: c.company, top: c.top } }); }
      catch (ex) { el.innerHTML = `<div class="ch-empty">${chartErr(ex)}</div>`; return; }
      if (!el.isConnected) return;
      el.innerHTML = draw(c, d); paint(el);
      const s = $(`[data-ch="${c.id}"] .ch-sub`); if (s) s.innerHTML = esc(sub(c, d)) + legend(c); if (s) paint(s);
    }
    const name = (c) => state.chartsDefault ? t(c.title) : c.title;

    async function save(list, note) {
      try {
        const r = await Api.rpc("app_home_charts_save", { p: { charts: list } });
        state.charts = Array.isArray(r) ? r : []; state.chartsDefault = list === null;
        if (note) toast(note);
        if (state.route === "home") {
          const pane = $("#hiPane-charts");
          if (pane) renderChartsInto(pane); else render($("#main"));
        }
      } catch (_) { toast(t("Не получилось сохранить. Обновите страницу.")); }
    }

    const wideOf = (c) => c.q ? ["kpi", "forecast", "bar", "line", "stack", "limit"].includes(c.type) : !(c.type === "hbar" || c.type === "pie");
    function renderChartsInto(pane) {
      const list = state.charts || [];
      const hints = HINTS();
      pane.innerHTML = `<div id="hmChartsHost">
        ${list.length ? `<div class="ch-grid fade-in">${list.map((c) => `<div class="card ch ${wideOf(c) ? "ch-wide" : ""} cht-${esc(c.type || "bar")}" data-ch="${esc(c.id)}">
            <div class="ch-head"><div class="ch-t"><b>${esc(name(c))}</b><span class="ch-sub"></span></div>
              <button type="button" class="icon-btn ch-x-btn" data-rm="${esc(c.id)}" title="${t("Убрать с главной")}" aria-label="${t("Убрать с главной")}">${I.x}</button></div>
            <div class="ch-body"><div class="sk sk-line"></div><div class="sk sk-line"></div><div class="sk sk-line"></div></div></div>`).join("")}</div>`
          : `<div class="card ch-none fade-in">${t("Графиков нет. Попросите помощника построить нужный.")}</div>`}
        <details class="ch-hints-fold fade-in"><summary>${I.sparkle}<span>${L.lang === "uk" ? "Додати або налаштувати графіки" : L.lang === "en" ? "Add or customize charts" : "Добавить или настроить графики"}</span>${state.chartsDefault ? "" : `<button type="button" class="link-btn ch-reset-inline" id="chReset">${t("Вернуть стандартные")}</button>`}</summary>
          <div class="ch-chips">${hints.map((h) => `<button type="button" class="chip" data-hint>${esc(h)}</button>`).join("")}</div></details></div>`;
      const host = $("#hmChartsHost");
      host.onclick = (e) => {
        const rm = e.target.closest("[data-rm]");
        if (rm) { const id = rm.dataset.rm, c = list.find((x) => x.id === id); save(list.filter((x) => x.id !== id), t("Убрано: {n}", { n: c ? name(c) : "" })); return; }
        const h = e.target.closest("[data-hint]"); if (h) { Ai.ask(t("Построй на главной график: ") + h.textContent); return; }
        if (e.target.closest("#chReset")) save(null, t("Стандартные графики вернулись"));
      };
      host.addEventListener("click", async (e) => {
        const fc = e.target.closest("[data-fopcash]");
        if (fc) { const c = list.find((x) => x.id === (fc.closest("[data-ch]") || {}).dataset?.ch); openFopCash(null, () => { if (c) load(c); }); return; }
        const g = e.target.closest("[data-tg]");
        if (g) {
          const c = list.find((x) => x.id === (g.closest("[data-ch]") || {}).dataset?.ch);
          g.disabled = true;
          try { await Api.rpc("app_company_tax_group_set", { p_company: g.dataset.tg, p_group: Number(g.dataset.g) }); toast(t("Группа сохранена")); }
          catch (_) { toast(t("Не получилось сохранить. Обновите страницу.")); }
          if (c) load(c); return;
        }
        const r = e.target.closest(".lm-r.ed[data-lm]");
        if (r) { const box = r.parentNode.querySelector(`[data-lme="${r.dataset.lm}"]`); if (box) box.hidden = !box.hidden; }
      });
      list.forEach(load);
    }

    function renderLimitsInto(pane) {
      if (!pane) return;
      const c = { id: "dlim-home", type: "limit", q: { dataset: "limits" }, title: t("Приход с начала года по организациям") };
      pane.innerHTML = `<div class="card hi-lim-card cht-limit fade-in" data-ch="${esc(c.id)}">
        <div class="hi-lim-head"><div class="ch-t"><b>${esc(c.title)}</b><span class="ch-sub"></span></div></div>
        <div class="ch-body"><div class="sk sk-line"></div><div class="sk sk-line"></div><div class="sk sk-line"></div></div></div>`;
      pane.onclick = async (e) => {
        if (e.target.closest("[data-fopcash]")) { openFopCash(null, () => load(c)); return; }
        const g = e.target.closest("[data-tg]");
        if (g) {
          g.disabled = true;
          try { await Api.rpc("app_company_tax_group_set", { p_company: g.dataset.tg, p_group: Number(g.dataset.g) }); toast(t("Группа сохранена")); }
          catch (_) { toast(t("Не получилось сохранить. Обновите страницу.")); }
          load(c); return;
        }
        const r = e.target.closest(".lm-r.ed[data-lm]");
        if (r) { const box = r.parentNode.querySelector(`[data-lme="${r.dataset.lm}"]`); if (box) box.hidden = !box.hidden; }
      };
      load(c);
    }

    function render(main) {
      if (window.adonaiHomeCockpit) {
        window.adonaiHomeCockpit(main, {
          Api, esc, toast, openDrawer, closeDrawer, I, lang: L.lang,
          me: () => Api.user && Api.user.id,
          onTaskChanged: () => Tasks.count(),
          // У владельца и директора одна и та же касса первой на главной, без дублирующей вкладки.
          cash: (state.role === "owner" || state.director) && Cash.homeOk() ? { render: Cash.renderHome, refresh: Cash.refreshHome } : null,
          // «Затраты фирмы»: тот же отчёт «Затраты», видят владелец и директор, если отчёты им открыты; сервер проверяет сам
          costs: window.adonaiCostHome && (state.role === "owner" || state.director) && accView("acc.reports") ? { render: (el, force) => window.adonaiCostHome(el, { Api, esc, t, lang: L.lang, force, isoToday, openDrawer, me: () => Api.user && Api.user.id, docs: (k, x) => Reports.openCell(k, "", x), report: Reports.openCost }) } : null,
          // затраты подразделений из один-эс: тот же круг, что у «Затрат фирмы»; сервер проверяет сам
          depts: window.adonaiDeptHome && (state.role === "owner" || state.director) && accView("acc.reports") ? { render: (el, force) => window.adonaiDeptHome(el, { Api, esc, lang: L.lang, force, isoToday, openDrawer, me: () => Api.user && Api.user.id, openDoc: (kind, id) => window.adonaiReceipts.openDoc(rcCtx(), kind, id, { push: true }) }) } : null,
          limitsChart: accView("bank.journal") ? { render: renderLimitsInto } : null,
          // «Кто сколько работает»: тот же круг людей, что у раздела «Фотография дня»; сервер проверяет сам
          team: window.adonaiTeamBoard && canSee(state.role, "workday") ? { render: (el, force) => window.adonaiTeamBoard(el, { Api, esc, lang: L.lang, force, me: () => Api.user && Api.user.id, openEmpCard: (eid) => Pay.openCard(eid) }) } : null,
          metrics: {
            hasMoney: !!window.AdonaiMorning,
            hasCharts: true,
            hasMilk: canSee(state.role, "milk") && !!window.milkHome,
            hasReview: (state.role === "owner" || state.director) && canSee(state.role, "bank") && !!window.adonaiReview,
            renderMoney: (pane) => window.AdonaiMorning.render(pane, { Api, esc, money, ago, lang: L.lang, I, metricsOnly: true }),
            renderCharts: (pane) => renderChartsInto(pane),
            renderMilk: (pane) => window.milkHome(pane, { Api, esc }),
            renderReview: (pane) => window.adonaiReview(pane, { Api, esc, money, isoToday, addDays, docNo, lang: L.lang, detail: Bank.detail })
          }
        });
        return;
      }
      renderChartsInto(main);
    }
    return { render };
  })();
  const Spend = (() => {
    let src = null, list = [], over = [], tab = "", busy = false, touched = 0;
    const flt = { kind: "", co: "", acc: "", cp: "", from: isoToday(), to: isoToday(), who: "" };
    const canPay = () => accEdit("spend.all");
    // A director sees all requests, like the one who pays, but has no buttons.
    const seeAll = () => canPay() || !!state.director;
    const isOwner = () => accEdit("spend.approve");
    const myId = () => Api.user && Api.user.id;
    const ST = {
      draft: ["idle", t("Черновик")], pending: ["wait", t("На согласовании")], approved: ["idle", t("Одобрена")],
      sent: ["idle", t("Создан в Привате")], paid: ["idle", t("Оплачена")], rejected: ["idle", t("Отклонена")], cancelled: ["idle", t("Отменена")]
    };
    // What Privat says about a payment it accepted, read back from the bank.
    const BST = { new: t("В Привате: сохранён, ждёт подписи"), prepared: t("В Привате: готов к отправке"), part_sign: t("В Привате: подписан частично"),
      signed: t("В Привате: подписан"), in_processing: t("Банк проводит платёж"), success: t("Банк провёл платёж"),
      zabrakovan: t("Банк отклонил платёж"), canceled: t("Платёж отменён в банке"), deleted: t("Банк удалил платёж") };
    const bankBad = (r) => ["deleted", "zabrakovan", "canceled"].includes(r.bank_status);
    // Closed: nothing more to do. Rejected, cancelled, or deleted or refused in the bank.
    const closedRq = (r) => r.status === "rejected" || r.status === "cancelled" || (r.status === "sent" && bankBad(r));
    // Still lying in Privat24 after a cancel: the bank never heard about our cancel.
    const bankLeft = (r) => r.status === "cancelled" && r.bank_payment_ref && ["new", "prepared", "part_sign", "signed"].includes(r.bank_status);
    const stOf = (r) => r.status === "sent" && bankBad(r) ? ["idle", BST[r.bank_status]] : r.status === "rejected" ? ["idle", ST.rejected[1]] : (ST[r.status] || ["idle", r.status]);
    const TABS_PAY = [["pending", t("На согласовании")], ["topay", t("К оплате")], ["paid", t("Оплачены")], ["draft", t("Черновики")], ["all", t("Все")], ["closed", t("Отклонены и отменены")]];
    const TABS_MY = [["active", t("В работе")], ["paid", t("Оплачены")], ["all", t("Все")], ["closed", t("Отклонены и отменены")]];
    // Only «На согласовании» shows a count (Оля: only these should light up).
    const TAB_CNT = ["pending"];
    const inTab = (r, k) => k === "closed" ? closedRq(r)
      : closedRq(r) ? false
      : k === "all" ? true
      : k === "topay" ? r.status === "approved" || r.status === "sent"
      : k === "active" ? ["draft", "pending", "approved", "sent"].includes(r.status)
      : r.status === k;
    const shortDate = (iso) => iso ? new Date(String(iso).slice(0, 10) + "T12:00:00Z").toLocaleDateString(L.locale, { day: "numeric", month: "short", timeZone: "UTC" }) : "";
    const when = (ts) => ts ? new Date(ts).toLocaleString(L.locale, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: KYIV }) : "";
    const itemName = (id) => { const it = src && src.items.find((x) => x.id === id); return it ? (it[L.lang] || it.ru) : ""; };
    const accOf = (a) => src && src.accounts.find((x) => x.account === a);
    const deskOf = (id) => src && src.cash.find((x) => x.id === id);
    const coName = (id) => { const c = src && src.companies.find((x) => x.id === id); return c ? c.name : ""; };
    const tail = (a) => "··" + String(a || "").slice(-4);
    const sourceLabel = (r) => r.source_kind === "cash"
      ? t("Касса") + " · " + ((deskOf(r.cash_desk_id) || {}).name || "")
      : [coName(r.company_id), tail(r.source_account)].filter(Boolean).join(" · ");
    const overOf = (r) => over.find((s) => r.source_kind === "cash" ? s.kind === "cash" && s.id === r.cash_desk_id : s.kind === "bank" && s.id === r.source_account);
    const ibanOk = (v) => {
      // счёт из справочника без права «все реквизиты» приходит маской UA…1234; сервер находит его по коду и 4 цифрам
      if (/^UA…\d{4}$/.test(v)) return true;
      if (!/^UA\d{27}$/.test(v)) return false;
      const s = (v.slice(4) + v.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
      let m = 0; for (const ch of s) m = (m * 10 + Number(ch)) % 97;
      return m === 1;
    };
    const ERR = {
      bad_iban: t("Проверьте IBAN получателя: UA и 27 цифр. Похоже, в номере ошибка."),
      bad_code: t("Код ЄДРПОУ — 8 цифр, ІПН — 10 цифр."),
      bad_amount: t("Укажите сумму больше нуля."),
      bad_recipient: t("Укажите получателя."),
      bad_purpose: t("Назначение платежа: от 5 до 420 символов."),
      bad_item: t("Выберите статью расходов."),
      bad_source: t("Выберите, откуда платить."),
      not_editable: t("Эту заявку уже нельзя изменить."),
      not_allowed: t("Нет прав на это действие."),
      owner_only: t("Одобряет только владелец."),
      wrong_status: t("Заявка уже в другом статусе. Обновите страницу."),
      missing_details: t("Для банка нужны IBAN, код и назначение платежа.")
    };
    const errText = (e) => { const m = String((e && e.message) || ""); const k = Object.keys(ERR).find((x) => m.includes(x)); return k ? ERR[k] : /fetch|network/i.test(m) ? t("Нет связи с сервером. Проверьте интернет.") : t("Не получилось. Попробуйте ещё раз."); };
    const BANK_ERR = (code) => /HTTP_403/.test(code) ? t("Банк не разрешил создать платёж. В Приват24 для бизнеса у токена этой организации нужно включить сервис платежей (Інтеграція → Автоклієнт → настройки → Обмеження по сервісам).")
      : /HTTP_401|NO_TOKEN/.test(code) ? t("Банк не принял токен организации. Проверьте токен в Supabase.")
      : /NETWORK/.test(code) ? t("Банк не ответил. Попробуйте ещё раз через минуту.")
      : /PMTMDL016|PMTMDL116/.test(code) ? t("Такой платёж в банке уже есть. Проверьте Приват24.")
      : t("Банк вернул ошибку: {code}", { code });

    async function loadAll() {
      const jobs = [Api.rpc("spend_sources"), Api.select("site_spend_requests", [["select", "*"], ["order", "created_at.desc"], ["limit", "500"]])];
      if (seeAll()) jobs.push(Api.rpc("spend_overview"));
      const [s, l, o] = await Promise.all(jobs);
      src = s; list = (l && l.data) || []; over = o || [];
      badge();
    }
    function badge() {
      const n = seeAll() ? list.filter((r) => r.status === "pending").length : 0;
      $$("[data-spend-badge]").forEach((b) => { b.textContent = n; b.classList.toggle("hidden", !n); });
    }
    async function count() {
      try {
        const { total } = await Api.select("site_spend_requests", [["select", "id"], ["status", "eq.pending"]], { count: true, range: [0, 0] });
        $$("[data-spend-badge]").forEach((b) => { b.textContent = total || 0; b.classList.toggle("hidden", !total); });
      } catch (_) { /* badge stays hidden */ }
    }

    /* ---------- page ---------- */
    async function render(main) {
      const pay = seeAll(), cal = pay && !!window.adonaiPayCal && /^#\/spend\/calendar/.test(location.hash), dj = !!window.adonaiDocs && (accView("doc.spend") || accView("doc.advance")), docs = dj && /^#\/spend\/docs/.test(location.hash);
      main.innerHTML = `
        <div class="page-head fade-in cash-head">
          <div><h1 class="page-title">${t("Заявки на расходы")}</h1>${pay ? "" : `<div class="page-sub">${t("Ваши заявки на оплату")}</div>`}</div>
          ${pay && window.adonaiPayCal || dj ? `<div class="seg" id="rView">${[["", t("Заявки"), !cal && !docs], ...(pay && window.adonaiPayCal ? [["calendar", t("Календарь"), cal]] : []), ...(dj ? [["docs", t("Из один-эс"), docs]] : [])].map(([v, n, on]) => `<button data-v="${v}"${on ? ' class="on"' : ""}>${n}</button>`).join("")}</div>` : ""}
        </div>
        ${cal ? '<section class="section" id="pcRoot"></section>' : docs ? '<section class="section" id="djRoot"></section>' : ""}<section class="section${cal || docs ? " hidden" : ""}">
          <div class="r-tot fade-in" id="rTot"></div>
          <div class="r-flt fade-in" id="rFlt"></div>
          <div class="seg r-tabs fade-in" id="rTabs" role="tablist"></div>
          <div class="r-list" id="rList"><div class="card sk sk-line"></div><div class="card sk sk-line"></div></div>
        </section>`;
      const fab = document.createElement("button");
      fab.type = "button"; fab.id = "newReq"; fab.className = "btn btn-primary fab";
      fab.title = t("Нажмите, чтобы создать заявку. Кнопку можно перетащить.");
      fab.innerHTML = I.plus + `<span>${esc(t("Новая заявка"))}</span>`;
      document.body.appendChild(fab);
      if (state.director || cal || docs) fab.remove(); else floatBtn(fab, "adonai.fab.spend", () => openForm(null));
      if ($("#rView")) $("#rView").onclick = (e) => { const b = e.target.closest("[data-v]"); if (b) location.hash = "#/spend" + (b.dataset.v ? "/" + b.dataset.v : ""); };
      if (docs) window.adonaiDocs($("#djRoot"), docsCtx("money"), "money");
      if (cal) window.adonaiPayCal($("#pcRoot"), { Api, esc, isoToday, lang: L.lang, openDrawer, openReq: (id) => openDetail(id) });
      $("#rTabs").onclick = (e) => { const b = e.target.closest("[data-tab]"); if (b) { tab = b.dataset.tab; drawList(); } };
      $("#rList").onclick = (e) => { const c = e.target.closest("[data-rq]"); if (c) openDetail(Number(c.dataset.rq)); };
      if (Ask) cellMenu($("#rList"), "[data-rq]", (el) => { const r = list.find((x) => x.id === Number(el.dataset.rq)), m = r && Ask.item(Ask.R.spend(askReq(r))); return m && m.length ? [{ label: t("Открыть"), run: () => openDetail(r.id) }, ...m.slice(1)] : []; });
      try { await loadAll(); }
      catch (_) { $("#rList").innerHTML = `<div class="card empty"><div class="big">${I.clipboard}</div><h3>${t("Не получилось загрузить")}</h3><p>${t("Проверьте интернет и обновите страницу.")}</p></div>`; return; }
      if (!main.isConnected || !$("#rFlt")) return;  // человек уже ушёл со страницы, пока сервер отвечал
      if (!tab) tab = pay ? (list.some((r) => r.status === "pending") ? "pending" : "topay") : "active";
      drawFilters(); drawList();
      const m = location.hash.match(/^#\/spend\/(\d+)/);
      if (m) openDetail(Number(m[1]));
      else if (state.spendPrefill) { const pre = state.spendPrefill; state.spendPrefill = null; openForm(null, pre); }
      pageTimer = setInterval(async () => {
        if (state.route !== "spend" || Date.now() - touched < 90000 || $("#drawer").classList.contains("show")) return;
        try { await loadAll(); drawFilters(); drawList(); } catch (_) { /* next tick */ }
      }, 60000);
    }
    async function refresh() { try { await loadAll(); drawFilters(); drawList(); } catch (_) { /* keep what is shown */ } }


    /* ---------- journal: one request per narrow line ---------- */
    const kyivDay = (ts) => ts ? new Date(ts).toLocaleDateString("en-CA", { timeZone: KYIV }) : "";
    const coOfReq = (r) => r.source_kind === "cash" ? ((deskOf(r.cash_desk_id) || {}).company_id ?? r.company_id) : r.company_id;
    const srcKey = (r) => r.source_kind === "cash" ? "c:" + r.cash_desk_id : "b:" + r.source_account;
    const srcName = (k) => {
      if (k.startsWith("c:")) return t("Касса") + " · " + ((deskOf(k.slice(2)) || {}).name || "");
      const a = accOf(k.slice(2));
      return [a ? coName(a.company_id) : "", tail(k.slice(2))].filter(Boolean).join(" ");
    };
    const lc = (v) => String(v || "").toLowerCase();
    const passF = (r) =>
      (!flt.kind || (flt.kind === "cash") === (r.source_kind === "cash")) &&
      (!flt.co || String(coOfReq(r)) === flt.co) &&
      (!flt.acc || srcKey(r) === flt.acc) &&
      (!flt.cp || (docNum(flt.cp) !== null && Number(r.id) === docNum(flt.cp)) || lc(r.recipient_name + " " + (r.recipient_code || "") + " " + (r.recipient_iban || "") + " " + (r.purpose || "")).includes(lc(flt.cp).replace(/\s/g, "") ) || lc(r.recipient_name + " " + (r.purpose || "")).includes(lc(flt.cp).trim())) &&
      (!flt.from || kyivDay(r.created_at) >= flt.from) &&
      (!flt.to || kyivDay(r.created_at) <= flt.to) &&
      (!flt.who || r.created_by_name === flt.who);
    const fltOn = () => Object.values(flt).some(Boolean);

    function row(r) {
      const st = stOf(r);
      const late = r.pay_by && r.pay_by < isoToday() && r.status === "pending";
      const cash = r.source_kind === "cash";
      const item = itemName(r.expense_item_id);
      const by = seeAll() && r.created_by_name ? r.created_by_name : "";
      return `<button type="button" class="jr ${r.urgent && r.status === "pending" ? "jr-urgent" : ""}${closedRq(r) ? " jr-closed" : ""}" data-rq="${r.id}" title="${esc([r.recipient_name, r.purpose, item].filter(Boolean).join("\n"))}">
        <span class="jr-no num">${esc(docNo("spend", r.id))}<i>${esc(shortDate(kyivDay(r.created_at)))}</i></span>
        <span class="jr-kind ${cash ? "cash" : "bank"}" title="${cash ? t("Нал") : t("Безнал")}">${cash ? I.cash : I.bank}</span>
        <span class="jr-src">${esc(sourceLabel(r))}</span>
        <span class="jr-who"><b>${esc(r.recipient_name)}</b><i>${esc(r.purpose || "")}</i></span>
        <span class="jr-tags"><span class="status ${st[0]}">${esc(st[1])}</span>${r.urgent && r.status === "pending" ? `<span class="flag bad">${t("Срочно")}</span>` : ""}${r.pay_by ? `<span class="flag ${late ? "bad" : "idle"}">${esc(t("до {date}", { date: shortDate(r.pay_by) }))}</span>` : ""}</span>
        <span class="jr-by" title="${esc(by)}">${by ? Photos.ava(r.created_by, by, "ava-xs") : ""}</span>
        <span class="jr-clip">${r.file_path ? I.clip : ""}</span>
        <span class="jr-sum num">${money(r.amount)}<i>${esc(cur(r.currency))}</i></span>
      </button>`;
    }

    // Filters above the journal. Built once per load, so typing keeps focus.
    function drawFilters() {
      const box = $("#rFlt"); if (!box) return;
      const pay = seeAll();
      const cos = (src && src.companies) || [];
      const opt = (v, label, cur) => `<option value="${esc(v)}"${String(cur) === String(v) ? " selected" : ""}>${esc(label)}</option>`;
      const keys = [...new Set(list.map(srcKey))]
        .filter((k) => (!flt.kind || (flt.kind === "cash") === k.startsWith("c:")))
        .filter((k) => !flt.co || String(k.startsWith("c:") ? (deskOf(k.slice(2)) || {}).company_id : (accOf(k.slice(2)) || {}).company_id) === flt.co)
        .sort((x, y) => srcName(x).localeCompare(srcName(y)));
      if (flt.acc && !keys.includes(flt.acc)) flt.acc = "";
      const who = [...new Set(list.map((r) => r.created_by_name).filter(Boolean))].sort();
      const names = [...new Set(list.map((r) => r.recipient_name).filter(Boolean))].sort();
      box.innerHTML = `
        <div class="seg seg-sm" id="jKind">${[["", t("Все")], ["bank", t("Безнал")], ["cash", t("Нал")]].map(([k, n]) => `<button type="button" data-k="${k}" class="${flt.kind === k ? "on" : ""}">${n}</button>`).join("")}</div>
        ${cos.length > 1 ? `<select class="select sel-sm" id="fCoF" aria-label="${t("Организация")}">${opt("", t("Все организации"), flt.co)}${cos.map((c) => opt(String(c.id), c.name, flt.co)).join("")}</select>` : ""}
        ${keys.length > 1 ? `<select class="select sel-sm" id="fAccF" aria-label="${t("Счёт")}">${opt("", t("Все счета и кассы"), flt.acc)}${keys.map((k) => opt(k, srcName(k), flt.acc)).join("")}</select>` : ""}
        <input class="input in-sm" id="fCp" type="search" placeholder="${t("№ или контрагент")}" value="${esc(flt.cp)}" autocomplete="off">
        ${dateRange("fDates", flt.from, flt.to)}
        ${pay && who.length > 1 ? `<select class="select sel-sm" id="fWho" aria-label="${t("Кто создал")}">${opt("", t("Все авторы"), flt.who)}${who.map((n) => opt(n, n, flt.who)).join("")}</select>` : ""}
        <button type="button" class="link-btn${fltOn() ? "" : " hidden"}" id="fReset">${t("Сбросить")}</button>`;
      const set = (k, v, rebuild) => { flt[k] = v; if (rebuild) drawFilters(); else $("#fReset").classList.toggle("hidden", !fltOn()); drawList(); };
      $("#jKind").onclick = (e) => { const b = e.target.closest("[data-k]"); if (b) set("kind", b.dataset.k, true); };
      const on = (id, k, rebuild) => { const el = $("#" + id); if (el) el.onchange = () => set(k, el.value, rebuild); };
      on("fCoF", "co", true); on("fAccF", "acc", false); on("fWho", "who", false);
      wireRange("fDates", (k, v) => set(k, v, false));
      $("#fCp").oninput = (e) => set("cp", e.target.value, false);
      miniSug($("#fCp"), (q) => { const l = q.toLowerCase(); return names.filter((n) => n.toLowerCase().includes(l)); }, (n) => { $("#fCp").value = n; set("cp", n, false); }, (n) => ({ name: n }));
      $("#fReset").onclick = () => { Object.keys(flt).forEach((k) => { flt[k] = ""; }); drawFilters(); drawList(); };
    }

    function drawList() {
      if (!$("#rTabs")) return;
      const tabs = seeAll() ? TABS_PAY : TABS_MY;
      if (!tabs.some(([k]) => k === tab)) tab = tabs[0][0];
      const base = list.filter(passF);
      const counts = Object.fromEntries(tabs.map(([k]) => [k, base.filter((r) => inTab(r, k)).length]));
      $("#rTabs").innerHTML = tabs.map(([k, n]) => `<button type="button" data-tab="${k}" class="${k === tab ? "on" : ""}">${n}${counts[k] && TAB_CNT.includes(k) ? ` <span class="u-cnt">${counts[k]}</span>` : ""}</button>`).join("");
      const shown = base.filter((r) => inTab(r, tab));
      // Blue line on top: how much is asked per account or cash desk, and in all.
      const by = new Map(), all = {};
      shown.forEach((r) => {
        const k = srcKey(r) + "|" + r.currency;
        const v = by.get(k) || { k: srcKey(r), c: r.currency, sum: 0, n: 0 };
        v.sum += Number(r.amount || 0); v.n++; by.set(k, v);
        all[r.currency] = (all[r.currency] || 0) + Number(r.amount || 0);
      });
      const parts = [...by.values()].sort((x, y) => y.sum - x.sum);
      const tot = $("#rTot");
      tot.classList.toggle("hidden", !shown.length);
      tot.innerHTML = shown.length ? `<div class="rt-all"><span>${esc(t("Заявлено"))} · ${shown.length}</span>${Object.keys(all).map((c) => `<b class="num">${money(all[c])}<i>${esc(cur(c))}</i></b>`).join("")}</div>
        <div class="rt-parts">${parts.map((v) => `<button type="button" class="rt-part${flt.acc === v.k ? " on" : ""}" data-acc="${esc(v.k)}" title="${esc(v.n + " " + pl("заявка|заявки|заявок", v.n))}"><span>${v.k.startsWith("c:") ? I.cash : I.bank}${esc(srcName(v.k))}</span><b class="num">${money(v.sum)}<i>${esc(cur(v.c))}</i></b></button>`).join("")}</div>` : "";
      tot.onclick = (e) => { const b = e.target.closest("[data-acc]"); if (!b) return; flt.acc = flt.acc === b.dataset.acc ? "" : b.dataset.acc; drawFilters(); drawList(); };
      const empty = fltOn() && !shown.length
        ? `<div class="card empty"><div class="big">${I.clipboard}</div><h3>${t("Нет заявок по этим отборам.")}</h3><p><button type="button" class="btn" data-reset>${t("Сбросить")}</button></p></div>`
        : `<div class="card empty"><div class="big">${I.clipboard}</div><h3>${t("Здесь пусто")}</h3><p>${tab === "pending" || tab === "active" ? t("Нажмите «Новая заявка», чтобы попросить оплату.") : t("Заявок с таким статусом нет.")}</p></div>`;
      $("#rList").innerHTML = shown.length ? `<div class="card journal">${shown.map(row).join("")}</div>` : empty;
      const rs = $("#rList [data-reset]");
      if (rs) rs.onclick = () => { Object.keys(flt).forEach((k) => { flt[k] = ""; }); drawFilters(); drawList(); };
    }

    /* ---------- detail ---------- */
    const ACT = { created: t("Создал(а) черновик"), submitted: t("Отправил(а) на согласование"), edited: t("Изменил(а)"), approved: t("Одобрил(а)"),
      rejected: t("Отклонил(а)"), cancelled: t("Отменил(а)"), paid: t("Отметил(а) оплату"), sent: t("Создал(а) платёж в Привате"),
      bank_error: t("Банк не принял платёж"), matched: t("Оплата найдена в выписке"), file_added: t("Приложил(а) файл"), file_removed: t("Убрал(а) файл"), bank_status: t("Статус в банке") };
    const askReq = (r) => ({ id: r.id, no: docNo("spend", r.id), at: r.created_at, who: r.recipient_name, sum: money(r.amount) + " " + cur(r.currency) });
    async function openDetail(id) {
      touched = Date.now();
      let r = list.find((x) => x.id === id);
      if (!r) {
        try { const { data } = await Api.select("site_spend_requests", [["select", "*"], ["id", "eq." + id]]); r = data && data[0]; } catch (_) { r = null; }
        if (!r) { toast(t("Заявка не найдена")); return; }
      }
      const st = stOf(r);
      const mine = r.created_by === myId();
      const pay = canPay();
      const kv = (k, v, copy) => v ? `<dl class="kv"><dt>${esc(k)}</dt><dd><span>${esc(v)}</span>${copy ? `<button class="copy" data-copy="${esc(copy === true ? v : copy)}" title="${t("Скопировать")}">${I.copy}</button>` : ""}</dd></dl>` : "";
      const acc = r.source_kind === "bank" ? accOf(r.source_account) : null;
      const s = seeAll() ? overOf(r) : null;
      const editable = ["draft", "pending", "rejected"].includes(r.status) && (mine || pay);
      const cancellable = (pay && ["draft", "pending", "approved", "rejected", "sent"].includes(r.status)) || (mine && ["draft", "pending", "rejected"].includes(r.status));
      const btn = [];
      if (r.status === "pending" && isOwner()) btn.push(`<button class="btn btn-primary" data-do="approve">${I.check}${t("Одобрить")}</button>`, `<button class="btn" data-do="reject">${t("Отклонить")}</button>`);
      if (r.status === "draft" && (mine || pay)) btn.push(`<button class="btn btn-primary" data-do="submit">${I.send}${t("Отправить на согласование")}</button>`);
      if (r.status === "approved" && pay && r.source_kind === "bank") btn.push(`<button class="btn btn-primary" data-do="bank">${I.bank}${t("Создать платёж в Привате")}</button>`, `<button class="btn" data-do="paid">${t("Уже оплачено")}</button>`);
      if (r.status === "approved" && pay && r.source_kind === "cash") btn.push(`<button class="btn btn-primary" data-do="paid">${I.cash}${t("Выдано наличными")}</button>`);
      if ((r.status === "sent" || bankLeft(r)) && pay) btn.push(`<button class="btn" data-do="bstatus">${I.bank}${t("Проверить в банке")}</button>`);
      if (r.status === "sent" && pay && !bankBad(r)) btn.push(`<button class="btn" data-do="paid">${t("Отметить оплаченной")}</button>`);
      if (editable) btn.push(`<button class="btn" data-do="edit">${t("Изменить")}</button>`);
      if (cancellable) btn.push(`<button class="btn btn-danger" data-do="cancel">${t("Отменить заявку")}</button>`);
      const warnOver = s && ((r.status === "pending" && Number(r.amount) > Number(s.free)) || (["approved", "sent"].includes(r.status) && Number(s.free) < 0));
      openDrawer(`
        <div class="d-hero">
          <div class="op-ava out">${esc(initials(r.recipient_name))}</div>
          <div class="d-amount num">${money(r.amount)} ${esc(cur(r.currency))}</div>
          <div class="d-sub">${esc(r.recipient_name)}</div>
          <div class="d-badges"><span class="status ${st[0]}">${esc(st[1])}</span>${r.urgent ? `<span class="flag bad">${t("Срочно")}</span>` : ""}<span class="faint doc-no">${esc(docNo("spend", r.id))}</span></div>
          <div class="d-purpose">${esc(r.purpose)}</div>
        </div>
        ${r.status === "rejected" && r.decision_note ? `<div class="hint hint-bad">${esc(t("Причина отказа: {why}", { why: r.decision_note }))}</div>` : ""}
        ${r.bank_error && r.status === "approved" ? `<div class="hint hint-bad">${I.bank} ${esc(BANK_ERR(r.bank_error))}</div>` : ""}
        ${bankLeft(r) ? `<div class="hint hint-warn">${I.bank} ${t("Заявка отменена, но платёж в Приват24 при последней проверке ещё был. Если он не нужен, удалите его в Приват24, потом нажмите «Проверить в банке».")}</div>` : ""}
        ${r.status === "sent" && bankBad(r) ? `<div class="hint">${I.bank} ${esc(BST[r.bank_status])}. ${t("В Приват24 его нет, деньги не ушли. Заявка закрыта.")}</div>`
          : r.status === "sent" ? `<div class="hint">${I.bank} ${t("Платёж создан в Приват24 для бизнеса и ждёт подписи. Подпишите и отправьте его там. Когда деньги уйдут, заявка сама станет «Оплачена».")}</div>` : ""}
        ${warnOver ? `<div class="hint hint-warn">${esc(r.status === "pending" ? t("На источнике свободно {free} {cur}, это меньше суммы заявки.", { free: money(s.free), cur: cur(s.currency) }) : t("Одобренных заявок на этом источнике больше, чем денег: не хватает {sum} {cur}.", { sum: money(-Number(s.free)), cur: cur(s.currency) }))}</div>` : ""}
        ${s ? `<div class="d-section">${t("Деньги на источнике")}</div>
          <div class="mini-money"><div><span>${t("Деньги")}</span><b class="num">${money(s.balance)}</b></div><div><span>${t("Одобрено к оплате")}</span><b class="num">${money(s.approved)}</b></div><div><span>${t("Свободно")}</span><b class="num ${Number(s.free) < 0 ? "out-text" : ""}">${money(s.free)}</b></div></div>` : ""}
        <div class="d-section">${t("Получатель")}</div>
        ${kv(t("Название"), r.recipient_name, true)}
        ${kv(t("Код ЕДРПОУ / ИНН"), r.recipient_code, true)}
        ${kv(t("IBAN"), r.recipient_iban ? String(r.recipient_iban).replace(/(.{4})/g, "$1 ").trim() : "", r.recipient_iban)}
        <div class="d-section">${t("Откуда платим")}</div>
        ${kv(t("Организация"), coName(r.company_id))}
        ${r.source_kind === "cash" ? kv(t("Касса"), (deskOf(r.cash_desk_id) || {}).name || "") : kv(t("Счёт"), (acc ? acc.name + " · " : "") + String(r.source_account || "").replace(/(.{4})/g, "$1 ").trim(), r.source_account)}
        <div class="d-section">${t("О заявке")}</div>
        ${kv(t("Статья расходов"), itemName(r.expense_item_id))}
        ${kv(t("Оплатить до"), r.pay_by ? longDate(r.pay_by) : "")}
        ${r.created_by_name ? `<dl class="kv"><dt>${t("Подал(а)")}</dt><dd><span class="kv-who">${Photos.ava(r.created_by, r.created_by_name, "ava-xs")}${esc(r.created_by_name)}</span></dd></dl>` : ""}
        ${kv(t("Создана"), when(r.created_at))}
        ${kv(t("Комментарий"), r.note)}
        ${kv(t("Решение"), r.decided_by_name ? (r.decided_by_name + " · " + when(r.decided_at)) : "")}
        ${r.status !== "rejected" ? kv(t("Комментарий к решению"), r.decision_note) : ""}
        ${r.bank_payment_ref ? kv(t("Платёж в Привате"), r.bank_document_number + " · " + when(r.bank_sent_at)) : ""}
        ${r.bank_status ? kv(t("Статус в банке"), (BST[r.bank_status] || r.bank_status) + " · " + t("проверено {when}", { when: when(r.bank_status_at) })) : ""}
        ${r.status === "paid" ? kv(t("Оплачена"), when(r.paid_at) + " · " + (r.paid_tx_id ? t("найдено в выписке") : (r.paid_by_name || ""))) : ""}
        ${kv(t("Отметка об оплате"), r.paid_note)}
        <div class="d-section">${t("Счёт или чек")}</div>
        <div class="file-row" id="fileRow">${r.file_path ? `<button class="btn" data-do="file">${I.clip}<span class="ellip">${esc(r.file_name || t("Файл"))}</span></button>` : `<span class="muted">${t("Файл не приложен")}</span>`}
          ${editable || (pay && !["paid", "cancelled"].includes(r.status)) ? `<span class="file-acts"><button type="button" class="link-btn" id="photoIn">${I.camera}${t("Сфотографировать")}</button><label class="link-btn file-pick">${I.plus}${r.file_path ? t("Заменить файлом") : t("Приложить файл")}<input type="file" id="fileIn" accept="application/pdf,image/*" hidden></label></span>` : ""}</div>
        <div class="d-section">${t("История")}</div>
        <div class="timeline" id="tl"><div class="sk sk-line"></div></div>
        ${btn.length ? `<div class="d-actions">${btn.join("")}</div>` : ""}`);
      const body = $("#drawerBody");
      $$("[data-copy]", body).forEach((b) => b.onclick = () => copyText(b.dataset.copy));
      $$("[data-do]", body).forEach((b) => b.onclick = () => act(r, b.dataset.do, b));
      askRec("spend", askReq(r));
      const fi = $("#fileIn"); if (fi) fi.onchange = () => attach(r, fi.files[0]);
      const pi = $("#photoIn"); if (pi) pi.onclick = async () => { const ph = await takePhoto(); if (ph) attach(r, ph); };
      try {
        const { data } = await Api.select("site_spend_events", [["select", "at,by_name,action,note"], ["request_id", "eq." + r.id], ["order", "at.asc"]]);
        const tl = $("#tl"); if (!tl) return;
        tl.innerHTML = (data || []).map((e) => `<div class="tl-row"><i></i><div><b>${esc(ACT[e.action] || e.action)}</b><span>${esc([e.by_name || (e.action === "matched" ? t("Автоматически") : ""), when(e.at)].filter(Boolean).join(" · "))}</span>${e.action === "bank_status" ? `<em>${esc(BST[e.note] || e.note || "")}</em>` : e.note && !["sent", "matched", "bank_error"].includes(e.action) ? `<em>${esc(e.note)}</em>` : ""}</div></div>`).join("") || `<span class="muted">—</span>`;
      } catch (_) { const tl = $("#tl"); if (tl) tl.innerHTML = ""; }
    }

    const payload = (r, extra) => Object.assign({ id: r.id, source_kind: r.source_kind, source_account: r.source_account, cash_desk_id: r.cash_desk_id,
      amount: r.amount, recipient_name: r.recipient_name, recipient_code: r.recipient_code, recipient_iban: r.recipient_iban, purpose: r.purpose,
      expense_item_id: r.expense_item_id, pay_by: r.pay_by, urgent: r.urgent, note: r.note }, extra || {});
    async function act(r, what, b) {
      touched = Date.now();
      if (busy) return;
      if (what === "edit") return openForm(r);
      if (what === "file") return openFile(r);
      if (what === "bstatus") {
        busy = true; b.disabled = true;
        try {
          const res = await Api.rpc("spend_bank_status", { p_id: r.id });
          busy = false; await refresh();
          toast(res && res.ok ? (BST[res.status] || res.status) : BANK_ERR((res && res.error) || ""));
          openDetail(r.id);
        } catch (e) { busy = false; b.disabled = false; toast(errText(e)); }
        return;
      }
      let call = null, done = "";
      if (what === "approve") { call = () => Api.rpc("spend_decide", { p_id: r.id, p_approve: true, p_note: null }); done = t("Заявка одобрена"); }
      if (what === "reject") {
        const why = prompt(t("Почему отклоняете? Автор увидит этот ответ."), "");
        if (why === null) return;
        call = () => Api.rpc("spend_decide", { p_id: r.id, p_approve: false, p_note: why }); done = t("Заявка отклонена");
      }
      if (what === "submit") { call = () => Api.rpc("spend_save", { p: payload(r, { submit: true }) }); done = t("Отправлено на согласование"); }
      if (what === "cancel") {
        const why = prompt(r.status === "sent" ? t("Отменить заявку? Если платёж уже создан в Приват24, удалите его там.") + "\n" + t("Причина (необязательно):") : t("Отменить заявку? Причина (необязательно):"), "");
        if (why === null) return;
        call = () => Api.rpc("spend_cancel", { p_id: r.id, p_note: why }); done = t("Заявка отменена");
      }
      if (what === "paid") {
        const note = prompt(r.source_kind === "cash" ? t("Кому и когда выдали? (необязательно)") : t("Отметить оплаченной без выписки? Можно добавить пояснение."), "");
        if (note === null) return;
        call = () => Api.rpc("spend_mark_paid", { p_id: r.id, p_note: note }); done = t("Отмечено: оплачена");
      }
      if (what === "bank") {
        const acc = accOf(r.source_account);
        const msg = t("Создать платёж в Приват24 для бизнеса?") + "\n\n" + money(r.amount) + " " + cur(r.currency) + " → " + r.recipient_name + "\n" + t("Со счёта: {acc}", { acc: (acc ? acc.name + " " : "") + tail(r.source_account) }) + "\n\n" + t("Платёж появится в Приват24 неподписанным. Деньги уйдут только после подписи ключом там.");
        if (!confirm(msg)) return;
        busy = true; b.disabled = true; b.innerHTML = I.bank + t("Отправляем в банк…");
        try {
          const res = await Api.rpc("spend_send_to_bank", { p_id: r.id });
          busy = false;
          await refresh();
          if (res && res.ok && ["deleted", "zabrakovan", "canceled"].includes(res.bank_status)) toast(BST[res.bank_status]);
          else if (res && res.ok) toast(t("Платёж создан в Приват24. Подпишите его там."));
          else toast(BANK_ERR((res && res.error) || ""));
          openDetail(r.id);
        } catch (e) { busy = false; toast(errText(e)); b.disabled = false; b.innerHTML = I.bank + t("Создать платёж в Привате"); }
        return;
      }
      if (!call) return;
      busy = true; b.disabled = true;
      try { await call(); busy = false; await refresh(); toast(done); openDetail(r.id); }
      catch (e) { busy = false; b.disabled = false; toast(errText(e)); }
    }
    async function openFile(r) {
      try { const url = await Api.signedUrl("spend-files", r.file_path); window.open(url, "_blank", "noopener"); }
      catch (_) { toast(t("Не получилось открыть файл.")); }
    }
    async function attach(r, file, quiet) {
      if (!file) return;
      file = await photoSmall(file);
      if (file.size > 10 * 1024 * 1024) { toast(t("Файл больше 10 МБ. Сожмите фото или PDF.")); return; }
      const ext = (String(file.name).split(".").pop() || "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || (file.type === "application/pdf" ? "pdf" : "jpg");
      const path = r.id + "/" + (crypto.randomUUID ? crypto.randomUUID() : ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, (c) => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16))) + "." + ext;
      if (!quiet) toast(t("Загружаем файл…"));
      try {
        await Api.upload("spend-files", path, file);
        const old = r.file_path;
        await Api.rpc("spend_set_file", { p_id: r.id, p_path: path, p_name: file.name });
        if (old) Api.removeFile("spend-files", old).catch(() => {});
        if (quiet) return;
        await refresh(); toast(t("Файл приложен")); openDetail(r.id);
      } catch (_) { toast(t("Не получилось загрузить файл. Подойдут PDF и фото до 10 МБ.")); }
    }

    /* ---------- form ---------- */
    function openForm(r, pre) {
      touched = Date.now();
      if (!src) return;
      const pay = canPay();
      const kind0 = r ? r.source_kind : "bank";
      // Only accounts with money and movement in the last half year; an edited request keeps its own account.
      const accsOk = src.accounts.filter((a) => a.usable || (r && r.source_account === a.account));
      const acc0 = r && r.source_kind === "bank" ? accOf(r.source_account) : null;
      const cos = src.companies.filter((c) => accsOk.some((a) => a.company_id === c.id));
      const co0 = acc0 ? acc0.company_id : cos.length === 1 ? cos[0].id : "";
      const coOpts = (cos.length > 1 ? `<option value="">${t("Выберите")}</option>` : "") + cos.map((c) => `<option value="${esc(c.id)}" ${c.id === co0 ? "selected" : ""}>${esc(c.name)}</option>`).join("");
      const accLabel = (a) => [accKind(a.name) + " " + tail(a.account), a.balance != null ? money(a.balance) + " " + cur(a.currency || "UAH") : a.currency !== "UAH" ? a.currency : ""].filter(Boolean).join(" · ");
      const deskOpts = src.cash.map((d) => `<option value="${esc(d.id)}" ${r && r.cash_desk_id === d.id ? "selected" : ""}>${esc(d.name)}${d.company_id ? " · " + esc(coName(d.company_id)) : ""} · ${esc(d.currency)}</option>`).join("");
      const itemOpts = `<option value="">${t("Выберите")}</option>` + src.items.map((i) => `<option value="${i.id}" ${r && r.expense_item_id === i.id ? "selected" : ""}>${esc(i[L.lang] || i.ru)}</option>`).join("");
      const recips = new Map();
      list.forEach((x) => { if (x.recipient_name && !recips.has(x.recipient_name)) recips.set(x.recipient_name, x); });
      openDrawer(`
        <form class="rq-form" id="rqForm" novalidate>
          <h2 class="d-title">${r ? t("Заявка {n}", { n: docNo("spend", r.id) }) : t("Новая заявка")}</h2>
          <div class="form-error hidden" id="fErr"></div>
          <div class="field"><div class="seg seg-wide" id="fKind" role="radiogroup" aria-label="${esc(t("Как платим"))}"><button type="button" data-k="bank" class="${kind0 === "bank" ? "on" : ""}">${I.bank}${t("Безнал")}</button><button type="button" data-k="cash" class="${kind0 === "cash" ? "on" : ""}">${I.cash}${t("Нал")}</button></div></div>
          <div class="field two" data-for="bank">
            <div><label for="fCo">${t("Организация")}${openBtn("fCoOpen")}</label>${cos.length ? `<select class="select input" id="fCo" data-ref="co">${coOpts}</select>` : `<div class="hint">${t("Нет счетов с деньгами.")}</div>`}</div>
            <div><label for="fAcc">${t("Счёт")}</label><select class="select input" id="fAcc" data-ref="acc"></select></div></div>
          <div class="field" data-for="cash"><label for="fDesk">${t("Касса")}${pay ? `<button type="button" class="link-btn lbl-link" id="fDesks">${deskOpts ? t("Изменить") : t("Добавить кассу")}</button>` : ""}</label>${deskOpts ? `<select class="select input" id="fDesk" data-ref="desk">${deskOpts}</select>` : `<div class="hint">${t("Касс пока нет.")} ${pay ? "" : t("Попросите бухгалтера добавить кассу.")}</div>`}</div>
          <div class="field"><label for="fName"><span id="fNameLbl">${t("Контрагент")}</span>${openBtn("fNameOpen")}</label><div class="cp-pick cp-drop"><input class="input" id="fName" maxlength="140" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="fSug" placeholder="${esc(t("Выберите из списка или начните писать"))}" value="${r ? esc(r.recipient_name) : pre ? esc(pre.name) : ""}">
            ${refBtn("fNameDrop")}
            <div class="cp-sug hidden" id="fSug" role="listbox"></div></div><div class="field-note" id="fNameNote"></div></div>
          <div class="field" data-req="bank"><label for="fCode">${t("Код ЄДРПОУ / ІПН получателя")}<span class="opt" data-opt>${t("необязательно")}</span></label><input class="input num" id="fCode" inputmode="numeric" maxlength="10" autocomplete="off" value="${r && r.recipient_code ? esc(r.recipient_code) : pre && pre.code ? esc(pre.code) : ""}"></div>
          <div class="field" data-req="bank"><label for="fIban">${t("IBAN получателя")}<span class="opt" data-opt>${t("необязательно")}</span></label><input class="input num" id="fIban" autocomplete="off" spellcheck="false" placeholder="UA00 0000 0000 0000 0000 0000 0000 0" value="${r && r.recipient_iban ? esc(String(r.recipient_iban).replace(/(.{4})/g, "$1 ").trim()) : pre && pre.ibans && pre.ibans[0] ? esc(String(pre.ibans[0]).replace(/(.{4})/g, "$1 ").trim()) : ""}"><div class="field-note" id="fIbanNote"></div><div class="iban-chips" id="fIbanChips"></div></div>
          <div class="field"><label for="fAmount">${t("Сумма")}</label>
            <div class="amount-wrap"><input class="input num" id="fAmount" inputmode="decimal" autocomplete="off" placeholder="0${esc(L.decimal)}00" value="${r ? esc(String(r.amount).replace(".", L.decimal)) : ""}"><span class="amount-cur" id="fCur">₴</span></div>
            <div class="field-note" id="fFree"></div></div>
          <div class="field"><label for="fItem">${t("Статья расходов")}</label><select class="select input" id="fItem" data-ref="item">${itemOpts}</select></div>
          <div class="field"><label for="fPurpose">${t("Назначение платежа")}</label><textarea class="input textarea" id="fPurpose" maxlength="420" rows="3" placeholder="${esc(t("Например: Оплата за товар згідно рахунку № 125 від 10.12.2026, у т.ч. ПДВ"))}">${r ? esc(r.purpose) : ""}</textarea>
            <div class="field-note"><span id="fPurposeNote">${t("Так его увидят банк и получатель.")}</span><span class="cnt" id="fPurposeCnt"></span></div></div>
          <div class="field two">
            <div><label for="fPayBy">${t("Оплатить до")}<span class="opt">${t("необязательно")}</span></label><input class="input date" type="date" id="fPayBy" value="${r && r.pay_by ? esc(r.pay_by) : ""}"></div>
            <div class="urgent-cell"><button type="button" class="tgl ${r && r.urgent ? "on" : ""}" id="fUrgent" role="switch" aria-checked="${!!(r && r.urgent)}"><span class="tgl-track"><span class="tgl-dot"></span></span>${t("Срочно")}</button></div>
          </div>
          <div class="field"><label for="fNote">${t("Комментарий для согласования")}<span class="opt">${t("необязательно")}</span></label><textarea class="input textarea" id="fNote" maxlength="1000" rows="2">${r && r.note ? esc(r.note) : ""}</textarea></div>
          ${r ? "" : `<div class="field"><label>${t("Счёт или фото чека")}<span class="opt">${t("необязательно")}</span></label><div class="file-btns"><button type="button" class="file-drop" id="fPhoto">${I.camera}<span>${t("Сфотографировать")}</span></button><label class="file-drop"><input type="file" id="fFile" accept="application/pdf,image/*" hidden>${I.clip}<span>${t("Выбрать файл")}</span></label>${Ai.on ? `<button type="button" class="file-drop ai-fill" id="fAi">${I.sparkle}<span>${t("Заполнить по счёту")}</span></button>` : ""}</div><div class="field-note" id="fFileName">${t("PDF или фото до 10 МБ")}${Ai.on ? " · " + esc(t("«Заполнить по счёту» отправляет счёт во внешний ИИ (Claude, компания Anthropic)")) : ""}</div></div>`}
          <div class="form-btns">
            <button class="btn btn-primary" type="submit" id="fSubmit">${I.send}${r && r.status === "pending" ? t("Сохранить") : t("Отправить на согласование")}</button>
            ${!r || r.status !== "pending" ? `<button class="btn" type="button" id="fDraft">${t("Сохранить черновик")}</button>` : ""}
          </div>
        </form>`);
      let kind = kind0;
      const $f = (id) => $("#" + id);
      const PURPOSE0 = "Оплата за товар згідно рахунку № ";
      if (!r && kind === "bank" && !$f("fPurpose").value) $f("fPurpose").value = PURPOSE0;
      $f("fPurpose").addEventListener("focus", () => { const el = $f("fPurpose"); if (el.value === PURPOSE0) setTimeout(() => el.setSelectionRange(PURPOSE0.length, PURPOSE0.length), 0); });
      const curNow = () => kind === "bank" ? ((accOf($f("fAcc") && $f("fAcc").value) || {}).currency || "UAH") : ((deskOf($f("fDesk") && $f("fDesk").value) || {}).currency || "UAH");
      const srcNow = () => over.find((s) => kind === "bank" ? s.kind === "bank" && s.id === ($f("fAcc") || {}).value : s.kind === "cash" && s.id === ($f("fDesk") || {}).value);
      const amountNow = () => Number(String($f("fAmount").value || "").replace(/\s/g, "").replace(",", "."));
      const ibanNorm = () => String($f("fIban").value || "").toUpperCase().replace(/\s/g, "");
      function fillAccs() {
        const co = ($f("fCo") || {}).value || "", sel = $f("fAcc"), keep = sel.value || (acc0 && acc0.account) || "";
        const accs = accsOk.filter((a) => String(a.company_id) === co);
        sel.innerHTML = (accs.length > 1 ? `<option value="">${t("Выберите")}</option>` : "") + accs.map((a) => `<option value="${esc(a.account)}" ${a.account === keep ? "selected" : ""}>${esc(accLabel(a))}</option>`).join("");
        sel.disabled = !accs.length;
      }
      function sync() {
        $$("#fKind button").forEach((b) => b.classList.toggle("on", b.dataset.k === kind));
        $$("[data-for]").forEach((el) => el.classList.toggle("hidden", el.dataset.for !== kind));
        $$("[data-req] [data-opt]").forEach((el) => el.classList.toggle("hidden", kind === "bank"));
        $f("fNameLbl").textContent = kind === "cash" ? t("Кому выдать") : t("Контрагент");
        $f("fPurposeNote").textContent = kind === "bank" ? t("Так его увидят банк и получатель.") : t("За что выдаются деньги.");
        $f("fCur").textContent = cur(curNow());
        const s = srcNow(), a = amountNow(), out = $f("fFree");
        if (pay && s) {
          const left = Number(s.free) + (r && ["approved", "sent"].includes(r.status) ? Number(r.amount) : 0);
          const over_ = a > 0 && a > left;
          out.innerHTML = esc(t("Свободно: {free} {cur}", { free: money(left), cur: cur(s.currency) })) + (over_ ? ` <b class="out-text">${t("Сумма больше свободных денег")}</b>` : "");
        } else out.textContent = "";
        const ib = ibanNorm(), note = $f("fIbanNote");
        note.textContent = ib && !ibanOk(ib) ? (ib.length < 29 ? t("Ещё {n} символов", { n: 29 - ib.length }) : t("В номере ошибка, проверьте цифры")) : "";
        note.classList.toggle("out-text", !!(ib && ib.length >= 29 && !ibanOk(ib)));
        $f("fPurposeCnt").textContent = ($f("fPurpose").value || "").length + " / 420";
      }
      $f("fKind").onclick = (e) => {
        const b = e.target.closest("[data-k]"); if (!b) return;
        kind = b.dataset.k;
        const pu = $f("fPurpose");
        if (!r && kind === "cash" && pu.value === PURPOSE0) pu.value = "";
        if (!r && kind === "bank" && !pu.value) pu.value = PURPOSE0;
        sync();
      };
      if ($f("fCo")) $f("fCo").onchange = () => { $f("fAcc").value = ""; fillAccs(); sync(); showOpen(); };
      fillAccs();
      const fd = $f("fDesks"); if (fd) fd.onclick = () => openDesks(src.cash.length ? "" : "new", () => openForm(r, pre));
      ["fAcc", "fDesk", "fAmount", "fIban", "fPurpose"].forEach((id) => { const el = $f(id); if (el) el.addEventListener("input", sync); if (el) el.addEventListener("change", sync); });
      // Recipient picker: the counterparty directory, filled from bank statements.
      const spaced = (v) => String(v || "").replace(/(.{4})/g, "$1 ").trim();
      const KLBL = { own: t("Собственная организация"), budget: t("Бюджет и налоги"), nocode: t("Без кода") };
      let sugTimer = null, sugReq = 0, sugRows = [], sugAt = -1;
      const sug = $f("fSug");
      const hideSug = () => { sug.classList.add("hidden"); $f("fName").setAttribute("aria-expanded", "false"); sugAt = -1; };
      // The picked counterparty: its card opens from the arrow next to the field.
      let cpId = r ? r.counterparty_id || null : pre ? pre.counterparty_id || null : null;
      const showOpen = () => { $f("fNameOpen").classList.toggle("hidden", !cpId); const co = $f("fCo"); $f("fCoOpen").classList.toggle("hidden", !(co && co.value)); };
      // Account chips: each with the date of its last payment; the main one (first) is filled in.
      let chipAccs = [];
      const chipDate = (d) => d ? new Date(String(d).slice(0, 10) + "T12:00:00Z").toLocaleDateString(L.locale, { day: "numeric", month: "short", year: "2-digit", timeZone: "UTC" }) : "";
      function ibanChips(accs) {
        chipAccs = (accs || []).map((a) => typeof a === "string" ? { iban: a } : a);
        const box = $f("fIbanChips"), cur_ = ibanNorm();
        const old = new Date(); old.setFullYear(old.getFullYear() - 1); const oldIso = old.toISOString().slice(0, 10);
        box.innerHTML = chipAccs.length > 1 ? `<span>${t("Счета:")}</span>` + chipAccs.map((a, i) => `<button type="button" class="chip${a.iban === cur_ ? " on" : ""}${a.last && a.last < oldIso ? " old" : ""}" data-iban="${esc(a.iban)}" title="${esc(spaced(a.iban))}">··${esc(String(a.iban).slice(-4))}${a.last ? ` <small>${esc(chipDate(a.last))}</small>` : ""}${i === 0 ? ` <small class="chip-main">${t("основной")}</small>` : ""}</button>`).join("") : "";
      }
      function pick(c) {
        $f("fName").value = c.name;
        if (c.code) $f("fCode").value = c.code;
        const accs = c.accounts || [];
        if (accs[0]) $f("fIban").value = spaced(accs[0].iban);
        ibanChips(accs);
        cpId = c.id || null; showOpen();
        $f("fNameNote").textContent = t("Из справочника контрагентов");
        hideSug(); sync();
      }
      function drawSug() {
        if (!sugRows.length) { hideSug(); return; }
        sug.innerHTML = sugRows.map((c, i) => `<button type="button" class="cp-sug-row ${i === sugAt ? "on" : ""}" role="option" data-i="${i}">
          <b>${esc(c.name)}</b><span class="num">${c.code ? esc((String(c.code).length === 10 ? "ІПН " : "ЄДРПОУ ") + c.code) : ""}${KLBL[c.kind] ? " · " + esc(KLBL[c.kind]) : ""}${c.accounts && c.accounts[0] ? " · ··" + esc(String(c.accounts[0].iban).slice(-4)) : ""}${c.accounts && c.accounts.length > 1 ? " · " + c.accounts.length + " " + esc(pl("счёт|счёта|счетов", c.accounts.length)) : ""}</span>${hitText(c.hit) ? `<span class="cp-hit">${esc(hitText(c.hit))}</span>` : ""}</button>`).join("");
        sug.classList.remove("hidden"); $f("fName").setAttribute("aria-expanded", "true");
      }
      sug.addEventListener("mousedown", (e) => e.preventDefault());
      sug.onclick = (e) => { const b = e.target.closest("[data-i]"); if (b) pick(sugRows[Number(b.dataset.i)]); };
      $f("fIbanChips").onclick = (e) => { const b = e.target.closest("[data-iban]"); if (b) { $f("fIban").value = spaced(b.dataset.iban); ibanChips(chipAccs); sync(); } };
      $f("fIban").addEventListener("input", () => { if (chipAccs.length > 1) ibanChips(chipAccs); });
      $f("fNameOpen").onclick = () => { if (cpId) Cps.peek(cpId); };
      $f("fCoOpen").onclick = () => { const co = $f("fCo"); if (co && co.value) Cps.peekCompany(co.value); };
      function loadSug(v, wait) {
        clearTimeout(sugTimer);
        sugTimer = setTimeout(async () => {
          const my = ++sugReq;
          try { const res = await Api.rpc("spend_recipients", { q: v }); if (my !== sugReq) return; sugRows = Array.isArray(res) ? res : []; sugAt = -1; drawSug(); }
          catch (_) { sugRows = []; hideSug(); }
        }, wait);
      }
      $f("fName").addEventListener("input", () => { $f("fNameNote").textContent = ""; cpId = null; showOpen(); loadSug($f("fName").value.trim(), 250); });
      // A click or focus opens the list: everything when the field is empty or already picked, else what matches.
      const openSug = () => { if (!sug.classList.contains("hidden")) return; loadSug($f("fNameNote").textContent ? "" : $f("fName").value.trim(), 0); };
      $f("fName").addEventListener("click", () => openSug());
      $f("fName").addEventListener("focus", () => openSug());
      $f("fNameDrop").addEventListener("mousedown", (e) => e.preventDefault());
      $f("fNameDrop").onclick = () => { hideSug(); refPick("cp", REF.cp.rows, cpId, (row) => pick(row.raw)); };
      $f("fName").addEventListener("keydown", (e) => {
        if (sug.classList.contains("hidden")) return;
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); sugAt = (sugAt + (e.key === "ArrowDown" ? 1 : -1) + sugRows.length) % sugRows.length; drawSug(); }
        else if (e.key === "Enter" && sugAt >= 0) { e.preventDefault(); pick(sugRows[sugAt]); }
        else if (e.key === "Escape") { e.stopPropagation(); hideSug(); }
      });
      $f("fName").addEventListener("blur", () => setTimeout(hideSug, 150));
      if (pre) { ibanChips(pre.accounts || pre.ibans); $f("fNameNote").textContent = t("Из справочника контрагентов"); }
      else if (r && r.counterparty_id) Api.rpc("spend_recipients", { q: r.recipient_code || r.recipient_name }).then((rows) => {
        const k = (Array.isArray(rows) ? rows : []).find((x) => x.id === r.counterparty_id); if (k && $f("fIbanChips")) ibanChips(k.accounts);
      }).catch(() => {});
      showOpen();
      $f("fName").addEventListener("change", () => {
        const p = recips.get($f("fName").value);
        if (p) { if (!$f("fCode").value && p.recipient_code) $f("fCode").value = p.recipient_code; if (!$f("fIban").value && p.recipient_iban) $f("fIban").value = String(p.recipient_iban).replace(/(.{4})/g, "$1 ").trim(); if (!$f("fItem").value && p.expense_item_id) $f("fItem").value = p.expense_item_id; sync(); }
      });
      $f("fUrgent").onclick = () => { const b = $f("fUrgent"); b.classList.toggle("on"); b.setAttribute("aria-checked", b.classList.contains("on")); };
      let pickedFile = null;
      const showFile = () => { $f("fFileName").textContent = pickedFile ? pickedFile.name : t("PDF или фото до 10 МБ"); };
      let fillNext = false;
      const ff = $f("fFile"); if (ff) ff.onchange = () => { pickedFile = ff.files[0] || null; showFile(); if (fillNext && pickedFile) aiFill(); fillNext = false; };
      const fp = $f("fPhoto"); if (fp) fp.onclick = async () => { fillNext = false; const ph = await takePhoto(); if (ph) { pickedFile = ph; showFile(); } };
      const fa = $f("fAi"); if (fa) fa.onclick = () => { if (pickedFile) aiFill(); else { fillNext = true; ff.click(); } };
      const dmy = (iso) => /^\d{4}-\d{2}-\d{2}$/.test(iso || "") ? iso.slice(8, 10) + "." + iso.slice(5, 7) + "." + iso.slice(0, 4) : "";
      // The AI reads the invoice; every field stays editable and nothing is sent until the person presses a button.
      async function aiFill() {
        const file = pickedFile; if (!file || fa.disabled) return;
        fa.disabled = true; fa.classList.add("busy"); $f("fFileName").textContent = t("ИИ читает счёт…");
        const res = await Ai.readInvoice(file);
        fa.disabled = false; fa.classList.remove("busy");
        if (!$f("fAi")) return;
        if (!res || !res.fill) { $f("fFileName").textContent = file.name + " · " + aiErr(res && res.error); return; }
        const f = res.fill, notes = [];
        if (f.amount > 0) $f("fAmount").value = String(Math.round(f.amount * 100) / 100).replace(".", L.decimal);
        let known = null;
        if (f.recipient_code) {
          try { const rows = await Api.rpc("spend_recipients", { q: f.recipient_code }); known = (Array.isArray(rows) ? rows : []).find((c) => String(c.code) === f.recipient_code) || null; } catch (_) { known = null; }
        }
        if (known) pick(known);
        else {
          if (f.recipient_name) $f("fName").value = f.recipient_name;
          if (f.recipient_code) $f("fCode").value = f.recipient_code;
          $f("fNameNote").textContent = ""; ibanChips([]); cpId = null; showOpen();
        }
        if (f.recipient_iban) {
          $f("fIban").value = spaced(f.recipient_iban);
          if (known && !(known.accounts || []).some((a) => a.iban === f.recipient_iban)) notes.push(t("IBAN из счёта, в справочнике его нет — проверьте"));
        }
        const pu = $f("fPurpose");
        if (f.invoice_number && (!pu.value.trim() || pu.value === PURPOSE0)) pu.value = PURPOSE0 + f.invoice_number + (dmy(f.invoice_date) ? " від " + dmy(f.invoice_date) : "");
        if (f.currency && f.currency !== "UAH") notes.push(t("Валюта счёта: {c}", { c: f.currency }));
        $f("fFileName").textContent = [file.name, t("заполнено по счёту, проверьте")].concat(notes).join(" · ");
        sync(); toast(t("Заполнено по счёту"));
      }
      sync();
      const err = $f("fErr");
      async function save(submit) {
        err.classList.add("hidden");
        const p = {
          id: r ? r.id : null, submit, source_kind: kind,
          source_account: kind === "bank" ? ($f("fAcc") || {}).value : null,
          cash_desk_id: kind === "cash" ? ($f("fDesk") || {}).value : null,
          amount: amountNow(), recipient_name: $f("fName").value, recipient_code: $f("fCode").value.replace(/\s/g, ""),
          recipient_iban: ibanNorm(), purpose: $f("fPurpose").value, expense_item_id: $f("fItem").value,
          pay_by: $f("fPayBy").value || null, urgent: $f("fUrgent").classList.contains("on"), note: $f("fNote").value
        };
        const bad = !(p.amount > 0) ? "bad_amount" : !p.recipient_name.trim() ? "bad_recipient"
          : kind === "bank" && !/^(\d{8}|\d{10})$/.test(p.recipient_code) ? "bad_code"
          : kind === "cash" && p.recipient_code && !/^(\d{8}|\d{10})$/.test(p.recipient_code) ? "bad_code"
          : (kind === "bank" || p.recipient_iban) && !ibanOk(p.recipient_iban) ? "bad_iban"
          : !p.expense_item_id ? "bad_item"
          : p.purpose.trim().length < (kind === "bank" ? 5 : 1) ? "bad_purpose"
          : (kind === "bank" ? !p.source_account : !p.cash_desk_id) ? "bad_source" : "";
        if (bad) { err.textContent = ERR[bad]; err.classList.remove("hidden"); $("#drawerBody").scrollTop = 0; return; }
        const btns = $$("#rqForm .form-btns button"); btns.forEach((b) => b.disabled = true);
        try {
          const id = await Api.rpc("spend_save", { p });
          const file = pickedFile;
          if (file && id) await attach({ id }, file, true).catch(() => {});
          await refresh();
          toast(submit ? t("Заявка отправлена на согласование") : t("Сохранено"));
          if (submit && !r) { tab = canPay() ? "pending" : "active"; drawList(); }
          openDetail(Number(id));
        } catch (e) { err.textContent = errText(e); err.classList.remove("hidden"); $("#drawerBody").scrollTop = 0; btns.forEach((b) => b.disabled = false); }
      }
      $f("rqForm").onsubmit = (e) => { e.preventDefault(); save(true); };
      const dr = $f("fDraft"); if (dr) dr.onclick = () => save(false);
      setTimeout(() => { const a = $f("fAmount"); if (a && !r) a.focus(); }, 350);
    }

    /* ---------- cash desks ---------- */
    function openDesks(focus, back) {
      touched = Date.now();
      const desks = over.filter((s) => s.kind === "cash");
      const coOpts = (sel) => `<option value="" data-show>${t("МК")}</option>` + (src ? src.companies : []).map((c) => `<option value="${esc(c.id)}" ${sel === c.id ? "selected" : ""}>${esc(c.name)}</option>`).join("");
      const form = (d) => `<form class="card desk" data-desk-form="${d ? esc(d.id) : "new"}">
          <div class="field"><label>${t("Название кассы")}</label><input class="input" name="dname" maxlength="80" value="${d ? esc(d.name) : ""}" placeholder="${esc(t("Например: Касса магазина на Центральной"))}"></div>
          <div class="field two"><div><label>${t("Организация")}</label><select class="select input" name="company" data-ref="co">${coOpts(d && d.company_id)}</select></div>
            <div><label>${t("Валюта")}</label><select class="select input" name="currency" ${d && (Number(d.pending_n) || Number(d.approved_n)) ? "disabled" : ""}>${["UAH", "USD", "EUR"].map((c) => `<option ${(d ? d.currency : "UAH") === c ? "selected" : ""}>${c}</option>`).join("")}</select></div></div>
          ${d ? `<div class="field-note">${esc(t("Сейчас в кассе: {sum}", { sum: money(d.balance) + " " + cur(d.currency) }))}</div>`
            : `<div class="field"><label>${t("Сколько денег в кассе сейчас")}</label><input class="input num" name="balance" inputmode="decimal" placeholder="0${esc(L.decimal)}00"></div>`}
          <button class="btn btn-primary" type="submit">${d ? t("Сохранить") : t("Добавить кассу")}</button>
        </form>`;
      openDrawer(`<h2 class="d-title">${t("Кассы")}</h2>
        <p class="muted">${t("Остаток кассы ведётся по журналу: каждый приход, расход и оплаченная из кассы заявка меняют его.")}</p>
        ${desks.map(form).join("")}
        <div class="d-section">${t("Новая касса")}</div>${form(null)}`);
      $$("[data-desk-form]").forEach((f) => f.onsubmit = async (e) => {
        e.preventDefault();
        const el = (n) => f.elements.namedItem(n);
        const id = f.dataset.deskForm === "new" ? null : f.dataset.deskForm;
        const bal = el("balance") ? String(el("balance").value || "").replace(/\s/g, "").replace(",", ".") : "";
        if (!el("dname").value.trim()) { toast(t("Укажите название кассы")); return; }
        if (bal && !(Number(bal) >= 0 || Number(bal) < 0)) { toast(t("Остаток — это число")); return; }
        const b = $("button[type=submit]", f); b.disabled = true;
        try {
          await Api.rpc("cash_desk_save", { p: { id, name: el("dname").value, company_id: el("company").value || null, currency: el("currency").value, balance: bal === "" ? (id ? null : 0) : Number(bal) } });
          await refresh(); toast(t("Касса сохранена")); if (back) back(); else openDesks();
        } catch (ex) { b.disabled = false; toast(errText(ex)); }
      });
      if (focus === "new") setTimeout(() => { const n = $('[data-desk-form="new"] input[name=dname]'); if (n) n.focus(); }, 350);
      else if (focus) setTimeout(() => { const f = $(`[data-desk-form="${CSS.escape(focus)}"]`); if (f) { f.scrollIntoView({ block: "center" }); f.elements.namedItem("balance").focus(); } }, 350);
    }

    return { render, count };
  })();

  /* ================= CASH: desks for the period, and the journal of one desk ================= */
  // #/cash: one row per desk for the period (as in the bank). #/cash/<desk>: its ПКО and РКО.
  // Moves between desks and to or from the bank are not turnover: they change the balance but not «Приход» or «Расход».
  const CASH_KINDS = {
    in: [["retail", t("Розничная выручка")], ["buyer", t("Оплата от покупателя")], ["accountable_return", t("Возврат от подотчётного лица")],
      ["supplier_return", t("Возврат от поставщика")], ["from_bank", t("Получение наличных в банке")], ["loan_in", t("Получение займа или кредита")],
      ["loan_return", t("Возврат займа работником")], ["other_in", t("Прочий приход")]],
    out: [["supplier", t("Оплата поставщику")], ["salary", t("Выплата заработной платы")], ["accountable", t("Выдача подотчётному лицу")],
      ["buyer_refund", t("Возврат покупателю")], ["to_bank", t("Взнос наличными в банк")], ["loan_out", t("Выдача займа")], ["other_out", t("Прочий расход")]]
  };
  const CASH_KIND = Object.fromEntries([...CASH_KINDS.in, ...CASH_KINDS.out, ["from_desk", t("Перемещение из другой кассы")], ["to_desk", t("Перемещение в другую кассу")]]);
  const CASH_INTERNAL = ["from_bank", "to_bank", "from_desk", "to_desk"];

  const Cash = (() => {
    const PER = [["today", t("Сегодня")], ["7d", t("7 дней")], ["month", t("Этот месяц")], ["prev", t("Прошлый месяц")], ["all", t("Всё время")]];
    const BPER = PER.filter(([k]) => k !== "all");
    const flt = { def: true, period: "today", from: "", to: "", dir: "", kind: "", acc: "", q: "", cp: null, head: null, amin: "", amax: "", desks: [], cos: [], kinds: [], whos: [], items: [], c: [], sort: [] };
    // one chosen desk works as «this desk» (its currency, its new orders); several, or none, is the whole journal
    const syncDesk = () => { desk = flt.desks.length === 1 ? flt.desks[0] : ""; };
    let desks = [], allDesks = [], desksAt = 0, desk = "", data = null, rid = 0, companies = [], points = [], bank = { accounts: [], pending: [] };
    const range = (p) => {
      const td = isoToday(), m1 = td.slice(0, 7) + "-01";
      return p === "today" ? [td, td] : p === "7d" ? [addDays(td, -6), td] : p === "month" ? [m1, td]
        : p === "prev" ? [addDays(m1, -1).slice(0, 7) + "-01", addDays(m1, -1)] : ["", ""];
    };
    const setPer = (p) => { flt.period = p; if (p !== "custom") [flt.from, flt.to] = range(p); };
    setPer(flt.period);
    const subPath = () => { const m = location.hash.match(/^#\/cash\/([^?#]+)/); return m ? decodeURIComponent(m[1]) : ""; };
    const KP = new Intl.DateTimeFormat("en-CA", { timeZone: KYIV, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    const kyiv = (ts) => { const p = {}; KP.formatToParts(new Date(ts)).forEach((x) => { p[x.type] = x.value; }); return { d: `${p.year}-${p.month}-${p.day}`, tm: `${p.hour}:${p.minute}` }; };
    // Kyiv wall clock (date + time) → the exact moment the database keeps.
    const toIso = (d, tm) => { const g = Date.parse(d + "T" + tm + ":00Z"); const k = kyiv(g); return new Date(g - (Date.parse(k.d + "T" + k.tm + ":00Z") - g)).toISOString(); };
    const stamp = (ts) => { const k = kyiv(ts); return fmtD(k.d) + " " + k.tm; };
    // an entry made straight from a bank line is the bank's document: it shows the bank's number
    const noOf = (o) => o.wait ? "А-" + o.wait : !o.doc_no && o.onec_no ? o.onec_no : !o.doc_no && o.bank_tx_id ? t("Банк") + " " + (o.bank_doc || "") : docNo(o.direction === "in" ? "cash_in" : "cash_out", o.doc_no);
    const fromBank = (o) => !!(o && o.bank_tx_id && !o.doc_no);
    const accShort = (a) => a ? "…" + String(a).slice(-4) : "";
    const accLink = (a) => a && canSee(state.role, "bank") ? `<a class="lbl-link" href="#/bank/${encodeURIComponent(a)}" title="${esc(t("Открыть счёт"))}">${esc(a)}</a>` : esc(a || "");
    const deskOf = (id) => desks.find((d) => d.id === (id || desk)) || null;
    const can = () => accEdit("cash.journal");
    const ERR = {
      not_allowed: t("Нет прав на это действие."), bad_amount: t("Укажите сумму больше нуля."), bad_time: t("Проверьте дату и время."),
      too_many_photos: t("В ордере уже 5 фото. Удалите лишнее, чтобы добавить новое."), bad_image: t("Фото слишком большое. Попробуйте другое."),
      too_long: t("Слишком длинный текст."), bad_desk: t("Касса не найдена или закрыта."), cancelled: t("Запись уже отменена."),
      linked: t("Запись создана из заявки: сумму и вид менять нельзя."), bank_line: t("Эта запись — строка банковской выписки. Её можно только отвязать от кассы."),
      bank_taken: t("Эта строка выписки уже в кассе. Обновите страницу."), bad_account: t("Счёт не принадлежит выбранной организации."), direction_locked: t("Приход нельзя превратить в расход. Отмените запись и внесите новую."),
      not_found: t("Запись не найдена. Обновите страницу."), bad_name: t("Укажите название кассы"), bad_kind: t("Этот вид не подходит к записи."),
      use_transfer: t("Это перемещение между кассами: меняйте его в РКО «Перемещение в другую кассу»."), same_desk: t("Выберите две разные кассы."),
      other_currency: t("У касс разная валюта."), handover_taken: t("Эту сдачу уже принял другой ордер. Обновите страницу."),
      need_person: t("Выберите подотчётное лицо из списка."), advance_over: t("В отчёте больше, чем выдали."), bad_item: t("Выберите статью затрат."), bad_lines: t("Проверьте строки отчёта.")
    };
    const errText = (e) => { const g = glErr(e); if (g) return g; const m = String((e && e.message) || ""); const k = Object.keys(ERR).find((x) => m.includes(x)); return k ? ERR[k] : /fetch|network/i.test(m) ? t("Нет связи с сервером. Проверьте интернет.") : t("Не получилось. Попробуйте ещё раз."); };
    const num = (v) => { const s = String(v || "").replace(/\s/g, "").replace(",", "."); return s === "" ? null : Number(s); };
    Object.assign(ERR, { pur_acc_new: t("Номер счёта в назначении указан не полностью. Впишите его целиком."), pur_acc_same: t("Номера счетов в назначении показаны не полностью. Верните назначение, как было, или впишите номера целиком.") });
    Object.assign(ERR, { need_cp: t("Выберите контрагента."), bad_counterparty: t("Выберите контрагента."), bad_row: t("Проверьте сумму и дату в строке."), bad_dept: t("Такого подразделения больше нет в один-эс."), desk_1c: t("Касса ведётся в один-эс, документ придёт оттуда сам."), from_1c: t("Эту ячейку ведёт один-эс: правку здесь стёр бы ближайший обмен. Меняются подсвеченные ячейки."), cell_form: t("Это меняется в самом ордере: откройте его щелчком по номеру."), cell_no_ct: t("У этого вида операции договора нет."), cell_bills: t("Сумма посчитана по купюрам: откройте ордер и поправьте купюры."), cell_adv: t("По ордеру есть отчёт подотчётника: откройте ордер и сначала поправьте отчёт."), cell_bank: t("Ордер связан с выпиской банка, в таблице он не меняется."), cell_changed: t("Этот ордер уже изменили в другом окне. Показаны новые данные, повторите правку."), cell_hidden: t("Часть текста закрыта вашими правами, поэтому здесь он не меняется."), cell_bux: t("Ордер в бухучёте: организация должна совпадать с кассой. Откройте ордер и сначала смените учёт."), cell_no_item: t("Статья нужна только для оплаты поставщику, зарплаты и прочего расхода."), use_form: t("Банк и перемещение вносятся кнопкой «Приход» или «Расход»."), too_many_drafts: t("Слишком много непроведённых строк. Проведите или удалите лишние.") });
    Object.assign(ERR, { bad_bills: t("Количество купюр — целое число."), no_bills: t("Впишите купюры или сумму."), need_bills: t("Введите количество купюр или отметьте «В кассе пусто».") });
    // «Покупюрно»: how many notes of each kind; the sum counts itself.
    const DENOMS = ["1000", "500", "200", "100", "50", "20", "10", "5", "2", "1"];
    const billsBlock = (id, b, open, locked) => `<details class="bills${locked ? " bills-locked" : ""}" id="${id}"${open || locked ? " open" : ""}><summary>${esc(t("Покупюрно"))} <span class="bills-sum num"></span></summary>
      <div class="bills-grid">${DENOMS.map((d) => `<label><span>${d}</span><input class="input num" inputmode="numeric" data-den="${d}" value="${b && b[d] ? esc(String(b[d])) : ""}" placeholder="0" aria-label="${esc(t("Купюр по {d}", { d }))}"><em class="bills-sub num" data-sub="${d}"></em></label>`).join("")}
        <label class="bills-coins"><span>${esc(t("монеты"))}</span><input class="input num" inputmode="decimal" data-den="coins" value="${b && b.coins ? esc(String(b.coins).replace(".", L.decimal)) : ""}" placeholder="0" aria-label="${esc(t("Монеты, сумма"))}"><em class="bills-sub num" data-sub="coins"></em></label></div></details>`;
    const billsRead = (el) => {
      const b = {}; let sum = 0, bad = false;
      $$("[data-den]", el).forEach((i) => {
        const subEl = $(`[data-sub="${i.dataset.den}"]`, el);
        const v = num(i.value);
        if (v === null || v === 0) { i.classList.remove("bad"); if (subEl) subEl.textContent = ""; return; }
        const ok = Number.isFinite(v) && v > 0 && (i.dataset.den === "coins" || Number.isInteger(v));
        i.classList.toggle("bad", !ok);
        if (!ok) { bad = true; if (subEl) subEl.textContent = ""; return; }
        const part = i.dataset.den === "coins" ? v : Number(i.dataset.den) * v;
        b[i.dataset.den] = v; sum += part;
        if (subEl) subEl.textContent = i.dataset.den === "coins" ? "" : money(part);
      });
      sum = Math.round(sum * 100) / 100;
      return { bills: b, sum, any: Object.keys(b).length > 0, bad };
    };
    const billsFmt = (b) => {
      if (!b || typeof b !== "object") return "";
      const parts = DENOMS.filter((d) => Number(b[d]) > 0).map((d) => `${d}×${b[d]}`);
      if (Number(b.coins) > 0) parts.push(`${t("монеты")} ${money(b.coins)}`);
      return parts.join(" · ");
    };
    function wireBills(el, onChange) {
      if (el.classList.contains("bills-locked")) {
        const s = $("summary", el); if (s) s.onclick = (e) => e.preventDefault();
      }
      const upd = () => { const r = billsRead(el); $(".bills-sum", el).textContent = r.any ? "= " + money(r.sum) : ""; onChange(r); };
      el.addEventListener("input", upd); upd();
    }
    const pArgs = () => { const p = {}; if (flt.from) p.from = flt.from; if (flt.to) p.to = flt.to; return p; };
    // «Статьи затрат»: the same list as in the expense requests
    let items = null;
    const itemName = (i) => (i && (i["name_" + L.lang] || i.name_ru)) || "";
    async function loadItems() {
      if (items) return items;
      try { const { data: r } = await Api.select("expense_items", [["select", "*"], ["order", "sort.asc"]]); items = Array.isArray(r) ? r : []; } catch (_) { items = []; }
      return items;
    }
    const itemOpts = (sel, withNew) => `<option value="">${esc(t("Статья"))}</option>` + (items || []).filter((i) => i.active || String(i.id) === String(sel)).map((i) => `<option value="${i.id}"${String(i.id) === String(sel) ? " selected" : ""}>${esc(itemName(i))}</option>`).join("")
      + (withNew ? `<option value="__new">${esc(t("+ Новая статья"))}</option>` : "");
    async function newItem(sel) {
      const n = (prompt(t("Название новой статьи затрат"), "") || "").trim();
      if (!n) { sel.value = ""; return; }
      try { const id = Number(await Api.rpc("expense_item_add", { p: { name: n } })); items = null; await loadItems(); sel.innerHTML = itemOpts(id, true); sel.value = String(id); sel.dispatchEvent(new Event("change", { bubbles: true })); }
      catch (ex) { sel.value = ""; toast(errText(ex)); }
    }
    // «Авансовый отчёт»: on what the money went, line by line. The sum may not be more than was given out.
    function advEditor(box, lines, total) {
      const line = (l) => `<div class="adv-row" data-ar><select class="select input input-sm" data-ai>${itemOpts(l && l.item, true)}</select><input class="input input-sm num" data-aa inputmode="decimal" placeholder="0${esc(L.decimal)}00" value="${l && l.amount ? esc(String(l.amount).replace(".", L.decimal)) : ""}"><input class="input input-sm" data-an maxlength="300" placeholder="${esc(t("Комментарий"))}" value="${l ? esc(l.note || "") : ""}"><button type="button" class="adv-x" data-ax aria-label="${esc(t("Убрать строку"))}">×</button></div>`;
      box.innerHTML = `<div class="adv"><div data-al>${(lines && lines.length ? lines : [null]).map(line).join("")}</div><div class="adv-foot"><button type="button" class="link-btn" data-aadd>${esc(t("+ строка"))}</button><span class="adv-sum" data-as></span></div></div>`;
      const read = () => {
        let sum = 0, bad = false; const out = [];
        $$("[data-ar]", box).forEach((r) => {
          const it = $("[data-ai]", r).value, a = num($("[data-aa]", r).value), n = $("[data-an]", r).value.trim();
          if (!it && a === null && !n) return;
          if (!it || it === "__new" || !(a > 0)) { bad = true; return; }
          out.push({ item: Number(it), amount: a, note: n }); sum += a;
        });
        return { lines: out, sum: Math.round(sum * 100) / 100, bad };
      };
      const foot = () => {
        const r = read(), tot = total(), d = Math.round(((tot || 0) - r.sum) * 100) / 100, el = $("[data-as]", box);
        el.className = "adv-sum num " + (d < 0 ? "neg" : d === 0 && r.sum ? "pos" : "");
        el.textContent = !r.sum ? "" : d === 0 ? t("Отчёт закрыт: {s}", { s: money(r.sum) }) : d > 0 ? t("Отчитался на {s}, долг {d}", { s: money(r.sum), d: money(d) }) : t("Больше выданного на {d}", { d: money(-d) });
      };
      box.addEventListener("input", foot);
      box.addEventListener("change", (e) => { if (e.target.matches("[data-ai]") && e.target.value === "__new") newItem(e.target); foot(); });
      box.addEventListener("click", (e) => {
        if (e.target.closest("[data-aadd]")) { const tot = total(), r = read(), rest = Math.round(((tot || 0) - r.sum) * 100) / 100; $("[data-al]", box).insertAdjacentHTML("beforeend", line(rest > 0 ? { amount: rest } : null)); foot(); }
        const x = e.target.closest("[data-ax]"); if (x) { const rows = $$("[data-ar]", box); if (rows.length > 1) x.closest("[data-ar]").remove(); else $$("input,select", rows[0]).forEach((i) => { i.value = ""; }); foot(); }
      });
      foot();
      return { read, foot };
    }
    const perName = () => { const p = PER.find(([k]) => k === flt.period); return p ? p[1].toLowerCase() : (flt.from ? fmtD(flt.from) : "…") + " – " + (flt.to ? fmtD(flt.to) : "…"); };

    // ордера сайта и один-эс: assets/cash-1c.js
    let x1 = null;
    let csX = null; const csp = () => csX || (csX = window.adonaiCashSplit({ t, esc, money, Api, toast, fmtD, errText, decimal: L.decimal }));  // расшифровка платежа (assets/cash-split.js)
    // пояснения к ордерам из один-эс для столбца «Комментарий»: assets/cash-note.js
    let noteX = null; const notes = () => noteX || (noteX = window.adonaiCashNote ? window.adonaiCashNote({ Api, esc, lang: L.lang, kinds: CASH_KIND }) : { load: async () => false, of: () => null, html: (o) => esc(o.comment || ""), full: (o) => o.comment || "", box: () => "" });
    const x1c = () => x1 || (x1 = window.adonaiCash1c({ t, esc, money, Api, toast, isoToday, stamp, errText, goDoc, refresh, openDrawer, closeDrawer, desks: () => desks }));
    Object.assign(ERR, { del_1c: t("Этот ордер внесён в один-эс, удаляют его там."), wait_paired: t("Этот ордер уже слит с ордером из один-эс. Сначала разъедините их."), wait_not_same: t("Этот ордер из один-эс уже занят или изменился. Обновите страницу."), wait_move: t("Перемещения и операции с банком в этой кассе вносят в один-эс."), desk_adonai: t("Эта касса уже ведётся в Адонае: внесите обычный ордер.") });
    Object.assign(ERR, { desk_1c: t("Эта касса пока ведётся в один-эс: ордер вносят там, сюда он придёт сам."), salary_1c: t("Зарплату выдают ведомостью в один-эс, на сайт она придёт сама."),
      split_sum: t("Сумма строк расшифровки не равна сумме ордера."), split_dup: t("Одна накладная записана в расшифровке дважды."), split_doc: t("Эту накладную сейчас выбрать нельзя: она изменилась или закрыта для вас. Откройте расшифровку заново."), bad_split: t("Проверьте строки расшифровки."),
      split_stale: t("У ордера есть расшифровка по накладным. Откройте его форму и поправьте строки."), split_cur: t("Расшифровка работает только для гривневой кассы."), split_over: t("Накладная уже оплачена."),
      bad_contract: t("Этот договор не подходит контрагенту. Выберите другой."), bad_shop: t("Такого магазина в один-эс больше нет."), need_base: t("Впишите имя базы один-эс."),
      not_same: t("Это другой документ: не совпадает касса, вид или сумма."), already_sent: t("Этот ордер уже ушёл в один-эс своим документом."), taken: t("Этот документ уже учтён. Обновите страницу."),
      bad_choice: t("Выберите из списка."), no_source: t("Откройте ордер и заполните это поле.") });
    async function loadDesks() {
      const res = await Api.rpc("cash_desks_list");
      allDesks = Array.isArray(res) ? res : [];
      desks = allDesks.filter((d) => d.mine !== false);  // other desks come by name only, for «Перемещение»
      desksAt = Date.now();
    }
    // «Где остаток денег? Самое главное» (Оля, 28.12.2026): крупно, рядом с выбором кассы. Правило прежнее: внесённое на сайте в остаток
    // не входит, пока не придёт пара из один-эс, поэтому рядом стоит, сколько ждёт и сколько будет вместе. Считает сервер (cash_desks_list, cash_wait).
    function balHtml(id, named, W = wx(), m = money) {
      const d = desks.find((x) => x.id === id); if (!d || d.balance == null) return "";
      const one = d.ledger === "1c", c = esc(cur(d.currency)), w = one && W ? W.waits(id) : null, n = (v) => `<b class="num">${m(v)}</b>`, last = one && d.last_op_at ? stamp(d.last_op_at) : "";
      return `<span class="bal-i">${named ? `<i>${esc(d.name)}</i> ` : ""}<span class="bal-m"${last ? ` title="${esc(t("Последний ордер из один-эс: {at}", { at: last }))}"` : ""}>${esc(one ? t("Остаток по 1С") : t("Остаток"))} ${n(d.balance)} ${c}${last ? ` <i>${esc(t("на {d}", { d: last.slice(0, 5) }))}</i>` : ""}</span>${w && w.n ? `<span class="bal-w" title="${esc(t("Внесено на сайте. В остаток войдёт, когда такой же ордер придёт из один-эс"))}">${esc(t("ждёт 1С"))}${w.in ? ` <b class="num in-text">+${m(w.in)}</b>` : ""}${w.out ? ` <b class="num out-text">−${m(w.out)}</b>` : ""}</span><span class="bal-t">${esc(t("вместе"))} ${n(Number(d.balance) + w.in - w.out)} ${c}</span>` : ""}</span>`;
    }
    // Полоса итогов прямо над документами (Оля, 30.12.2026):
    // Строго 4 цифры по порядку: Остаток на начало → Приход → Расход → Остаток на конец + Факт и Недостача/Излишек.
    function fmtDiffTag(diff, curStr) {
      const n = Math.round(Number(diff) * 100) / 100;
      if (!Number.isFinite(n)) return "";
      if (Math.abs(n) < 0.005) return `<span class="c-diff-ok">✓ ${esc(t("Сходится"))}</span>`;
      if (n < 0) return `<span class="c-diff-short">${esc(t("Недостача"))} <b class="num">−${money(Math.abs(n))}</b> ${curStr}</span>`;
      return `<span class="c-diff-over">${esc(t("Излишек"))} <b class="num">+${money(n)}</b> ${curStr}</span>`;
    }
    function updateCloseBtn() {
      const btn = $("#cCount"); if (!btn) return;
      const scope = desks.filter((d) => d.active && (!desk || d.id === desk));
      if (!scope.length) return;
      const unclosed = scope.filter((d) => !(d.last_count && d.last_count.closed_today));
      const mismatch = scope.filter((d) => d.last_count && Math.abs(Number(d.last_count.live_diff || 0)) >= 0.005);
      btn.classList.remove("jb-close-warn", "jb-close-bad", "jb-close-ok");
      if (mismatch.length) {
        btn.classList.add("jb-close-bad");
        btn.innerHTML = `${I.cash}<span>${esc(t("Закрыть кассу"))}</span><i class="c-dot-bad" aria-hidden="true"></i>`;
        btn.title = t("Есть расхождение факта с документами — открыть закрытие кассы");
      } else if (unclosed.length) {
        btn.classList.add("jb-close-warn");
        btn.innerHTML = `${I.cash}<span>${esc(t("Закрыть кассу"))}</span><i class="c-dot-warn" aria-hidden="true"></i>`;
        btn.title = t("Касса сегодня ещё не закрыта — внести факт по купюрам");
      } else {
        btn.classList.add("jb-close-ok");
        btn.innerHTML = `${I.cash}<span>${esc(t("Касса закрыта"))} ✓</span>`;
        btn.title = t("Сегодняшний факт внесён и сходится — открыть историю закрытий");
      }
    }
    function drawBal() {
      if (grid()) grid().bal();
      updateCloseBtn();
      const b = $("#cBal"); if (!b) return;
      const scope = desks.filter((d) => d.active && (!desk || d.id === desk));
      if (!data && !scope.length) { b.innerHTML = ""; return; }
      const c = esc(cur(dCur()));
      const tt = (data && data.totals) || {};
      const mvIn = Number(tt.moves_in) || 0, mvOut = Number(tt.moves_out) || 0;
      const inTot = Math.round(((Number(tt.income) || 0) + mvIn) * 100) / 100;
      const outTot = Math.round(((Number(tt.expense) || 0) + mvOut) * 100) / 100;
      const showBook = !!(data && !data.filtered && data.opening != null && data.closing != null);
      const openVal = showBook ? `${money(data.opening)} <small>${c}</small>` : `<span class="faint">—</span>`;
      const closeVal = showBook ? `${money(data.closing)} <small>${c}</small>` : `<span class="faint">—</span>`;
      const dOne = desk ? deskOf(desk) : (scope.length === 1 ? scope[0] : null);
      const wOne = dOne && dOne.ledger === "1c" && wx() ? wx().waits(dOne.id) : null;

      // Блок факта и недостачи/излишка (фиксированный факт по купюрам)
      let factHtml = "";
      if (dOne) {
        const lc = dOne.last_count;
        const dc = esc(cur(dOne.currency));
        if (lc) {
          const ld = Number(lc.live_diff != null ? lc.live_diff : lc.diff) || 0;
          const bad = Math.abs(ld) >= 0.005;
          const when = lc.closed_today ? t("сегодня") + " " + kyiv(lc.at).tm : stamp(lc.at);
          const cls = bad ? (ld < 0 ? "cs-fact cs-fact-short" : "cs-fact cs-fact-over") : (lc.closed_today ? "cs-fact cs-fact-ok" : "cs-fact cs-fact-warn");
          factHtml = `<button type="button" class="${cls}" data-open-count="${esc(dOne.id)}" title="${esc(t("Нажмите, чтобы закрыть кассу по купюрам или посмотреть историю"))}">
            <span class="cs-lbl">${esc(t("Факт в кассе"))} <i>${esc(when)}${lc.has_bills ? " · " + esc(t("по купюрам")) : ""}</i></span>
            <span class="cs-fact-row"><b class="num">${money(lc.counted)} <small>${dc}</small></b>${fmtDiffTag(ld, dc)}</span>
            ${!lc.closed_today ? `<span class="cs-unclosed">${esc(t("Сегодня касса ещё не закрыта"))}</span>` : ""}
          </button>`;
        } else {
          factHtml = `<button type="button" class="cs-fact cs-fact-warn" data-open-count="${esc(dOne.id)}" title="${esc(t("Внести фактический остаток по купюрам"))}">
            <span class="cs-lbl">${esc(t("Факт в кассе"))}</span>
            <span class="cs-fact-row"><b class="cs-warn-txt">${esc(t("Не закрыта"))}</b><span class="cs-cta">${esc(t("Закрыть по купюрам"))} →</span></span>
          </button>`;
        }
      } else if (scope.length > 1) {
        const pills = scope.map((x) => {
          const lc = x.last_count, xc = esc(cur(x.currency));
          if (!lc) return `<button type="button" class="cs-pill cs-pill-warn" data-open-count="${esc(x.id)}"><b>${esc(x.name)}:</b> <span>${esc(t("не закрыта"))}</span></button>`;
          const ld = Number(lc.live_diff != null ? lc.live_diff : lc.diff) || 0;
          const bad = Math.abs(ld) >= 0.005;
          const cls = bad ? (ld < 0 ? "cs-pill cs-pill-short" : "cs-pill cs-pill-over") : (lc.closed_today ? "cs-pill cs-pill-ok" : "cs-pill cs-pill-warn");
          const st = bad ? `${ld < 0 ? t("недостача −") : t("излишек +")}${money(Math.abs(ld))} ${xc}` : (lc.closed_today ? `✓ ${t("сходится")}` : t("сегодня не закрыта"));
          return `<button type="button" class="${cls}" data-open-count="${esc(x.id)}" title="${esc(t("Факт") + " " + money(lc.counted) + " " + cur(x.currency) + " · " + stamp(lc.at))}"><b>${esc(x.name)}:</b> <span class="num">${esc(st)}</span></button>`;
        }).join("");
        factHtml = `<div class="cs-fact cs-fact-multi"><span class="cs-lbl">${esc(t("Закрытие касс (факт)"))}</span><div class="cs-pills">${pills}</div></div>`;
      }

      b.innerHTML = `<div class="c-strip">
        <div class="cs-cell"><span class="cs-lbl">${esc(t("Остаток на начало"))}</span><b class="cs-val num">${openVal}</b></div>
        <div class="cs-cell"><span class="cs-lbl">${esc(t("Приход"))}</span><b class="cs-val num in-text">+${money(inTot)} <small>${c}</small></b>${mvIn ? `<span class="cs-sub num">${esc(t("в т.ч. перемещ."))} ${money(mvIn)}</span>` : ""}</div>
        <div class="cs-cell"><span class="cs-lbl">${esc(t("Расход"))}</span><b class="cs-val num out-text">−${money(outTot)} <small>${c}</small></b>${mvOut ? `<span class="cs-sub num">${esc(t("в т.ч. перемещ."))} ${money(mvOut)}</span>` : ""}</div>
        <div class="cs-cell cs-cell-end"><span class="cs-lbl">${esc(t("Остаток на конец"))}</span><b class="cs-val num">${closeVal}</b>${wOne && wOne.n ? `<span class="cs-sub cs-wait" title="${esc(t("Внесено на сайте, в остаток войдёт после обмена с 1С"))}">${esc(t("ждёт 1С"))} ${wOne.in ? "+" + money(wOne.in) : ""}${wOne.out ? " −" + money(wOne.out) : ""}</span>` : ""}</div>
        ${factHtml}
      </div>`;
      b.onclick = (e) => {
        const btn = e.target.closest("[data-open-count]");
        if (btn) openCount(btn.dataset.openCount);
      };
    }
    async function loadPoints() {
      try { const r = await Api.rpc("cash_points_list"); points = (r && r.points) || []; } catch (_) { points = []; }
    }

    /* ---------- the journal: one desk, or all of them ---------- */
    // the chosen filters as the server takes them; the journal and «Кассовая книга» share them
    function fltArgs() {
      const p = {};
      ["from", "to", "dir", "kind", "acc", "q", "amin", "amax"].forEach((k) => { if (flt[k]) p[k] = flt[k]; });
      ["cos", "kinds", "whos", "items"].forEach((k) => { if (flt[k].length) p[k] = flt[k]; });
      const L = fltC().map(noIn);
      // выбранный контрагент — строго по ключу: p.cp ищет ещё и по названию и цеплял чужие строки
      if (flt.cp) { if (flt.cp.t === "point") p.point = flt.cp.id; else if (flt.cp.t === "cp") L.push({ f: "who", op: "in", v: [String(flt.cp.id)] }); else p.cp = flt.cp.name; }
      if (flt.head) p.head = flt.head.id;
      if (L.length) p.conds = L.map(jrf().strip);
      return p;
    }
    const isBook = () => state.route === "cashbook";
    // в книге одна касса, одна валюта и нет отменённых: условия журнала по этим полям в ней не действуют и не показываются, в журнале остаются
    const BOOK_OFF = ["desk", "tm", "cur", "st"], fltC = () => isBook() ? flt.c.filter((c) => !BOOK_OFF.includes(c.f)) : flt.c;
    async function load() {
      const my = ++rid;
      if (flt.def) setPer("today");   // страница открыта со вчера: «сегодня» — уже новый день
      const p = fltArgs();
      syncDesk();
      if (desk) p.desk = desk; else if (flt.desks.length) p.desks = flt.desks;
      if (flt.sort.length) p.sort = flt.sort;
      const [res] = await Promise.all([Api.rpc("cash_journal", { p }), wx() ? wx().load(p) : null]);
      if (my !== rid) return false;
      data = res; companies = (res && res.companies) || companies;
      // пояснения из один-эс журнал не держат: не успели — допишутся в уже показанные строки
      let late = false; const R = (data && data.rows) || [], hold = R.some((o) => notes().of(o)) ? 0 : 700, nl = notes().load(R.map((o) => o.id));
      await Promise.all([x1c().marks(data && data.rows), Promise.race([nl, new Promise((r) => setTimeout(() => { late = true; r(); }, hold))])]);
      if (late) nl.then((ok) => { if (ok && my === rid) lateNotes(); });
      return my === rid;
    }
    function lateNotes() {
      const M = new Map(((data && data.rows) || []).map((o) => [String(o.id), o])); let n = 0;
      $$("#cList tr[data-op]").forEach((tr) => { const o = M.get(tr.dataset.op), td = $('td[data-k="comment"]', tr); if (!o || !td || $("input, textarea", td) || !notes().of(o)) return; const [h, x] = jgCell(o, "comment"); td.innerHTML = h; td.title = x; n++; });
      if (n) jgWidths();
    }
    let guardAlerts = { open_count: 0, can_resolve: false, rows: [] };
    async function loadGuard() {
      try {
        const r = await Api.rpc("cash_closed_alerts_list", { p_desk: desk || null, p_include_resolved: false });
        guardAlerts = (r && Array.isArray(r.rows)) ? r : { open_count: 0, can_resolve: false, rows: [] };
      } catch (_) {
        guardAlerts = { open_count: 0, can_resolve: false, rows: [] };
      }
    }
    function drawGuard() {
      const box = $("#cGuard"); if (!box) return;
      const rows = (guardAlerts && guardAlerts.rows) || [];
      if (!rows.length) { box.innerHTML = ""; return; }
      const evLbl = (k) => k === "insert" ? t("проведён задним числом") : k === "cancel" ? t("отменён в закрытом периоде") : t("изменён в закрытом периоде");
      const canRes = !!(guardAlerts && guardAlerts.can_resolve);
      const listHtml = rows.slice(0, 8).map((a) => {
        const c = esc(cur(a.currency || "UAH"));
        const dNum = Number(a.delta) || 0;
        const dStr = `${dNum > 0 ? "+" : "−"}${money(Math.abs(dNum))} ${c}`;
        const docTitle = `${a.direction === "in" ? t("ПКО") : t("РКО")} ${a.doc_no || t("б/н")}`;
        const docBtn = a.op_id ? `<button type="button" class="link-btn cg-doc-link" data-guard-op="${a.op_id}">${esc(docTitle)}</button>` : `<b>${esc(docTitle)}</b>`;
        return `<div class="cguard-row">
          <div class="cguard-main">
            ${!desk ? `<span class="cguard-desk">${esc(a.desk_name)}</span>` : ""}
            ${docBtn}
            <span class="cguard-ev">${esc(t("от"))} ${esc(stamp(a.doc_at))} · ${esc(evLbl(a.event_kind))}</span>
            <b class="num ${dNum < 0 ? "out-text" : "in-text"}">${esc(dStr)}</b>
            ${a.counterparty ? `<span class="cguard-cp">${esc(a.counterparty)}</span>` : ""}
            ${a.responsible ? `<span class="cguard-who">${esc(t("отв."))} ${esc(a.responsible)}</span>` : ""}
            <span class="cguard-meta">${esc(t("после закрытия"))} ${esc(stamp(a.closed_at))}</span>
          </div>
          ${canRes ? `<button type="button" class="btn-sm cguard-ok" data-guard-res="${a.id}">${esc(t("✓ Разобрались"))}</button>` : ""}
        </div>`;
      }).join("");
      box.innerHTML = `<div class="cguard-card fade-in">
        <div class="cguard-head">
          <div class="cguard-title"><span>🛡️</span><b>${esc(t("Сторож закрытой кассы"))}:</b><span>${esc(t("правок задним числом"))} — ${guardAlerts.open_count || rows.length}</span></div>
          ${canRes && rows.length > 1 ? `<button type="button" class="btn-sm cguard-ok-all" id="cGuardAll">${esc(t("✓ Разобрались со всеми"))}</button>` : ""}
        </div>
        <div class="cguard-list">${listHtml}</div>
        ${rows.length > 8 ? `<div class="cguard-more">${esc(t("И ещё"))} ${rows.length - 8}</div>` : ""}
      </div>`;
      box.onclick = async (e) => {
        const opBtn = e.target.closest("[data-guard-op]");
        if (opBtn) { openOp(Number(opBtn.dataset.guardOp)); return; }
        const oneBtn = e.target.closest("[data-guard-res]");
        if (oneBtn) {
          oneBtn.disabled = true;
          try {
            await Api.rpc("cash_closed_alert_resolve", { p: { id: Number(oneBtn.dataset.guardRes) } });
            toast(t("Отмечено как проверенное"));
            await loadGuard(); drawGuard(); jgFit();
          } catch (ex) { oneBtn.disabled = false; toast(errText(ex)); }
          return;
        }
        if (e.target.closest("#cGuardAll")) {
          const b = $("#cGuardAll"); if (b) b.disabled = true;
          try {
            await Api.rpc("cash_closed_alert_resolve", { p: { desk_id: desk || null, all: true } });
            toast(t("Все предупреждения отмечены как проверенные"));
            await loadGuard(); drawGuard(); jgFit();
          } catch (ex) { if (b) b.disabled = false; toast(errText(ex)); }
        }
      };
    }
    async function loadBank() { try { const r = await Api.rpc("cash_bank_info"); bank = { accounts: (r && r.accounts) || [], pending: (r && r.pending) || [] }; } catch (_) { bank = { accounts: bank.accounts, pending: [] }; } }
    async function reload() {
      if (isBook()) return loadBook();
      // пока грузятся новые даты, старые строки бледнеют: не спутать вчерашние строки с новым периодом
      const lb = $("#cList"); if (lb) lb.classList.add("jg-busy");
      try { const [ok] = await Promise.all([load(), loadBank(), loadGuard(), Date.now() - desksAt > 3000 ? loadDesks().catch(() => {}) : null]); if (!ok) return; } catch (e) { data = null; toast(errText(e)); }
      if (!$("#cList")) return;  // ушли со страницы, пока ждали ответ
      if (lb) lb.classList.remove("jg-busy");
      fltRemember();
      drawHead(); drawGuard(); drawBal(); drawBank(); drawList();
      if (grid() && grid().syncJournal) grid().syncJournal();
      if (openAfter) { const id = openAfter; openAfter = null; openOp(id); }
    }
    // «Не оприходовано из банка»: cash taken out of (or paid into) a bank account that no desk has yet.
    // «Оприходовать» opens a filled ПКО (РКО for a deposit): the person picks the desk and confirms.
    function drawBank() {
      const box = $("#cBank"); if (!box) return;
      const rows = can() ? bank.pending : [];
      if (!rows.length) { box.innerHTML = ""; return; }
      const sum = rows.reduce((a, r) => a + Number(r.amount), 0);
      box.innerHTML = `<div class="card cb-card fade-in"><div class="cb-head"><b>${esc(t("Не оприходовано из банка"))}</b><span class="num">${rows.length} · ${money(sum)}</span></div>
        ${rows.map((r) => `<div class="cb-row"><span class="num cb-d">${esc(stamp(r.at))}</span>
          <span class="cb-w"><b>${esc(r.kind === "from_bank" ? t("Снятие наличных") : t("Взнос наличных"))} · ${esc(r.company)}</b><i>${accLink(r.account)}${r.who ? " · " + esc(r.who) : ""}</i></span>
          <span class="num cb-s">${r.kind === "from_bank" ? "+" : "−"}${money(r.amount)}</span><span class="cb-a"><button class="btn btn-sm btn-primary" data-bl="${esc(r.id)}">${esc(r.kind === "from_bank" ? t("Оприходовать") : t("Списать в банк"))}</button></span></div>`).join("")}</div>`;
      box.onclick = (e) => {
        const b = e.target.closest("[data-bl]"); if (!b) return;
        const r = rows.find((x) => String(x.id) === b.dataset.bl); if (r) bankDoc(r);
      };
    }
    function bankDoc(r) {
      const inc = r.kind === "from_bank";
      const ok = desks.filter((x) => x.active && x.currency === r.currency);
      const row = (k, v) => v ? `<dl class="kv"><dt>${esc(k)}</dt><dd><span>${v}</span></dd></dl>` : "";
      openDrawer(`
        <div class="d-hero">
          <div class="d-amount num">${inc ? "+" : "−"}${money(r.amount)} ${esc(cur(r.currency))}</div>
          <div class="d-sub">${esc(inc ? t("ПКО · Получение наличных в банке") : t("РКО · Взнос наличных в банк"))}</div>
        </div>
        <div class="d-section">${t("Из выписки банка")}</div>
        ${row(t("Дата"), esc(stamp(r.at)))}
        ${row(t("Организация"), esc(r.company || ""))}
        ${row(t("Счёт"), accLink(r.account))}
        ${row(t("Контрагент в банке"), esc(r.who || ""))}
        ${row(t("Номер в банке"), esc(r.doc || ""))}
        <div class="d-section">${t("Касса")}</div>
        ${ok.length ? `<div class="field"><select class="select" id="bdDesk" aria-label="${t("Касса")}"><option value="">${esc(t("Выберите кассу"))}</option>${ok.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("")}</select></div>`
          : `<div class="hint hint-warn">${esc(t("Нет кассы в этой валюте."))}</div>`}
        <div class="hint">${esc(t("Сумма, организация и счёт берутся из банка. Строка уйдёт из «Не оприходовано», повтора не будет."))}</div>
        <div class="d-actions"><button class="btn btn-primary" id="bdGo" disabled>${esc(inc ? t("Провести ПКО") : t("Провести РКО"))}</button></div>`);
      const sel = $("#bdDesk"), go = $("#bdGo");
      if (sel) sel.onchange = () => { go.disabled = !sel.value; };
      go.onclick = async () => {
        if (!sel || !sel.value) return;
        go.disabled = true;
        try { await Api.rpc("cash_bank_link", { p: { tx: r.id, desk: sel.value } }); closeDrawer(); toast(t("Деньги в кассе")); await refresh(); }
        catch (ex) { go.disabled = false; toast(errText(ex)); }
      };
    }
    function drawHead() {
      if (!$("#cTitle")) return;  // пока ждали ответ, ушли на другую страницу
      const d = deskOf();
      $("#cTitle").textContent = t("Касса");
      $("#cSub").textContent = d ? d.name + " · " + (d.company || t("МК")) : "";
      const pb = $("#cPend"), pn = data && data.pending;
      pb.innerHTML = pn && Number(pn.n) ? `${d ? `<button type="button" class="cash-pend" id="cPendGo">` : `<a class="cash-pend" href="#/handover">`}${I.clock}<span>${esc(t("Ждут приёма от точек"))}:</span><b>${Number(pn.n)} · ${money(pn.sum)} ${esc(cur(dCur()))}</b>${d && can() ? `<em>${esc(t("Принять ПКО"))}</em>` : ""}${d ? "</button>" : "</a>"}` : "";
      const g = $("#cPendGo"); if (g && can()) g.onclick = () => openForm(null, "in", "retail");
      const un = desks.filter((x) => Number(x.unchecked) && (!d || x.id === d.id));
      const nU = un.reduce((a, x) => a + Number(x.unchecked), 0);
      if (nU) {
        pb.insertAdjacentHTML("beforeend", `<button type="button" class="cash-pend cash-unchk" id="cUnchk">${I.bank}<span>${esc(t("Из банка, автоматически: не проверено"))}</span><b>${nU}</b><em>${esc(un.map((x) => x.name).join(", "))}</em></button>`);
        $("#cUnchk").onclick = () => { flt.kinds = ["from_bank"]; flt.desks = un.length === 1 ? [un[0].id] : flt.desks; flt.def = false; setPer("all"); drawFilters(); reload(); };
      }
      x1c().head(pb);
    }
    // «как в банке»: one row per desk for the period, with the filters applied; a click opens that desk's documents
    function deskTable(period, perTxt, sel) {
      const amt = (v, sign, cls) => `<span class="num ${cls || ""}">${sign || ""}${money(v)}</span>`;
      const z = (v, sign, cls) => Number(v) ? amt(v, sign, cls) : `<span class="faint">0</span>`;
      const lastTxt = (ts) => !ts ? t("Операций ещё не было") : (kyiv(ts).d === isoToday() ? t("сегодня") : kyiv(ts).d === addDays(isoToday(), -1) ? t("вчера") : longDate(kyiv(ts).d)) + ", " + kyiv(ts).tm;
      const row = (d) => {
        const mv = Number(d.moves_in) - Number(d.moves_out);
        const flags = [];
        if (Number(d.moves_in) || Number(d.moves_out)) flags.push(`<span class="flag idle" title="${esc(t("Перемещения и банк: не оборот"))}">${esc(t("перемещения"))} ${mv >= 0 ? "+" : "−"}${money(Math.abs(mv))}</span>`);
        if (Number(d.pending_n)) flags.push(`<span class="flag wait">${esc(t("ждёт приёма {n} · {sum}", { n: Number(d.pending_n), sum: money(d.pending_sum) }))}</span>`);
        if (!d.active) flags.push(`<span class="flag idle">${esc(t("закрыта"))}</span>`);
        if (Number(d.unchecked)) flags.push(`<span class="flag wait">${esc(t("не проверено {n}", { n: Number(d.unchecked) }))}</span>`);
        if (d.is_main) flags.push(`<span class="flag idle">${esc(t("основная"))}</span>`);
        return `<a class="al-row${d.id === sel ? " al-sel" : ""}" href="#/cashbook" data-sdesk="${esc(d.id)}">
          <div class="al-acc">
            <div class="al-name"><b class="al-co">${esc(d.name)}</b></div>
            <div class="al-sub"><span>${esc(d.company || t("МК"))}${d.currency !== "UAH" ? " · " + esc(d.currency) : ""}</span>${flags.join("")}</div>
          </div>
          <div class="al-num al-open" data-l="${esc(t("На начало"))}">${amt(d.opening)}</div>
          <div class="al-num" data-l="${esc(t("Приход"))}">${z(d.income, "+", "in-text")}</div>
          <div class="al-num" data-l="${esc(t("Расход"))}">${z(d.expense, "−", "out-text")}</div>
          <div class="al-num al-close" data-l="${esc(t("На конец"))}">${amt(d.closing)}<span class="cur">${esc(cur(d.currency))}</span></div>
          <div class="al-flow"><span>${esc(t("На начало"))} ${amt(d.opening)}</span><span>${amt(d.income, "+", "in-text")}</span><span>${amt(d.expense, "−", "out-text")}</span></div>
          <div class="al-last"><span>${esc(lastTxt(d.last_op_at))}</span><span class="faint">${esc(nf0.format(d.ops || 0) + " " + pl("запись|записи|записей", Number(d.ops || 0)) + " · " + perTxt)}</span></div>
          <span class="acc2-go">${I.chevron}</span>
        </a>`;
      };
      const groups = new Map();
      period.forEach((d) => { const k = d.company || ""; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(d); });
      const keys = [...groups.keys()].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)));
      const head = `<div class="al-head"><span>${t("Касса")}</span><span>${t("На начало")}</span><span>${t("Приход")}</span><span>${t("Расход")}</span><span>${t("На конец")}</span><span>${t("Последняя операция")}</span><span></span></div>`;
      const curs = [...new Set(period.map((d) => d.currency))];
      const foot = curs.map((c) => {
        const rows = period.filter((d) => d.currency === c);
        if (rows.length < 2) return "";
        const s = (k) => rows.reduce((a, d) => a + Number(d[k] || 0), 0);
        return `<div class="al-row al-total"><div class="al-acc"><div class="al-name"><b>${t("Итого")} · ${esc(c)}</b></div><div class="al-sub">${rows.length} ${pl("касса|кассы|касс", rows.length)}</div></div>
          <div class="al-num al-open" data-l="${esc(t("На начало"))}">${amt(s("opening"))}</div>
          <div class="al-num" data-l="${esc(t("Приход"))}">${amt(s("income"), "+", "in-text")}</div>
          <div class="al-num" data-l="${esc(t("Расход"))}">${amt(s("expense"), "−", "out-text")}</div>
          <div class="al-num al-close" data-l="${esc(t("На конец"))}">${amt(s("closing"))}<span class="cur">${esc(cur(c))}</span></div>
          <div class="al-flow"><span>${esc(t("На начало"))} ${amt(s("opening"))}</span><span>${amt(s("income"), "+", "in-text")}</span><span>${amt(s("expense"), "−", "out-text")}</span></div><div class="al-last"></div><span></span></div>`;
      }).join("");
      return `<div class="card al-table cash-sum">${head}${keys.map((k) => (keys.length > 1 ? `<div class="al-group">${esc(k || t("МК"))}</div>` : "") + groups.get(k).map(row).join("")).join("")}${foot}</div>`;
    }
    function who(o) {
      if (o.kind === "to_desk") return "→ " + (o.peer_desk || o.counterparty || t("другая касса"));
      if (o.kind === "from_desk") return "← " + (o.peer_desk || o.counterparty || t("другая касса"));
      return o.counterparty || CASH_KIND[o.kind] || (o.direction === "in" ? t("Без плательщика") : t("Без получателя"));
    }
    const handedDiff = (o) => o.kind === "retail" && Number(o.handed_n) && Math.abs(Number(o.handed) - Number(o.amount)) > 0.004;
    // «Копировать», as in 1С: a new, unwritten order with the same fields; today's date, a new number, no photos, signatures or postings.
    const copyable = (o) => !!o && can() && !fromBank(o) && (o.kind !== "from_desk" || desks.some((x) => x.id === o.peer_desk_id));
    function copyOp(o) {
      if (!copyable(o)) return;
      const F = fast(); if (F && F.canCopy(o)) {
        // оплата покупателя с расшифровкой копируется формой: в ней видны накладные и сегодняшний долг по каждой
        if (o.kind === "buyer") Api.rpc("cash_split", { p: { action: "copy", op: o.id } }).then((L) => L && L.length, () => false).then((x) => { closeDrawer(); if (x) openForm(null, o.direction, null, { ...o, copy_of: noOf(o) }); else F.copyOp(o); });
        else { closeDrawer(); F.copyOp(o); }
        return;
      }  // простой ордер копируется новой строкой журнала; перемещение и банк — формой
      const s = o.kind === "from_desk" ? { ...o, desk_id: o.peer_desk_id, peer_desk_id: o.desk_id, direction: "out", kind: "to_desk" } : o;
      openForm(null, s.direction, null, { ...s, copy_of: noOf(o) });
    }
    /* ---------- отбор и сортировка, как в один-эс (окно — assets/jr-filter.js, считает сервер) ---------- */
    let jrfX = null;
    const jrf = () => jrfX || (jrfX = window.adonaiJrFilter({ t, esc, money, fmtD, errText, openDrawer, closeDrawer }));
    const vals = (field) => async (q) => ((await Api.rpc("cash_flt", { p: { action: "values", field, q } })) || []).map((x) => ({ v: x.v, n: x.n, sub: x.sub || "" }));
    // «ПКО-12» на любом языке → как хранит сервер
    const noKey = (o) => o.doc_no != null ? (o.direction === "in" ? "ПКО-" : "РКО-") + o.doc_no : o.onec_no || o.bank_doc || "";
    const noIn = (c) => c.f !== "no" || !c.v || c.x ? c : { ...c, v: [...new Set(c.v.flatMap((v) => {
      const m = String(v).trim().match(/^(ПКО|РКО|ВКО|CR|CP)?\s*[-–]?\s*(\d+)$/i); if (!m) return [v];
      const d = m[2].replace(/^0+(?=\d)/, ""), k = m[1] ? (/^(ПКО|CR)$/i.test(m[1]) ? ["ПКО-"] : ["РКО-"]) : ["ПКО-", "РКО-"]; return [String(v).trim(), ...k.map((x) => x + d)];  // как вписали и как хранит сайт
    }))] };
    const FLD = () => {
      const curs = [...new Set(desks.map((d) => d.currency))], kinds = [...CASH_KINDS.in, ...CASH_KINDS.out, ["from_desk", CASH_KIND.from_desk], ["to_desk", CASH_KIND.to_desk]];
      return [
        { k: "tm", n: t("Дата"), ty: "date", full: true, desc: true }, { k: "no", n: t("Номер"), ty: "text" },
        { k: "doc", n: t("Вид документа"), ty: "id", full: true, opts: () => [["in", t("ПКО")], ["out", t("РКО")]] }, { k: "kind", n: t("Вид операции"), ty: "id", full: true, opts: () => kinds },
        ...(desks.length > 1 ? [{ k: "desk", n: t("Касса"), ty: "id", full: true, opts: () => desks.map((d) => [d.id, d.name]) }] : []),
        { k: "co", n: t("Организация"), ty: "id", full: true, opts: () => [["none", t("МК")], ...companies.map((c) => [c.id, c.name])] },
        { k: "sum", n: t("Сумма"), ty: "num", full: true, desc: true }, ...(curs.length > 1 ? [{ k: "cur", n: t("Валюта"), ty: "id", full: true, opts: () => curs.map((c) => [c, c]) }] : []),
        { k: "who", n: t("Контрагент"), ty: "id", like: true, find: vals("who") }, { k: "contract", n: t("Договор"), ty: "id", find: vals("contract"), sort: false },
        { k: "pers", n: t("Кому выдано, от кого принято"), ty: "text", find: vals("pers") }, { k: "item", n: t("Статья"), ty: "text", find: vals("item") }, { k: "dept", n: t("Подразделение"), ty: "text", find: vals("dept") },
        ...(accView("data.free_text") ? [{ k: "purpose", n: t("Назначение"), ty: "text" }] : []), { k: "whos", n: t("Ответственный"), ty: "text", find: vals("whos") },
        { k: "b", n: t("Учёт"), ty: "id", full: true, opts: () => ["both", "mgmt"].map((k) => [k, ACC_N[k]()]) },
        { k: "src", n: t("Источник"), ty: "id", full: true, opts: () => [["site", t("Адонай")], ["1c", t("один-эс")], ["bank", t("Банк")]] },
        { k: "st", n: t("Состояние"), ty: "id", full: true, opts: () => [["ok", t("Проведён")], ["off", t("отменена")]] }
      ];
    };
    const fldOf = (k) => k === "own" ? { k, n: t("Отличия от один-эс"), ty: "id" } : k === "link" ? { k, n: t("Связанные с"), ty: "id" } : FLD().find((x) => x.k === k) || { k, n: k, ty: "text" };
    // прежние быстрые отборы и условия окна — одно и то же: список «поле → условие»
    function curConds() {
      const L = [...flt.c], F = FLD(), nm = (k, v) => { const f = F.find((x) => x.k === k), o = f && f.opts && f.opts().find((x) => x[0] === v); return o ? o[1] : v; };
      const put = (f, v) => { if (v.length) L.push({ f, op: "in", v, n: v.map((x) => nm(f, x)) }); };
      if (flt.from || flt.to) L.push({ f: "tm", op: "btw", ...(flt.from ? { a: flt.from } : {}), ...(flt.to ? { b: flt.to } : {}) });
      put("desk", flt.desks); put("co", flt.cos); put("doc", flt.dir ? [flt.dir] : []); put("b", flt.acc ? [flt.acc] : []); put("item", flt.items); put("whos", flt.whos);
      put("kind", [...new Set([...flt.kinds, ...(flt.kind ? [flt.kind] : [])].flatMap((k) => k === "internal" ? CASH_INTERNAL : [k]))]);
      if (flt.amin || flt.amax) L.push({ f: "sum", op: "btw", ...(flt.amin ? { a: flt.amin } : {}), ...(flt.amax ? { b: flt.amax } : {}) });
      if (flt.cp && flt.cp.t !== "point") L.push(flt.cp.t === "cp" ? { f: "who", op: "in", v: [String(flt.cp.id)], n: [flt.cp.name] } : { f: "who", op: "has", a: flt.cp.name });
      return L;
    }
    function offCond(f) {
      const z = { desk: ["desks", []], co: ["cos", []], doc: ["dir", ""], b: ["acc", ""], item: ["items", []], whos: ["whos", []] }[f]; if (z) flt[z[0]] = z[1];
      if (f === "kind") { flt.kind = ""; flt.kinds = []; }
      if (f === "sum") flt.amin = flt.amax = "";
      if (f === "who") { flt.cp = null; flt.head = null; }
      if (f === "tm") { setPer("all"); flt.def = false; }
      flt.c = flt.c.filter((x) => x.f !== f);
    }
    // условие встаёт вместо прежнего по той же колонке, остальные остаются
    function setCond(c) {
      offCond(c.f); const v = c.op === "in" ? c.v : null, one = v && v.length === 1 ? v[0] : "";
      if (v && c.f === "desk") flt.desks = v; else if (v && c.f === "co") flt.cos = v; else if (v && c.f === "kind") flt.kinds = v;
      else if (one && c.f === "doc") flt.dir = one; else if (one && c.f === "b") flt.acc = one;
      else if (one && c.f === "who" && /^\d+$/.test(one)) flt.cp = { t: "cp", id: one, name: c.n[0] };
      else if (c.f === "tm" && c.op === "btw") { flt.def = false; flt.period = "custom"; flt.from = c.a || ""; flt.to = c.b || ""; }
      else if (c.f === "sum" && c.op === "btw") { flt.amin = c.a || ""; flt.amax = c.b || ""; }
      else flt.c = [...flt.c, c];
    }
    function openFlt(tab) {
      closePick(); const book = isBook(), now = curConds(), fields = FLD().filter((f) => !book || !BOOK_OFF.includes(f.k));
      jrf().open({ fields, conds: now, sort: flt.sort, sortable: !book, tab, title: book ? t("Отбор") : "", apply: (L, sort, off) => {
        if (off) dropAll(); else fields.forEach((f) => { const a = now.find((x) => x.f === f.k), b = L.find((x) => x.f === f.k); if (a !== b) { if (b) setCond(b); else offCond(f.k); } });
        flt.sort = sort; drawFilters(); reload();
      } });
    }
    // «Отбор по ячейке», как в один-эс: по значению той ячейки, на которой стоят; пустая ячейка — «не указано». null — по этой колонке отбирать нечего
    function valFilter(o, k) {
      const one = (f, v, n) => ({ f, op: "in", v: [String(v)], n: [n || String(v)] }), txt = (f, v) => v && String(v).trim() ? one(f, f === "purpose" ? String(v).trim() : v) : { f, op: "empty" };
      const day = kyiv(o.op_at).d, nm = ["to_desk", "from_desk"].includes(o.kind) ? o.peer_desk || o.counterparty : o.counterparty, src = o.onec_no ? "1c" : fromBank(o) ? "bank" : "site";
      const acc = () => o.acc ? one("b", o.acc, ACC_N[o.acc] ? ACC_N[o.acc]() : o.acc) : null;
      const c = {
        tm: () => ({ f: "tm", op: "btw", a: day, b: day }), no: () => noKey(o) ? { ...one("no", noKey(o)), n: [noOf(o)], x: 1 } : { f: "no", op: "empty" }, u: acc, b: acc,
        doc: () => one("doc", o.direction, o.direction === "in" ? t("ПКО") : t("РКО")), sum: () => ({ f: "sum", op: "btw", a: String(o.amount), b: String(o.amount) }), kind: () => o.kind ? one("kind", o.kind, CASH_KIND[o.kind]) : null,
        desk: () => one("desk", o.desk_id, o.desk_name), co: () => o.internal ? null : one("co", o.company_id || "none", o.company || t("МК")),
        who: () => o.counterparty_id ? one("who", o.counterparty_id, nm) : nm && nm.trim() ? one("who", "n:" + nm.trim(), nm) : { f: "who", op: "empty" },
        item: () => txt("item", o.item_name), dept: () => txt("dept", o.onec_dept), whos: () => txt("whos", o.entered_by_name), purpose: () => accView("data.free_text") ? txt("purpose", o.purpose) : null,
        src: () => one("src", src, src === "1c" ? t("один-эс") : src === "bank" ? t("Банк") : t("Адонай"))
      }[k], x = c && c();
      return x ? { label: fldOf(x.f).n, val: jrf().text(x, fldOf(x.f)), run: () => { setCond(x); flt.def = false; drawFilters(); reload(); } } : null;
    }
    // «Связанные документы»: вторая половина перемещения и ордера по тем же накладным. По ключам, а не по названиям
    const linkFilter = (o) => o && (o.pair_id || (o.pays || []).length) ? { label: t("Связанные документы"), run: () => { dropAll(); flt.c = [{ f: "link", op: "in", v: [String(o.id)], n: [noOf(o)] }]; flt.def = false; setPer("all"); drawFilters(); reload(); } } : null;
    function rowMenu(el, cell, target) {
      const F = fast(), td = target && target.closest("td[data-k]"); if (!F || !td) return [];
      F.select(el.dataset.dr || "o" + el.dataset.op, td.dataset.k);
      const o = el.dataset.op && ((data && data.rows) || []).find((x) => String(x.id) === el.dataset.op), c = JG.find((x) => x.k === td.dataset.k);
      return [...F.menu(td), ...(Ask && o ? Ask.item(Ask.R.cash(askCash(o)), c ? Ask.cellOf(c.n(), td.textContent) : null) : [])];
    }
    const askCash = (o) => ({ no: noOf(o), at: o.op_at, sum: (o.direction === "in" ? "+" : "−") + money(o.amount) + " " + cur((deskOf(o.desk_id) || {}).currency || "UAH"), who: o.counterparty || o.onec_who || o.peer_desk, desk: o.desk_name || (deskOf(o.desk_id) || {}).name, dir: o.direction });
    // Журнал как в один-эс (Оля, 23.12.2026): ровная таблица, у каждой ячейки своё место, длинный текст прячется внутри ячейки
    // (полностью — в подсказке). Ширину колонки меняют, потянув край заголовка; порядок — перетащив заголовок или в «Колонки».
    // Ширина, порядок и скрытые колонки запоминаются в этом браузере для каждого человека.
    const JG = [
      { k: "u", n: () => t("У"), tip: () => t("Управленческий учёт"), w: 30, al: "c", cf: "acc" },
      { k: "b", n: () => t("Б"), tip: () => t("Бухгалтерский учёт"), w: 30, al: "c", cf: "acc" },
      { k: "tm", n: () => t("Дата"), w: 116, cf: "tm" },
      { k: "who", n: () => t("Контрагент"), w: 180, cf: "who" },
      { k: "sum", n: () => isBook() ? t("Сумма") : t("Приход") + " / " + t("Расход"), w: 208, al: "r", cf: "sum" },
      { k: "no", n: () => t("Номер"), w: 112, cf: "no" },
      { k: "src", n: () => t("Источник"), tip: () => t("Ордер внесён в один-эс, на сайте Адонай или в обоих местах"), w: 88 },
      { k: "doc", n: () => t("Вид документа"), w: 46, cf: "no" },
      { k: "kind", n: () => t("Вид операции"), w: 130, cf: "kind" },
      { k: "desk", n: () => t("Касса"), w: 92, cf: "desk" },
      { k: "bal", n: () => t("Остаток"), tip: () => t("Остаток после"), w: 92, al: "r" },
      { k: "ct", n: () => t("Договор"), w: 112 },
      { k: "purpose", n: () => t("Назначение"), w: 160 },
      { k: "comment", n: () => t("Комментарий"), tip: () => t("Комментарий и всё, что про ордер написано в один-эс"), w: 260 },
      { k: "co", n: () => t("Организация"), w: 90, cf: "co" },
      { k: "item", n: () => t("Статья"), w: 112, cf: "item" },
      { k: "dept", n: () => t("Подразделение"), w: 104 },
      { k: "pays", n: () => t("Накладные"), tip: () => t("Какие документы закрывает эта оплата"), w: 84 },
      { k: "pers", n: () => t("Через кого"), tip: () => t("Принято от / выдать, если это не сам контрагент"), w: 100 },
      { k: "whos", n: () => t("Ответственный"), w: 104, cf: "whos" },
      { k: "note", n: () => t("Отметки"), w: 150 }
    ];
    // a phone keeps its own settings: there the counterparty and the sum come first, the narrow marks are hidden
    const jgPhone = () => innerWidth <= 640;
    const jgTail = () => jgPhone() ? 0 : 60;  // пусто справа: последний столбец не прячется под круглыми кнопками чата и Donai
    const jgKey = () => "adonai.jg.cash." + (isBook() ? "" : "compact1.") + (jgPhone() ? "m." : "") + ((Api.user && Api.user.id) || "anon");
    function jgCfg() {
      let s = null; try { s = JSON.parse(localStorage.getItem(jgKey()) || "null"); } catch (_) { s = null; }
      s = s && typeof s === "object" ? s : {};
      const all = JG.map((c) => c.k);
      const simple = ["tm", "who", "sum", "bal", "comment"];
      const base = !isBook() ? [...simple, ...all.filter((k) => !simple.includes(k))] : jgPhone() ? ["u", "tm", "who", "sum", "comment", "purpose", "no", "src", "kind", "desk", "bal", "co", "item", "dept", "ct", "pays", "pers", "whos", "note", "b", "doc"] : all;
      const seen = !!s.src2;  // «Источник» раньше был спрятан в конце: один раз показываем его рядом с номером, дальше как поставит человек
      const order = (Array.isArray(s.order) ? s.order : base).filter((k) => all.includes(k) && (seen || k !== "src"));
      base.forEach((k, i) => { if (!order.includes(k)) order.splice(Math.min(i, order.length), 0, k); });
      if (!seen && Array.isArray(s.order)) { order.splice(order.indexOf("src"), 1); order.splice(order.indexOf("no") + 1, 0, "src"); }
      // «контрагент… в самом начале, сразу после даты» (Оля, 27.12.2026): один раз переставляем и тем, у кого порядок уже сохранён; дальше как поставит человек
      if (!s.who1 && Array.isArray(s.order)) { ["who", "sum"].forEach((k) => order.splice(order.indexOf(k), 1)); order.splice(order.indexOf("tm") + 1, 0, "who", "sum"); }
      const hide = (Array.isArray(s.hide) ? s.hide : !isBook() ? all.filter((k) => !simple.includes(k)) : jgPhone() ? ["b", "doc"] : []).filter((k) => !isBook() || seen || k !== "src");
      return { order, src2: 1, who1: 1, w: s.w && typeof s.w === "object" ? s.w : {}, hide: hide.filter((k) => all.includes(k)) };
    }
    const jgSave = (c) => { try { localStorage.setItem(jgKey(), JSON.stringify(c)); } catch (_) { /* the browser forgets, the journal still works */ } };
    // ввод строками (assets/cash-fast.js): что ему нужно от журнала
    let fastX = null, waitX = null;
    // ордера сайта, которые ждут такие же из один-эс (assets/cash-wait.js)
    function wx() { return waitX || !window.adonaiCashWait ? waitX : (waitX = window.adonaiCashWait({ t, esc, money, Api, lang: L.lang, fix: (o) => { const g = grid(); if (g && g.fix) { setCashTab("grid"); g.fix(o); } }, KIND_NAME: CASH_KIND, toast, errText, can, noOf, stamp, refresh, openDrawer, closeDrawer, cell: jgCell, signPad, SIGN_ROLE,
      curOf: (id) => cur((deskOf(id) || {}).currency || "UAH"), copy: (o) => { const F = fast(); if (F) F.copyOp(o); } })); }
    // водители: чеки и отчёт (assets/cash-day.js)
    let dayX = null, dayW = null, dayRe = null;
    const dayWait = () => dayW || (dayW = window.adonaiCashWait({ t, esc, money, Api, lang: L.lang, KIND_NAME: CASH_KIND, toast, errText, can, noOf, stamp, refresh: () => (dayRe ? dayRe() : null), openDrawer, closeDrawer, cell: jgCell, signPad, SIGN_ROLE,
      curOf: (id) => cur((deskOf(id) || {}).currency || "UAH"), copy: (o) => { location.hash = "#/cash"; setTimeout(() => { const F = fast(); if (F) F.copyOp(o); }, 900); } }));
    const renderDay = (main, inside) => (dayX || (dayX = window.adonaiCashDay({ esc, money, Api, toast, errText, can, isoToday, stamp, lang: L.lang, decimal: L.decimal, KIND_NAME: CASH_KIND, desks: () => desks, loadDesks, oneDesk: () => desk, goDoc, openDrawer, closeDrawer, signPad, showPhoto,
      kinds: (d) => CASH_KINDS[d].filter(([k]) => !["from_bank", "to_bank", "from_desk", "to_desk", "accountable", "accountable_return"].includes(k)), 
      photo: async () => { const f = await pickFile("image/*"); return f ? smallPhoto(f) : null; }, openWait: (id, re) => { dayRe = re; dayWait().open(id); },
      findCp: async (q) => { const [N, C] = await Promise.all([dayWait().who(q), Api.rpc("spend_recipients", { q })]); return [...N, ...(C || []).map((c) => ({ id: c.id, name: c.name, kind: c.kind, sub: cpSub(c) }))]; } }))).render(main, inside);
    // внесли прошлым числом: показать ордер в журнале. Его не видно из-за отбора или периода — открываем журнал за этот день
    async function showDay(d, id) {
      const at = () => $(`#cwBody tr[data-wt="${Number(id)}"]`);
      if (!at()) { dropAll(); flt.def = false; setPer("custom"); flt.from = flt.to = d; drawFilters(); await reload(); }
      const e = at() || $("#cwBody"); if (e) e.scrollIntoView({ block: "center" });
    }
    // черновики дня в журнале (assets/cash-grid.js): кто, приход, расход
    let gridX = null;
    const grid = () => isBook() || !window.adonaiCashGrid ? null : gridX || (gridX = window.adonaiCashGrid({ esc, money, Api, errText, can, isoToday, lang: L.lang, decimal: L.decimal, desks: () => desks, oneDesk: () => desk, fit: () => jgFit(), bal: (id) => balHtml(id), refresh, fresh: (ids) => { if (wx()) wx().fresh(ids); }, showDay, free: () => accView("data.free_text"), notes: notes(), depts: () => fast() ? fast().depts() : [],
      kinds: (d) => CASH_KINDS[d].filter(([k]) => !["from_bank", "to_bank", "from_desk", "to_desk"].includes(k)),
      findCp: async (q) => { const [N, C] = await Promise.all([wx() ? wx().who(q) : [], Api.rpc("spend_recipients", { q })]); return [...N, ...(C || []).map((c) => ({ id: c.id, name: c.name, kind: c.kind, sub: cpSub(c) }))]; } }));
    // касса на главной у директора (Оля, 28.12.2026: «на главную поставить такую форму как у кассира… чтоб он отбирал сам кассу»): assets/cash-home.js.
    // Только посмотреть. Остаток, строки и суммы считает то же самое, что и у кассира.
    let homeX = null;
    const homeOk = () => accView("cash.journal") && !!(window.adonaiCashHome && window.adonaiCashGrid && window.adonaiCashWait);
    function renderHome(pane) {
      if (!homeX) {
        const W = window.adonaiCashWait({ t, esc, money, Api }), m = (v) => money(v).replace(/[.,]00$/, "");
        homeX = window.adonaiCashHome({ Api, esc, lang: L.lang, money: m, isoToday, errText, desks: () => desks, bal: (id) => balHtml(id, false, W, m), fresh: () => Promise.all([loadDesks(), W.load({ from: isoToday(), to: isoToday() })]),
          look: window.adonaiCashGrid({ esc, money, Api, errText, can: () => false, view: true, isoToday, lang: L.lang, decimal: L.decimal, desks: () => desks, oneDesk: () => "", free: () => accView("data.free_text"), notes: notes(), depts: () => [], kinds: () => [], fit: () => {}, bal: () => "", refresh: () => {}, findCp: async () => [] }).look });
      }
      return homeX.mount(pane);
    }
    const fast = () => isBook() || !window.adonaiCashFast ? null : fastX || (fastX = window.adonaiCashFast({
      t, esc, money, Api, KINDS: CASH_KINDS, KIND_NAME: CASH_KIND, isoToday, fmtD, decimal: L.decimal, errText, can, noOf, refresh, miniSug, openForm, openOp, copyOp, cancelOp, anyFlt, valFilter, linkFilter,
      day: (x) => kyiv(x).d, ctName, desks: () => desks, companies: () => companies, items: () => items || [], itemName, oneDesk: () => desk, ops: () => (data && data.rows) || [], copyable,
      accFix: (k) => ACC_FIX[k] ? ACC_FIX[k]() : "", openDrawer, closeDrawer: (force) => { if (force) drawerDirty = false; closeDrawer(); }, drawerOpen: () => $("#drawer").classList.contains("show"), menuOpen: cmenuOpen,
      fresh: (ids) => { if (wx()) wx().fresh(ids); },
      findCp: async (q, in1c) => { const [N, L] = await Promise.all([in1c && wx() ? wx().who(q) : [], Api.rpc("spend_recipients", { q })]); return [...N, ...(L || []).map((c) => ({ id: c.id, name: c.name, kind: c.kind, sub: cpSub(c) }))]; },
      history: () => fltHist.map((h) => ({ label: h.label, run: () => { dropAll(); Object.assign(flt, JSON.parse(h.s)); if (flt.c.some((x) => x.f === "link" || x.f === "own")) { flt.def = false; setPer("all"); } drawFilters(); reload(); } })),
      fit: () => jgFit(), ownTxt, ownFlt: () => { dropAll(); flt.c = [{ f: "own", op: "in", v: ["1"], n: [t("есть")] }]; flt.def = false; setPer("all"); drawFilters(); reload(); },
      offFlt: () => { dropAll(); drawFilters(); reload(); }
    }));
    // «История отборов»: последние двенадцать, у каждого человека свои. Лежат на сервере: в браузере отборы с названиями не остаются,
    // а если права человека изменились, сервер прежние отборы не отдаёт.
    const FK = ["dir", "kind", "acc", "q", "cp", "head", "amin", "amax", "desks", "cos", "kinds", "whos", "items", "c", "sort"];
    let fltHist = [], histT = null;
    const pickFK = (o) => JSON.stringify(Object.fromEntries(FK.filter((k) => k in o).map((k) => [k, o[k]])));
    async function loadHist() {
      try { fltHist = ((await Api.rpc("cash_flt", { p: { action: "hist" } })) || []).map((x) => x.data || {}).filter((d) => d.s && Array.isArray(d.s.c)).map((d) => ({ s: pickFK(d.s), label: String(d.label || "") })); } catch (_) { /* журнал работает и без истории */ }
    }
    function fltRemember() {
      clearTimeout(histT); if (!anyFlt()) return; const s = pickFK(flt);
      const label = [...(flt.dir ? [flt.dir === "in" ? t("Приход") : t("Расход")] : []), ...(flt.q ? [flt.q] : []), ...chips().filter((c) => c[0] !== "sort").map((c) => c[2]), ...(flt.sort.length ? [sortTxt()] : [])].join(" + ");
      fltHist = [{ s, label }, ...fltHist.filter((h) => h.s !== s)].slice(0, 12);
      histT = setTimeout(() => { Api.rpc("cash_flt", { p: { action: "hist_save", data: { s: JSON.parse(s), label } } }).catch(() => {}); }, 1500);
    }
    const dropAll = () => Object.assign(flt, { dir: "", kind: "", acc: "", q: "", cp: null, head: null, amin: "", amax: "", desks: [], cos: [], kinds: [], whos: [], items: [], c: [] });
    const sortTxt = () => flt.sort.map((x) => fldOf(x.f).n + (x.d === "d" ? " ↓" : " ↑")).join(", ");
    const jgCols = (c) => c.order.filter((k) => !c.hide.includes(k)).map((k) => JG.find((x) => x.k === k));
    const jgW = (c, col) => Math.max(!isBook() && col.k === "sum" ? (jgPhone() ? 144 : 180) : 24, Math.min(900, Number(c.w[col.k]) || (jgPhone() && { tm: 68, who: 136, sum: 148, bal: 86, comment: 170 }[col.k]) || col.w));
    const editedTxt = (o) => t("изменён {at}, {who}", { at: stamp(o.edited_at), who: o.edited_by_name || "—" });
    // что стоит в один-эс там, где на сайте поменяли своё
    const ownTxt = (o, k) => { const v = (o.own || {})[k]; return v === false ? t("закрыто правами") : k === "co" && v === "none" ? t("МК") : v || "—"; };
    const ctName = (o) => o.contract ? [o.contract.code, o.contract.name].filter(Boolean).join(" · ") : "";
    // what each cell shows: [html, plain text for the hint]
    function jgCell(o, k) {
      const inc = o.direction === "in", x = !!o.cancelled_at;
      if (k === "dept") return [esc(o.onec_dept || ""), o.onec_dept || ""];
      if (k === "comment") return [notes().html(o), notes().full(o)];
      // своей статьи у документа один-эс нет — показываем статьи из его расшифровки
      if (k === "item") { const s = o.item_name || [...new Set((o.pays || []).map((x) => x.item).filter(Boolean))].join(", "); return [o.item_name ? esc(s) : `<span class="faint">${esc(s)}</span>`, s]; }
      if (k === "ct") { const s = ctName(o); return [esc(o.contract ? o.contract.name || s : ""), s]; }
      if (k === "pers") { const s = o.onec_who && o.onec_who !== o.counterparty ? o.onec_who : ""; return [esc(s), s]; }
      if (k === "pays") { const L = (o.pays || []).filter((x) => x.no), df = wx() ? wx().billsDiff(o) : null;
        // на сайте отметили одни накладные, а в один-эс у этого же ордера другие
        if (df) return [L.length ? `<b class="cw-st ask">≠</b> ${esc(df.onec)}` : `<span class="faint">${esc(df.site)}</span>`, t("На сайте отмечены: {x}", { x: df.site }) + ". " + (df.onec ? t("В один-эс накладные другие: {x}", { x: df.onec }) : t("В один-эс накладная не указана"))];
        return [esc(L.map((x) => String(x.no).replace(/^\D*0*/, "")).join(", ")), L.map((x) => `${ONEC_DOC[x.kind] || ""} № ${x.no}${x.at ? " " + t("от") + " " + fmtD(String(x.at).slice(0, 10)) : ""}: ${money(x.sum)}`).join("; ")]; }
      if (k === "src") return wx() ? wx().source(o) : ["", ""];
      const curTxt = (() => { const d = deskOf(o.desk_id); return d && d.currency && d.currency !== "UAH" ? " " + cur(d.currency) : ""; })();
      switch (k) {
        case "u": return x ? ["", t("отменена")] : ["<span class=\"jg-ok\">✓</span>", t("Управленческий учёт")];
        case "b": return o.acc === "both" && !x ? ["<span class=\"jg-ok\">✓</span>", t("Бухгалтерский и управленческий учёт")] : ["", ""];
        case "tm": { const z = kyiv(o.op_at); const s = fmtD(z.d) + " " + z.tm; return [esc(jgPhone() ? fmtD(z.d) : s), s]; }
        case "no": { const s = noOf(o); return [`${o.edited_at ? `<i class="cf-chg" aria-hidden="true">✎</i>` : ""}<span class="${inc ? "in-text" : "out-text"}">${esc(s)}</span>`, s + (o.edited_at ? " · " + editedTxt(o) : "")]; }
        case "doc": { const s = inc ? t("ПКО") : t("РКО"); return [esc(s), s]; }
        case "kind": { const s = CASH_KIND[o.kind] || ""; return [esc(s), s]; }
        case "desk": { const s = o.desk_name || ""; return [esc(s), s]; }
        case "sum": { const s = (inc ? "+" : "−") + money(o.amount) + curTxt; const h = `<b class="${inc ? "in-text" : "out-text"}">${esc(s)}</b>`; return [isBook() ? h : `<span class="jg-split-money"><span>${inc ? h : ""}</span><span>${inc ? "" : h}</span></span>`, s]; }
        case "bal": { const s = x || o.balance_after == null ? "" : money(o.balance_after); return [esc(s), s]; }
        case "who": { const s = who(o), d = !desk && !isBook() ? (o.desk_name || (deskOf(o.desk_id) || {}).name || "") : ""; return [`<span>${esc(s)}</span>${d ? `<small class="jg-draft-desk">${esc(d)}</small>` : ""}`, s + (d ? " · "+d : "")]; }
        case "purpose": { const s = o.purpose || ""; return [esc(s), s]; }
        case "co": { const s = o.internal ? t("не оборот") : o.company || t("МК"); return [esc(s), s]; }
        case "whos": { const s = o.entered_by_name || ""; return [esc(s), s]; }
        case "note": {
          const out = [];  // [html, text]
          if (o.edited_at) { const s = editedTxt(o); out.push([`<span class="cf-chg-t">${esc(s)}</span>`, s]); }
          if (x) { const s = t("удалена {at}, {who}", { at: stamp(o.cancelled_at), who: o.cancelled_by_name || "—" }) + (o.cancel_reason ? ": " + o.cancel_reason : ""); out.push([`<span class="out-text">${esc(s)}</span>`, s]); }
          if (o.cp_del) out.push([`<span class="cj-del">${esc(t("контрагент помечен на удаление в один-эс"))}</span>`, t("контрагент помечен на удаление в один-эс")]);
          { const m = x1c().chip(o); if (m) out.push(m); }
          if (handedDiff(o)) { const s = t("сдано точками {a}, расхождение {d}", { a: money(o.handed), d: (Number(o.amount) > Number(o.handed) ? "+" : "−") + money(Math.abs(Number(o.amount) - Number(o.handed))) }); out.push([`<span class="out-text">${esc(s)}</span>`, s]); }
          if (o.auto) {
            const unchk = !o.checked_at && !x;
            out.push([`<span class="cj-auto-t">${esc(t("Из банка, автоматически"))}${unchk ? ` · <span class="cj-unchk">${esc(t("Не проверено"))}</span>${can() ? ` <span class="cj-chk" role="button" tabindex="0" data-chk="${o.id}">${esc(t("Проверено"))}</span>` : ""}` : ""}</span>`,
              t("Из банка, автоматически") + (unchk ? " · " + t("Не проверено") : "")]);
          }
          if (o.entered_at && Math.abs(Date.parse(o.entered_at) - Date.parse(o.op_at)) > 3600e3) { const s = t("внесено позже: {at}, {who}", { at: stamp(o.entered_at), who: o.entered_by_name || "—" }); out.push([`<span class="cj-late">${esc(s)}</span>`, s]); }
          if (!x && !(o.signs && o.signs.length)) out.push([`<span class="faint">${esc(t("без подписи"))}</span>`, t("без подписи")]);
          return [out.map((p) => p[0]).join(" · "), out.map((p) => p[1]).join(" · ")];
        }
      }
      return ["", ""];
    }
    function jgRow(o, cols) {
      const x = !!o.cancelled_at, unchk = o.auto && !o.checked_at && !x;
      const cls = ["jg-row", o.direction === "in" ? "jg-in" : "jg-out", x ? "jg-x" : "", o.auto ? "jg-auto" : "", unchk ? "jg-new" : "", o.cp_del ? "jg-cpdel" : ""].filter(Boolean).join(" ");
      return `<tr class="${cls}" data-op="${o.id}" tabindex="-1">${cols.map((c) => {
        let [h, txt] = jgCell(o, c.k); const own = o.own && c.k in o.own;
        if (own) txt = (txt || "—") + " · " + t("в один-эс: {x}", { x: ownTxt(o, c.k) });
        return `<td class="jg-${c.k}${c.al ? " jg-" + c.al : ""}${own ? " cf-own" : ""}"${c.cf ? ` data-cf="${c.cf}"` : ""} data-k="${c.k}"${txt ? ` title="${esc(txt)}"` : ""}>${h}</td>`;
      }).join("")}<td class="jg-fill"></td></tr>`;
    }
    function drawList() {
      const box = $("#cList"); if (!box) return;   // со страницы уже ушли
      if (!data) { box.innerHTML = `<div class="card empty"><p>${t("Не получилось. Попробуйте ещё раз.")}</p></div>`; return; }
      const rows = data.rows || [];
      const on = anyFlt();
      const F = fast();
      if (F) F.stop();
      const cfg = jgCfg(), cols = jgCols(cfg);
      let body = rows.map((o) => jgRow(o, cols)).join("");  // без строк по дням: место дороже, остаток виден в колонке (Оля, 24.12.2026)
      const tt = data.totals || {}, c = esc(cur(dCur()));
      if (!rows.length) body = `<tr class="jg-day"><td colspan="${cols.length + 1}"><span>${esc(on ? t("Нет записей по этим отборам.") : t("За {p} документов нет", { p: perName() }))}</span>${on ? ` <button type="button" class="link-btn" data-reset>${esc(t("Сбросить"))}</button>` : ""}</td></tr>`;
      const dr = F && F.sums();
      const foot = [
        `<span>${esc(nf0.format(Number(tt.count) || rows.length))} ${esc(pl("документ|документа|документов", Number(tt.count) || rows.length))}</span>`,
        !data.filtered && data.opening != null ? `<span>${esc(t("Остаток на начало"))} <b class="num">${money(data.opening)}</b></span>` : "",
        `<span>${esc(t("Приход"))} <b class="num in-text">+${money(tt.income || 0)}</b></span>`,
        `<span>${esc(t("Расход"))} <b class="num out-text">−${money(tt.expense || 0)}</b></span>`,
        Number(tt.moves_in) || Number(tt.moves_out) ? `<span class="faint" title="${esc(t("Перемещения и банк: не оборот"))}">${esc(t("перемещения"))} <b class="num">+${money(tt.moves_in || 0)} / −${money(tt.moves_out || 0)}</b></span>` : "",
        !data.filtered && data.closing != null ? `<span class="jg-end">${esc(t("Остаток на конец"))}${!desk && desks.length > 1 ? " (" + esc(t("все кассы")) + ")" : ""} <b class="num">${money(data.closing)}</b> ${c}</span>` : "",
        dr ? `<span>${esc(t("Не проведено строк: {n}", { n: dr.n }))} <b class="num">${money(dr.s)}</b></span>` : "",
        rows.length >= 500 ? `<span class="faint cj-more">${esc(flt.sort.length ? t("Показаны первые 500 записей в выбранном порядке. Сузьте отбор, чтобы увидеть остальные.") : t("Показаны последние 500 записей. Сузьте период, чтобы увидеть остальные."))}</span>` : ""
      ].filter(Boolean).join("");
      box.innerHTML = `<div class="card jg-card">
        <div class="jg-wrap" id="cGrid"><table class="jg">
          <colgroup>${cols.map((col) => `<col data-k="${col.k}">`).join("")}<col></colgroup>
          <thead><tr>${cols.map((col) => `<th class="${col.al ? "jg-" + col.al : ""}" data-k="${col.k}" draggable="true" title="${esc((col.tip ? col.tip() : col.n()) + ". " + t("Потяните заголовок, чтобы переставить колонку, а его край — чтобы изменить ширину"))}">${col.k === "sum" && !isBook() ? `<span class="jg-split-money jg-split-head"><span>${esc(t("Приход"))}</span><span>${esc(t("Расход"))}</span></span>` : esc(col.n())}${flt.sort.filter((x) => x.f === col.k).map((x) => `<b class="jg-ar">${x.d === "d" ? "↓" : "↑"}</b>`).join("")}<span class="jg-rs" data-rs="${col.k}"></span></th>`).join("")}<th class="jg-fill"></th></tr></thead>
          ${F ? F.html(cols) : ""}${wx() && !isBook() ? wx().html(cols, hasWaitFilter()) : ""}<tbody>${body}</tbody>
        </table></div>
        <div class="jg-bar"><div class="jg-tot">${foot}</div>
          <span class="fadd"><button type="button" class="link-btn jg-colbtn" id="cCols" aria-haspopup="true">${esc(t("Колонки"))}</button></span></div>
      </div>`;
      jgWidths();
      jgWire(box, cfg);
      const rs = $("[data-reset]", box); if (rs) rs.onclick = reset;
      if (F) F.wire();
      if (wx()) wx().wire(drawList);
      jgFit();
    }
    // «сильно расширено… более компактно по горизонтали» (Оля, 28.12.2026): колонка шириной по своему тексту, пустая — узкая, а если всё
    // вместе не входит в окно, ужимаются длинные тексты (целиком они в подсказке). Ширину, которую человек поставил сам, не трогаем.
    // Меньше этого колонка с текстом не ужимается; остальные (дата, суммы, номера, касса) всегда видны целиком.
    const JG_MIN = { who: 112, kind: 64, ct: 56, purpose: 84, comment: 64, co: 46, item: 64, dept: 64, pays: 50, pers: 50, whos: 58, note: 58 };
    let jgCx = null, jgSeen = "";
    const jgMode = (w) => w.clientWidth + ($("#cfBody tr") ? "+" : "");  // «+» — открыта строка ввода: в узкую ячейку писать неудобно
    function jgWidths() {
      const w = $("#cGrid"), tbl = w && $(".jg", w); if (!tbl || !$("col[data-k]", tbl)) return;
      const cfg = jgCfg(), cols = jgCols(cfg), W = {}, ed = !!$("#cfBody tr"); jgSeen = jgMode(w);
      if (jgPhone()) cols.forEach((c) => { W[c.k] = jgW(cfg, c); });
      else {
        jgCx = jgCx || document.createElement("canvas").getContext("2d"); const ff = getComputedStyle(tbl).fontFamily;
        const px = (s, f) => { jgCx.font = f + " " + ff; return jgCx.measureText(s.replace(/\d/g, "0")).width; }, H = {}, C = {};
        cols.forEach((c) => { H[c.k] = Math.ceil(px(c.n(), "700 11.5px")) + 13 + (flt.sort.some((x) => x.f === c.k) ? 12 : 0); C[c.k] = []; });
        $$("tr[data-op], tr[data-wt], tr[data-dr]", tbl).slice(0, 150).forEach((tr) => { for (const td of tr.children) { const s = td.dataset.k && td.textContent.trim(); if (s) C[td.dataset.k].push(Math.ceil(px(s, "600 12.5px")) + (td.dataset.k === "src" ? 26 : td.dataset.k === "no" ? 18 : 13)); } });
        const fixed = (c) => Number(cfg.w[c.k]) || (!isBook() && ["tm", "sum", "bal"].includes(c.k));
        const own = cols.filter(fixed), auto = cols.filter((c) => !fixed(c)), low = {}, top = {};
        own.forEach((c) => { W[c.k] = jgW(cfg, c); });
        auto.forEach((c) => {
          const L = C[c.k].sort((a, b) => a - b), max = L[L.length - 1] || 0, m = JG_MIN[c.k];
          if (!m) { W[c.k] = low[c.k] = top[c.k] = Math.max(Math.min(H[c.k], c.al === "c" ? 26 : c.k === "doc" ? 42 : 60), Math.min(max, 170)); return; }
          if (!max && !ed) { W[c.k] = top[c.k] = Math.min(H[c.k], 58); low[c.k] = 34; return; }          // во всех строках пусто
          const floor = ed ? Math.max(m, 84) : m; low[c.k] = Math.min(floor, Math.max(max, ed ? floor : 40)); top[c.k] = Math.max(low[c.k], Math.min(max, 420));
          W[c.k] = Math.max(low[c.k], Math.min(L[Math.floor(L.length * .85)] || 0, c.w));                 // одна длинная строка колонку не растягивает
        });
        // место, которое осталось или которого не хватает, делят колонки с текстом
        const free = w.clientWidth - jgTail() - cols.reduce((a, c) => a + W[c.k], 0), to = free < 0 ? low : top, room = auto.reduce((a, c) => a + Math.abs(to[c.k] - W[c.k]), 0), k = room ? Math.min(1, Math.abs(free) / room) : 0;
        auto.forEach((c) => { W[c.k] = Math.floor(W[c.k] + (to[c.k] - W[c.k]) * k); });
        // если на широком экране всё ещё остаётся пустое место — равномерно отдаём его текстовым колонкам (контрагент, комментарий, назначение)
        const left = w.clientWidth - jgTail() - cols.reduce((a, c) => a + W[c.k], 0);
        if (left > 12) {
          const grow = auto.filter((c) => ["who", "comment", "purpose"].includes(c.k));
          const pool = grow.length ? grow : auto;
          if (pool.length) {
            const add = Math.floor(left / pool.length);
            pool.forEach((c) => { W[c.k] = Math.min(720, W[c.k] + add); });
          }
        }
      }
      // widths go in through the style property: the site's rules do not allow style="" in the page text
      cols.forEach((c) => { const el = $(`col[data-k="${c.k}"]`, tbl); if (el) el.style.width = W[c.k] + "px"; });
      tbl.style.width = `max(100%, ${cols.reduce((a, c) => a + W[c.k], 0) + jgTail()}px)`;
    }
    // the table takes the rest of the window, as a 1С journal; the page itself does not scroll past it
    function jgFit() {
      const w = $("#cGrid"); if (!w) return;
      if (!isBook() && jgSeen !== jgMode(w) && !$(".jg-sizing", w)) jgWidths();
      const bar = w.nextElementSibling, top = w.getBoundingClientRect().top + (window.scrollY || 0);
      const small = innerWidth <= 640;
      const h = Math.round(innerHeight - top - (bar ? bar.offsetHeight : 0) - (small ? 12 : 20));
      w.style.height = Math.max(small ? Math.round(innerHeight * 0.72) : $("#cgBox") && h < 220 ? 340 : 200, h) + "px";  // черновики дня заняли экран: журнал ниже, целиком виден после прокрутки страницы
    }
    function jgWire(box, cfg) {
      const tbl = $(".jg", box), wrap = $("#cGrid");
      const width = () => { tbl.style.width = `max(100%, ${$$("col[data-k]", tbl).reduce((a, c) => a + parseFloat(c.style.width), 0) + jgTail()}px)`; };
      // ширина: потянуть край заголовка (мышью или пальцем); двойной щелчок по краю — как было
      $$(".jg-rs", tbl).forEach((h) => {
        h.addEventListener("pointerdown", (e) => {
          e.preventDefault(); e.stopPropagation();
          const k = h.dataset.rs, col = $(`col[data-k="${k}"]`, tbl), x0 = e.clientX, w0 = parseFloat(col.style.width);
          h.setPointerCapture(e.pointerId); tbl.classList.add("jg-sizing");
          const mv = (ev) => { col.style.width = Math.max(!isBook() && k === "sum" ? 180 : 24, Math.min(900, Math.round(w0 + ev.clientX - x0))) + "px"; width(); };
          const up = () => { h.removeEventListener("pointermove", mv); h.removeEventListener("pointerup", up); h.removeEventListener("pointercancel", up); tbl.classList.remove("jg-sizing");
            const c = jgCfg(); c.w[k] = parseFloat(col.style.width); jgSave(c); };
          h.addEventListener("pointermove", mv); h.addEventListener("pointerup", up); h.addEventListener("pointercancel", up);
        });
        h.addEventListener("dblclick", (e) => { e.stopPropagation(); const c = jgCfg(); delete c.w[h.dataset.rs]; jgSave(c); drawList(); });
        h.addEventListener("click", (e) => e.stopPropagation());
      });
      // порядок: перетащить заголовок на место другого
      let drag = null;
      $$("th[data-k]", tbl).forEach((th) => {
        th.addEventListener("dragstart", (e) => { if (tbl.classList.contains("jg-sizing")) { e.preventDefault(); return; } drag = th.dataset.k; th.classList.add("jg-drag"); try { e.dataTransfer.setData("text/plain", drag); e.dataTransfer.effectAllowed = "move"; } catch (_) {} });
        th.addEventListener("dragend", () => { drag = null; $$("th", tbl).forEach((x) => x.classList.remove("jg-drag", "jg-drop")); });
        th.addEventListener("dragover", (e) => { if (!drag || drag === th.dataset.k) return; e.preventDefault(); $$("th", tbl).forEach((x) => x.classList.toggle("jg-drop", x === th)); });
        th.addEventListener("drop", (e) => {
          e.preventDefault(); if (!drag || drag === th.dataset.k) return;
          const c = jgCfg(), o = c.order.filter((k) => k !== drag); o.splice(o.indexOf(th.dataset.k) + (c.order.indexOf(drag) < c.order.indexOf(th.dataset.k) ? 1 : 0), 0, drag);
          c.order = o; jgSave(c); drawList();
        });
      });
      $("#cCols").onclick = (e) => { if ($("#cPick")) closePick(); else jgColsMenu(e.currentTarget); };
      if (wrap) wrap.scrollLeft = jgScroll;
      wrap.addEventListener("scroll", () => { jgScroll = wrap.scrollLeft; }, { passive: true });
    }
    let jgScroll = 0;
    // «Колонки»: какие видны и в каком порядке (так же можно и без мыши, на телефоне); «Как было» — всё по умолчанию
    function jgColsMenu(btn) {
      closePick();
      const pop = document.createElement("div"); pop.className = "fpick jg-pick"; pop.id = "cPick";
      btn.parentElement.appendChild(pop);
      pickOff = (e) => { if (!pop.contains(e.target) && !btn.contains(e.target)) closePick(); };
      document.addEventListener("mousedown", pickOff, true);
      const draw = () => {
        const c = jgCfg();
        pop.innerHTML = `<div class="fpick-h"><span>${esc(t("Колонки"))}</span></div><div class="jg-cl">${c.order.map((k, i) => {
          const col = JG.find((x) => x.k === k);
          return `<div class="jg-ci"><label><input type="checkbox" data-ck="${k}"${c.hide.includes(k) ? "" : " checked"}><span>${esc(col.n())}${col.tip ? ` <i class="faint">${esc(col.tip())}</i>` : ""}</span></label>
            <button type="button" data-up="${k}" aria-label="${esc(t("Выше"))}"${i ? "" : " disabled"}>↑</button><button type="button" data-dn="${k}" aria-label="${esc(t("Ниже"))}"${i < c.order.length - 1 ? "" : " disabled"}>↓</button></div>`;
        }).join("")}</div><button type="button" class="link-btn" data-jgreset>${esc(t("Как было"))}</button>`;
      };
      pop.onchange = (e) => {
        const k = e.target.dataset.ck; if (!k) return;
        const c = jgCfg(); c.hide = e.target.checked ? c.hide.filter((x) => x !== k) : [...c.hide, k];
        if (c.order.length - c.hide.length < 1) { e.target.checked = true; return; }
        jgSave(c); drawList(); reopen();
      };
      pop.onclick = (e) => {
        const u = e.target.closest("[data-up],[data-dn]"), r = e.target.closest("[data-jgreset]");
        if (r) { try { localStorage.removeItem(jgKey()); } catch (_) {} drawList(); reopen(); return; }
        if (!u) return;
        const k = u.dataset.up || u.dataset.dn, c = jgCfg(), i = c.order.indexOf(k), j = i + (u.dataset.up ? -1 : 1);
        if (j < 0 || j >= c.order.length) return;
        [c.order[i], c.order[j]] = [c.order[j], c.order[i]]; jgSave(c); drawList(); reopen(u.dataset.up ? "up" : "dn", k);
      };
      // drawList() redraws the button: open the list again under the new one
      const reopen = (dir, k) => { const b = $("#cCols"); if (!b) return; jgColsMenu(b); if (dir) { const f = $(`#cPick [data-${dir}="${k}"]`); if (f && !f.disabled) f.focus(); } };
      draw();
    }
    const dCur = () => (data && data.desk && data.desk.currency) || (deskOf() || {}).currency || "UAH";
    const anyFlt = () => !!(fltC().length || flt.desks.length || flt.cos.length || flt.kinds.length || flt.whos.length || flt.items.length || flt.dir || flt.kind || flt.acc || flt.q || flt.cp || flt.head || flt.amin || flt.amax);
    // One desk is the journal scope, not a filter that should hide its waiting rows.
    const hasWaitFilter = () => !!(fltC().length || flt.desks.length > 1 || flt.cos.length || flt.kinds.length || flt.whos.length || flt.items.length || flt.dir || flt.kind || flt.acc || flt.q || flt.cp || flt.head || flt.amin || flt.amax);
    const kindName = (k) => k === "internal" ? t("Перемещения и банк") : CASH_KIND[k] || k;
    const CPT = { user: t("сотрудник"), point: t("точка"), name: t("из кассы") };
    // Every chosen filter shows as a small chip with ×; «+ Отбор» adds one.
    function chips() {
      const out = [];
      flt.desks.forEach((id) => out.push(["desks:" + id, t("Касса"), ((allDesks.find((x) => x.id === id) || {}).name) || "…"]));
      flt.whos.forEach((n) => out.push(["whos:" + n, t("Ответственный"), n]));
      flt.cos.forEach((id) => out.push(["cos:" + id, t("Организация"), id === "none" ? t("МК") : ((companies.find((c) => c.id === id) || {}).name || "…")]));
      if (flt.kind) out.push(["kind", t("Вид операции"), kindName(flt.kind)]);
      if (flt.acc) out.push(["acc", t("Учёт"), ACC_N[flt.acc] ? ACC_N[flt.acc]() : flt.acc]);
      flt.kinds.forEach((k) => out.push(["kinds:" + k, t("Вид операции"), kindName(k)]));
      flt.items.forEach((n) => out.push(["items:" + n, t("Статья"), n]));
      if (flt.cp) out.push(["cp", flt.cp.t === "point" ? t("Точка") : t("Контрагент"), flt.cp.name]);
      if (flt.head) out.push(["head", t("Головной"), flt.head.name]);
      if (flt.amin || flt.amax) out.push(["sum", t("Сумма"), [flt.amin ? t("от") + " " + money(flt.amin) : "", flt.amax ? t("до") + " " + money(flt.amax) : ""].filter(Boolean).join(" ")]);
      fltC().forEach((c) => { const f = fldOf(c.f); out.push(["c:" + c.f, f.n, jrf().text(c, f)]); });
      if (flt.sort.length && !isBook()) out.push(["sort", t("Порядок"), sortTxt()]);
      return out;
    }
    function dropFlt(k) {
      const m = k.match(/^(desks|whos|cos|kinds|items):(.*)$/);
      if (m) flt[m[1]] = flt[m[1]].filter((v) => v !== m[2]);
      else if (k.startsWith("c:")) flt.c = flt.c.filter((c) => c.f !== k.slice(2)); else if (k === "sort") flt.sort = [];
      else if (k === "sum") { flt.amin = ""; flt.amax = ""; } else flt[k] = k === "cp" || k === "head" ? null : "";
      drawFilters(); reload();
    }
    let pickOff = null;
    function closePick() { const p = $("#cPick"); if (p) p.remove(); if (pickOff) { document.removeEventListener("mousedown", pickOff, true); pickOff = null; } }
    function openPick(btn, step) {
      closePick();
      const pop = document.createElement("div"); pop.className = "fpick"; pop.id = "cPick";
      btn.parentElement.appendChild(pop);
      // у правого края окна список открывается влево, чтобы не уходил за край
      if (pop.getBoundingClientRect().right > innerWidth - 8) { pop.style.left = "auto"; pop.style.right = "0"; }
      pickOff = (e) => { if (!pop.contains(e.target) && !btn.contains(e.target)) closePick(); };
      document.addEventListener("mousedown", pickOff, true);
      pop.addEventListener("keydown", (e) => { if (e.key === "Escape") { closePick(); btn.focus(); } });
      const done = () => { const f = { company: "co", cp: "who" }[step] || step; flt.c = flt.c.filter((x) => x.f !== f); closePick(); drawFilters(); reload(); };
      const add = (k, v) => { if (!flt[k].includes(v)) flt[k] = [...flt[k], v]; done(); };
      // a short list to type into; get(q) gives [{v, name, sub}]
      const list = (title, get, pick) => {
        pop.innerHTML = `<div class="fpick-h"><button type="button" class="fpick-back" aria-label="${esc(t("Назад"))}">‹</button><span>${esc(title)}</span></div>
          <input class="input in-sm" id="cPickQ" placeholder="${esc(t("Найти"))}" autocomplete="off"><div class="fpick-list"></div>`;
        $(".fpick-back", pop).onclick = () => { closePick(); btn.focus(); };
        const q = $("#cPickQ", pop), box = $(".fpick-list", pop); let items = [], my = 0, tm;
        const draw = async () => {
          const n = ++my; let r = [];
          try { r = await get(q.value.trim()); } catch (e) { r = []; }
          if (n !== my || !pop.isConnected) return;
          items = r.slice(0, 60);
          box.innerHTML = items.map((i, k) => `<button type="button" data-i="${k}"><b>${esc(i.name)}</b>${i.sub ? `<i>${esc(i.sub)}</i>` : ""}</button>`).join("") || `<div class="fpick-none">${esc(t("Ничего не найдено"))}</div>`;
        };
        q.oninput = () => { clearTimeout(tm); tm = setTimeout(draw, 200); };
        q.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); const b = $("[data-i]", box); if (b) b.click(); } };
        box.onclick = (e) => { const b = e.target.closest("[data-i]"); if (b) pick(items[Number(b.dataset.i)]); };
        draw(); q.focus();
      };
      const local = (arr) => async (s) => { s = s.toLowerCase(); return arr.filter((i) => !s || (i.name + " " + (i.sub || "")).toLowerCase().includes(s)); };
      const who = (only) => async (s) => ((await Api.rpc("cash_who", { p: only ? { q: s, only } : { q: s } })) || [])
        .map((r) => ({ v: r, name: r.name, sub: CPT[r.t] ? CPT[r.t] + (r.sub ? " · " + r.sub : "") : r.sub || "" }));
      const kinds = [...CASH_KINDS.in, ...CASH_KINDS.out, ["from_desk", CASH_KIND.from_desk], ["to_desk", CASH_KIND.to_desk]];
      const STEP = {
        desk: () => list(t("Касса"), local(desks.map((d) => ({ v: d.id, name: d.name, sub: money(d.balance) + " " + cur(d.currency) + (d.active ? "" : " · " + t("закрыта")) }))),
          (i) => { if (isBook()) { flt.desks = [i.v]; done(); } else add("desks", i.v); }),
        company: () => list(t("Организация"), local([{ v: "none", name: t("МК") }, ...companies.map((c) => ({ v: c.id, name: c.name }))]), (i) => { add("cos", i.v); }),
        cp: () => list(t("Контрагент"), who(""), (i) => { flt.cp = { t: i.v.t, id: i.v.id, name: i.v.name }; done(); }),
        item: () => list(t("Статья"), async (s) => ((await Api.rpc("cash_item_names", { p: { q: s } })) || []).map((n) => ({ v: n, name: n })), (i) => { add("items", i.v); }),
        kind: () => list(t("Вид операции документа"), local([{ v: "internal", name: t("Перемещения и банк") }, ...kinds.map(([k, n]) => ({ v: k, name: n }))]), (i) => { add("kinds", i.v); })
      };
      if (STEP[step]) STEP[step]();
    }
    // the filters people use most, one tap each, on the same line as the period (as in 1С)
    const QUICK = [["company", t("Организация")], ["desk", t("Касса")], ["cp", t("Контрагент")], ["item", t("Статья")], ["kind", t("Вид")]];
    let fltOpen = false;
    function drawFilters() {
      closePick();
      const opt = (v, l, c) => `<option value="${esc(v)}"${String(c) === String(v) ? " selected" : ""}>${esc(l)}</option>`;
      const per = `<select class="sel-sm" id="cPer">${(isBook() ? BPER : PER).map(([k, n]) => opt(k, n, flt.period)).join("")}${opt("custom", t("Свои даты"), flt.period)}</select><span class="c-dates-wrap${flt.period === "custom" ? " is-custom" : ""}">${dateRange("cDates", flt.from, flt.to)}</span>`;
      const ch = chips();
      const simpleFilters = !isBook();
      const quick = (pairs) => pairs.filter(([k]) => k !== "desk" || desks.length > 1).map(([k, n]) => `<span class="fadd"><button type="button" class="fq-btn" data-fq="${k}" aria-haspopup="true">${esc(n)} ▾</button></span>`).join("");
      $("#cFlt").classList.toggle("cash-simple-filters", simpleFilters);
      if (simpleFilters) {
        const current = flt.desks.length === 1 ? flt.desks[0] : flt.desks.length ? "__multi" : "";
        const visibleChips = ch.filter(([k]) => !k.startsWith("desks:") || flt.desks.length !== 1);
        const extraCnt = visibleChips.length + (flt.dir ? 1 : 0) + (flt.q ? 1 : 0);
        if (flt.q) fltOpen = true;
        const openNow = fltOpen;
        $("#cFlt").innerHTML = `<div class="c-flt-main">
          <select class="sel-sm" id="cDeskSimple" aria-label="${esc(t("Касса"))}">${opt("", t("Все кассы"), current)}${flt.desks.length > 1 ? opt("__multi", t("Выбрано несколько касс"), current) : ""}${desks.map((d) => opt(d.id, d.name, current)).join("")}</select>
          ${per}
          <button type="button" class="btn-sm c-flt-btn${openNow ? " on" : ""}${extraCnt ? " has-n" : ""}" id="cFltToggle" aria-expanded="${openNow}">${esc(t("Фильтры"))}${extraCnt ? ` <b>${extraCnt}</b>` : ""}</button>
          <button type="button" class="link-btn ${anyFlt() || flt.sort.length || flt.period !== "today" ? "" : "hidden"}" id="cReset">${t("Сбросить")}</button>
        </div>
        ${visibleChips.length ? `<div class="c-flt-chips">${visibleChips.map(([k, l, v]) => `<span class="fchip" title="${esc(l + ": " + v)}"><i>${esc(l)}:</i><b>${esc(v)}</b><button type="button" data-drop="${k}" aria-label="${esc(t("Убрать отбор"))}">×</button></span>`).join("")}</div>` : ""}
        <div class="c-flt-more${openNow ? "" : " hidden"}" id="cFltMore">
          <input class="input in-sm au-q" id="cQ" type="search" placeholder="${esc(t("Поиск: №, кто, назначение"))}" autocomplete="off">
          <div class="seg seg-sm" id="cDir">${[["", t("Все")], ["in", t("Приход")], ["out", t("Расход")]].map(([k, n]) => `<button type="button" data-k="${k}" class="${flt.dir === k ? "on" : ""}">${n}</button>`).join("")}</div>
          ${quick(QUICK)}
          <button type="button" class="fadd-btn" id="cAdd" aria-haspopup="dialog">${esc(t("Отбор и сортировка"))}</button>
        </div>`;
        $("#cDeskSimple").onchange = (e) => { if (e.target.value === "__multi") return; flt.desks = e.target.value ? [e.target.value] : []; drawFilters(); reload(); };
        $("#cFltToggle").onclick = () => {
          fltOpen = !fltOpen;
          const m = $("#cFltMore"), b = $("#cFltToggle");
          if (m) m.classList.toggle("hidden", !fltOpen);
          if (b) { b.classList.toggle("on", fltOpen); b.setAttribute("aria-expanded", String(fltOpen)); }
          jgFit();
        };
      } else $("#cFlt").innerHTML = `${per}
        <div class="seg seg-sm" id="cDir">${[["", t("Все")], ["in", t("Приход")], ["out", t("Расход")]].map(([k, n]) => `<button type="button" data-k="${k}" class="${flt.dir === k ? "on" : ""}">${n}</button>`).join("")}</div>
        <input class="input in-sm au-q" id="cQ" type="search" placeholder="${esc(t("Поиск: №, кто, назначение"))}" autocomplete="off">
        ${QUICK.filter(([k]) => k !== "desk" || desks.length > 1).map(([k, n]) => `<span class="fadd"><button type="button" class="fq-btn" data-fq="${k}" aria-haspopup="true">${esc(n)} ▾</button></span>`).join("")}
        <button type="button" class="fadd-btn" id="cAdd" aria-haspopup="dialog">${isBook() ? t("Отбор") : t("Отбор и сортировка")}</button>
        ${ch.map(([k, l, v]) => `<span class="fchip" title="${esc(l + ": " + v)}"><i>${esc(l)}:</i><b>${esc(v)}</b><button type="button" data-drop="${k}" aria-label="${esc(t("Убрать отбор"))}">×</button></span>`).join("")}
        <button type="button" class="link-btn ${anyFlt() || flt.sort.length || flt.period !== "today" ? "" : "hidden"}" id="cReset">${t("Сбросить")}</button>`;
      $("#cDir").onclick = (e) => { const b = e.target.closest("[data-k]"); if (!b) return; flt.dir = b.dataset.k; drawFilters(); reload(); };
      $("#cAdd").onclick = () => openFlt();
      document.querySelectorAll("#cFlt [data-fq]").forEach((b) => { b.onclick = (e) => { if ($("#cPick")) closePick(); else openPick(e.currentTarget, b.dataset.fq); }; });
      $("#cFlt").onclick = (e) => { const b = e.target.closest("[data-drop]"); if (b) dropFlt(b.dataset.drop); };
      const q = $("#cQ"); q.value = flt.q; let qt;
      q.oninput = () => { clearTimeout(qt); qt = setTimeout(() => { const v = q.value.trim(); if (v !== flt.q) { flt.q = v; $("#cReset").classList.remove("hidden"); reload(); } }, 350); };
      $("#cReset").onclick = reset;
      $("#cPer").onchange = (e) => { flt.def = false; setPer(e.target.value); drawFilters(); reload(); };
      $$("#cDates input[data-dr]").forEach((e) => adonaiDate.field(e, { short: 1, empty: 1 }));
      wireRange("cDates", (k, v) => { flt[k] = v; flt.def = false; flt.period = "custom"; $("#cPer").value = "custom"; const r = $("#cReset"); if (r) r.classList.remove("hidden"); reload(); });
    }
    function reset() {
      dropAll(); flt.sort = []; flt.def = true; setPer("today");
      drawFilters(); reload();
    }

    // Две вкладки во всю ширину (Оля, 30.12.2026 — Вариант А): «Журнал» и «Таблица дня»
    let cashTab = "journal";
    function setCashTab(tab) {
      cashTab = tab === "grid" ? "grid" : "journal";
      const jPane = $("#cTabPaneJournal"), gPane = $("#cDayPanel");
      $$("#cTabs [data-ctab]").forEach((b) => {
        const on = b.dataset.ctab === cashTab;
        b.classList.toggle("on", on);
        b.setAttribute("aria-selected", String(on));
      });
      if (gPane) {
        if (cashTab === "grid") {
          gPane.classList.remove("cash-tab-hidden");
          gPane.open = true;
          if (jPane) jPane.classList.add("cash-tab-hidden");
        } else {
          gPane.classList.add("cash-tab-hidden");
          gPane.open = false;
          if (jPane) jPane.classList.remove("cash-tab-hidden");
          jgFit();
        }
      } else if (jPane) {
        jPane.classList.remove("cash-tab-hidden");
        jgFit();
      }
    }

    // «На весь экран», как развернуть окно в один-эс: меню слева прячется, журнал занимает всё окно; выбор запоминается
    let jgFitOn = false;
    const JG_MAX = "adonai.jg.max";
    const jgMaxOn = () => { try { return localStorage.getItem(JG_MAX) === "1"; } catch (_) { return false; } };
    const jgMaxBtn = () => `<button type="button" class="btn jb jg-maxbtn" id="cMax" aria-pressed="${jgMaxOn()}" title="${esc(jgMaxOn() ? t("Обычный вид: показать меню слева") : t("На весь экран: спрятать меню слева"))}">${jgMaxOn() ? ic('<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>') : ic('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>')}<span>${esc(jgMaxOn() ? t("Обычный вид") : t("На весь экран"))}</span></button>`;
    function jgMaxWire() {
      document.body.classList.toggle("jg-max", jgMaxOn());
      const b = $("#cMax"); if (!b) return;
      b.onclick = () => {
        try { if (jgMaxOn()) localStorage.removeItem(JG_MAX); else localStorage.setItem(JG_MAX, "1"); } catch (_) {}
        b.outerHTML = jgMaxBtn(); jgMaxWire(); jgFit();
      };
    }
    async function render(main) {
      const sub = subPath();
      if (sub) { flt.desks = [sub]; location.replace("#/cash"); return; }  // old links to one desk: the same journal, filtered
      main.adFresh = { dirty: () => false };   // черновики кассы живут в памяти страницы и строки на сервере: при обновлении на месте не пропадают
      const go = window.donaiGo && donaiGo("cash"); if (go && go.from) { flt.def = false; setPer("custom"); flt.from = go.from; flt.to = go.to; }
      syncDesk();
      const ld = linkDay(); if (ld) { flt.def = false; flt.period = "custom"; flt.from = flt.to = ld; }
      const c = can(), hasGrid = !!(grid() && c);
      if (hasGrid && grid().dirty()) cashTab = "grid";
      else if (!hasGrid) cashTab = "journal";
      main.innerHTML = `
        <div class="page-head fade-in cash-head cash-head-compact">
          <div class="cash-head-l"><h1 class="page-title" id="cTitle">${t("Касса")}</h1><div class="page-sub" id="cSub"></div></div>
          <div class="cash-acts">${c ? `<button class="btn jb jb-in" id="cAddIn"><b>+</b>${t("Приход")}</button><button class="btn jb jb-out" id="cAddOut"><b>−</b>${t("Расход")}</button><button class="btn jb jb-wide jb-close" id="cCount" title="${esc(t("Закрыть кассу и внести факт по купюрам"))}">${I.cash}<span>${t("Закрыть кассу")}</span></button>` : ""}<a class="btn jb jb-wide" href="#/cashbook" aria-pressed="false" title="${esc(t("Собрать эти документы в кассовую книгу"))}">${I.clipboard}${t("Кассовая книга")}</a>${jgMaxBtn()}</div>
        </div>
        <div id="cPend"></div>
        <div id="cBank"></div>
        <div class="r-flt fade-in" id="cFlt"></div>
        <div id="cGuard"></div>
        <div class="c-bal" id="cBal"></div>
        ${!isBook() ? '<div id="cMkCard" hidden></div>' : ""}
        ${hasGrid ? `<div class="cash-tabs" id="cTabs" role="tablist">
          <button type="button" role="tab" class="cash-tab${cashTab === "journal" ? " on" : ""}" id="cTabJournal" data-ctab="journal" aria-selected="${cashTab === "journal"}">${esc(t("Журнал документов"))}</button>
          <button type="button" role="tab" class="cash-tab${cashTab === "grid" ? " on" : ""}" id="cTabGrid" data-ctab="grid" aria-selected="${cashTab === "grid"}">${esc(t("Таблица дня"))}</button>
        </div>` : ""}
        ${hasGrid ? `<details class="cash-day-disclosure cash-tab-pane${cashTab === "grid" ? "" : " cash-tab-hidden"}" id="cDayPanel"${cashTab === "grid" ? " open" : ""}><summary>${esc(t("Таблица дня"))} · ${esc(t("Приход"))} / ${esc(t("Расход"))}</summary>${grid().html()}</details>` : ""}
        <div id="cTabPaneJournal" class="${hasGrid && cashTab === "grid" ? "cash-tab-hidden" : ""}">
          ${fast() ? fast().bar() : ""}
          <div id="cList"><div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div><div class="sk sk-line"></div></div></div>
        </div>`;
      const cardRow = main.querySelector("#cMkCard"); if (cardRow && window.mountCardCashSummary && accView("cash.journal") && accView("bank.journal")) window.mountCardCashSummary(cardRow, Api, L.lang, money);
      const ai = $("#cAddIn"); if (ai) ai.onclick = () => openForm(null, "in");
      const ao = $("#cAddOut"); if (ao) ao.onclick = () => openForm(null, "out");
      const cc = $("#cCount"); if (cc) cc.onclick = () => openCount();
      const tabs = $("#cTabs");
      if (tabs) tabs.onclick = (e) => { const b = e.target.closest("[data-ctab]"); if (b) setCashTab(b.dataset.ctab); };
      $("#cList").onclick = (e) => {
        const k = e.target.closest("[data-chk]"); if (k) { e.preventDefault(); e.stopPropagation(); markChecked(Number(k.dataset.chk)); return; }
      };
      cellMenu($("#cList"), "tr[data-op], tr[data-dr]", rowMenu);
      jgMaxWire();
      const dayPanel = $("#cDayPanel");
      if (dayPanel) dayPanel.addEventListener("toggle", () => {
        if (dayPanel.open) dayPanel.classList.remove("cash-tab-hidden");
        jgFit();
      });
      if (!jgFitOn) { jgFitOn = true; addEventListener("resize", () => jgFit()); }
      // журнал кассы, как и кассовая книга, открывается за сегодня (Оля, 28.12.2026: «период по умолчанию «сегодня»»); выбранный человеком период не трогаем
      if (flt.def) setPer("today");
      try { await (ready = Promise.all([loadDesks(), loadPoints(), loadItems()])); } catch (e) { desks = []; toast(errText(e)); }
      flt.desks = flt.desks.filter((id) => allDesks.some((x) => x.id === id)); syncDesk();
      if (!$("#cFlt")) return;
      drawFilters();
      if (grid()) grid().mount();
      await Promise.all([fast() ? fast().load() : null, loadHist()]);
      await reload();
      // строку отборов дорисовать, но не из-под руки: человек уже открыл список или набирает в поиске
      if (!$("#cPick") && $("#cFlt") && !$("#cFlt").contains(document.activeElement)) drawFilters();
    }
    // удалили или поправили ордер — черновики дня узнают об этом сами; после собственного «Провести» они уже свежие
    async function refresh(from) { const g = from !== "grid" && grid(); if (g) g.load(); try { await loadDesks(); } catch (_) { /* keep the old list */ } await reload(); }

    // A document from 1С: its number there, the contract, the item and which invoices it paid (as in 1С «Расшифровка платежа»)
    const ONEC_DOC = { "Документ.РеализацияТоваровУслуг": t("Реализация"), "Документ.ПоступлениеТоваровУслуг": t("Поступление"), "Документ.ПоступлениеТоваровУслугВНТТ": t("Поступление в НТТ"), "Документ.ВозвратТоваровПоставщикуИзНТТ": t("Возврат поставщику из НТТ"), "Документ.ВозвратТоваровОтПокупателя": t("Возврат от покупателя"),
      "Документ.ВозвратТоваровПоставщику": t("Возврат поставщику"), "Документ.КорректировкаДолга": t("Корректировка долга"), "Документ.СчетНаОплатуПокупателю": t("Счёт"), "Документ.ЗаказПокупателя": t("Заказ покупателя"), "Документ.ЗаказПоставщику": t("Заказ поставщику") };
    function onecBox(o, c) {
      if (!o.onec_no) return "";
      const kv = (k, v) => v ? `<dl class="kv"><dt>${esc(k)}</dt><dd><span>${esc(v)}</span></dd></dl>` : "";
      const pays = (o.pays || []).map((x) => {
        const kind = x.kind ? ONEC_DOC[x.kind] || String(x.kind).replace("Документ.", "") : "";
        const doc = x.no ? `${kind} № ${x.no}${x.at ? " " + t("от") + " " + fmtD(String(x.at).slice(0, 10)) : ""}` : kind ? `${kind} · ${t("ещё не перенесена из один-эс")}` : t("без документа");
        // строка открывает сам документ (реализацию, поступление, возврат), как в один-эс
        const rk = x.no && window.adonaiReceipts && window.adonaiReceipts.DOC_KIND ? window.adonaiReceipts.DOC_KIND[x.kind] : null;
        const body = `<span>${rk ? `<u>${esc(doc)}</u>` : esc(doc)}${x.item ? `<i>${esc(x.item)}</i>` : ""}</span><b class="num">${money(x.sum)} ${esc(c)}</b>`;
        return rk ? `<button type="button" class="op-pay op-go" data-rcno="${esc(x.no)}" data-rck="${rk}" data-rcat="${esc(x.at ? String(x.at).slice(0, 10) : "")}" title="${esc(t("Открыть документ"))}">${body}</button>` : `<div class="op-pay">${body}</div>`;
      }).join("");
      return `<div class="d-section">${esc(t("Из один-эс"))}</div>
        ${kv(t("Номер в один-эс"), o.onec_no)}
        ${kv(t("Договор"), o.contract ? [o.contract.code, o.contract.name].filter(Boolean).join(" · ") : "")}
        ${kv(t("Статья"), o.item_name)}
        ${kv(t("Подразделение"), o.onec_dept)}
        ${o.onec_who && o.onec_who !== o.counterparty ? kv(o.direction === "in" ? t("Принято от") : t("Выдать"), o.onec_who) : ""}
        ${pays ? `<div class="op-pays"><div class="op-pays-h">${esc(t("Расшифровка платежа"))}</div>${pays}</div>` : ""}`;
    }

    // «Что меняли» в ордере: кто, когда, было и стало (из журнала регистрации)
    const HF = { op_at: t("Дата"), amount: t("Сумма"), kind: t("Вид операции"), desk_id: t("Касса"), counterparty_id: t("Контрагент"), counterparty_name: t("Контрагент"), company_id: t("Организация"), contract_1c: t("Договор"), item_1c: t("Статья"), shop_1c: t("Магазин"), purpose: t("Назначение"), comment: t("Комментарий"), item_id: t("Статья"), dept_1c: t("Подразделение"), acc: t("Учёт"), bills: t("Купюры") };
    async function drawHist(o) {
      let L = []; try { L = (await Api.rpc("cash_cell", { p: { action: "history", id: o.id } })) || []; } catch (_) { return; }
      const b = $("#opHist"); if (!b || !L.length) return;
      const v = (f, x) => x === null || x === undefined || x === "" ? "—" : f === "op_at" ? stamp(x) : f === "amount" ? money(x) : f === "kind" ? CASH_KIND[x] || x : f === "company_id" && x === "none" ? t("МК") : f === "acc" ? (ACC_N[x] ? ACC_N[x]() : x) : x;
      b.innerHTML = `<div class="d-section">${esc(t("Что меняли"))}</div>` + L.map((h) => `<div class="op-h"><span>${esc(stamp(h.at))}, ${esc(h.by || "—")}</span>${h.ch.map((c) => `<p><i>${esc(HF[c.f] || c.f)}:</i> ${c.hid ? esc(t("закрыто правами")) : c.f === "bills" ? esc(t("изменены")) : `<s>${esc(v(c.f, c.a))}</s> → <b>${esc(v(c.f, c.b))}</b>`}</p>`).join("")}</div>`).join("");
    }

    /* ---------- one entry ---------- */
    function openOp(id) {
      const o = ((data && data.rows) || []).find((x) => x.id === id); if (!o) return;
      const inc = o.direction === "in", od = deskOf(o.desk_id) || data.desk || {}, c = cur(od.currency || "UAH");
      const kv = (k, v) => v ? `<dl class="kv"><dt>${esc(k)}</dt><dd><span>${esc(v)}</span></dd></dl>` : "";
      // «провалиться» из ордера в карточку контрагента и кассы, как в один-эс
      const kvGo = (k, v, go, area) => v && accView(area) ? `<dl class="kv"><dt>${esc(k)}</dt><dd><button type="button" class="link-btn kv-go" data-kvgo="${esc(go)}" title="${esc(t("Открыть карточку"))}">${esc(v)}</button></dd></dl>` : kv(k, v);
      const ok = can() && !o.cancelled_at;
      const move = ["to_desk", "from_desk"].includes(o.kind);
      const diff = handedDiff(o);
      openDrawer(`
        <div class="d-hero">
          <div class="op-ava ${inc ? "in" : "out"}">${inc ? "+" : "−"}</div>
          <div class="d-amount num ${inc ? "in" : ""}${o.cancelled_at ? " cj-x-sum" : ""}">${inc ? "+" : "−"}${money(o.amount)} ${esc(c)}</div>
          <div class="d-sub"><b class="doc-no">${esc(noOf(o))}</b> · ${esc(CASH_KIND[o.kind] || (inc ? t("Приход") : t("Расход")))} · ${esc(stamp(o.op_at))}</div>
          ${o.purpose ? `<div class="d-purpose">${esc(o.purpose)}</div>` : ""}
        </div>
        ${kv(t("Комментарий"), o.comment)}<div id="opNote">${notes().box(o)}</div>
        ${o.cancelled_at ? `<div class="cj-cbox">${esc(t("Удалена {at}, {who}", { at: stamp(o.cancelled_at), who: o.cancelled_by_name || "—" }))}${o.cancel_reason ? ": " + esc(o.cancel_reason) : ""}</div>` : ""}
        ${diff ? `<div class="cj-cbox">${esc(t("Точки сдали {a}, в ордере {b}. Расхождение {d}.", { a: money(o.handed) + " " + c, b: money(o.amount) + " " + c, d: (Number(o.amount) > Number(o.handed) ? "+" : "−") + money(Math.abs(Number(o.amount) - Number(o.handed))) + " " + c }))}</div>` : ""}
        ${kvGo(t("Касса"), o.desk_name || od.name, "desk:" + o.desk_id, "ref.desks")}
        ${move ? kv(inc ? t("Из кассы") : t("В кассу"), (o.peer_desk || "") + (o.peer_doc_no ? " · " + docNo(inc ? "cash_out" : "cash_in", o.peer_doc_no) : "")) : o.counterparty_id ? kvGo(inc ? t("От кого") : t("Кому"), o.counterparty, "cp:" + o.counterparty_id, "ref.cps") : kv(inc ? t("От кого") : t("Кому"), o.counterparty)}
        ${kv(t("Код ЕДРПОУ / ИНН"), o.counterparty_code)}
        ${o.cp_del ? `<div class="cj-cbox cj-del">${esc(t("Контрагент этого документа помечен на удаление в один-эс."))}</div>` : ""}
        ${o.kind === "retail" && Number(o.handed_n) ? kv(t("Сдано точками"), money(o.handed) + " " + c + " · " + o.handed_n + " " + pl("сдача|сдачи|сдач", Number(o.handed_n))) : ""}
        ${o.internal ? kv(t("Оборот"), t("не считается: это перемещение денег")) : kv(t("Организация"), o.company || t("МК"))}
        ${o.cancelled_at ? "" : kv(t("Остаток после"), money(o.balance_after) + " " + c)}
        ${["from_bank", "to_bank"].includes(o.kind) ? kv(t("Организация"), o.company || "") : ""}
        ${o.bank_account ? `<dl class="kv"><dt>${esc(t("Счёт"))}</dt><dd><span>${accLink(o.bank_account)}</span></dd></dl>` : ""}
        ${o.bank_tx_id ? kv(t("Выписка"), t("строка банка {no}", { no: o.bank_doc || "" })) : ["from_bank", "to_bank"].includes(o.kind) && !o.cancelled_at ? kv(t("Выписка"), t("в выписке такой строки пока нет")) : ""}
        ${kv(t("Заявка"), o.spend_request_id ? docNo("spend", o.spend_request_id) : "")}
        ${o.onec_no ? "" : kv(t("Статья"), o.item_name) + kv(t("Подразделение"), o.onec_dept)}${kv(t("Проект"), o.project)}
        ${wx() ? wx().box(o) : ""}${onecBox(o, c)}<div id="opSplit"></div>${x1c().box(o)}
        ${o.kind === "accountable" ? `<div id="opAdvBox"><div class="adv-box"><div class="adv-h"><b>${esc(t("Авансовый отчёт"))}</b></div><div class="sk sk-line"></div></div></div>` : ""}
        ${o.auto ? autoBox(o) : ""}
        ${kv(t("Внесено"), stamp(o.entered_at) + (o.entered_by_name ? ", " + o.entered_by_name : ""))}
        ${o.own ? `<div class="op-hist" id="opOwn"><div class="d-section">${esc(t("В один-эс стоит другое"))}</div>${["who", "co", "purpose"].filter((k) => k in o.own).map((k) => `<div class="op-h op-own"><p><i>${esc({ who: t("Контрагент"), co: t("Организация"), purpose: t("Назначение") }[k])}:</i> <b>${esc(ownTxt(o, k))}</b></p>${ok && o.own[k] !== false ? `<button type="button" class="btn btn-sm" data-own="${k}">${esc(t("Вернуть как в один-эс"))}</button>` : ""}</div>`).join("")}</div>` : ""}
        ${o.edited_at ? `<div id="opHist" class="op-hist"><b>${esc(editedTxt(o))}</b></div>` : ""}
        <div id="opGl"></div>
        ${o.cancelled_at ? "" : `<div class="sig-box" id="opSigns">${signSlots(o, null)}</div><div class="ph-box" id="opPhotos"></div>`}
        ${ok ? `<div class="d-actions d-acts"><button class="btn" id="opPrint">${t("Печать")}</button>${copyable(o) ? `<button class="btn" id="opCopy" title="${esc(t("Новый ордер с теми же данными, дата сегодня"))}">${t("Копировать")}</button>` : ""}${o.spend_request_id || o.onec_no ? "" : `<button class="btn btn-danger" id="opCancel">${fromBank(o) ? t("Убрать из кассы") : t("Удалить")}</button>`}</div>`
          : copyable(o) ? `<div class="d-actions"><button class="btn" id="opCopy">${t("Копировать")}</button></div>` : ""}`);
      $$("[data-rcno]", $("#drawerBody")).forEach((b) => b.onclick = () => window.adonaiReceipts && window.adonaiReceipts.openDoc(rcCtx(), b.dataset.rck, null, { push: true, no: b.dataset.rcno, at: b.dataset.rcat || null }));
      $$("[data-kvgo]", $("#drawerBody")).forEach((b) => b.onclick = () => { const [w, v] = b.dataset.kvgo.split(/:(.*)/); if (w === "cp") Cps.peek(Number(v)); else peekDesk(v); });
      askRec("cash", askCash(o));
      if (o.onec_no && !notes().of(o)) notes().load([o.id]).then(() => { const e = $("#opNote"); if (e && e.isConnected) e.innerHTML = notes().box(o); });
      const cpb = $("#opCopy"); if (cpb) cpb.onclick = () => copyOp(o);
      const ab = $("#opAdv"); if (ab) ab.onclick = () => openAdvance(o);
      if (o.edited_at) drawHist(o);
      document.querySelectorAll("#opOwn [data-own]").forEach((b) => { b.onclick = async () => {
        if ((o.signs || []).length && !confirm(t("Ордер {no} подписан. После изменения подпись снимется. Изменить?", { no: noOf(o) }))) return;
        b.disabled = true;
        try { await Api.rpc("cash_cell", { p: { action: "reset", id: o.id, field: b.dataset.own } }); toast(t("Снова как в один-эс")); await refresh(); openOp(o.id); } catch (e) { b.disabled = false; toast(errText(e)); }
      }; });
      if (!move) glBlock($("#opGl"), { op: o.id }, ok, () => { refresh(); });
      if (o.auto) wireAuto(o);
      if (wx()) wx().wireBox(o);
      x1c().wire($("#drawerBody")); if (o.kind === "buyer" && !o.onec_no) csp().box($("#opSplit"), o.id);
      if (!o.cancelled_at) { wireSigns(o); wirePhotos(o); }
      const pr = $("#opPrint"); if (pr) pr.onclick = async () => { let sg = []; try { sg = (await Api.rpc("cash_op_signs", { p: { ops: [o.id] } })) || []; } catch (_) { /* print without them */ } printDocs(orderHtml(o, sg)); };
      if (o.kind === "accountable") loadAdv1c(o, c);   // у ордера с сайта тоже: его могли закрыть авансовым отчётом сайта
      const cn = $("#opCancel");
      if (cn) cn.onclick = () => cancelOp(o, cn);
    }
    // записанный ордер не меняют, а удаляют: строка остаётся зачёркнутой, видно кто и когда (Оля, 27.12.2026)
    async function cancelOp(o, btn) {
      if (!confirm(["to_desk", "from_desk"].includes(o.kind) ? t("Удалить перемещение? Оба ордера останутся в журналах зачёркнутыми.") : t("Удалить {no}? Строка останется в журнале зачёркнутой.", { no: noOf(o) }))) return;
      if (btn) btn.disabled = true;
      try { await Api.rpc("cash_op_cancel", { p_id: o.id, p_reason: "" }); if (btn) closeDrawer(); toast(t("Строка удалена")); await refresh(); }
      catch (e) { if (btn) btn.disabled = false; toast(errText(e)); }
    }

    /* ---------- auto ПКО from the bank: checked by the cashier, moved to another desk ---------- */
    async function markChecked(id, undo) {
      try { await Api.rpc("cash_op_check", { p: undo ? { id, undo: true } : { id } }); toast(undo ? t("Отметка снята") : t("Отмечено: проверено")); await refresh(); }
      catch (e) { toast(errText(e)); }
    }
    function autoBox(o) {
      const others = allDesks.filter((x) => x.active && x.id !== o.desk_id && x.currency === ((deskOf(o.desk_id) || {}).currency || x.currency));
      const ok = can() && !o.cancelled_at;
      return `<div class="auto-box"><div class="auto-h"><b>${esc(t("Из банка, автоматически"))}</b><span>${esc(t("Автор: Система"))}</span></div>
        <div class="auto-sub">${esc([o.company, o.bank_card ? t("карта {c}", { c: o.bank_card }) : o.bank_account ? t("счёт …{a}", { a: String(o.bank_account).slice(-4) }) : ""].filter(Boolean).join(" · "))}</div>
        <div class="auto-st">${o.checked_at ? `<span class="flag idle">${esc(t("Проверено {at}, {who}", { at: stamp(o.checked_at), who: o.checked_by_name || "—" }))}</span>${ok ? ` <button type="button" class="link-btn" id="auUndo">${esc(t("Снять отметку"))}</button>` : ""}`
          : `<span class="flag wait">${esc(t("Не проверено"))}</span>${ok ? ` <button type="button" class="btn btn-sm btn-primary" id="auChk">${esc(t("Проверено"))}</button>` : ""}`}</div>
        ${ok && others.length ? `<div class="auto-mv"><select class="select input input-sm" id="auDesk"><option value="">${esc(t("Перенести в другую кассу"))}</option>${others.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("")}</select><div id="auAsk"></div></div>` : ""}</div>`;
    }
    function wireAuto(o) {
      const ck = $("#auChk"); if (ck) ck.onclick = async () => { ck.disabled = true; await markChecked(o.id); closeDrawer(); };
      const un = $("#auUndo"); if (un) un.onclick = async () => { await markChecked(o.id, true); closeDrawer(); };
      const sel = $("#auDesk"); if (!sel) return;
      sel.onchange = () => {
        const d = allDesks.find((x) => x.id === sel.value), ask = $("#auAsk");
        if (!d) { ask.innerHTML = ""; return; }
        const by = o.bank_card ? t("по карте {c}", { c: o.bank_card }) : t("по счёту …{a}", { a: String(o.bank_account || "").slice(-4) });
        ask.innerHTML = `<div class="auto-ask">${esc(t("Запомнить: снятия {co} {by} дальше приходовать в кассу {d}?", { co: o.company || t("МК"), by, d: d.name }))}</div>
          <div class="d-actions"><button type="button" class="btn btn-primary btn-sm" data-mv="1">${esc(t("Да, запомнить"))}</button><button type="button" class="btn btn-sm" data-mv="0">${esc(t("Нет, только этот раз"))}</button></div>`;
        ask.onclick = async (e) => {
          const b = e.target.closest("[data-mv]"); if (!b) return;
          $$("[data-mv]", ask).forEach((x) => { x.disabled = true; });
          try {
            await Api.rpc("cash_auto_move", { p: { id: o.id, desk: d.id, remember: b.dataset.mv === "1" } });
            closeDrawer(); toast(b.dataset.mv === "1" ? t("Перенесено в кассу {d}. Следующие снятия пойдут туда же.", { d: d.name }) : t("Перенесено в кассу {d}", { d: d.name }));
            await refresh();
          } catch (ex) { $$("[data-mv]", ask).forEach((x) => { x.disabled = false; }); toast(errText(ex)); }
        };
      };
    }

    /* ---------- signatures: with a finger on the phone or with the mouse ---------- */
    const SIGN_ROLE = (o) => ({ party: o.direction === "in" ? t("Сдал деньги") : t("Получил деньги"), cashier: t("Кассир") });
    function signSlots(o, imgs) {
      const signs = o.signs || [], names = SIGN_ROLE(o), ok = can() && !o.cancelled_at;
      const one = (role) => {
        const s0 = signs.find((x) => x.role === role), im = imgs && imgs.find((x) => x.role === role);
        return `<div class="sig-slot"><div class="sig-l">${esc(names[role])}</div>
          ${s0 ? `<div class="sig-img">${im ? `<img src="${esc(im.image)}" alt="${esc(t("Подпись"))}">` : `<span class="faint">…</span>`}</div><div class="sig-m">${esc(stamp(s0.at) + (s0.by ? ", " + s0.by : ""))}</div>`
            : `<div class="sig-none">${esc(t("Без подписи"))}</div>`}
          ${ok ? `<button type="button" class="link-btn" data-sign="${role}">${esc(s0 ? t("Подписать заново") : t("Подписать"))}</button>` : ""}</div>`;
      };
      return `<div class="sig-h">${esc(t("Подписи"))}</div><div class="sig-row">${one("party")}${one("cashier")}</div>`;
    }
    async function wireSigns(o) {
      const box = $("#opSigns"); if (!box) return;
      const draw = (imgs) => { if (box.isConnected) box.innerHTML = signSlots(o, imgs); };
      let imgs = null;
      if ((o.signs || []).length) { try { imgs = (await Api.rpc("cash_op_signs", { p: { ops: [o.id] } })) || []; } catch (_) { imgs = []; } draw(imgs); }
      box.onclick = async (e) => {
        const b = e.target.closest("[data-sign]"); if (!b) return;
        const role = b.dataset.sign;
        const img = await signPad(SIGN_ROLE(o)[role] + " · " + noOf(o));
        if (!img) return;
        try {
          const r = await Api.rpc("cash_op_sign", { p: { op: o.id, role, image: img } });
          o.signs = [...(o.signs || []).filter((x) => x.role !== role), { role, at: r.at, by: r.by }];
          imgs = [...(imgs || []).filter((x) => x.role !== role), { role, image: img }];
          draw(imgs); toast(t("Подпись сохранена"));
          const row = ((data && data.rows) || []).find((x) => x.id === o.id); if (row) row.signs = o.signs;
          drawList();
        } catch (ex) { toast(errText(ex)); }
      };
    }
    // a white pad over the page; resolves to a PNG (data URL) or null
    function signPad(title) {
      return new Promise((done) => {
        const w = Math.min(560, window.innerWidth - 32), h = Math.round(Math.min(220, w * 0.42));
        const ov = document.createElement("div"); ov.className = "sig-pad";
        ov.innerHTML = `<div class="sig-card" role="dialog" aria-label="${esc(title)}"><div class="sig-t">${esc(title)}</div>
          <canvas width="${w}" height="${h}"></canvas><div class="sig-hint">${esc(t("Распишитесь пальцем или мышкой"))}</div>
          <div class="d-actions"><button type="button" class="btn btn-primary" data-k="ok">${esc(t("Сохранить"))}</button><button type="button" class="btn" data-k="clear">${esc(t("Очистить"))}</button><button type="button" class="btn" data-k="no">${esc(t("Отмена"))}</button></div></div>`;
        document.body.appendChild(ov);
        const cv = $("canvas", ov), g = cv.getContext && cv.getContext("2d");
        let drawn = false, last = null;
        if (g) { g.lineWidth = 2.4; g.lineCap = "round"; g.lineJoin = "round"; g.strokeStyle = "#111"; }
        const pt = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * (cv.width / (r.width || cv.width)), (e.clientY - r.top) * (cv.height / (r.height || cv.height))]; };
        cv.style.touchAction = "none";
        cv.addEventListener("pointerdown", (e) => { last = pt(e); try { cv.setPointerCapture(e.pointerId); } catch (_) { /* old browser */ } if (g) { g.beginPath(); g.arc(last[0], last[1], 1.1, 0, 7); g.fill(); } drawn = true; });
        cv.addEventListener("pointermove", (e) => { if (!last || !g) return; const p = pt(e); g.beginPath(); g.moveTo(last[0], last[1]); g.lineTo(p[0], p[1]); g.stroke(); last = p; drawn = true; });
        const up = () => { last = null; };
        cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up); cv.addEventListener("pointerleave", up);
        const close = (v) => { ov.remove(); done(v); };
        ov.addEventListener("click", (e) => {
          const b = e.target.closest("[data-k]"); if (!b) return;
          if (b.dataset.k === "clear") { if (g) g.clearRect(0, 0, cv.width, cv.height); drawn = false; return; }
          if (b.dataset.k === "no") { close(null); return; }
          if (!drawn) { toast(t("Сначала распишитесь")); return; }
          close(cv.toDataURL("image/png"));
        });
      });
    }

    /* ---------- photos of an order (Оля, Dec 14): made small in the browser, up to 5 per order ---------- */
    function jpegData(file, side, q) {
      // read as data: (the page's rules allow data: pictures, not blob:)
      return new Promise((done, fail) => {
        const fr = new FileReader();
        fr.onerror = () => fail(new Error("img"));
        fr.onload = () => {
          const img = new Image();
          img.onload = () => {
            const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
            const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
            const g = c.getContext("2d");
            if (!g) { fail(new Error("canvas")); return; }
            g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
            done(c.toDataURL("image/jpeg", q));
          };
          img.onerror = () => fail(new Error("img"));
          img.src = fr.result;
        };
        fr.readAsDataURL(file);
      });
    }
    async function smallPhoto(file) {
      // about 100–200 KB: long side 1280 px; if still big, smaller again
      let d = await jpegData(file, 1280, 0.7);
      if (d.length > 650000) d = await jpegData(file, 960, 0.6);
      return d;
    }
    function showPhoto(src) {
      const ov = document.createElement("div"); ov.className = "sig-pad ph-view";
      ov.innerHTML = `<img src="${esc(src)}" alt="${esc(t("Фото"))}"><button type="button" class="icon-btn ph-x" aria-label="${esc(t("Закрыть"))}">${I.x}</button>`;
      ov.onclick = () => ov.remove();
      document.body.appendChild(ov);
    }
    async function wirePhotos(o) {
      const box = $("#opPhotos"); if (!box) return;
      const ok = can() && !o.cancelled_at;
      let list = [], busy = false;
      const draw = () => {
        if (!box.isConnected) return;
        if (!list.length && !ok) { box.innerHTML = ""; return; }
        box.innerHTML = `<div class="sig-h">${esc(t("Фото"))}</div><div class="ph-row">${list.map((f, i) => `<span class="ph-th"><img src="${esc(f.image)}" alt="" data-pv="${i}" title="${esc(stamp(f.at) + (f.by ? ", " + f.by : ""))}">${ok ? `<button type="button" class="ph-del" data-pd="${i}" aria-label="${esc(t("Удалить фото"))}" title="${esc(t("Удалить фото"))}">${I.x}</button>` : ""}</span>`).join("")}
          ${ok && list.length < 5 ? `<span class="ph-add"><button type="button" class="btn btn-sm" data-pa="shot"${busy ? " disabled" : ""}>${I.camera}${esc(t("Сфотографировать"))}</button><button type="button" class="btn btn-sm" data-pa="file"${busy ? " disabled" : ""}>${I.clip}${esc(t("Выбрать файл"))}</button></span>` : ""}</div>`;
      };
      draw();
      try { list = (await Api.rpc("cash_op_photos", { p: { ops: [o.id] } })) || []; } catch (_) { list = []; }
      draw();
      box.onclick = async (e) => {
        const v = e.target.closest("[data-pv]"); if (v) { const f = list[Number(v.dataset.pv)]; if (f) showPhoto(f.image); return; }
        const d = e.target.closest("[data-pd]");
        if (d) {
          const f = list[Number(d.dataset.pd)]; if (!f || !confirm(t("Удалить это фото из ордера?"))) return;
          try { await Api.rpc("cash_op_photo", { p: { del: f.id } }); list = list.filter((x) => x !== f); draw(); toast(t("Фото удалено")); } catch (ex) { toast(errText(ex)); }
          return;
        }
        const a = e.target.closest("[data-pa]"); if (!a || busy) return;
        const file = a.dataset.pa === "shot" ? await takePhoto("environment") : await pickFile("image/*");
        if (!file) return;
        busy = true; draw();
        try {
          const image = await smallPhoto(file);
          const r = await Api.rpc("cash_op_photo", { p: { op: o.id, image } });
          list = [...list, { id: r.id, op: o.id, image, at: r.at, by: r.by }];
          toast(t("Фото добавлено"));
        } catch (ex) { toast(/^(img|canvas)$/.test(String(ex && ex.message)) ? t("Это не похоже на фото. Выберите картинку.") : errText(ex)); }
        busy = false; draw();
      };
    }

    /* ---------- print: an order, or the cash book sheet ---------- */
    function printDocs(body, title) {
      const w = window.open("", "_blank");
      if (!w) { toast(t("Разрешите всплывающие окна, чтобы напечатать.")); return; }
      // стили файлом и печать отсюда: вставленные в сам лист стиль и скрипт защита сайта не пропускает
      const ver = (document.querySelector('script[src*="app.js"]') || { src: "" }).src.split("?")[1] || "";
      w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title || t("Печать"))}</title><link rel="stylesheet" href="${esc(new URL("assets/print.css" + (ver ? "?" + ver : ""), document.baseURI).href)}"></head><body>${body}</body></html>`);
      w.document.close();
      let done = false; const go = () => { if (done || w.closed) return; done = true; setTimeout(() => { if (!w.closed) { w.focus(); w.print(); } }, 150); };
      const css = w.document.querySelector("link"); css.onload = go; css.onerror = go; setTimeout(go, 3000);
    }
    const sigImg = (sg, op, role) => { const x = (sg || []).find((v) => String(v.op) === String(op) && v.role === role); return x ? `<img src="${esc(x.image)}" alt=""><i>${esc(stamp(x.at) + (x.by ? ", " + x.by : ""))}</i>` : `<span class="line">&nbsp;</span><i>${esc(t("Без подписи"))}</i>`; };
    function orderHtml(o, sg) {
      const inc = o.direction === "in", od = deskOf(o.desk_id) || {}, c = cur(od.currency || "UAH");
      return `<div class="page"><h1>${esc(inc ? t("Приходный кассовый ордер") : t("Расходный кассовый ордер"))} ${esc(noOf(o))}</h1>
        <div class="muted">${esc(stamp(o.op_at))} · ${esc(t("Касса"))}: ${esc(o.desk_name || od.name || "")}${o.company ? " · " + esc(o.company) : ""}</div>
        <table><tr><th>${esc(inc ? t("Принято от") : t("Выдать"))}</th><td>${esc(who(o))}${o.counterparty_code ? " · " + esc(o.counterparty_code) : ""}</td></tr>
        <tr><th>${esc(t("Вид операции"))}</th><td>${esc(CASH_KIND[o.kind] || "")}</td></tr>
        <tr><th>${esc(t("Основание"))}</th><td>${esc(o.purpose || "")}</td></tr>
        <tr><th>${esc(t("Сумма"))}</th><td class="b">${money(o.amount)} ${esc(c)}</td></tr></table>
        <p><span class="sgl">${esc(inc ? t("Сдал") : t("Получил"))}:<br>${sigImg(sg, o.id, "party")}</span><span class="sgl">${esc(t("Кассир"))}:<br>${sigImg(sg, o.id, "cashier")}</span></p></div>`;
    }

    // один-эс и сайт: какие авансовые отчёты закрывают этот расходный ордер
    async function loadAdv1c(o, c) {
      let r = null, bad = ""; try { r = await Api.rpc("cash_op_advance", { p: { op: o.id } }); } catch (e) { bad = errText(e); }
      const b = $("#opAdvBox"); if (!b) return;
      b.innerHTML = r ? advView(o, c, r) : `<div class="adv-box"><div class="adv-h"><b>${esc(t("Авансовый отчёт"))}</b></div><div class="faint">${esc(bad)}</div></div>`;
      const ab = $("#opAdv"); if (ab) ab.onclick = () => openAdvance(o, Math.round((Number(o.amount) - Number((r && r.sum) || 0)) * 100) / 100);
      const af = $("#opAdvFull"); if (af) af.onclick = () => {
        const dk = deskOf(o.desk_id) || {};
        const own = Number(o.advance_sum || 0) + Number((r && r.sum) || 0);
        const rem = Math.max(0, Math.round((Number(o.amount) - own) * 100) / 100);
        if (!(rem > 0)) { toast(t("По этому РКО уже отчитались полностью.")); return; }
        closeDrawer();
        if (window.adonaiAdvDocFromRko) window.adonaiAdvDocFromRko({
          op_id: o.id, onec_id: o.onec_id || "", person_name: o.counterparty || "",
          doc_label: "Расходный кассовый ордер " + noOf(o) + " от " + fmtD(kyiv(o.op_at).d),
          doc_day: kyiv(o.op_at).d, desk_name: dk.name || "", currency: dk.currency || "UAH",
          doc_amount: Number(o.amount), remaining: rem, purpose: o.purpose || ""
        });
      };
    }
    function advView(o, c, r1) {
      const own = Number(o.advance_sum || 0), d = Math.round((Number(o.amount) - own - Number(r1.sum || 0)) * 100) / 100, L = r1.reports || [];
      const ln = (l) => `<div class="adv-v"><span>${esc(l.item_name || l.who || l.note || "—")}${l.note && l.item_name ? ` <i>${esc(l.note)}</i>` : ""}</span><b class="num">${money(l.amount)}</b></div>`;
      return `<div class="adv-box"><div class="adv-h"><b>${esc(t("Авансовый отчёт"))}</b><span class="num ${d > 0 ? "neg" : "pos"}">${esc(d > 0 ? t(o.onec_no ? "не закрыто {d}" : "долг {d}", { d: money(d) + " " + c }) : t("закрыт"))}</span></div>
          ${L.map((x) => `<div class="adv-r"><b>${esc(x.source === "site" ? (t("Отчёт") + " " + x.no + " от " + fmtD(kyiv(x.at).d) + " (сайт)") : t("Отчёт {no} от {d} из один-эс", { no: x.no, d: fmtD(kyiv(x.at).d) }))}</b>${Number(x.total) !== Number(x.amount) ? `<i>${esc(t("на {a}, сюда отнесено {b}", { a: money(x.total) + " " + c, b: money(x.amount) + " " + c }))}</i>` : ""}</div>${(x.lines || []).map(ln).join("")}`).join("")}
          ${(o.advance || []).map(ln).join("")}
          ${L.length || own ? "" : !o.onec_no ? `<div class="faint">${esc(t("Пока не отчитался."))}</div>` : `<div class="faint">${esc(t("Пока нет авансового отчёта, привязанного к этому ордеру. Общий долг человека: «Отчёты», «Подотчётные лица»."))}</div>`}
          <div class="row-acts">${can() && !o.cancelled_at ? `<button type="button" class="btn btn-sm btn-primary" id="opAdvFull">📋 ${esc(t("Создать авансовый отчёт"))}</button>` : ""}
          ${(own || !o.onec_no && d > 0) && can() && !o.cancelled_at ? `<button type="button" class="btn btn-sm" id="opAdv">${esc(own ? t("Изменить отчёт") : t("Быстрый отчёт"))}</button>` : ""}</div></div>`;
    }
    async function openAdvance(o, max = Number(o.amount)) {
      await loadItems();
      const c = cur((deskOf(o.desk_id) || {}).currency || "UAH");
      openDrawer(`<h2 class="d-title">${esc(t("Авансовый отчёт"))} · ${esc(noOf(o))}</h2>
        <div class="d-sub">${esc(o.counterparty || "")} · ${esc(t("выдано {s}", { s: money(o.amount) + " " + c }))} · ${esc(stamp(o.op_at))}</div>
        <form id="aForm" class="cf"><div id="aEd"></div><div class="d-actions"><button class="btn btn-primary" type="submit">${t("Сохранить")}</button></div></form>`);
      const ed = advEditor($("#aEd"), o.advance && o.advance.length ? o.advance : [{ amount: max }], () => max);
      $("#aForm").onsubmit = async (e) => {
        e.preventDefault();
        const r = ed.read();
        if (r.bad) { toast(ERR.bad_lines); return; }
        if (r.sum > max) { toast(ERR.advance_over); return; }
        const b = $("button[type=submit]", e.target); b.disabled = true;
        try { await Api.rpc("cash_advance_save", { p: { op: o.id, lines: r.lines } }); closeDrawer(); toast(t("Сохранено")); await refresh(); }
        catch (ex) { b.disabled = false; toast(errText(ex)); }
      };
    }
    // From a report: open one cash document in its desk's journal
    let openAfter = null;
    async function goDoc(id, deskId, no) {
      // день ордера спрашиваем у сервера: в «за всё время» видны только последние 500, и старый ордер не открывался
      let f = null; try { f = await Api.rpc("cash_op_find", { p: { op: Number(id) } }); } catch (_) { /* тогда поиском по номеру */ }
      dropAll(); flt.desks = f ? [f.desk_id] : deskId ? [deskId] : []; flt.q = !f && no ? String(no) : ""; flt.def = false; setPer(f ? "custom" : "all"); if (f) flt.from = flt.to = f.day;
      openAfter = Number(id);
      const h = "#/cash";
      if (location.hash === h) reload(); else location.hash = h;
    }
    // ПКО or РКО. The kind decides which fields show, as in 1С.
    const WHO = { buyer: t("Покупатель"), buyer_refund: t("Покупатель"), supplier: t("Поставщик"), supplier_return: t("Поставщик"),
      accountable: t("Подотчётное лицо"), accountable_return: t("Подотчётное лицо"), salary: t("Сотрудник"), loan_out: t("Сотрудник"), loan_return: t("Сотрудник"), loan_in: t("Займодавец") };
    const NO_WHO = ["retail", "from_bank", "to_bank"];
    const ITEM_KINDS = ["supplier", "other_out", "salary"], PERSON_KINDS = ["accountable", "accountable_return"];
    let ready = null;  // кассы ещё грузятся, а «+ Приход» уже нажали: форма подождёт их, а не ответит «нет доступной кассы»
    async function openForm(o, dir, kind0, src) {
      if (!desks.length && ready) { try { await ready; } catch (_) { /* скажет сама страница */ } }
      const inc = dir === "in";
      const move0 = !!(o && o.kind === "to_desk");
      // src: the order being copied; its fields fill the new one (date and number are new)
      const f = o || src || null;
      const d0 = o ? deskOf(o.desk_id) || allDesks.find((x) => x.id === o.desk_id) || data.desk : (src && desks.find((x) => x.id === src.desk_id && x.active)) || deskOf() || desks.find((x) => x.active);
      if (!d0) { if (accView("ref.desks")) location.hash = "#/desks"; else toast(t("Нет доступной кассы.")); return; }
      const now = kyiv(o ? o.op_at : Date.now()), gd = !o && grid() && grid().day ? grid().day() : ""; if (gd) now.d = gd;  // в таблице открыт прошлый день — и ордер за него
      const act = desks.filter((x) => x.active);
      const coSel = f ? f.company_id || "" : d0.company_id || "";
      // «Перемещение в другую кассу» goes with the РКО, as in 1С; the ПКО in the other desk is made by itself
      const canMove = allDesks.filter((x) => x.active).length > 1;
      const kinds = inc ? CASH_KINDS.in : move0 ? [["to_desk", CASH_KIND.to_desk]]
        : CASH_KINDS.out.flatMap((x) => x[0] === "to_bank" && !o && canMove ? [x, ["to_desk", CASH_KIND.to_desk]] : [x]);
      const k0 = o ? o.kind : src ? src.kind : kind0 || (inc ? "retail" : "supplier");
      // Оля, 24.12.2026: ордер целиком виден без прокрутки, поля по два в строке; дата и время мелко, в одной ячейке у названия
      const dt = `<span class="cf-dt"><input class="input" type="date" id="cfDate" min="2020-01-01" value="${esc(now.d)}" aria-label="${esc(t("Дата"))}"><input class="input" type="time" id="cfTime" value="${esc(now.tm)}" aria-label="${esc(t("Время"))}"></span>`;
      openDrawer(`<form id="cForm" class="cf cf-c" autocomplete="off">
          <div class="cf-top"><h2 class="d-title">${o ? esc(noOf(o)) + " · " + (inc ? t("ПКО") : t("РКО")) : inc ? t("Приходный кассовый ордер") : t("Расходный кассовый ордер")}</h2>${dt}</div>
          ${src ? `<div class="field-note cf-copy">${esc(t("Копия {no}: проверьте сумму и назначение. Дата сегодня, номер будет новый.", { no: src.copy_of || "" }))}</div>` : ""}
          <div class="field" id="cfWhoBox"><label for="cfWho"><span id="cfWhoLbl"></span>${openBtn("cfWhoOpen")}</label><div class="cp-pick cp-drop"><input class="input" id="cfWho" maxlength="200" value="${f ? esc(f.counterparty || "") : ""}" placeholder="${esc(t("Имя или контрагент из справочника"))}">${refBtn("cfWhoRef")}</div></div>
          <div class="field cf-h"><label for="cfKind">${t("Вид операции")}</label><select class="select input" id="cfKind">${kinds.map(([k, n]) => `<option value="${k}"${k === k0 ? " selected" : ""}>${esc(n)}</option>`).join("")}</select></div>
          ${!o && act.length > 1 ? `<div class="field cf-h"><label for="cfDesk">${t("Касса")}</label><select class="select input" id="cfDesk" data-ref="desk">${act.map((x) => `<option value="${esc(x.id)}"${x.id === d0.id ? " selected" : ""}>${esc(x.name)} · ${esc(cur(x.currency))}</option>`).join("")}</select></div>` : `<div class="field cf-h"><label>${t("Касса")}</label><div class="cf-ro">${esc(d0.name)}</div></div>`}
          <div id="cf1c"></div><div id="cfSplit"></div>
          <div class="field" id="cfHoBox"></div>
          <div class="field cf-h"><label for="cfAmt">${t("Сумма")}</label><input class="input num cf-amt" id="cfAmt" inputmode="decimal" value="${f ? esc(String(f.amount).replace(".", L.decimal)) : ""}" ${o && o.spend_request_id ? "disabled" : ""} placeholder="0${esc(L.decimal)}00"></div>
          ${inc ? "" : `<div class="field cf-h hidden" id="cfToBox"><label for="cfTo">${t("В кассу")}</label><select class="select input" id="cfTo" data-ref="desk"></select></div>`}
          <div class="field cf-h hidden" id="cfItemBox"><label for="cfItem">${t("Статья затрат")}</label><select class="select input" id="cfItem" data-ref="item"></select></div>
          ${companies.length ? `<div class="field cf-h"><label for="cfCo">${t("Организация")}${openBtn("cfCoOpen")}</label><select class="select input" id="cfCo" data-ref="co"><option value="" data-show>${t("МК")}</option>${companies.map((c) => `<option value="${esc(c.id)}"${c.id === coSel ? " selected" : ""}>${esc(c.name)}</option>`).join("")}</select></div>` : ""}
          <div class="field cf-h hidden" id="cfAccBox"><label for="cfAcc">${t("Счёт")}<a class="lbl-link hidden" id="cfAccOpen">${esc(t("открыть"))}</a></label><select class="select input" id="cfAcc" data-ref="acc"></select></div>
          <div class="field cf-h" id="cfAccSegBox"><label>${t("Учёт")}</label><div class="seg seg-sm" id="cfAccSeg">${["both", "mgmt"].map((k) => `<button type="button" data-k="${k}" class="${(f ? f.acc || "mgmt" : "mgmt") === k ? "on" : ""}">${esc(ACC_N[k]())}</button>`).join("")}</div><div class="field-note" id="cfAccSegNote"></div></div>
          <div class="field cf-bills"><div class="field-note cf-diff hidden" id="cfDiff"></div>${billsBlock("cfBills", o && o.bills, !!(o && o.bills))}<div class="field-note cf-diff bad hidden" id="cfBillsDiff"></div></div>
          <div class="field hidden" id="cfAdvBox"><label class="check-row adv-on"><input type="checkbox" id="cfAdvOn"${o && o.advance && o.advance.length ? " checked" : ""}> <span>${esc(t("Отчитался сразу"))}</span></label><div id="cfAdv" class="hidden"></div></div>
          <div class="field"><label for="cfPur">${t("Назначение")}</label><textarea class="input" id="cfPur" rows="2" maxlength="500">${f ? esc(f.purpose || "") : ""}</textarea></div>
          <div class="field-note hidden" id="cfAccNote"></div>
          ${inc ? "" : `<div class="field-note hidden" id="cfToNote">${esc(t("В той кассе приход появится сам. В оборот не входит."))}</div>`}
          ${o ? `<div class="field-note">${esc(t("Внесено {at}, {who}. Это время не меняется.", { at: stamp(o.entered_at), who: o.entered_by_name || "—" }))}</div>` : ""}
          ${o && o.signs && o.signs.length ? `<div class="field-note cf-diff bad">${esc(t("Ордер подписан. После изменения подписи сбросятся, и его нужно будет подписать заново."))}</div>` : ""}
          <div class="d-actions"><button class="btn btn-primary" type="submit">${o ? t("Сохранить") : inc ? t("Внести приход") : t("Внести расход")}</button></div>
        </form>`);
      // прошлое число видно до записи: на кнопке и у самой даты
      adonaiDate.field($("#cfDate"), { min: "2020-01-01", max: isoToday, hold: 1 }); adonaiDate.field($("#cfTime"), { hold: 1 });
      const past = () => { const v = $("#cfDate").value, on = !o && v >= "2020-01-01" && v < isoToday(); $("#cfDate").adText.classList.toggle("cf-past", on); if (!o) $("#cForm button[type=submit]").textContent = (inc ? t("Внести приход") : t("Внести расход")) + (on ? " " + t("за {d}", { d: v.slice(8, 10) + "." + v.slice(5, 7) }) : ""); };
      $("#cForm").noValidate = true; $("#cfDate").addEventListener("input", past); past();
      const deskNow = () => ($("#cfDesk") ? $("#cfDesk").value : d0.id);
      // Handovers from the points of this desk: pending ones, and those this order already took.
      let hos = [], picked = new Set(), auto = null;
      const amtIn = $("#cfAmt");
      const sumPicked = () => hos.filter((h) => picked.has(h.id)).reduce((a, h) => a + Number(h.amount), 0);
      const drawDiff = () => {
        const box = $("#cfDiff"), on = $("#cfKind").value === "retail" && picked.size;
        box.classList.toggle("hidden", !on);
        if (!on) return;
        const a = num(amtIn.value) || 0, s = sumPicked(), d = Math.round((a - s) * 100) / 100;
        box.classList.toggle("bad", d !== 0);
        box.innerHTML = d === 0 ? `<span>${esc(t("Совпадает с тем, что сдали точки"))}</span><b class="num">${money(s)}</b>` : `<span>${esc(t("Точки сдали {s}. Расхождение", { s: money(s) }))}</span><b class="num">${d > 0 ? "+" : "−"}${money(Math.abs(d))}</b>`;
      };
      const drawHos = () => {
        const box = $("#cfHoBox"), on = $("#cfKind").value === "retail";
        box.classList.toggle("hidden", !on || !hos.length);
        if (!on || !hos.length) { drawDiff(); return; }
        box.innerHTML = `<label>${t("Что сдали точки")}</label><div class="ho-pick">${hos.map((h) => `<label class="check-row"><input type="checkbox" data-ho="${h.id}"${picked.has(h.id) ? " checked" : ""}> <span>${esc(fmtD(h.day))} · ${esc(h.point)}</span><b class="num">${money(h.amount)}</b></label>`).join("")}</div>`;
        $$("[data-ho]", box).forEach((b) => b.onchange = () => {
          const id = Number(b.dataset.ho); b.checked ? picked.add(id) : picked.delete(id);
          const s = sumPicked();
          if (!o && (auto === null || num(amtIn.value) === auto || !amtIn.value)) { amtIn.value = s ? String(s.toFixed(2)).replace(".", L.decimal) : ""; auto = s; }
          drawDiff();
        });
        drawDiff();
      };
      const loadHos = async () => {
        try {
          const r = await Api.rpc("handover_list", { p: { desk: deskNow(), from: addDays(isoToday(), -62) } });
          hos = (Array.isArray(r) ? r : []).filter((h) => !h.cancelled_at && (!h.cash_op_id || (o && h.cash_op_id === o.id)));
          if (o) hos.forEach((h) => { if (h.cash_op_id === o.id) picked.add(h.id); });
          else if (kind0 === "retail") { hos.forEach((h) => picked.add(h.id)); const s = sumPicked(); if (s) { amtIn.value = String(s.toFixed(2)).replace(".", L.decimal); auto = s; } }
        } catch (_) { hos = []; }
        drawHos();
      };
      const kindNow = () => $("#cfKind").value;
      const fromNow = () => (move0 ? o.desk_id : deskNow());
      // «Получение наличных в банке» / «Взнос наличными в банк»: company and account, so the order finds its bank line
      const drawAcc = () => {
        const box = $("#cfAccBox"), bk = ["from_bank", "to_bank"].includes(kindNow());
        box.classList.toggle("hidden", !bk); $("#cfAccNote").classList.toggle("hidden", !bk); if (!bk) return;
        const co = $("#cfCo") ? $("#cfCo").value : "", sel = $("#cfAcc"), was = sel.value || (f && f.bank_account) || "";
        const list = bank.accounts.filter((a) => !co || a.company_id === co);
        sel.innerHTML = `<option value="">${esc(co ? t("Выберите счёт") : t("Сначала выберите организацию"))}</option>` + list.map((a) => `<option value="${esc(a.account)}"${a.account === was ? " selected" : ""}>${esc(a.account)}</option>`).join("");
        const op = $("#cfAccOpen"); op.classList.toggle("hidden", !(sel.value && canSee(state.role, "bank")));
        $("#cfAccNote").textContent = o && o.bank_tx_id ? t("Связан со строкой выписки {no}.", { no: o.bank_doc || "" }) : t("Если в выписке есть такая строка (та же организация, счёт, день и сумма), она свяжется сама и дважды не посчитается.");
      };
      const drawTo = () => {
        const sel = $("#cfTo"); if (!sel) return;
        const was = sel.value || (move0 ? o.peer_desk_id : src && src.kind === "to_desk" ? src.peer_desk_id : "");
        const list = allDesks.filter((x) => x.id !== fromNow() && (x.active || x.id === was));
        sel.innerHTML = list.map((x) => `<option value="${esc(x.id)}"${x.id === was ? " selected" : ""}>${esc(x.name)}${x.mine === false ? "" : ` · ${esc(money(x.balance))} ${esc(cur(x.currency))}`}</option>`).join("");
      };
      const showKind = () => {
        const k = kindNow(), mv = k === "to_desk";
        $("#cfWhoBox").classList.toggle("hidden", NO_WHO.includes(k) || mv);
        if ($("#cfToBox")) { $("#cfToBox").classList.toggle("hidden", !mv); $("#cfToNote").classList.toggle("hidden", !mv); if (mv) drawTo(); }
        if ($("#cfCo")) $("#cfCo").closest(".field").classList.toggle("hidden", mv);
        if ($("#cfAccSegBox")) $("#cfAccSegBox").classList.toggle("hidden", mv);
        if (!(o && o.spend_request_id)) $("#cfBills").classList.toggle("hidden", mv);
        drawAcc();
        $("#cfItemBox").classList.toggle("hidden", !ITEM_KINDS.includes(k));
        $("#cfAdvBox").classList.toggle("hidden", k !== "accountable");
        $("#cfWhoLbl").textContent = WHO[k] || (inc ? t("От кого") : t("Кому выдали"));
        drawHos();
      };
      $("#cfKind").onchange = showKind;
      if ($("#cfDesk")) $("#cfDesk").onchange = () => { picked = new Set(); loadHos(); drawTo(); accNote(); };
      if ($("#cfCo")) $("#cfCo").addEventListener("change", () => accNote());
      let accNow = f ? f.acc || "mgmt" : "mgmt";
      const accLock = () => {
        const dk = allDesks.find((x) => x.id === deskNow()) || d0 || {}, co = $("#cfCo") ? $("#cfCo").value : (o ? o.company_id : "");
        return !dk.company_id ? "desk_no_company" : co && co !== dk.company_id ? "desk_other_company" : "";
      };
      const accNote = () => {
        const lk = accLock(), seg = $("#cfAccSeg"), n = $("#cfAccSegNote");
        if (lk) { accNow = "mgmt"; $$("#cfAccSeg button").forEach((x) => x.classList.toggle("on", x.dataset.k === "mgmt")); }
        if (seg) seg.classList.toggle("hidden", !!lk);
        if (n) n.textContent = lk ? ACC_FIX[lk]() : accNow === "both" ? t("Проводится и в бухучёте: нужна организация, и денег по бухучёту должно хватать.") : t("Только управленческий учёт.");
        if (n) n.classList.toggle("hidden", !lk && accNow !== "both");  // «Только Упр» и так видно на кнопке
      };
      $("#cfAccSeg").onclick = (e) => { const b = e.target.closest("[data-k]"); if (!b) return; accNow = b.dataset.k; $$("#cfAccSeg button").forEach((x) => x.classList.toggle("on", x === b)); accNote(); };
      accNote();
      amtIn.addEventListener("input", drawDiff);
      showKind();
      loadHos();
      let adv = null;
      const advOn = () => $("#cfAdvOn").checked;
      const drawAdv = () => {
        const box = $("#cfAdv"); box.classList.toggle("hidden", !advOn());
        if (advOn() && !adv) adv = advEditor(box, o && o.advance && o.advance.length ? o.advance : [{ amount: num(amtIn.value) || "" }], () => num(amtIn.value) || 0);
      };
      $("#cfAdvOn").onchange = drawAdv;
      amtIn.addEventListener("input", () => { if (adv) adv.foot(); });
      loadItems().then(() => {
        const sel = $("#cfItem"); if (!sel) return;
        sel.innerHTML = itemOpts(f ? f.item_id : "", true);
        if (!o && !(src && src.item_id) && kindNow() === "salary") sel.value = String((items.find((i) => i.name_ru === "Зарплата") || {}).id || "");
        sel.onchange = () => { if (sel.value === "__new") newItem(sel); };
        $("#cfKind").addEventListener("change", () => { if (kindNow() === "salary" && !sel.value) sel.value = String((items.find((i) => i.name_ru === "Зарплата") || {}).id || ""); });
        drawAdv();
      });
      // Names from the directory: the one picked keeps its link to the counterparty card.
      let pickedCp = f && f.counterparty_id ? { id: f.counterparty_id, name: f.counterparty } : null, sug = [], st;
      const whoIn = $("#cfWho");
      miniSug(whoIn, async (q) => {
        if (PERSON_KINDS.includes(kindNow())) { const res = await Api.rpc("cash_people", { q }); sug = Array.isArray(res) ? res.slice(0, 20) : []; return sug.some((c) => c.name.toLowerCase() === q.toLowerCase()) ? sug : [...sug, { add: true, name: q }]; }
        const res = await Api.rpc("spend_recipients", { q }); sug = Array.isArray(res) ? res.slice(0, 20) : []; return sug;
      },
        async (c) => {
          if (c.add) {
            try { const id = Number(await Api.rpc("cash_person_add", { p_name: c.name })); c = { id, name: c.name }; sug.push(c); toast(t("Физлицо добавлено в «Контрагенты»")); }
            catch (ex) { toast(errText(ex)); return; }
          }
          whoIn.value = c.name; pickedCp = { id: c.id, name: c.name }; cfOpen();
        }, (c) => c.add ? { name: t("+ Новое физлицо: {n}", { n: c.name }), sub: "" } : { name: c.name, sub: cpSub(c) });
      whoIn.addEventListener("input", () => { clearTimeout(st); cfOpen(); });
      // Arrows that open the card of who and which company is picked, over this form.
      const whoNow = () => { const n = whoIn.value.trim(); return sug.find((c) => c.name === n) || (pickedCp && pickedCp.name === n ? pickedCp : null); };
      let csUpd = null, f1c = null;  // договор и магазин: для долга и для один-эс (assets/cash-1c.js)
      const cfOpen = () => {
        if (f1c) { f1c.upd(); if (csUpd) csUpd(); }
        $("#cfWhoOpen").classList.toggle("hidden", !whoNow());
        const co = $("#cfCo"), b = $("#cfCoOpen"); if (b) b.classList.toggle("hidden", !(co && co.value));
      };
      whoIn.addEventListener("change", cfOpen);
      $("#cfWhoRef").addEventListener("mousedown", (e) => e.preventDefault());
      $("#cfWhoRef").onclick = async () => {
        const persons = PERSON_KINDS.includes(kindNow());
        refPick("cp", async () => (await REF.cp.rows()).filter((r) => !persons || r.raw.kind === "person"), pickedCp && pickedCp.id, (row) => {
          const c = row.raw; whoIn.value = c.name; pickedCp = { id: c.id, name: c.name }; sug.push(c); cfOpen();
          whoIn.dispatchEvent(new Event("change", { bubbles: true }));
        });
      };
      $("#cfWhoOpen").onclick = () => { const h = whoNow(); if (h) Cps.peek(h.id); };
      if ($("#cfCo")) { $("#cfCo").addEventListener("change", cfOpen); $("#cfCo").addEventListener("change", drawAcc); $("#cfCoOpen").onclick = () => { if ($("#cfCo").value) Cps.peekCompany($("#cfCo").value); }; }
      $("#cfAcc").onchange = drawAcc;
      $("#cfAccOpen").onclick = () => { const a = $("#cfAcc").value; if (a) { closeDrawer(); location.hash = "#/bank/" + encodeURIComponent(a); } };
      cfOpen();
      f1c = x1c().form($("#cf1c"), () => ({ desk: fromNow(), kind: kindNow(), day: $("#cfDate").value, company: $("#cfCo") ? $("#cfCo").value : (f ? f.company_id || "" : d0.company_id || ""), cp: NO_WHO.includes(kindNow()) ? null : (whoNow() || {}).id || null }), f && !f.onec_no ? f : null);
      const cs = inc && !(o && o.onec_no) ? csp().form($("#cfSplit"), () => ({ desk: fromNow(), kind: kindNow(), company: $("#cfCo") ? $("#cfCo").value : (f ? f.company_id || "" : d0.company_id || ""), cp: (whoNow() || {}).id || null, amount: num(amtIn.value) || 0 }),
        { op: o ? o.id : null, copy: src && src.kind === "buyer" ? src.id : null }, (list) => $("#cf1c").classList.toggle("cf-list", list)) : null;
      const deps = () => { if (!$("#cfKind")) return; f1c.upd(); if (cs) cs.upd(); }, saveKey = o ? null : crypto.randomUUID ? crypto.randomUUID() : null;
      if (cs) { csUpd = cs.upd; cs.upd(); amtIn.addEventListener("input", cs.foot); $("#cfKind").addEventListener("change", cs.upd); }
      f1c.upd(); $("#cForm").addEventListener("change", () => setTimeout(deps, 0));
      // bills: an empty amount takes their sum; a different amount shows in red
      let billsNow = { bills: {}, sum: 0, any: false }, billsAuto = null;
      const billsDiff = () => {
        const box = $("#cfBillsDiff"), a = num(amtIn.value) || 0, d = Math.round((a - billsNow.sum) * 100) / 100;
        const on = billsNow.any && d !== 0; box.classList.toggle("hidden", !on);
        if (on) box.innerHTML = `<span>${esc(t("По купюрам {s}. Не сходится на", { s: money(billsNow.sum) }))}</span><b class="num">${d > 0 ? "+" : "−"}${money(Math.abs(d))}</b>`;
      };
      if (!(o && o.spend_request_id)) {
        wireBills($("#cfBills"), (r) => { billsNow = r; if (billsAuto === null && r.any) billsAuto = !amtIn.value; if (billsAuto && r.any) { amtIn.value = String(r.sum).replace(".", L.decimal); amtIn.dispatchEvent(new Event("input")); } billsDiff(); });
        amtIn.addEventListener("input", (e) => { if (e.isTrusted) billsAuto = !amtIn.value; billsDiff(); });
      } else $("#cfBills").classList.add("hidden");
      $("#cForm").onsubmit = async (e) => {
        e.preventDefault();
        if (billsNow.bad) { toast(ERR.bad_bills); return; }
        const amt = num(amtIn.value);
        if (!(amt > 0)) { toast(ERR.bad_amount); amtIn.focus(); return; }
        const dv = $("#cfDate").value, tv = $("#cfTime").value || "00:00"; if ($("#cfTime").adBad) { toast(ERR.bad_time); $("#cfTime").focus(); return; }
        if (!dv || dv < "2020-01-01" || dv > isoToday()) { toast(dv > isoToday() ? t("Дата не может быть позже сегодняшней.") : ERR.bad_time); $("#cfDate").focus(); return; }
        const k = kindNow();
        // Упр: the desk may go below zero, but only after a clear warning
        if (dir === "out") {
          const dk = deskOf(k === "to_desk" ? fromNow() : deskNow()) || allDesks.find((x) => x.id === (k === "to_desk" ? fromNow() : deskNow()));
          const have = dk ? Number(dk.balance || 0) + (o && o.direction === "out" && !o.cancelled_at ? Number(o.amount) : 0) : null;
          if (have !== null && amt > have + 0.004 && !confirm(t("В кассе «{d}» сейчас {h}. После расхода {a} будет минус {m}. Всё равно провести?", { d: dk.name, h: money(have), a: money(amt), m: money(amt - have) }))) return;
        }
        if (k === "to_desk") {
          const from = fromNow(), to = $("#cfTo") ? $("#cfTo").value : "";
          if (!to || to === from) { toast(ERR.same_desk); return; }
          const b = $("button[type=submit]", e.target); b.disabled = true;
          try {
            const mp = { id: o ? o.id : null, from_desk: from, to_desk: to, amount: amt, op_at: toIso(dv, tv), purpose: $("#cfPur").value.trim() };
            try { await Api.rpc("cash_transfer_save", { p: mp }); }
            catch (ex) {
              if (!String(ex && ex.message || "").includes("transfer_in_1c")) throw ex;
              if (!confirm(t("Такая же передача уже пришла из один-эс. Это другая, записать ещё одну?"))) { b.disabled = false; return; }
              await Api.rpc("cash_transfer_save", { p: { ...mp, force: true } });
            }
            closeDrawer(); toast(o ? t("Сохранено") : t("Деньги перемещены"));
            if (!o && desk && from !== desk) { flt.desks = [from]; drawFilters(); }
            await refresh();
          } catch (ex) { b.disabled = false; toast(errText(ex)); }
          return;
        }
        const name = NO_WHO.includes(k) ? "" : whoIn.value.trim();
        const hit = name ? whoNow() : null;
        if (PERSON_KINDS.includes(k) && !hit) { toast(ERR.need_person); whoIn.focus(); return; }
        const ar = k === "accountable" && advOn() && adv ? adv.read() : null;
        if (ar && ar.bad) { toast(ERR.bad_lines); return; }
        if (ar && ar.sum > amt) { toast(ERR.advance_over); return; }
        const p = {
          id: o ? o.id : null, desk_id: o ? null : deskNow(), direction: dir, kind: k, amount: amt,
          op_at: toIso(dv, tv), counterparty_id: hit ? hit.id : null, counterparty_name: hit ? null : name,
          company_id: $("#cfCo") ? $("#cfCo").value || null : (f ? f.company_id : d0.company_id) || null, purpose: $("#cfPur").value.trim(),
          handovers: k === "retail" ? [...picked] : [], bills: billsNow.bills,
          bank_account: ["from_bank", "to_bank"].includes(k) ? $("#cfAcc").value || null : null,
          item: ITEM_KINDS.includes(k) && $("#cfItem").value && $("#cfItem").value !== "__new" ? Number($("#cfItem").value) : null,
          acc: accNow
        };
        if (accNow === "both" && !p.company_id) { toast(t("Для бухучёта выберите организацию.")); return; }
        Object.assign(p, f1c.value());
        const sp = cs ? cs.value() : null; if (sp && sp.err) { toast(sp.err); return; }
        if (sp) p.split = sp.split;
        if (sp && sp.split.length) delete p.contract_1c; else if (!f1c.ask()) return;
        if (saveKey) p.key = saveKey;
        if (k === "accountable" && (ar || (o && o.advance && o.advance.length))) p.advance = ar ? ar.lines : [];
        const b = $("button[type=submit]", e.target); b.disabled = true;
        try {
          const send = async (q, again) => {
            try { return await Api.rpc("cash_op_save", { p: q }); }
            catch (ex) {
              if (!again && ex.code === "40P01") return send(q, true);  // двое записывали одно и то же: повтор тем же ключом
              if (ex.message === "split_over" && !q.split_over) return csp().overAsk(ex) ? send({ ...q, split_over: true }) : null;
              throw ex;
            }
          };
          let res = null;
          try { res = await send(p); }
          catch (ex) {
            if (o || ex.message !== "desk_1c" || !wx()) throw ex;
            const lost = [p.handovers.length ? t("сдачи точек") : "", p.advance && p.advance.length ? t("авансовый отчёт") : "", Object.keys(p.bills || {}).length ? t("купюры") : ""].filter(Boolean);
            if (lost.length && !confirm(t("Эту кассу ведёт один-эс. Ордер будет ждать такой же оттуда, а {x} в нём не сохранятся. Записать?", { x: lost.join(", ") }))) { b.disabled = false; return; }
            const w = await Api.rpc("cash_wait", { p: { action: "add", key: p.key || "", desk_id: p.desk_id, direction: p.direction, kind: p.kind, amount: p.amount, op_at: p.op_at, counterparty_id: p.counterparty_id, counterparty_name: p.counterparty_name, company_id: p.company_id, purpose: p.purpose, item: p.item, ...("contract_1c" in p ? { contract_1c: p.contract_1c } : {}), ...("item_1c" in p ? { item_1c: p.item_1c } : {}), ...(p.split && p.split.length ? { split: p.split } : {}) } });
            const old = dv < isoToday(); if (old) wx().fresh([w.wait]);
            closeDrawer(); toast(w.op ? t("Такой ордер уже есть в один-эс: слит в одну строку") : old ? t("Внесено за {d}: {no}. Ждёт такой же ордер из один-эс", { d: dv.split("-").reverse().join("."), no: "А-" + w.wait }) : t("Записано, ждёт такой же ордер из один-эс")); await refresh(); if (old && !w.op) showDay(dv, w.wait); return;
          }
          if (res === null) { b.disabled = false; return; }
          const id = Number(res);
          closeDrawer();
          if (!o && desk && p.desk_id !== desk) { flt.desks = [p.desk_id]; drawFilters(); }
          await refresh();
          const saved = ((data && data.rows) || []).find((x) => x.id === id);
          toast(!o && saved ? t("Записано: {no}", { no: noOf(saved) }) : t("Сохранено"));
          // As in 1C: after writing, the form closes and the written document opens (Оля, Dec 14)
          if (saved) openOp(id);
        } catch (ex) { b.disabled = false; toast(errText(ex)); }
      };
      if (!o) setTimeout(() => { if (!(window.matchMedia && matchMedia("(pointer: coarse)").matches)) { amtIn.focus(); if (src) amtIn.select(); } }, 300);
    }

    // «Закрыть кассу» (Оля, 30.12.2026): обязательный ввод факта по купюрам; факт фиксируется навсегда и сравнивается с остатком по документам.
    async function openCount(id) {
      const act = desks.filter((x) => x.active);
      const d0 = desks.find((x) => x.id === (id || desk)) || act[0]; if (!d0) return;
      let info = { book: null, today: isoToday(), rows: [] };
      try { info = await Api.rpc("cash_counts_list", { p_desk: d0.id }) || info; } catch (ex) { toast(errText(ex)); return; }
      const c = cur(d0.currency);
      const diffTxt = (d) => `${d > 0 ? "+" : d < 0 ? "−" : ""}${money(Math.abs(d))}`;
      const canClose = can();
      const todayKey = info.today || isoToday();
      const closedToday = (info.rows || []).some((r) => (r.day || kyiv(r.at).d) === todayKey);
      const hist = (info.rows || []).map((r, idx) => {
        const dAt = Number(r.diff) || 0;
        const dLive = r.live_diff != null ? Number(r.live_diff) : dAt;
        const bText = billsFmt(r.bills);
        const diffCls = Math.abs(dAt) >= 0.005 ? (dAt < 0 ? "neg" : "over") : "pos";
        const diffLabel = Math.abs(dAt) >= 0.005 ? `${dAt < 0 ? t("недостача") : t("излишек")} ${diffTxt(dAt)}` : `✓ ${t("сходится")}`;
        const drifted = idx === 0 && Math.abs(dLive - dAt) >= 0.005;
        return `<div class="cnt-row">
          <div class="cnt-top">
            <span class="num cnt-at">${esc(stamp(r.at))}</span>
            <b class="num cnt-val">${money(r.counted)} ${esc(c)}</b>
            <span class="num cnt-diff ${diffCls}">${esc(diffLabel)}</span>
          </div>
          ${drifted ? `<div class="cnt-drift">${esc(t("С учётом документов, внесённых позже за это же время:"))} <b class="num ${dLive < 0 ? "neg" : "over"}">${esc(dLive < 0 ? t("недостача") : t("излишек"))} ${esc(diffTxt(dLive))} ${esc(c)}</b></div>` : ""}
          ${bText ? `<div class="cnt-bills num">${esc(bText)}</div>` : ""}
          <i>${esc([r.who || "", r.note || ""].filter(Boolean).join(" · "))}</i>
        </div>`;
      }).join("");

      openDrawer(`<h2 class="d-title">${esc(t("Закрыть кассу"))} · ${act.length > 1 ? `<select class="sel-sm" id="kDesk">${act.map((x) => `<option value="${esc(x.id)}"${x.id === d0.id ? " selected" : ""}>${esc(x.name)}</option>`).join("")}</select>` : esc(d0.name)}</h2>
        <div class="cnt-lead">${esc(t("Посчитайте деньги в кассе по купюрам. Внесённый факт сохраняется навсегда и не зависит от правок в документах."))}</div>
        ${closedToday ? `<div class="cnt-banner cnt-banner-ok">✓ ${esc(t("Сегодня по этой кассе факт уже внесён. Можно пересчитать и зафиксировать ещё раз."))}</div>`
          : `<div class="cnt-banner cnt-banner-warn">${esc(t("Касса сегодня ещё не закрыта — внесите остаток по купюрам."))}</div>`}
        ${canClose ? `<form id="kForm" class="cf" autocomplete="off">
          <div class="cnt-summary">
            <div class="cnt-book"><span>${esc(t("По документам сейчас"))}</span><b class="num">${money(info.book)} ${esc(c)}</b></div>
            <div class="cnt-book cnt-fact-line"><span>${esc(t("Факт по купюрам"))}</span><b class="num" id="kFactSum">0${esc(L.decimal)}00 ${esc(c)}</b></div>
          </div>
          <div class="field">
            ${billsBlock("kBills", null, true, true)}
            <label class="cnt-empty-chk"><input type="checkbox" id="kEmpty"><span>${esc(t("В кассе пусто (ровно 0"))} ${esc(c)})</span></label>
            <div class="field-note cf-diff cnt-diff-box hidden" id="kDiff"></div>
          </div>
          <div class="field"><label for="kNote">${t("Комментарий (если есть расхождение — укажите причину)")}</label><input class="input" id="kNote" maxlength="300" placeholder="${esc(t("Например: передали водителю без ордера"))}"></div>
          <div class="d-actions"><button class="btn btn-primary" type="submit" id="kSubmit">${esc(t("Зафиксировать факт и закрыть кассу"))}</button></div>
        </form>` : `<div class="cnt-book"><span>${esc(t("По документам сейчас"))}</span><b class="num">${money(info.book)} ${esc(c)}</b></div>`}
        ${hist ? `<div class="d-section">${esc(t("История закрытий кассы"))}</div><div class="cnt-list">${hist}</div>` : `<div class="faint cnt-none">${esc(t("По этой кассе закрытий ещё не было."))}</div>`}`);

      const kd = $("#kDesk"); if (kd) kd.onchange = () => openCount(kd.value);
      if (!canClose) return;

      const emptyChk = $("#kEmpty"), factEl = $("#kFactSum"), diffBox = $("#kDiff"), billsEl = $("#kBills");
      let br = { bills: {}, sum: 0, any: false, bad: false };
      const updateDiff = () => {
        const isEmpty = !!(emptyChk && emptyChk.checked);
        const ready = isEmpty || br.any;
        const val = isEmpty ? 0 : br.sum;
        if (factEl) factEl.textContent = `${money(val)} ${c}`;
        diffBox.classList.toggle("hidden", !ready);
        if (!ready) return;
        const d = Math.round((val - Number(info.book)) * 100) / 100;
        diffBox.classList.toggle("bad", Math.abs(d) >= 0.005);
        diffBox.classList.toggle("is-short", d < -0.004);
        diffBox.classList.toggle("is-over", d > 0.004);
        if (Math.abs(d) < 0.005) {
          diffBox.innerHTML = `<span>${esc(t("Сходится с документами"))}</span><b class="num">✓ 0${esc(L.decimal)}00 ${esc(c)}</b>`;
        } else if (d < 0) {
          diffBox.innerHTML = `<span>${esc(t("Недостача"))}</span><b class="num">−${money(Math.abs(d))} ${esc(c)}</b>`;
        } else {
          diffBox.innerHTML = `<span>${esc(t("Излишек"))}</span><b class="num">+${money(d)} ${esc(c)}</b>`;
        }
      };
      wireBills(billsEl, (r) => {
        br = r;
        if (r.any && emptyChk && emptyChk.checked) emptyChk.checked = false;
        updateDiff();
      });
      if (emptyChk) {
        emptyChk.onchange = () => {
          if (emptyChk.checked) {
            $$("[data-den]", billsEl).forEach((i) => { i.value = ""; });
            billsEl.dispatchEvent(new Event("input"));
          }
          updateDiff();
        };
      }
      $("#kForm").onsubmit = async (e) => {
        e.preventDefault();
        const isEmpty = !!(emptyChk && emptyChk.checked);
        if (!isEmpty && br.bad) { toast(ERR.bad_bills); return; }
        if (!isEmpty && !br.any) {
          toast(ERR.need_bills);
          const first = $("[data-den]", billsEl); if (first) first.focus();
          return;
        }
        const b = $("#kSubmit"); b.disabled = true;
        try {
          const r = await Api.rpc("cash_count_save", {
            p: {
              desk_id: d0.id,
              bills: isEmpty ? null : br.bills,
              empty_desk: isEmpty,
              require_bills: true,
              note: $("#kNote").value.trim()
            }
          });
          const d = Number(r && r.diff) || 0;
          toast(Math.abs(d) < 0.005
            ? t("Касса закрыта: факт сходится с документами")
            : (d < 0
              ? t("Касса закрыта: зафиксирована недостача {d}", { d: "−" + money(Math.abs(d)) + " " + c })
              : t("Касса закрыта: зафиксирован излишек {d}", { d: "+" + money(d) + " " + c })));
          try { await loadDesks(); } catch (_) {}
          drawBal();
          drawHead();
          openCount(d0.id);
        } catch (ex) { b.disabled = false; toast(errText(ex)); }
      };
      setTimeout(() => {
        if (!(window.matchMedia && matchMedia("(pointer: coarse)").matches)) {
          const first = $("[data-den='1000']", billsEl) || $("[data-den]", billsEl);
          if (first) first.focus();
        }
      }, 250);
    }

    /* ---------- «Справочники» → «Кассы»: a list; each desk opens in its card ---------- */
    // «Личная карта» (#/desks/card) — только владелец; остальных возвращает в «Кассы», сервер проверяет ещё раз
    const pcardOn = () => isOwnerRole() && !!window.adonaiPcard;
    async function renderDesks(main) {
      if (/^#\/desks\/card(?:[?]|$)/.test(location.hash)) { if (pcardOn()) return window.adonaiPcard(main, Object.assign(rcCtx(), { dateRange, wireRange })); location.replace("#/desks"); return; }
      main.innerHTML = `<div class="page-head fade-in"><div><h1 class="page-title">${t("Кассы")}</h1><div class="page-sub" id="dSub"></div></div>${can() ? `<div class="cash-acts"><button class="btn jb" id="dNew">${I.plus}${t("Касса")}</button></div>` : ""}</div>
        <div id="dList"><div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div><div class="sk sk-line"></div></div></div>`;
      try {
        await loadDesks();
        if (!companies.length) { const r = await Api.rpc("cash_journal", { p: { from: isoToday(), to: isoToday() } }); companies = (r && r.companies) || []; }
      } catch (e) { toast(errText(e)); }
      if (state.route !== "desks" || !$("#dList")) return;
      const nb = $("#dNew"); if (nb) nb.onclick = () => openDeskCard(null);
      drawDeskList();
    }
    function drawDeskList() {
      const box = $("#dList"); if (!box || state.route !== "desks") return;
      const coN = (id) => (companies.find((c) => c.id === id) || {}).name || t("МК");
      const sub = $("#dSub"); if (sub) sub.textContent = t("Касс: {n}", { n: desks.length });
      const card = pcardOn() ? `<a class="dl-row" href="#/desks/card" id="dCard"><span class="dl-name"><b>${esc(t("Личная карта"))}</b><i>${esc(t("Рабочие расходы с личной карты. Видишь только ты"))}</i></span><span class="dl-tags"></span><span class="dl-bal acc2-go">${I.chevron}</span></a>` : "";
      if (!desks.length) { box.innerHTML = `<div class="card empty"><p>${esc(t("Касс пока нет."))}</p></div>${card ? `<div class="card dl">${card}</div>` : ""}`; return; }
      box.innerHTML = `<div class="card dl fade-in">${desks.map((d) => `<button type="button" class="dl-row${d.active ? "" : " off"}" data-dl="${esc(d.id)}">
          <span class="dl-name"><b>${esc(d.name)}</b><i>${esc([d.kind === "collector" ? t("Касса инкассатора") : t("Касса"), coN(d.company_id), ((d.people || []).map((c) => c.name).join(", "))].filter(Boolean).join(" · "))}</i></span>
          <span class="dl-tags">${d.is_main ? `<span class="flag info">${esc(t("Основная"))}</span>` : ""}${d.active ? "" : `<span class="flag idle">${esc(t("закрыта"))}</span>`}${(d.rules || []).length ? `<span class="flag idle" title="${esc(t("Снятия, которые идут в эту кассу"))}">${esc(t("снятий: {n}", { n: d.rules.length }))}</span>` : ""}</span>
          <span class="dl-bal num">${money(d.balance)}<span class="cur">${esc(cur(d.currency))}</span></span></button>`).join("")}${card}</div>`;
      box.onclick = (e) => { const b = e.target.closest("[data-dl]"); if (b) openDeskCard(b.dataset.dl); };
    }
    const respChip = (c) => `<span class="fchip" data-rp="${esc(String(c.id))}"><a class="lbl-link" data-rp-open="${esc(String(c.id))}">${esc(c.name)}</a><button type="button" data-rp-x aria-label="${esc(t("Убрать"))}">×</button></span>`;
    function wireResp(box) {
      const q = $("[data-resp-q]", box);
      const add = (c) => { if (!$(`[data-rp="${c.id}"]`, box)) q.parentElement.insertAdjacentHTML("beforebegin", respChip(c)); q.value = ""; };
      miniSug(q, async (v) => {
        const r = await Api.rpc("cash_people", { q: v }); const l = Array.isArray(r) ? r : [];
        return l.some((c) => c.name.toLowerCase() === v.toLowerCase()) || v.length < 2 ? l : [...l, { id: "", name: v, add: true }];
      }, async (c) => {
        if (!c.add) { add(c); return; }
        try { const id = await Api.rpc("cash_person_add", { p_name: c.name }); add({ id, name: c.name }); toast(t("Физлицо добавлено в «Контрагенты»")); } catch (ex) { toast(errText(ex)); }
      }, (c) => c.add ? { name: t("+ Новое физлицо: {n}", { n: c.name }), sub: "" } : { name: c.name, sub: c.code ? "ІПН " + c.code : t("физлицо") });
      box.onclick = (e) => {
        const x = e.target.closest("[data-rp-x]"); if (x) { x.parentElement.remove(); return; }
        const o = e.target.closest("[data-rp-open]"); if (o) Cps.peek(Number(o.dataset.rpOpen));
      };
    }
    // one desk's card (null: a new desk)
    let deskOne = null;
    function openDeskCard(id) {
      deskOne = id; deskPush = false;
      const d = id ? desks.find((x) => x.id === id) : null;
      if (id && !d) return;
      openDrawer(`<h2 class="d-title">${d ? esc(d.name) : t("Новая касса")}</h2><div id="dPage"></div>`);
      drawDesks(id ? "" : "new");
    }
    // The desk's card over a form (from the arrow next to a «Касса» field); Back returns to the form.
    let deskPush = false;
    async function peekDesk(id) {
      try {
        if (!allDesks.length) await loadDesks();
        if (!companies.length) { const r = await Api.rpc("cash_journal", { p: { from: isoToday(), to: isoToday() } }); companies = (r && r.companies) || []; }
      } catch (ex) { toast(errText(ex)); return; }
      const d = desks.find((x) => x.id === id); if (!d) { toast(t("Карточка недоступна")); return; }
      deskOne = id;
      const html = `<h2 class="d-title">${esc(d.name)}</h2><div id="dPage"></div>`;
      deskPush = $("#drawer").classList.contains("show");
      if (deskPush) pushDrawer(html); else openDrawer(html);
      drawDesks("");
    }
    const deskDone = () => { if (deskPush) { deskPush = false; closeTop(); } else closeDrawer(); };
    function drawDesks(focus) {
      const page = $("#dPage"); if (!page) return;
      const coOpts = (sel) => `<option value="" data-show>${t("МК")}</option>` + companies.map((c) => `<option value="${esc(c.id)}"${sel === c.id ? " selected" : ""}>${esc(c.name)}</option>`).join("");
      const ok = can();
      const form = (d) => `<form class="card desk" data-desk-form="${d ? esc(d.id) : "new"}">
          <div class="field"><label>${t("Название кассы")}</label><input class="input" name="dname" maxlength="80" value="${d ? esc(d.name) : ""}" placeholder="${esc(t("Например: Кременчук"))}"></div>
          <div class="field"><label>${t("Вид кассы")}</label><select class="select input" name="dkind"><option value="main">${t("Касса")}</option><option value="collector"${d && d.kind === "collector" ? " selected" : ""}>${t("Касса инкассатора")}</option></select></div>
          ${d && d.in_1c ? `<div class="field"><label>${t("Где ведётся касса")}</label><div class="field two"><div><select class="select input" name="ledger" data-native ${ok ? "" : "disabled"}><option value="1c">${t("В один-эс")}</option><option value="adonai"${d.adonai_from ? " selected" : ""}>${t("В Адонае")}</option></select></div>
            <div><input class="input" type="date" name="ledger_from" min="${esc(isoToday())}" value="${esc(d.adonai_from || isoToday())}" ${ok ? "" : "disabled"}${d.adonai_from ? "" : " hidden"} aria-label="${esc(t("С какого дня"))}"></div></div>
            <div class="field-note">${esc(d.adonai_from ? t("С {d} документы этой кассы вносят на сайте. В один-эс их второй раз не набирают; зарплата по-прежнему ведомостью в один-эс.", { d: d.adonai_from.split("-").reverse().join(".") }) : t("Документы этой кассы приходят из один-эс. В Адонае их не вносят, чтобы не было двух одинаковых."))}</div></div>` : ""}
          <div class="field"><label>${t("Ответственные")}</label><div class="resp" data-resp="${d ? esc(d.id) : "new"}">${((d && d.people) || []).map(respChip).join("")}<span class="resp-add"><input class="input input-sm" data-resp-q placeholder="${esc(t("Физлицо: имя или ІПН"))}"></span></div></div>
          <div class="field two"><div><label>${t("Организация")}</label><select class="select input" name="company" data-ref="co">${coOpts(d && d.company_id)}</select></div>
            <div><label>${t("Валюта")}</label><select class="select input" name="currency" ${d && Number(d.ops) ? "disabled" : ""}>${["UAH", "USD", "EUR"].map((c) => `<option ${(d ? d.currency : "UAH") === c ? "selected" : ""}>${c}</option>`).join("")}</select></div></div>
          ${d && Number(d.ops) ? `<div class="field-note">${esc(t("Остаток на начало журнала: {sum}. Сейчас в кассе: {now}.", { sum: money(d.opening) + " " + cur(d.currency), now: money(d.balance) + " " + cur(d.currency) }))}</div>`
            : `<div class="field"><label>${t("Сколько денег в кассе сейчас")}</label><input class="input num" name="balance" inputmode="decimal" value="${d ? esc(String(Number(d.opening).toFixed(2)).replace(".", L.decimal)) : ""}" placeholder="0${esc(L.decimal)}00"><div class="field-note">${t("Это остаток на начало журнала.")}</div></div>`}
          ${d ? `<label class="check-row"><input type="checkbox" name="active" ${d.active ? "checked" : ""}> ${t("Касса работает")}</label>` : ""}
          <label class="check-row"><input type="checkbox" name="is_main" ${d && d.is_main ? "checked" : ""}> ${t("Основная касса: сюда сразу приходуются снятия наличных из банка")}</label>
          ${d && (d.rules || []).length ? `<div class="field"><label>${t("Снятия, которые идут в эту кассу")}</label><div class="rules">${d.rules.map((r) => `<span class="fchip"><b>${esc([r.company, r.card ? t("карта {c}", { c: r.card }) : t("счёт …{a}", { a: String(r.account || "").slice(-4) })].filter(Boolean).join(" · "))}</b>${ok ? `<button type="button" data-rule-x="${esc(String(r.id))}" aria-label="${esc(t("Убрать"))}">×</button>` : ""}</span>`).join("")}</div></div>` : ""}
          ${ok ? `<button class="btn btn-primary" type="submit">${d ? t("Сохранить") : t("Добавить кассу")}</button>` : ""}
        </form>`;
      const one = deskOne ? desks.find((x) => x.id === deskOne) : null;
      if (deskOne && !one) { deskDone(); return; }
      page.innerHTML = `<div class="fade-in">${one || ok ? form(one) : ""}</div>`;
      $$("[data-resp]").forEach(wireResp);
      $$("[data-rule-x]").forEach((b) => b.onclick = async (e) => {
        e.preventDefault();
        if (!confirm(t("Убрать это правило? Следующие такие снятия пойдут в основную кассу."))) return;
        try { await Api.rpc("cash_auto_rule_drop", { p: { id: Number(b.dataset.ruleX) } }); toast(t("Правило убрано")); await loadDesks(); drawDesks(); drawDeskList(); } catch (ex) { toast(errText(ex)); }
      });
      $$("[data-desk-form] [name=ledger]").forEach((sel) => sel.onchange = () => { const dt = sel.form.elements.namedItem("ledger_from"); if (dt) dt.hidden = sel.value !== "adonai"; });
      $$("[data-desk-form]").forEach((f) => f.onsubmit = async (e) => {
        e.preventDefault();
        const el = (n) => f.elements.namedItem(n);
        const id = f.dataset.deskForm === "new" ? null : f.dataset.deskForm;
        if (!el("dname").value.trim()) { toast(ERR.bad_name); return; }
        const bal = el("balance") ? num(el("balance").value) : null;
        if (bal !== null && !Number.isFinite(bal)) { toast(t("Остаток — это число")); return; }
        const b = $("button[type=submit]", f); b.disabled = true;
        try {
          await Api.rpc("cash_desk_save", { p: { id, name: el("dname").value, company_id: el("company").value || null, kind: el("dkind").value,
            people: $$("[data-rp]", f).map((c) => Number(c.dataset.rp)),
            currency: el("currency").value, balance: bal === null ? (id ? null : 0) : bal, active: el("active") ? el("active").checked : true, is_main: el("is_main").checked } });
          // Где ведётся касса: один-эс или Адонай (Оля Dec 23). Меняем, только если выбрали другое.
          const lg = el("ledger"), cur = desks.find((x) => x.id === id);
          if (lg && cur) {
            const from = lg.value === "adonai" ? el("ledger_from").value : "";
            if (lg.value !== (cur.adonai_from ? "adonai" : "1c") || (from && from !== cur.adonai_from)) {
              try { await Api.rpc("cash_desk_ledger_set", { p: { desk_id: id, mode: lg.value, from } }); }
              catch (ex) { const m = String(ex && ex.message || ex); toast(m.includes("bad_date") ? t("Выберите сегодняшний или будущий день") : m.includes("already_adonai") ? t("Касса уже ведётся в Адонае. Вернуть в один-эс может только владелец.") : errText(ex)); b.disabled = false; return; }
            }
          }
          toast(t("Касса сохранена")); try { await loadDesks(); } catch (_) { /* keep the old list */ } deskDone(); drawDeskList();
        } catch (ex) { b.disabled = false; toast(errText(ex)); }
      });
      if (focus === "new") setTimeout(() => { const n = $('[data-desk-form="new"] input[name=dname]'); if (n) n.focus(); }, 350);
    }

    /* ---------- «Кассовая книга»: the day's opening, ПКО/РКО, totals, closing, and the cash actually counted ---------- */
    const bk = { desk: "" };
    let book = null, bid = 0;
    const signTxt = (o) => {
      if (!o.signs || !o.signs.length) return `<em class="cj-nosign">${esc(t("без подписи"))}</em>`;
      const nm = SIGN_ROLE(o);
      return `<span class="cb-sg">${o.signs.map((x) => esc(nm[x.role] || x.role)).join(", ")}</span>`;
    };
    async function renderBook(main) {
      if (flt.def) setPer("today"); else if (flt.period === "all") setPer("month");
      if (flt.desks.length > 1) flt.desks = [flt.desks[0]];
      main.innerHTML = `
        <div class="page-head fade-in cash-head">
          <div><h1 class="page-title">${t("Кассовая книга")}</h1><div class="page-sub" id="bSub"></div></div>
          <div class="cash-acts">${can() ? `<button class="btn jb" id="bDesks">${I.cash}${t("Кассы")}</button>` : ""}<a class="btn jb" href="#/cashday">${I.truck || ""}${t("Водители")}</a><button class="btn jb" id="bPrint">${t("Печать")}</button><a class="btn jb jb-wide btn-lit" href="#/cash" aria-pressed="true" title="${esc(t("Вернуться к журналу кассовых документов"))}">${I.clipboard}${t("Кассовая книга")}</a></div>
        </div>
        <div class="r-flt fade-in" id="cFlt"></div>
        <div id="bList"><div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div><div class="sk sk-line"></div></div></div>`;
      try {
        await Promise.all([loadDesks(), points.length ? null : loadPoints()]);
        if (!companies.length) { const r = await Api.rpc("cash_journal", { p: { from: isoToday(), to: isoToday() } }); companies = (r && r.companies) || []; }
      } catch (e) { toast(errText(e)); }
      if (state.route !== "cashbook") return;
      flt.desks = flt.desks.filter((id) => allDesks.some((x) => x.id === id));
      if (!bookDesk()) { $("#bList").innerHTML = `<div class="card empty">${esc(t("Нет касс, к которым у вас есть доступ."))}</div>`; return; }
      drawFilters();
      $("#bPrint").onclick = () => printBook();
      if ($("#bDesks")) $("#bDesks").onclick = () => { location.hash = "#/desks"; };
      $("#bList").onclick = (e) => {
        const f = e.target.closest("[data-fact]"); if (f) { openFact(f.dataset.fact); return; }
        const b = e.target.closest("[data-op]"); if (b) { goDoc(Number(b.dataset.op), bk.desk); }
      };
      await loadBook();
    }
    // the book is one desk: the one chosen in the filter, or the main one
    const bookDesk = () => {
      if (flt.desks.length) return flt.desks[0];
      const act = desks.filter((x) => x.active);
      return ((act.find((x) => x.is_main) || act[0]) || {}).id || "";
    };
    async function loadBook() {
      const my = ++bid;
      bk.desk = bookDesk();
      const p = Object.assign(fltArgs(), { desk: bk.desk });
      if (!p.from) p.from = isoToday();
      if (!p.to) p.to = isoToday();
      const l = $("#bList"); if (l) l.classList.add("al-busy");
      try {
        const r = await Api.rpc("cash_book", { p });
        if (my !== bid || state.route !== "cashbook") return;
        book = r; drawBook();
      } catch (e) { if (my === bid) { $("#bList").innerHTML = `<div class="card empty">${esc(errText(e))}</div>`; } }
      const l2 = $("#bList"); if (l2 && my === bid) l2.classList.remove("al-busy");
    }
    function drawBook() {
      const b = book, c = cur((b.desk && b.desk.currency) || "UAH");
      const range0 = b.from === b.to ? longDate(b.from) : fmtD(b.from) + " – " + fmtD(b.to);
      $("#bSub").textContent = [b.desk && b.desk.name, b.desk && b.desk.company, range0].filter(Boolean).join(" · ");
      const head = `<div class="cb-sum card"><div><span>${esc(t("Остаток на начало"))}</span><b class="num">${money(b.opening)}</b></div>
        <div><span>${esc(t("Приход"))}</span><b class="num pos">${money(b.income)}</b></div><div><span>${esc(t("Расход"))}</span><b class="num neg">${money(b.expense)}</b></div>
        <div><span>${esc(t("Остаток на конец"))}</span><b class="num">${money(b.closing)} ${esc(c)}</b></div></div>
        ${b.by_company ? `<div class="field-note">${esc(t("Остатки посчитаны только по документам выбранной организации. Фактический остаток вводится без отбора по организации."))}</div>`
          : b.filtered ? `<div class="field-note">${esc(t("Показаны документы по отборам. Остатки на начало и конец дня считаются по всей кассе."))}</div>` : ""}`;
      const days = (b.days || []).map((d) => {
        const rows = (d.rows || []).map((o) => `<tr class="${o.auto ? "cj-auto" : ""}" data-op="${o.id}">
          <td class="num">${esc(o.doc_no ? docNo(o.direction === "in" ? "cash_in" : "cash_out", o.doc_no) : o.onec_no || t("Банк") + " " + (o.bank_doc || ""))}</td>
          <td class="num">${esc(kyiv(o.op_at).tm)}</td>
          <td>${esc(o.who || "")}${o.company && !b.by_company ? `<i>${esc(o.company)}</i>` : ""}</td>
          <td class="cb-pur">${esc(o.purpose || "")}</td>
          <td class="num pos">${o.direction === "in" ? money(o.amount) : ""}</td>
          <td class="num neg">${o.direction === "out" ? money(o.amount) : ""}</td>
          <td class="cb-s">${signTxt(o)}</td></tr>`).join("");
        const k = d.count;
        let fact = "";
        if (!b.by_company && !b.filtered) {
          if (k) {
            const df = Math.round((Number(k.counted) - Number(d.closing)) * 100) / 100;
            fact = `<div class="cb-fact"><span>${esc(t("Фактический остаток"))}</span><b class="num">${money(k.counted)}</b>
              ${Math.abs(df) > 0.004 ? `<b class="num neg">${esc(df > 0 ? t("лишние") : t("не хватает"))} ${money(Math.abs(df))}</b>` : `<span class="pos">✓ ${esc(t("сходится"))}</span>`}
              <i>${esc([stamp(k.at), k.who, k.bills ? t("по купюрам") : ""].filter(Boolean).join(" · "))}</i>
              ${can() ? `<button type="button" class="link-btn" data-fact="${esc(d.day)}">${esc(t("Изменить"))}</button>` : ""}</div>`;
          } else {
            fact = `<div class="cb-fact"><span>${esc(t("Фактический остаток"))}</span><em class="faint">${esc(t("не введён"))}</em>${can() ? ` <button type="button" class="btn btn-sm" data-fact="${esc(d.day)}">${esc(t("Внести факт"))}</button>` : ""}</div>`;
          }
        }
        return `<div class="card cb-day"><div class="cb-dh"><b>${esc(longDate(d.day))}</b><span>${esc(t("Остаток на начало"))} <b class="num">${money(d.opening)}</b></span></div>
          ${rows ? `<div class="tbl-wrap"><table class="cb-t"><thead><tr><th>№</th><th>${esc(t("Время"))}</th><th>${esc(t("От кого / кому"))}</th><th>${esc(t("Основание"))}</th><th class="num">${esc(t("Приход"))}</th><th class="num">${esc(t("Расход"))}</th><th>${esc(t("Подписи"))}</th></tr></thead><tbody>${rows}</tbody>
          <tfoot><tr><td colspan="4">${esc(t("Итого за день"))}</td><td class="num pos">${money(d.income)}</td><td class="num neg">${money(d.expense)}</td><td></td></tr></tfoot></table></div>` : `<div class="faint cb-none">${esc(t("Документов за день нет"))}</div>`}
          <div class="cb-dh cb-end"><span></span><span>${esc(t("Остаток на конец"))} <b class="num">${money(d.closing)} ${esc(c)}</b></span></div>${fact}</div>`;
      }).join("");
      $("#bList").innerHTML = head + (days || `<div class="card empty">${esc(t("За этот период документов нет"))}</div>`);
    }
    function openFact(day) {
      const d = ((book && book.days) || []).find((x) => x.day === day); if (!d) return;
      const k = d.count, c = cur((book.desk && book.desk.currency) || "UAH");
      openDrawer(`<h2 class="d-title">${esc(t("Фактический остаток"))} · ${esc(longDate(day))}</h2>
        <div class="cnt-lead">${esc(t("Введите остаток в кассе по купюрам. Внесённый факт фиксируется и не зависит от правок в документах."))}</div>
        <form id="fxForm" class="cf" autocomplete="off">
          <div class="cnt-summary">
            <div class="cnt-book"><span>${esc(t("По книге на конец дня"))}</span><b class="num">${money(d.closing)} ${esc(c)}</b></div>
            <div class="cnt-book cnt-fact-line"><span>${esc(t("Факт по купюрам"))}</span><b class="num" id="fxFactSum">0${esc(L.decimal)}00 ${esc(c)}</b></div>
          </div>
          <div class="field">
            ${billsBlock("fxBills", k && k.bills, true, true)}
            <label class="cnt-empty-chk"><input type="checkbox" id="fxEmpty"><span>${esc(t("В кассе пусто (ровно 0"))} ${esc(c)})</span></label>
            <div class="field-note cf-diff cnt-diff-box hidden" id="fxDiff"></div>
          </div>
          <div class="field"><label for="fxNote">${t("Комментарий")}</label><input class="input" id="fxNote" maxlength="300" value="${esc((k && k.note) || "")}"></div>
          <div class="d-actions"><button class="btn btn-primary" type="submit">${t("Зафиксировать факт")}</button></div>
        </form>`);
      const emptyChk = $("#fxEmpty"), factEl = $("#fxFactSum"), diffBox = $("#fxDiff"), billsEl = $("#fxBills");
      let br = { bills: {}, sum: 0, any: false, bad: false };
      const diff = () => {
        const isEmpty = !!(emptyChk && emptyChk.checked);
        const ready = isEmpty || br.any;
        const a = isEmpty ? 0 : br.sum;
        if (factEl) factEl.textContent = `${money(a)} ${c}`;
        diffBox.classList.toggle("hidden", !ready);
        if (!ready) return;
        const df = Math.round((a - Number(d.closing)) * 100) / 100;
        diffBox.classList.toggle("bad", Math.abs(df) >= 0.005);
        diffBox.classList.toggle("is-short", df < -0.004);
        diffBox.classList.toggle("is-over", df > 0.004);
        diffBox.innerHTML = Math.abs(df) < 0.005
          ? `<span>${esc(t("Сходится с книгой"))}</span><b class="num">✓ 0${esc(L.decimal)}00 ${esc(c)}</b>`
          : `<span>${esc(df < 0 ? t("Недостача") : t("Излишек"))}</span><b class="num">${df < 0 ? "−" : "+"}${money(Math.abs(df))} ${esc(c)}</b>`;
      };
      wireBills(billsEl, (r) => { br = r; if (r.any && emptyChk && emptyChk.checked) emptyChk.checked = false; diff(); });
      if (emptyChk) {
        emptyChk.onchange = () => {
          if (emptyChk.checked) {
            $$("[data-den]", billsEl).forEach((i) => { i.value = ""; });
            billsEl.dispatchEvent(new Event("input"));
          }
          diff();
        };
      }
      diff();
      $("#fxForm").onsubmit = async (e) => {
        e.preventDefault();
        const isEmpty = !!(emptyChk && emptyChk.checked);
        if (!isEmpty && br.bad) { toast(ERR.bad_bills); return; }
        if (!isEmpty && !br.any) { toast(ERR.need_bills); return; }
        const p = { desk_id: book.desk.id, bills: isEmpty ? null : br.bills, empty_desk: isEmpty, require_bills: true, note: $("#fxNote").value.trim() };
        if (day !== isoToday()) p.at = new Date(Date.parse(toIso(day, "23:59")) + 59000).toISOString();
        const btn = $("button[type=submit]", e.target); btn.disabled = true;
        try { await Api.rpc("cash_count_save", { p }); closeDrawer(); toast(t("Фактический остаток зафиксирован")); await loadBook(); }
        catch (ex) { btn.disabled = false; toast(errText(ex)); }
      };
    }
    async function printBook() {
      const b = book; if (!b) return;
      const ids = []; (b.days || []).forEach((d) => (d.rows || []).forEach((o) => { if (o.signs && o.signs.length && ids.length < 600) ids.push(o.id); }));
      let sg = [];
      if (ids.length) { try { sg = (await Api.rpc("cash_op_signs", { p: { ops: ids } })) || []; } catch (_) { /* print without them */ } }
      const im = (op, role) => { const x = sg.find((v) => String(v.op) === String(op) && v.role === role); return x ? `<img class="sg" src="${esc(x.image)}" alt="">` : ""; };
      const pages = (b.days || []).map((d) => `<div class="page"><h1>${esc(t("Лист кассовой книги"))} · ${esc(longDate(d.day))}</h1>
        <div class="muted">${esc(t("Касса"))}: ${esc((b.desk && b.desk.name) || "")}${b.desk && b.desk.company ? " · " + esc(b.desk.company) : ""}</div>
        <table><tr><th>№</th><th>${esc(t("От кого / кому"))}</th><th>${esc(t("Основание"))}</th><th>${esc(t("Приход"))}</th><th>${esc(t("Расход"))}</th><th>${esc(t("Подписи"))}</th></tr>
        <tr><td colspan="3" class="b">${esc(t("Остаток на начало дня"))}</td><td class="r b" colspan="2">${money(d.opening)}</td><td></td></tr>
        ${(d.rows || []).map((o) => `<tr><td>${esc(o.doc_no ? docNo(o.direction === "in" ? "cash_in" : "cash_out", o.doc_no) : o.onec_no || t("Банк") + " " + (o.bank_doc || ""))}</td><td>${esc(o.who || "")}</td><td>${esc(o.purpose || "")}</td>
          <td class="r">${o.direction === "in" ? money(o.amount) : ""}</td><td class="r">${o.direction === "out" ? money(o.amount) : ""}</td><td>${im(o.id, "party")}${im(o.id, "cashier")}${o.signs && o.signs.length ? "" : `<span class="muted">${esc(t("без подписи"))}</span>`}</td></tr>`).join("")}
        <tr><td colspan="3" class="b">${esc(t("Итого за день"))}</td><td class="r b">${money(d.income)}</td><td class="r b">${money(d.expense)}</td><td></td></tr>
        <tr><td colspan="3" class="b">${esc(t("Остаток на конец дня"))}</td><td class="r b" colspan="2">${money(d.closing)}</td><td></td></tr>
        ${d.count && !b.by_company && !b.filtered ? `<tr><td colspan="3">${esc(t("Фактический остаток"))}</td><td class="r" colspan="2">${money(d.count.counted)}</td><td class="${Math.abs(Number(d.count.counted) - Number(d.closing)) > 0.004 ? "red" : ""}">${Math.abs(Number(d.count.counted) - Number(d.closing)) > 0.004 ? esc(t("разница")) + " " + money(Number(d.count.counted) - Number(d.closing)) : "✓"}</td></tr>` : ""}</table>
        <p>${esc(t("Кассир"))}: <span class="line">&nbsp;</span> &nbsp; ${esc(t("Бухгалтер"))}: <span class="line">&nbsp;</span></p></div>`).join("");
      printDocs(pages || `<p>${esc(t("За этот период документов нет"))}</p>`, t("Кассовая книга"));
    }

    return { render, renderDesks, renderBook, renderDay, renderHome, homeOk, refreshHome: () => (homeX ? homeX.load() : null), goDoc, peekDesk };
  })();

  /* ================= HANDOVER («Сдача выручки»): the seller enters what went to the collector ================= */
  // a point's label: its bank name and the town the bank lists for its terminal
  const ptLabel = (p) => p ? (p.city ? `${p.name} · ${p.city}` : p.name) : "";
  const ptOpts = (pts, sel) => {
    const by = new Map(); pts.forEach((p) => { const c = p.city || ""; if (!by.has(c)) by.set(c, []); by.get(c).push(p); });
    const o = (p) => `<option value="${esc(p.id)}"${p.id === sel ? " selected" : ""}>${esc(p.name)}</option>`;
    return by.size < 2 ? pts.map((p) => `<option value="${esc(p.id)}"${p.id === sel ? " selected" : ""}>${esc(ptLabel(p))}</option>`).join("")
      : [...by].map(([c, l]) => c ? `<optgroup label="${esc(c)}">${l.map(o).join("")}</optgroup>` : l.map(o).join("")).join("");
  };

  /* ================= REPORTS: «Подотчётные лица» and «Затраты» ================= */
  const Reports = (() => {
    const st = { tab: "acc", per: "year", from: "", to: "", company: "", desk: "", acc: "", gco: "" };
    const PER = [["month", t("Этот месяц")], ["prev", t("Прошлый месяц")], ["year", t("Этот год")], ["pyear", t("Прошлый год")]];
    const range = (p) => {
      const td = isoToday(), y = td.slice(0, 4), m1 = td.slice(0, 7) + "-01";
      return p === "month" ? [m1, td] : p === "prev" ? [addDays(m1, -1).slice(0, 7) + "-01", addDays(m1, -1)]
        : p === "pyear" ? [(Number(y) - 1) + "-01-01", (Number(y) - 1) + "-12-31"] : [y + "-01-01", td];
    };
    const setPer = (p) => { st.per = p; if (p !== "custom") [st.from, st.to] = range(p); };
    setPer(st.per);
    const ERR = { seq_busy: t("Восстановление последовательности уже идёт."), bad_from: t("Проверьте дату: она не может быть пустой или будущей."), forbidden: t("Нет прав на это действие."), not_allowed: t("Нет прав на это действие."), bad_period: t("Выберите период не длиннее двух лет."), bad_item: t("Выберите статью затрат."), not_found: t("Запись не найдена. Обновите страницу.") };
    const errText = (e) => { const m = String((e && e.message) || ""); const k = Object.keys(ERR).find((x) => m.includes(x)); return k ? ERR[k] : /fetch|network/i.test(m) ? t("Нет связи с сервером. Проверьте интернет.") : t("Не получилось. Попробуйте ещё раз."); };
    const n0 = (v) => { const x = Math.round(Number(v) || 0); return x ? nf0.format(x) : "—"; };
    const KP = new Intl.DateTimeFormat("en-CA", { timeZone: KYIV, year: "numeric", month: "2-digit", day: "2-digit" });
    const dOf = (ts) => KP.format(new Date(ts));
    const MON = [t("янв"), t("фев"), t("мар"), t("апр"), t("май"), t("июн"), t("июл"), t("авг"), t("сен"), t("окт"), t("ноя"), t("дек")];
    const monName = (m) => MON[Number(m.slice(5, 7)) - 1] + " " + m.slice(2, 4);
    let main = null, rid = 0, cost = null, acc = null, gl = null, seq = null, seqT = 0;
    const glOpen = new Set();

    async function render(m) {
      main = m;
      const go = window.donaiGo && donaiGo("reports"); if (go) { if (go.tab) st.tab = go.tab; if (go.from) { setPer("custom"); st.from = go.from; st.to = go.to; } }
      if (/^#\/reports\/debts/.test(location.hash)) st.tab = "debts";
      main.innerHTML = `<div class="page-head fade-in"><div><h1 class="page-title">${t("Отчёты")}</h1></div></div>
        <div class="r-flt fade-in" id="rFlt"></div>
        <div id="rBody"><div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div></div></div>`;
      drawFlt(); await reload();
    }
    function drawFlt() {
      const opt = (v, l, c) => `<option value="${esc(v)}"${String(c) === String(v) ? " selected" : ""}>${esc(l)}</option>`;
      const comps = (cost && cost.companies) || [], dks = (cost && cost.desks) || [], gcomps = (gl && gl.companies) || comps;
      const tabs = `<div class="seg seg-sm" id="rTab">${[["acc", t("Подотчётные лица")], ["cost", t("Затраты")], ["gl", t("Оборотно-сальдовая ведомость")], ["debts", t("Задолженность контрагентов")], ...(accView("cash.journal") ? [["drivers", t("Водители")]] : [])].map(([k, n]) => `<button type="button" data-k="${k}" class="${st.tab === k ? "on" : ""}">${esc(n)}</button>`).join("")}</div>`;
      if (st.tab === "drivers") {  // чеки водителей и отчёт по ним (assets/cash-day.js): свои даты и касса
        $("#rFlt").innerHTML = tabs;
        $("#rTab").onclick = (e) => { const b = e.target.closest("[data-k]"); if (!b || b.dataset.k === st.tab) return; st.tab = b.dataset.k; drawFlt(); reload(); };
        return;
      }
      // «Задолженность контрагентов» (assets/debts.js, Оля 22.12.2026): на дату, свои отборы
      if (st.tab === "debts") {
        $("#rFlt").innerHTML = tabs + `<span class="r-flt rd-flt" id="rdFlt"></span>`;
        $("#rTab").onclick = (e) => { const b = e.target.closest("[data-k]"); if (!b || b.dataset.k === st.tab) return; st.tab = b.dataset.k; drawFlt(); reload(); };
        return;
      }
      $("#rFlt").innerHTML = tabs + `
        <select class="sel-sm" id="rPer">${PER.map(([k, n]) => opt(k, n, st.per)).join("")}${opt("custom", t("Свои даты"), st.per)}</select>${dateRange("rDates", st.from, st.to)}
        ${st.tab === "cost" ? `<select class="sel-sm" id="rCo">${opt("", t("Все организации"), st.company)}${comps.map((c) => opt(c.id, c.name, st.company)).join("")}</select>
          <select class="sel-sm" id="rDesk">${opt("", t("Банк и все кассы"), st.desk)}${dks.map((d) => opt(d.id, t("Касса") + " " + d.name, st.desk)).join("")}</select>
          <select class="sel-sm" id="rAcc">${opt("", t("Учёт: все"), st.acc)}${opt("both", t("Бух и Упр"), st.acc)}${opt("mgmt", t("Только Упр"), st.acc)}</select>` : ""}
        ${st.tab === "gl" ? `<select class="sel-sm" id="rGco">${opt("", t("Все организации"), st.gco)}${gcomps.map((c) => opt(c.id, c.name, st.gco)).join("")}</select>` : ""}`;
      $("#rTab").onclick = (e) => { const b = e.target.closest("[data-k]"); if (!b || b.dataset.k === st.tab) return; st.tab = b.dataset.k; drawFlt(); reload(); };
      $("#rPer").onchange = (e) => { setPer(e.target.value); drawFlt(); reload(); };
      wireRange("rDates", (k, v) => { st[k] = v; st.per = "custom"; $("#rPer").value = "custom"; reload(); });
      if ($("#rCo")) $("#rCo").onchange = (e) => { st.company = e.target.value; reload(); };
      if ($("#rDesk")) $("#rDesk").onchange = (e) => { st.desk = e.target.value; reload(); };
      if ($("#rAcc")) $("#rAcc").onchange = (e) => { st.acc = e.target.value; reload(); };
      if ($("#rGco")) $("#rGco").onchange = (e) => { st.gco = e.target.value; reload(); };
    }
    const args = () => { const p = { from: st.from, to: st.to }; if (st.tab === "cost") { if (st.company) p.company = st.company; if (st.desk) p.desk = st.desk; if (st.acc) p.acc = st.acc; } if (st.tab === "gl" && st.gco) p.company = st.gco; return p; };
    async function reload() {
      const my = ++rid, box = $("#rBody"); box.onclick = null;
      if (st.tab === "drivers") return Cash.renderDay(box, true);
      if (st.tab === "debts") {
        if (window.adonaiDebts) window.adonaiDebts($("#rdFlt"), box, { Api, esc, isoToday, cpPeek: (id) => Cps.peek(id) });
        else box.innerHTML = `<div class="card empty"><p>${esc(t("Обновите страницу."))}</p></div>`;
        return;
      }
      try {
        if (st.tab === "acc") { const r = await Api.rpc("report_accountable", { p: args() }); if (my !== rid) return; acc = r; drawAcc(); }
        else if (st.tab === "gl") { $("#rBody").innerHTML = `<div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div><div class="sk sk-line"></div></div>`; const had = !!gl; const [r, sq] = await Promise.all([Api.rpc("report_gl", { p: args() }), Api.rpc("gl_seq_status").catch(() => null)]); if (my !== rid) return; gl = r; seq = sq; if (!had) drawFlt(); drawGl(); }
        else { const had = !!cost; const r = await Api.rpc("report_costs", { p: args() }); if (my !== rid) return; cost = r; if (!had) drawFlt(); drawCost(); }
      } catch (e) { if (my === rid) box.innerHTML = `<div class="card empty"><p>${esc(errText(e))}</p></div>`; }
    }

    /* ---------- «Подотчётные лица»: who took money for expenses, how much they accounted for, what is still owed ---------- */
    function drawAcc() {
      const rows = (acc && acc.people) || [], box = $("#rBody");
      if (!rows.length) { box.innerHTML = `<div class="card empty"><div class="big">${I.cash}</div><h3>${t("За этот период под отчёт никому не выдавали")}</h3><p>${esc(t("В «Кассе» выберите РКО «Выдача подотчётному лицу»."))}</p></div>`; return; }
      const sum = (k) => rows.reduce((a, r) => a + Number(r[k] || 0), 0);
      const line = (r, tot) => `<${tot ? "div" : "button type=\"button\""} class="rp-row${tot ? " rp-tot" : ""}"${tot ? "" : ` data-p="${esc(r.id)}"`}><span class="rp-n">${tot ? esc(t("Итого")) : esc(r.name)}</span>${["opening", "issued", "reported", "returned"].map((k) => `<span class="num">${n0(r[k])}</span>`).join("")}<b class="num ${Number(r.closing) > 0 ? "neg" : ""}">${n0(r.closing)}</b></${tot ? "div" : "button"}>`;
      box.innerHTML = `<div class="card rp fade-in"><div class="rp-row rp-hd"><span class="rp-n">${t("Подотчётное лицо")}</span><span>${t("Долг на начало")}</span><span>${t("Выдано")}</span><span>${t("Отчитался")}</span><span>${t("Вернул")}</span><span>${t("Долг")}</span></div>
        ${rows.map((r) => line(r)).join("")}${rows.length > 1 ? line({ opening: sum("opening"), issued: sum("issued"), reported: sum("reported"), returned: sum("returned"), closing: sum("closing") }, true) : ""}
        ${acc.since_1c ? `<p class="muted rp-note">${esc(t("Из один-эс взяты выдачи, возвраты и авансовые отчёты с {d}. Долги за прошлые годы сюда не входят. Минус в столбце «Долг»: человек отчитался больше, чем получил.", { d: fmtD(acc.since_1c) }))}</p>` : ""}</div>`;
      box.onclick = (e) => { const b = e.target.closest("[data-p]"); if (b) openPerson(rows.find((r) => String(r.id) === b.dataset.p)); };
    }
    async function openPerson(r) {
      if (!r) return;
      openDrawer(`<h2 class="d-title">${esc(r.name)}</h2><div class="d-sub">${esc(fmtD(st.from))} – ${esc(fmtD(st.to))} · ${esc(t("долг {d}", { d: money(r.closing) }))}</div><div id="rpDocs"><div class="sk sk-line"></div></div>
        ${r.cp ? `<div class="d-actions"><button type="button" class="btn" id="rpCard">${t("Карточка контрагента")}</button></div>` : ""}`);
      if (r.cp) $("#rpCard").onclick = () => Cps.peek(r.cp);
      let d;
      try { d = await Api.rpc("report_accountable", { p: { from: st.from, to: st.to, person: r.id } }); } catch (e) { $("#rpDocs").innerHTML = `<p class="muted">${esc(errText(e))}</p>`; return; }
      const docs = (d && d.docs) || [], go = canSee(state.role, "cash");
      $("#rpDocs").innerHTML = docs.length ? docs.map((x) => {
        if (x.kind === "report_1c" || x.kind === "report_site") return `<div class="rp-doc"><span class="num">${esc(fmtD(dOf(x.at)))}</span><span class="rp-dw"><b>${esc(t("Авансовый отчёт"))} ${esc(x.onec_no || "")}${x.kind === "report_site" ? " (сайт)" : ""}</b>${x.note ? `<i>${esc(x.note)}</i>` : ""}${(x.advance || []).map((l) => `<i>${esc(l.item_name || l.who || l.note || "—")} ${money(l.amount)}${l.note && l.item_name ? " · " + esc(l.note) : ""}</i>`).join("")}</span><b class="num">${money(x.amount)}</b></div>`;
        const out = x.kind === "accountable", left = out ? Math.round((Number(x.amount) - Number(x.advance_sum || 0)) * 100) / 100 : 0;
        return `<${go ? `button type="button" data-doc="${x.id}" data-desk="${esc(x.desk_id || "")}"` : "div"} class="rp-doc"><span class="num">${esc(fmtD(dOf(x.at)))}</span>
          <span class="rp-dw"><b>${esc(x.doc_no ? docNo(out ? "cash_out" : "cash_in", x.doc_no) : x.onec_no || "")} · ${esc(out ? t("Выдано") : t("Вернул"))}</b><i>${esc(x.desk)}${out ? " · " + esc(left > 0 ? t("не закрыто {d}", { d: money(left) }) : t("закрыт")) : ""}</i>
          ${(x.advance || []).map((l) => `<i>${esc(l.item_name)} ${money(l.amount)}${l.note ? " · " + esc(l.note) : ""}</i>`).join("")}</span>
          <b class="num">${out ? "−" : "+"}${money(x.amount)}</b></${go ? "button" : "div"}>`;
      }).join("") : `<p class="muted">${esc(t("За этот период документов нет."))}</p>`;
      $("#rpDocs").onclick = (e) => { const b = e.target.closest("[data-doc]"); if (!b) return; const x = docs.find((y) => String(y.id) === b.dataset.doc); closeDrawer(); Cash.goDoc(Number(x.id), x.desk_id, x.doc_no || x.onec_no); };
    }

    /* ---------- «Затраты»: cost items by month, from the cash desks, advance reports and bank payments ---------- */
    function months() {
      const out = []; if (!st.from || !st.to) return out;
      let y = Number(st.from.slice(0, 4)), m = Number(st.from.slice(5, 7));
      const ey = Number(st.to.slice(0, 4)), em = Number(st.to.slice(5, 7));
      while ((y < ey || (y === ey && m <= em)) && out.length < 27) { out.push(y + "-" + String(m).padStart(2, "0")); m++; if (m > 12) { m = 1; y++; } }
      return out;
    }
    const iName = (i) => i ? t(i.name) : t("Без статьи");
    function drawCost() {
      const box = $("#rBody"), items = (cost && cost.items) || [], cells = (cost && cost.cells) || [], mons = months();
      const byItem = new Map(items.map((i) => [i.id, i]));
      const val = {}; const add = (k, m, v) => { val[k] = val[k] || {}; val[k][m] = (val[k][m] || 0) + v; val[k].t = (val[k].t || 0) + v; };
      cells.forEach((c) => {
        const i = byItem.get(c.item), v = Number(c.sum);
        if (i && !i.in_costs) { add("noncost", c.mon, v); add(String(i.id), c.mon, v); return; }
        add(c.item == null ? "none" : String(c.item), c.mon, v);
        if (i) add("g:" + i.grp, c.mon, v);
        add("all", c.mon, v);
      });
      const grps = []; items.filter((i) => i.in_costs).forEach((i) => { if (!grps.includes(i.grp)) grps.push(i.grp); });
      const cellsOf = (k) => mons.map((m) => { const v = val[k] && val[k][m]; return v ? `<button type="button" class="num rc-c" data-k="${esc(k)}" data-m="${m}">${n0(v)}</button>` : `<span class="num rc-c">—</span>`; }).join("")
        + `<button type="button" class="num rc-c rc-t" data-k="${esc(k)}" data-m=""${val[k] && val[k].t ? "" : " disabled"}>${n0(val[k] && val[k].t)}</button>`;
      const row = (k, name, cls) => `<div class="rc-row ${cls || ""}"><span class="rc-n" title="${esc(name)}">${esc(name)}</span>${cellsOf(k)}</div>`;
      let html = "";
      grps.forEach((g) => {
        const its = items.filter((i) => i.in_costs && i.grp === g && val[String(i.id)]);
        if (!its.length) return;
        html += row("g:" + g, t(g), "rc-g") + its.map((i) => row(String(i.id), t(i.name), "rc-i")).join("");
      });
      if (val.none) html += row("none", t("Без статьи"), "rc-g rc-none");
      // «Из них ФОП»: срез тех же документов и плата через табель (уже внутри зарплаты); к «Всего затрат» не прибавляется
      ((cost && cost.fop) || []).concat((cost && cost.fop_sheet) || []).forEach((c) => add("f:all", c.mon, Number(c.sum)));
      const grid = `fit-content(260px) repeat(${mons.length + 1}, minmax(64px, 1fr))`;
      box.innerHTML = `<div class="card rc fade-in"><div class="rc-scroll"><div class="rc-tab">
          <div class="rc-row rc-hd"><span class="rc-n">${t("Статья затрат")}</span>${mons.map((m) => `<span class="num">${esc(monName(m))}</span>`).join("")}<span class="num">${t("Итого")}</span></div>
          ${html || `<div class="rc-row"><span class="rc-n muted">${esc(t("За этот период затрат нет."))}</span></div>`}
          ${row("all", t("Всего затрат"), "rc-tot")}
          ${val["f:all"] ? row("f:all", t("Из них ФОП"), "rc-nc") : ""}
          ${val.noncost ? row("noncost", t("Не затраты"), "rc-nc") + items.filter((i) => !i.in_costs && val[String(i.id)]).map((i) => row(String(i.id), t(i.name), "rc-nc rc-i")).join("") : ""}
        </div></div>
        <p class="muted rc-note">${esc(t("Банк: исходящие платежи, без переводов между своими счетами и снятия наличных. Касса: РКО поставщику, зарплата, прочий расход. Подотчёт: строки авансовых отчётов. Комиссия за оплату картой: банк удерживает её сам, сумма взята из его зачислений. Товары попадут в затраты как себестоимость, когда появится склад."))}</p></div>`;
      box.querySelector(".rc-tab").style.gridTemplateColumns = grid; // правила сайта не пускают style="" в разметке
      box.onclick = (e) => { const b = e.target.closest("[data-k]"); if (b && !b.disabled) openCell(b.dataset.k, b.dataset.m); };
    }
    const SRC = { bank: t("Банк"), cash: t("Касса"), adv: t("Подотчёт"), fee: t("Банк") };
    const FOPS = { all: t("Из них ФОП"), tax: t("Налоги за самих ФОП"), bank: t("Банк счетов ФОП"), pay: t("Плата за ФОП из кассы") };
    // ext — тот же список с Главной (assets/cost-home.js): свои даты и свой отчёт, после правки обновляется блок, а не эта страница
    async function openCell(k, m, ext) {
      const src = ext ? ext.cost : cost, base = ext ? { from: ext.from, to: ext.to } : args();
      const items = (src && src.items) || [], byItem = new Map(items.map((i) => [String(i.id), i]));
      const title = k === "all" ? t("Всего затрат") : k === "none" ? t("Без статьи") : k === "noncost" ? t("Не затраты") : k.startsWith("g:") ? t(k.slice(2)) : k.startsWith("f:") ? FOPS[k.slice(2)] || "" : iName(byItem.get(k));
      const sheet = k === "f:all" ? ((src && src.fop_sheet) || []).filter((x) => !m || x.mon === m) : [];
      openDrawer(`<h2 class="d-title">${esc(title)}</h2><div class="d-sub">${esc(m ? monName(m) : fmtD(base.from) + " – " + fmtD(base.to))}</div><div id="rcDocs"><div class="sk sk-line"></div><div class="sk sk-line"></div></div>`);
      let rows;
      try { rows = await Api.rpc("report_costs", { p: { ...base, item: k, month: m || "" } }); } catch (e) { $("#rcDocs").innerHTML = `<p class="muted">${esc(errText(e))}</p>`; return; }
      rows = Array.isArray(rows) ? rows : [];
      const opts = (sel) => `<option value="">${esc(t("Выберите статью"))}</option>` + items.filter((i) => i.active || String(i.id) === String(sel)).map((i) => `<option value="${i.id}"${String(i.id) === String(sel) ? " selected" : ""}>${esc(t(i.name))}</option>`).join("");
      const total = rows.reduce((a, r) => a + Number(r.amount), 0);
      // комиссия за оплату картой: строка на организацию и месяц, отдельного платежа у банка нет — статью не меняют, открывать нечего
      const feeRow = (r) => { const c = (String(r.purpose || "").match(/\d+/) || [])[0]; return `<div class="rc-doc"><span class="num">${esc(monName(dOf(r.at).slice(0, 7)))}</span><span class="rc-dw"><b>${esc(t("Банк удержал с оплат картой"))}</b><i>${esc(r.company || "")}</i>${c ? `<i>${esc(t("Зачислений: {n}", { n: c }))}</i>` : ""}</span><b class="num">${money(r.amount)}</b></div>`; };
      const docLbl = (r) => r.src === "bank" ? t("Банк") + " " + (r.doc || "") : r.doc ? docNo("cash_out", r.doc) : r.onec_no || "";
      $("#rcDocs").innerHTML = `<div class="rc-dsum"><span>${rows.length} ${esc(pl("документ|документа|документов", rows.length))}${rows.length >= 500 ? " " + esc(t("(показаны первые 500)")) : ""}</span><b class="num">${money(total)}</b></div>
        ${sheet.length ? `<div class="rc-dsum"><span>${esc(t("Плата через табель, уже внутри зарплаты: {n} чел.", { n: sheet[sheet.length - 1].people }))}</span><b class="num">${money(sheet.reduce((a, x) => a + Number(x.sum), 0))}</b></div>` : ""}
        ${rows.map((r, n) => r.src === "fee" ? feeRow(r) : `<div class="rc-doc"><span class="num">${esc(fmtD(dOf(r.at)))}</span>
          <span class="rc-dw"><a href="#" data-open="${n}"><b>${esc(SRC[r.src])} · ${esc(docLbl(r))}</b></a><i>${esc(r.who || "")}${r.company ? " · " + esc(r.company) : ""}${r.place && r.src !== "bank" ? " · " + esc(r.place) : ""}</i>${r.purpose ? `<i class="rc-pur">${esc(r.purpose)}</i>` : ""}
          ${r.src === "adv" ? `<i>${esc(iName(byItem.get(String(r.item_id))))}</i>` : `<span class="rc-as"><select class="select input input-sm" data-as="${n}">${opts(r.item_id)}</select>${r.counterparty_id ? `<label class="check-row"><input type="checkbox" data-rem="${n}" checked> <span>${esc(t("запомнить для контрагента"))}</span></label>` : ""}</span>`}</span>
          <b class="num">${money(r.amount)}</b></div>`).join("")}`;
      const box = $("#rcDocs");
      box.onchange = async (e) => {
        const s = e.target.closest("[data-as]"); if (!s || !s.value) return;
        const r = rows[Number(s.dataset.as)], rem = $(`[data-rem="${s.dataset.as}"]`, box);
        s.disabled = true;
        try { await Api.rpc("cost_assign", { p: { src: r.src, id: r.id, item: Number(s.value), remember: !!(rem && rem.checked) } }); r.item_id = Number(s.value); drawerDirty = false; toast(rem && rem.checked ? t("Статья сохранена и запомнена для контрагента") : t("Статья сохранена")); if (ext) ext.done(); else reload(); }
        catch (ex) { toast(errText(ex)); }
        s.disabled = false;
      };
      box.onclick = (e) => {
        const a = e.target.closest("[data-open]"); if (!a) return; e.preventDefault();
        const r = rows[Number(a.dataset.open)];
        if (r.src === "bank") { if (canSee(state.role, "bank") && r.account) { closeDrawer(); location.hash = "#/bank/" + encodeURIComponent(r.account); } return; }
        if (canSee(state.role, "cash")) { closeDrawer(); Cash.goDoc(r.op_id, r.desk_id, r.doc); }
      };
    }
    /* ---------- «Оборотно-сальдовая ведомость»: balances and turnover by account, from the postings of «Бух» documents ---------- */
    const glName = (r) => r[L.lang] || r.ru || r.uk || "";
    function seqBar() {
      clearTimeout(seqT);
      if (!seq) return "";
      if (seq.running) {
        seqT = setTimeout(async () => { if (!main || !document.body.contains(main) || st.tab !== "gl") return; try { const s2 = await Api.rpc("gl_seq_status"); if (s2 && !s2.running) { seq = s2; reload(); } else { seq = s2 || seq; seqT = 0; drawGl(); } } catch (_) { drawGl(); } }, 15000);
        return `<div class="seq-bar run"><span class="spin-sm"></span><span>${esc(t("Восстанавливаю последовательность с {d}…", { d: fmtD(seq.run_from) }))}${seq.pct == null ? "" : ` <b class="num">${Number(seq.pct)}%</b>`}</span></div>`;
      }
      if (!seq.broken_from && !seq.can) return "";
      const d0 = seq.broken_from || st.from;
      const btn = seq.can ? `<label class="seq-d"><span>${t("с")}</span><input type="date" id="seqFrom" value="${esc(d0)}"></label><button type="button" class="btn btn-sm${seq.broken_from ? " btn-primary" : ""}" id="seqGo">${t("Восстановить последовательность")}</button>` : "";
      return seq.broken_from
        ? `<div class="seq-bar warn"><span>${esc(t("Последовательность проводок нарушена с {d}. Отчёт может быть неточным.", { d: fmtD(seq.broken_from) }))}</span>${btn}</div>`
        : `<div class="seq-bar">${btn}</div>`;
    }
    function bindSeq() {
      const go = $("#seqGo"); if (!go) return;
      go.onclick = async () => {
        const from = ($("#seqFrom") || {}).value; if (!from) return;
        go.disabled = true;
        try { await Api.rpc("gl_seq_restore", { p: { from } }); toast(t("Восстановление последовательности начато")); seq = await Api.rpc("gl_seq_status").catch(() => ({ running: true, run_from: from })); drawGl(); }
        catch (e) { toast(errText(e)); go.disabled = false; }
      };
    }
    function drawGl() {
      const box = $("#rBody"), all = (gl && gl.rows) || [];
      const K = ["od", "oc", "td", "tc", "cd", "cc"];
      const nz = (r) => K.some((k) => Math.abs(Number(r[k]) || 0) >= 0.005);
      const tops = all.filter((r) => r.is_top && nz(r));
      if (!tops.length) { box.innerHTML = seqBar() + `<div class="card empty"><div class="big">${I.chart}</div><h3>${t("За этот период проводок нет")}</h3><p>${esc(t("Проводки делают документы банка и кассы с учётом «Бух и Упр»."))}</p></div>`; bindSeq(); return; }
      const tot = {}; K.forEach((k) => { tot[k] = tops.reduce((a, r) => a + Number(r[k] || 0), 0); });
      const cells = (r, code) => K.map((k) => { const v = Number(r[k]) || 0; return Math.abs(v) < 0.005 ? `<span class="num rc-c">—</span>` : code ? `<button type="button" class="num rc-c" data-gl="${esc(code)}">${money(v)}</button>` : `<span class="num rc-c">${money(v)}</span>`; }).join("");
      const line = (r) => {
        const sub = !r.is_top, open = glOpen.has(r.code);
        return `<div class="rc-row ${sub ? "rc-i" : "rc-g"}"><span class="rc-n gl-n" title="${esc(r.code + " " + glName(r))}">${r.has_sub ? `<button type="button" class="gl-tg" data-tg="${esc(r.code)}" aria-label="${esc(open ? t("Свернуть") : t("Развернуть"))}">${open ? "▾" : "▸"}</button>` : `<span class="gl-tg"></span>`}<a href="#" data-gl="${esc(r.code)}"><b>${esc(r.code)}</b> ${esc(glName(r))}</a></span>${cells(r, r.code)}</div>`;
      };
      let html = "";
      tops.forEach((r) => { html += line(r); if (glOpen.has(r.code)) all.filter((x) => !x.is_top && x.top === r.code && nz(x)).forEach((x) => { html += line(x); }); });
      const grid = `260px repeat(6, minmax(84px, 1fr))`;
      box.innerHTML = seqBar() + `<div class="card rc fade-in"><div class="rc-scroll"><div class="rc-tab">
          <div class="rc-row rc-hd gl-hd2"><span class="rc-n"></span><span class="gl-span">${t("Сальдо на начало")}</span><span class="gl-span">${t("Обороты за период")}</span><span class="gl-span">${t("Сальдо на конец")}</span></div>
          <div class="rc-row rc-hd"><span class="rc-n">${t("Счёт")}</span>${K.map((k, i) => `<span class="num">${i % 2 ? t("Кт") : t("Дт")}</span>`).join("")}</div>
          ${html}
          <div class="rc-row rc-tot"><span class="rc-n">${t("Итого")}</span>${cells(tot)}</div>
        </div></div>
        <p class="muted rc-note">${esc(t("Только документы с учётом «Бух и Упр». Нажмите на счёт или сумму, чтобы увидеть документы."))}</p></div>`;
      box.querySelector(".rc-tab").style.gridTemplateColumns = grid; // правила сайта не пускают style="" в разметке
      bindSeq();
      box.onclick = (e) => {
        const tg = e.target.closest("[data-tg]"); if (tg) { const c = tg.dataset.tg; glOpen.has(c) ? glOpen.delete(c) : glOpen.add(c); drawGl(); return; }
        const g = e.target.closest("[data-gl]"); if (g) { e.preventDefault(); openGl(g.dataset.gl); }
      };
    }
    async function openGl(code) {
      const r = ((gl && gl.rows) || []).find((x) => x.code === code) || { code };
      openDrawer(`<h2 class="d-title">${esc(code)} ${esc(glName(r))}</h2><div class="d-sub">${esc(fmtD(st.from))} – ${esc(fmtD(st.to))}</div><div id="glDocs"><div class="sk sk-line"></div><div class="sk sk-line"></div></div>`);
      let rows;
      try { rows = await Api.rpc("report_gl_docs", { p: { from: st.from, to: st.to, company: st.gco || null, code } }); } catch (e) { $("#glDocs").innerHTML = `<p class="muted">${esc(errText(e))}</p>`; return; }
      rows = Array.isArray(rows) ? rows : [];
      const mine = (c) => c === code || (code.length === 2 && String(c).startsWith(code));
      let dt = 0, ct = 0; rows.forEach((x) => { if (mine(x.dt)) dt += Number(x.amount); if (mine(x.ct)) ct += Number(x.amount); });
      $("#glDocs").innerHTML = `<div class="rc-dsum"><span>${rows.length} ${esc(pl("проводка|проводки|проводок", rows.length))}${rows.length >= 500 ? " " + esc(t("(показаны первые 500)")) : ""}</span><span class="num">${t("Дт")} ${money(dt)} · ${t("Кт")} ${money(ct)}</span></div>
        ${rows.map((x, n) => `<div class="rc-doc"><span class="num">${esc(fmtD(x.d))}</span>
          <span class="rc-dw"><a href="#" data-go="${n}"><b>${esc(x.src === "bank" ? t("Банк") + (x.no ? " " + x.no : "") : !x.no && x.onec_no ? x.onec_no : docNo(mine(x.dt) && x.dt === "301" || String(x.dt).startsWith("30") ? "cash_in" : "cash_out", x.no))}</b></a><i>${esc([x.who, x.company].filter(Boolean).join(" · "))}</i>${x.purpose ? `<i class="rc-pur">${esc(x.purpose)}</i>` : ""}<i>${t("Дт")} ${esc(x.dt)} ${t("Кт")} ${esc(x.ct)}</i></span>
          <b class="num">${money(x.amount)}</b></div>`).join("")}`;
      $("#glDocs").onclick = (e) => {
        const a = e.target.closest("[data-go]"); if (!a) return; e.preventDefault();
        const x = rows[Number(a.dataset.go)];
        if (x.src === "bank") { if (canSee(state.role, "bank") && x.account) { closeDrawer(); location.hash = "#/bank/" + encodeURIComponent(x.account); } return; }
        if (canSee(state.role, "cash")) { closeDrawer(); Cash.goDoc(Number(x.id), x.desk_id, x.no); }
      };
    }
    // открыть «Затраты» за нужные месяцы (с Главной)
    const openCost = (from, to) => { try { sessionStorage.setItem("adonai.go", JSON.stringify({ s: "reports", tab: "cost", from, to })); } catch (_) { /* откроется без дат */ } location.hash = "#/reports"; };
    return { render, openCell, openCost };
  })();

  const Handover = (() => {
    const PER = [["today", t("Сегодня")], ["7d", t("7 дней")], ["month", t("Этот месяц")], ["prev", t("Прошлый месяц")]];
    const flt = { period: "today", from: "", to: "", status: "", point: "" };
    let info = { points: [], desks: [], mine: null, all: false }, rows = [];
    const range = (p) => {
      const td = isoToday(), m1 = td.slice(0, 7) + "-01";
      return p === "today" ? [td, td] : p === "7d" ? [addDays(td, -6), td] : p === "month" ? [m1, td] : [addDays(m1, -1).slice(0, 7) + "-01", addDays(m1, -1)];
    };
    const setPer = (p) => { flt.period = p; if (p !== "custom") [flt.from, flt.to] = range(p); };
    setPer(flt.period);
    const num = (v) => { const s = String(v || "").replace(/\s/g, "").replace(",", "."); return s === "" ? null : Number(s); };
    const ERR = { not_allowed: t("Нет прав на это действие."), bad_amount: t("Укажите сумму больше нуля."), bad_time: t("Дата не может быть в будущем."),
      bad_point: t("Точка не найдена или закрыта."), received: t("Касса уже приняла эти деньги. Изменить можно только через кассира."), cancelled: t("Запись уже отменена."),
      no_desk: t("Выберите кассу, куда везут выручку."), bad_desk: t("Касса не найдена.") };
    const errText = (e) => { const m = String((e && e.message) || ""); const k = Object.keys(ERR).find((x) => m.includes(x)); return k ? ERR[k] : t("Не получилось. Попробуйте ещё раз."); };
    const diffOf = (h) => h.cash_op_id && h.op_handed != null && Math.abs(Number(h.op_amount) - Number(h.op_handed)) > 0.004;
    const status = (h) => h.cancelled_at ? ["bad", t("отменена")] : !h.cash_op_id ? ["wait", t("ждёт приёма")]
      : diffOf(h) ? ["bad", t("расхождение")] : ["ok", t("принято")];

    async function load() {
      const p = {}; ["from", "to", "status", "point"].forEach((k) => { if (flt[k]) p[k] = flt[k]; });
      const r = await Api.rpc("handover_list", { p });
      rows = Array.isArray(r) ? r : [];
    }
    async function reload() { try { await load(); } catch (e) { rows = []; toast(errText(e)); } draw(); }

    function draw() {
      const box = $("#hList"); if (!box) return;
      const act = rows.filter((h) => !h.cancelled_at);
      const sum = act.reduce((a, h) => a + Number(h.amount), 0), wait = act.filter((h) => !h.cash_op_id), bad = act.filter(diffOf);
      $("#hTot").innerHTML = `<div class="rt-all"><span>${esc(t("Сдано"))}</span><b class="num">${money(sum)}<i>₴</i></b></div><div class="rt-parts">
        <span class="rt-part"><span>${esc(t("Ждёт приёма"))}</span><b class="num">${wait.length} · ${money(wait.reduce((a, h) => a + Number(h.amount), 0))}</b></span>
        ${bad.length ? `<span class="rt-part"><span>${esc(t("Расхождения"))}</span><b class="num">${bad.length}</b></span>` : ""}</div>`;
      if (!rows.length) { box.innerHTML = `<div class="card empty"><div class="big">${I.cash}</div><h3>${t("За этот период записей нет")}</h3></div>`; return; }
      box.innerHTML = `<div class="card journal">${rows.map((h) => {
        const [k, s] = status(h);
        const more = h.cash_op_id ? t("ПКО {no}", { no: docNo("cash_in", h.op_doc_no) }) + (diffOf(h) ? " · " + t("в ордере {a}, сдано {b}", { a: money(h.op_amount), b: money(h.op_handed) }) : "") : "";
        return `<button type="button" class="cj ${h.cancelled_at ? "cj-x" : ""}" data-h="${h.id}">
          <span class="cj-tm num">${esc(fmtD(h.day))}</span>
          <span class="cj-no"><span class="status ${k}">${esc(s)}</span></span>
          <span class="cj-who"><b>${esc(h.point)}</b><i>${esc([more, h.note || ""].filter(Boolean).join(" · "))}</i></span>
          <span class="cj-co">${esc(h.entered_by_name || "")}</span>
          <span class="cj-sum num">${money(h.amount)}</span>
          <span class="cj-bal num">${esc(h.desk || "")}</span>
        </button>`;
      }).join("")}</div>`;
    }
    // смена продавца: «Начать смену» и «Закончить смену»; часы сами встают в табель (Оля, 24.12.2026: «Часы пускай ставятся сами»)
    const SH_ERR = { no_point: t("Вам ещё не назначена точка. Попросите владельца отметить её в «Пользователях»."), shift_open: t("Смена уже идёт. Обновите страницу."),
      no_shift: t("Смена уже закрыта. Обновите страницу."), read_only: t("Директор только смотрит") };
    const shTime = (iso) => new Date(iso).toLocaleString(L.locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    async function drawShift() {
      const box = $("#hShift"); if (!box) return;
      let st = null;
      try { st = await Api.rpc("shop_shift_state"); } catch (_) { st = null; }
      if (!box.isConnected) return;   // страницу успели открыть заново: рисует уже новая
      if (!st || !st.point) { box.innerHTML = ""; return; }
      const o = st.open, age = o ? (Date.now() - new Date(o.started_at)) / 36e5 : 0, old = o && age > 16, run = o && !old;
      const lost = old ? o : st.lost;
      const line = run ? t("Смена идёт с {t}, уже {h} ч", { t: new Date(o.started_at).toLocaleTimeString(L.locale, { hour: "2-digit", minute: "2-digit" }), h: String(Math.floor(age * 10) / 10).replace(".", L.decimal) })
        : st.last ? t("Прошлая смена: {a} – {b}", { a: shTime(st.last.started_at), b: shTime(st.last.ended_at) }) : t("Смена не начата");
      box.innerHTML = `<div class="card sh-bar fade-in${run ? " on" : ""}"><div class="sh-info"><b>${esc(st.point.name)}</b><span>${esc(line)}</span>
          ${lost ? `<span class="sh-warn">${esc(t("Смена с {t} не закрыта. Время конца поставит бухгалтер.", { t: shTime(lost.started_at) }))}</span>` : ""}</div>
        <button type="button" class="btn sh-btn${run ? " sh-stop" : ""}" id="shBtn">${run ? t("Закончить смену") : t("Начать смену")}</button></div>`;
      $("#shBtn").onclick = async (e) => {
        e.currentTarget.disabled = true;
        try { await Api.rpc(run ? "shop_shift_end" : "shop_shift_start"); toast(run ? t("Смена закрыта, часы встали в табель") : t("Смена начата")); }
        catch (ex) { const m = String((ex && ex.message) || ""), k = Object.keys(SH_ERR).find((x) => m.includes(x)); toast(k ? SH_ERR[k] : t("Не получилось. Попробуйте ещё раз.")); }
        drawShift();
      };
    }
    function drawForm() {
      const box = $("#hForm");
      const pts = info.points.filter((p) => p.active);
      if (!pts.length) { box.innerHTML = `<div class="card empty"><p>${info.all ? t("Точек пока нет. Добавьте их в «Администрирование» → «Кассы и точки».") : t("Вам ещё не назначена точка. Попросите владельца отметить её в «Пользователях».")}</p></div>`; return; }
      const sel = info.mine && pts.some((p) => p.id === info.mine) ? info.mine : pts[0].id;
      const ptNow = () => pts.find((p) => p.id === ($("#hPoint") ? $("#hPoint").value : sel)) || pts[0];
      const deskSel = (pt) => `<option value="">${esc(t("Выберите кассу"))}</option>` + info.desks.map((d) => `<option value="${esc(d.id)}"${d.id === pt.desk_id ? " selected" : ""}>${esc(d.name)}</option>`).join("");
      box.innerHTML = `<form class="card ho-form" id="hF" autocomplete="off">
        ${pts.length > 1 ? `<select class="select input" id="hPoint" aria-label="${esc(t("Точка"))}">${ptOpts(pts, sel)}</select>` : `<b class="ho-pt">${esc(ptLabel(pts[0]))}</b>`}
        <label class="ho-desk"><span>${esc(t("Сдаю в кассу"))}</span><select class="select input" id="hDesk">${deskSel(ptNow())}</select></label>
        <input class="input" type="date" id="hDay" value="${esc(isoToday())}" max="${esc(isoToday())}" aria-label="${esc(t("Дата"))}">
        <input class="input num cf-amt" id="hAmt" inputmode="decimal" placeholder="${esc(t("Сумма"))}" aria-label="${esc(t("Сумма"))}">
        <input class="input" id="hNote" maxlength="300" placeholder="${esc(t("Комментарий, если нужно"))}">
        <button class="btn btn-primary" type="submit">${I.send}${t("Передал инкассатору")}</button>
      </form>`;
      const markDesk = () => $("#hDesk").classList.toggle("need", !$("#hDesk").value);
      markDesk();
      if ($("#hPoint")) $("#hPoint").onchange = () => { $("#hDesk").innerHTML = deskSel(ptNow()); markDesk(); };
      // the seller ties the point to the desk the collector takes its money to; it stays until changed
      $("#hDesk").onchange = async (e) => {
        const pt = ptNow(), d = e.target.value; markDesk();
        if (!d || d === pt.desk_id) return;
        try { await Api.rpc("point_set_desk", { p_point: pt.id, p_desk: d }); pt.desk_id = d; pt.desk = (info.desks.find((x) => x.id === d) || {}).name;
          toast(t("Точка {p} сдаёт в кассу {d}", { p: pt.name, d: pt.desk })); }
        catch (ex) { e.target.value = pt.desk_id || ""; markDesk(); toast(errText(ex)); }
      };
      $("#hF").onsubmit = async (e) => {
        e.preventDefault();
        if (!$("#hDesk").value) { toast(ERR.no_desk); $("#hDesk").focus(); return; }
        const amt = num($("#hAmt").value);
        if (!(amt > 0)) { toast(ERR.bad_amount); $("#hAmt").focus(); return; }
        const pt = $("#hPoint") ? $("#hPoint").value : pts[0].id;
        const b = $("button[type=submit]", e.target); b.disabled = true;
        try {
          await Api.rpc("handover_save", { p: { point_id: pt, day: $("#hDay").value, amount: amt, note: $("#hNote").value.trim() } });
          toast(t("Записано: {sum} передано инкассатору", { sum: money(amt) + " ₴" }));
          $("#hAmt").value = ""; $("#hNote").value = ""; b.disabled = false;
          await reload();
        } catch (ex) { b.disabled = false; toast(errText(ex)); }
      };
    }
    function drawFilters() {
      const opt = (v, l, c) => `<option value="${esc(v)}"${String(c) === String(v) ? " selected" : ""}>${esc(l)}</option>`;
      $("#hFlt").innerHTML = `<select class="sel-sm" id="hPer">${PER.map(([k, n]) => opt(k, n, flt.period)).join("")}${opt("custom", t("Свои даты"), flt.period)}</select>${dateRange("hDates", flt.from, flt.to)}
        <div class="seg seg-sm" id="hSt">${[["", t("Все")], ["pending", t("Ждут приёма")], ["received", t("Принято")], ["diff", t("Расхождения")]].map(([k, n]) => `<button type="button" data-k="${k}" class="${flt.status === k ? "on" : ""}">${n}</button>`).join("")}</div>
        ${info.all && info.points.length > 1 ? `<select class="sel-sm" id="hPt">${opt("", t("Все точки"), flt.point)}${ptOpts(info.points, flt.point)}</select>` : ""}`;
      $("#hPer").onchange = (e) => { setPer(e.target.value); drawFilters(); reload(); };
      wireRange("hDates", (k, v) => { flt[k] = v; flt.period = "custom"; $("#hPer").value = "custom"; reload(); });
      $("#hSt").onclick = (e) => { const b = e.target.closest("[data-k]"); if (!b) return; flt.status = b.dataset.k; drawFilters(); reload(); };
      const pt = $("#hPt"); if (pt) pt.onchange = (e) => { flt.point = e.target.value; reload(); };
    }
    function openH(id) {
      const h = rows.find((x) => x.id === id); if (!h) return;
      const [k, s] = status(h);
      const kv = (a, v) => v ? `<dl class="kv"><dt>${esc(a)}</dt><dd><span>${esc(v)}</span></dd></dl>` : "";
      const edit = !h.cancelled_at && !h.cash_op_id;
      openDrawer(`<div class="d-hero"><div class="d-amount num">${money(h.amount)} ₴</div><div class="d-sub">${esc(h.point)} · ${esc(fmtD(h.day))} · <span class="status ${k}">${esc(s)}</span></div>${h.note ? `<div class="d-purpose">${esc(h.note)}</div>` : ""}</div>
        ${diffOf(h) ? `<div class="cj-cbox">${esc(t("Кассир принял {a}, а точки сдали {b}.", { a: money(h.op_amount) + " ₴", b: money(h.op_handed) + " ₴" }))}</div>` : ""}
        ${h.cancelled_at ? `<div class="cj-cbox">${esc(t("Отменена {at}, {who}", { at: fmtD(String(h.cancelled_at).slice(0, 10)), who: h.cancelled_by_name || "—" }))}${h.cancel_reason ? ": " + esc(h.cancel_reason) : ""}</div>` : ""}
        ${kv(t("Касса"), h.desk)}
        ${kv(t("Принято"), h.cash_op_id ? docNo("cash_in", h.op_doc_no) + " · " + money(h.op_amount) + " ₴" : "")}
        ${kv(t("Внёс"), (h.entered_by_name || "") + ", " + new Date(h.entered_at).toLocaleString(L.locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: KYIV }))}
        ${edit ? `<form id="hE" class="cf"><div class="field two"><div><label for="heAmt">${t("Сумма")}</label><input class="input num" id="heAmt" inputmode="decimal" value="${esc(String(h.amount).replace(".", L.decimal))}"></div><div><label for="heDay">${t("Дата")}</label><input class="input" type="date" id="heDay" value="${esc(h.day)}" max="${esc(isoToday())}"></div></div>
          <div class="field"><label for="heNote">${t("Комментарий")}</label><input class="input" id="heNote" maxlength="300" value="${esc(h.note || "")}"></div>
          <div class="d-actions"><button class="btn btn-primary" type="submit">${t("Сохранить")}</button><button type="button" class="btn btn-danger" id="heCancel">${t("Отменить запись")}</button></div></form>` : ""}`);
      const f = $("#hE");
      if (f) {
        f.onsubmit = async (e) => {
          e.preventDefault();
          const amt = num($("#heAmt").value); if (!(amt > 0)) { toast(ERR.bad_amount); return; }
          try { await Api.rpc("handover_save", { p: { id: h.id, day: $("#heDay").value, amount: amt, note: $("#heNote").value.trim() } }); closeDrawer(); toast(t("Сохранено")); await reload(); }
          catch (ex) { toast(errText(ex)); }
        };
        $("#heCancel").onclick = async () => {
          const why = prompt(t("Почему отменяете? Запись останется зачёркнутой."), ""); if (why === null) return;
          try { await Api.rpc("handover_cancel", { p_id: h.id, p_reason: why }); closeDrawer(); toast(t("Запись отменена")); await reload(); }
          catch (ex) { toast(errText(ex)); }
        };
      }
    }
    async function render(main) {
      const go = window.donaiGo && donaiGo("handover"); if (go && go.from) { setPer("custom"); flt.from = go.from; flt.to = go.to; }
      main.innerHTML = `<div class="page-head fade-in cash-head"><div><h1 class="page-title">${t("Сдача выручки")}</h1><div class="page-sub" id="hSub">${esc(t("Сколько денег точка передала инкассатору"))}</div></div></div>
        <div id="hShift"></div><div id="hForm"></div>
        <div class="r-tot fade-in" id="hTot"></div>
        <div class="r-flt fade-in" id="hFlt"></div>
        <div id="hList"><div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div></div></div>`;
      $("#hList").onclick = (e) => { const b = e.target.closest("[data-h]"); if (b) openH(Number(b.dataset.h)); };
      drawShift();
      try { const r = await Api.rpc("cash_points_list"); info = { points: (r && r.points) || [], desks: (r && r.desks) || [], mine: r && r.mine, all: !!(r && r.all) }; }
      catch (_) { info = { points: [], desks: [], mine: null, all: false }; }
      if (!$("#hForm")) return;   // человек уже ушёл со страницы, пока сервер отвечал
      drawForm(); drawFilters();
      if (!info.points.length && !info.all) { $("#hList").innerHTML = ""; $("#hTot").classList.add("hidden"); return; }
      await reload();
    }
    return { render };
  })();

  /* ================= FEEDBACK («Замечания», owner only) ================= */
  /* Задания (Оля, Dec 13): руководитель (владелец, администратор, директор) даёт задание человеку, тот отмечает «Выполнено».
     Руководитель видит все задания и полосу «Кто как работает»: открыто, просрочено, сделано за 30 дней, минуты на сайте сегодня. */
  const Tasks = (() => {
    let data = { can_give: false, tasks: [], people: [], stats: [] }, act = [], tab = "", st = "open", open = null;
    const myId = () => Api.user && Api.user.id;
    const today = () => isoToday();
    const overdue = (r) => r.status === "open" && r.due && r.due < today();
    const sd = (d) => d ? new Date(d + "T12:00:00Z").toLocaleDateString(L.locale, { day: "2-digit", month: "2-digit", timeZone: "UTC" }) : "";
    const dur = (m) => { m = Number(m || 0); return m >= 60 ? Math.floor(m / 60) + t(" ч ") + (m % 60) + t(" мин") : m + t(" мин"); };
    const ST = { open: t("В работе"), done: t("Выполнено"), cancelled: t("Отменено") };
    const fail = (ex) => {
      const m = String((ex && ex.message) || "");
      toast(/read_only/.test(m) ? t("Директор только смотрит") : /closed/.test(m) ? t("Задание уже закрыто") : /bad_assignee/.test(m) ? t("Выберите, кому задание") : /bad_title/.test(m) ? t("Напишите, что сделать") : /not_allowed/.test(m) ? t("Нет прав на это действие") : t("Не получилось. Попробуйте ещё раз."));
    };
    async function count() {
      try {
        const n = await Api.rpc("task_my_open");
        $$("[data-tasks-badge]").forEach((b) => { b.textContent = n || 0; b.classList.toggle("hidden", !n); });
      } catch (_) { /* badge stays hidden */ }
    }
    async function load() {
      const [d, a] = await Promise.all([
        Api.rpc("task_list", { p: { days: 60 } }),
        seesJournal() ? Api.rpc("app_activity_summary", { p: { from: null, to: null } }).catch(() => []) : Promise.resolve([])
      ]);
      data = d || data; act = Array.isArray(a) ? a : [];
      if (!tab) tab = data.can_give ? "all" : "mine";
    }
    const inTab = (r) => tab === "mine" ? r.assignee === myId() : tab === "given" ? r.created_by === myId() : true;
    const inSt = (r) => st === "all" || r.status === st;
    function row(r) {
      const late = overdue(r);
      return `<div class="tk-wrap ${open === r.id ? "on" : ""}"><button type="button" class="tk st-${r.status}${late ? " late" : ""}" data-tk="${r.id}">
        <span class="tk-ck">${r.status === "done" ? I.check : ""}</span>
        <span class="tk-due num" title="${esc(t("Срок"))}">${r.due ? esc(sd(r.due)) : "—"}</span>
        <span class="tk-txt"><b>${esc(r.title)}</b>${r.note ? `<i> · ${esc(r.note)}</i>` : ""}</span>
        <span class="tk-who" title="${esc(t("Кому"))}">${Photos.ava(r.assignee, r.assignee_name, "ava-xs")}<span>${esc(r.assignee_name || "")}</span></span>
        <span class="tk-st">${late ? `<span class="flag bad">${t("Просрочено")}</span>` : esc(ST[r.status] || r.status)}</span>
      </button>${open === r.id ? detail(r) : ""}</div>`;
    }
    function detail(r) {
      const me = myId(), giver = r.created_by === me || isBoss(), mine = r.assignee === me;
      const btn = [];
      if (r.status === "open" && (mine || giver)) btn.push(`<input class="input in-sm" id="tkNote" maxlength="1000" placeholder="${esc(t("Что сделано (необязательно)"))}"><button type="button" class="btn btn-primary btn-sm" data-tks="done">${I.check}${t("Выполнено")}</button>`);
      if (r.status === "open" && (r.created_by === me || isBoss())) btn.push(`<button type="button" class="btn btn-sm" data-tke="1">${I.pen}${t("Изменить")}</button>`);
      if (r.status !== "open" && (mine || giver)) btn.push(`<button type="button" class="btn btn-sm" data-tks="open">${t("Вернуть в работу")}</button>`);
      if (r.status === "open" && giver) btn.push(`<button type="button" class="btn btn-sm btn-danger" data-tks="cancelled">${t("Отменить")}</button>`);
      return `<div class="tk-det">
        ${r.note ? `<p class="tk-full">${esc(r.note).replace(/\n/g, "<br>")}</p>` : ""}
        <div class="tk-meta">${esc(t("Дал(а)"))}: ${esc(r.created_by_name || "")} · ${esc(new Date(r.created_at).toLocaleDateString(L.locale, { timeZone: KYIV }))}${r.done_at ? " · " + esc(t("выполнено")) + " " + esc(new Date(r.done_at).toLocaleDateString(L.locale, { timeZone: KYIV })) : ""}</div>
        ${r.done_note ? `<div class="tk-meta"><b>${t("Ответ")}:</b> ${esc(r.done_note)}</div>` : ""}
        ${btn.length ? `<div class="tk-act">${btn.join("")}</div>` : ""}
      </div>`;
    }
    // «Кто как работает»: one narrow line per person.
    function people() {
      if (!data.can_give) return "";
      const by = new Map();
      (data.stats || []).forEach((s) => by.set(s.id, { ...s }));
      act.forEach((a) => { const v = by.get(a.user_id) || { id: a.user_id, name: a.name, open: 0, overdue: 0, done30: 0, late30: 0 }; v.minutes = a.minutes; v.docs = a.docs; v.changes = a.changes; by.set(a.user_id, v); });
      const rows = [...by.values()].sort((x, y) => (y.overdue - x.overdue) || ((y.minutes || 0) - (x.minutes || 0)) || String(x.name).localeCompare(String(y.name)));
      if (!rows.length) return "";
      return `<div class="card tk-ppl fade-in"><div class="tk-ppl-h"><b>${t("Кто как работает")}</b><span>${t("задания и время на сайте сегодня")}</span></div>
        ${rows.map((p) => `<div class="tk-p">
          <span class="tk-p-who">${Photos.ava(p.id, p.name, "ava-xs")}<span>${esc(p.name || "")}</span></span>
          <span class="tk-n" title="${esc(t("Открытых заданий"))}">${t("в работе")} <b>${p.open || 0}</b></span>
          <span class="tk-n ${p.overdue ? "bad" : ""}" title="${esc(t("Просрочено"))}">${t("просроч.")} <b>${p.overdue || 0}</b></span>
          <span class="tk-n" title="${esc(t("Выполнено за 30 дней, из них позже срока"))}">${t("сделано за 30 дн.")} <b>${p.done30 || 0}</b>${p.late30 ? `<i class="bad"> (${t("с опозданием")} ${p.late30})</i>` : ""}</span>
          <span class="tk-n" title="${esc(t("Активное время на сайте сегодня"))}">${I.clock}<b>${esc(dur(p.minutes))}</b></span>
          <span class="tk-n" title="${esc(t("Изменений данных сегодня"))}">${I.pen}<b>${p.changes || 0}</b></span>
        </div>`).join("")}</div>`;
    }
    function draw() {
      const box = $("#tkList"); if (!box) return;
      const tabs = data.can_give ? [["all", t("Все")], ["given", t("Я дал(а)")], ["mine", t("Мне")]] : [["mine", t("Мне")]];
      const base = data.tasks.filter(inTab);
      $("#tkTabs").innerHTML = (tabs.length > 1 ? `<div class="seg seg-sm">${tabs.map(([k, n]) => `<button type="button" data-tt="${k}" class="${tab === k ? "on" : ""}">${esc(n)}</button>`).join("")}</div>` : "")
        + `<div class="seg seg-sm">${[["open", t("В работе")], ["done", t("Выполнено")], ["all", t("Все")]].map(([k, n]) => `<button type="button" data-ts="${k}" class="${st === k ? "on" : ""}">${esc(n)} <span class="num">${base.filter((r) => k === "all" || r.status === k).length}</span></button>`).join("")}</div>`;
      $("#tkPpl").innerHTML = people();
      const rows = base.filter(inSt);
      box.innerHTML = rows.length ? `<div class="card journal tk-list">${rows.map(row).join("")}</div>`
        : `<div class="card empty"><p>${data.tasks.length ? t("Нет заданий по этим отборам.") : data.can_give ? t("Заданий пока нет. Нажмите «Задание», чтобы дать первое.") : t("Заданий для вас пока нет.")}</p></div>`;
      const n = data.tasks.filter((r) => r.assignee === myId() && r.status === "open").length;
      $("#tkSub").textContent = data.can_give ? t("Вы даёте задания и видите, кто как работает") : t("Мне в работе: {n}", { n });
    }
    function form(r) {
      const ppl = data.people || [];
      openDrawer(`<form class="tk-form" id="tkForm" novalidate>
        <h2>${r ? t("Изменить задание") : t("Новое задание")}</h2>
        <div class="field"><label for="tkTitle">${t("Что сделать")}</label><input class="input" id="tkTitle" maxlength="200" required value="${esc(r ? r.title : "")}"></div>
        <div class="tk-row">
          <div class="field"><label for="tkWho">${t("Кому")}</label><select class="select" id="tkWho"><option value="">${t("Выберите")}</option>${ppl.map((p) => `<option value="${esc(p.id)}"${r && r.assignee === p.id ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</select></div>
          <div class="field"><label for="tkDue">${t("Срок")} <span class="opt">${t("необязательно")}</span></label><input class="input" id="tkDue" type="date" value="${esc(r && r.due ? r.due : "")}"></div>
        </div>
        <div class="field"><label for="tkNoteF">${t("Подробности")} <span class="opt">${t("необязательно")}</span></label><textarea class="input" id="tkNoteF" rows="3" maxlength="2000">${esc(r && r.note ? r.note : "")}</textarea></div>
        <div class="d-actions"><button type="submit" class="btn btn-primary" id="tkSave">${I.send}${r ? t("Сохранить") : t("Дать задание")}</button></div>
      </form>`);
      $("#tkForm").onsubmit = async (e) => {
        e.preventDefault();
        const title = $("#tkTitle").value.trim(), who = $("#tkWho").value;
        if (!title) { toast(t("Напишите, что сделать")); return; }
        if (!who) { toast(t("Выберите, кому задание")); return; }
        const b = $("#tkSave"); b.disabled = true;
        try {
          await Api.rpc("task_save", { p: { id: r ? r.id : null, title, assignee: who, due: $("#tkDue").value || null, note: $("#tkNoteF").value.trim() || null } });
          closeDrawer(); toast(r ? t("Сохранено") : t("Задание отправлено"));
          await load(); draw(); count();
        } catch (ex) { fail(ex); b.disabled = false; }
      };
    }
    async function setStatus(id, status) {
      const note = status === "done" && $("#tkNote") ? $("#tkNote").value.trim() : null;
      if (status === "cancelled" && !confirm(t("Отменить задание?"))) return;
      try { await Api.rpc("task_set_status", { p: { id, status, note } }); }
      catch (ex) { fail(ex); return; }
      toast(status === "done" ? t("Отмечено: выполнено") : status === "open" ? t("Задание снова в работе") : t("Задание отменено"));
      await load().catch(() => {}); draw(); count();
    }
    async function render(main) {
      main.innerHTML = `
        <div class="page-head fade-in"><div><h1 class="page-title">${t("Задания")}</h1><div class="page-sub" id="tkSub"></div></div><div id="tkNewBox"></div></div>
        <div id="tkPpl"></div>
        <div class="tk-bar fade-in" id="tkTabs"></div>
        <div id="tkList"><div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div></div></div>`;
      try { await load(); }
      catch (_) { $("#tkList").innerHTML = `<div class="card empty"><h3>${t("Не получилось загрузить")}</h3><p>${t("Проверьте интернет и обновите страницу.")}</p></div>`; return; }
      if (data.can_give) { $("#tkNewBox").innerHTML = `<button type="button" class="btn btn-primary btn-sm" id="tkNew">${I.plus}${t("Задание")}</button>`; $("#tkNew").onclick = () => form(null); }
      $("#tkTabs").onclick = (e) => { const a = e.target.closest("[data-tt]"); if (a) { tab = a.dataset.tt; open = null; draw(); } const b = e.target.closest("[data-ts]"); if (b) { st = b.dataset.ts; open = null; draw(); } };
      $("#tkList").onclick = (e) => {
        const s = e.target.closest("[data-tks]"); if (s) { setStatus(open, s.dataset.tks); return; }
        if (e.target.closest("[data-tke]")) { form(data.tasks.find((x) => x.id === open)); return; }
        const b = e.target.closest("[data-tk]"); if (b) { const id = Number(b.dataset.tk); open = open === id ? null : id; draw(); }
      };
      draw();
    }
    return { render, count };
  })();

  /* Замечания — групповой чат (v83, Оля Dec 15): каждое замечание — переписка сотрудников; ИИ-помощник отвечает, когда его зовут.
     Все сотрудники видят все замечания и пишут в них; статус меняет руководитель. Фото — сжатые JPEG в хранилище feedback-files. */
  const Fb = (() => {
    const ST = [["new", t("Новое")], ["discuss", t("В работе")], ["done", t("Сделано")], ["rejected", t("Отклонено")]];
    const stName = (s) => (ST.find((x) => x[0] === s) || [s, s])[1];
    const flt = { status: "open", author: "" };
    let list = [], open = null, thread = null, nf = null, draft = { photos: [] }, aiBusy = false, ticks = 0;
    const thumbs = new Map();
    const KF = new Intl.DateTimeFormat("en-GB", { timeZone: KYIV, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    const when = (ts) => { const p = {}; KF.formatToParts(new Date(ts)).forEach((x) => { p[x.type] = x.value; }); return `${p.day}.${p.month} ${p.hour}:${p.minute}`; };
    const secName = (id) => { const s = allSections.find((x) => x.id === id); return s ? s.name : id || ""; };
    const myId = () => Api.user && Api.user.id;
    // The assistant answers here only while the site's AI is switched on (paused 16.12, back on 20.12).
    const callsAi = (s) => Ai.on && /^\s*@?(donai|донай|ии|ai|ші|помощник|помічник)[\s,:!.?]/i.test(s + " ");
    const fmt = (s) => esc(s).replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br>");
    const fail = (ex) => {
      const m = String((ex && ex.message) || "");
      toast(/too_many_photos/.test(m) ? t("Не больше 5 фото") : /text_too_long/.test(m) ? t("Слишком длинный текст") : /owner_only|not_allowed|no_access/.test(m) ? t("Нет прав на это действие") : t("Не получилось. Попробуйте ещё раз."));
    };
    async function count() {
      try {
        const n = await Api.rpc("feedback_unread");
        $$("[data-fb-badge]").forEach((b) => { b.textContent = n || 0; b.classList.toggle("hidden", !n); });
      } catch (_) { /* badge stays hidden */ }
    }
    // Photos: shrunk to JPEG, up to 5, put in the person's own folder.
    async function addPhoto(pick, to) {
      const file = await pick; if (!file) return;
      if (!/^image\//.test(file.type || "image/")) { toast(t("Нужна фотография или картинка")); return; }
      if (to.photos.length >= 5) { toast(t("Не больше 5 фото")); return; }
      try { const blob = await Ai.shrink(file); to.photos.push({ blob, preview: "data:image/jpeg;base64," + await Ai.b64(blob) }); }
      catch (_) { toast(t("Не получилось прочитать фото")); return; }
      if (to === nf) drawNew(); else drawDraft();
    }
    async function upload(photos) {
      const paths = [];
      for (const ph of photos) {
        const path = myId() + "/fb-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8) + ".jpg";
        await Api.upload("feedback-files", path, ph.blob); paths.push(path);
      }
      return paths;
    }
    const pickThumbs = (arr, rm) => arr.map((p, i) => `<span class="fb-thumb"><img src="${p.preview}" alt=""><button type="button" data-${rm}="${i}" aria-label="${t("Убрать фото")}">${I.x}</button></span>`).join("");
    // Stored photos are read with the person's login and shown as data, one by one.
    const ph = (paths) => (paths || []).filter(Boolean).length ? `<div class="fbc-ph">${paths.filter(Boolean).map((p) => `<button type="button" class="fb-thumb" data-fbimg="${esc(p)}">${thumbs.has(p) ? `<img src="${thumbs.get(p)}" alt="">` : I.camera}</button>`).join("")}</div>` : "";
    async function loadThumbs() {
      for (const b of $$("[data-fbimg]")) {
        const p = b.dataset.fbimg; if (b.querySelector("img")) continue;
        try {
          if (!thumbs.has(p)) thumbs.set(p, "data:image/jpeg;base64," + await Ai.b64(await Api.download("feedback-files", p)));
          $$(`[data-fbimg="${CSS.escape(p)}"]`).forEach((x) => { x.innerHTML = `<img src="${thumbs.get(p)}" alt="">`; });
        } catch (_) { /* the camera icon stays */ }
      }
    }
    function bigPhoto(p) { if (thumbs.has(p)) openDrawer(`<img class="fb-big" src="${thumbs.get(p)}" alt="">`); }
    const shown = () => list.filter((r) => (flt.status === "all" || (flt.status === "open" ? r.status === "new" || r.status === "discuss" : r.status === flt.status))
      && (!flt.author || r.author_id === flt.author));
    function row(r) {
      const last = r.msgs ? (r.last_kind === "status" ? `${r.last_name}: ${stName(r.last_text)}` : `${r.last_name}: ${r.last_text || t("фото")}`) : "";
      return `<div class="fbr-wrap ${open === r.id ? "on" : ""}"><button type="button" class="fbr st-${r.status}${r.unread ? " unread" : ""}" data-fb="${r.id}">
        <span class="fbr-no num">${r.unread ? '<i class="fbr-dot"></i>' : ""}${esc(docNo("fb", r.doc_no))}</span>
        <span class="fbr-at num" title="${esc(t("Последнее сообщение"))}">${esc(when(r.last_at))}</span>
        <span class="fbr-who">${Photos.ava(r.author_id, r.author_name, "ava-xs")}<span>${esc(r.author_name || "")}</span></span>
        <span class="fbr-txt"><b>${esc(secName(r.section))}</b> ${esc(r.text)}${last ? `<i> · ${esc(last)}</i>` : r.owner_note ? `<i> · ${esc(r.owner_note)}</i>` : ""}</span>
        <span class="fbr-n num" title="${esc(t("Сообщений"))}">${r.msgs ? I.send + r.msgs : ""}</span>
        <span class="fbr-st">${esc(stName(r.status))}</span>
      </button>${open === r.id ? detail(r) : ""}</div>`;
    }
    function msg(m) {
      if (m.kind === "status") return `<div class="fbc-st">${esc(m.author_name)} · ${esc(when(m.created_at))} · ${t("статус")}: <b>${esc(stName(m.text))}</b></div>`;
      const ai = m.kind === "ai", me = !ai && m.author_id === myId();
      return `<div class="fbc-m${ai ? " is-ai" : ""}${me ? " me" : ""}">
        ${me ? "" : ai ? `<span class="fbc-ava">${I.sparkle}</span>` : Photos.ava(m.author_id, m.author_name, "ava-xs")}
        <div class="fbc-b"><div class="fbc-h"><b>${esc(ai ? "Donai" : me ? t("Я") : m.author_name)}</b><span class="num">${esc(when(m.created_at))}</span></div>
          ${m.text ? `<div class="fbc-t">${fmt(m.text)}</div>` : ""}${ph(m.photos)}</div></div>`;
    };
    const msgsHtml = () => !thread ? `<div class="sk sk-line"></div>` : (thread.msgs.length ? thread.msgs.map(msg).join("") : `<div class="fbc-empty">${(Ai.on ? t("Сообщений пока нет. Напишите первым или спросите Donai.") : t("Сообщений пока нет. Напишите первым."))}</div>`)
      + (aiBusy ? `<div class="fbc-m is-ai"><span class="fbc-ava">${I.sparkle}</span><div class="fbc-b"><span class="ai-think"><i></i><i></i><i></i><em>${t("Donai пишет…")}</em></span></div></div>` : "");
    function detail(r) {
      return `<div class="fbr-det">
        <p class="fbr-full">${esc(r.text).replace(/\n/g, "<br>")}</p>
        ${ph([...(r.photos || []), r.screenshot_path])}
        <div class="fbr-meta">${esc([when(r.created_at), secName(r.section), r.source === "ai" ? t("через помощника") : ""].filter(Boolean).join(" · "))}${r.owner_note ? " · " + esc(t("Пометка")) + ": " + esc(r.owner_note) : ""}</div>
        ${isBoss() ? `<div class="seg seg-sm fbr-seg" role="group" aria-label="${t("Статус")}">${ST.map(([k, n]) => `<button type="button" data-fbs="${k}" class="${r.status === k ? "on" : ""}">${esc(n)}</button>`).join("")}</div>` : ""}
        <div class="fbc" id="fbThread">${msgsHtml()}</div>
        <div class="fbc-in">
          <div class="fbc-drafts" id="fbDraft">${pickThumbs(draft.photos, "fbrm")}</div>
          <textarea class="input" id="fbIn" rows="1" maxlength="4000" placeholder="${esc(Ai.on ? t("Сообщение… Начните с «Donai,», чтобы спросить помощника") : t("Сообщение…"))}" aria-label="${esc(t("Сообщение"))}">${esc(draft.text || "")}</textarea>
          <button type="button" class="icon-btn" data-fbc="att" title="${t("Фото, файл или скриншот ({k})", { k: pasteKeys() })}" aria-label="${t("Прикрепить")}">${I.clip}</button>
          ${Ai.on ? `<button type="button" class="icon-btn fbc-ai" data-fbc="ai" title="${t("Отправить и спросить Donai")}" aria-label="${t("Отправить и спросить Donai")}">${I.sparkle}</button>` : ""}
          <button type="button" class="icon-btn fbc-send" data-fbc="send" title="${t("Отправить")}" aria-label="${t("Отправить")}">${I.send}</button>
        </div>
        ${Ai.on ? `<div class="ai-intro ai-ext">${esc(aiExt())}</div>` : ""}
      </div>`;
    }
    const keepDraft = () => { const i = $("#fbIn"); if (i) draft.text = i.value; };
    function drawDraft() { const d = $("#fbDraft"); if (d) d.innerHTML = pickThumbs(draft.photos, "fbrm"); }
    function drawThread() {
      const box = $("#fbThread"); if (!box) return;
      box.innerHTML = msgsHtml(); box.scrollTop = box.scrollHeight; loadThumbs();
    }
    function draw() {
      const box = $("#fbList"); if (!box) return;
      keepDraft();
      const n = (s) => list.filter((r) => s === "all" || (s === "open" ? r.status === "new" || r.status === "discuss" : r.status === s)).length;
      $("#fbSt").innerHTML = [["open", t("Открытые")], ...ST, ["all", t("Все")]].map(([k, nm]) =>
        `<button type="button" class="chip ${flt.status === k ? "on" : ""}" data-fst="${k}">${esc(nm)} <span class="num">${n(k)}</span></button>`).join("");
      const rows = shown();
      box.innerHTML = rows.length ? `<div class="card journal fb-list">${rows.map(row).join("")}</div>`
        : `<div class="card empty"><p>${list.length ? t("Нет записей по этим отборам.") : t("Замечаний пока нет. Нажмите «Замечание», чтобы написать первое.")}</p></div>`;
      const u = list.filter((r) => r.unread).length;
      $("#fbSub").textContent = t("Новых: {n}", { n: n("new") }) + (u ? " · " + t("непрочитанных: {n}", { n: u }) : "");
      const tb = $("#fbThread"); if (tb) tb.scrollTop = tb.scrollHeight;
      loadThumbs();
    }
    async function loadList() {
      list = (await Api.rpc("feedback_list", { p: {} })) || [];
      const who = [...new Map(list.map((r) => [r.author_id, r.author_name || ""])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
      const sel = $("#fbWho");
      if (sel) { sel.innerHTML = `<option value="">${t("Все авторы")}</option>` + who.map(([id, n]) => `<option value="${esc(id)}">${esc(n)}</option>`).join(""); sel.value = flt.author; }
    }
    async function openThread(id) {
      keepDraft();
      if (open !== id) draft = { photos: [], text: "" };
      open = open === id ? null : id; thread = null;
      draw(); if (!open) return;
      try { const d = await Api.rpc("feedback_thread", { p: { fb: id, after: 0 } }); if (open !== id) return; thread = { id, msgs: (d && d.msgs) || [] }; }
      catch (_) { toast(t("Не получилось загрузить")); return; }
      const r = list.find((x) => x.id === id); if (r) { r.unread = false; updRow(r); }
      drawThread(); count();
      const sub = $("#fbSub"); if (sub) { const u = list.filter((x) => x.unread).length; sub.textContent = t("Новых: {n}", { n: list.filter((x) => x.status === "new").length }) + (u ? " · " + t("непрочитанных: {n}", { n: u }) : ""); }
      if (!matchMedia("(pointer: coarse)").matches) { const i = $("#fbIn"); if (i) i.focus(); }
    }
    async function more() {
      if (!thread || !open) return;
      const id = thread.id, after = thread.msgs.length ? thread.msgs[thread.msgs.length - 1].id : 0;
      try {
        const d = await Api.rpc("feedback_thread", { p: { fb: id, after } });
        const add = ((d && d.msgs) || []).filter((m) => !thread.msgs.some((x) => x.id === m.id));
        if (thread && thread.id === id && add.length) { thread.msgs.push(...add); drawThread(); syncRow(); }
      } catch (_) { /* next time */ }
    }
    function syncRow() {
      const r = list.find((x) => x.id === open); if (!r || !thread || !thread.msgs.length) return;
      const m = thread.msgs[thread.msgs.length - 1];
      Object.assign(r, { msgs: thread.msgs.length, last_at: m.created_at, last_name: m.kind === "ai" ? "Donai" : m.author_name, last_kind: m.kind, last_text: m.text });
      updRow(r);
    }
    // Refreshes one line of the list (count, last message, dot) without touching the open chat.
    function updRow(r) {
      const b = $(`#fbList [data-fb="${r.id}"]`); if (!b) return;
      const tmp = document.createElement("div"); tmp.innerHTML = row(r);
      const nb = tmp.querySelector("[data-fb]"); if (nb) b.replaceWith(nb);
    }
    async function askAi(id) {
      if (aiBusy || !Ai.on) return;
      aiBusy = true; drawThread();
      const r = list.find((x) => x.id === id);
      const d = await Api.fn("fb-ai", { fb: id, lang: L.lang, section_name: r ? secName(r.section) : "" }).catch(() => ({ error: "net" }));
      aiBusy = false;
      if (d && d.msg) { if (thread && thread.id === id && !thread.msgs.some((x) => x.id === d.msg.id)) thread.msgs.push(d.msg); syncRow(); }
      else toast(d && d.error === "no_question" ? t("Donai уже ответил. Напишите вопрос.") : aiErr(d && d.error));
      drawThread();
    }
    async function send(ai) {
      const i = $("#fbIn"); if (!i || !thread) return;
      const id = thread.id, text = i.value.trim();
      if (!text && !draft.photos.length) {
        if (ai) { askAi(id); return; }
        i.focus(); return;
      }
      const btns = $$("[data-fbc]"); btns.forEach((b) => { b.disabled = true; });
      try {
        const photos = await upload(draft.photos);
        const m = await Api.rpc("feedback_msg_add", { p: { fb: id, text, photos } });
        draft = { photos: [], text: "" }; i.value = ""; drawDraft(); sizeIn();
        if (thread && thread.id === id && m && !thread.msgs.some((x) => x.id === m.id)) thread.msgs.push(m);
        syncRow(); drawThread();
        if (ai || callsAi(text)) askAi(id);
      } catch (ex) { fail(ex); }
      btns.forEach((b) => { b.disabled = false; });
    }
    function sizeIn() { const i = $("#fbIn"); if (!i) return; i.style.height = "auto"; i.style.height = Math.min(160, i.scrollHeight + 2) + "px"; }
    // A new remark: text, up to 5 photos; the section is the page the person came from.
    function drawNew() {
      const box = $("#fbNew"); if (!box) return;
      if (!nf) { box.innerHTML = ""; return; }
      const keep = $("#fbNewText"); if (keep) nf.text = keep.value;
      const secs = allSections.filter((s) => s.ready && s.id !== "feedback" && canSee(state.role, s.id));
      box.innerHTML = `<div class="card fb-new fade-in">
        <div class="fb-new-row"><select class="select in-sm" id="fbNewSec" aria-label="${esc(t("Раздел"))}"><option value="">${t("Общее")}</option>${secs.map((s) => `<option value="${esc(s.id)}"${nf.section === s.id ? " selected" : ""}>${esc(s.name)}</option>`).join("")}</select>
          <span class="fb-tip">${t("Сайт сам запомнит, кто и когда написал.")}</span></div>
        <textarea class="input" id="fbNewText" rows="3" maxlength="4000" placeholder="${esc(t("Что не так или что улучшить? Скриншот можно вставить сюда: {k}", { k: pasteKeys() }))}" aria-label="${esc(t("Текст замечания"))}">${esc(nf.text || "")}</textarea>
        <div class="fb-acts"><button type="button" class="chip" data-fbn="att" title="${t("Фото, файл или скриншот ({k})", { k: pasteKeys() })}">${I.clip}<span>${t("Прикрепить")}</span></button>${pickThumbs(nf.photos, "fbnrm")}
          <span class="fb-foot"><button type="button" class="btn btn-sm" data-fbn="cancel">${t("Отмена")}</button>
          <button type="button" class="btn btn-sm btn-primary" data-fbn="send"${nf.busy ? " disabled" : ""}>${I.send}${nf.busy ? t("Отправляю…") : t("Отправить")}</button></span></div></div>`;
      $("#fbNewSec").onchange = (e) => { nf.section = e.target.value; };
    }
    async function sendNew() {
      if (!nf || nf.busy) return;
      const text = ($("#fbNewText").value || "").trim(); nf.text = text;
      if (!text) { toast(t("Напишите, что не так.")); $("#fbNewText").focus(); return; }
      nf.busy = true; drawNew();
      let r;
      try {
        const photos = await upload(nf.photos);
        r = await Api.rpc("feedback_add", { p: { text, photos, section: nf.section || "", page: nf.section ? "#/" + nf.section : "#/feedback", lang: L.lang, source: "button",
          device: `${window.innerWidth}×${window.innerHeight} · ${navigator.userAgent}` } });
      } catch (ex) { nf.busy = false; drawNew(); fail(ex); return; }
      nf = null; drawNew();
      toast(t("Замечание {n} записано. Спасибо!", { n: docNo("fb", r && r.doc_no) }));
      flt.status = "open"; flt.author = "";
      try { await loadList(); } catch (_) {}
      if (r && r.id) { open = null; await openThread(r.id); } else draw();
    }
    async function save(id, patch) {
      try { await Api.rpc("feedback_set", { p: { id, ...patch } }); }
      catch (ex) { fail(ex); return; }
      const r = list.find((x) => x.id === id);
      if (r) Object.assign(r, patch);
      toast(t("Сохранено")); keepDraft(); draw(); await more(); count();
    }
    async function tick() {
      if (document.visibilityState !== "visible" || state.route !== "feedback") return;
      ticks++;
      if (open) await more();
      else if (!nf && ticks % 6 === 0) { try { await loadList(); draw(); } catch (_) {} }
      count();
    }
    async function render(main) {
      open = null; thread = null; nf = null; draft = { photos: [], text: "" }; aiBusy = false;
      main.adFresh = { safe: true, run: async () => { if (open) return more(); await loadList(); draw(); }, dirty: () => !!(nf && nf.photos.length || draft.photos.length) || window.AdonaiRefresh.typed(main) };
      main.innerHTML = `
        <div class="page-head fade-in"><div><h1 class="page-title">${t("Замечания")}</h1><div class="page-sub" id="fbSub"></div></div>
          <button type="button" class="btn btn-primary btn-sm" id="fbAdd">${I.plus}${t("Замечание")}</button></div>
        <div id="fbNew"></div>
        <div class="card filters fb-filters fade-in"><div class="chips" id="fbSt"></div>
          <select class="select" id="fbWho" aria-label="${esc(t("Автор"))}"><option value="">${t("Все авторы")}</option></select></div>
        <div id="fbList"><div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div></div></div>`;
      $("#fbAdd").onclick = () => {
        if (!nf) { const from = state.fromRoute === "cashbook" || state.fromRoute === "cashday" ? "cash" : state.fromRoute === "paysheet" || state.fromRoute === "privpay" ? "payroll" : state.fromRoute; nf = { text: "", photos: [], section: allSections.some((s) => s.id === from && s.id !== "feedback") ? from : "" }; }
        drawNew(); const i = $("#fbNewText"); if (i) i.focus();
      };
      $("#fbNew").onclick = (e) => {
        const rm = e.target.closest("[data-fbnrm]"); if (rm && nf) { nf.photos.splice(Number(rm.dataset.fbnrm), 1); drawNew(); return; }
        const b = e.target.closest("[data-fbn]"); if (!b || !nf) return;
        const a = b.dataset.fbn;
        if (a === "cancel") { nf = null; drawNew(); }
        if (a === "att") addPhoto(attachPick(b), nf);
        if (a === "send") sendNew();
      };
      $("#fbSt").onclick = (e) => { const b = e.target.closest("[data-fst]"); if (b) { flt.status = b.dataset.fst; open = null; thread = null; draw(); } };
      $("#fbWho").onchange = (e) => { flt.author = e.target.value; open = null; thread = null; draw(); };
      $("#fbList").onclick = (e) => {
        const im = e.target.closest("[data-fbimg]"); if (im) { e.stopPropagation(); bigPhoto(im.dataset.fbimg); return; }
        const rm = e.target.closest("[data-fbrm]"); if (rm) { draft.photos.splice(Number(rm.dataset.fbrm), 1); drawDraft(); return; }
        const c = e.target.closest("[data-fbc]"); if (c) {
          const a = c.dataset.fbc;
          if (a === "send") send(false); if (a === "ai") send(true);
          if (a === "att") addPhoto(attachPick(c), draft);
          return;
        }
        const s = e.target.closest("[data-fbs]"); if (s) { save(open, { status: s.dataset.fbs }); return; }
        const b = e.target.closest("[data-fb]"); if (b) openThread(Number(b.dataset.fb));
      };
      $("#fbList").addEventListener("input", (e) => { if (e.target.id === "fbIn") sizeIn(); });
      // Скриншот из буфера (Ctrl+V / ⌘+V) — в черновик сообщения или нового замечания.
      $("#fbList").addEventListener("paste", (e) => { if (e.target.id !== "fbIn") return; const f = pastedImage(e); if (f) addPhoto(Promise.resolve(f), draft); });
      $("#fbNew").addEventListener("paste", (e) => { if (e.target.id !== "fbNewText" || !nf) return; const f = pastedImage(e); if (f) addPhoto(Promise.resolve(f), nf); });
      $("#fbList").addEventListener("keydown", (e) => { if (e.target.id === "fbIn" && e.key === "Enter" && !e.shiftKey && !e.isComposing && !matchMedia("(pointer: coarse)").matches) { e.preventDefault(); send(false); } });
      try { await loadList(); }
      catch (_) { $("#fbList").innerHTML = `<div class="card empty"><p>${t("Не получилось загрузить")}</p></div>`; return; }
      if (state.route !== "feedback") return;
      const fm = location.hash.match(/^#\/feedback\/(\d+)/);
      if (fm) {
        const fid = Number(fm[1]);
        const found = list.find((x) => Number(x.id) === fid);
        if (found && flt.status === "open" && found.status !== "new" && found.status !== "discuss") flt.status = "all";
        draw(); count();
        if (found) openThread(fid);
      } else {
        draw(); count();
      }
      clearInterval(pageTimer); pageTimer = setInterval(tick, 10000);
    }
    return { render, count };
  })();

  /* ================= TERMINALS ================= */
  // Card terminals and the bank's names for shops: which shop each belongs to. Card payments reach the shop through them.
  const Terms = (() => {
    let data = { terminals: [], names: [] }, points = [], q = "";
    const ERR = { not_allowed: t("Нет прав на это действие."), bad_terminal: t("Номер терминала: латинские буквы и цифры, от 4 знаков."), terminal_exists: t("Такой терминал уже есть."),
      bad_point: t("Выберите магазин из списка."), too_long: t("Слишком длинная заметка."), not_found: t("Запись не найдена. Обновите страницу.") };
    const errText = (e) => { const m = String((e && e.message) || ""); const k = Object.keys(ERR).find((x) => m.includes(x)); return k ? ERR[k] : /fetch|network/i.test(m) ? t("Нет связи с сервером. Проверьте интернет.") : t("Не получилось. Попробуйте ещё раз."); };
    const ptOpts = (sel) => {
      const cities = [...new Set(points.map((p) => p.city || ""))];
      return `<option value="">${esc(t("Не привязан"))}</option>` + cities.map((c) => `<optgroup label="${esc(c || t("Без города"))}">${points.filter((p) => (p.city || "") === c).map((p) => `<option value="${esc(p.id)}"${p.id === sel ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</optgroup>`).join("");
    };
    async function load() {
      const [l, p] = await Promise.all([Api.rpc("pos_terminals_list"), Api.rpc("cash_points_list").catch(() => null)]);
      data = { terminals: (l && l.terminals) || [], names: (l && l.names) || [] };
      points = (p && p.points) || [];
    }
    async function render(main) {
      main.innerHTML = `<div class="page-head fade-in"><div><h1 class="page-title">${t("Терминалы")}</h1><div class="page-sub">${t("Какой терминал в каком магазине. По ним платежи эквайринга попадают в магазин.")}</div></div></div>
        <div class="tm-tools"><label class="search">${I.search}<input class="input" id="tmQ" type="search" autocomplete="off" placeholder="${esc(t("Терминал, магазин, город"))}" value="${esc(q)}"></label>
          <form class="tm-add" id="tmAdd" novalidate><input class="input input-sm num" id="tmNew" maxlength="20" placeholder="${esc(t("Новый терминал"))}" autocomplete="off"><select class="select input input-sm" id="tmNewPt"></select><button class="btn btn-sm btn-primary" type="submit">${I.plus}${t("Добавить")}</button></form></div>
        <div id="tmPage"><div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div></div></div>`;
      try { await load(); } catch (e) { $("#tmPage").innerHTML = `<div class="card empty"><p>${esc(errText(e))}</p></div>`; return; }
      if (state.route !== "terminals") return;
      $("#tmNewPt").innerHTML = ptOpts("");
      $("#tmQ").oninput = (e) => { q = e.target.value; draw(); };
      $("#tmAdd").onsubmit = async (e) => {
        e.preventDefault();
        const v = $("#tmNew").value.trim().toUpperCase(); if (!v) { $("#tmNew").focus(); return; }
        try { await Api.rpc("pos_terminal_save", { p: { terminal: v, point: $("#tmNewPt").value || null, active: true } }); $("#tmNew").value = ""; toast(t("Терминал добавлен")); await load(); draw(); }
        catch (ex) { toast(errText(ex)); }
      };
      draw();
    }
    function draw() {
      const page = $("#tmPage"); if (!page) return;
      const v = q.trim().toLowerCase();
      const hit = (...xs) => !v || xs.some((x) => String(x || "").toLowerCase().includes(v));
      const ts = data.terminals.filter((x) => hit(x.terminal, x.point, x.city, x.note, ...(x.names || [])))
        .sort((a, b) => (a.point_id ? 1 : 0) - (b.point_id ? 1 : 0) || String(a.city || "").localeCompare(String(b.city || ""), L.locale) || String(a.point || "").localeCompare(String(b.point || ""), L.locale));
      const ns = data.names.filter((x) => hit(x.bank_name, x.point));
      const none = data.terminals.filter((x) => !x.point_id).length + data.names.filter((x) => !x.point_id).length;
      page.innerHTML = `${none ? `<div class="hint tm-hint">${esc(t("Без магазина: {n}. Их платежи в «Банке» светятся красным.", { n: nf0.format(none) }))}</div>` : ""}
        <div class="card tm-list">${ts.map((x) => `<div class="tm-row${x.point_id ? "" : " none"}${x.active === false ? " off" : ""}" data-tid="${esc(x.id)}">
          <b class="num tm-no">${esc(x.terminal)}</b>
          <select class="select input input-sm" data-tp aria-label="${esc(t("Магазин"))}">${ptOpts(x.point_id)}</select>
          <input class="input input-sm" data-tn maxlength="200" placeholder="${esc(t("Заметка"))}" value="${esc(x.note || "")}">
          <label class="tm-act"><input type="checkbox" data-ta${x.active === false ? "" : " checked"}>${t("Работает")}</label>
          <span class="tm-names">${(x.names || []).map((n) => `<span class="flag idle">${esc(n)}</span>`).join("")}</span></div>`).join("") || `<div class="empty"><p>${t("Ничего не нашлось")}</p></div>`}</div>
        ${ns.length ? `<div class="d-section">${t("Названия точек в банке без терминала")} · ${ns.length}</div>
        <div class="card tm-list">${ns.map((x) => `<div class="tm-row${x.point_id ? "" : " none"}" data-nid="${esc(String(x.id))}">
          <span class="tm-bn">${esc(x.bank_name)}</span>
          <select class="select input input-sm" data-np aria-label="${esc(t("Магазин"))}">${ptOpts(x.point_id)}</select>
          <input class="input input-sm num" data-nt maxlength="20" placeholder="${esc(t("Номер терминала"))}" autocomplete="off"></div>`).join("")}</div>` : ""}`;
      page.onchange = async (e) => {
        const r = e.target.closest("[data-tid],[data-nid]"); if (!r) return;
        try {
          if (r.dataset.tid) {
            const x = data.terminals.find((y) => y.id === r.dataset.tid);
            await Api.rpc("pos_terminal_save", { p: { id: x.id, terminal: x.terminal, point: $("[data-tp]", r).value || null, note: $("[data-tn]", r).value, active: $("[data-ta]", r).checked } });
          } else {
            const term = $("[data-nt]", r).value.trim().toUpperCase();
            await Api.rpc("pos_name_set", { p: { id: Number(r.dataset.nid), point: $("[data-np]", r).value || null, terminal: term || null } });
          }
          toast(t("Сохранено")); await load(); draw();
        } catch (ex) { toast(errText(ex)); }
      };
    }
    return { render };
  })();

  /* ================= ЗАРПЛАТА ================= */
  // «Справочники → Сотрудники» (ставка за час по месяцам) и «Зарплата» → табель: часы днём и ночью по дням (Оля, Dec 13).
  const Pay = (() => {
    const ERR = { not_allowed: t("Нет прав на это действие."), bad_name: t("Укажите ФИО сотрудника."), bad_hours: t("В сутках не больше 24 часов."),
      bad_rate: t("Ставка не может быть меньше нуля."), not_found: t("Запись не найдена. Обновите страницу."),
      no_rules: t("Нет ставок налогов на этот месяц."), no_rate: t("Не у всех, кто работал, есть ставка."), locked: t("Ведомость уже не черновик."),
      bad_tax_id: t("РНОКПП — 10 цифр."), bad_iban: t("IBAN: UA и 27 цифр.") };
    const errText = (e) => { const m = String((e && e.message) || ""); const k = Object.keys(ERR).find((x) => m.includes(x)); return k ? ERR[k] : /fetch|network/i.test(m) ? t("Нет связи с сервером. Проверьте интернет.") : t("Не получилось. Попробуйте ещё раз."); };
    const can = () => accEdit("salary.sheet") || accEdit("ref.staff");
    const num = (v) => { const x = String(v || "").replace(/\s/g, "").replace(",", "."); return x === "" ? null : Number(x); };
    const ym = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
    let staff = [], companies = [], minHour = 0, q = "", showFired = false;
    let month = ym(new Date()), sheet = null, tq = "";
    const rateTxt = (r) => r == null ? "" : money(r);
    const hrs = (x) => { const n = Number(x) || 0; return n ? String(Math.round(n * 100) / 100).replace(".", L.decimal) : ""; };
    const coName = (id) => (companies.find((c) => c.id === id) || {}).name || "";
    const monthName = (m) => { const [y, mo] = m.split("-").map(Number); const s = new Date(y, mo - 1, 1).toLocaleDateString(L.locale, { month: "long", year: "numeric" }); return s.charAt(0).toUpperCase() + s.slice(1); };
    const shiftMonth = (m, k) => { const [y, mo] = m.split("-").map(Number); return ym(new Date(y, mo - 1 + k, 1)); };
    async function loadStaff() { const r = await Api.rpc("staff_list"); staff = (r && r.staff) || []; companies = (r && r.companies) || []; minHour = Number(r && r.min_hour) || 0; }

    /* ---------- Сотрудники: список строкой, карточка по нажатию ---------- */
    async function renderStaff(main) {
      main.innerHTML = `<div class="page-head fade-in"><div><h1 class="page-title">${t("Сотрудники")}</h1><div class="page-sub" id="stSub"></div></div>
          <div class="cash-acts">${can() ? `<button class="btn jb" id="stNew">${I.plus}${t("Сотрудник")}</button>` : ""}</div></div>
        <div class="st-tools fade-in"><label class="search">${I.search}<input class="input" id="stQ" type="search" autocomplete="off" placeholder="${esc(t("ФИО или должность"))}" value="${esc(q)}"></label>
          <label class="check-row st-fired"><input type="checkbox" id="stFired"${showFired ? " checked" : ""}> ${t("Уволенные")}</label></div>
        <div id="stList"><div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div><div class="sk sk-line"></div></div></div>`;
      try { await loadStaff(); } catch (e) { $("#stList").innerHTML = `<div class="card empty"><p>${esc(errText(e))}</p></div>`; return; }
      if (state.route !== "staff") return;
      const nb = $("#stNew"); if (nb) nb.onclick = () => openCard(null);
      $("#stQ").oninput = (e) => { q = e.target.value; drawStaff(); };
      $("#stFired").onchange = (e) => { showFired = e.target.checked; drawStaff(); };
      drawStaff();
    }
    const isFired = (s) => s.fired_on && s.fired_on < isoToday();
    function drawStaff() {
      const box = $("#stList"); if (!box || state.route !== "staff") return;
      const w = refNorm(q).split(" ").filter(Boolean);
      const list = staff.filter((s) => (showFired || !isFired(s)) && (!w.length || w.every((x) => refNorm([s.full_name, s.position, coName(s.company_id)].join(" ")).includes(x))));
      const sub = $("#stSub"); if (sub) sub.textContent = t("Работают: {n}", { n: staff.filter((s) => !isFired(s)).length }) + (staff.some(isFired) ? " · " + t("уволены: {n}", { n: staff.filter(isFired).length }) : "");
      if (!list.length) { box.innerHTML = `<div class="card empty"><p>${esc(staff.length ? t("Ничего не нашлось") : t("Сотрудников пока нет."))}</p></div>`; return; }
      box.innerHTML = `<div class="card dl fade-in">${list.map((s) => `<button type="button" class="dl-row${isFired(s) ? " off" : ""}" data-st="${esc(String(s.id))}">
          <span class="dl-name"><b>${esc(s.full_name)}</b><i>${esc([s.position, coName(s.company_id)].filter(Boolean).join(" · ") || t("Должность не указана"))}</i></span>
          <span class="dl-tags">${isFired(s) ? `<span class="flag idle">${esc(t("уволен {d}", { d: fmtD(s.fired_on) }))}</span>` : ""}${s.is_fop || !s.company_id ? `<span class="flag idle">${esc(t("ФОП"))}</span>` : Number(s.card_net) ? `<span class="flag idle" title="${esc(t("Официально на карту {c} ₴, остальное как ФОП по акту", { c: money(Number(s.card_net)) }))}">${esc(t("Офиц. + ФОП"))}</span>` : ""}${s.rate == null ? `<span class="flag wait">${esc(t("нет ставки"))}</span>` : ""}</span>
          <span class="dl-bal num">${s.rate == null ? "" : rateTxt(s.rate) + `<span class="cur">${esc(t("₴/ч"))}</span>`}</span></button>`).join("")}</div>`;
      box.onclick = (e) => { const b = e.target.closest("[data-st]"); if (b) openCard(Number(b.dataset.st)); };
    }
    const fmtD = (d) => d ? d.split("-").reverse().join(".") : "";
    const rateRow = (r) => `<div class="st-rate" data-rate><input class="input input-sm" type="month" data-rf value="${esc(r ? r.from.slice(0, 7) : month)}" aria-label="${esc(t("С месяца"))}">
        <input class="input input-sm num" data-rv inputmode="decimal" value="${r ? esc(String(Number(r.rate).toFixed(2)).replace(".", L.decimal)) : ""}" placeholder="0${esc(L.decimal)}00" aria-label="${esc(t("Ставка за час"))}"><span class="muted">${esc(t("₴/ч"))}</span>
        <button type="button" class="icon-btn" data-rx aria-label="${esc(t("Убрать"))}">×</button></div>`;
    let cardPush = false;
    async function openCard(id) {
      if (!staff.length && id) { try { await loadStaff(); } catch (ex) { toast(errText(ex)); return; } }
      const s = id ? staff.find((x) => x.id === id) : null; if (id && !s) { toast(t("Карточка недоступна")); return; }
      const ok = can();
      const coOpts = `<option value="" data-show>${t("МК")}</option>` + companies.map((c) => `<option value="${esc(c.id)}"${s && s.company_id === c.id ? " selected" : ""}>${esc(c.name)}</option>`).join("");
      const html = `<h2 class="d-title">${s ? esc(s.full_name) : t("Новый сотрудник")}</h2>
        <form class="card desk" id="stForm"><fieldset class="st-fs"${ok ? "" : " disabled"}>
          <div class="field"><label>${t("ФИО")}</label><input class="input" name="fio" maxlength="120" value="${s ? esc(s.full_name) : ""}" placeholder="${esc(t("Прізвище Ім'я По батькові"))}"></div>
          <div class="field two"><div><label>${t("Должность")}</label><input class="input" name="pos" maxlength="80" value="${s ? esc(s.position || "") : ""}"></div>
            <div><label>${t("Организация")}</label><select class="select input" name="company" data-ref="co">${coOpts}</select></div></div>
          <div class="field two"><div><label>${t("Принят")}</label><input class="input" type="date" name="hired" value="${s ? esc(s.hired_on || "") : ""}"></div>
            <div><label>${t("Уволен")}</label><input class="input" type="date" name="fired" value="${s ? esc(s.fired_on || "") : ""}"></div></div>
          <div class="field"><label>${t("Ставка за час на руки")}</label><div id="stRates">${((s && s.rates) || []).map(rateRow).join("") || rateRow(null)}</div>
            ${ok ? `<button type="button" class="btn btn-sm" id="stRateAdd">${I.plus}${t("Новая ставка")}</button>` : ""}<div class="field-note">${t("Новая ставка действует с выбранного месяца. Прошлые месяцы считаются по старой.")}${" " + t("Налоги сайт добавит сверху сам.")}</div></div>
          <label class="check-row"><input type="checkbox" name="fop"${!s || s.is_fop || !s.company_id ? " checked" : ""}${!s || !s.company_id ? " disabled" : ""}> ${t("ФОП по договору услуг: налоги платит сам")}</label>
          <div class="field-note" id="stFopNote"${s && s.company_id ? " hidden" : ""}>${t("В МК все работают как ФОП по договору услуг.")}</div>
          <div class="field" id="stCardBox"${s && s.company_id && !s.is_fop ? "" : " hidden"}><label>${t("Официально на карту, ₴ в месяц")}</label><input class="input num" name="cardnet" inputmode="decimal" value="${s && Number(s.card_net) ? esc(String(Number(s.card_net)).replace(".", L.decimal)) : ""}">
            <div class="field-note">${t("Налоги и ЕСВ с этой части сайт посчитает сам. Остальное — как ФОП в МК, по акту. Пусто — вся зарплата официально.")}</div></div>
          <details class="st-act"${s && (s.tax_id || s.iban || s.contract_no) ? " open" : ""}><summary>${t("Для акта ФОП")}</summary>
            <div class="field two"><div><label>${t("РНОКПП")}</label><input class="input num" name="taxid" inputmode="numeric" maxlength="10" value="${s ? esc(s.tax_id || "") : ""}"></div>
              <div><label>IBAN</label><input class="input num" name="iban" maxlength="34" value="${s ? esc(s.iban || "") : ""}" placeholder="UA…"></div></div>
            <div class="field two"><div><label>${t("Договор №")}</label><input class="input" name="cno" maxlength="40" value="${s ? esc(s.contract_no || "") : ""}"></div>
              <div><label>${t("от")}</label><input class="input" type="date" name="con" value="${s ? esc(s.contract_on || "") : ""}"></div></div>
            <div class="field-note">${t("Если пусто, сайт ищет РНОКПП и IBAN в контрагентах по ФИО.")}</div></details>
          <label class="check-row"><input type="checkbox" name="esvmin"${s && s.esv_no_min ? " checked" : ""}> ${t("ЕСВ без минимума: совместитель или человек с инвалидностью")}</label>
          <div class="field"><label>${t("Примечание")}</label><input class="input" name="note" maxlength="200" value="${s ? esc(s.note || "") : ""}"></div>
          ${ok ? `<button class="btn btn-primary" type="submit">${s ? t("Сохранить") : t("Добавить сотрудника")}</button>` : ""}
        </fieldset></form>${s ? `<div id="stWorkdayBox"></div><div id="stDocsBox"></div>` : ""}`;
      cardPush = $("#drawer").classList.contains("show");
      if (cardPush) pushDrawer(html); else openDrawer(html);
      if (s && window.adonaiStaffWorkday) window.adonaiStaffWorkday($("#stWorkdayBox"), s.id, { Api, esc, toast, lang: L.lang });
      if (s && window.adonaiStaffDocs) window.adonaiStaffDocs($("#stDocsBox"), s.id, { Api, esc, toast, lang: L.lang, takePhoto, pickFile, shrink: Ai.shrink, openDrawer, closeDrawer });
      const f = $("#stForm"), el = (n) => f.elements.namedItem(n);
      const rates = $("#stRates");
      const cardVis = () => { $("#stCardBox").hidden = !el("company").value || el("fop").checked; };
      el("company").addEventListener("change", () => { const mk = !el("company").value; el("fop").disabled = mk; if (mk) el("fop").checked = true; $("#stFopNote").hidden = !mk; cardVis(); });
      el("fop").addEventListener("change", cardVis);
      rates.onclick = (e) => { const x = e.target.closest("[data-rx]"); if (x) x.closest("[data-rate]").remove(); };
      const ra = $("#stRateAdd"); if (ra) ra.onclick = () => { rates.insertAdjacentHTML("beforeend", rateRow(null)); const r = rates.lastElementChild; $("[data-rv]", r).focus(); };
      f.onsubmit = async (e) => {
        e.preventDefault();
        if (el("fio").value.trim().length < 2) { toast(ERR.bad_name); el("fio").focus(); return; }
        const rs = [];
        for (const r of $$("[data-rate]", rates)) {
          const m = $("[data-rf]", r).value, v = $("[data-rv]", r).value.trim();
          if (!m && !v) continue;
          const n = num(v);
          if (!/^\d{4}-\d{2}$/.test(m) || !Number.isFinite(n) || n < 0) { toast(t("Ставка: укажите месяц и сумму за час")); $("[data-rv]", r).focus(); return; }
          if (rs.some((x) => x.from === m + "-01")) { toast(t("Две ставки с одного месяца")); return; }
          rs.push({ from: m + "-01", rate: Math.round(n * 100) / 100 });
        }
        const cn = el("cardnet").value.trim() ? num(el("cardnet").value) : 0;
        if (!Number.isFinite(cn) || cn < 0) { toast(ERR.bad_amount); el("cardnet").focus(); return; }
        const tid = el("taxid").value.replace(/\s/g, ""), ib = el("iban").value.replace(/\s/g, "").toUpperCase();
        if (tid && !/^\d{10}$/.test(tid)) { toast(ERR.bad_tax_id); el("taxid").focus(); return; }
        if (ib && !/^UA\d{27}$/.test(ib)) { toast(ERR.bad_iban); el("iban").focus(); return; }
        const b = $("button[type=submit]", f); b.disabled = true;
        try {
          await Api.rpc("staff_save", { p: { id: s ? s.id : null, full_name: el("fio").value, position: el("pos").value, company_id: el("company").value || null,
            hired_on: el("hired").value || null, fired_on: el("fired").value || null, note: el("note").value, esv_no_min: el("esvmin").checked, is_fop: !!el("company").value && el("fop").checked, rates: rs,
            card_net: el("company").value && !el("fop").checked ? Math.round(cn * 100) / 100 : 0, tax_id: tid, iban: ib, contract_no: el("cno").value, contract_on: el("con").value || null } });
          toast(t("Сотрудник сохранён"));
          try { await loadStaff(); } catch (_) { /* keep the old list */ }
          if (cardPush) { cardPush = false; closeTop(); } else closeDrawer();
          if (state.route === "staff") drawStaff();
          if (state.route === "payroll") loadSheet();
          if (state.route === "paysheet") loadPay();
        } catch (ex) { b.disabled = false; toast(errText(ex)); }
      };
      if (!s) setTimeout(() => el("fio").focus(), 350);
    }

    /* ---------- Зарплата → табель за месяц ---------- */
    async function render(main) {
      main.innerHTML = `<div class="page-head fade-in"><div><h1 class="page-title">${t("Табель")}</h1><div class="page-sub" id="tsSub"></div></div>
          <div class="cash-acts"><div class="ts-mon"><button type="button" class="btn jb" id="tsPrev" aria-label="${esc(t("Прошлый месяц"))}">‹</button><b id="tsMon"></b><button type="button" class="btn jb" id="tsNext" aria-label="${esc(t("Следующий месяц"))}">›</button></div>
          ${can() ? `<a class="btn jb" href="#/staff">${I.users}${t("Сотрудники")}</a>` : ""}<a class="btn jb jb-wide" href="#/paysheet" aria-pressed="false" title="${esc(t("Ведомость за месяц: начислено, удержано, к выплате"))}">${I.clipboard}${t("Ведомость")}</a>${bankBtn(false)}</div></div>
        <div class="ts-lock" id="tsLock" hidden></div>
        <div class="st-tools fade-in"><label class="search">${I.search}<input class="input" id="tsQ" type="search" autocomplete="off" placeholder="${esc(t("ФИО или должность"))}" value="${esc(tq)}"></label>
          <span class="ts-legend muted">${esc(t("В клетке: часы днём, под ними ночные."))} <i class="ts-key auto"></i>${esc(t("поставлено само по смене"))} <i class="ts-key lost"></i>${esc(t("смена не закрыта"))}</span></div>
        <div id="tsBox"><div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div><div class="sk sk-line"></div></div></div>`;
      $("#tsPrev").onclick = () => { month = shiftMonth(month, -1); loadSheet(); };
      $("#tsNext").onclick = () => { month = shiftMonth(month, 1); loadSheet(); };
      $("#tsQ").oninput = (e) => { tq = e.target.value; drawSheet(); };
      loadSheet();
    }
    let sid = 0;
    async function loadSheet() {
      const my = ++sid;
      const mon = $("#tsMon"); if (mon) mon.textContent = monthName(month);
      try {
        const r = await Api.rpc("timesheet_month", { p_month: month + "-01" });
        if (my !== sid) return;
        sheet = r;
      } catch (e) { const b = $("#tsBox"); if (b) b.innerHTML = `<div class="card empty"><p>${esc(errText(e))}</p></div>`; return; }
      drawSheet();
    }
    function dayInfo(d) {
      const [y, mo] = month.split("-").map(Number); const dt = new Date(y, mo - 1, d); const wd = dt.getDay();
      return { wd: dt.toLocaleDateString(L.locale, { weekday: "short" }).slice(0, 2), off: wd === 0 || wd === 6, today: isoToday() === month + "-" + String(d).padStart(2, "0") };
    }
    function drawSheet() {
      const box = $("#tsBox"); if (!box || state.route !== "payroll" || !sheet) return;
      const locked = sheet.status && sheet.status !== "draft", edit = can() && !locked;
      const lk = $("#tsLock"); if (lk) { lk.hidden = !locked; lk.textContent = locked ? (sheet.status === "approved" ? t("Ведомость за месяц утверждена. Табель закрыт для изменений.") : t("Ведомость за месяц на утверждении. Табель закрыт для изменений.")) : ""; }
      const days = sheet.days, D = Array.from({ length: days }, (_, i) => i + 1), di = D.map(dayInfo);
      const w = refNorm(tq).split(" ").filter(Boolean);
      const list = (sheet.staff || []).filter((s) => !w.length || w.every((x) => refNorm([s.full_name, s.position].join(" ")).includes(x)));
      const tot = list.reduce((a, s) => [a[0] + Number(s.hours || 0), a[1] + Number(s.night || 0)], [0, 0]);
      const sub = $("#tsSub"); if (sub) sub.textContent = t("Сотрудников: {n}", { n: (sheet.staff || []).length }) + " · " + t("часов: {h}, из них ночных: {n}", { h: hrs(tot[0] + tot[1]) || "0", n: hrs(tot[1]) || "0" });
      if (!list.length) { box.innerHTML = `<div class="card empty"><p>${esc((sheet.staff || []).length ? t("Ничего не нашлось") : t("В этом месяце нет сотрудников. Добавьте их в «Справочники → Сотрудники»."))}</p></div>`; return; }
      const FT = (sheet.fleet && sheet.fleet.trips) || {}, SH = sheet.shops || {};
      const cell = (s, d) => { const c = (s.cells || {})[d]; const h = c ? Number(c[0]) : 0, n = c ? Number(c[1]) : 0;
        const tr = (FT[s.id] || {})[d], so = (SH[s.id] || {})[d], au = (s.auto || []).includes(d);
        const tt = [tr ? tripsTitle(tr) : "", so ? shopLine(so) : "", au ? t("Поставлено само по смене. Если поправить, клетка станет ручной.") : ""].filter(Boolean).join("\n");
        const st = so ? (Number(so.hours) > 16 ? " lost" : " run") : "";
        return `<td class="ts-c${di[d - 1].off ? " off" : ""}${di[d - 1].today ? " now" : ""}${tr ? " trip" + (h || n ? "" : " todo") : ""}${au ? " auto" : ""}${st}" data-e="${s.id}" data-d="${d}"${tt ? ` title="${esc(tt)}"` : ""}>${h || n ? `<b>${hrs(h)}</b>${n ? `<i>${hrs(n)}</i>` : ""}` : so && Number(so.hours) > 16 ? "<b>?</b>" : ""}</td>`; };
      box.innerHTML = fleetNotes() + `<div class="card ts-wrap fade-in"><table class="ts${edit ? " edit" : ""}"><thead><tr><th class="ts-n">${t("Сотрудник")}</th>${D.map((d) => `<th class="${di[d - 1].off ? "off" : ""}${di[d - 1].today ? " now" : ""}"><b>${d}</b><i>${esc(di[d - 1].wd)}</i></th>`).join("")}<th class="ts-t">${t("Днём")}</th><th class="ts-t">${t("Ночью")}</th><th class="ts-t">${t("₴/ч")}</th></tr></thead>
        <tbody>${list.map((s) => `<tr data-row="${s.id}"><th class="ts-n"><a data-card="${s.id}" title="${esc(s.position || "")}">${esc(s.full_name)}</a></th>${D.map((d) => cell(s, d)).join("")}<td class="ts-t num" data-th>${hrs(s.hours)}</td><td class="ts-t num" data-tn>${hrs(s.night)}</td><td class="ts-t num${s.rate == null ? " warn" : ""}">${s.rate == null ? "—" : rateTxt(s.rate)}</td></tr>`).join("")}</tbody>
        <tfoot><tr><th class="ts-n">${t("Итого")}</th>${D.map((d) => { const x = list.reduce((a, s) => { const c = (s.cells || {})[d]; return c ? a + Number(c[0]) + Number(c[1]) : a; }, 0); return `<td class="${di[d - 1].off ? "off" : ""}">${hrs(x)}</td>`; }).join("")}<td class="ts-t num">${hrs(tot[0])}</td><td class="ts-t num">${hrs(tot[1])}</td><td></td></tr></tfoot></table></div>`;
      box.onclick = (e) => {
        const a = e.target.closest("[data-card]"); if (a) { openCard(Number(a.dataset.card)); return; }
        const c = e.target.closest("td[data-e]"); if (c && edit) editCell(c);
      };
    }
    // Автопарк и смены продавцов → табель: часы своих рейсов и смен ставятся сами (Оля, 24.12.2026); записанное вручную не затирается
    const shopLine = (x) => Number(x.hours) > 16 ? t("Смена продавца с {a} не закрыта ({p}). Нажмите, чтобы поставить время конца.", { a: x.from, p: x.point })
      : t("Смена продавца идёт с {a} ({p})", { a: x.from, p: x.point });
    const tEnd = (x) => x.to === "00:00" && x.cross ? "24:00" : x.to;
    function tripLine(x) {
      if (x.open) return t("Путевой лист {no}: выехал в {a}, смена не закрыта", { no: x.no, a: x.from });
      const p = [t("Путевой лист {no}: {a}–{b}", { no: x.no, a: x.from, b: tEnd(x) })];
      p.push(t("днём {h} ч, ночью {n} ч", { h: hrs(x.h) || "0", n: hrs(x.n) || "0" }));
      if (x.stops) p.push(t("точек: {n}", { n: x.stops }));
      if (x.km != null) p.push(t("{n} км", { n: x.km }));
      if (x.cross) p.push(t("смена через полночь"));
      if (!x.own) p.push(t("наёмный рейс: оплата за рейс, в табель не ставить"));
      return p.join(" · ");
    }
    const tripsTitle = (tr) => tr.map(tripLine).join("\n");
    function fleetNotes() {
      const f = sheet.fleet; if (!f) return "";
      const L2 = [];
      if ((f.unlinked || []).length) L2.push(t("Рейсы водителей без карточки сотрудника, их часов нет в табеле: {l}. Связать можно в «Автопарк → Водители».", { l: f.unlinked.map((x) => x.driver + " (" + x.trips + ")").join(", ") }));
      if ((f.not_in_ts || []).length) L2.push(t("Водитель связан с сотрудником, но сотрудника нет в табеле этого месяца: {l}.", { l: f.not_in_ts.map((x) => x.name).join(", ") }));
      if ((f.hired || []).length) L2.push(t("Наёмные рейсы у сотрудника из табеля: {l}. За такой рейс платят отдельно, проверьте, чтобы не заплатить дважды.", { l: f.hired.map((x) => x.driver + " (" + x.trips + ")").join(", ") }));
      const any = Object.keys(f.trips || {}).length;
      if (!L2.length && !any) return "";
      return `<div class="ts-fleet fade-in">${any ? `<div class="muted">${esc(t("Синяя рамка: в этот день был рейс по путевому листу. Часы своих рейсов ставятся сами, когда смена закрыта. Нажмите на клетку, чтобы увидеть время."))}</div>` : ""}${L2.map((x) => `<div class="warn">${esc(x)}</div>`).join("")}</div>`;
    }
    // a small box over the cell: day and night hours; Enter saves and goes to the next day
    function closePop() { const p = $("#tsPop"); if (p) p.remove(); $$(".ts-c.sel").forEach((x) => x.classList.remove("sel")); }
    function tripBox(e, d) {
      const tr = (((sheet.fleet && sheet.fleet.trips) || {})[e] || {})[d]; if (!tr) return "";
      const own = tr.filter((x) => x.own && !x.open), h = own.reduce((a, x) => a + Number(x.h), 0), n = own.reduce((a, x) => a + Number(x.n), 0);
      return `<div class="ts-pop-t">${tr.map((x) => `<div>${esc(tripLine(x))}</div>`).join("")}${own.length ? `<button type="button" class="chip" data-q="${Math.round(h * 100) / 100},${Math.round(n * 100) / 100}" title="${esc(t("Время от начала до конца смены. Перерывы не вычтены, поправьте, если нужно."))}">${esc(t("Как в путевом: {h}", { h: hrs(h) + (n ? "+" + hrs(n) : "") }))}</button>` : ""}</div>`;
    }
    const plus8 = (hm) => { const [h, m] = String(hm).split(":").map(Number); return String((h + 8) % 24).padStart(2, "0") + ":" + String(m || 0).padStart(2, "0"); };
    function shopBox(e, d) {
      const so = ((sheet.shops || {})[e] || {})[d]; if (!so) return "";
      return `<div class="ts-pop-t"><div>${esc(shopLine(so))}</div><div class="ts-pop-f"><label>${t("Конец смены")}<input class="input input-sm num" id="tpEnd" type="time" value="${esc(plus8(so.from))}"></label><button type="button" class="btn btn-sm" id="tpFix" data-sid="${esc(String(so.id))}" data-from="${esc(so.from)}">${t("Закрыть смену")}</button></div></div>`;
    }
    async function fixShift(btn, d) {
      const v = ($("#tpEnd") || {}).value || ""; if (!/^\d\d:\d\d$/.test(v)) { toast(t("Укажите время конца смены")); return; }
      const day = month + "-" + String(d).padStart(2, "0"), end = new Date(day + "T" + v + ":00");
      if (v <= btn.dataset.from) end.setDate(end.getDate() + 1);   // конец после полуночи
      btn.disabled = true;
      try { await Api.rpc("shop_shift_fix", { p_id: Number(btn.dataset.sid), p_end: end.toISOString() }); toast(t("Смена закрыта, часы встали в табель")); closePop(); loadSheet(); }
      catch (ex) { btn.disabled = false; const m = String((ex && ex.message) || ""); toast(m.includes("bad_end") ? t("Конец смены должен быть позже начала, не в будущем и не позже чем через сутки") : m.includes("locked") ? t("Ведомость за месяц утверждена. Табель закрыт для изменений.") : errText(ex)); }
    }
    function editCell(td) {
      closePop();
      const e = Number(td.dataset.e), d = Number(td.dataset.d);
      const s = (sheet.staff || []).find((x) => x.id === e); if (!s) return;
      const c = (s.cells || {})[d] || [0, 0];
      td.classList.add("sel");
      const pop = document.createElement("div");
      pop.id = "tsPop"; pop.className = "ts-pop card";
      pop.innerHTML = `<div class="ts-pop-h"><b>${esc(s.full_name)}</b><span class="muted">${esc(new Date(month + "-" + String(d).padStart(2, "0") + "T12:00").toLocaleDateString(L.locale, { weekday: "short", day: "numeric", month: "long" }))}</span></div>
        <div class="ts-pop-f"><label>${t("Днём")}<input class="input input-sm num" id="tpH" inputmode="decimal" value="${esc(hrs(c[0]))}"></label><label>${t("Ночью")}<input class="input input-sm num" id="tpN" inputmode="decimal" value="${esc(hrs(c[1]))}"></label></div>
        ${tripBox(e, d)}${shopBox(e, d)}<div class="ts-pop-q">${[[8, 0], [12, 0], [16, 8], [24, 0], [0, 0]].map(([h, n]) => `<button type="button" class="chip" data-q="${h},${n}">${h || n ? h + (n ? "+" + n : "") : esc(t("Пусто"))}</button>`).join("")}</div>
        <div class="ts-pop-a"><button type="button" class="btn btn-sm" id="tpX">${t("Отмена")}</button><button type="button" class="btn btn-sm btn-primary" id="tpOk">${t("Записать")}</button></div>`;
      document.body.appendChild(pop);
      const r = td.getBoundingClientRect(), pw = pop.offsetWidth || 260, ph = pop.offsetHeight || 170;
      let x = r.left + r.width / 2 - pw / 2, y = r.bottom + 6;
      if (y + ph > innerHeight - 8) y = Math.max(8, r.top - ph - 6);
      pop.style.left = Math.max(8, Math.min(x, innerWidth - pw - 8)) + "px"; pop.style.top = y + "px";
      const H = $("#tpH"), N = $("#tpN");
      const save = async (next) => {
        const h = H.value.trim() ? num(H.value) : 0, n = N.value.trim() ? num(N.value) : 0;
        if (!Number.isFinite(h) || !Number.isFinite(n) || h < 0 || n < 0 || h + n > 24) { toast(ERR.bad_hours); H.focus(); return; }
        $("#tpOk").disabled = true;
        try {
          await Api.rpc("timesheet_set", { p: { cells: [{ e, d: month + "-" + String(d).padStart(2, "0"), h, n }] } });
          s.cells = s.cells || {};
          const old = s.cells[d] || [0, 0];
          if (h || n) s.cells[d] = [h, n]; else delete s.cells[d];
          s.hours = Number(s.hours || 0) - Number(old[0]) + h; s.night = Number(s.night || 0) - Number(old[1]) + n;
          closePop(); drawSheet();
          if (next && d < sheet.days) { const nx = $(`td[data-e="${e}"][data-d="${d + 1}"]`); if (nx) editCell(nx); }
        } catch (ex) { const ok = $("#tpOk"); if (ok) ok.disabled = false; toast(errText(ex)); }
      };
      pop.onclick = (ev) => { const qb = ev.target.closest("[data-q]"); if (qb) { const [h, n] = qb.dataset.q.split(","); H.value = h === "0" ? "" : h; N.value = n === "0" ? "" : n; save(false); } };
      $("#tpX").onclick = closePop; $("#tpOk").onclick = () => save(false);
      if ($("#tpFix")) $("#tpFix").onclick = (ev) => fixShift(ev.currentTarget, d);
      pop.onkeydown = (ev) => { if (ev.key === "Escape") closePop(); if (ev.key === "Enter") { ev.preventDefault(); if (ev.target.id === "tpEnd" && $("#tpFix")) fixShift($("#tpFix"), d); else save(true); } };
      if (window.matchMedia && matchMedia("(pointer: fine)").matches) { H.focus(); H.select(); }
    }
    /* ---------- Зарплата → ведомость за месяц: начислено, удержано, к выплате; согласование ---------- */
    // Колонки как в файле Оли. Ручные суммы (премия, отпускные, на карту, аванс, штраф, по заявке) правятся в черновике.
    const PCOLS = [
      ["base", "Осн.", "Основная и дополнительная: дневные часы × ставка"], ["night_pay", "Ночные", "Ночные часы × ставка × 1,2"],
      ["bonus", "Премия", "", 1], ["tax", "Налог", "ПДФО + ВС + ЕСВ с суммы на карту"], ["accrued", "Начислено", "", 0, "sum"],
      ["vacation", "Отпускные", "", 1], ["card", "На карту", "", 1], ["adv", "Аванс нал.", "II аванс наличными", 1], ["fine", "Штраф", "", 1],
      ["withheld", "Удержано", "На карту + аванс + налог + штраф", 0, "sum"], ["paid_req", "По заявке", "Выплачено по заявке", 1], ["rest", "К выплате", "", 0, "big"]];
    // По закону (с декабря 2026): налоги со всей начисленной суммы, ЕСВ сверху за счёт фирмы, аванс за 1–15 число сам по табелю.
    const LCOLS = [
      ["base", "Осн.", "Дневные часы × ставка на руки, плюс налоги сверху"], ["night_pay", "Ночные", "Ночные часы × ставка × 1,2 (КЗпП ст. 108), плюс налоги сверху"],
      ["bonus", "Премия", "Впишите сумму на руки, налоги сайт добавит сам", 1], ["vacation", "Отпускные", "Впишите сумму на руки, налоги сайт добавит сам", 1], ["accrued", "Начислено", "Вся сумма до налогов", 0, "sum"],
      ["tax", "Налог", "ПДФО 18% + военный сбор 5% из начисленного"], ["adv", "Аванс", "За 1–15 число, на руки. Считается сам по табелю; можно вписать свою сумму", 1],
      ["fine", "Штраф", "Закон разрешает удержать только ущерб, не больше 20% зарплаты (КЗпП ст. 127, 128)", 1],
      ["withheld", "Удержано", "Налог + аванс + штраф", 0, "sum"], ["paid_req", "По заявке", "Выплачено по заявке", 1], ["rest", "К выплате", "", 0, "big"],
      ["esv", "ЕСВ", "22% сверху, платит фирма до 20 числа следующего месяца; не меньше, чем с минимальной зарплаты"]];
    const law = () => !!pay && pay.calc === "law";
    const cols = () => law() ? LCOLS : PCOLS;
    let FIELDS = PCOLS.filter((c) => c[3]).map((c) => c[0]);
    let pay = null, pq = "";
    const m0 = (v) => { const n = Number(v) || 0; return n ? money(n) : ""; };
    const whenTxt = (iso) => iso ? new Date(iso).toLocaleString(L.locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
    /* ---------- акты наданих послуг ФОП за месяц (ЗУ «Про бухоблік» ст. 9: назва, дата, сторони, зміст і обсяг, підписи) ---------- */
    const UA_M = ["січня", "лютого", "березня", "квітня", "травня", "червня", "липня", "серпня", "вересня", "жовтня", "листопада", "грудня"];
    const UA_MN = ["січень", "лютий", "березень", "квітень", "травень", "червень", "липень", "серпень", "вересень", "жовтень", "листопад", "грудень"];
    function uaWords(sum) {
      const ones = [["", "один", "два", "три", "чотири", "п'ять", "шість", "сім", "вісім", "дев'ять"], ["", "одна", "дві", "три", "чотири", "п'ять", "шість", "сім", "вісім", "дев'ять"]];
      const teens = ["десять", "одинадцять", "дванадцять", "тринадцять", "чотирнадцять", "п'ятнадцять", "шістнадцять", "сімнадцять", "вісімнадцять", "дев'ятнадцять"];
      const tens = ["", "", "двадцять", "тридцять", "сорок", "п'ятдесят", "шістдесят", "сімдесят", "вісімдесят", "дев'яносто"];
      const hund = ["", "сто", "двісті", "триста", "чотириста", "п'ятсот", "шістсот", "сімсот", "вісімсот", "дев'ятсот"];
      const form = (n, f) => { const a = n % 100, b = n % 10; return a >= 11 && a <= 19 ? f[2] : b === 1 ? f[0] : b >= 2 && b <= 4 ? f[1] : f[2]; };
      const tri = (n, fem) => { const w = [hund[Math.floor(n / 100)]], r = n % 100; if (r >= 10 && r < 20) w.push(teens[r - 10]); else { w.push(tens[Math.floor(r / 10)]); w.push(ones[fem ? 1 : 0][r % 10]); } return w.filter(Boolean).join(" "); };
      const cents = Math.round(Number(sum) * 100), g = Math.floor(cents / 100), k = cents % 100;
      const parts = [], mil = Math.floor(g / 1e6), th = Math.floor(g / 1000) % 1000, rest = g % 1000;
      if (mil) parts.push(tri(mil, false), form(mil, ["мільйон", "мільйони", "мільйонів"]));
      if (th) parts.push(tri(th, true), form(th, ["тисяча", "тисячі", "тисяч"]));
      if (rest || !g) parts.push(rest ? tri(rest, true) : "нуль");
      const txt = parts.join(" ") + " " + form(g, ["гривня", "гривні", "гривень"]) + " " + String(k).padStart(2, "0") + " " + form(k, ["копійка", "копійки", "копійок"]);
      return txt.charAt(0).toUpperCase() + txt.slice(1);
    }
    const uaMoney = (v) => (Math.round(Number(v || 0) * 100) / 100).toLocaleString("uk-UA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const uaDate = (iso) => { if (!iso) return ""; const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number); return `${d} ${UA_M[m - 1]} ${y} р.`; };
    const uaHrs = (v) => String(Math.round(Number(v || 0) * 100) / 100).replace(".", ",");
    function actHtml(A, a) {
      const mm = Number(String(A.month).slice(5, 7)), yy = String(A.month).slice(0, 4), no = `${String(mm).padStart(2, "0")}${yy.slice(2)}-${a.e}`;
      const cu = A.customer, line = (w) => `<span class="line" style="min-width:${w || 150}px">&nbsp;</span>`;
      const svc = (A.service || "Послуги згідно з договором") + (a.position ? ` (${a.position})` : "");
      const nk = Number(A.night_k) || 1.2, rows = [];
      if (a.split) rows.push([`${svc} за ${UA_MN[mm - 1]} ${yy} р.`, "послуга", "1", uaMoney(a.sum), uaMoney(a.sum)]);
      else {
        if (Number(a.hours)) rows.push([`${svc}, денні години`, "год", uaHrs(a.hours), uaMoney(a.rate), uaMoney(a.base)]);
        if (Number(a.night)) rows.push([`${svc}, нічні години (×${String(nk).replace(".", ",")})`, "год", uaHrs(a.night), uaMoney(Number(a.rate) * nk), uaMoney(a.night_pay)]);
        const ex = Number(a.bonus || 0) + Number(a.vacation || 0);
        if (ex) rows.push(["Додаткова винагорода згідно з договором", "послуга", "1", uaMoney(ex), uaMoney(ex)]);
        const diff = Math.round((Number(a.sum) - Number(a.base || 0) - Number(a.night_pay || 0) - ex) * 100) / 100;
        if (Math.abs(diff) >= 0.01) rows.push(["Інше згідно з договором", "послуга", "1", uaMoney(diff), uaMoney(diff)]);
      }
      const ctr = a.contract_no ? `№ ${esc(a.contract_no)}${a.contract_on ? ` від ${esc(uaDate(a.contract_on))}` : ""}` : `№ ${line(60)} від ${line(110)}`;
      return `<div class="page"><h1 style="text-align:center">АКТ № ${esc(no)}<br>наданих послуг</h1>
        <p style="display:flex;justify-content:space-between"><span>м. ${line(110)}</span><span>${esc(uaDate(A.act_date))}</span></p>
        <p><b>Виконавець:</b> фізична особа-підприємець ${esc(a.full_name)}, РНОКПП ${a.tax_id ? esc(a.tax_id) : line(110)}, IBAN ${a.iban ? esc(a.iban) : line(220)}, платник єдиного податку.</p>
        <p><b>Замовник:</b> ${cu ? `${esc(cu.name)}, код ${esc(cu.tax_id || "")}${cu.iban ? `, IBAN ${esc(cu.iban)}` : ""}` : line(380)}.</p>
        <p>Сторони склали цей акт про те, що Виконавець надав, а Замовник прийняв послуги за договором ${ctr} за період з 1 по ${Number(String(A.act_date).slice(8, 10))} ${UA_M[mm - 1]} ${yy} р.:</p>
        <table><thead><tr><th>№</th><th>Найменування послуги</th><th>Од.</th><th>Кількість</th><th>Ціна, грн</th><th>Сума, грн</th></tr></thead>
        <tbody>${rows.map((r, i) => `<tr><td class="r">${i + 1}</td><td>${esc(r[0])}</td><td>${r[1]}</td><td class="r">${r[2]}</td><td class="r">${r[3]}</td><td class="r">${r[4]}</td></tr>`).join("")}
        <tr><td colspan="5" class="r b">Разом, без ПДВ:</td><td class="r b">${uaMoney(a.sum)}</td></tr></tbody></table>
        <p>Загальна вартість наданих послуг: <b>${esc(uaWords(a.sum))}</b>, без ПДВ (Виконавець не є платником ПДВ).</p>
        <p>Послуги надані в повному обсязі, якісно та вчасно. Сторони претензій одна до одної не мають.</p>
        <table style="margin-top:18px"><tr><td style="width:50%;border:0"><b>Від Виконавця</b><br>ФОП ${esc(a.full_name)}<br><br>${line(140)} / підпис</td>
          <td style="border:0"><b>Від Замовника</b><br>${cu ? esc(cu.name) : line(200)}<br><br>${line(140)} / підпис, М.П. (за наявності)</td></tr></table></div>`;
    }
    function printActs(A, list) {
      const w = window.open("", "_blank");
      if (!w) { toast(t("Разрешите всплывающие окна, чтобы напечатать.")); return; }
      w.document.write(`<!doctype html><html lang="uk"><head><meta charset="utf-8"><title>Акти наданих послуг</title><style>
        body{font:12px/1.45 Arial,sans-serif;color:#000;margin:18px}h1{font-size:15px;margin:0 0 10px}p{margin:6px 0}
        table{border-collapse:collapse;width:100%;margin:6px 0}td,th{border:1px solid #000;padding:3px 5px;vertical-align:top}th{background:#eee}
        .r{text-align:right;white-space:nowrap}.b{font-weight:700}.line{display:inline-block;border-bottom:1px solid #000}
        .page{page-break-after:always;max-width:760px}.page:last-child{page-break-after:auto}
      </style></head><body>${list.map((a) => actHtml(A, a)).join("")}<script>setTimeout(function(){window.print()},300)<\/script></body></html>`);
      w.document.close();
    }
    async function openActs() {
      openDrawer(`<h2 class="d-title">${t("Акты ФОП")}</h2><div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div></div>`);
      let A;
      try { A = await Api.rpc("payroll_acts", { p_month: month + "-01" }); } catch (ex) { $("#drawerBody").innerHTML = `<div class="card empty"><p>${esc(errText(ex))}</p></div>`; return; }
      const own = !!(pay && pay.is_owner) && can(), acts = A.acts || [];
      const miss = acts.filter((a) => !a.tax_id || !a.iban).length;
      const total = acts.reduce((x, a) => x + Number(a.sum || 0), 0);
      const coOpts = `<option value="">${t("Не выбран")}</option>` + (A.companies || []).map((c) => `<option value="${esc(c.id)}"${A.customer_id === c.id ? " selected" : ""}>${esc(c.name)}</option>`).join("");
      $("#drawerBody").innerHTML = `<h2 class="d-title">${t("Акты ФОП")} · ${esc(monthName(month))}</h2>
        <div class="card desk"><fieldset class="st-fs"${own ? "" : " disabled"}>
          <div class="field"><label>${t("Заказчик в акте")}</label><select class="select input" id="acCu">${coOpts}</select></div>
          <div class="field"><label>${t("Какие услуги")}</label><input class="input" id="acSv" maxlength="160" value="${esc(A.service || "")}" placeholder="Послуги згідно з договором"></div>
          <div class="field-note">${t("Акт по закону «Про бухоблік», ст. 9. Подписывают обе стороны. Сайт только готовит документ.")}</div></fieldset></div>
        <div class="card"><p>${esc(t("Актов: {n} · сумма {s}", { n: acts.length, s: money(total) }))}${miss ? ` · <span class="flag wait">${esc(t("без РНОКПП или IBAN: {n}", { n: miss }))}</span>` : ""}</p>
          ${!A.customer ? `<p class="field-note">${esc(t("Заказчик не выбран: в акте будет пустая строка."))}</p>` : ""}
          <button type="button" class="btn btn-primary" id="acAll"${acts.length ? "" : " disabled"}>${t("Печать всех")}</button>
          <ul class="ac-list">${acts.map((a, i) => `<li><a data-ac="${i}">${esc(a.full_name)}</a> <span class="num">${esc(money(Number(a.sum) || 0))}</span>${!a.tax_id || !a.iban ? ` <span class="flag wait">${esc(t("нет реквизитов"))}</span>` : ""}</li>`).join("")}</ul></div>`;
      $("#acAll").onclick = () => printActs(A, acts);
      $(".ac-list").onclick = (e) => { const x = e.target.closest("[data-ac]"); if (x) printActs(A, [acts[Number(x.dataset.ac)]]); };
      if (own) {
        const sv = async () => { try { await Api.rpc("payroll_acts_setup", { p: { customer_id: $("#acCu").value || null, service: $("#acSv").value } }); toast(t("Сохранено")); openActs(); } catch (ex) { toast(errText(ex)); } };
        $("#acCu").onchange = sv; $("#acSv").onchange = sv;
      }
    }
    async function renderSheet(main) {
      main.innerHTML = `<div class="page-head fade-in"><div><h1 class="page-title">${t("Ведомость")}</h1><div class="page-sub" id="prSub"></div></div>
          <div class="cash-acts"><div class="ts-mon"><button type="button" class="btn jb" id="prPrev" aria-label="${esc(t("Прошлый месяц"))}">‹</button><b id="prMon"></b><button type="button" class="btn jb" id="prNext" aria-label="${esc(t("Следующий месяц"))}">›</button></div>
          <a class="btn jb jb-wide btn-lit" href="#/payroll" aria-pressed="true" title="${esc(t("Вернуться к табелю"))}">${I.clipboard}${t("Ведомость")}</a>${bankBtn(false)}</div></div>
        <div class="pr-bar fade-in" id="prBar"></div>
        <div id="prPay"></div>
        <div class="st-tools fade-in"><label class="search">${I.search}<input class="input" id="prQ" type="search" autocomplete="off" placeholder="${esc(t("ФИО или должность"))}" value="${esc(pq)}"></label></div>
        <div id="prBox"><div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div><div class="sk sk-line"></div></div></div>`;
      $("#prPrev").onclick = () => { month = shiftMonth(month, -1); loadPay(); };
      $("#prNext").onclick = () => { month = shiftMonth(month, 1); loadPay(); };
      $("#prQ").oninput = (e) => { pq = e.target.value; drawPay(); };
      loadPay();
    }
    let pid = 0;
    async function loadPay(focus) {
      const my = ++pid;
      const mon = $("#prMon"); if (mon) mon.textContent = monthName(month);
      try {
        const r = await Api.rpc("payroll_get", { p_month: month + "-01" });
        if (my !== pid) return;
        pay = r;
      } catch (e) { const b = $("#prBox"); if (b) b.innerHTML = `<div class="card empty"><p>${esc(errText(e))}</p></div>`; return; }
      drawPay(focus);
      loadLink(my);
    }
    /* Ведомость ↔ заявка один-эс ↔ РКО (Оля 24.12): связь находит база, здесь только показ. */
    let link = null;
    async function loadLink(my) {
      let r = null;
      try { r = await Api.rpc("payroll_pays", { p_month: month + "-01" }); } catch (_) { /* ведомость работает и без этой строки */ }
      if (my !== pid) return;
      link = r; drawLink();
    }
    const lkDay = (x) => x ? new Date(x).toLocaleDateString(L.locale, { timeZone: "Europe/Kiev", day: "2-digit", month: "2-digit" }) : "";
    const lkName = (k) => k === "adv" ? t("Аванс") : t("Зарплата");
    const cents = (v) => Math.round((Number(v) || 0) * 100);
    function lkState(x) {
      const left = cents(x.need) - cents(x.paid);
      if (x.closed) return ["idle", x.reqs.length ? t("Заявка есть") : t("Заявки нет")]; // касса закрыта: выдано или нет, не говорим
      return !x.reqs.length && !x.pays.length ? ["idle", t("Заявки нет")] : !cents(x.paid) ? ["wait", cents(x.maybe) ? t("Проверьте ордер") : t("Ждёт выплаты")] : left > 0 ? ["wait", t("Выплачено частично")] : left < 0 ? ["bad", t("Выплачено больше")] : ["ok", t("Выплачено")];
    }
    const lkDiff = (x) => { if (x.reqs.length && x.req == null) return t("сумма заявки не прочиталась"); const d = x.reqs.length ? cents(x.req) - cents(x.need) : 0; return !d ? "" : d < 0 ? t("заявка меньше ведомости на {n}", { n: money(-d / 100) }) : t("заявка больше ведомости на {n}", { n: money(d / 100) }); };
    function drawLink() {
      const box = $("#prPay"); if (!box) return;
      const rows = (link && link.on && link.rows) || [];
      if (!rows.length) { box.innerHTML = ""; return; }
      const old = link.fresh ? t("Заявки и ордера приходят из один-эс сами. Последняя заявка пришла {d}.", { d: whenTxt(link.fresh) }) : "";
      box.innerHTML = `<div class="card lk fade-in" title="${esc(old)}"><div class="lk-r lk-h"><span></span><span>${t("По ведомости")}</span><span>${t("Заявка один-эс")}</span><span>${t("Выдано из кассы")}</span><span>${t("Осталось")}</span><span></span></div>
        ${rows.map((x, i) => { const st = lkState(x), df = lkDiff(x), left = cents(x.need) - cents(x.paid), one = x.pays.length === 1 ? x.pays[0] : null;
          return `<div class="lk-r"><b>${esc(lkName(x.k))}</b><span class="num" data-l="${esc(t("По ведомости"))}">${money(Number(x.need) || 0)}</span>
          <span data-l="${esc(t("Заявка один-эс"))}">${x.reqs.length ? x.reqs.map((q, j) => `<a data-rq="${i}:${j}" title="${esc(t("Открыть заявку"))}">${esc(q.no)}</a> <i>${esc(lkDay(q.at))}</i>`).join(", ") + (df ? ` <em>${esc(df)}</em>` : ` <i class="lk-ok">✓ ${esc(t("сошлось"))}</i>`) : `<i>${esc(t("нет"))}</i>`}</span>
          <span data-l="${esc(t("Выдано из кассы"))}">${x.closed ? `<i>${esc(t("нет доступа к кассе"))}</i>` : `<b class="num">${money(Number(x.paid) || 0)}</b>`}${x.closed ? "" : one ? ` <i>${esc(one.desk || "")},</i> <a data-op="${i}:0">${esc(one.no)}</a> <i>${esc(lkDay(one.at))}</i>` : x.pays.length ? ` <a data-all="${i}">${esc(t("ордеров: {n}", { n: x.pays.length }))}</a>` : ""}</span>
          <b class="num${left < 0 ? " neg" : ""}" data-l="${esc(t("Осталось выдать"))}">${x.closed ? "—" : money(left / 100)}</b><span class="flag ${st[0]}">${esc(st[1])}</span></div>`; }).join("")}</div>`;
      const at = (v) => { const [i, j] = String(v).split(":").map(Number); return [rows[i], j]; };
      box.onclick = (e) => {
        const q = e.target.closest("[data-rq]"), o = e.target.closest("[data-op]"), a = e.target.closest("[data-all]");
        if (q) { const [x, j] = at(q.dataset.rq); openReq(x, x.reqs[j]); }
        else if (o) { const [x, j] = at(o.dataset.op); goOp(x, x.pays[j]); }
        else if (a) { const x = rows[Number(a.dataset.all)]; openReq(x, x.reqs[0] || null); }
      };
    }
    // РКО открывается в журнале кассы; кому касса закрыта, база ордера не присылает совсем
    const goOp = (x, o) => { closeDrawer(); Cash.goDoc(Number(o.op), o.desk_id, o.no); };
    function openReq(x, q) {
      const kv = (k, v) => v ? `<dl class="kv"><dt>${esc(k)}</dt><dd><span>${esc(v)}</span></dd></dl>` : "";
      const day = (v) => v ? new Date(String(v).length === 10 ? v + "T12:00:00Z" : v).toLocaleDateString(L.locale, { timeZone: "Europe/Kiev", day: "2-digit", month: "2-digit", year: "numeric" }) : "";
      const st = lkState(x), df = lkDiff(x), odd = q && q.due && day(q.due) !== day(q.at) && new Date(q.due) < new Date(q.at) - 7 * 864e5;
      openDrawer(`<h2 class="d-title">${q ? esc(t("Заявка {n}", { n: q.no })) : esc(t("Выплаты из кассы"))}</h2>
        <p class="page-sub">${esc(t("Ведомость {n}, {m}", { n: (pay.sheet || {}).number || "", m: monthName(month) }))} · ${esc(lkName(x.k))} <span class="flag ${st[0]}">${esc(st[1])}</span></p>
        ${q ? kv(t("Дата"), day(q.at)) + kv(t("Сумма заявки"), money(Number(q.sum) || 0)) : ""}${kv(t("По ведомости"), money(Number(x.need) || 0) + (df ? " · " + df : ""))}
        ${q ? kv(t("Касса"), q.desk) + kv(t("Контрагент"), q.cp) + kv(t("Договор"), q.contract) + kv(t("Комментарий"), q.note) + kv(t("Дата расхода"), q.due ? day(q.due) + (odd ? " · " + t("раньше самой заявки") : "") : "")
          + kv(t("Кто сделал"), q.who) + kv(t("Связана"), q.how === "sum" ? t("по сумме: в комментарии нет месяца") : t("по договору и месяцу в комментарии")) : ""}
        <h3 class="d-title-2">${esc(t("Выдано из кассы"))}${x.closed ? "" : ": " + money(Number(x.paid) || 0)}</h3>
        <div id="lkOps">${x.pays.length ? x.pays.map((o, i) => `<button type="button" data-o="${i}" class="rp-doc"><span class="num">${esc(lkDay(o.at))}</span><span class="rp-dw"><b>${esc(o.no)}</b><i>${esc(o.desk || "")}${o.how === "sum" ? " · " + esc(t("без заявки, сумма совпала: в «Выдано» не входит")) : ""}</i></span><b class="num">${money(Number(o.sum) || 0)}</b></button>`).join("") : x.closed ? "" : `<p class="muted">${esc(t("Ещё не выдавали. Когда кассир проведёт ордер по этой заявке, он появится здесь сам."))}</p>`}${x.closed ? `<p class="muted">${esc(t("Ордера видит тот, у кого есть доступ к этой кассе."))}</p>` : ""}</div>
        <p class="muted">${esc(t("Заявка сделана в один-эс, здесь только просмотр."))}</p>`);
      $("#lkOps").onclick = (e) => { const b = e.target.closest("[data-o]"); if (b) goOp(x, x.pays[Number(b.dataset.o)]); };
    }
    function drawBar() {
      const bar = $("#prBar"); if (!bar || !pay) return;
      const sh = pay.sheet || { status: "draft" }, st = sh.status, own = !!pay.is_owner;
      const label = st === "approved" ? [`flag ok`, t("Утверждена")] : st === "pending" ? ["flag wait", t("На утверждении")] : ["flag idle", t("Черновик")];
      const who = st === "approved" ? t("утвердил(а) {n} {d}", { n: sh.approved_by || "", d: whenTxt(sh.approved_at) }) : st === "pending" ? t("отправил(а) {n} {d}", { n: sh.sent_by || "", d: whenTxt(sh.sent_at) }) : t("Суммы можно править. Табель открыт.");
      const btn = (to, txt, cls) => `<button type="button" class="btn btn-sm${cls ? " " + cls : ""}" data-to="${to}">${esc(txt)}</button>`;
      const acts = !can() ? "" : st === "draft" ? btn("pending", t("На утверждение"), "btn-primary")
        : st === "pending" ? (own ? btn("approved", t("Утвердить"), "btn-primary") : "") + btn("draft", t("Вернуть в черновик"))
        : own ? btn("draft", t("Вернуть в черновик")) : "";
      const R = pay.rules || {}, pc = (v) => String(Number(v) || 0).replace(".", L.decimal) + "%";
      const calc = law() ? `<span class="flag ok" title="${esc(R.source || "")}">${esc(t("По закону"))}</span><span class="muted pr-rules" title="${esc(R.source || "")}">${esc(t("ПДФО {a} · ВС {b} · ЕСВ {c} · мин. зарплата {m} ₴, {h} ₴/ч", { a: pc(R.pdfo), b: pc(R.vz), c: pc(R.esv), m: money(Number(R.mzp) || 0), h: money(Number(R.mzp_hour) || 0) }))}</span>`
        : `<span class="flag wait" title="${esc(t("Налог считается только с суммы на карту, военный сбор 1,5% вместо 5%. По закону налоги берут со всей начисленной суммы."))}">${esc(t("Как в файле"))}</span>`;
      const sw = own && can() && st === "draft" ? `<button type="button" class="btn btn-sm" data-calc="${law() ? "file" : "law"}">${esc(law() ? t("Считать как в файле") : t("Считать по закону"))}</button>` : "";
      const fopN = law() ? (pay.lines || []).filter((x) => Number(x.fop_sum) > 0).length : 0;
      const ab = fopN ? `<button type="button" class="btn btn-sm" data-acts title="${esc(t("Акт наданих послуг каждому ФОП за месяц, для печати и подписи"))}">${esc(t("Акты ФОП: {n}", { n: fopN }))}</button>` : "";
      bar.innerHTML = `<span class="pr-no num">${esc(sh.number || t("Ведомость не создана"))}</span><span class="${label[0]}">${esc(label[1])}</span>${calc}<span class="muted pr-who">${esc(who.trim())}</span><span class="pr-acts">${ab}${sw}${acts}</span>`;
      bar.onclick = async (e) => {
        if (e.target.closest("[data-acts]")) { openActs(); return; }
        const cb = e.target.closest("[data-calc]");
        if (cb) { cb.disabled = true; try { await Api.rpc("payroll_set_calc", { p: { month: month + "-01", calc: cb.dataset.calc } }); loadPay(); } catch (ex) { cb.disabled = false; toast(errText(ex)); } return; }
        const b = e.target.closest("[data-to]"); if (!b) return;
        b.disabled = true;
        try {
          await Api.rpc("payroll_status", { p: { month: month + "-01", to: b.dataset.to } });
          toast(b.dataset.to === "approved" ? t("Ведомость утверждена") : b.dataset.to === "pending" ? t("Ведомость отправлена на утверждение") : t("Ведомость снова черновик"));
          loadPay();
        } catch (ex) { b.disabled = false; toast(errText(ex)); }
      };
    }
    // Доплата водителю за км: километры из путевых листов × ставка из карточки водителя (Оля 23.12). Вписанную руками премию не трогаем.
    let KM = {};
    const kmTip = (k) => t("Доплата за км: {km} км по путевым листам, {r}", { km: k.km, r: (k.rates || []).map((x) => x.km + " × " + money(Number(x.rate))).join(" + ") + " = " + money(Number(k.sum)) });
    const bonusOf = (s) => Number(law() ? s.bonus_net : s.bonus) || 0;
    const kmFree = (all) => all.filter((s) => KM[s.e] && Number(KM[s.e].sum) > 0 && !bonusOf(s));
    function kmNote(all, edit) {
      const rows = all.filter((s) => KM[s.e]); if (!rows.length) return "";
      const free = kmFree(all);
      return `<div class="ts-fleet fade-in"><div class="muted">${rows.map((s) => esc(s.full_name + ": " + kmTip(KM[s.e]) + (bonusOf(s) && Math.abs(bonusOf(s) - Number(KM[s.e].sum)) > 0.005 ? " · " + t("в премии уже {x}, не меняю", { x: money(bonusOf(s)) }) : ""))).join("<br>")}</div>
        ${edit && free.length ? `<button type="button" class="btn btn-sm" data-kmset>${esc(t("Поставить доплату за км в премию: {n}", { n: free.length }))}</button>` : ""}</div>`;
    }
    function drawPay(focus) {
      const box = $("#prBox"); if (!box || state.route !== "paysheet" || !pay) return;
      KM = pay.km || {};
      drawBar();
      const st = (pay.sheet || {}).status || "draft", edit = can() && st === "draft";
      const all = pay.lines || [], w = refNorm(pq).split(" ").filter(Boolean);
      const list = all.filter((s) => !w.length || w.every((x) => refNorm([s.full_name, s.position].join(" ")).includes(x)));
      const T = pay.totals || {};
      const C = cols(); FIELDS = C.filter((c) => c[3]).map((c) => c[0]);
      const minH = Number((pay.rules || {}).mzp_hour) || 0;
      const sub = $("#prSub"); if (sub) sub.textContent = t("Сотрудников: {n}", { n: all.length }) + " · " + t("начислено {a}, к выплате {r}", { a: money(Number(T.accrued) || 0), r: money(Number(T.rest) || 0) })
        + (law() ? " · " + t("фирме стоит {c} с ЕСВ", { c: money(Number(T.cost) || 0) }) : "");
      if (!list.length) { box.innerHTML = `<div class="card empty"><p>${esc(all.length ? t("Ничего не нашлось") : t("В этом месяце нет сотрудников. Добавьте их в «Справочники → Сотрудники»."))}</p></div>`; return; }
      const taxTip = (s) => law() ? t("ПДФО {a} · ВС {b}", { a: money(Number(s.pdfo) || 0), b: money(Number(s.vs) || 0) }) : t("ПДФО {a} · ВС {b} · ЕСВ {c}", { a: money(Number(s.pdfo) || 0), b: money(Number(s.vs) || 0), c: money(Number(s.esv) || 0) });
      const cell = (s, c) => {
        const k = c[0]; let v = s[k];
        const auto = k === "adv" && law() && !s.adv_set;
        if (law() && (k === "bonus" || k === "vacation") && edit) v = s[k + "_net"];
        const kp = k === "bonus" && KM[s.e] ? KM[s.e] : null, kt = kp ? kmTip(kp) : "";
        if (c[3] && edit) return `<td class="pr-c ed${kp ? " km" : ""}"${kt ? ` title="${esc(kt)}"` : ""}><input class="pr-in num" data-e="${s.e}" data-f="${k}" inputmode="decimal" value="${esc(!auto && Number(v) ? String(Number(v)).replace(".", L.decimal) : "")}"${auto && Number(v) ? ` placeholder="${esc(money(Number(v)))}" title="${esc(t("Посчитано по табелю за 1–15 число"))}"` : kp && !Number(v) ? ` placeholder="${esc(money(Number(kp.sum)))}"` : ""} aria-label="${esc(t(c[1]) + ": " + s.full_name)}"></td>`;
        const tip = k === "tax" && Number(v) ? taxTip(s) : k === "esv" && s.esv_min ? t("С минимальной зарплаты: начислено меньше неё") : k === "base" && Number(s.topup) ? t("В том числе доплата до минимальной {x}", { x: money(Number(s.topup)) }) : "";
        const tp = tip || kt;
        return `<td class="pr-c num${c[4] ? " " + c[4] : ""}${k === "rest" && Number(v) < 0 ? " neg" : ""}${tip && k !== "tax" ? " warn" : ""}"${tp ? ` title="${esc(tp)}"` : ""}>${m0(k === "base" ? Number(v) + Number(s.topup || 0) : v)}</td>`;
      };
      box.innerHTML = kmNote(all, edit) + `<div class="card ts-wrap fade-in"><table class="ts pr${edit ? " edit" : ""}"><thead><tr><th class="ts-n">${t("Сотрудник")}</th><th title="${esc(t("Часы днём / ночью"))}">${t("Часы")}</th><th>${t("₴/ч")}</th>${C.map((c) => `<th${c[2] ? ` title="${esc(t(c[2]))}"` : ""} class="${c[3] ? "ed" : ""}${c[4] ? " " + c[4] : ""}">${esc(t(c[1]))}</th>`).join("")}</tr></thead>
        <tbody>${list.map((s) => `<tr><th class="ts-n"><a data-card="${s.e}" title="${esc([s.position, law() && s.fop ? t("ФОП по договору услуг: налоги платит сам") : ""].filter(Boolean).join(" · "))}">${esc(s.full_name)}</a>${law() && s.fop ? ` <span class="flag idle">${esc(t("ФОП"))}</span>` : ""}${law() && s.split ? ` <span class="flag idle" title="${esc(t("Официально {g} ₴, на карту {c} ₴. Как ФОП по акту {f} ₴", { g: money(Number(s.card_gross) || 0), c: money(Number(s.card) || 0), f: money(Number(s.fop_sum) || 0) }))}">${esc(t("Офиц. + ФОП"))}</span>` : ""}</th>
          <td class="pr-c num">${hrs(s.hours) || (Number(s.night) ? "0" : "")}${Number(s.night) ? `<i> / ${hrs(s.night)}</i>` : ""}</td><td class="pr-c num${(s.rate == null && (Number(s.hours) || Number(s.night))) || (law() && s.rate != null && Number(s.rate_gross) < minH) ? " warn" : ""}"${law() && s.rate != null ? ` title="${esc(Number(s.rate_gross) < minH ? t("Ниже минимальной {h} ₴/ч: сайт доплатит разницу", { h: money(minH) }) : t("На руки; с налогами {g} ₴/ч", { g: money(Number(s.rate_gross) || 0) }))}"` : ""}>${s.rate == null ? (Number(s.hours) || Number(s.night) ? "—" : "") : rateTxt(s.rate)}</td>${C.map((c) => cell(s, c)).join("")}</tr>`).join("")}</tbody>
        <tfoot><tr><th class="ts-n">${t("Итого")}</th><td class="pr-c num">${hrs(T.hours)}${Number(T.night) ? `<i> / ${hrs(T.night)}</i>` : ""}</td><td></td>${C.map((c) => `<td class="pr-c num${c[4] ? " " + c[4] : ""}">${m0(c[0] === "base" ? Number(T.base || 0) + Number(T.topup || 0) : T[c[0]])}</td>`).join("")}</tr></tfoot></table></div>`;
      box.onclick = async (e) => {
        const a = e.target.closest("[data-card]"); if (a) { openCard(Number(a.dataset.card)); return; }
        const kb = e.target.closest("[data-kmset]"); if (!kb || !edit) return;
        kb.disabled = true;
        try {
          for (const s of kmFree(all)) await Api.rpc("payroll_set", { p: { month: month + "-01", e: s.e, f: "bonus", v: Number(KM[s.e].sum) } });
          toast(t("Доплата за км поставлена в премию")); await loadPay();
        } catch (ex) { kb.disabled = false; toast(errText(ex)); }
      };
      if (!edit) return;
      const ins = $$(".pr-in", box);
      const save = async (inp, go) => {
        const e = Number(inp.dataset.e), f = inp.dataset.f, s = all.find((x) => x.e === e);
        const v = inp.value.trim() ? num(inp.value) : 0;
        if (!Number.isFinite(v) || v < 0) { toast(ERR.bad_amount); inp.focus(); inp.select(); return; }
        const r = Math.round(v * 100) / 100;
        const was = s ? (law() && (f === "bonus" || f === "vacation") ? s[f + "_net"] : s[f]) : null;
        if (s && Number(was || 0) === r) { if (go) go(); return; }
        inp.disabled = true;
        try {
          await Api.rpc("payroll_set", { p: { month: month + "-01", e, f, v: r } });
          await loadPay(go ? go.key : null);
        } catch (ex) { inp.disabled = false; toast(errText(ex)); inp.focus(); }
      };
      ins.forEach((inp, i) => {
        inp.onfocus = () => inp.select();
        inp.onkeydown = (ev) => {
          if (ev.key === "Enter") { ev.preventDefault(); const nx = ins[i + FIELDS.length] || ins[i + 1]; const go = () => nx && nx.focus(); go.key = nx ? nx.dataset.e + ":" + nx.dataset.f : null; inp.dataset.done = "1"; save(inp, go); }
          if (ev.key === "Escape") { const s = all.find((x) => x.e === Number(inp.dataset.e)); inp.value = s && Number(s[inp.dataset.f]) ? String(Number(s[inp.dataset.f])).replace(".", L.decimal) : ""; inp.blur(); }
        };
        inp.onchange = () => { if (inp.dataset.done) { delete inp.dataset.done; return; } save(inp, null); };
      });
      if (focus) { const [e, f] = focus.split(":"); const x = $(`.pr-in[data-e="${e}"][data-f="${f}"]`, box); if (x) x.focus(); }
    }
    document.addEventListener("click", (e) => { const p = $("#tsPop"); if (p && !p.contains(e.target) && !e.target.closest("td[data-e]")) closePop(); });
    addEventListener("hashchange", closePop);

    /* ---------- Зарплата → «Ведомости Привата»: зарплатный проект ФОП, только чтение (Оля 21.12) ---------- */
    const bankBtn = (on) => `<a class="btn jb jb-wide${on ? " btn-lit" : ""}" href="#/${on ? "payroll" : "privpay"}" aria-pressed="${on}" title="${esc(on ? t("Вернуться к табелю") : t("Ведомости зарплатного проекта Привата: кому, сколько, дошли ли деньги"))}">${I.bank}${t("Приват")}</a>`;
    let bank = null, bq = "", bid = 0;
    async function renderBank(main) {
      main.innerHTML = `<div class="page-head fade-in"><div><h1 class="page-title">${t("Ведомости Привата")}</h1><div class="page-sub" id="bpSub"></div></div>
          <div class="cash-acts"><div class="ts-mon"><button type="button" class="btn jb" id="bpPrev" aria-label="${esc(t("Прошлый месяц"))}">‹</button><b id="bpMon"></b><button type="button" class="btn jb" id="bpNext" aria-label="${esc(t("Следующий месяц"))}">›</button></div>
          ${bankBtn(true)}</div></div>
        <div class="st-tools fade-in"><label class="search">${I.search}<input class="input" id="bpQ" type="search" autocomplete="off" placeholder="${esc(t("ФИО, ІПН или ФОП"))}" value="${esc(bq)}"></label>
          <span class="ts-legend muted">${esc(t("Загружается из Привата каждое утро. Только просмотр."))}</span></div>
        <div id="bpBox"><div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div><div class="sk sk-line"></div></div></div>`;
      $("#bpPrev").onclick = () => { month = shiftMonth(month, -1); loadBank(); };
      $("#bpNext").onclick = () => { month = shiftMonth(month, 1); loadBank(); };
      $("#bpQ").oninput = (e) => { bq = e.target.value; drawBank(); };
      loadBank();
    }
    async function loadBank() {
      const my = ++bid;
      const mon = $("#bpMon"); if (mon) mon.textContent = monthName(month);
      try { const r = await Api.rpc("payroll_bank", { p_month: month + "-01" }); if (my !== bid) return; bank = r; }
      catch (e) { const b = $("#bpBox"); if (b) b.innerHTML = `<div class="card empty"><p>${esc(errText(e))}</p></div>`; return; }
      drawBank();
    }
    const bpWhen = (x) => x ? new Date(x).toLocaleString(L.locale, { timeZone: "Europe/Kiev", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
    const bpFlag = (k, r) => r.error ? `<span class="flag bad" title="${esc(t("Код ошибки банка: {c}", { c: r.error }))}">${esc(t("не дошли"))}</span>`
      : k.status === "F" ? `<span class="flag ok" title="${esc(t("Ведомость в банке закончена, ошибок нет"))}">${esc(t("дошли"))}</span>` : `<span class="flag wait">${esc(t("в обработке"))}</span>`;
    function drawBank() {
      const box = $("#bpBox"); if (!box || state.route !== "privpay" || !bank) return;
      const all = bank.packets || [], w = refNorm(bq).split(" ").filter(Boolean);
      const hit = (txt) => w.every((x) => refNorm(txt).includes(x));
      const list = all.map((k) => { const kh = w.length && hit([k.company, k.name].join(" "));
        return { k, rows: (k.rows || []).filter((r) => !w.length || kh || hit([r.name, r.fio, r.inn, r.comment].join(" "))) }; }).filter((x) => x.rows.length);
      const rows = list.flatMap((x) => x.rows), sum = rows.reduce((a, r) => a + Number(r.amount || 0), 0), bad = rows.filter((r) => r.error).length;
      const sub = $("#bpSub"); if (sub) sub.textContent = t("Ведомостей: {n}", { n: list.length }) + " · " + t("выплат: {n}", { n: rows.length }) + " · " + money(sum) + " ₴" + (bad ? " · " + t("не дошли: {n}", { n: bad }) : "");
      if (!list.length) { box.innerHTML = `<div class="card empty"><p>${esc(all.length ? t("Ничего не нашлось") : t("В этом месяце ведомостей Привата нет."))}</p></div>`; return; }
      box.innerHTML = `<div class="card bp fade-in">${list.map(({ k, rows: rs }) => `<div class="bp-k"><span class="bp-d num">${esc(bpWhen(k.at))}</span>
          <a class="bp-co" data-co="${esc(k.company_id || "")}" title="${esc(t("Открыть карточку организации"))}">${esc(k.company || t("Организация не найдена"))}</a>
          <span class="bp-nm">${esc(k.name || "")}</span><span class="bp-n muted">${esc(t("{n} чел.", { n: k.count != null ? k.count : rs.length }))}</span><b class="bp-s num">${money(Number(k.sum || 0))}</b></div>
        ${rs.map((r) => `<div class="bp-r"><a class="bp-fio"${r.employee_id ? ` data-card="${r.employee_id}" title="${esc(t("Открыть карточку сотрудника"))}"` : ""}>${esc(r.name || r.fio || "")}</a>
          <span class="bp-inn num muted">${esc(r.inn || "")}</span><span class="bp-cm muted">${r.comment && r.comment !== k.name ? esc(r.comment) : ""}</span>
          <span class="bp-card num muted">${esc(r.card || "")}</span><b class="bp-a num">${money(Number(r.amount || 0))}</b>${bpFlag(k, r)}</div>`).join("")}`).join("")}</div>`;
      box.onclick = (e) => {
        const a = e.target.closest("[data-card]"); if (a) { openCard(Number(a.dataset.card)); return; }
        const c = e.target.closest("[data-co]"); if (c && c.dataset.co) Cps.peekCompany(c.dataset.co);
      };
    }
    return { render, renderSheet, renderBank, renderStaff, openCard };
  })();

  /* ================= COUNTERPARTIES ================= */
  // A directory that fills itself from bank statements: one card per ЄДРПОУ / ІПН, all its accounts and operations.
  const Cps = (() => {
    let all = [], q = "", kind = "", sort = "last", loaded = false;
    const canEdit = () => accEdit("ref.cps");
    const canSpend = () => !state.director && canSee(state.role, "spend");
    const canCash = () => accEdit("ref.desks");
    const KINDS = {
      supplier: ["idle", t("Поставщик")], buyer: ["idle", t("Покупатель")], external: ["idle", t("Поставщик и покупатель")], own: ["info", t("Собственная организация")],
      bank: ["idle", t("Банк")], budget: ["wait", t("Бюджет и налоги")], nocode: ["idle", t("Без кода")], person: ["info", t("Физлицо")],
      shop: ["info", t("Собственная торговая точка")]
    };
    const CHIPS = [["", t("Все")], ["own", t("Собственные организации")], ["shop", t("Собственные торговые точки")], ["supplier", t("Поставщики")], ["buyer", t("Покупатели")], ["budget", t("Бюджет и налоги")], ["person", t("Физлица")], ["bank", t("Банк")]];
    // A counterparty we both pay and get paid by shows under both «Поставщики» and «Покупатели».
    const inKind = (c, k) => !k || ((k === "supplier" || k === "buyer") ? c.kind === k || c.kind === "external" || c.kind === "nocode" : c.kind === k);
    const isOuter = (k) => ["external", "supplier", "buyer", "nocode"].includes(k);
    const codeLabel = (code) => !code ? "" : (String(code).length === 10 ? "ІПН " : "ЄДРПОУ ") + code;
    const cpNo = (c) => c.kind === "shop" && c.shop_no ? ttNo(c.shop_no) : docNo("cp", c.id);
    const shopMeta = (c) => c.kind !== "shop" ? "" : (c.point_city ? `<span>${esc(c.point_city)}</span>` : "") + (c.automated ? `<span class="flag info">${esc(t("Автоматизирована"))}</span>` : "");
    const ibanFull = (a) => String(a || "").replace(/(.{4})/g, "$1 ").trim();
    const shortDate = (iso) => iso ? new Date(String(iso).slice(0, 10) + "T12:00:00Z").toLocaleDateString(L.locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "";
    const flag = (k) => { const f = KINDS[k] || KINDS.external; return `<span class="flag ${f[0]}">${esc(f[1])}</span>`; };
    const coNames = (codes) => (codes || []).map((c) => (state.companies.find((x) => x.code === c) || {}).name || c);
    const norm = (s) => String(s || "").toLowerCase().replace(/\s/g, "");
    // Main first (the one marked by hand, else the last paid to or from), then by last payment.
    const sortAccs = (list) => list.slice().sort((a, b) => (b.main_manual ? 1 : 0) - (a.main_manual ? 1 : 0)
      || String(b.last_op || "").localeCompare(String(a.last_op || "")) || (Number(b.ops) || 0) - (Number(a.ops) || 0) || String(a.iban).localeCompare(String(b.iban)));
    const canMain = () => accEdit("ref.cps");
    const yearAgo = () => { const d = new Date(); d.setFullYear(d.getFullYear() - 1); return d.toISOString().slice(0, 10); };
    function accRows(accs) {
      if (!accs.length) return `<div class="hint">${t("Счетов в выписках не было.")}</div>`;
      const old = yearAgo(), can = canMain();
      return accs.map((a, i) => {
        const main = i === 0 && accs.length > 1, n = Number(a.ops) || 0;
        return `<div class="cp-acc${main ? " main" : ""}${a.last_op && a.last_op < old ? " old" : ""}"><div class="cp-acc-main">
          <div class="cp-acc-top"><span class="num cp-iban">${esc(ibanFull(a.iban))}</span>${main ? `<span class="flag ${a.main_manual ? "info" : "idle"}" title="${esc(a.main_manual ? t("Отмечен вручную") : t("По последнему платежу"))}">${t("Основной")}</span>` : ""}</div>
          <div class="op-meta">${a.last_op ? `<span>${esc(t("платёж {d}", { d: shortDate(a.last_op) }))}</span>` : ""}${n ? `<span>${nf0.format(n)} ${esc(pl("операция|операции|операций", n))}</span>` : ""}${a.bank_name ? `<span class="cp-acc-bank">${esc(a.bank_name)}</span>` : ""}
            ${can && accs.length > 1 ? main ? (a.main_manual ? `<button type="button" class="link-btn cp-main-btn" data-main="">${t("Снять отметку")}</button>` : "") : `<button type="button" class="link-btn cp-main-btn" data-main="${esc(a.iban)}">${t("Сделать основным")}</button>` : ""}</div></div>
          <button class="copy" data-copy="${esc(a.iban)}" title="${t("Скопировать")}">${I.copy}</button></div>`;
      }).join("");
    }

    async function load() {
      const rows = await Api.all("site_counterparties", "*");
      all = rows.sort((a, b) => String(b.last_op || "").localeCompare(String(a.last_op || ""))); loaded = true;
    }
    // Справочник длинный: кто бы ни попросил его одновременно, грузим один раз.
    let loading = null;
    const ready = () => loaded ? Promise.resolve() : loading || (loading = load().finally(() => { loading = null; }));

    async function render(main) {
      main.innerHTML = `
        <div class="page-head fade-in">
          <div><h1 class="page-title">${t("Контрагенты")}</h1><div class="page-sub" id="cpSub">${t("Справочник сам пополняется из банковских выписок")}</div></div>
          ${canCash() ? `<button class="btn jb" id="cpNewShop">${I.plus}${t("Торговая точка")}</button>` : ""}
        </div>
        <div class="card filters cp-filters fade-in">
          <label class="search">${I.search}<input class="input" id="cpQ" type="search" autocomplete="off" placeholder="${esc(t("Название, код, № один-эс, IBAN или заметка"))}" value="${esc(q)}"></label>
          <div class="cp-bar"><div class="chips" id="cpKinds"></div>
            <select class="select" id="cpSort" aria-label="${esc(t("Сортировка"))}">
              <option value="last">${t("Сначала недавние")}</option><option value="turn">${t("По обороту")}</option><option value="name">${t("По названию")}</option>
            </select></div>
        </div>
        <div class="card cp-list" id="cpList"><div class="sk sk-line"></div><div class="sk sk-line"></div><div class="sk sk-line"></div></div>`;
      $("#cpSort").value = sort;
      const ns = $("#cpNewShop");
      if (ns) ns.onclick = async () => {
        const name = (prompt(t("Название новой торговой точки")) || "").trim(); if (!name) return;
        try {
          await Api.rpc("cash_point_save", { p: { name, active: true } });
          await load(); kind = "shop"; draw();
          const c = all.find((x) => x.kind === "shop" && x.name === name); if (c) openCard(c.id);
          toast(t("Точка добавлена"));
        } catch (e) { toast(/bad_name/.test(String(e.message)) ? t("Укажите название точки") : t("Не получилось. Попробуйте ещё раз.")); }
      };
      let tm;
      $("#cpQ").oninput = (e) => { clearTimeout(tm); tm = setTimeout(() => { q = e.target.value; draw(); }, 150); };
      $("#cpSort").onchange = (e) => { sort = e.target.value; draw(); };
      $("#cpKinds").onclick = (e) => { const b = e.target.closest("[data-k]"); if (b) { kind = b.dataset.k; draw(); } };
      $("#cpList").onclick = (e) => { const r = e.target.closest("[data-cp]"); if (r) openCard(Number(r.dataset.cp)); };
      if (loaded) draw();
      try { await load(); }
      catch (_) { const box = $("#cpList"); if (box && loaded) toast(t("Не получилось загрузить")); else if (box) box.innerHTML = `<div class="empty"><div class="big">${I.handshake}</div><h3>${t("Не получилось загрузить")}</h3><p>${t("Проверьте интернет и обновите страницу.")}</p></div>`; return; }
      draw();
      const m = location.hash.match(/^#\/counterparties\/(\d+)/);
      if (m) openCard(Number(m[1]));
    }

    function draw() {
      const box = $("#cpList"); if (!box) return;
      $("#cpSub").textContent = t("Справочник сам пополняется из банковских выписок") + " · " + nf0.format(all.length) + " " + pl("контрагент|контрагента|контрагентов", all.length);
      $("#cpKinds").innerHTML = CHIPS.map(([k, n]) => {
        const c = all.filter((x) => inKind(x, k)).length;
        return k && !c ? "" : `<button class="chip ${kind === k ? "on" : ""}" data-k="${k}">${esc(n)} <span class="chip-n">${nf0.format(c)}</span></button>`;
      }).join("");
      const nq = norm(q), qd = nq.replace(/^ua/, "").toUpperCase(), qn = docNum(q);
      const hitOf = (c) => {
        if (!nq) return "name";
        if (qn !== null && Number(c.id) === qn) return "no:" + c.id;
        if (norm(c.name).includes(nq)) return "name";
        // Код (номер) из один-эс, как в один-эс: «1234» находит и «000001234».
        if (c.no_1c && norm(c.no_1c).includes(nq)) return "n1c:" + c.no_1c;
        if (c.code && nq.length >= 3 && c.code.includes(qd)) return "code:" + c.code;
        if (qd.length >= 4 && /^[0-9A-Z]+$/.test(qd)) {
          const a = (c.accounts || []).find((x) => qd.length < 6 ? String(x).endsWith(qd) : String(x).includes(qd));
          if (a) return "iban:" + a;
        }
        if (nq.length >= 2) {
          const n = (c.names || []).find((x) => norm(x).includes(nq)); if (n) return "alias:" + n;
          if (c.note && norm(c.note).includes(nq)) return "note:" + String(c.note).slice(0, 80);
          if (c.parent_name && norm(c.parent_name).includes(nq)) return "parent:" + c.parent_name;
        }
        return null;
      };
      const hits = new Map();
      let rows = all.filter((c) => { if (!inKind(c, kind)) return false; const h = hitOf(c); if (h) hits.set(c.id, h); return !!h; });
      const turn = (c) => Number(c.income || 0) + Number(c.expense || 0);
      if (sort === "turn") rows.sort((a, b) => turn(b) - turn(a));
      else if (sort === "name") rows.sort((a, b) => String(a.name).localeCompare(String(b.name), L.locale));
      else rows.sort((a, b) => String(b.last_op || "").localeCompare(String(a.last_op || "")));
      if (!rows.length) {
        box.innerHTML = `<div class="empty"><div class="big">${I.search}</div><h3>${t("Никого не нашлось")}</h3><p>${t("Попробуйте другое название или код.")}</p></div>`;
        return;
      }
      const shown = rows.slice(0, 300);
      box.innerHTML = shown.map((c) => {
        const inc = Number(c.income || 0), exp = Number(c.expense || 0);
        return `<button class="op cp-row" data-cp="${c.id}">
          <div class="op-ava ${c.kind === "own" ? "in" : isOuter(c.kind) ? "cp" : "out"}">${esc(initials(c.name))}</div>
          <div class="op-main"><div class="op-name"><span class="doc-no num">${esc(cpNo(c))}</span> ${esc(c.name)}${hitText(hits.get(c.id)) && !/^parent:/.test(hits.get(c.id)) ? ` <span class="cp-hit">${esc(hitText(hits.get(c.id)))}</span>` : ""}</div>
            <div class="op-meta">${c.no_1c ? `<span class="num" title="${esc(t("Код один-эс"))}">№ ${esc(c.no_1c)}</span>` : ""}${c.code ? `<span class="num">${esc(codeLabel(c.code))}</span>` : ""}${flag(c.kind)}${shopMeta(c)}${c.parent_name ? `<span class="cp-parent">${esc(t("входит в {name}", { name: c.parent_name }))}</span>` : ""}${Number(c.children) ? `<span class="cp-parent">${esc(nf0.format(c.children) + " " + pl("дочернее|дочерних|дочерних", Number(c.children)))}</span>` : ""}<span>${nf0.format(c.ops || 0)} ${esc(pl("операция|операции|операций", c.ops || 0))}</span>${c.last_op ? `<span>${esc(t("последняя {d}", { d: shortDate(c.last_op) }))}</span>` : ""}</div></div>
          <div class="cp-sums">${inc ? `<div class="op-sum num in">+${money(inc)}</div>` : ""}${exp ? `<div class="op-sum num">−${money(exp)}</div>` : ""}</div>
        </button>`;
      }).join("") + (rows.length > shown.length ? `<div class="list-foot hint">${esc(t("Показаны первые {n}. Уточните поиск.", { n: shown.length }))}</div>` : "");
    }

    /* ---------- card ---------- */
    // mode: none = the card alone; "push" = over a form (Back returns to it); "here" = redraw the card where it is.
    // A shop's card terminals: card payments reach the shop through them. Free ones (no shop) are offered when adding.
    const TERR = { not_allowed: t("Нет прав на это действие."), bad_terminal: t("Номер терминала: латинские буквы и цифры, от 4 знаков."), terminal_exists: t("Такой терминал уже есть."),
      bad_point: t("Выберите магазин из списка."), not_found: t("Запись не найдена. Обновите страницу.") };
    const termErr = (e) => { const m = String((e && e.message) || ""); const k = Object.keys(TERR).find((x) => m.includes(x)); return k ? TERR[k] : /fetch|network/i.test(m) ? t("Нет связи с сервером. Проверьте интернет.") : t("Не получилось. Попробуйте ещё раз."); };
    const termAsk = (q, btns) => `<div class="ask-box"><div class="ask-q">${esc(q)}</div><div class="ask-btns">${btns.map(([k, n, primary]) => `<button type="button" class="btn btn-sm${primary ? " btn-primary" : ""}" data-ans="${k}">${esc(n)}</button>`).join("")}</div></div>`;
    async function drawPoint(c) {
      const box = $("#cpPoint"); if (!box) return;
      let pts, desks, sellers = null;
      try { const r = await Api.rpc("cash_points_list"); pts = (r && r.points) || []; desks = (r && r.desks) || []; } catch (_) { box.innerHTML = ""; return; }
      if (isBoss()) { try { const { data } = await Api.select("app_users", [["select", "user_id,full_name,email,status"], ["point_id", "eq." + c.point_id]]); sellers = (data || []).filter((u) => u.status === "active"); } catch (_) { sellers = null; } }
      if (!box.isConnected) return;
      const pt = pts.find((x) => x.id === c.point_id); if (!pt) { box.innerHTML = ""; return; }
      const can = canCash();
      const deskName = (pt.desk || (desks.find((d) => d.id === pt.desk_id) || {}).name) || t("Не выбрана");
      const coName = pt.company || t("МК");
      box.innerHTML = `<div class="d-section">${t("Точка")}</div>
        ${can ? `<form class="cp-pt" id="cpPtForm" novalidate>
          <div class="field two"><div><label for="cpPtDesk">${t("Куда везут выручку")}</label><select class="select input" id="cpPtDesk" data-ref="desk"><option value="">${esc(t("Не выбрана"))}</option>${desks.map((d) => `<option value="${esc(d.id)}"${d.id === pt.desk_id ? " selected" : ""}>${esc(d.name)}</option>`).join("")}</select></div>
            <div><label for="cpPtCo">${t("Организация")}</label><select class="select input" id="cpPtCo" data-ref="co"><option value="" data-show>${esc(t("МК"))}</option>${state.companies.map((x) => `<option value="${esc(x.id)}"${x.id === pt.company_id ? " selected" : ""}>${esc(x.name)}</option>`).join("")}</select></div></div>
          <label class="check-row"><input type="checkbox" id="cpPtAct"${pt.active ? " checked" : ""}> ${t("Точка работает")}</label>
        </form>`
        : `<dl class="kv"><dt>${esc(t("Куда везут выручку"))}</dt><dd><span>${esc(deskName)}</span></dd></dl><dl class="kv"><dt>${esc(t("Организация"))}</dt><dd><span>${esc(coName)}</span></dd></dl>${pt.active ? "" : `<div class="hint">${esc(t("Точка не работает"))}</div>`}`}
        ${sellers ? `<dl class="kv"><dt>${esc(t("Продавцы"))}</dt><dd><span>${sellers.length ? esc(sellers.map((u) => u.full_name || u.email).join(", ")) : esc(t("нет, назначаются в «Пользователях»"))}</span></dd></dl>` : ""}`;
      const f = $("#cpPtForm");
      if (f) f.onchange = async () => {
        try {
          await Api.rpc("cash_point_save", { p: { id: pt.id, name: pt.name, desk_id: $("#cpPtDesk").value || null, company_id: $("#cpPtCo").value || null, active: $("#cpPtAct").checked } });
          toast(t("Точка сохранена"));
        } catch (e) { toast(/bad_desk|bad_company/.test(String(e.message)) ? t("Выберите из списка.") : t("Не получилось. Попробуйте ещё раз.")); drawPoint(c); }
      };
    }
    async function drawTerms(c) {
      const box = $("#cpTerms"); if (!box) return;
      const can = accEdit("ref.desks");
      let list;
      try { const l = await Api.rpc("pos_terminals_list"); list = (l && l.terminals) || []; } catch (_) { box.innerHTML = ""; return; }
      if (!box.isConnected) return;
      const mine = list.filter((x) => x.point_id === c.point_id), free = list.filter((x) => !x.point_id);
      const save = async (x, patch, done) => {
        try { await Api.rpc("pos_terminal_save", { p: { id: x.id, terminal: x.terminal, point: x.point_id, note: x.note || "", active: x.active !== false, ...patch } }); toast(done); drawTerms(c); }
        catch (e) { toast(termErr(e)); drawTerms(c); }
      };
      box.innerHTML = `<div class="d-section">${t("Терминалы")} · ${mine.length}</div>
        <div class="cp-terms">${mine.map((x) => `<div class="cp-term${x.active === false ? " off" : ""}" data-tid="${esc(x.id)}">
          <b class="num">${esc(x.terminal)}</b><span class="cp-term-names">${esc((x.names || []).join(" · "))}</span>
          ${can ? `<label class="tm-act"><input type="checkbox" data-ta${x.active === false ? "" : " checked"}>${t("Работает")}</label><button type="button" class="link-btn" data-unlink>${t("Отвязать")}</button>`
            : x.active === false ? `<span class="flag idle">${t("не работает")}</span>` : ""}</div>`).join("") || `<div class="hint">${t("Терминалов нет.")}</div>`}</div>
        ${can ? `<form class="cp-term-add" id="cpTermAdd" novalidate>
          <input class="input input-sm num" id="cpTermNo" list="cpTermFree" maxlength="20" placeholder="${esc(free.length ? t("Номер или свободный терминал") : t("Номер терминала"))}" autocomplete="off">
          <datalist id="cpTermFree">${free.map((x) => `<option value="${esc(x.terminal)}">${esc((x.names || []).join(", ") || t("без магазина"))}</option>`).join("")}</datalist>
          <button class="btn btn-sm" type="submit">${I.plus}${t("Добавить")}</button><div id="cpTermAsk"></div></form>
          ${free.length ? `<div class="field-note">${esc(t("Свободных терминалов без магазина: {n}. Они в подсказке при вводе.", { n: nf0.format(free.length) }))}</div>` : ""}` : ""}`;
      box.onchange = (e) => {
        const r = e.target.closest("[data-tid]"); if (!r || !e.target.matches("[data-ta]")) return;
        const x = mine.find((y) => y.id === r.dataset.tid);
        save(x, { active: e.target.checked }, e.target.checked ? t("Терминал работает") : t("Терминал отмечен как не работающий"));
      };
      box.onclick = (e) => {
        const b = e.target.closest("[data-unlink]"); if (!b) return;
        const x = mine.find((y) => y.id === b.closest("[data-tid]").dataset.tid);
        b.disabled = true;
        save(x, { point: null }, t("Терминал {t} отвязан от магазина", { t: x.terminal }));
      };
      const f = $("#cpTermAdd");
      if (f) f.onsubmit = async (e) => {
        e.preventDefault();
        const v = $("#cpTermNo").value.trim().toUpperCase(); if (!v) { $("#cpTermNo").focus(); return; }
        const x = list.find((y) => y.terminal === v);
        if (x && x.point_id === c.point_id) { toast(t("Этот терминал уже здесь")); return; }
        if (x && x.point_id) {
          const ask = $("#cpTermAsk");
          ask.innerHTML = termAsk(t("Терминал {t} сейчас в магазине «{p}». Перепривязать сюда?", { t: v, p: x.point || "" }), [["yes", t("Перепривязать"), true], ["no", t("Отмена")]]);
          ask.onclick = (ev) => { const a = ev.target.closest("[data-ans]"); if (!a) return; ask.innerHTML = ""; if (a.dataset.ans === "yes") save(x, { point: c.point_id }, t("Терминал перепривязан")); };
          return;
        }
        if (x) { save(x, { point: c.point_id, active: true }, t("Терминал добавлен")); return; }
        try { await Api.rpc("pos_terminal_save", { p: { terminal: v, point: c.point_id, active: true } }); toast(t("Терминал добавлен")); drawTerms(c); }
        catch (ex) { toast(termErr(ex)); }
      };
    }

    async function openCard(id, mode) {
      const skel = `<div class="d-hero"><div class="sk op-ava"></div><div class="sk sk-line"></div></div>`;
      if (mode === "push") pushDrawer(skel); else if (mode === "here") $("#drawerBody").innerHTML = skel; else openDrawer(skel);
      const over = mode === "push" || (mode === "here" && drawerStack.length > 0);
      try { await ready(); } catch (_) { /* below */ }
      const c = all.find((x) => x.id === id);
      if (!c) { if (over) { popDrawer(); toast(t("Карточка недоступна")); } else closeDrawer(); return; }
      let accs = [], ops = [], total = 0;
      try {
        const [a, o] = await Promise.all([
          Api.select("site_cp_accounts", [["select", "*"], ["counterparty_id", "eq." + id]]),
          Api.select("site_operations", [["select", "*"], ["counterparty_id", "eq." + id], ["order", "op_at.desc.nullslast,id.desc"]], { count: true, range: [0, 29] })
        ]);
        accs = sortAccs(a.data || []); ops = o.data || []; total = o.total || ops.length;
      } catch (_) {
        $("#drawerBody").innerHTML = `<div class="empty"><h3>${t("Не получилось загрузить")}</h3><p>${t("Проверьте интернет и обновите страницу.")}</p></div>`;
        return;
      }
      const row = (k, v, copy) => v ? `<dl class="kv"><dt>${esc(k)}</dt><dd><span>${esc(v)}</span>${copy ? `<button class="copy" data-copy="${esc(copy === true ? v : copy)}" title="${t("Скопировать")}">${I.copy}</button>` : ""}</dd></dl>` : "";
      askRec("cp", c);
      const others = (c.names || []).filter((n) => n && n !== c.name);
      const cos = coNames(c.companies);
      const parent = c.parent_id ? all.find((x) => x.id === c.parent_id) : null;
      const kids = all.filter((x) => x.parent_id === c.id).sort((a, b) => String(a.name).localeCompare(String(b.name), L.locale));
      // Everything under this card, so it can't become its own parent through a subsidiary.
      const below = new Set([c.id]);
      for (let grew = true; grew;) { grew = false; all.forEach((x) => { if (x.parent_id && below.has(x.parent_id) && !below.has(x.id)) { below.add(x.id); grew = true; } }); }
      $("#drawerBody").innerHTML = `
        <div class="d-hero">
          <div class="op-ava ${c.kind === "own" ? "in" : "cp"}">${esc(initials(c.name))}</div>
          <h2 class="d-title cp-title">${esc(c.name)}</h2>
          <div class="d-badges"><span class="flag idle num">${esc(cpNo(c))}</span>${c.no_1c ? `<span class="flag idle num" title="${esc(t("Код один-эс"))}">№ ${esc(c.no_1c)}</span>` : ""}${c.code ? `<span class="flag idle num">${esc(codeLabel(c.code))}</span>` : ""}${flag(c.kind)}</div>
          <div class="mini-money">
            <div><span>${t("Получили от них")}</span><b class="num in-text">+${money(c.income)}</b></div>
            <div><span>${t("Заплатили им")}</span><b class="num">−${money(c.expense)}</b></div>
            <div><span>${t("Операций")}</span><b class="num">${nf0.format(c.ops || 0)}</b></div>
          </div>
        </div>
        ${!over && canSpend() && c.kind !== "bank" && c.kind !== "own" ? `<button class="btn btn-primary cp-pay" id="cpPay">${I.clipboard}${t("Новая заявка на оплату")}</button>` : ""}
        <div class="d-section">${t("Реквизиты")}</div>
        ${row(t("Название"), c.name, true)}
        ${row(c.code && String(c.code).length === 10 ? "ІПН" : "ЄДРПОУ", c.code, true)}
        ${c.kind === "shop" ? row(t("Город"), c.point_city) + row(t("Кассовая программа"), c.automated ? t("Есть, точка автоматизирована") : t("Нет, продавец пишет вручную")) : ""}
        ${parent || c.parent_name ? `<dl class="kv"><dt>${esc(t("Главный контрагент"))}</dt><dd>${parent ? `<button type="button" class="link-btn" data-open-cp="${parent.id}">${esc(parent.name)}</button>` : `<span>${esc(c.parent_name)}</span>`}</dd></dl>` : ""}
        ${row(t("Первая операция"), c.first_op ? longDate(c.first_op) : "")}
        ${row(t("Последняя операция"), c.last_op ? longDate(c.last_op) : "")}
        ${cos.length ? row(t("Работали с нами"), cos.join(", ")) : ""}
        ${c.note ? row(t("Заметка"), c.note) : ""}
        ${c.kind === "shop" && c.point_id ? `<div id="cpPoint"></div><div id="cpTerms"></div>` : ""}
        ${/^\d{10}$/.test(String(c.code || "")) ? `<div id="cpPerson"></div>` : ""}
        ${state.role === "owner" && window.adonaiActMail && c.kind !== "own" && c.kind !== "bank" && c.kind !== "shop" ? `<div id="cpMail"></div>` : ""}
        <div id="cpSettle"></div>
        <div class="d-section">${t("Счета")} · ${accs.length}</div>
        <div class="cp-accs" id="cpAccs">${accRows(accs)}</div>
        ${kids.length ? `<div class="d-section">${t("Дочерние организации")} · ${kids.length}</div>
        <div class="cp-kids">${kids.map((k) => `<button type="button" class="cp-kid" data-open-cp="${k.id}"><b>${esc(k.name)}</b><span class="num">${esc(codeLabel(k.code))}</span></button>`).join("")}</div>` : ""}
        ${others.length ? `<div class="d-section">${t("Как ещё называли в выписках")}</div><div class="cp-names">${others.map((n) => `<span class="flag idle">${esc(n)}</span>`).join("")}</div>` : ""}
        <div class="d-section">${t("Операции")} · ${nf0.format(total)}</div>
        <div class="cp-ops" id="cpOps"></div>
        ${canEdit() ? `<div class="d-section">${t("Изменить карточку")}</div>
        <form class="cp-edit" id="cpEdit" novalidate>
          <div class="form-error hidden" id="cpErr"></div>
          <div class="field"><label for="cpName">${t("Название")}</label><input class="input" id="cpName" maxlength="200" value="${esc(c.name)}"></div>
          <div class="field"><label for="cpKind">${t("Тип")}</label><select class="select input" id="cpKind"${c.kind === "shop" ? " disabled" : ""}>${Object.keys(KINDS).filter((k) => c.kind === "shop" ? k === "shop" : k !== "shop").map((k) => `<option value="${k}" ${c.kind === k ? "selected" : ""}>${esc(KINDS[k][1])}</option>`).join("")}</select></div>
          ${c.kind === "shop" ? `<label class="u-admin"><input type="checkbox" id="cpAuto"${c.automated ? " checked" : ""}><span><b>${t("Автоматизирована")}</b><small>${t("в точке есть кассовая программа")}</small></span></label>` : ""}
          <div class="field"><label for="cpParentQ">${t("Главный контрагент")}<span class="opt">${t("необязательно")}</span></label>
            <div class="cp-pick cp-drop"><input class="input" id="cpParentQ" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="cpParentSug" placeholder="${esc(t("Выберите из списка или начните писать"))}" value="${parent ? esc(parent.name) : ""}">
              <button type="button" class="cp-drop-btn" id="cpParentDrop" tabindex="-1" aria-label="${esc(t("Показать всех контрагентов"))}">${I.chevron}</button>
              <div class="cp-sug hidden" id="cpParentSug" role="listbox"></div></div>
            <div class="field-note">${t("Если это дочерняя организация, выберите, чья она.")}${parent ? ` <button type="button" class="link-btn" id="cpParentClear">${t("Убрать")}</button>` : ""}</div></div>
          <div class="field"><label for="cpNote">${t("Заметка")}<span class="opt">${t("необязательно")}</span></label><textarea class="input textarea" id="cpNote" maxlength="1000" rows="2">${esc(c.note || "")}</textarea></div>
          <button class="btn" type="submit">${t("Сохранить")}</button>
        </form>` : ""}`;
      drawOps(ops, total, id);
      if (c.kind === "shop" && c.point_id) { drawPoint(c); drawTerms(c); }
      if ($("#cpPerson")) drawPerson(c);
      const settled = window.adonaiReceipts && window.adonaiReceipts.settleBox($("#cpSettle"), c.id, rcCtx());
      // контакты контрагента и отправка акта сверки (assets/act-mail.js): видит тот же, кто «Почту фирмы»
      if ($("#cpMail")) { const box = $("#cpMail"), cx = amCtx(); window.adonaiActMail.card(box, c, cx); Promise.resolve(settled).then(() => window.adonaiActMail.mark($("#cpSettle"), box, c, cx)); }
      $$("[data-copy]", $("#drawerBody")).forEach((b) => b.onclick = () => copyText(b.dataset.copy));
      $$("[data-open-cp]", $("#drawerBody")).forEach((b) => b.onclick = () => openCard(Number(b.dataset.openCp), over ? "push" : undefined));
      // Main account: owner, admin or accountant marks it; the mark wins over «last paid».
      const ab = $("#cpAccs");
      if (ab) ab.onclick = async (e) => {
        const m = e.target.closest("[data-main]"); if (!m) return;
        m.disabled = true;
        try {
          const iban = m.dataset.main || null;
          await Api.rpc("cp_set_main", { p_cp: c.id, p_iban: iban });
          accs.forEach((x) => { x.main_manual = !!iban && x.iban === iban; });
          accs = sortAccs(accs); ab.innerHTML = accRows(accs);
          $$("[data-copy]", ab).forEach((b) => b.onclick = () => copyText(b.dataset.copy));
          toast(iban ? t("Основной счёт отмечен") : t("Основной снова по последнему платежу"));
        } catch (e2) { m.disabled = false; toast(/not_allowed/.test(String(e2.message)) ? t("Нет прав на это действие.") : t("Не получилось. Попробуйте ещё раз.")); }
      };
      // Head company picker: the directory already loaded on the page, without this card and its subsidiaries.
      let parentId = c.parent_id || null;
      const pq = $("#cpParentQ"), ps = $("#cpParentSug");
      if (pq) {
        let at = -1, rowsP = [];
        const hideP = () => { ps.classList.add("hidden"); pq.setAttribute("aria-expanded", "false"); at = -1; };
        const drawP = () => {
          const v = norm(pq.value), vd = v.replace(/^ua/, "");
          rowsP = all.filter((x) => !below.has(x.id) && x.kind !== "bank" && (!v || norm(x.name).includes(v) || (x.code || "").startsWith(vd)))
            .sort((a, b) => String(a.name).localeCompare(String(b.name), L.locale)).slice(0, 60);
          ps.innerHTML = rowsP.length ? rowsP.map((x, i) => `<button type="button" class="cp-sug-row ${i === at ? "on" : ""}" role="option" data-i="${i}"><b>${esc(x.name)}</b><span class="num">${esc(codeLabel(x.code))}</span></button>`).join("")
            : `<div class="hint cp-sug-empty">${t("Никого не нашлось")}</div>`;
          ps.classList.remove("hidden"); pq.setAttribute("aria-expanded", "true");
        };
        const pickP = (x) => { parentId = x.id; pq.value = x.name; hideP(); };
        pq.addEventListener("input", () => { parentId = null; at = -1; drawP(); });
        pq.addEventListener("focus", () => { if (ps.classList.contains("hidden") && !parentId && pq.value.trim()) drawP(); });
        pq.addEventListener("blur", () => setTimeout(() => { hideP(); if (!parentId) pq.value = ""; }, 150));
        pq.addEventListener("keydown", (e) => {
          if (ps.classList.contains("hidden") || !rowsP.length) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); at = (at + (e.key === "ArrowDown" ? 1 : -1) + rowsP.length) % rowsP.length; const k = pq.value; drawP(); pq.value = k; }
          else if (e.key === "Enter" && at >= 0) { e.preventDefault(); pickP(rowsP[at]); }
          else if (e.key === "Escape") { e.stopPropagation(); hideP(); }
        });
        ps.addEventListener("mousedown", (e) => e.preventDefault());
        ps.onclick = (e) => { const b = e.target.closest("[data-i]"); if (b) pickP(rowsP[Number(b.dataset.i)]); };
        $("#cpParentDrop").addEventListener("mousedown", (e) => e.preventDefault());
        $("#cpParentDrop").onclick = () => { if (!ps.classList.contains("hidden")) { hideP(); return; } const k = pq.value; pq.value = ""; drawP(); pq.value = k; pq.focus(); };
        const pc = $("#cpParentClear"); if (pc) pc.onclick = () => { parentId = null; pq.value = ""; };
      }
      const pay = $("#cpPay");
      if (pay) pay.onclick = () => {
        state.spendPrefill = { name: c.name, code: c.code || "", ibans: accs.map((a) => a.iban), accounts: accs.map((a, i) => ({ iban: a.iban, last: a.last_op, main: i === 0 })), counterparty_id: c.id };
        closeDrawer();
        location.hash = "#/spend";
      };
      const fm = $("#cpEdit");
      if (fm) fm.onsubmit = async (e) => {
        e.preventDefault();
        const err = $("#cpErr"); err.classList.add("hidden");
        const p = { id: c.id, name: $("#cpName").value.trim(), kind: $("#cpKind").value, note: $("#cpNote").value.trim(), parent_id: parentId };
        if (c.kind === "shop") p.automated = !!($("#cpAuto") && $("#cpAuto").checked);
        if (!p.name) { err.textContent = t("Укажите название."); err.classList.remove("hidden"); return; }
        const btn = $("button[type=submit]", fm); btn.disabled = true;
        try {
          await Api.rpc("counterparty_save", { p });
          const par = parentId ? all.find((x) => x.id === parentId) : null;
          const oldParent = c.parent_id ? all.find((x) => x.id === c.parent_id) : null;
          if (oldParent && oldParent.id !== parentId) oldParent.children = Math.max(0, Number(oldParent.children || 0) - 1);
          if (par && par.id !== c.parent_id) par.children = Number(par.children || 0) + 1;
          Object.assign(c, { name: p.name, kind: p.kind, note: p.note || null, parent_id: parentId, parent_name: par ? par.name : null, automated: p.automated != null ? p.automated : c.automated });
          all.forEach((x) => { if (x.parent_id === c.id) x.parent_name = c.name; });
          toast(t("Сохранено")); draw(); openCard(c.id, over ? "here" : undefined);
        } catch (e2) {
          const m = String(e2.message);
          err.textContent = /not_allowed/.test(m) ? t("Нет прав на это действие.") : /parent_loop|bad_parent/.test(m) ? t("Этого контрагента нельзя сделать главным: он сам входит в этот.") : t("Не получилось. Попробуйте ещё раз.");
          err.classList.remove("hidden"); btn.disabled = false;
        }
      };
    }

    // Физлицо: ФОП и человек с одним ІПН — одна карточка. Почты, телефоны, пользователь сайта, сотрудник.
    async function drawPerson(c) {
      await drawPersonMain(c);
      if (isBoss()) drawPersonSug(c);
    }
    // «Похоже»: похожие карточки этого человека (или похожее физлицо для контрагента без ІПН) — «Связать?» / «Не то»
    async function drawPersonSug(c) {
      const box = $("#cpPerson"); if (!box || !box.isConnected) return;
      let r; try { r = await Api.rpc("person_suggest_cp", { p_cp: c.id }); } catch (_) { return; }
      const old = $(".ps-sug", box); if (old) old.remove();
      if (!r) return;
      const pid = r.person_id, l = pid ? (r.similar || []) : (r.people || []);
      if (!l.length) return;
      const subj = pid ? "p:" + pid : "cp:" + c.id;
      const one = (x) => {
        const what = pid ? (x.kind === "emp" ? t("Сотрудник") : t("Контрагент") + (x.no_1c ? " № " + x.no_1c : "")) : (x.tax_id ? t("ІПН") + " " + x.tax_id : t("Физлицо"));
        return `<span class="u-sg"><span class="fchip u-ps-c"><i>${esc(what)}</i><b>${esc(x.name)}</b></span>
          <button type="button" class="btn btn-sm btn-primary" data-sgl="${esc(String(x.id || x.person_id || ""))}" data-kind="${esc(pid ? x.kind : "person")}" data-tax="${esc(x.tax_id || "")}" data-name="${esc(x.name)}">${t("Связать")}</button>
          <button type="button" class="btn btn-sm" data-sgs="${esc(x.target)}">${t("Не то")}</button></span>`;
      };
      const el = document.createElement("div"); el.className = "ps-sug";
      el.innerHTML = `${box.innerHTML.trim() ? "" : `<div class="d-section">${t("Физлицо")}</div>`}<div class="u-ps u-ps-sug"><span class="u-ps-h">${t("Похоже, это тот же человек. Связать?")}</span><span class="u-ps-chips">${l.map(one).join("")}</span></div>`;
      box.appendChild(el);
      el.onclick = async (e) => {
        const b = e.target.closest("[data-sgl]"), s2 = e.target.closest("[data-sgs]");
        if (!b && !s2) return;
        (b || s2).disabled = true;
        try {
          if (s2) { await Api.rpc("person_skip", { p_subject: subj, p_target: s2.dataset.sgs }); toast(t("Больше не предложу")); }
          else if (b.dataset.kind === "cp") await Api.rpc("person_link_cp", { p_person: pid, p_cp: Number(b.dataset.sgl), p_on: true });
          else if (b.dataset.kind === "emp") await Api.rpc("person_link_emp", { p_person: pid, p_emp: Number(b.dataset.sgl), p_on: true });
          else {
            const id = b.dataset.sgl ? Number(b.dataset.sgl) : Number(await Api.rpc("person_save", { p: { full_name: b.dataset.name, tax_id: b.dataset.tax } }));
            await Api.rpc("person_link_cp", { p_person: id, p_cp: c.id, p_on: true });
          }
          if (b) toast(t("Связано"));
        } catch (_) { toast(t("Не получилось сохранить. Обновите страницу.")); }
        drawPerson(c);
      };
    }
    async function drawPersonMain(c) {
      const box = $("#cpPerson"); if (!box) return;
      let r;
      try { r = await Api.rpc("person_card", { p_cp: c.id }); } catch (_) { box.innerHTML = ""; return; }
      if (!r || !box.isConnected) { box.innerHTML = ""; return; }
      const head = `<div class="d-section">${t("Физлицо")}</div>`;
      if (!r.person) {
        const nm = String(r.suggest_name || "").replace(/(^|\s)ФОП(\s|$)/gi, " ").replace(/\s+/g, " ").trim();
        box.innerHTML = r.can_edit ? head + `<div class="hint">${t("Карточки физлица ещё нет.")} <button type="button" class="link-btn" id="psNew">${t("Завести")}</button></div>` : "";
        const nb = $("#psNew");
        if (nb) nb.onclick = async () => {
          nb.disabled = true;
          try { await Api.rpc("person_save", { p: { full_name: nm || c.name, tax_id: r.tax_id } }); drawPerson(c); }
          catch (_) { nb.disabled = false; toast(t("Не получилось. Попробуйте ещё раз.")); }
        };
        return;
      }
      const p = r.person, ed = r.can_edit;
      const ct = (x) => `<div class="ps-ct"><span class="flag idle">${x.kind === "email" ? "@" : "☎"}</span><span class="num ps-val">${esc(x.value)}</span>${x.source ? `<span class="muted ps-src">${esc(x.source)}</span>` : ""}
        <button class="copy" data-copy="${esc(x.value)}" title="${t("Скопировать")}">${I.copy}</button>${ed ? `<button type="button" class="link-btn ps-x" data-psdel="${x.id}" title="${esc(t("Убрать"))}">×</button>` : ""}</div>`;
      const links = [];
      (r.users || []).forEach((u) => links.push(`<span class="flag info">${esc(t("Пользователь сайта"))}: ${esc(u.name || u.email || "")}</span>`));
      (r.staff || []).forEach((e) => links.push(`<span class="flag ${e.fired ? "idle" : "info"}">${esc(t("Сотрудник"))}: ${esc(e.name)}${e.position ? " · " + esc(e.position) : ""}</span>`));
      (r.fops || []).forEach((f) => links.push(`<button type="button" class="link-btn" data-open-co="${esc(f.id)}">${esc(f.name)}</button>`));
      (r.cps || []).filter((x) => x.id !== c.id).forEach((x) => links.push(`<button type="button" class="link-btn" data-open-cp="${x.id}">${esc(x.name)}</button>`));
      box.innerHTML = head + `<dl class="kv"><dt>${t("ФИО")}</dt><dd><span>${esc(p.full_name)}</span></dd></dl>
        <div class="ps-cts">${(r.contacts || []).map(ct).join("") || `<div class="hint">${t("Почты и телефона пока нет.")}</div>`}</div>
        ${links.length ? `<div class="ps-links">${links.join("")}</div>` : ""}
        ${ed ? `<form class="ps-add" id="psAdd" novalidate><select class="select input input-sm" id="psKind" data-native><option value="phone">${t("Телефон")}</option><option value="email">${t("Почта")}</option></select>
          <input class="input input-sm" id="psVal" autocomplete="off" placeholder="${esc(t("Номер или почта"))}"><button class="btn btn-sm" type="submit">${t("Добавить")}</button></form>` : ""}`;
      $$("[data-copy]", box).forEach((b) => b.onclick = () => copyText(b.dataset.copy));
      $$("[data-open-cp]", box).forEach((b) => b.onclick = () => openCard(Number(b.dataset.openCp), "push"));
      $$("[data-open-co]", box).forEach((b) => b.onclick = () => peekCompany(b.dataset.openCo));
      $$("[data-psdel]", box).forEach((b) => b.onclick = async () => {
        if (!confirm(t("Убрать этот контакт из карточки?"))) return;
        b.disabled = true;
        try { await Api.rpc("person_contact_del", { p_id: Number(b.dataset.psdel) }); drawPerson(c); }
        catch (_) { b.disabled = false; toast(t("Не получилось. Попробуйте ещё раз.")); }
      });
      const f = $("#psAdd");
      if (f) {
        const v = $("#psVal"), k = $("#psKind");
        v.oninput = () => { if (/@/.test(v.value)) k.value = "email"; };
        f.onsubmit = async (e) => {
          e.preventDefault();
          if (!v.value.trim()) { v.focus(); return; }
          const btn = $("button[type=submit]", f); btn.disabled = true;
          try { await Api.rpc("person_contact_add", { p_person: p.id, p_kind: k.value, p_value: v.value, p_source: t("вручную") }); toast(t("Сохранено")); drawPerson(c); }
          catch (ex) {
            btn.disabled = false; const m = String(ex.message);
            toast(/taken/.test(m) ? t("Этот контакт уже есть у другого человека") : /bad_email/.test(m) ? t("Проверьте почту") : /bad_phone|bad_value/.test(m) ? t("Проверьте номер телефона") : /not_allowed/.test(m) ? t("Нет прав на это действие.") : t("Не получилось. Попробуйте ещё раз."));
          }
        };
      }
    }

    function drawOps(ops, total, id) {
      const box = $("#cpOps"); if (!box) return;
      if (!ops.length) { box.innerHTML = `<div class="hint">${t("Операций пока нет.")}</div>`; return; }
      box.innerHTML = ops.map((o) => {
        const inc = o.direction === "C";
        return `<div class="cp-op"><div class="cp-op-main"><div class="cp-op-date">${esc(shortDate(o.op_date))} · ${esc(o.company || "")} ${esc(ibanTail(o.account))}</div><div class="op-purpose">${esc(o.purpose || "")}</div></div>
          <div class="op-sum num ${inc ? "in" : ""}">${inc ? "+" : "−"}${money(o.amount)}<span class="cur">${esc(cur(o.currency))}</span></div></div>`;
      }).join("") + (ops.length < total ? `<div class="list-foot"><button class="btn" id="cpMore">${t("Показать ещё · осталось {n}", { n: nf0.format(total - ops.length) })}</button></div>` : "");
      const mb = $("#cpMore");
      if (mb) mb.onclick = async () => {
        mb.disabled = true;
        try {
          const { data } = await Api.select("site_operations", [["select", "*"], ["counterparty_id", "eq." + id], ["order", "op_at.desc.nullslast,id.desc"]], { range: [ops.length, ops.length + 29] });
          drawOps(ops.concat(data || []), total, id);
        } catch (_) { mb.disabled = false; toast(t("Не получилось. Попробуйте ещё раз.")); }
      };
    }

    // Opens a card over the current form (1C style). Own companies open as their counterparty card.
    const peek = (id) => openCard(Number(id), "push");
    async function peekCompany(companyId) {
      try { await ready(); } catch (_) { /* below */ }
      const c = all.find((x) => x.kind === "own" && String(x.company_id) === String(companyId));
      if (c) openCard(c.id, "push"); else toast(t("Карточка недоступна"));
    }
    const list = async () => { await ready(); return all; };
    const kindName = (k) => (KINDS[k] || [])[1] || "";
    return { render, peek, peekCompany, list, kindName, get loaded() { return loaded; } };
  })();

  boot();
})();
