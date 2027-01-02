// Вопрос из Telegram (Оля 02.01.2027: «Сразу всем»). Входа человека тут нет, поэтому данные читает public.tg_ask: база сама находит, чей это вопрос (чат и номер сообщения),
// и отвечает с правами этого человека, теми же функциями, что и на сайте, в режиме «только чтение». Общим ключом данные не читаются: он лишь открывает дверь к tg_ask.
// Здесь только переходник: остальной код Помощника зовёт базу, как звал (rpc и from).
// deno-lint-ignore no-explicit-any
type Any = any;
type Res = { data: Any; error: Any; count?: number | null };
export function tgDb(call: (fn: string, p: unknown) => PromiseLike<{ data: Any; error: Any }>) {
  const go = async (fn: string, p: unknown): Promise<Res> => { const { data, error } = await call(fn, p); return error ? { data: null, error } : { data: data?.d ?? null, error: null, count: data?.n ?? null }; };
  return {
    rpc: (fn: string, args?: unknown) => go(fn, args || {}),
    from: (t: string) => {
      const q: Any = { t, s: "", w: [] }; let one = false;
      const o: Any = {
        select: (s: string, x?: { count?: string }) => { q.s = s; if (x?.count) q.n = true; return o; },
        or: (s: string) => { q.w.push(s.split(",").map((e) => { const m = /^(\w+)\.ilike\.(.*)$/s.exec(e); if (!m) throw new Error("bad filter"); return [m[1], "ilike", m[2].replaceAll("*", "%")]; })); return o; },
        order: (c: string, x?: { ascending?: boolean; nullsFirst?: boolean }) => { q.o = c; q.d = x?.ascending === false; q.nf = x?.nullsFirst ?? q.d; return o; },
        limit: (n: number) => { q.l = n; return o; },
        maybeSingle: () => { one = true; return o; },
        then: (f: Any, g: Any) => go("from", q).then((r) => one && !r.error ? { ...r, data: r.data?.[0] ?? null } : r).then(f, g),
      };
      for (const k of ["eq", "neq", "gte", "lte", "ilike"]) o[k] = (c: string, v: unknown) => { q.w.push([[c, k, String(v)]]); return o; };
      return o;
    },
  };
}
// Что-то записывает, ставит на экран сайта или открывает его окно: в Telegram этого нет. База и сама не даст записать.
export const TG_OFF = ["save_feedback", "home_charts", "add_chart", "update_chart", "remove_chart", "workday_fill", "staff_link_offer", "remember", "forget_note"];
export const TG_NOTE = `
This question came through the company's Telegram bot, and your answer goes there. It overrides what is said above about the site's screen:
- Plain text only: no **, no [[marks]], no buttons. Name the section of the site in words.
- Here you only answer questions. Charts on the home page, remarks, notes to remember, filling in «Мой день» and linking logins work only on the site, with Donai (the star button): say so in one line if asked. You send nothing to anyone.
- The bot gives you every message that is not an answer to a colleague. If this one is plainly meant for a colleague, or asks you to pass something on, say in one or two lines that nobody has received it, and how to send it: press «Ответить»/«Відповісти» on that person's message, or the command /write.
- You see neither pictures nor voice messages here.`;
export const tgText = (s: string) => s.replace(/\s*\[\[[a-z.]{2,24}\]\]/g, "").replace(/\*\*([^*\n]+)\*\*/g, "$1").trim();
