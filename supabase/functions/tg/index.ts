// Адонай — сообщения сотрудникам в Telegram. Ключ бота — секрет TELEGRAM_BOT_TOKEN: его вписывает владелец в настройках Supabase, в коде, базе, ответах и журнале его нет.
import { bot, files, handle } from "./handler.js";
const env = (k: string) => (Deno.env.get(k) || "").trim();
const ORIGINS = ["https://lyolyaola.github.io"];
const call = async (fn: string, args: unknown, apikey: string, auth: string) => {
  const r = await fetch(`${env("SUPABASE_URL")}/rest/v1/rpc/${fn}`, { method: "POST", headers: { "Content-Type": "application/json", apikey, Authorization: "Bearer " + auth }, body: JSON.stringify(args) });
  if (!r.ok) throw new Error(`rpc ${fn} ${r.status}`);
  const t = await r.text(); return t ? JSON.parse(t) : null;
};
const srv = (p_do: string, p: unknown) => call("tg_srv", { p_do, p }, env("SUPABASE_SERVICE_ROLE_KEY"), env("SUPABASE_SERVICE_ROLE_KEY"));
const asUser = (jwt: string, fn: string, args: unknown) => call(fn, args, env("SUPABASE_ANON_KEY"), jwt).catch(() => null);
// ответ из Telegram встал в чат: тем, у кого включены уведомления сайта, они приходят как обычно
const push = (msg: number, author: string) => fetch(`${env("SUPABASE_URL")}/functions/v1/chat-push`, { method: "POST", headers: { "Content-Type": "application/json", apikey: env("SUPABASE_SERVICE_ROLE_KEY") }, body: JSON.stringify({ msg, author }), signal: AbortSignal.timeout(8000) });
// закрытое хранилище чата; путь выдала база, вложенных переходов в нём нет
const box = (path: string, init: RequestInit) => fetch(`${env("SUPABASE_URL")}/storage/v1/object/chat-files/${path}`, { ...init, headers: { ...(init.headers || {}), apikey: env("SUPABASE_SERVICE_ROLE_KEY"), Authorization: "Bearer " + env("SUPABASE_SERVICE_ROLE_KEY") }, signal: AbortSignal.timeout(25000) });
const store = async (path: string, body: Uint8Array, type: string) => (await box(path, { method: "POST", headers: { "Content-Type": type }, body })).ok;
const drop = async (path: string) => { await box(path, { method: "DELETE" }); };
// вопрос Помощнику: функция ai сама берёт текст и человека из базы по номеру сообщения
const ask = async (chat: number, mid: number) => { const r = await fetch(`${env("SUPABASE_URL")}/functions/v1/ai`, { method: "POST", headers: { "Content-Type": "application/json", apikey: env("SUPABASE_SERVICE_ROLE_KEY") }, body: JSON.stringify({ mode: "tg", chat, mid }), signal: AbortSignal.timeout(130000) }); return await r.json().catch(() => null); };
// deno-lint-ignore no-explicit-any
const later = (w: Promise<unknown>) => { const e = (globalThis as any).EdgeRuntime; if (e && e.waitUntil) e.waitUntil(w); };
Deno.serve(async (req) => {
  const o = req.headers.get("origin") || "", cors = { "Access-Control-Allow-Origin": ORIGINS.includes(o) ? o : ORIGINS[0], "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin" };
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  let a: [number, unknown];
  try {
    const token = env("TELEGRAM_BOT_TOKEN");
    a = await handle({ method: req.method, hook: req.headers.get("x-telegram-bot-api-secret-token"), key: req.headers.get("x-adonai-digest"), jwt: (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, ""), body: await req.json().catch(() => null) },
      { srv, asUser, push, store, drop, ask, later, file: token ? files(token, bot(token)) : null, tg: token ? bot(token) : null, self: `${env("SUPABASE_URL")}/functions/v1/tg` }) as [number, unknown];
  } catch (_) { a = [500, { error: "failed" }]; }
  return new Response(JSON.stringify(a[1]), { status: a[0], headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
});
