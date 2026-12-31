// node plan.mjs <assets/expdoc.js> < документы.json — делёж выдач так, как его показывает сайт
import fs from 'node:fs';
const s = fs.readFileSync(process.argv[2], 'utf8'), i = s.indexOf('function cashPlan(d)'), j = s.indexOf('function buildClientPacket');
if (i < 0) { console.log('нет'); process.exit(0); }
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const plan = new Function('num', s.slice(i, j) + '; return cashPlan;')(num);
console.log(JSON.stringify(JSON.parse(fs.readFileSync(0, 'utf8')).map((d) => plan(d).map((x) => [x.desk_id, x.amount, x.op_kind, x.receiver]))));
