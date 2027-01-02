// Адонай — акт сверки контрагенту с почты фирмы. Вызывает страница сайта входом владельца; право проверяет база (cp_act_doc, cp_act_take).
// Пароль приложения почты — тот же секрет, что у отправителя писем (DIGEST_SMTP_PASS): в коде, базе, ответах и журнале его нет.
import { handle } from "./handler.js";
const env = (k: string) => Deno.env.get(k) || "";
const ORIGINS = ["https://lyolyaola.github.io"];
const call = async (fn: string, args: unknown, apikey: string, auth: string) => {
  const r = await fetch(`${env("SUPABASE_URL")}/rest/v1/rpc/${fn}`, { method: "POST", headers: { "Content-Type": "application/json", apikey, Authorization: "Bearer " + auth }, body: JSON.stringify(args) });
  const t = await r.text(); if (!r.ok) { let m = ""; try { m = JSON.parse(t).message; } catch (_) { /* не JSON */ } throw new Error(/^(bad_email|bad_text|no_act|act_changed|not_allowed)$/.test(m) ? m : `rpc ${r.status}`); }
  return t ? JSON.parse(t) : null;
};
const rpc = (fn: string, args: unknown) => call(fn, args, env("SUPABASE_SERVICE_ROLE_KEY"), env("SUPABASE_SERVICE_ROLE_KEY"));
const asUser = (jwt: string, fn: string, args: unknown) => call(fn, args, env("SUPABASE_ANON_KEY"), jwt);
const mail = env("DIGEST_SMTP_HOST") ? { host: env("DIGEST_SMTP_HOST"), port: Number(env("DIGEST_SMTP_PORT") || 465) } : {};
Deno.serve(async (req) => {
  const o = req.headers.get("origin") || "", cors = { "Access-Control-Allow-Origin": ORIGINS.includes(o) ? o : ORIGINS[0], "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin" };
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  let a: [number, unknown];
  try { a = await handle({ method: req.method, jwt: (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, ""), body: await req.json().catch(() => null) }, { rpc, asUser, pass: env("DIGEST_SMTP_PASS"), mail, site: ORIGINS[0] + "/adonai/" }) as [number, unknown]; }
  catch (_) { a = [500, { error: "failed" }]; }
  return new Response(JSON.stringify(a[1]), { status: a[0], headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
});
