// Адонай — уведомления чата на телефон (Оля, 20.12.2026).
// Сайт вызывает эту функцию сразу после отправки сообщения. Функция проверяет, что сообщение только что
// отправил сам вызывающий, находит, кому сказать (общий чат — всем, группа и личка — участникам),
// и отправляет им web push. Ключи VAPID функция создаёт сама при первом запуске и хранит в Vault.
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const db = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const CORS = {
  "Access-Control-Allow-Origin": "https://lyolyaola.github.io",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const b64u = (a: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(a))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

let vapid: { public: string; private: string } | null = null;
async function keys() {
  if (vapid) return vapid;
  const { data } = await db.rpc("chat_vapid_get");
  if (data && data.public && data.private) return (vapid = data);
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  const pub = b64u(await crypto.subtle.exportKey("raw", kp.publicKey));
  await db.rpc("chat_vapid_set", { p_public: pub, p_private: jwk.d });
  const { data: again } = await db.rpc("chat_vapid_get");
  return (vapid = again);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  let body: { msg?: number; key?: boolean; author?: string } = {};
  try { body = (await req.json()) || {}; } catch { /* empty */ }
  // функция tg со служебным ключом говорит, кто автор: ответ из Telegram, своего входа на сайт у запроса нет
  const sk = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim(), own = sk !== "" && (req.headers.get("apikey") === sk || jwt === sk);
  const { data: who } = own ? { data: null } : await db.auth.getUser(jwt);
  const uid = own ? body.author : who && who.user && who.user.id;
  if (!uid) return json({ error: "no_access" }, 401);
  const k = await keys();
  if (!k) return json({ error: "no_keys" }, 500);
  if (body.key) return json({ key: k.public });
  const msg = Number(body.msg);
  if (!Number.isInteger(msg) || msg <= 0) return json({ error: "bad_msg" }, 400);
  const { data: t, error } = await db.rpc("chat_push_targets", { p_msg: msg, p_caller: uid });
  if (error || !t) return json({ sent: 0 });
  webpush.setVapidDetails("https://lyolyaola.github.io/adonai/", k.public, k.private);
  const basePayload = { title: t.title || "Адонай", body: t.body || "", room: t.room, tag: "chat-" + t.room };
  let sent = 0;
  await Promise.all((t.subs || []).map(async (s: { endpoint: string; keys: { p256dh: string; auth: string }; silent?: boolean }) => {
    try { await webpush.sendNotification({ endpoint:s.endpoint, keys:s.keys }, JSON.stringify({...basePayload, silent:s.silent === true}), { TTL: 86400, urgency: "high" }); sent++; }
    catch (e) { const c = (e as { statusCode?: number }).statusCode; if (c === 404 || c === 410) await db.rpc("chat_push_gone", { p_endpoint: s.endpoint }); }
  }));
  return json({ sent });
});
