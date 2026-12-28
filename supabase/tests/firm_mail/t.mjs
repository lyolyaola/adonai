// «PASS | имя» / «FAIL | имя | ожидали … | получили …»; без браузера и сети
let n = 0, bad = 0;
export const T = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want), ok = a === b; n++; bad += !ok; console.log(ok ? `PASS | ${name}` : `FAIL | ${name} | ожидали ${String(b).slice(0, 400)} | получили ${String(a).slice(0, 400)}`); };
export const done = () => { console.log(`ИТОГО: ${n - bad} из ${n}`); process.exit(bad || !n ? 1 : 0); };
