// Список пунктов для ИИ из справочника assets/donai.js: node build.mjs [--check]. Без данных фирмы.
// Пишет functions/ai/nav.ts (вшитый запас) и assets/donai-nav.json (его функция читает с сайта, поэтому выпуск виден помощнику сразу).
import fs from 'node:fs'; import vm from 'node:vm';
const root = new URL(process.env.ROOT ? 'file://' + process.env.ROOT + '/' : '../../../', import.meta.url), w = {}; w.window = w; vm.runInNewContext(fs.readFileSync(new URL('assets/donai.js', root), 'utf8'), w);
const app = fs.readFileSync(new URL('assets/app.js', root), 'utf8'), nav = app.slice(app.indexOf('const NAV = ['), app.indexOf('const PERMS = ['));
const names = Object.fromEntries([...nav.matchAll(/\{ id: "(\w+)", name: ([^\n]*?), icon:/g)].map(([, id, n]) => [id, [...n.matchAll(/"([^"]*[А-Яа-яЁё][^"]*)"/g)].at(-1)[1]]));
const lines = w.Donai.items.filter((x) => !x.no).map((x) => { if (!names[x.s]) throw Error('нет в меню: ' + x.s); const t = x.name && x.name[0], s = w.Donai.src(x); if (!s) throw Error('нет источника: ' + x.id);
  return `[[${x.id}]] ${names[x.s]}${t && t !== names[x.s] ? ' → ' + t : ''}: ${x.how[0]} {${s[0]}; ${s[1]}; ${s[2] || 'не подключено'}}`; });
const soon = w.Donai.items.filter((x) => x.no).map((x) => names[x.s]), release = Math.max(...JSON.parse(fs.readFileSync(new URL('releases.json', root), 'utf8')).map((r) => r.v));
const J = JSON.stringify, list = lines.join('\n');
const skillsRaw = fs.readFileSync(new URL('assets/donai-skills.json', root), 'utf8');
const skillsObj = JSON.parse(skillsRaw);
if (!/^\d{4}-\d{2}-\d{2}\.\d{1,3}$/.test(String(skillsObj.v)) || !Array.isArray(skillsObj.skills) || !skillsObj.skills.length) throw Error('неверный assets/donai-skills.json');
if (/@gmail\.com|@ukr\.net|\bUA\d{10,}|Bearer |sk-ant|sbp_|\+380/i.test(skillsRaw)) throw Error('в assets/donai-skills.json найдены личные данные или секреты');
const files = { 'supabase/functions/ai/nav.ts': `// Создано supabase/tests/donai/build.mjs из assets/donai.js, руками не править\nexport const NAV_V = ${J(w.Donai.v)};\nexport const NAV_RELEASE = ${release};\nexport const NAV_LIST = ${J(list)};\nexport const NAV_SOON = ${J(soon.join(', '))};\n`,
  'assets/donai-nav.json': J({ v: w.Donai.v, release, list, soon: soon.join(', ') }) + '\n',
  'supabase/functions/ai/skills_pack.ts': `// Создано supabase/tests/donai/build.mjs из assets/donai-skills.json, руками не править\nexport const SKILLS_PACK = ${J(skillsObj)} as const;\n` };
if (process.argv.includes('--check')) { let bad = 0; for (const [f, out] of Object.entries(files)) { const u = new URL(f, root), ok = fs.existsSync(u) && fs.readFileSync(u, 'utf8') === out; if (!ok) bad = 1; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + f + ' совпадает со справочником и последним выпуском'); } process.exit(bad); }
for (const [f, out] of Object.entries(files)) fs.writeFileSync(new URL(f, root), out); console.log('записано, пунктов ' + lines.length + ', навыков ' + skillsObj.skills.length + ', выпуск ' + release);
