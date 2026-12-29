// Адонай: помощник для «Итога рабочего дня» и логического анализа работы команды (Donai).
// 1) Личный режим (для каждого сотрудника): workday_facts (свои дела + профиль должности + GPS-точки + внесайтовые часы)
//    и workday_fill (вставляет текст и внесайтовые пункты в форму «Мой день», ничего не отправляя).
// 2) Режим руководителя (только владелец / руководитель / доступ «Зарплата», только в личном чате Donai):
//    workday_team_analysis — строит логическую цепочку: Профиль должности → Смена и GPS → Сайт и 1С → Вне сайта и отчёт → Вывод.
type Row = Record<string, unknown>;
const FIELDS = ["done", "next", "help"] as const;
type Field = typeof FIELDS[number];
const OFFSITE_CATS = ["calls", "meetings", "trips", "other_apps", "field_work", "paperwork"] as const;
const MAX: Record<Field, number> = { done: 1500, next: 700, help: 700 };
export type OffsiteItem = { cat: string; mins: number; note: string };
export type DayForm = { day: string; saved: boolean } & Record<Field, { text: string; own: boolean }>;
export type DayCtx = {
  db: { rpc: (fn: string, args?: Row) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }> };
  today: string;
  form?: DayForm | null;
  workday?: Record<string, unknown>;
};

const isDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const back = (d: string, n: number) => new Date(Date.parse(d) - n * 86400000).toISOString().slice(0, 10);
const tidy = (v: unknown, f: Field) => {
  const t = String(v ?? "").replace(/\r/g, "").replace(/[\u0000-\u0009\u000b-\u001f]/g, " ").trim();
  return (f === "done" ? t : t.replace(/\s*\n+\s*/g, "; ")).slice(0, MAX[f]);
};
const cleanOffsite = (raw: unknown): OffsiteItem[] => {
  if (!Array.isArray(raw)) return [];
  const out: OffsiteItem[] = [];
  for (const x of raw.slice(0, 10)) {
    if (!x || typeof x !== "object") continue;
    const o = x as Row;
    const cat = String(o.cat || "").trim();
    if (!(OFFSITE_CATS as readonly string[]).includes(cat)) continue;
    const mins = Math.round(Number(o.mins));
    if (!Number.isFinite(mins) || mins < 5) continue;
    const note = String(o.note ?? "").replace(/[\r\n\u0000-\u001f]/g, " ").trim().slice(0, 180);
    out.push({ cat, mins: Math.min(720, mins), note });
  }
  return out;
};
const fmtHM = (ts: unknown) => {
  if (!ts) return null;
  try {
    return new Intl.DateTimeFormat("uk-UA", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Kyiv" }).format(new Date(String(ts)));
  } catch { return null; }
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
      description: "What THIS person did on one day, for their own daily wrap-up («итог дня»): profile (their role purpose, duties, work_mode, expected offsite_cats, route_plan, track_gps), gps_points (their own shift start/check-ins/pings/end), done_on_site (what they changed on the site), cash_entered, docs_1c, tasks_done, tasks_open, shifts, site (minutes & viewed sections), planned_before, saved, offsite_saved, form (what stands in the open form now). Only the person who asks.",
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
      description: "Put prepared text (and optional offsite_items) into the fields of this person's own form «Итог рабочего дня». Nothing is submitted: the person checks it and presses the button. done = what was done, next = what carries over to tomorrow, help = help needed or a question to the manager, offsite_items = work outside site & 1C ({cat: calls|meetings|trips|other_apps|field_work|paperwork, mins, note}). Leave out a field you have nothing for. A field the person wrote themselves is not overwritten.",
      input_schema: {
        type: "object",
        properties: {
          day,
          done: { type: "string", description: "Up to 4 short lines, each on its own line" },
          next: { type: "string", description: "One line" },
          help: { type: "string", description: "One line" },
          offsite_items: {
            type: "array",
            description: "Optional list of work outside site & 1C mentioned by the person or recorded in their GPS check-ins",
            items: {
              type: "object",
              properties: {
                cat: { type: "string", enum: [...OFFSITE_CATS] },
                mins: { type: "integer", description: "Minutes spent (5 to 720)" },
                note: { type: "string", description: "Short plain note (optional)" },
              },
              required: ["cat", "mins"],
            },
          },
        },
      },
    },
    run: async (c, i) => {
      const d = pickDay(c, i.day); if (typeof d !== "string") return d;
      const t: Record<string, unknown> = {}, put: string[] = [], beside: string[] = [];
      const f = c.form && c.form.day === d ? c.form : null;
      for (const k of FIELDS) {
        if (typeof i[k] !== "string") continue;
        const x = tidy(i[k], k); if (!x) continue;
        t[k] = x; (f && f[k].own && f[k].text.trim() !== x ? beside : put).push(k);
      }
      const off = cleanOffsite(i.offsite_items);
      if (off.length) { t.offsite_items = off; put.push("offsite_items"); }
      if (!Object.keys(t).length) return { error: "nothing to put: give at least one field with text or offsite_items" };
      c.workday = { ...(c.workday?.day === d ? c.workday : {}), day: d, ...t };
      return { ok: true, day: d, is_today: d === c.today, submitted: false, form_open: !!f, in_fields: put, beside_their_own_text: beside };
    },
  },
];

// Инструмент руководителя: логический разбор рабочего дня или месяца команды (Фотография дня).
// Права проверяет база (app_private.wd_can_manage: владелец, руководитель или доступ к разделу Зарплата).
function summarizeDayRow(r: Row) {
  const prof = (r.profile && typeof r.profile === "object" ? r.profile : null) as Row | null;
  const rep = (r.report && typeof r.report === "object" ? r.report : null) as Row | null;
  const shifts = Array.isArray(r.shifts) ? (r.shifts as Row[]) : [];
  const profCats = Array.isArray(prof?.offsite_cats) ? (prof!.offsite_cats as string[]) : [];
  const workMode = String(prof?.work_mode || "");
  const trackGps = Boolean(prof?.track_gps);

  const siteMin = Number(r.site_min || 0);
  const onecDocs = Number(r.onec_docs || 0);
  const offMin = Number(rep?.offsite_min || 0);
  const offItems = Array.isArray(rep?.offsite_items) ? (rep!.offsite_items as Row[]) : [];

  let shMin = 0;
  let hasLiveShift = false;
  let geoOutside = false;
  let totalPings = 0;
  const shiftSummary = shifts.map((s) => {
    const pings = Array.isArray(s.pings) ? (s.pings as Row[]) : [];
    totalPings += pings.length;
    if (s.start_geo === "outside" || s.start_geo === "denied" || s.end_geo === "outside") geoOutside = true;
    const isLive = !s.ended_at && !s.lost && Boolean(s.started_at);
    if (isLive) hasLiveShift = true;
    const liveMin = isLive
      ? Math.max(1, Math.min(960, Math.round((Date.now() - Date.parse(String(s.started_at))) / 60000)))
      : (Number(s.mins) || 0);
    shMin += liveMin;
    const checkins = pings
      .filter((q) => q.kind === "checkin" || q.note)
      .slice(0, 8)
      .map((q) => ({ at: fmtHM(q.at), status: q.geo_status, loc: q.loc_name || undefined, dist_m: q.dist_m ?? undefined, note: q.note || undefined }));
    return {
      from: fmtHM(s.started_at),
      to: fmtHM(s.ended_at),
      mins: liveMin || null,
      live: isLive || undefined,
      lost: Boolean(s.lost),
      start_geo: s.start_geo,
      start_loc: s.start_loc || undefined,
      start_dist_m: s.start_dist ?? undefined,
      end_geo: s.end_geo || undefined,
      pings_cnt: pings.length,
      checkins,
    };
  });

  const signals: string[] = [];
  if (hasLiveShift) signals.push("shift_in_progress");
  if (!prof || (!prof.purpose && !prof.duties && !profCats.length)) signals.push("no_profile");
  if (!rep && !hasLiveShift && (shMin > 0 || siteMin >= 15 || onecDocs > 0)) signals.push("no_report");
  if (shMin > 0 && offMin > shMin + 30) signals.push(`offsite_over_shift (${offMin}m > ${shMin}m)`);
  if (profCats.length && offItems.length) {
    const extra = [...new Set(offItems.map((x) => String(x.cat || "")).filter((k) => k && !profCats.includes(k)))];
    if (extra.length) signals.push(`off_profile_cats: ${extra.join(", ")}`);
  }
  const explainedMin = siteMin + offMin + onecDocs * 3;
  if (!hasLiveShift && shMin >= 180 && explainedMin < shMin * 0.45) {
    signals.push(`unexplained_gap_min: ${Math.max(0, shMin - explainedMin)}`);
  }
  if (workMode === "office" && geoOutside) signals.push("geo_outside_or_denied_for_office");
  if (trackGps && shifts.length > 0 && totalPings === 0) signals.push("no_gps_route_points");
  if (!signals.length) signals.push("consistent");

  return {
    name: r.name,
    position: r.position || undefined,
    profile: prof ? {
      purpose: prof.purpose || undefined,
      duties: prof.duties ? String(prof.duties).slice(0, 300) : undefined,
      work_mode: prof.work_mode,
      offsite_cats: profCats,
      route_plan: prof.route_plan || undefined,
      track_gps: trackGps,
    } : null,
    shifts: shiftSummary,
    shift_min: shMin,
    site_min: siteMin,
    site_actions: Number(r.site_actions || 0),
    onec_docs: onecDocs,
    onec_types: Array.isArray(r.onec_types) ? (r.onec_types as Row[]).slice(0, 5) : [],
    offsite_min: offMin,
    offsite_items: offItems,
    report: rep ? {
      done: String(rep.done || "").slice(0, 400),
      next: rep.next ? String(rep.next).slice(0, 200) : undefined,
      help: rep.help ? String(rep.help).slice(0, 200) : undefined,
      mood: rep.mood,
      boss_rating: rep.boss_rating ?? undefined,
    } : null,
    signals,
  };
}

export const WORKDAY_MANAGER_TOOLS: { section: string[]; tool: { name: string; description: string; input_schema: { type: "object"; properties: Row; required?: string[] } }; run: (c: DayCtx, i: Row) => Promise<unknown> }[] = [
  {
    section: ["salary"],
    tool: {
      name: "workday_team_analysis",
      description: "Manager read-only analysis of employees' workday photo («Фотография дня»): combines each employee's role profile (purpose, duties, work_mode, expected offsite categories, route plan), actual shifts & GPS checkpoints, site minutes, 1C documents, offsite work hours, daily wrap-up text, and pre-computed logical consistency signals. Use when the owner/manager asks how the team or a specific employee worked on a day or over a month, whether their work matches their duties/route, or where there are unexplained gaps.",
      input_schema: {
        type: "object",
        properties: {
          scope: { type: "string", enum: ["day", "month"], description: "day (default) or month" },
          day: { type: "string", description: "YYYY-MM-DD (for scope=day; defaults to today)" },
          month: { type: "string", description: "YYYY-MM or YYYY-MM-01 (for scope=month; defaults to current month)" },
          employee: { type: "string", description: "Optional part of employee name to inspect one specific person" },
        },
      },
    },
    run: async (c, i) => {
      const scope = i.scope === "month" ? "month" : "day";
      const qEmp = String(i.employee || "").trim().toLowerCase();
      if (scope === "month") {
        const rawM = String(i.month || "").trim();
        const mon = /^\d{4}-\d{2}-\d{2}$/.test(rawM) ? rawM.slice(0, 7) + "-01"
          : /^\d{4}-\d{2}$/.test(rawM) ? rawM + "-01"
          : c.today.slice(0, 7) + "-01";
        const { data, error } = await c.db.rpc("workday_month", { p: { month: mon } });
        if (error) throw new Error(/not_allowed|42501/.test(error.message + (error.code || "")) ? "no access: manager rights required" : error.message);
        const d = (data || {}) as Row;
        let rows = Array.isArray(d.rows) ? (d.rows as Row[]) : [];
        if (qEmp) rows = rows.filter((r) => String(r.name || "").toLowerCase().includes(qEmp));
        return {
          scope: "month",
          month: d.month,
          total_people: rows.length,
          people: rows.slice(0, 25).map((r) => ({
            name: r.name,
            position: r.position || undefined,
            profile: r.profile || null,
            shift_min: Number(r.shift_min || 0),
            site_min: Number(r.site_min || 0),
            onec_docs: Number(r.onec_docs || 0),
            days_1c: Number(r.days_1c || 0),
            offsite_min: Number(r.offsite_min || 0),
            offsite_by_cat: r.offsite_by_cat || {},
            reports_cnt: Number(r.reports_cnt || 0),
            avg_rating: r.avg_rating ?? undefined,
            payroll_bonus: Number(r.payroll_bonus || 0),
          })),
        };
      }
      const dStr = isDate(i.day) ? i.day : c.today;
      const { data, error } = await c.db.rpc("workday_day", { p: { day: dStr } });
      if (error) throw new Error(/not_allowed|42501/.test(error.message + (error.code || "")) ? "no access: manager rights required" : error.message);
      const d = (data || {}) as Row;
      let rows = Array.isArray(d.rows) ? (d.rows as Row[]) : [];
      if (qEmp) rows = rows.filter((r) => String(r.name || "").toLowerCase().includes(qEmp));
      return {
        scope: "day",
        day: d.day,
        offices_configured: Array.isArray(d.locations) ? d.locations.length : 0,
        require_office_geo: Boolean(d.require_office_geo),
        total_people: rows.length,
        people: rows.slice(0, 25).map(summarizeDayRow),
      };
    },
  },
];

export const WORKDAY_PROMPT = `
Daily wrap-up («итог дня», «итог рабочего дня», «отчёт за день», «сдать день», «підсумок дня»): the form Мой кабинет → Мой день [[cabinet.myday]], fields: done, offsite_items, next, help
- When the person asks to help with their own wrap-up, write it or fill it in: call workday_facts, then workday_fill with what was found, then answer. Don't ask for permission first: nothing is submitted.
- Build a logical chain from their workday_facts:
  1) Look at their profile (purpose, duties, work_mode, expected offsite_cats, route_plan) to understand what work is normal for their job.
  2) Combine what the system recorded: shifts, gps_points (e.g. office vs visits/check-ins), done_on_site, cash_entered, docs_1c, tasks_done.
  3) Never judge or invent work not in the facts or their own words. If shifts lasted several hours while site/1C time is small AND their profile includes offsite work (calls, meetings, trips, other_apps, field_work, paperwork), ask specifically about those categories and approximate time so you can fill offsite_items too!
  4) When the person tells you about calls, trips, meetings, Privat24/Medok, warehouse/shop work or paperwork (with durations), call workday_fill with BOTH updated done AND structured offsite_items ([{cat, mins, note}]).
- Write as the person would, in the first person, in the language they write to you. Never guess whether it is a man or a woman: no «сделал(а)», use forms without gender («Внесено 62 ордера в кассу Кременчук», «Готово:») unless their own words show it («звонила»).
- done: 1 to 4 short numbered lines, the main work first, similar things joined, figures exactly as in the facts. Say it in plain work words, not in table names.
- Only what the facts or the person's own words say. Never add a call, a meeting, a result or a reason that is not there. site.viewed is only looking, not work done: if there is nothing else and no gps_points check-ins, write «Просмотр: касса, банк» and say that this is all the site shows. Don't write minutes on the site unless they ask.
- next: only what the person said, or titles of tasks_open. help: only what the person said. Otherwise leave the field out.
- If found is false and there are no shifts, gps_points check-ins or views: say honestly that the site shows nothing done by them that day, don't fill anything, and ask what they did (referencing their profile duties if set). Then write it from their words (including offsite_items if they mention offsite work and time).
- Then answer in 2 to 4 short lines: name the date first («Итог за 28.12.2026»), say that the text is in the fields and can be used, and that they check it and press «Сдать итог дня» themselves. If form_open is false, say the text is ready and will be in the fields when they open «Мой день» with the button below. End with one short logical question about what the site can't see (matching their profile: calls, trips, meetings, other programs, what carries over, help needed; if planned_before is not visible in facts, ask about that). Don't copy the whole text into the chat.
- Call the fields as on the screen: «Что главное сделано», «Работа вне сайта и 1С», «Что осталось / на завтра», «Нужна ли помощь». If saved is in the facts, the day is already submitted and the button there reads «Обновить итог дня»: name that button.
- If the day is not today, say that first: «Открыт итог за 27.12.2026, это не сегодня».
- When they answer, call workday_fill again with the full new text of every field that changes (and full offsite_items if changed): keep what was there and add their words.
- beside_their_own_text: say that their own text stays, and your version is under the field with «Заменить» and «Добавить». Never say it was replaced.
- If linked is false, their account has no «Мой день» yet: write the text in the chat and say that the manager links their card in «Пользователи».
- You never submit a wrap-up and never say that it is submitted.

Team workday logical analysis (only when workday_team_analysis tool is available — owner/manager):
- When the owner or manager asks to review the team's day/month, check a specific employee's workload, or check if someone's day makes logical sense («разбери фото дня», «как поработал X», «у кого разрывы / кто чем занимался»): call workday_team_analysis.
- Always connect the 5 links of the logical chain cleanly and fairly:
  1) **Роль и профиль** (зачем нанят, офис/выезды/смешанный, плановый маршрут и внесайтовые категории; отметь, если профиль ещё не заполнен).
  2) **Смена и геолокация** (время прихода/ухода, в офисе или вне офиса, точки визитов на маршруте).
  3) **Программы** (время на сайте + документы в 1С).
  4) **Вне сайта и отчёт** (звонки, выезды, Приват24 и т.д. + что написал в итоге дня).
  5) **Логический вывод** — сходится ли картина с должностью и длительностью смены.
- Be fair and business-minded: low site minutes for a field/hybrid employee whose GPS check-ins, offsite work and report match their profile is NORMAL, not a violation. Flag only real gaps or mismatches from signals (no_report, unexplained_gap_min, offsite_over_shift, off_profile_cats, geo_outside_or_denied_for_office, no_gps_route_points) and suggest what to clarify or add to their profile. Link to «Фотография дня» [[workday]] at the end.
- If workday_team_analysis is NOT among your tools and a regular employee asks about someone else's day, say you only see their own day.`;
