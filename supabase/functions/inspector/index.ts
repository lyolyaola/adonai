// Адонай — счётчики для внешнего проверяющего (QA-ROLE-001). Один адрес, один ответ: GET без параметров, ключ в заголовке x-adonai-inspector.
// Ничего из запроса, кроме ключа, в базу не уходит: ни пути, ни тела, ни условий. Ключ сверяет база (public.inspector_report), там же срок и лимит.
// Библиотек нет намеренно. verify_jwt = false: вход сайта здесь не используется и не подходит. Для браузера ответа нет (без CORS).
const BASE = Deno.env.get("SUPABASE_URL")!, SRV = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
const STATUS: Record<string, number> = { no_access: 401, too_many: 429, unavailable: 503 };

Deno.serve(async (req) => {
  const url = new URL(req.url);
  if (!/^(\/functions\/v1)?\/inspector$/.test(url.pathname)) return json({ error: "not_found" }, 404);
  if (req.method !== "GET") return json({ error: "method" }, 405);
  if (url.search) return json({ error: "no_params" }, 400);
  const key = req.headers.get("x-adonai-inspector") || "";
  if (!/^[a-f0-9]{64}$/.test(key)) return json({ error: "no_access" }, 401);
  try {
    const r = await fetch(`${BASE}/rest/v1/rpc/inspector_report`, {
      method: "POST", headers: { apikey: SRV, Authorization: `Bearer ${SRV}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_key: key }), signal: AbortSignal.timeout(28_000),
    });
    const d = r.ok ? await r.json() : null;
    if (d && d.report) return json(d.report);
    const e = d && STATUS[d.error] ? d.error : "unavailable"; // текст ошибки базы наружу не уходит
    return json({ error: e }, STATUS[e]);
  } catch { return json({ error: "unavailable" }, 503); }
});
