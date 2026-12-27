// Список пунктов для ИИ из справочника assets/donai.js: node build.mjs [--check]. Без данных фирмы.
import fs from 'node:fs'; import vm from 'node:vm';
const root = new URL('../../../', import.meta.url), w = {}; w.window = w; vm.runInNewContext(fs.readFileSync(new URL('assets/donai.js', root), 'utf8'), w);
const app = fs.readFileSync(new URL('assets/app.js', root), 'utf8'), nav = app.slice(app.indexOf('const NAV = ['), app.indexOf('const PERMS = ['));
const names = Object.fromEntries([...nav.matchAll(/\{ id: "(\w+)", name: ([^\n]*?), icon:/g)].map(([, id, n]) => [id, [...n.matchAll(/"([^"]*[А-Яа-яЁё][^"]*)"/g)].at(-1)[1]]));
const lines = w.Donai.items.filter((x) => !x.no).map((x) => { if (!names[x.s]) throw Error('нет в меню: ' + x.s); const t = x.name && x.name[0]; return `[[${x.id}]] ${names[x.s]}${t && t !== names[x.s] ? ' → ' + t : ''}: ${x.how[0]}`; });
const soon = w.Donai.items.filter((x) => x.no).map((x) => names[x.s]);
const out = `// Создано supabase/tests/donai/build.mjs из assets/donai.js, руками не править\nexport const NAV_V = ${JSON.stringify(w.Donai.v)};\nexport const NAV_LIST = ${JSON.stringify(lines.join('\n'))};\nexport const NAV_SOON = ${JSON.stringify(soon.join(', '))};\n`;
const f = new URL('supabase/functions/ai/nav.ts', root);
if (process.argv.includes('--check')) { const ok = fs.existsSync(f) && fs.readFileSync(f, 'utf8') === out; console.log((ok ? 'PASS' : 'FAIL') + ' | список для ИИ совпадает со справочником'); process.exit(ok ? 0 : 1); }
fs.writeFileSync(f, out); console.log('записано, пунктов ' + lines.length);
