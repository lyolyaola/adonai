// node plan.mjs <assets/expdoc.js> < документы.json — для каждого документа [непонятно ли, кому из какой кассы; делёж выдач], как на сайте
import fs from 'node:fs';
const s = fs.readFileSync(process.argv[2], 'utf8'), i = s.indexOf('function cashPlan(d)'), j = s.indexOf('function buildClientPacket');
if (i < 0 || !s.includes('function cashUnclear(d)')) { console.log('нет'); process.exit(0); }
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const f = new Function('num', s.slice(i, j) + '; return [cashUnclear, cashPlan];')(num);
console.log(JSON.stringify(JSON.parse(fs.readFileSync(0, 'utf8')).map((d) => [f[0](d), f[1](d).map((x) => [x.desk_id, x.amount, x.op_kind, x.receiver, x.contract || ''])])));
