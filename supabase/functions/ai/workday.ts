// Адонай: помощник для «Итога рабочего дня» (28.12.2026, Оля: «научи его, чтобы он помогал пользователям… сдавать итоги дня»;
// «пускай подготовленное вставляет в эти ячейки, но не отправляет. И напишет, что можно использовать этот текст»).
// workday_facts читает день самого человека его же входом (public.workday_facts, чужого человека в параметрах нет).
// workday_fill ничего не пишет в базу: текст уходит в браузер, в поля формы «Мой день». Сдаёт человек сам кнопкой формы.
type Row = Record<string, unknown>;
const FIELDS = ["done", "next", "help"] as const;
type Field = typeof FIELDS[number];
const MAX: Record<Field, number> = { done: 1500, next: 700, help: 700 };
export type DayForm = { day: string; saved: boolean } & Record<Field, { text: string; own: boolean }>;
export type DayCtx = { db: { rpc: (fn: string, args?: Row) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }> }; today: string; form?: DayForm | null; workday?: Record<string, string> };

const isDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const back = (d: string, n: number) => new Date(Date.parse(d) - n * 86400000).toISOString().slice(0, 10);
const tidy = (v: unknown, f: Field) => {
  const t = String(v ?? "").replace(/\r/g, "").replace(/[\u0000-\u0009\u000b-\u001f]/g, " ").trim();
  return (f === "done" ? t : t.replace(/\s*\n+\s*/g, "; ")).slice(0, MAX[f]);
};

// Что прислал браузер об открытой форме. Только подсказка модели: правило «написанное человеком не затирать» держит сам сайт.
export function dayForm(v: unknown): DayForm | null {
  const o = v as Row | null;
  if (!o || typeof o !== "object" || !isDate(o.day)) return null;
  const f = (k: Field) => { const x = o[k] as Row | null; return { text: String(x?.text ?? "").slice(0, 2000), own: x?.own === true }; };
  return { day: o.day, saved: o.saved === true, done: f("done"), next: f("next"), help: f("help") };
}

// День: названный, иначе открытый в форме, иначе сегодня. Сдать можно за сегодня и 7 дней назад.
function pickDay(c: DayCtx, v: unknown): string | { error: string } {
  const d = isDate(v) ? v : c.form?.day || c.today;
  if (d > c.today) return { error: `the day ${d} has not come yet; today is ${c.today}` };
  if (d < back(c.today, 7)) return { error: `a wrap-up can be written only for today and the 7 days before it (today is ${c.today})` };
  return d;
}

const day = { type: "string", description: "YYYY-MM-DD. Leave out: the day open in their form, otherwise today. Give it only when the person names another day" };
export const WORKDAY_TOOLS: { tool: { name: string; description: string; input_schema: { type: "object"; properties: Row; required?: string[] } }; run: (c: DayCtx, i: Row) => Promise<unknown> }[] = [
  {
    tool: {
      name: "workday_facts",
      description: "What THIS person did on one day, for their own daily wrap-up («итог дня»): done_on_site (what they changed on the site, n = how many records), cash_entered (cash orders they entered, by desk, in/out), docs_1c (documents made under their 1C login, by kind), tasks_done, tasks_open (due by the next day), shifts, site.viewed (sections they only looked at, minutes), planned_before (what they planned in the previous wrap-up), saved (already submitted text), form (what stands in the open form now; own: true = the person wrote it). Only the person who asks: there is no way to read anyone else's day.",
      input_schema: { type: "object", properties: { day } },
    },
    run: async (c, i) => {
      const d = pickDay(c, i.day); if (typeof d !== "string") return d;
      const { data, error } = await c.db.rpc("workday_facts", { p: { day: d } });
      if (error) throw new Error(/not_allowed|42501/.test(error.message + (error.code || "")) ? "no access" : error.message);
      const f = c.form && c.form.day === d ? c.form : null;
      return { ...(data as Row), form: f ? { done: f.done, next: f.next, help: f.help } : "not open for this day" };
    },
  },
  {
    tool: {
      name: "workday_fill",
      description: "Put prepared text into the fields of this person's own form «Итог рабочего дня». Nothing is submitted: the person checks it and presses the button. done = what was done, next = what carries over to tomorrow, help = help needed or a question to the manager. Leave out a field you have nothing for. A field the person wrote themselves is not overwritten: your version appears under it with buttons.",
      input_schema: { type: "object", properties: { day, done: { type: "string", description: "Up to 4 short lines, each on its own line" }, next: { type: "string", description: "One line" }, help: { type: "string", description: "One line" } } },
    },
    run: async (c, i) => {
      const d = pickDay(c, i.day); if (typeof d !== "string") return d;
      const t: Record<string, string> = {}, put: string[] = [], beside: string[] = [];
      const f = c.form && c.form.day === d ? c.form : null;
      for (const k of FIELDS) {
        if (typeof i[k] !== "string") continue;
        const x = tidy(i[k], k); if (!x) continue;
        t[k] = x; (f && f[k].own && f[k].text.trim() !== x ? beside : put).push(k);
      }
      if (!Object.keys(t).length) return { error: "nothing to put: give at least one field with text" };
      // несколько вызовов в одном ответе складываются, если день один
      c.workday = { ...(c.workday?.day === d ? c.workday : {}), day: d, ...t };
      return { ok: true, day: d, is_today: d === c.today, submitted: false, form_open: !!f, in_fields: put, beside_their_own_text: beside };
    },
  },
];

export const WORKDAY_PROMPT = `
Daily wrap-up («итог дня», «итог рабочего дня», «отчёт за день», «сдать день», «підсумок дня»): the form Мой кабинет → Мой день [[cabinet.myday]], three fields: done, next, help
- When the person asks to help with it, write it or fill it in: call workday_facts, then workday_fill with what was found, then answer. Don't ask for permission first: nothing is submitted.
- Write as the person would, in the first person, in the language they write to you. Never guess whether it is a man or a woman: no «сделал(а)», use forms without gender («Внесено 62 ордера в кассу Кременчук», «Готово:», «Внесено 62 ордери») unless their own words show it («звонила»).
- done: 1 to 4 short numbered lines, the main work first, similar things joined, figures exactly as in the facts. Say it in plain work words, not in table names.
- Only what the facts or the person's own words say. Never add a call, a meeting, a result or a reason that is not there. site.viewed is only looking, not work done: if there is nothing else, write «Просмотр: касса, банк» and say that this is all the site shows. Don't write minutes on the site unless they ask.
- next: only what the person said, or titles of tasks_open. help: only what the person said. Otherwise leave the field out.
- If found is false and there are no shifts or views: say honestly that the site shows nothing done by them that day, don't fill anything, and ask what they did. Then write it from their words.
- Then answer in 2 to 4 short lines: name the date first («Итог за 28.12.2026»), say that the text is in the fields and can be used, and that they check it and press «Сдать итог дня» themselves. If form_open is false, say the text is ready and will be in the fields when they open «Мой день» with the button below. End with one short question about what the site can't see: calls, meetings, what carries over to tomorrow, whether help is needed; if planned_before is not visible in the facts, ask about that. Don't copy the whole text into the chat.
- Call the fields as on the screen: «Что главное сделано», «Что осталось / на завтра», «Нужна ли помощь». If saved is in the facts, the day is already submitted and the button there reads «Обновить итог дня»: name that button.
- If the day is not today, say that first: «Открыт итог за 27.12.2026, это не сегодня».
- When they answer, call workday_fill again with the full new text of every field that changes: keep what was there and add their words.
- beside_their_own_text: say that their own text stays, and your version is under the field with «Заменить» and «Добавить». Never say it was replaced.
- If linked is false, their account has no «Мой день» yet: write the text in the chat and say that the manager links their card in «Пользователи».
- You never submit it and never say that it is submitted. You see only the day of the person who is asking. If they ask about somebody else's day, say so; managers have «Фотография дня» [[workday]].`;
