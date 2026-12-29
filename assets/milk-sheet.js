// Текст скрипта для Google Apps Script и его настройки (MILK-SYNC-001). Владелец копирует их со страницы «Молочное сырьё → Сверка → Настроить».
// Ключ, номер таблицы и листы подставляет сайт в момент копирования: в репозитории их нет.
window.milkSheetCode=[`// Адонай: свежая копия таблицы «Молоко». Таблицу только читает, ничего в ней не меняет.
// Запустить один раз функцию start — дальше раз в час сам.
const URL = '__URL__', KEY = '__KEY__', FILE = '__FILE__', TABS = __TABS__;

function start() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'send').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('send').timeBased().everyHours(1).create();
  send();
}

function send() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    let sheets;
    try {
      const book = Sheets.Spreadsheets.get(FILE, { fields: 'properties.timeZone,sheets.properties(sheetId,title,gridProperties.columnCount)' });
      sheets = TABS.map(t => read(book, t));
    } catch (e) {
      post({ mode: 'fail', note: 'нет доступа к таблице или листу' });
      throw e;
    }
    const r = post({ mode: 'check', file: FILE, tabs: sheets.map(s => ({ gid: s.gid, rows: s.rows, last: s.last, digest: s.digest })) });
    sheets.filter(s => r.need.includes(s.gid)).forEach(s => {
      const x = post({ mode: 'load', file: FILE, gid: s.gid, cols: s.cols, rows: s.rows, kg: s.kg, digest: s.digest, data: s.data });
      console.log(s.name + ': ' + JSON.stringify(x));
    });
  } finally { lock.releaseLock(); }
}

// Лист целиком, только нужные столбцы: [номер строки, где формулы, значения]. Служба Sheets, а не SpreadsheetApp: той мало права «только читать»
function read(book, t) {
  const sh = book.sheets.map(s => s.properties).find(s => s.sheetId === t.gid);
  if (!sh) throw new Error('Нет листа ' + t.gid);
  const width = Math.min(Math.max.apply(null, t.cols) + 1, sh.gridProperties.columnCount), range = "'" + sh.title.replace(/'/g, "''") + "'!A:" + letter(width);
  const get = how => Sheets.Spreadsheets.Values.get(FILE, range, { valueRenderOption: how, dateTimeRenderOption: 'SERIAL_NUMBER' }).values || [];
  const isF = v => typeof v === 'string' && v.charAt(0) === '=', cell = (l, i, c) => l[i] && l[i][c] !== undefined && l[i][c] !== null ? l[i][c] : '';
  let values, formulas, height, same = false;
  // значения и формулы приходят двумя запросами: если между ними сдвинули строки, читаем заново
  for (let n = 0; n < 3 && !same; n++) {
    values = get('UNFORMATTED_VALUE'); formulas = get('FORMULA'); height = Math.max(1, values.length, formulas.length); same = true;
    for (let i = 0; i < height && same; i++) for (const c of t.cols) { const f = cell(formulas, i, c), v = cell(values, i, c); if (typeof f === 'number' && typeof v === 'number' && f !== v) { same = false; break; } }
  }
  let kg = 0, last = null;
  const today = Math.round((Date.parse(Utilities.formatDate(new Date(), book.properties.timeZone, 'yyyy-MM-dd') + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86400000);
  const data = Array.from({ length: height }, (_, i) => {
    let mask = 0;
    const out = t.cols.map(c => {
      if (isF(cell(formulas, i, c))) mask += Math.pow(2, c);
      const v = cell(values, i, c);
      if (v === '') return null;
      if (typeof v === 'number') return !isFinite(v) ? null : c === 1 ? Math.floor(v) : Math.round(v * 1e6) / 1e6;   // даты приходят числом дней
      return String(v).slice(0, 300);
    });
    if (i >= t.head) {
      const w = out[t.cols.indexOf(t.kg)], d = out[t.cols.indexOf(1)];
      if (typeof w === 'number') kg += w;
      if (typeof d === 'number' && d <= today && d > last && (t.kg === null || w !== null)) last = d;
    }
    while (out.length && out[out.length - 1] === null) out.pop();
    return [i + 1, mask].concat(out);
  });
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify([t.cols, data]), Utilities.Charset.UTF_8).map(b => ((b + 256) % 256).toString(16).padStart(2, '0')).join('');
  return { gid: t.gid, name: sh.title, cols: t.cols, rows: data.length, kg: Math.round(kg * 1000) / 1000, last: last, digest: digest, data: data };
}

function letter(n) { let s = ''; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; }

function post(body) {
  const r = UrlFetchApp.fetch(URL, { method: 'post', contentType: 'application/json', headers: { 'x-milk-key': KEY }, payload: JSON.stringify(body), muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error('Адонай не принял: ' + r.getResponseCode() + ' ' + r.getContentText().slice(0, 200));
  return JSON.parse(r.getContentText());
}
`,`{
  "timeZone": "Europe/Kiev",
  "exceptionLogging": "STACKDRIVER",
  "runtimeVersion": "V8",
  "dependencies": { "enabledAdvancedServices": [{ "userSymbol": "Sheets", "version": "v4", "serviceId": "sheets" }] },
  "oauthScopes": [
    "https://www.googleapis.com/auth/spreadsheets.readonly",
    "https://www.googleapis.com/auth/script.external_request",
    "https://www.googleapis.com/auth/script.scriptapp"
  ]
}
`];
