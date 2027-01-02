// Small Supabase client: sign-in, sign-up, session refresh and REST calls. No dependencies.
(function () {
  const CFG = window.ADONAI_CONFIG;
  const STORE = "adonai.session.v1";
  let session = null;
  // The session stays after the browser is closed (localStorage); it ends only with «Выйти».
  try { session = JSON.parse(localStorage.getItem(STORE) || sessionStorage.getItem(STORE) || "null"); sessionStorage.removeItem(STORE); } catch (_) { session = null; }

  const save = (s) => {
    session = s;
    try { if (s) localStorage.setItem(STORE, JSON.stringify(s)); else localStorage.removeItem(STORE); } catch (_) {}
  };

  async function authCall(path, body) {
    const res = await fetch(CFG.supabaseUrl + "/auth/v1/" + path, {
      method: "POST",
      headers: { apikey: CFG.supabaseKey, "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error_description || data.msg || data.message || "auth_error");
      err.code = data.error_code || data.error || res.status; err.status = res.status;
      throw err;
    }
    return data;
  }

  const fromToken = (d) => ({
    access_token: d.access_token,
    refresh_token: d.refresh_token,
    expires_at: d.expires_at || Math.floor(Date.now() / 1000) + (d.expires_in || 3600),
    user: d.user ? { id: d.user.id, email: d.user.email } : (session && session.user)
  });

  // Arriving from Supabase's own password-reset email: the address carries a one-time login.
  let recovery = false, linkError = "", googleError = false;
  const ready = (async () => {
    if (window.AdonaiGoogle?.callback()) {
      try {
        const result = await window.AdonaiGoogle.finish();
        // Another tab may have signed in during the redirect. Never replace its session.
        let existing = session; try { existing = existing || JSON.parse(localStorage.getItem(STORE) || "null"); } catch (_) {}
        if (existing) {
          session = existing;
          // Close only the newly issued, unused OAuth session.
          fetch(CFG.supabaseUrl + "/auth/v1/logout?scope=local", { method: "POST",
            headers: { apikey: CFG.supabaseKey, Authorization: "Bearer " + result.access_token } }).catch(() => {});
          if (existing.user?.id !== result.user.id) googleError = true;
        } else save(fromToken(result));
      } catch (_) { googleError = true; }
      return;
    }
    const h = location.hash || "";
    if (!/access_token=|error_code=|error=/.test(h)) return;
    const q = new URLSearchParams(h.replace(/^#/, ""));
    history.replaceState(null, "", location.pathname + location.search);
    if (q.get("error_code") || q.get("error")) { linkError = q.get("error_code") || q.get("error"); return; }
    const at = q.get("access_token");
    if (q.get("type") !== "recovery" || !at) return;
    try {
      const res = await fetch(CFG.supabaseUrl + "/auth/v1/user", { headers: { apikey: CFG.supabaseKey, Authorization: "Bearer " + at } });
      const u = await res.json().catch(() => ({}));
      if (!res.ok || !u.id) { linkError = "bad_link"; return; }
      save({ access_token: at, refresh_token: q.get("refresh_token"),
        expires_at: Number(q.get("expires_at")) || Math.floor(Date.now() / 1000) + Number(q.get("expires_in") || 3600),
        user: { id: u.id, email: u.email } });
      recovery = true;
    } catch (_) { linkError = "bad_link"; }
  })();

  // Several tabs share one login: each takes the newest one another tab has saved.
  const stored = () => { try { return JSON.parse(localStorage.getItem(STORE) || "null"); } catch (_) { return null; } };
  const adopt = () => { const s = stored(); if (s && s.refresh_token && (!session || s.expires_at > session.expires_at)) session = s; };
  window.addEventListener("storage", (e) => { if (e.key !== STORE) return; const had = !!session; session = stored(); if (had && !session) closed("out"); });

  /* Этот вход мог закрыть сам человек с другого устройства или владелец (SEC-001). Закрывает база, при каждом запросе; здесь только убираем
     с экрана то, что уже открыто: спрашиваем базу раз в минуту, при возврате на страницу, в сеть и после любого отказа в правах. */
  let gone = false, asked = 0;
  function closed(why) { if (gone) return; gone = true; window.dispatchEvent(new CustomEvent("adonai-closed", { detail: why })); }
  async function alive(force) {
    if (gone || !session || recovery || (!force && Date.now() - asked < 5000)) return;
    asked = Date.now();
    try {
      const res = await fetch(CFG.supabaseUrl + "/rest/v1/rpc/security_session", { method: "POST", cache: "no-store",
        headers: { apikey: CFG.supabaseKey, Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" }, body: "{}" });
      const d = res.ok ? await res.json() : null;
      if (d && d.why) closed(d.why);
    } catch (_) { /* нет сети: база всё равно ничего не отдаст */ }
  }
  setInterval(() => { if (document.visibilityState === "visible") alive(true); }, 60000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") alive(); });
  window.addEventListener("online", () => alive(true));
  window.addEventListener("pageshow", (e) => { if (e.persisted) alive(true); });

  // Сбой, который пройдёт сам: нет сети, ответ оборвался, сервер перегружен. Отказ сервера (401, 403 и прочие) сюда не входит: он закрывает вход, как и раньше.
  const temporary = (e) => !!e && (e instanceof TypeError || e instanceof SyntaxError || /^(AbortError|TimeoutError)$/.test(e.name) || [408, 429].includes(e.status) || e.status >= 500);

  let refreshing = null;
  async function refresh() {
    if (!session || !session.refresh_token) throw new Error("no_session");
    if (!refreshing) {
      const used = session.refresh_token;
      refreshing = authCall("token?grant_type=refresh_token", { refresh_token: used })
        .then((d) => { if (!d.access_token || !d.refresh_token) throw new TypeError("bad_answer"); save(fromToken(d)); return session; }) // ответ оборвался: прежний вход не портим
        .catch((e) => { const s = stored(); if (s && s.refresh_token && s.refresh_token !== used) { session = s; return session; } 
          // Вход закрыт, только если так ответил сервер. Нет связи или сбой сервера (429, 5xx) — вход остаётся, попробуем в следующий раз.
          if ([400, 401, 403].includes(e.status)) { save(null); closed(/ban/i.test(String(e.code) + e.message) ? "blocked" : "ended"); }
          throw e; })
        .finally(() => { refreshing = null; });
    }
    return refreshing;
  }

  async function token() {
    adopt();
    if (!session) throw new Error("no_session");
    if (session.expires_at - 60 < Date.now() / 1000) await refresh();
    return session.access_token;
  }

  // «Обновить» ждёт, пока допишется начатое: сначала запись, потом свежие данные
  let going = 0, lost = 0;   // lost — сколько запросов пропало: нет связи или сервер не ответил
  async function request(path, opts, retried) { going++; try { return await send(path, opts, retried); } catch (e) { if (!(e.status < 500)) lost++; throw e; } finally { going--; } }
  async function idle(ms) { const end = Date.now() + ms; await new Promise((r) => setTimeout(r, 30)); while (going && Date.now() < end) await new Promise((r) => setTimeout(r, 40)); }

  async function send(path, { method = "GET", query, body, range, count, prefer } = {}, retried) {
    const url = new URL(CFG.supabaseUrl + "/rest/v1/" + path);
    if (query) for (const [k, v] of query) url.searchParams.append(k, v);
    const headers = {
      apikey: CFG.supabaseKey,
      Authorization: "Bearer " + (await token()),
      Accept: "application/json"
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (range) { headers["Range-Unit"] = "items"; headers.Range = range[0] + "-" + range[1]; }
    const pref = [count ? "count=exact" : "", prefer || ""].filter(Boolean).join(",");
    if (pref) headers.Prefer = pref;
    const res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (res.status === 401 && !retried) { await refresh(); return request(path, { method, query, body, range, count, prefer }, true); }
    if (!res.ok && res.status !== 206) {
      const d = await res.json().catch(() => ({}));
      const err = new Error(d.message || "request_failed_" + res.status);
      err.details = d.details || ""; err.code = d.code || res.status; err.status = res.status;
      if (res.status === 403 || err.code === "42501") alive();
      if (err.message === "read_only") setTimeout(() => window.dispatchEvent(new Event("adonai-readonly")), 60);
      throw err;
    }
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    let total = null;
    const cr = res.headers.get("Content-Range");
    if (cr && cr.includes("/")) { const t = cr.split("/")[1]; total = t === "*" ? null : Number(t); }
    return { data, total };
  }

  const storageUrl = (p) => CFG.supabaseUrl + "/storage/v1/" + p;
  const encPath = (p) => String(p).split("/").map(encodeURIComponent).join("/");

  // The directory view exposes a count. Fetch only account numbers the caller may read.
  async function directoryAccounts() {
    const byId = new Map();
    let start = 0;
    for (;;) {
      const {data,total} = await request("site_cp_accounts", {
        query: [["select","counterparty_id,iban"],["order","counterparty_id.asc,iban.asc"]],
        range: [start,start+999], count:true
      });
      if (!Array.isArray(data) || !Number.isInteger(total) || (!data.length && start<total)) throw Error("incomplete_accounts");
      for (const {counterparty_id:id, iban} of data) {
        if (!byId.has(id)) byId.set(id,[]);
        if (iban) byId.get(id).push(iban);
      }
      start+=data.length;
      if (start>=total) return byId;
    }
  }
  async function select(view,query,opts) {
    const result=await request(view,Object.assign({query},opts||{}));
    if (view==="site_counterparties" && result.data?.some(c=>typeof c.accounts==="number")) {
      const map=await directoryAccounts();
      result.data=result.data.map(c=>({...c,accountCount:c.accounts,accounts:map.get(c.id)||[]}));
    }
    return result;
  }
  // Весь справочник (Оля, 27.12.2026): сервер отдаёт не больше 1000 строк за раз, сколько ни проси. Идём по id, пока строки не кончатся.
  async function all(view, cols) {
    const accs = view === "site_counterparties" && /(^|,)(\*|accounts)(,|$)/.test(cols) ? directoryAccounts() : null;
    if (accs) accs.catch(() => {});
    const rows = [];
    for (let last = null; ;) {
      const query = [["select", cols], ["order", "id.asc"], ["limit", "1000"]];
      if (last !== null) query.push(["id", "gt." + last]);
      const { data } = await request(view, { query });
      if (!Array.isArray(data)) throw Error("incomplete");
      if (!data.length) break;
      rows.push(...data); last = data[data.length - 1].id;
    }
    if (!accs) return rows;
    const map = await accs;
    return rows.map((c) => ({ ...c, accountCount: c.accounts, accounts: map.get(c.id) || [] }));
  }
  // Код из письма (20.12.2026): Supabase sends the code by the site's mail; signing in with it gives a new session.
  const emailCode = {
    async send(email) { await authCall("otp", { email, create_user: false }); return true; },
    async verify(email, code) {
      const old = session && session.access_token;
      const d = await authCall("verify", { type: "email", email, token: String(code).replace(/\D/g, "") });
      save(fromToken(d));
      if (old) fetch(CFG.supabaseUrl + "/auth/v1/logout?scope=local", { method: "POST", headers: { apikey: CFG.supabaseKey, Authorization: "Bearer " + old } }).catch(() => {});
      return true;
    }
  };
  // The remembered device: a random key from the database, kept in this browser for this person.
  const devKey = () => "adonai.device." + ((session && session.user && session.user.id) || "");
  const device = {
    get() { try { return localStorage.getItem(devKey()) || ""; } catch (_) { return ""; } },
    set(v) { try { if (v) localStorage.setItem(devKey(), v); else localStorage.removeItem(devKey()); } catch (_) {} }
  };
  window.Api = {
    ready,
    temporary,
    emailCode,
    device,
    get recovery() { return recovery; },
    get linkError() { return linkError; },
    get googleError() { return googleError; },
    clearGoogleError() { googleError = false; },
    get googleEnabled() { return !!window.AdonaiGoogle?.isEnabled() && (CFG.googlePilot !== true || new URLSearchParams(location.search).get("google-pilot") === "1"); },
    async googleSignIn() { if (session || !this.googleEnabled) throw new Error("google_unavailable"); await window.AdonaiGoogle.start(); },
    doneRecovery() { recovery = false; linkError = ""; },
    // A server function anyone may call before signing in («Забыл пароль»).
    async publicFn(name, body) {
      const res = await fetch(CFG.supabaseUrl + "/functions/v1/" + name, {
        method: "POST", headers: { apikey: CFG.supabaseKey, "Content-Type": "application/json" }, body: JSON.stringify(body || {})
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok && !d.error) d.error = "http_" + res.status;
      return d;
    },
    get user() { return session && session.user; },
    get signedIn() { return !!session; },
    // Закрыт доступ: забыть вход в этом браузере, ничего не спрашивая у сервера.
    forget() { save(null); },
    // Свежее подтверждение владельца: тот же человек ещё раз вводит пароль. Прежний сеанс этого браузера закрывается.
    async confirmPassword(password) {
      const old = session, d = await authCall("token?grant_type=password", { email: session.user.email, password });
      const dev = device.get(); save(fromToken(d));
      const st = await this.rpc("security_device_state", { p: { device: dev } }).catch(() => null);
      if (st && st.required && !st.trusted) { save(old); fetch(CFG.supabaseUrl + "/auth/v1/logout?scope=local", { method: "POST", headers: { apikey: CFG.supabaseKey, Authorization: "Bearer " + d.access_token } }).catch(() => {}); const e = new Error("need_code"); throw e; }
      fetch(CFG.supabaseUrl + "/auth/v1/logout?scope=local", { method: "POST", headers: { apikey: CFG.supabaseKey, Authorization: "Bearer " + old.access_token } }).catch(() => {});
      return true;
    },
    async signIn(email, password) {
      save(fromToken(await authCall("token?grant_type=password", { email, password })));
      return session.user;
    },
    // Self-registration. Profile fields go to user metadata; the database turns them into a pending request.
    async signUp(email, password, data) {
      const d = await authCall("signup", { email, password, data });
      if (d.access_token) { save(fromToken(d)); return { session: true }; }
      return { session: false };
    },
    // everywhere: ends the sessions on every device, not only this one.
    // Без scope сервер закрывает все входы человека, поэтому обычный выход всегда с scope=local.
    async signOut(everywhere) {
      try {
        if (session) await fetch(CFG.supabaseUrl + "/auth/v1/logout?scope=" + (everywhere ? "global" : "local"), {
          method: "POST", headers: { apikey: CFG.supabaseKey, Authorization: "Bearer " + session.access_token }
        });
      } catch (_) { /* offline: still sign out locally */ }
      save(null);
    },
    async updatePassword(password) {
      const res = await fetch(CFG.supabaseUrl + "/auth/v1/user", {
        method: "PUT",
        headers: { apikey: CFG.supabaseKey, Authorization: "Bearer " + (await token()), "Content-Type": "application/json" },
        body: JSON.stringify({ password })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error(data.msg || data.message || data.error_description || "update_failed");
        err.code = data.error_code || data.code || res.status;
        throw err;
      }
      return true;
    },
    select,
    idle,
    lost: () => lost,
    all,
    insert: async (table, body) => (await request(table, { method: "POST", body, prefer: "return=representation" })).data,
    addContract: body => request("partner_contracts",{method:"POST",body,prefer:"return=representation"}),
    patch: async (table, query, body) => (await request(table, { method: "PATCH", query, body, prefer: "return=representation" })).data,
    del: async (table, query) => (await request(table, { method: "DELETE", query })).data,
    rpc: async (fn, args) => (await request("rpc/" + fn, { method: "POST", body: args || {} })).data,
    // A server function (Edge Function) called with the person's own login.
    async fn(name, body, retried) {
      const res = await fetch(CFG.supabaseUrl + "/functions/v1/" + name, {
        method: "POST",
        headers: { apikey: CFG.supabaseKey, Authorization: "Bearer " + (await token()), "Content-Type": "application/json" },
        body: JSON.stringify(body || {})
      });
      if (res.status === 401 && !retried) { await refresh(); return this.fn(name, body, true); }
      const d = await res.json().catch(() => ({}));
      if (!res.ok && !d.error) d.error = "http_" + res.status;
      return d;
    },
    // The same, answered as a stream of events ("data: {...}" lines); onEvent gets each one. Returns the last "done" event.
    async fnStream(name, body, onEvent, retried) {
      const res = await fetch(CFG.supabaseUrl + "/functions/v1/" + name, {
        method: "POST",
        headers: { apikey: CFG.supabaseKey, Authorization: "Bearer " + (await token()), "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify(Object.assign({}, body, { stream: true }))
      });
      if (res.status === 401 && !retried) { await refresh(); return this.fnStream(name, body, onEvent, true); }
      const type = res.headers.get("Content-Type") || "";
      if (!res.ok || !/event-stream/.test(type) || !res.body) {
        const d = await res.json().catch(() => ({}));
        if (!res.ok && !d.error) d.error = "http_" + res.status;
        return d;
      }
      const reader = res.body.getReader(), dec = new TextDecoder();
      let buf = "", done = null;
      const take = (chunk) => {
        const line = chunk.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
        if (!line) return;
        let ev; try { ev = JSON.parse(line); } catch (_) { return; }
        if (ev.t === "done") done = ev;
        try { onEvent && onEvent(ev); } catch (_) {}
      };
      for (;;) {
        const { value, done: end } = await reader.read();
        if (value) buf += dec.decode(value, { stream: true });
        let k;
        while ((k = buf.indexOf("\n\n")) >= 0) { take(buf.slice(0, k)); buf = buf.slice(k + 2); }
        if (end) break;
      }
      if (buf.trim()) take(buf);
      return done || { error: "failed" };
    },
    // Private file storage (request invoices and receipts).
    async upload(bucket, path, file) {
      const res = await fetch(storageUrl("object/" + bucket + "/" + encPath(path)), {
        method: "POST",
        headers: { apikey: CFG.supabaseKey, Authorization: "Bearer " + (await token()), "Content-Type": file.type || "application/octet-stream", "x-upsert": "false" },
        body: file
      });
      if (!res.ok) throw new Error("upload_failed_" + res.status);
      return true;
    },
    // Reads a private file with the person's own login (pictures in remarks).
    async download(bucket, path) {
      const res = await fetch(storageUrl("object/authenticated/" + bucket + "/" + encPath(path)), {
        headers: { apikey: CFG.supabaseKey, Authorization: "Bearer " + (await token()) }
      });
      if (!res.ok) throw new Error("download_failed_" + res.status);
      return res.blob();
    },
    async signedUrl(bucket, path, seconds) {
      const res = await fetch(storageUrl("object/sign/" + bucket + "/" + encPath(path)), {
        method: "POST",
        headers: { apikey: CFG.supabaseKey, Authorization: "Bearer " + (await token()), "Content-Type": "application/json" },
        body: JSON.stringify({ expiresIn: Math.min(seconds || 60, 60) }) // подписанную ссылку нельзя отозвать, поэтому живёт минуту
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.signedURL) throw new Error("sign_failed_" + res.status);
      return CFG.supabaseUrl + "/storage/v1" + d.signedURL;
    },
    async removeFile(bucket, path) {
      const res = await fetch(storageUrl("object/" + bucket), {
        method: "DELETE",
        headers: { apikey: CFG.supabaseKey, Authorization: "Bearer " + (await token()), "Content-Type": "application/json" },
        body: JSON.stringify({ prefixes: [path] })
      });
      if (!res.ok) throw new Error("remove_failed_" + res.status);
      return true;
    }
  };
})();
