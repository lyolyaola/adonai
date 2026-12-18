// Test page only: fake remarks in memory, nothing is sent anywhere and nothing is kept in this browser.
(function () {
  const mem = {};
  const fake = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; }, clear: () => { for (const k in mem) delete mem[k]; }, key: (i) => Object.keys(mem)[i] || null, get length() { return Object.keys(mem).length; } };
  Object.defineProperty(window, "localStorage", { value: fake, configurable: true });
  Object.defineProperty(window, "sessionStorage", { value: fake, configurable: true });
  const ME = "00000000-0000-0000-0000-000000000001", OTHER = "00000000-0000-0000-0000-000000000002";
  mem["adonai.session.v1"] = JSON.stringify({ access_token: "x", refresh_token: "y", expires_at: 4102444800, user: { id: ME, email: "test@example.com" } });
  mem["adonai.login"] = "1";
  const now = Date.now(), ago = (m) => new Date(now - m * 60e3).toISOString();
  const fb = [
    { id: 1, doc_no: 1, author_id: ME, author_name: "Оля", section: "cash", text: "В кассовой книге не видно, кто провёл ордер.", status: "new", photos: [], created_at: ago(300), source: "button" },
    { id: 2, doc_no: 2, author_id: OTHER, author_name: "Марина Кассир", section: "spend", text: "Хочу, чтобы в заявке можно было приложить два счёта сразу.", status: "discuss", photos: [], created_at: ago(2000), source: "button" },
    { id: 3, doc_no: 3, author_id: OTHER, author_name: "Петро Водій", section: "", text: "Не открывается раздел на телефоне.", status: "done", photos: [], created_at: ago(9000), source: "button" }
  ];
  const msgs = { 1: [], 2: [
    { id: 11, fb_id: 2, author_id: OTHER, author_name: "Марина Кассир", kind: "text", text: "Сегодня опять пришлось делать две заявки.", photos: [], created_at: ago(60) },
    { id: 12, fb_id: 2, author_id: ME, author_name: "Оля", kind: "status", text: "discuss", photos: [], created_at: ago(40) },
    { id: 13, fb_id: 2, author_id: ME, author_name: "Оля", kind: "text", text: "Поняла, передала разработчику.", photos: [], created_at: ago(30) }], 3: [] };
  let nid = 100;
  const listRow = (f) => { const m = msgs[f.id] || [], l = m[m.length - 1]; return { ...f, msgs: m.length, last_at: l ? l.created_at : f.created_at, last_name: l && l.author_name, last_kind: l && l.kind, last_text: l && l.text, unread: f.id === 2 }; };
  const ok = (d) => new Response(d === undefined ? "null" : JSON.stringify(d), { status: 200, headers: { "Content-Type": "application/json" } });
  window.fetch = async (u, o) => {
    const s = String(u); let p = {}; try { p = (JSON.parse((o && o.body) || "{}").p) || {}; } catch (_) {}
    if (s.includes("/rpc/app_my_access")) return ok({ role: "owner", sections: ["bank", "spend", "pay", "cash", "reports"], title: "Адонай" });
    if (s.includes("/rpc/feedback_list")) return ok(fb.map(listRow).sort((a, b) => b.last_at.localeCompare(a.last_at)));
    if (s.includes("/rpc/feedback_unread")) return ok(1);
    if (s.includes("/rpc/feedback_thread")) return ok({ msgs: (msgs[p.fb] || []).filter((m) => !p.after || m.id > p.after) });
    if (s.includes("/rpc/feedback_msg_add")) { const m = { id: ++nid, fb_id: p.fb, author_id: ME, author_name: "Оля", kind: "text", text: p.text, photos: p.photos || [], created_at: new Date().toISOString() }; (msgs[p.fb] = msgs[p.fb] || []).push(m); return ok(m); }
    if (s.includes("/rpc/feedback_add")) { const f = { id: ++nid, doc_no: fb.length + 1, author_id: ME, author_name: "Оля", section: p.section, text: p.text, status: "new", photos: p.photos || [], created_at: new Date().toISOString(), source: "button" }; fb.push(f); msgs[f.id] = []; return ok({ id: f.id, doc_no: f.doc_no }); }
    if (s.includes("/rpc/feedback_set")) { const f = fb.find((x) => x.id === p.id); if (f && p.status && f.status !== p.status) { f.status = p.status; msgs[f.id].push({ id: ++nid, fb_id: f.id, author_id: ME, author_name: "Оля", kind: "status", text: p.status, photos: [], created_at: new Date().toISOString() }); } return ok(true); }
    if (s.includes("/storage/v1/object/authenticated/")) return new Response(new Blob([""], { type: "image/jpeg" }), { status: 200 });
    if (s.includes("/storage/v1/object/")) return ok({ Key: "x" });
    if (s.includes("/rpc/")) return ok(null);
    if (s.includes("/rest/v1/")) return ok([]);
    return ok({});
  };
})();
