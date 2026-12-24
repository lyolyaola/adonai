// Один запрос к настоящей функции приёма (milk-sheet/index.ts): вход — JSON {method, headers, body} в stdin, база — копия.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawnSync } from 'node:child_process'; import { pathToFileURL } from 'node:url';
const [db, src] = process.argv.slice(2), q = JSON.parse(fs.readFileSync(0, 'utf8'));
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-')), 'f.ts');
fs.writeFileSync(tmp, fs.readFileSync(src, 'utf8').replace(/^import .*npm:.*$/m, 'const createClient: any = null; declare const Deno: any;'));
const { handle } = await import(pathToFileURL(tmp));
const push = async (key, body) => {
  const f = tmp + '.sql', t = '$mk' + Math.floor(Math.random() * 1e9) + '$';
  fs.writeFileSync(f, `set role service_role; select public.milk_sheet_push('${key}', ${t}${JSON.stringify(body)}${t}::jsonb);`); fs.chmodSync(f, 0o644); fs.chmodSync(path.dirname(f), 0o755);
  const r = spawnSync('su', ['postgres', '-c', `psql -X -q -At -v ON_ERROR_STOP=1 -d ${db} -f ${f}`], { encoding: 'utf8', cwd: '/' });
  return r.status ? { data: null, error: r.stderr } : { data: JSON.parse(r.stdout.trim().split('\n').pop()), error: null };
};
const err = console.error; console.error = () => {};
const r = await handle(new Request('http://x/', { method: q.method, headers: q.headers, body: q.method === 'GET' ? undefined : q.body }), push); console.error = err;
fs.rmSync(path.dirname(tmp), { recursive: true }); process.stdout.write(JSON.stringify({ status: r.status, text: await r.text() }));
