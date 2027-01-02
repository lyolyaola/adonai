// Расход на ИИ (Оля 02.01.2027: «Да, сделай»): сколько токенов посчитал сам Anthropic. Цену ставит база (public.ai_cost_add).
// Ни вопроса, ни ответа, ни человека не отправляем. Не записалось — человек всё равно получает свой ответ.
type Use = { input_tokens?: number | null; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null; output_tokens?: number | null };
type Msg = { model?: string; usage?: Use | null };
export type Src = "site" | "chat" | "tg" | "photo" | "fb" | "fleet";
export function meter(src: Src) {
  let calls: Record<string, unknown>[] = [];
  return {
    add<T extends Msg>(msg: T): T {
      const u = msg?.usage;
      if (u) calls.push({ m: msg.model || "", in: u.input_tokens || 0, cw: u.cache_creation_input_tokens || 0, cr: u.cache_read_input_tokens || 0, out: u.output_tokens || 0 });
      return msg;
    },
    // зовём один раз, когда вопрос закончен (и при ошибке: что успели спросить, то и оплачено)
    save(): Promise<void> {
      const list = calls; calls = [];
      const url = Deno.env.get("SUPABASE_URL"), key = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
      if (!list.length || !url || !key) return Promise.resolve();
      const job = fetch(`${url}/rest/v1/rpc/ai_cost_add`, { method: "POST", signal: AbortSignal.timeout(8000),
        headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify({ p: { src, calls: list } }) })
        .then(async (r) => { await r.body?.cancel(); if (!r.ok) console.error("ai cost", r.status); }, (e) => console.error("ai cost", (e as Error)?.name));
      // ответ не ждёт записи
      const rt = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
      try { rt?.waitUntil?.(job); } catch { /* допишется сама */ }
      return job;
    },
  };
}
