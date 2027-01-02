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
    // зовём, когда вопрос закончен (и при ошибке: что успели спросить, то и оплачено). Отдаёт цену; null — неизвестна или база не ответила за четыре секунды
    save(): Promise<Price | null> {
      const list = calls; calls = [];
      const url = Deno.env.get("SUPABASE_URL"), key = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
      if (!list.length || !url || !key) return Promise.resolve(null);
      const rpc = async (fn: string, p: unknown) => {
        const r = await fetch(`${url}/rest/v1/rpc/${fn}`, { method: "POST", signal: AbortSignal.timeout(8000), headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify({ p }) });
        if (!r.ok) { await r.body?.cancel(); throw new Error(fn + " " + r.status); } return await r.json();
      };
      const oops = (e: unknown) => { console.error("ai cost", (e as Error)?.name, String((e as Error)?.message || "").slice(0, 40)); return null; };
      let got: Price | null = null;
      const job = (async () => {
        const a = await rpc("ai_cost_put", { src, ...who, calls: list });
        if (typeof a?.usd !== "number") return null;
        got = { usd: a.usd, uah: typeof a.uah === "number" ? a.uah : null };
        // первый вопрос дня приносит курс НБУ; не вышло — остаётся последний известный
        if (a.ask) try { const rate = await nbu(String(a.ask)), v = await rpc("ai_cost_rate", { day: a.ask, rate, ids: a.ids }); if (typeof v === "number") got = { usd: a.usd, uah: v }; } catch (e) { oops(e); }
        return got;
      })().catch(oops);
      const rt = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
      try { rt?.waitUntil?.(job); } catch { /* допишется сама */ }
      let t = 0; return Promise.race([job, new Promise<Price | null>((ok) => { t = setTimeout(() => ok(got), 4000) as unknown as number; })]).finally(() => clearTimeout(t));
    },
  };
}
export type Price = { usd: number; uah: number | null };
// Официальный курс НБУ на день, открытый сайт без ключа. Уходит только дата
async function nbu(day: string): Promise<number> {
  const r = await fetch(`${Deno.env.get("NBU_URL") || "https://bank.gov.ua"}/NBUStatService/v1/statdirectory/exchangenew?valcode=USD&date=${day.replaceAll("-", "")}&json`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(3000) });
  if (!r.ok) { await r.body?.cancel(); throw new Error("nbu " + r.status); }
  const x = ((await r.json()) as { cc?: string; rate?: number; exchangedate?: string }[]).find((y) => y?.cc === "USD"), d = /^(\d\d)\.(\d\d)\.(\d{4})$/.exec(String(x?.exchangedate || ""));
  if (!x || !(Number(x.rate) > 0) || !d || `${d[3]}-${d[2]}-${d[1]}` > day) throw new Error("nbu empty");   // курс на завтра публикуют с вечера, он не сегодняшний
  return Number(x.rate);
}
// Мелкая строчка под ответом там, где сайт хранит просто текст: Telegram, чат сотрудников, замечания. Курса нет — доллары
export const priceLine = (p: Price | null, lang: string) => p === null ? "" : `\n\n${lang === "uk" ? "Ціна" : lang === "en" ? "Price" : "Цена"}: ${
  (p.uah === null ? p.usd > 0 && p.usd < 0.001 ? "<$0.001" : "$" + p.usd.toFixed(3) : (p.uah > 0 && p.uah < 0.01 ? "<0.01" : p.uah.toFixed(2)) + " ₴").replace(".", lang === "en" ? "." : ",")}`;
export const noPrice = (s: string) => s.replace(/\n\n(?:Цена|Ціна|Price): <?(?:\$\d+[.,]\d+|\d+[.,]\d\d ₴)$/, "");   // в следующий вопрос модели цена не идёт
