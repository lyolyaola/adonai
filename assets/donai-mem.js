/* Память Donai (DONAI-001, часть 2): разговор живёт на сервере и открывается на любом устройстве человека; окно «Что помню».
   Всё идёт через public.donai_mem его собственным входом: чужого разговора база не отдаст. Нет функции или связи — разговор остаётся в этом браузере, как раньше. */
"use strict";
window.adonaiDonaiMem = ({ Api, esc, I, lang, toast }) => {
  const TX = {
    title: ["Что помню", "Що пам’ятаю", "What I remember"], back: ["К разговору", "До розмови", "Back to the talk"],
    only: ["Видите только вы. Разговоры хранятся год.", "Бачите тільки ви. Розмови зберігаються рік.", "Only you can see this. Talks are kept for a year."],
    notes: ["Договорённости", "Домовленості", "Agreements"], ph: ["Например: отвечай одной фразой", "Наприклад: відповідай однією фразою", "For example: answer in one sentence"], save: ["Запомнить", "Запам’ятати", "Remember"], ok: ["Сохранить", "Зберегти", "Save"],
    none: ["Пока ничего. Напишите здесь или скажите Donai: «запомни…».", "Поки нічого. Напишіть тут або скажіть Donai: «запам’ятай…».", "Nothing yet. Write here or tell Donai: “remember…”."],
    talks: ["Разговоры", "Розмови", "Talks"], no: ["Разговоров пока нет.", "Розмов поки немає.", "No talks yet."], edit: ["Исправить", "Виправити", "Edit"], del: ["Удалить", "Видалити", "Delete"],
    all: ["Удалить все разговоры", "Видалити всі розмови", "Delete all talks"], qAll: ["Удалить все ваши разговоры с Donai? Вернуть их нельзя. Договорённости останутся.", "Видалити всі ваші розмови з Donai? Повернути їх не можна. Домовленості залишаться.", "Delete all your talks with Donai? This can’t be undone. Agreements stay."],
    q1: ["Удалить этот разговор? Вернуть его нельзя.", "Видалити цю розмову? Повернути її не можна.", "Delete this talk? This can’t be undone."],
    hid: ["Ответ закрыт: ваши права изменились. Спросите ещё раз.", "Відповідь закрита: ваші права змінилися. Запитайте ще раз.", "This answer is closed: your access has changed. Ask again."],
    hidN: ["Закрыто: ваши права изменились.", "Закрито: ваші права змінилися.", "Closed: your access has changed."], now: ["сейчас открыт", "зараз відкрита", "open now"],
    full: ["Уже 50 договорённостей. Удалите лишнее.", "Вже 50 домовленостей. Видаліть зайве.", "50 agreements already. Delete one first."], err: ["Не получилось. Попробуйте ещё раз.", "Не вийшло. Спробуйте ще раз.", "That didn’t work. Try again."],
    off: ["Память сейчас не отвечает. Разговор хранится только в этом браузере.", "Пам’ять зараз не відповідає. Розмова зберігається лише в цьому браузері.", "Memory isn’t answering now. The talk is kept in this browser only."], him: ["записал Donai", "записав Donai", "noted by Donai"] };
  const x = (k) => TX[k][{ uk: 1, en: 2 }[lang()] || 0];
  const call = (p) => Api.rpc("donai_mem", { p });
  let conv = null, on = false, user = null, queue = Promise.resolve();   // on: сервер отдаёт память этому человеку; queue: шаги памяти идут по одному
  const next = (f) => { const p = queue.then(f, f); queue = p.catch(() => {}); return p; };
  const ready = () => Promise.race([queue, new Promise((ok) => setTimeout(ok, 3000))]);
  const mine = () => user === ((Api.user && Api.user.id) || null);
  const row = (m) => ({ role: m.role, text: m.hid ? x("hid") : m.text, ...(m.hid ? { hid: true } : {}), ...(m.go ? { go: m.go } : {}), ...(m.about ? { about: m.about } : {}), ...(m.lead ? { lead: m.lead } : {}), ...(m.wd ? { wd: m.wd } : {}), ...(m.pics ? { pics: m.pics } : {}), ...(typeof m.usd === "number" ? { usd: m.usd } : {}), ...(typeof m.uah === "number" ? { uah: m.uah } : {}) });
  const slim = (m) => ({ role: m.role, text: m.text, go: m.go || null, about: m.about || null, lead: m.lead || null, wd: m.wd || null, pics: m.pics || null, usd: typeof m.usd === "number" ? m.usd.toFixed(6) : null, uah: typeof m.uah === "number" ? m.uah.toFixed(4) : null });
  // Разговор с сервера. local — то, что лежит в этом браузере: ложится на сервер отдельным разговором и остаётся открытым, из браузера уходит только после этого.
  const pull = (local) => next(() => get(local));
  async function get(local) {
    const who = (Api.user && Api.user.id) || null; if (!who) return null;
    let r; try { r = await call({ op: "load", v: 2 }); } catch (_) { on = false; user = who; return null; }
    if (who !== ((Api.user && Api.user.id) || null) || !r || !Array.isArray(r.msgs)) return null;
    user = who; on = true; conv = r.conv;
    const old = (local || []).filter((m) => !m.err && m.text);
    if (old.length) { try { const s = await call({ op: "say", first: true, msgs: old.slice(-40).map(slim) }); conv = s.conv; return s.had ? get(null) : { msgs: old }; } catch (_) { on = false; return null; } }
    return { msgs: r.msgs.map(row) };
  }
  // Ответы из справочника и записанные замечания: их отвечает сам сайт, прав они не раскрывают
  const add = (L) => next(async () => { if (on && mine()) { try { conv = (await call({ op: "say", conv, msgs: L.map((m) => ({ ...slim(m), map: true })) })).conv; } catch (_) {} } });
  const fresh = () => next(async () => { if (on && mine()) { try { conv = (await call({ op: "new" })).conv; } catch (_) {} } });

  // Окно «Что помню»
  let S = null;
  const day = (at) => { try { return new Date(at).toLocaleDateString("uk-UA", { timeZone: "Europe/Kyiv", day: "2-digit", month: "2-digit", year: "2-digit" }); } catch (_) { return ""; } };
  function html() {
    if (!S) return "";
    if (S.wait) return `<div class="dm"><div class="ai-msg typing"><span class="ai-think"><i></i><i></i><i></i></span></div></div>`;
    if (S.off) return `<div class="dm"><p class="dm-s">${esc(x("off"))}</p><div class="fb-foot"><button type="button" class="btn" data-dm="back">${esc(x("back"))}</button></div></div>`;
    const ib = (a, id, ic, t) => `<button type="button" class="icon-btn" data-dm="${a}" data-id="${id}" title="${esc(t)}" aria-label="${esc(t)}">${ic}</button>`;
    return `<div class="dm"><p class="dm-s">${esc(x("only"))}</p>
      <h4>${esc(x("notes"))}</h4>
      ${S.notes.length ? `<ul>${S.notes.map((n) => S.edit === n.id ? `<li><form class="dm-f" data-dm-f="${n.id}"><input class="input" name="v" maxlength="300" value="${esc(n.text)}" aria-label="${esc(x("edit"))}"><button class="btn primary">${esc(x("ok"))}</button></form></li>`
        : `<li><span${n.donai ? ` title="${esc(x("him"))}"` : ""}>${n.hid ? `<em>${esc(x("hidN"))}</em>` : esc(n.text)}</span>${n.hid ? "" : ib("edit", n.id, I.pen, x("edit"))}${ib("del", n.id, I.x, x("del"))}</li>`).join("")}</ul>` : `<p class="dm-s">${esc(x("none"))}</p>`}
      ${S.edit ? "" : `<form class="dm-f" data-dm-f="0"><input class="input" name="v" maxlength="300" placeholder="${esc(x("ph"))}" aria-label="${esc(x("save"))}"><button class="btn">${esc(x("save"))}</button></form>`}
      <h4>${esc(x("talks"))}</h4>
      ${S.rows.length ? `<ul>${S.rows.map((r) => `<li class="${r.conv === conv ? "on" : ""}"><button type="button" class="dm-t" data-dm="open" data-id="${r.conv}"${r.conv === conv ? ` title="${esc(x("now"))}"` : ""}><small>${esc(day(r.at))}</small><span>${esc(r.title || "…")}</span></button>${ib("gone", r.conv, I.x, x("del"))}</li>`).join("")}</ul>` : `<p class="dm-s">${esc(x("no"))}</p>`}
      <div class="fb-foot">${S.rows.length ? `<button type="button" class="btn dm-all" data-dm="all">${esc(x("all"))}</button>` : ""}<button type="button" class="btn primary" data-dm="back">${esc(x("back"))}</button></div></div>`;
  }
  // o: draw — перерисовать окно, shut — закрыть «Что помню», reload — взять разговор заново
  let O = null;
  async function fill() { try { const [a, b] = await Promise.all([call({ op: "notes" }), call({ op: "convs" })]); if (!S) return; S = { notes: a.rows, rows: b.rows, edit: null }; conv = b.conv; } catch (_) { if (S) S = { off: true }; } O.draw(); }
  function open(o) { O = o; S = { wait: true }; O.draw(); fill(); }
  const shown = () => !!S, shut = () => { S = null; };
  const oops = (e) => { toast(/notes_full/.test(String(e && e.message)) ? x("full") : x("err")); };
  async function click(e) {
    const b = e.target.closest("[data-dm]"); if (!b || !S) return false;
    const a = b.dataset.dm, id = Number(b.dataset.id);
    if (a === "back") { S = null; O.draw(); return true; }
    if (a === "edit") { S.edit = id; O.draw(); return true; }
    try {
      if (a === "del") { await call({ op: "note_del", id }); await fill(); }
      if (a === "open") { await call({ op: "open", conv: id }); conv = id; S = null; await O.reload(); }
      if (a === "gone") { if (!confirm(x("q1"))) return true; await call({ op: "forget", conv: id }); if (id === conv) await O.reload(); await fill(); }
      if (a === "all") { if (!confirm(x("qAll"))) return true; await call({ op: "forget", all: true }); await O.reload(); await fill(); }
    } catch (er) { oops(er); }
    return true;
  }
  async function submit(e) {
    const f = e.target.closest("[data-dm-f]"); if (!f) return; e.preventDefault();
    const text = f.elements.v.value.trim(), id = Number(f.dataset.dmF); if (!text) { f.elements.v.focus(); return; }
    try { await call({ op: "note_save", text, ...(id ? { id } : {}) }); await fill(); } catch (er) { oops(er); }
  }
  return { pull, ready, add, fresh, open, shown, shut, html, click, submit, on: () => on && mine(), conv: () => conv, title: () => x("title"), seen: (m) => { if (m && Number.isInteger(m.conv)) conv = m.conv; } };
};
