// «Забыли пароль?» for the Адонай site.
// v5 (Dec 20, Оля: «Да, делай»): every active user gets the reset email at once, no approval by the owner.
//   The email comes from the company mailbox (Supabase SMTP); its link opens the site's «Новый пароль» form.
//   The answer is always the same, so nobody learns which addresses exist.
//   Users who are rejected or disabled get no email. Limits: 3 a hour per address, 30 per 10 minutes for all.
// status / set: the old way (approval by the owner). Kept only so an old open page gets a clear answer; no new
//   request waits for approval any more.
import { createClient } from "npm:@supabase/supabase-js@2";

const SITE = "https://lyolyaola.github.io/adonai/";
const ORIGINS = ["https://lyolyaola.github.io"];
const PER_ADDRESS_HOUR = 3, ALL_TEN_MIN = 30;
const PENDING_MS = 72 * 3600e3, APPROVED_MS = 72 * 3600e3;

const cors = (req: Request) => {
  const o = req.headers.get("origin") || "";
  return {
    "Access-Control-Allow-Origin": ORIGINS.includes(o) ? o : ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
};
const reply = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });

const url = Deno.env.get("SUPABASE_URL")!;
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
const db = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha = async (s: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
const randomToken = () => hex(crypto.getRandomValues(new Uint8Array(24)).buffer);
const likeSafe = (s: string) => s.replace(/[\\%_]/g, (c) => "\\" + c);
const isUuid = (s: unknown) => typeof s === "string" && /^[0-9a-f-]{36}$/i.test(s);
const pwOk = (p: unknown) => typeof p === "string" && p.length >= 6 && p.length <= 72
  && /\p{L}/u.test(p) && /\d/.test(p);

async function audit(row: Record<string, unknown>) {
  await db.from("audit_log").insert({ section: "login", tbl: "password_reset_requests", ...row });
}

async function find(key: unknown, token: unknown) {
  if (!isUuid(key) || typeof token !== "string" || token.length < 20) return null;
  const { data } = await db.from("password_reset_requests").select("*").eq("key", key).maybeSingle();
  if (!data || !data.token_hash || data.token_hash !== await sha(token)) return null;
  return data;
}
const stateOf = (r: { status: string; created_at: string; decided_at: string | null }) => {
  const now = Date.now();
  if (r.status === "pending" && now - Date.parse(r.created_at) > PENDING_MS) return "expired";
  if (r.status === "approved" && now - Date.parse(r.decided_at || r.created_at) > APPROVED_MS) return "expired";
  return r.status;
};

async function request(req: Request, body: Record<string, unknown>) {
  const email = String(body.email || "").trim().toLowerCase().slice(0, 200);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply(req, { error: "bad_email" }, 400);
  const device = String(body.device || "").slice(0, 200);
  const key = crypto.randomUUID();
  const same = reply(req, { ok: true, key, token: randomToken() });

  const hourAgo = new Date(Date.now() - 3600e3).toISOString();
  const tenAgo = new Date(Date.now() - 600e3).toISOString();
  const mine = await db.from("password_reset_requests").select("id", { count: "exact", head: true }).eq("email", email).gte("created_at", hourAgo);
  if ((mine.count ?? 0) >= PER_ADDRESS_HOUR) return same;
  const all = await db.from("password_reset_requests").select("id", { count: "exact", head: true }).gte("created_at", tenAgo);
  if ((all.count ?? 0) >= ALL_TEN_MIN) return same;

  const { data: users } = await db.from("app_users").select("user_id, full_name, role, status").ilike("email", likeSafe(email)).limit(1);
  const u = users && users[0];
  const name = u ? (String(u.full_name || "").trim() || email) : null;
  if (!u || (u.status !== "active" && u.status !== "pending")) {
    await db.from("password_reset_requests").insert({ key, email, user_id: u ? u.user_id : null, user_name: name, status: "unknown", device });
    return same;
  }
  const sent = await fetch(`${url}/auth/v1/recover?redirect_to=${encodeURIComponent(SITE)}`, {
    method: "POST", headers: { apikey: anon, "Content-Type": "application/json" }, body: JSON.stringify({ email }),
  }).then((r) => r.status).catch(() => 0);
  await db.from("password_reset_requests").insert({ key, email, user_id: u.user_id, user_name: name, status: "mailed", device });
  await audit({ user_id: u.user_id, user_name: name, action: "reset_mailed", new_data: { full_name: name, email, mail_status: sent } });
  return same;
}

async function status(req: Request, body: Record<string, unknown>) {
  const r = await find(body.key, body.token);
  return reply(req, { status: r ? stateOf(r) : "expired" });
}

async function setPassword(req: Request, body: Record<string, unknown>) {
  const r = await find(body.key, body.token);
  if (!r || stateOf(r) !== "approved" || !r.user_id) return reply(req, { error: "not_allowed" }, 403);
  if (!pwOk(body.password)) return reply(req, { error: "weak_password" }, 400);
  const { data: claimed } = await db.from("password_reset_requests").update({ status: "done", done_at: new Date().toISOString() })
    .eq("id", r.id).eq("status", "approved").select("id");
  if (!claimed || !claimed.length) return reply(req, { error: "not_allowed" }, 403);
  const { error } = await db.auth.admin.updateUserById(r.user_id, { password: String(body.password) });
  if (error) {
    await db.from("password_reset_requests").update({ status: "approved", done_at: null }).eq("id", r.id);
    const weak = /weak|pwned|leaked|password/i.test(error.message || "");
    return reply(req, { error: weak ? "weak_password" : "failed" }, 400);
  }
  await audit({ user_id: r.user_id, user_name: r.user_name, row_id: String(r.id), action: "reset_done", new_data: { full_name: r.user_name, email: r.email } });
  return reply(req, { ok: true, email: r.email });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors(req) });
  if (req.method !== "POST") return reply(req, { error: "method" }, 405);
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch (_) { return reply(req, { error: "bad_request" }, 400); }
  try {
    if (body.action === "request") return await request(req, body);
    if (body.action === "status") return await status(req, body);
    if (body.action === "set") return await setPassword(req, body);
    return reply(req, { error: "bad_action" }, 400);
  } catch (_) {
    return reply(req, { error: "failed" }, 500);
  }
});
