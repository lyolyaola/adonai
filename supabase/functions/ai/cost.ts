// Расход на ИИ (Оля 02.01.2027: «сколько стоит каждое сообщение», «Пускай видят все»): сколько токенов посчитал сам Anthropic. Цену ставит база (public.ai_cost_add).
// Ни вопроса, ни ответа не отправляем, только чей это был вопрос и откуда. Не записалось — человек всё равно получает свой ответ, просто без цены.
type Use = { input_tokens?: number | null; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null; output_tokens?: number | null };
type Msg = { model?: string; usage?: Use | null };
export type Src = "site" | "chat" | "tg" | "photo" | "fb" | "fleet";
export type Who = { who: string } | { chat: number; mid: number };
export function meter(src: Src, who: Who) {
  let calls: Record<string, unknown>[] = [];
  return {
    add<T extends Msg>(msg: T): T {
      const u = msg?.usage;
      if (u) calls.push({ m: msg.model || "", in: u.input_tokens || 0, cw: u.cache_creation_input_tokens || 0, cr: u.cache_read_input_tokens || 0, out: u.output_tokens || 0 });
      return msg;
    },
    // зовём, когда вопрос закончен (и при ошибке: что успели спросить, то и оплачено). Отдаёт цену в долларах; null — неизвестна или база не ответила за три секунды
    save(): Promise<number | null> {
      const list = calls; calls = [];
      const url = Deno.env.get("SUPABASE_URL"), key = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
      if (!list.length || !url || !key) return Promise.resolve(null);
      const job = fetch(`${url}/rest/v1/rpc/ai_cost_add`, { method: "POST", signal: AbortSignal.timeout(8000),
        headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify({ p: { src, ...who, calls: list } }) })
        .then(async (r) => { if (!r.ok) { await r.body?.cancel(); throw new Error("http " + r.status); } const v = Number((await r.json()) ?? NaN); return Number.isFinite(v) ? v : null; })
        .catch((e) => { console.error("ai cost", (e as Error)?.name, String((e as Error)?.message || "").slice(0, 40)); return null; });
      const rt = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
      try { rt?.waitUntil?.(job); } catch { /* допишется сама */ }
      let t = 0; return Promise.race([job, new Promise<null>((ok) => { t = setTimeout(() => ok(null), 3000) as unknown as number; })]).finally(() => clearTimeout(t));
    },
  };
}
// Мелкая строчка под ответом там, где сайт хранит просто текст: Telegram, чат сотрудников, замечания
export const priceLine = (usd: number | null, lang: string) => usd === null ? "" : `\n\n${lang === "uk" ? "Ціна" : lang === "en" ? "Price" : "Цена"}: ${usd > 0 && usd < 0.001 ? "<$0.001" : "$" + usd.toFixed(3)}`.replace(".", lang === "en" ? "." : ",");
export const noPrice = (s: string) => s.replace(/\n\n(?:Цена|Ціна|Price): <?\$\d+[.,]\d+$/, "");   // в следующий вопрос модели цена не идёт
