// Подразделения по порядку один-эс: группа, под ней её подразделения (Оля, 28.12.2026: «подразделения хочу чтоб подтягивались как проэкты (они там в иерархии)»).
// Одно и то же в черновиках дня (cash-grid.js) и в строке журнала (cash-fast.js). l — на сколько вложено, kids — есть ли вложенные, sub — группы над ним.
window.adonaiDeptTree = (L) => {
  const A = (L || []).map((d) => ({ id: d.id, name: String(d.name || "").trim(), up: d.up || "", l: 0, kids: 0, sub: "", ups: [] })), M = new Map(A.map((d) => [d.id, d])), K = new Map(), out = [], seen = new Set();
  A.forEach((d) => { if (d.up === d.id || !M.has(d.up)) d.up = ""; if (!K.has(d.up)) K.set(d.up, []); K.get(d.up).push(d); });
  const walk = (d, p) => { if (seen.has(d.id)) return; seen.add(d.id); d.ups = p ? [...p.ups, p.id] : []; d.l = d.ups.length; d.sub = p ? [p.sub, p.name].filter(Boolean).join(" › ") : ""; d.kids = (K.get(d.id) || []).length; out.push(d); (K.get(d.id) || []).forEach((x) => walk(x, d)); };
  K.forEach((x) => x.sort((a, b) => a.name.localeCompare(b.name, "ru", { numeric: true }))); (K.get("") || []).forEach((d) => walk(d, null)); A.forEach((d) => walk(d, null)); return out;
};
