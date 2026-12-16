// Адонай — защищённый ИИ-помощник для вкладки «Акты сверок».
// Работает только для авторизованных пользователей Адоная с доступом к разделу "bank".
// Поддерживает 3 режима:
//   1. "structure" — разбирает структуру сложного файла (1С, Excel, HTML, текст) по образцу первых строк.
//   2. "document"  — считывает таблицу операций из PDF или фото/скана акта сверки.
//   3. "explain"   — объясняет расхождения (разбитые платежи, комиссии, сдвиги дат, что проверить).

const ALLOWED_ORIGINS = ["https://lyolyaola.github.io"];
const MAX_FILE_B64 = 9_000_000; // ~6.7 MB binary file
const ALLOWED_MIME = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp"
]);

const GEMINI_TEXT_MODELS = ["gemini-2.5-flash", "gemini-2.5-flash-lite"];
const GEMINI_DOC_MODELS = ["gemini-2.5-flash", "gemini-2.5-flash-lite"];
const GROQ_TEXT_MODELS = ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b"];

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Cache-Control": "no-store",
    "Vary": "Origin",
    "Content-Type": "application/json; charset=utf-8"
  };
}

function reply(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders(req) });
}

function langLabel(lang: unknown): string {
  if (lang === "uk") return "Ukrainian (простою українською мовою, без технічного жаргону)";
  if (lang === "en") return "English (plain simple English)";
  return "Russian (простым понятным русским языком для бухгалтера, без английских терминов)";
}

function cleanStr(v: unknown, maxLen: number): string {
  return String(v ?? "").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

function validIsoDate(s: unknown): string {
  const str = String(s ?? "").trim();
  const m = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return "";
  const y = Number(m[1]), mo = Number(m[2]), da = Number(m[3]);
  if (y < 2015 || y > 2032 || mo < 1 || mo > 12 || da < 1 || da > 31) return "";
  const d = new Date(Date.UTC(y, mo - 1, da));
  if (d.getUTCFullYear() !== y || d.getUTCMonth() !== mo - 1 || d.getUTCDate() !== da) return "";
  return str;
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = String(raw || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```json\s*/gi, "")
    .replace(/```\s*/g, "")
    .trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch { /* fall through */ }
  const first = cleaned.indexOf("{");
  const last = cleaned.lastIndexOf("}");
  if (first >= 0 && last > first) {
    try {
      const parsed = JSON.parse(cleaned.slice(first, last + 1));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch { /* ignore */ }
  }
  return null;
}

async function callGemini(
  apiKey: string,
  model: string,
  systemPrompt: string,
  parts: unknown[],
  maxTokens: number
): Promise<{ ok: boolean; text?: string; error?: string; retryable?: boolean }> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 55000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: ctrl.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts }],
        generationConfig: {
          temperature: 0.1,
          maxOutputTokens: maxTokens,
          responseMimeType: "application/json"
        }
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = String(data?.error?.message || `http_${res.status}`);
      return { ok: false, error: msg, retryable: res.status === 429 || res.status >= 500 || res.status === 404 };
    }
    const text = (data?.candidates?.[0]?.content?.parts || [])
      .map((p: { text?: string }) => p?.text || "")
      .join("");
    if (!text.trim()) return { ok: false, error: "empty_response", retryable: true };
    return { ok: true, text };
  } catch (e) {
    return { ok: false, error: String(e), retryable: true };
  } finally {
    clearTimeout(timer);
  }
}

async function callGroq(
  apiKey: string,
  model: string,
  systemPrompt: string,
  userText: string,
  maxTokens: number
): Promise<{ ok: boolean; text?: string; error?: string; retryable?: boolean }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 40000);
  try {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      signal: ctrl.signal,
      body: JSON.stringify({
        model,
        temperature: 0.1,
        max_tokens: maxTokens,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userText }
        ]
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = String(data?.error?.message || `http_${res.status}`);
      return { ok: false, error: msg, retryable: res.status === 429 || res.status >= 500 || res.status === 404 };
    }
    const text = String(data?.choices?.[0]?.message?.content || "");
    if (!text.trim()) return { ok: false, error: "empty_response", retryable: true };
    return { ok: true, text };
  } catch (e) {
    return { ok: false, error: String(e), retryable: true };
  } finally {
    clearTimeout(timer);
  }
}

async function runTextJson(
  geminiKey: string,
  groqKey: string,
  systemPrompt: string,
  userText: string,
  maxTokens: number
): Promise<{ ok: boolean; json?: Record<string, unknown>; model?: string; error?: string }> {
  let lastErr = "no_provider";
  if (geminiKey) {
    for (const model of GEMINI_TEXT_MODELS) {
      const r = await callGemini(geminiKey, model, systemPrompt, [{ text: userText }], maxTokens);
      if (r.ok && r.text) {
        const parsed = extractJsonObject(r.text);
        if (parsed) return { ok: true, json: parsed, model };
        lastErr = "bad_json";
      } else {
        lastErr = r.error || "gemini_failed";
      }
    }
  }
  if (groqKey) {
    for (const model of GROQ_TEXT_MODELS) {
      const r = await callGroq(groqKey, model, systemPrompt, userText, maxTokens);
      if (r.ok && r.text) {
        const parsed = extractJsonObject(r.text);
        if (parsed) return { ok: true, json: parsed, model };
        lastErr = "bad_json";
      } else {
        lastErr = r.error || "groq_failed";
      }
    }
  }
  return { ok: false, error: lastErr };
}

async function verifyAdonaiBankAccess(req: Request): Promise<{ ok: boolean; status?: number; error?: string }> {
  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || req.headers.get("apikey") || "";
  const authHeader = req.headers.get("authorization") || "";
  const jwt = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!supabaseUrl || !anonKey || !jwt) return { ok: false, status: 401, error: "auth" };

  const headers = {
    apikey: anonKey,
    Authorization: `Bearer ${jwt}`,
    Accept: "application/json"
  };

  const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, { headers });
  if (!userRes.ok) return { ok: false, status: 401, error: "auth" };
  const user = await userRes.json().catch(() => null);
  if (!user || !user.id) return { ok: false, status: 401, error: "auth" };

  const accRes = await fetch(`${supabaseUrl}/rest/v1/rpc/app_my_access`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: "{}"
  });
  if (!accRes.ok) return { ok: false, status: 403, error: "not_allowed" };
  const rawAcc = await accRes.json().catch(() => null);
  const acc = Array.isArray(rawAcc) ? rawAcc[0] : rawAcc;
  const sections = Array.isArray(acc?.sections) ? acc.sections : [];
  const allowed = Boolean(acc && acc.role && (acc.admin === true || sections.includes("bank")));
  if (!allowed) return { ok: false, status: 403, error: "not_allowed" };
  return { ok: true };
}

function toColIdx(v: unknown, maxCols: number): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n >= maxCols) return -1;
  return n;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
  if (req.method !== "POST") return reply(req, { error: "method" }, 405);

  const auth = await verifyAdonaiBankAccess(req);
  if (!auth.ok) return reply(req, { error: auth.error || "auth" }, auth.status || 401);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return reply(req, { error: "bad_body" }, 400);
  }

  const geminiKey = Deno.env.get("RECONCILE_GEMINI_KEY") || "";
  const groqKey = Deno.env.get("RECONCILE_GROQ_KEY") || "";
  const mode = String(body.mode || "");
  const lang = langLabel(body.lang);

  if (mode === "ping") {
    return reply(req, { ok: true, gemini: Boolean(geminiKey), groq: Boolean(groqKey) });
  }

  // --- MODE 1: Understand messy spreadsheet / 1C table structure from a compact sample ---
  if (mode === "structure") {
    const rawRows = Array.isArray(body.sampleRows) ? body.sampleRows : [];
    if (!rawRows.length) return reply(req, { error: "empty_sample" }, 400);
    const maxCols = Math.min(20, Math.max(1, Number(body.colCount) || 14));
    const sample = rawRows.slice(0, 35).map((r: unknown, idx: number) => {
      const cells = Array.isArray(r) ? r.slice(0, maxCols).map((c) => cleanStr(c, 120)) : [];
      return { row: idx, cells };
    });

    const systemPrompt = `You are a Ukrainian accounting assistant specializing in 1C (1С:Бухгалтерія, BAS, УТП), bank statements (PrivatBank, Monobank, PUMB, A-Bank, Oschadbank), and counterparty reconciliation acts (акти звірки).
Analyze the provided sample rows (0-indexed) from an uploaded spreadsheet and return ONLY a valid JSON object matching this exact schema:
{
  "headerRow": integer (-1 if no header, otherwise 0-based index of the LAST header row right before real operation rows begin),
  "dateCol": integer (0-based column index containing real operation dates like DD.MM.YYYY, YYYY-MM-DD, or document strings containing dates like "від 15.12.2026"; NEVER pick a column of plain numbers/IDs/codes/amounts; -1 if none),
  "amountCol": integer (0-based column index if there is ONE combined amount column; -1 if Debit/Credit are separate columns),
  "debitCol": integer (0-based column index for Debit / Приход / Надходження; if a 1C act has two pairs of Дт/Кт — "За даними компанії" and "За даними контрагента" — pick the main populated pair; -1 if single amount column is used),
  "creditCol": integer (0-based column index for Credit / Расход / Витрата; -1 if single amount column is used),
  "docCol": integer (0-based column index for document number/name, or -1),
  "descCol": integer (0-based column index for payment purpose / operation description / analytics, or -1),
  "cpCol": integer (0-based column index for counterparty name, or -1),
  "dirMode": "any" | "mirror" | "direct" ("mirror" if counterparty reconciliation act where their Credit = our payment; "direct" if our own bank/1C statement where Debit/In = our income; otherwise "any"),
  "skipPatterns": array of up to 8 short lowercase phrases for subtotal/group/balance rows to ignore in this specific file (if any beyond standard Сальдо/Итого/Обороты),
  "detectedParty": string (company or counterparty name if clearly visible in the title rows, else ""),
  "summary": string (1-2 clear, concise sentences in ${lang} explaining what kind of report this is and which columns you selected using 1-based column numbers so the accountant can verify)
}
Rules:
- Column indices in JSON fields (dateCol, amountCol, debitCol, creditCol, docCol, descCol, cpCol) MUST be 0-based integers matching the array positions in "cells".
- In "summary", refer to columns in human 1-based numbering (e.g., "колонка 1").
- If debitCol or creditCol is set, set amountCol to -1.
- Never confuse document numbers, codes, or balances/opening saldo columns with dates or transaction amounts!`;

    const userText = JSON.stringify({
      fileName: cleanStr(body.fileName, 120),
      sheetName: cleanStr(body.sheetName, 80),
      totalRows: Number(body.totalRows) || sample.length,
      colCount: maxCols,
      sample
    });

    const res = await runTextJson(geminiKey, groqKey, systemPrompt, userText, 1200);
    if (!res.ok || !res.json) return reply(req, { error: "ai_unavailable", detail: res.error }, 502);
    const j = res.json;
    const headerRow = Number.isInteger(Number(j.headerRow)) ? Math.max(-1, Math.min(sample.length - 1, Number(j.headerRow))) : -1;
    const debit = toColIdx(j.debitCol, maxCols);
    const credit = toColIdx(j.creditCol, maxCols);
    const amount = (debit >= 0 || credit >= 0) ? -1 : toColIdx(j.amountCol, maxCols);
    const dirMode = j.dirMode === "mirror" || j.dirMode === "direct" ? j.dirMode : "any";
    const skipPatterns = Array.isArray(j.skipPatterns)
      ? j.skipPatterns.map((x) => cleanStr(x, 60)).filter((x) => x.length >= 3).slice(0, 8)
      : [];

    return reply(req, {
      ok: true,
      model: res.model,
      mapping: {
        headerRow,
        date: toColIdx(j.dateCol, maxCols),
        amount,
        debit,
        credit,
        doc: toColIdx(j.docCol, maxCols),
        desc: toColIdx(j.descCol, maxCols),
        cp: toColIdx(j.cpCol, maxCols)
      },
      dirMode,
      skipPatterns,
      detectedParty: cleanStr(j.detectedParty, 120),
      summary: cleanStr(j.summary, 500)
    });
  }

  // --- MODE 2: Read PDF or scanned/photo reconciliation act via multimodal Gemini ---
  if (mode === "document") {
    if (!geminiKey) return reply(req, { error: "no_vision_key" }, 503);
    const f = body.file as { name?: string; media_type?: string; data?: string } | undefined;
    const mt = String(f?.media_type || "").toLowerCase();
    const b64 = String(f?.data || "").replace(/\s+/g, "");
    if (!ALLOWED_MIME.has(mt)) return reply(req, { error: "file_type" }, 400);
    if (!b64 || b64.length > MAX_FILE_B64) return reply(req, { error: "file_size" }, 400);

    const systemPrompt = `You are a meticulous Ukrainian accounting document reader. Extract EVERY individual financial operation row from this PDF or image of a reconciliation act (акт звірки), 1C report, or bank statement.
Return ONLY a valid JSON object with this exact schema:
{
  "summary": string (1-2 clear sentences in ${lang} stating what document this is, the period, company/counterparty names, and how many operations were found),
  "detectedParty": string (main counterparty name if shown, else ""),
  "dirMode": "any" | "mirror" | "direct" ("mirror" for counterparty reconciliation act; "direct" for own bank statement; otherwise "any"),
  "rows": [
    {
      "date": "YYYY-MM-DD",
      "amount": number (strictly positive decimal in UAH/currency, e.g. 2500.50),
      "dir": "D" | "C" | "IN" | "OUT" | "" ("D" for Debit, "C" for Credit, "IN" for income/+, "OUT" for expense/-),
      "doc": string (document number/type if shown, else ""),
      "cp": string (counterparty name if shown per row, else ""),
      "desc": string (short description/purpose, max 140 chars)
    }
  ]
}
Strict rules:
- Extract ONLY real transaction rows. DO NOT include opening balance (сальдо на початок / начальное сальдо), closing balance (сальдо на кінець), turnover totals (обороти / итого / всього / разом), or signature lines.
- If the document has two side-by-side Debit/Credit tables (company side vs counterparty side), extract from the primary populated side (usually the left table).
- Copy exact digits and kopecks — never round amounts!
- Format every date strictly as YYYY-MM-DD (years 2015..2032). If a row has no clear date or zero amount, omit it.
- Never invent rows that are not visibly present in the document.`;

    const parts = [
      { inlineData: { mimeType: mt, data: b64 } },
      { text: `File name: ${cleanStr(f?.name, 120)}. Extract all individual operation rows into JSON.` }
    ];

    let lastErr = "vision_failed";
    for (const model of GEMINI_DOC_MODELS) {
      const r = await callGemini(geminiKey, model, systemPrompt, parts, 8192);
      if (r.ok && r.text) {
        const parsed = extractJsonObject(r.text);
        if (parsed && Array.isArray(parsed.rows)) {
          const cleanRows = [];
          for (const raw of parsed.rows.slice(0, 600)) {
            if (!raw || typeof raw !== "object") continue;
            const row = raw as Record<string, unknown>;
            const date = validIsoDate(row.date);
            const amtNum = Number(String(row.amount ?? "").replace(/\s+/g, "").replace(",", "."));
            if (!date || !Number.isFinite(amtNum) || Math.abs(amtNum) <= 0) continue;
            const dirRaw = String(row.dir || "").toUpperCase();
            const dir = ["D", "C", "IN", "OUT"].includes(dirRaw) ? dirRaw : "";
            cleanRows.push({
              date,
              amount: Math.round(Math.abs(amtNum) * 100) / 100,
              dir,
              doc: cleanStr(row.doc, 60),
              cp: cleanStr(row.cp, 100),
              desc: cleanStr(row.desc, 160)
            });
          }
          const dirMode = parsed.dirMode === "mirror" || parsed.dirMode === "direct" ? parsed.dirMode : "any";
          return reply(req, {
            ok: true,
            model,
            summary: cleanStr(parsed.summary, 500),
            detectedParty: cleanStr(parsed.detectedParty, 120),
            dirMode,
            rows: cleanRows
          });
        }
        lastErr = "bad_json";
      } else {
        lastErr = r.error || "vision_failed";
      }
    }
    return reply(req, { error: "ai_unavailable", detail: lastErr }, 502);
  }

  // --- MODE 3: Explain discrepancies clearly using exact-kopeck hints + unmatched rows ---
  if (mode === "explain") {
    const summary = body.summary && typeof body.summary === "object" ? body.summary : null;
    const bankOnly = Array.isArray(body.bankOnly) ? body.bankOnly.slice(0, 45) : [];
    const extOnly = Array.isArray(body.extOnly) ? body.extOnly.slice(0, 45) : [];
    const hints = body.hints && typeof body.hints === "object" ? body.hints : {};
    const context = body.context && typeof body.context === "object" ? body.context : {};
    if (!summary) return reply(req, { error: "empty_summary" }, 400);

    const systemPrompt = `You are a senior Ukrainian accountant helping check a reconciliation between an Adonai bank statement and an uploaded external file/1C report.
Write everything in ${lang}.
Return ONLY a valid JSON object matching this exact schema:
{
  "overview": string (2-3 clear sentences summarizing the main reason for discrepancies and the overall picture),
  "groups": [
    {
      "kind": "split" | "fee" | "date_shift" | "direction" | "missing_in_bank" | "missing_in_file" | "other",
      "title": string (short clear heading, e.g. "Разбитые платежи (2 платежа в банке = 1 строка в файле)"),
      "details": string (concise factual explanation with exact dates and amounts in грн/₴ from the input data)
    }
  ],
  "nextSteps": [
    string (2 to 4 concrete practical next steps for the accountant)
  ]
}
Strict rules:
- Rely on the pre-verified exact-kopeck "hints" (splitPayments, wideDateShifts, likelyFees) for exact arithmetic — NEVER invent sums or hallucinate matches that are not in the data!
- Also notice if the user likely picked the wrong direction/account/period or forgot to filter by a single counterparty (e.g., if bankOnly has hundreds of unrelated counterparties while the file is for one supplier).
- Keep it calm, practical, concise, and 100% in plain human language with no IT jargon.`;

    const userText = JSON.stringify({
      context,
      summary,
      verifiedHints: hints,
      bankOnlySample: bankOnly,
      fileOnlySample: extOnly
    });

    const res = await runTextJson(geminiKey, groqKey, systemPrompt, userText, 2000);
    if (!res.ok || !res.json) return reply(req, { error: "ai_unavailable", detail: res.error }, 502);
    const j = res.json;
    const validKinds = new Set(["split", "fee", "date_shift", "direction", "missing_in_bank", "missing_in_file", "other"]);
    const groups = Array.isArray(j.groups)
      ? j.groups.slice(0, 8).map((g: unknown) => {
          const obj = (g && typeof g === "object" ? g : {}) as Record<string, unknown>;
          const kind = validKinds.has(String(obj.kind)) ? String(obj.kind) : "other";
          return {
            kind,
            title: cleanStr(obj.title, 140),
            details: cleanStr(obj.details, 700)
          };
        }).filter((g) => g.title || g.details)
      : [];
    const nextSteps = Array.isArray(j.nextSteps)
      ? j.nextSteps.slice(0, 5).map((s) => cleanStr(s, 240)).filter(Boolean)
      : [];

    return reply(req, {
      ok: true,
      model: res.model,
      overview: cleanStr(j.overview, 800),
      groups,
      nextSteps
    });
  }

  return reply(req, { error: "bad_mode" }, 400);
});
