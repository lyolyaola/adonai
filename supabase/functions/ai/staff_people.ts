// Подбор человека из один-эс для логина или входа (DONAI-001, часть 3). Только ищет и показывает: связь ставит сам человек кнопкой в окне сайта (assets/staff-link.js).
// Права и видимость держит public.staff_link его собственным входом. Инструмента, который связывает, у модели нет.
type Row = Record<string, unknown>;
type C = { db: { rpc: (fn: string, args?: Row) => PromiseLike<{ data: unknown; error: { message: string } | null }> }; slink?: Row };
const one = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const call = async (c: C, p: Row): Promise<Row> => {
  const { data, error } = await c.db.rpc("staff_link", { p });
  if (!error) return data as Row;
  const m = String(error.message || "");
  return { error: /not_allowed/.test(m) ? "no access: this needs «Сотрудники» or «Физлица» and the right to run «Фотография дня»" : /short/.test(m) ? "ask for the surname" : /no_login|no_user/.test(m) ? "no such login or sign-in" : /no_person/.test(m) ? "no such person in 1C or among the site's cards" : /staff_link/.test(m) ? "not on the site yet" : "did not answer" };
};
const WHY: Record<string, string> = { in_list: "has an open employee card on the site, so is in the «Привязать к сотруднику» list", card_fired: "the employee card on the site is closed, so not in the list", card_hidden: "the card belongs to a company this person can't open",
  card_not_joined: "a card with the same surname and first name exists on the site but isn't joined to this 1C person; may be somebody else", no_card: "there is no employee card on the site, that is why the person isn't in the list. NOTHING can be linked to them until a card exists, never offer to link «straight to the 1C record»: first the user adds a card («Фотография дня» → «Привязать к сотруднику…» → this person → «Завести карточку»), then links" };
const BLOCK: Record<string, string> = { already: "already linked to this very person", no_card: WHY.no_card, card_hidden: WHY.card_hidden, pick_card: "a similar card must be chosen by the person in the window", no_right: "a site sign-in is linked only by someone who manages users", read_only: "this person can only view" };
const WARN: Record<string, string> = { relink: "already linked to somebody else, the link would be replaced", same_name: "somebody else has the same surname and first name", by_name: "found by name only", fired: "has left, according to 1C", no_job: "no employment record in 1C", card_fired: "the card is closed", many_jobs: "several jobs at once, they stay separate", other_user: "this person already has another sign-in", cabinet: "this sign-in would see the person's pay and documents in «Мой кабинет»" };
const jobs = (v: unknown) => (Array.isArray(v) ? v as Row[] : []).map((j) => ({ company: j.org, position: j.position ?? undefined, dept: j.dept ?? undefined, status: j.works ? "works" : `left ${j.fired ?? ""}`.trim() }));
export const STAFF_AREAS = ["ref.staff", "ref.persons"];
export const STAFF_TOOLS: { tool: { name: string; description: string; input_schema: Row }; run: (c: C, i: Row) => Promise<unknown> }[] = [
  { tool: { name: "staff_find", description: "Find a person in the 1C directory «Физические лица» and among the site's employee cards: every job separately (company, position, works or left), the 1C code, whether there is a card on the site and why the person is missing from the «Привязать к сотруднику» list. For «найди человека…», «почему … нет в списке», «в какой фирме работает…», «есть ли карточка у…». A person, a job and a 1C login are three different things.",
    input_schema: { type: "object", properties: { q: { type: "string", description: "Surname, or surname and first name, in Ukrainian or Russian; or the 1C code" } }, required: ["q"] } },
    run: async (c, i) => { const d = await call(c, { op: "find", q: one(i.q, 80), near: true, limit: 8 }); if (!Array.isArray(d.rows)) return d;
      if (!d.rows.length) return { state: "empty", note: "neither 1C «Физические лица» (without folders and entries marked for deletion) nor the site's cards have such a person. Check the spelling with them" };
      return { found: d.total, people: (d.rows as Row[]).map((x) => ({ ref: x.key, name: x.name, code_1c: x.code, jobs: x.src === "1c" ? jobs(x.jobs) : "only on the site, not in 1C", ...(x.card ? { site_card: { name: (x.card as Row).name, company: (x.card as Row).org, position: (x.card as Row).position ?? undefined } } : {}), list: WHY[String(x.why)] || x.why,
        ...(Number(x.same) ? { same_name: `${x.same} more with the same surname and first name: name the company and position` } : {}), ...((x.twins as unknown[])?.length ? { also_in_1c_as: x.twins } : {}), ...(x.maybe ? { similar_cards: (x.maybe as Row[]).map((m) => ({ name: m.name, position: m.position })) } : {}) })) }; } },
  { tool: { name: "staff_logins", description: "1C logins and site sign-ins and which employee each is linked to now. For «какие логины не привязаны», and to get the ref before staff_link_offer.",
    input_schema: { type: "object", properties: { q: { type: "string", description: "Part of the login's name; leave out for all" } } } },
    run: async (c, i) => { const d = await call(c, { op: "subjects", q: one(i.q, 60) }); if (!Array.isArray(d.logins)) return d; const L = d.logins as Row[], U = d.users as Row[], f = (k: string) => (x: Row) => ({ ref: `${k}:${x[k]}`, name: x.name, linked_to: x.linked ?? null });
      return { logins_1c: L.slice(0, 60).map(f("login")), not_linked: L.filter((x) => !x.linked).length, ...(U.length ? { site_sign_ins: U.slice(0, 40).map(f("user")) } : {}) }; } },
  { tool: { name: "staff_link_offer", description: "Prepare a link between one login (or site sign-in) and one person, and put the button «Проверить и привязать» under your answer. It links nothing: the person sees what will change and presses the button themselves. Only when their own message asks to link, and only with refs from staff_logins and staff_find. If several people fit, ask which one first.",
    input_schema: { type: "object", properties: { login: { type: "string", description: "ref from staff_logins" }, person: { type: "string", description: "ref from staff_find" } }, required: ["login", "person"] } },
    run: async (c, i) => { const m = /^(login|user):(.{1,80})$/.exec(one(i.login, 90)), to = one(i.person, 90); if (!m || !/^[oe]:.+/.test(to)) return { error: "take both refs from staff_logins and staff_find" };
      const d = await call(c, { op: "preview", [m[1]]: m[2], to }); if (d.error) return d; const s = d.subject as Row, now = s.now as Row | undefined, w = (d.warn as string[]).map((x) => WARN[x] || x);
      const out = { subject: s.name, linked_now: now?.name ?? null, person: d.name, jobs: d.src === "1c" ? jobs(d.jobs) : "only on the site", ...(d.other_user ? { other_sign_in: d.other_user } : {}), ...(w.length ? { say_first: w } : {}) };
      if (d.block && d.block !== "pick_card" && d.block !== "no_card") return { ...out, can_not: BLOCK[String(d.block)] || d.block };
      c.slink = { subject: { kind: m[1], id: m[2], name: s.name }, to };
      return { ...out, ...(d.block ? { can_not_yet: BLOCK[String(d.block)] } : {}), tell: "nothing is linked yet. Say in 1 or 2 sentences whom you found (company, position), name the warnings, and that they check it and press the button under your answer" }; } },
];
