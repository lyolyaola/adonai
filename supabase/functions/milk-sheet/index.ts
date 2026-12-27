// Адонай — приём Google-таблицы «Молоко» (MILK-SYNC-001). Сюда раз в час пишет скрипт из Google-аккаунта владельца (assets/milk-sheet.js).
// Функция ничего не читает из Google и ничего не отдаёт, кроме ответа «принято / какие листы прислать».
// Ключ проверяет база (хранится только отпечаток). Разрешённый файл, листы и столбцы тоже проверяет база. verify_jwt выключен: вместо него ключ.
import { createClient } from "npm:@supabase/supabase-js@2";

export const LIMIT = 8_000_000; // байт: весь лист «Молоко» — около 2 МБ
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
type Push = (key: string, body: Record<string, unknown>) => Promise<{ data: { ok?: boolean; error?: string } | null; error: unknown }>;

export async function handle(req: Request, push: Push): Promise<Response> {
  if (req.method !== "POST") return json({ ok: false, error: "method" }, 405);
  const key = req.headers.get("x-milk-key") || "";
  if (!/^[a-f0-9]{48}$/.test(key)) return json({ ok: false, error: "bad_key" }, 401);
  if (Number(req.headers.get("content-length") || 0) > LIMIT) return json({ ok: false, error: "too_big" }, 413);
  const raw = await req.text();
  if (raw.length > LIMIT) return json({ ok: false, error: "too_big" }, 413);
  let body: Record<string, unknown>;
  try { body = JSON.parse(raw); } catch { return json({ ok: false, error: "bad_json" }, 400); }
  if (!body || typeof body !== "object" || !["check", "load", "fail"].includes(String(body.mode))) return json({ ok: false, error: "bad_mode" }, 400);
  if (body.mode === "check" && !Array.isArray(body.tabs)) return json({ ok: false, error: "bad_json" }, 400);
  if (body.mode === "load" && !(Array.isArray(body.data) && Array.isArray(body.cols) && Number.isInteger(body.gid) && Number.isInteger(body.rows))) return json({ ok: false, error: "bad_json" }, 400);
  const { data, error } = await push(key, body);
  if (error || !data) { console.error("milk-sheet: база не приняла"); return json({ ok: false, error: "db" }, 502); } // подробности — в журнале базы
  return json(data, data.error === "bad_key" ? 401 : data.error === "off" ? 409 : 200);
}

if (typeof Deno !== "undefined") {
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  Deno.serve((req) => handle(req, async (key, body) => await db.rpc("milk_sheet_push", { p_key: key, p: body })));
}
