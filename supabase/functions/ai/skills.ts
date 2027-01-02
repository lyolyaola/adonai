// Donai: модульный механизм навыков на сайте (Этап 2 «Воспитание Даная», 02.01.2027).
// Навыки читаются с сайта (assets/donai-skills.json) с кешем 5 минут; при недоступности или ошибке формата работает вшитый skills_pack.ts.
// Навыки НИКОГДА не добавляют прав доступа и инструментов и НИКОГДА не подключаются в общем чате сотрудников.
import { SKILLS_PACK } from "./skills_pack.ts";

export type RoleBand = "owner" | "director" | "accountant" | "cashier" | "staff";
export type DonaiSkill = {
  slug: string;
  title: string;
  status: "draft" | "approved" | "archived";
  priority: number;
  always: boolean;
  scope_roles: string[];
  scope_routes: string[];
  triggers: string[];
  sources: string[];
  access_guard: string;
  body: string;
};
export type SkillsPack = { v: string; skills: DonaiSkill[] };

const KEEP = 5 * 60_000, WAIT = 2500, MAX_JSON = 80_000, MAX_BODY = 2500, MAX_PICK = 3;
const cleanLine = (v: unknown, n: number) => String(v ?? "").replace(/[\u0000-\u001f\u2028\u2029]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const cleanList = (v: unknown, maxItems: number, maxLen: number) =>
  (Array.isArray(v) ? v : []).slice(0, maxItems).map((x) => cleanLine(x, maxLen)).filter(Boolean);
const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/ё/g, "е");

const BUILT: SkillsPack = SKILLS_PACK as SkillsPack;

export function readSkills(o: unknown, built: SkillsPack = BUILT): SkillsPack {
  const x = o as Record<string, unknown> | null;
  if (!x || typeof x !== "object" || !/^\d{4}-\d{2}-\d{2}\.\d{1,3}$/.test(String(x.v)) || !Array.isArray(x.skills)) return built;
  if (String(x.v) < built.v) return built;
  const out: DonaiSkill[] = [];
  const seen = new Set<string>();
  for (const raw of x.skills.slice(0, 40)) {
    if (!raw || typeof raw !== "object") return built;
    const r = raw as Record<string, unknown>;
    const slug = cleanLine(r.slug, 48);
    const status = String(r.status || "");
    const body = cleanLine(r.body, MAX_BODY + 1);
    if (!/^[a-z0-9][a-z0-9-]{1,47}$/.test(slug) || seen.has(slug)) return built;
    if (!["draft", "approved", "archived"].includes(status)) return built;
    if (!body || body.length > MAX_BODY) return built;
    seen.add(slug);
    out.push({
      slug,
      title: cleanLine(r.title, 100) || slug,
      status: status as DonaiSkill["status"],
      priority: Number.isFinite(Number(r.priority)) ? Math.max(0, Math.min(200, Math.floor(Number(r.priority)))) : 50,
      always: r.always === true,
      scope_roles: cleanList(r.scope_roles, 10, 24),
      scope_routes: cleanList(r.scope_routes, 20, 32),
      triggers: cleanList(r.triggers, 40, 40).map((t) => norm(t)),
      sources: cleanList(r.sources, 15, 48),
      access_guard: cleanLine(r.access_guard, 240),
      body,
    });
  }
  return out.length ? { v: String(x.v), skills: out } : built;
}

let memo: { at: number; p: Promise<SkillsPack> } | null = null;
export function loadSkills(base: string, get: typeof fetch = fetch, now = Date.now()): Promise<SkillsPack> {
  if (memo && now - memo.at < KEEP) return memo.p;
  const p = (async () => {
    try {
      const r = await get(base + "assets/donai-skills.json", { signal: AbortSignal.timeout(WAIT), headers: { "cache-control": "no-cache" } });
      if (!r.ok) return BUILT;
      const t = await r.text();
      if (t.length > MAX_JSON) return BUILT;
      return readSkills(JSON.parse(t), BUILT);
    } catch {
      return BUILT;
    }
  })();
  memo = { at: now, p };
  return p;
}
export const forgetSkills = () => { memo = null; };

export function roleBandOf(access: { role?: string; director?: boolean; accountant?: boolean; areas?: Record<string, string> }): RoleBand {
  if (access.role === "owner") return "owner";
  if (access.director === true) return "director";
  if (access.accountant === true) return "accountant";
  const a = access.areas || {};
  const hasCash = Object.hasOwn(a, "cash.journal") || Object.hasOwn(a, "cash.book");
  const hasWide = Object.hasOwn(a, "bank.journal") || Object.hasOwn(a, "acc.ledger") || Object.hasOwn(a, "sys.users");
  if (hasCash && !hasWide) return "cashier";
  return "staff";
}

export function roleNote(band: RoleBand, title?: string): string {
  const pos = cleanLine(title, 50);
  const label: Record<RoleBand, string> = {
    owner: "owner (Оля, executive personal assistant mode)",
    director: "director (executive assistant mode)",
    accountant: "accountant (precise accounting & mentor mode)",
    cashier: "cashier (practical step-by-step mentor mode)",
    staff: "employee (friendly step-by-step mentor mode)",
  };
  return `\nSpeaking with: ${label[band]}${pos ? `, position «${pos}»` : ""}.`;
}

export function pickSkills(
  pack: SkillsPack | null | undefined,
  opts: { roleBand: RoleBand; section?: string; screenAt?: string; text?: string; shared?: boolean },
): DonaiSkill[] {
  if (!pack || opts.shared) return [];
  const q = norm(opts.text);
  const sec = norm(opts.section);
  const sat = norm(opts.screenAt);
  const scored: { s: DonaiSkill; score: number }[] = [];

  for (const s of pack.skills) {
    if (s.status !== "approved") continue;
    const roleOk = !s.scope_roles.length || s.scope_roles.includes("*") || s.scope_roles.includes(opts.roleBand);
    if (!roleOk) continue;

    let matchScore = 0;
    if (s.always) matchScore += 100;
    if (s.scope_routes.length && !s.scope_routes.includes("*")) {
      const routeHit = s.scope_routes.some((r) => {
        const rr = norm(r);
        return (sec && (sec === rr || sec.startsWith(rr + "."))) || (sat && (sat === rr || sat.startsWith(rr + ".")));
      });
      if (routeHit) matchScore += 45;
    }
    if (q && s.triggers.length) {
      const hits = s.triggers.filter((t) => t && q.includes(t)).length;
      if (hits > 0) matchScore += 50 + Math.min(30, hits * 10);
    }
    if (matchScore > 0) scored.push({ s, score: matchScore + s.priority });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, MAX_PICK).map((x) => x.s);
}

export function skillsNote(picked: DonaiSkill[]): string {
  if (!picked.length) return "";
  return "\nActive site skills (approved guidance; never grant extra data access):\n" +
    picked.map((s) => `- [${s.slug}] ${s.body}`).join("\n");
}

const DEEP_RE = /(почему|чому|разобр|розібр|расхожден|розбіжн|не сходит|не збіга|причин|аудит|сравн|порівня|объясни|поясни|научи|навчи|пошагов|крок за крок|как правильн|як правильн|инструкц|інструкц|разбери|проанализ|проаналіз|сторож|задним числ|недостач|излиш)/i;
export function pickEffort(text: string): "low" | "medium" {
  return DEEP_RE.test(norm(text)) ? "medium" : "low";
}
