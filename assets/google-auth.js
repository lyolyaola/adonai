/* Optional Google sign-in. Isolated SDK session; the existing Api owns all application sessions. */
(function () {
  "use strict";
  const config = window.ADONAI_CONFIG;
  const PENDING = "adonai.google.pending.v1", STORAGE = "adonai.google.pkce.v1";
  const MAX_AGE = 10 * 60 * 1000;
  const isEnabled = () => config.googleAuth === true && typeof window.supabase?.createClient === "function";
  const clear = () => { try {
    sessionStorage.removeItem(PENDING);
    sessionStorage.removeItem(STORAGE);
    sessionStorage.removeItem(STORAGE + "-code-verifier");
    sessionStorage.removeItem(STORAGE + "-user");
  } catch (_) {} };
  function target() {
    const u = new URL(config.googleRedirect);
    if (u.origin !== location.origin || u.search || u.hash ||
        (u.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(u.hostname))) throw new Error("google_redirect");
    return u.href;
  }
  function instance() {
    return window.supabase.createClient(config.supabaseUrl, config.supabaseKey, {
      auth: { flowType: "pkce", persistSession: true, autoRefreshToken: false, detectSessionInUrl: false,
        storage: sessionStorage, storageKey: STORAGE }
    });
  }
  async function start() {
    if (!isEnabled()) throw new Error("google_disabled");
    const redirectTo = target();
    if (location.pathname !== new URL(redirectTo).pathname) throw new Error("google_redirect");
    clear();
    const client = instance();
    try {
      const { data, error } = await client.auth.signInWithOAuth({
        provider: "google", options: { redirectTo, scopes: "openid email profile",
          queryParams: { prompt: "select_account" }, skipBrowserRedirect: true }
      });
      if (error || !data?.url) throw new Error("google_start");
      const u = new URL(data.url);
      if (u.origin !== new URL(config.supabaseUrl).origin || u.pathname !== "/auth/v1/authorize" ||
          u.searchParams.get("provider") !== "google") throw new Error("google_provider");
      sessionStorage.setItem(PENDING, JSON.stringify({ started: Date.now(), redirectTo }));
      location.assign(u.href);
    } catch (e) { clear(); throw e; }
  }
  const callback = () => {
    if (config.googleAuth !== true) return false;
    const u = new URL(location.href);
    let root; try { root = new URL(target()); } catch (_) { return false; }
    if (u.origin !== root.origin || u.pathname !== root.pathname) return false;
    // OAuth PKCE uses the query; legacy password recovery uses the fragment and is handled separately.
    return u.searchParams.has("code") || u.searchParams.has("error") || u.searchParams.has("error_code");
  };
  async function finish() {
    const u = new URL(location.href);
    const code = u.searchParams.get("code");
    const failure = u.searchParams.has("error") || u.searchParams.has("error_code");
    for (const k of ["code","error","error_code","error_description"]) u.searchParams.delete(k);
    history.replaceState(null, "", u.pathname + u.search + u.hash);
    let client, received;
    try {
      let p; try { p = JSON.parse(sessionStorage.getItem(PENDING) || "null"); } catch (_) {}
      const redirectTo = target();
      const elapsed = Date.now() - Number(p?.started);
      if (!isEnabled() || !p || p.redirectTo !== redirectTo || !Number.isFinite(elapsed) ||
          elapsed < 0 || elapsed > MAX_AGE || location.pathname !== new URL(redirectTo).pathname ||
          failure || !code || code.length > 2048) throw new Error("google_callback");
      sessionStorage.removeItem(PENDING); // a callback is one-time, including after failure
      client = instance();
      const result = await client.auth.exchangeCodeForSession(code);
      received = result.data?.session;
      if (result.error || !received?.access_token || !received.refresh_token || !received.user?.id) throw new Error("google_exchange");
      const checked = await client.auth.getUser(received.access_token);
      const user = checked.data?.user;
      if (checked.error || !user?.email || !user.email_confirmed_at || user.id !== received.user.id ||
          user.email.toLowerCase() !== String(received.user.email || "").toLowerCase() ||
          !user.identities?.some(i => i.provider === "google")) throw new Error("google_identity");
      // Retain only the ordinary application credentials, never Google provider tokens.
      return { access_token: received.access_token, refresh_token: received.refresh_token,
        expires_at: received.expires_at, expires_in: received.expires_in, user: { id: user.id, email: user.email } };
    } catch (_) {
      // Close the newly issued test/login session only, never the existing application session.
      if (client && received) try { await client.auth.signOut({ scope: "local" }); } catch (_) {}
      throw new Error("google_failed");
    } finally { clear(); }
  }
  window.AdonaiGoogle = { isEnabled, start, callback, finish };
})();
