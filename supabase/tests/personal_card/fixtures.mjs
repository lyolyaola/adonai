// выдуманные выписки: настоящий xlsx (zip со сжатием) и csv. Названия, суммы и номера придуманы.
import zlib from 'node:zlib';
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
export function xlsx(rows) {
  const ss = [], idx = (s) => { let i = ss.indexOf(s); if (i < 0) i = ss.push(s) - 1; return i; };
  const sheet = rows.map((r, y) => `<row r="${y + 1}">` + r.map((v, x) => v === '' ? '' : typeof v === 'number' ? `<c r="${String.fromCharCode(65 + x)}${y + 1}" s="1"><v>${v}</v></c>` : `<c r="${String.fromCharCode(65 + x)}${y + 1}" t="s"><v>${idx(v)}</v></c>`).join('') + '</row>').join('');
  const files = { 'xl/workbook.xml': `<?xml version="1.0"?><workbook xmlns:r="r"><sheets><sheet name="A" sheetId="1" r:id="rId7"/></sheets></workbook>`, 'xl/_rels/workbook.xml.rels': `<Relationships><Relationship Id="rId7" Type="t" Target="worksheets/sheet1.xml"/></Relationships>`,
    'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${sheet}</sheetData></worksheet>`, 'xl/sharedStrings.xml': `<sst>${ss.map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join('')}</sst>` };
  const parts = [], dir = []; let at = 0;
  for (const [n, body] of Object.entries(files)) {
    const name = Buffer.from(n), raw = Buffer.from(body), z = zlib.deflateRawSync(raw), h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(8, 8); h.writeUInt32LE(z.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(name.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(z.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, name, z); dir.push(c, name); at += 30 + name.length + z.length;
  }
  const d = Buffer.concat(dir), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(4, 8); e.writeUInt16LE(4, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, d, e]);
}
const H = ['Дата', 'Категорія', 'Картка', 'Опис операції', 'Сума в валюті картки', 'Валюта картки', 'Сума в валюті транзакції', 'Валюта транзакції', 'Залишок на кінець періоду', 'Валюта залишку'];
const r = (at, t, s, card = '5168 **** **** 0011', cur = 'UAH') => [at, 'Категорія', card, t, s, cur, s, cur, 98765.43, 'UAH'];
export const PERSONAL = ['АПТЕКА ОСОБИСТА', 'КІНОТЕАТР СІМЕЙНИЙ', 'Переказ на картку 4111 1111 1111 1111 Родич Таємний'];
export const ROWS = [['Виписка за період 01.12.2026 - 20.12.2026'], H,
  r('19.12.2026 12:10:00', PERSONAL[0], -345.67), r('18.12.2026 19:30:00', PERSONAL[1], -420), r('17.12.2026 08:00:00', PERSONAL[2], -1500),
  r('16.12.2026 09:05:00', 'Повернення. БУДМАГ ТЕСТ', 100), r('14.12.2026 11:00:00', 'СТО ТЕСТ', -640, '5168 **** **** 0022'), r('12.12.2026 10:00:00', 'БУДМАГ ТЕСТ', -900), r('12.12.2026 10:00:00', 'БУДМАГ ТЕСТ', -900),
  r('11.12.2026 09:00:00', 'Переказ на свою картку', -5000), r('07.12.2026 20:00:00', 'АЗС ПРИКЛАД', -300), r('05.12.2026 09:00:00', 'АЗС ПРИКЛАД', -1200.5), r('03.12.2026 13:00:00', 'СУПЕРМАРКЕТ ЗМІШАНИЙ', -1000), r('02.12.2026 13:00:00', 'HOTEL ABROAD', -50, '5168 **** **** 0011', 'EUR')];
export const CSV = '\ufeff"Дата i час операції","Деталі операції",MCC,"Сума в валюті картки (UAH)","Сума в валюті операції",Валюта,Курс\n"05.12.2026 09:00:00","АЗС ""ПРИКЛАД"", №5",5541,"-1 200,50",-1200.50,UAH,—\n"04.12.2026 08:00:00","Зі своєї картки",4829,1000.00,1000.00,UAH,—\n';
