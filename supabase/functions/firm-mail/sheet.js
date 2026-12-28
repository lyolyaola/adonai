/* Таблица из вложения письма: .xlsx и .xls (Excel 97–2003) прямо на сайте, без сторонних библиотек и без скачивания.
   Только значения: формулы, макросы, ссылки и картинки не выполняются и не читаются. Чужой файл — это данные.
   MailSheet.read(Uint8Array) -> [{ name, rows: [[текст, …], …], cut }] ; не таблица или испорчена — ошибка. */
(function (root) {
  const MAXR = 600, MAXC = 256, MAXB = 24e6, MAXS = 6;
  const pad = (n) => String(n).padStart(2, "0");
  const num = (v, z = 0) => { if (!isFinite(v)) return ""; const r = String(Math.round(v * 1e6) / 1e6), k = (r.split(".")[1] || "").length; return (k < z ? Number(r).toFixed(z) : r).replace(".", ","); };
  const zeros = (id, fmt) => fmt ? ((fmt.split(";")[0].match(/\.(0+)/) || [])[1] || "").length : id === 2 || id === 4 || id === 10 ? 2 : 0;   // 1С пишет суммы с двумя знаками
  // дата Excel: дни от 30.12.1899
  const day = (v) => { const d = new Date(Math.round((v - 25569) * 86400) * 1000); if (isNaN(d)) return num(v); const t = v % 1 ? ` ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` : "";
    return v < 1 ? t.trim() : `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}${t}`; };
  const isDay = (id, fmt) => id >= 14 && id <= 22 || id >= 45 && id <= 47 || !!fmt && /[dmyhs]/i.test(fmt.replace(/"[^"]*"|\[[^\]]*\]|\\./g, "")) && !/^general$/i.test(fmt);
  // пустые строки и столбцы по краям убрать
  function tidy(name, cells, cut) {
    const R = [...cells.keys()].sort((a, b) => a - b).filter((r) => cells.get(r).some((x) => x)), used = new Set();
    for (const r of R) cells.get(r).forEach((x, c) => { if (x) used.add(c); });
    const C = [...used].sort((a, b) => a - b);
    return { name, cut: !!cut, rows: R.map((r) => C.map((c) => cells.get(r)[c] || "")) };
  }
  const put = (cells, r, c, v) => { if (r >= MAXR || c >= MAXC || v === "") return r < MAXR; let a = cells.get(r); if (!a) cells.set(r, a = []); a[c] = String(v).replace(/\s+/g, " ").trim().slice(0, 300); return true; };

  /* ---------- .xlsx ---------- */
  async function xlsx(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength); let e = -1;
    for (let i = u8.length - 22; i >= 0 && i > u8.length - 66000; i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error("zip");
    const dir = new Map(); let p = dv.getUint32(e + 16, true), left = MAXB;
    for (let k = dv.getUint16(e + 10, true); k > 0 && dv.getUint32(p, true) === 0x02014b50; k--) {
      const n = dv.getUint16(p + 28, true), name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + n));
      dir.set(name.toLowerCase(), {   /* 1С называет файл SharedStrings.xml */ how: dv.getUint16(p + 10, true), size: dv.getUint32(p + 20, true), at: dv.getUint32(p + 42, true) });
      p += 46 + n + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
    }
    const text = async (name) => {
      const f = dir.get(name.toLowerCase()); if (!f) return "";
      const s = f.at + 30 + dv.getUint16(f.at + 26, true) + dv.getUint16(f.at + 28, true), raw = u8.subarray(s, s + f.size);
      if (!f.how) return new TextDecoder().decode(raw);
      if (f.how !== 8) throw new Error("zip_kind");
      const rd = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader(), dec = new TextDecoder(); let out = "";
      for (;;) { const { done, value } = await rd.read(); if (done) break; left -= value.length; if (left < 0) { rd.cancel(); throw new Error("too_big"); } out += dec.decode(value, { stream: true }); }   // «бомба»: маленький файл с огромным содержимым
      return out + dec.decode();
    };
    const un = (s) => s.replace(/&(#x?[0-9a-f]+|lt|gt|amp|quot|apos);/gi, (m, x) => { x = x.toLowerCase(); if (x[0] === "#") { const n = x[1] === "x" ? parseInt(x.slice(2), 16) : +x.slice(1); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ""; } return { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" }[x]; }).replace(/_x000D_/g, " ");
    const runs = (s) => un([...s.replace(/<rPh[\s\S]*?<\/rPh>/g, "").matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(""));
    const at = (s, k) => { const m = s.match(new RegExp("\\s" + k + '="([^"]*)"')); return m ? un(m[1]) : ""; };
    const wb = await text("xl/workbook.xml"); if (!wb) throw new Error("not_sheet");
    const rel = new Map([...(await text("xl/_rels/workbook.xml.rels")).matchAll(/<Relationship\s[^>]*>/g)].map((m) => [at(m[0], "Id"), at(m[0], "Target")]));
    const sst = [...(await text("xl/sharedStrings.xml")).matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map((m) => runs(m[1] || ""));
    const st = await text("xl/styles.xml"), fm = new Map([...st.matchAll(/<numFmt\s[^>]*>/g)].map((m) => [+at(m[0], "numFmtId"), at(m[0], "formatCode")]));
    const xf = [...((st.match(/<cellXfs[\s\S]*?<\/cellXfs>/) || [""])[0]).matchAll(/<xf\s[^>]*>/g)].map((m) => { const id = +at(m[0], "numFmtId"), f = fm.get(id); return isDay(id, f) ? -1 : zeros(id, f); });
    const out = [];
    for (const m of wb.matchAll(/<sheet\s[^>]*>/g)) {
      if (out.length >= MAXS || /hidden/i.test(at(m[0], "state"))) continue;
      const t = rel.get(at(m[0], "r:id")) || "", xml = await text(t[0] === "/" ? t.slice(1) : "xl/" + t), cells = new Map(); let cut = false, r = -1;
      for (const w of xml.matchAll(/<row(\s[^>]*)?>([\s\S]*?)<\/row>/g)) {
        r = at(w[1] || "", "r") ? +at(w[1], "r") - 1 : r + 1; let c = -1; if (r >= MAXR) { cut = true; break; }
        for (const x of w[2].matchAll(/<c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/c>)/g)) {
          const a = x[1] || "", ref = at(a, "r").match(/^[A-Z]+/); c = ref ? [...ref[0]].reduce((n, h) => n * 26 + h.charCodeAt(0) - 64, 0) - 1 : c + 1;
          const k = at(a, "t"), v = ((x[2] || "").match(/<v>([\s\S]*?)<\/v>/) || [])[1];
          const s = k === "s" ? sst[+v] || "" : k === "inlineStr" ? runs(x[2] || "") : v == null ? "" : k === "str" || k === "e" ? un(v) : k === "b" ? (v === "1" ? "да" : "нет") : xf[+at(a, "s")] === -1 ? day(+v) : num(+v, xf[+at(a, "s")] || 0);
          put(cells, r, c, s);
        }
      }
      const z = tidy(at(m[0], "name"), cells, cut); if (z.rows.length) out.push(z);
    }
    return out;
  }

  /* ---------- .xls: контейнер OLE и записи BIFF8 ---------- */
  function ole(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), ss = 1 << dv.getUint16(30, true), ms = 1 << dv.getUint16(32, true), END = 0xFFFFFFFA;
    if (ss !== 512 && ss !== 4096) throw new Error("ole");
    const off = (s) => (s + 1) * ss, fatS = []; let d = dv.getUint32(68, true);
    for (let i = 0; i < 109; i++) { const s = dv.getUint32(76 + i * 4, true); if (s < END) fatS.push(s); }
    for (let g = 0; d < END && g < 500; g++) { for (let i = 0; i < ss / 4 - 1; i++) { const s = dv.getUint32(off(d) + i * 4, true); if (s < END) fatS.push(s); } d = dv.getUint32(off(d) + ss - 4, true); }
    const next = (s) => { const f = fatS[Math.floor(s / (ss / 4))]; return f == null ? 0xFFFFFFFE : dv.getUint32(off(f) + (s % (ss / 4)) * 4, true); };
    const chain = (s) => { const a = [], seen = new Set(); while (s < END && !seen.has(s)) { seen.add(s); a.push(u8.subarray(off(s), off(s) + ss)); s = next(s); } return join(a); };
    const dir = chain(dv.getUint32(48, true)), D = new DataView(dir.buffer), list = [];
    for (let p = 0; p + 128 <= dir.length; p += 128) { const n = D.getUint16(p + 64, true); list.push({ name: new TextDecoder("utf-16le").decode(dir.subarray(p, p + Math.max(0, Math.min(n, 64) - 2))), kind: dir[p + 66], at: D.getUint32(p + 116, true), size: D.getUint32(p + 120, true) }); }
    const f = list.find((x) => x.kind === 2 && /^(Workbook|Book)$/i.test(x.name)); if (!f) throw new Error("not_sheet");
    if (f.size >= dv.getUint32(56, true)) return chain(f.at).subarray(0, f.size);
    const mini = chain(list[0].at), mf = chain(dv.getUint32(60, true)), M = new DataView(mf.buffer), a = [], seen = new Set(); let s = f.at;
    while (s < END && !seen.has(s) && s * 4 + 4 <= mf.length) { seen.add(s); a.push(mini.subarray(s * ms, s * ms + ms)); s = M.getUint32(s * 4, true); }
    return join(a).subarray(0, f.size);
  }
  const join = (a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
  function xls(u8) {
    const b = ole(u8).slice(), dv = new DataView(b.buffer), rec = []; const u2 = (p) => dv.getUint16(p, true), u4 = (p) => dv.getUint32(p, true);
    for (let p = 0; p + 4 <= b.length;) { const n = u2(p + 2); rec.push([u2(p), p + 4, Math.min(n, b.length - p - 4)]); p += 4 + n; }
    if (!rec.length || rec[0][0] !== 0x0809 || u2(rec[0][1]) !== 0x0600) throw new Error("old_xls");
    const lat = (p, n) => { let s = ""; for (let i = 0; i < n; i++) s += String.fromCharCode(b[p + i]); return s; }, wide = (p, n) => { let s = ""; for (let i = 0; i < n; i++) s += String.fromCharCode(u2(p + i * 2)); return s; };
    const str = (p, n) => b[p] & 1 ? wide(p + 1, n) : lat(p + 1, n);
    const rk = (v) => { let x; if (v & 2) x = v >> 2; else { const w = new DataView(new ArrayBuffer(8)); w.setUint32(0, v & 0xFFFFFFFC); x = w.getFloat64(0); } return v & 1 ? x / 100 : x; };
    const sheets = [], sst = [], fm = new Map(), xf = []; let i = 0;
    for (; i < rec.length && rec[i][0] !== 0x0A; i++) { const [t, p, n] = rec[i];
      if (t === 0x2F) throw new Error("locked");   // файл под паролем
      if (t === 0x85) sheets.push({ at: u4(p), hid: b[p + 4] & 3, kind: b[p + 5], name: str(p + 7, b[p + 6]) });
      else if (t === 0x41E) fm.set(u2(p), str(p + 4, u2(p + 2)));
      else if (t === 0xE0) xf.push(u2(p + 2));
      else if (t === 0xFC) {   // общие строки: строка может продолжиться в следующей записи, тогда признак ширины повторяется
        const seg = [[p + 8, p + n]]; while (rec[i + 1] && rec[i + 1][0] === 0x3C) { i++; seg.push([rec[i][1], rec[i][1] + rec[i][2]]); }
        let k = 0, q = seg[0][0]; const more = () => { while (q >= seg[k][1]) { if (++k >= seg.length) return false; q = seg[k][0]; } return true; };
        const skip = (x) => { while (x > 0 && more()) { const y = Math.min(x, seg[k][1] - q); q += y; x -= y; } };
        for (let c = u4(p + 4); c > 0 && more(); c--) {
          let len = u2(q); const g = b[q + 2]; q += 3; let rich = 0, ext = 0, w = g & 1, s = ""; if (g & 8) { rich = u2(q); q += 2; } if (g & 4) { ext = u4(q); q += 4; }
          while (len > 0) { if (q >= seg[k][1]) { if (++k >= seg.length) break; q = seg[k][0]; w = b[q++] & 1; } const y = Math.min(len, Math.floor((seg[k][1] - q) / (w ? 2 : 1))); if (y <= 0) { q = seg[k][1]; continue; } s += w ? wide(q, y) : lat(q, y); q += y * (w ? 2 : 1); len -= y; }
          sst.push(s); skip(rich * 4 + ext);
        }
      }
    }
    const pos = new Map(rec.map((r, k) => [r[1] - 4, k])), out = [], show = (x, v) => isDay(xf[x], fm.get(xf[x])) ? day(v) : num(v, zeros(xf[x], fm.get(xf[x])));
    for (const h of sheets) {
      if (h.hid || h.kind || out.length >= MAXS || !pos.has(h.at)) continue;
      const cells = new Map(); let cut = false, wait = null, deep = 0;
      for (let k = pos.get(h.at) + 1; k < rec.length; k++) { const [t, p, n] = rec[k];
        if (t === 0x0809) { deep++; continue; } if (t === 0x0A) { if (deep-- > 0) continue; break; } if (deep) continue;   // вложенная диаграмма
        if (t === 0x207 && wait) { put(cells, wait[0], wait[1], str(p + 2, u2(p))); wait = null; continue; }
        if (![0xFD, 0x203, 0x27E, 0xBD, 0x204, 0x06, 0x205].includes(t)) continue;
        const r = u2(p), c = u2(p + 2), x = u2(p + 4); if (r >= MAXR) { cut = true; continue; }
        if (t === 0xFD) put(cells, r, c, sst[u4(p + 6)] || ""); else if (t === 0x203) put(cells, r, c, show(x, dv.getFloat64(p + 6, true)));
        else if (t === 0x27E) put(cells, r, c, show(x, rk(dv.getInt32(p + 6, true))));
        else if (t === 0xBD) for (let j = 0; 4 + j * 6 + 6 <= n - 2; j++) put(cells, r, c + j, show(u2(p + 4 + j * 6), rk(dv.getInt32(p + 6 + j * 6, true))));
        else if (t === 0x204) put(cells, r, c, str(p + 8, u2(p + 6)));
        else if (t === 0x205) { if (!b[p + 7]) put(cells, r, c, b[p + 6] ? "да" : "нет"); }
        else if (u2(p + 12) === 0xFFFF) wait = b[p + 6] === 0 ? [r, c] : null; else put(cells, r, c, show(x, dv.getFloat64(p + 6, true)));
      }
      const z = tidy(h.name, cells, cut); if (z.rows.length) out.push(z);
    }
    return out;
  }
  async function read(u8) {
    if (u8[0] === 0x50 && u8[1] === 0x4B) return xlsx(u8);
    if (u8[0] === 0xD0 && u8[1] === 0xCF && u8[2] === 0x11) return xls(u8);
    throw new Error("not_sheet");
  }
  root.MailSheet = { read };
})(typeof window === "undefined" ? globalThis : window);

export const readSheet = globalThis.MailSheet.read;
