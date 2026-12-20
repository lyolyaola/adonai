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
      err.code = data.error_code || data.error || res.status;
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
  let recovery = false, linkError = "";
  const ready = (async () => {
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
  window.addEventListener("storage", (e) => { if (e.key === STORE) session = stored(); });

  let refreshing = null;
  async function refresh() {
    if (!session || !session.refresh_token) throw new Error("no_session");
    if (!refreshing) {
      const used = session.refresh_token;
      refreshing = authCall("token?grant_type=refresh_token", { refresh_token: used })
        .then((d) => { save(fromToken(d)); return session; })
        .catch((e) => { const s = stored(); if (s && s.refresh_token && s.refresh_token !== used) { session = s; return session; } save(null); throw e; })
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

  async function request(path, { method = "GET", query, body, range, count, prefer } = {}, retried) {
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
      err.details = d.details || ""; err.code = d.code || res.status;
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
      const {data,total} = await request("counterparty_accounts", {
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
  // Code from the phone at sign-in (Supabase MFA, TOTP). Turned on by each person in «Профиль» (20.12.2026).
  async function authReq(method, path, body) {
    const res = await fetch(CFG.supabaseUrl + "/auth/v1/" + path, {
      method,
      headers: { apikey: CFG.supabaseKey, Authorization: "Bearer " + (await token()), "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(d.msg || d.message || d.error_description || "mfa_error"); e.code = d.error_code || d.code || res.status; throw e; }
    return d;
  }
  const jwtAal = () => {
    try { const b = session.access_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"); return JSON.parse(atob(b + "===".slice((b.length + 3) % 4))).aal || "aal1"; }
    catch (_) { return "aal1"; }
  };
  const mfaFactors = async () => ((await authReq("GET", "user")).factors || []).filter((f) => f.factor_type === "totp");
  const mfa = {
    factors: mfaFactors,
    aal: () => (session ? jwtAal() : null),
    async enroll() {
      for (const f of await mfaFactors()) if (f.status !== "verified") await authReq("DELETE", "factors/" + f.id).catch(() => {});
      return authReq("POST", "factors", { factor_type: "totp", issuer: "Адонай", friendly_name: "Адонай " + new Date().toISOString().slice(0, 16).replace("T", " ") });
    },
    async verify(id, code) {
      const c = await authReq("POST", "factors/" + id + "/challenge", {});
      const d = await authReq("POST", "factors/" + id + "/verify", { challenge_id: c.id, code: String(code).replace(/\D/g, "") });
      if (d.access_token) save(fromToken(d));
      return true;
    },
    async remove(id) { await authReq("DELETE", "factors/" + id); return true; }
  };
  window.Api = {
    ready,
    mfa,
    get recovery() { return recovery; },
    get linkError() { return linkError; },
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
    async signOut(everywhere) {
      try {
        if (session) await fetch(CFG.supabaseUrl + "/auth/v1/logout" + (everywhere ? "?scope=global" : ""), {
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
        body: JSON.stringify({ expiresIn: seconds || 300 })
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
