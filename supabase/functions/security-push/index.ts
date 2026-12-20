// Адонай — тревоги раздела «Безопасность» на телефон владельца (Оля, 20.12.2026).
// Вызывает только сама база (расписание adonai-sec-tick) со своим ключом из Vault; ключ сверяет база (security_push_take).
// Отправляет web push на те же телефоны, где владелец включил уведомления в чате. Ключи VAPID общие с чатом.
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const key = req.headers.get("x-adonai-sec") || "";
  if (!/^[a-f0-9]{64}$/.test(key)) return json({ error: "no_access" }, 401);
  const { data: t, error } = await db.rpc("security_push_take", { p_key: key });
  if (error || !t) return json({ error: "no_access" }, 401);
  const { data: k } = await db.rpc("chat_vapid_get");
  const alerts = (t.alerts || []) as { id: number; title: string; body: string; level: string }[];
  const subs = (t.subs || []) as { endpoint: string; keys: { p256dh: string; auth: string } }[];
  if (!alerts.length || !subs.length || !k || !k.public || !k.private) return json({ sent: 0, alerts: alerts.length, subs: subs.length });
  webpush.setVapidDetails("https://lyolyaola.github.io/adonai/", k.public, k.private);
  const one = alerts.length === 1;
  const payload = JSON.stringify({
    title: (one ? alerts[0].title : "Безопасность: " + alerts.length + " тревоги"),
    body: one ? (alerts[0].body || "").slice(0, 180) : alerts.map((a) => a.title).join("; ").slice(0, 180),
    url: "#/security", tag: "security",
  });
  let sent = 0;
  await Promise.all(subs.map(async (s) => {
    try { await webpush.sendNotification(s, payload, { TTL: 86400, urgency: "high" }); sent++; }
    catch (e) { const c = (e as { statusCode?: number }).statusCode; if (c === 404 || c === 410) await db.rpc("chat_push_gone", { p_endpoint: s.endpoint }); }
  }));
  return json({ sent });
});
