// Прогон очереди заглушкой: node send.mjs <база> <время> [режим]. Письма уходят только в память и в stdout теста.
import { execFileSync } from "node:child_process";
import { run, stub, Perm } from "../../functions/digest/run.js";
const [db, now, mode = ""] = process.argv.slice(2), lit = (s) => s == null ? "null" : `'${String(s).replace(/'/g, "''")}'`;
const q = (sql) => execFileSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", db, "-c", sql], { encoding: "utf8" }).trim();
const err = (code) => Object.assign(new Error("адрес e1@test.invalid недоступен"), { code });
const fail = { temp: () => err("ETIMEDOUT"), perm: () => Object.assign(new Perm("e1@test.invalid"), { code: "bad_address" }), second: (m, n) => n === 1 ? err("429") : null }[mode];
const box = stub(fail);
const out = await run({ site: "https://site.invalid/adonai/", send: mode === "crash" ? async () => { process.exit(9); } : box.send,
  next: async () => JSON.parse(q(`select app_private.digest_next(${lit(now)})`) || "null"),
  result: async (id, r, pid, code) => q(`select app_private.digest_result(${Number(id)}, ${lit(r)}, ${lit(pid)}, ${lit(code)}, ${lit(now)})`) });
console.log(JSON.stringify({ out, box: box.box }));
