/**
 * 買取日本 — 買取申込書 (buyback application form) PDF filler.
 *
 * Draws the customer's answers on top of the blank form (買取日本_買取申込書.pdf, A4 portrait), with an embedded
 * Japanese font. The form itself is never changed: it is used as the background of every page. Values that do not
 * fit are made smaller and wrapped; when there are more than 10 item rows, more pages are added (same background,
 * only the application number, date, name and the further item rows are filled in).
 * Left blank on purpose: 必要書類 boxes, the seal box (印) and 買取日本 社内用. 査定金額 / 合計 / 総合計 stay blank on the
 * application; the final-price form of a deal (Deals.gs) fills them from the agreed prices (item.price, data.total).
 *
 * This file is plain JavaScript with no Apps Script calls, so the same code is tested outside Apps Script.
 * appPdfBuild_(PDFLib, fontkit, templateBytes, fontBytes, data) → Promise<Uint8Array>
 */
var APP_PDF_H = 841.92;            // page height in points (A4 = 595.28 x 841.89; this form is 594.96 x 841.92)
var APP_PDF_ROWS = 10;             // item rows printed on one page
// boxes in points, measured from the top-left corner of the blank form (x0, x1, top, bottom)
var APP_PDF_BOX = {
  no:      [411, 566, 29.5, 45.5],       // 予約番号 → application number
  dateY:   [440, 485, 47.5, 63.5],       // 記入日: year / month / day (written before 年, 月, 日)
  dateM:   [497, 520, 47.5, 63.5],
  dateD:   [531, 554, 47.5, 63.5],
  kana:    [101, 254, 68.7, 82.7],       // フリガナ
  name:    [101, 254, 84, 103.5],        // お名前
  male:    [338.6, 347.1, 70.9, 79.5],   // 性別: 男 (circled)
  female:  [372.9, 381.5, 70.9, 79.5],   //       女 (circled)
  dobY:    [468, 503, 69, 82.5],         // 生年月日
  dobM:    [513, 529, 69, 82.5],
  dobD:    [539, 555, 69, 82.5],
  age:     [317, 392, 84, 103.5],        // 年齢 (before 歳)
  member:  [467.5, 566, 84, 103.5],      // 会員番号 → KN code
  tel:     [101, 254, 105, 130.5],       // 電話番号
  invoice: [324.5, 566, 105, 130.5],     // インボイス登録番号 (after the printed T)
  email:   [101, 254, 132, 145.5],       // E-mail
  zip1:    [327.5, 351.5, 132, 145.5],   // 〒 123
  zip2:    [361, 405, 132, 145.5],       //   － 4567
  addr:    [317, 566, 147, 171],         // 住所 (prefecture, city, street, building)
  jobOther:[117.6, 140, 159.5, 168.5],   // その他（　　　）
  jobAfter:[149, 254, 159.5, 168.5],     // used when the その他 text does not fit inside the brackets
  first:   [267.0, 275.6, 174.4, 183.0], // ご利用回数 □ 今回が初めて
  repeat:  [384.9, 393.5, 174.4, 183.0], //            □ 2回目以降
  bank:    [101, 216.5, 209, 223],       // 銀行名
  branchNo:[278.5, 367, 209, 223],       // 支店番号
  branch:  [429, 566, 209, 223],         // 支店名
  futsu:   [117.5, 126.1, 226.2, 234.7], // 口座種別 □ 普通
  toza:    [171.0, 179.6, 226.2, 234.7], //          □ 当座
  acct:    [278.5, 367, 224, 238],       // 口座番号
  holder:  [429, 566, 224, 238],         // 口座名義
  transfer:[121.6, 130.2, 582.4, 591.0], // 買取方法 □ 振込
  cash:    [175.1, 183.7, 582.4, 591.0]  //          □ 現金書留 (not offered on the website yet)
};
// occupation words printed on the form, circled for the chosen one (x0, x1, top, bottom)
var APP_PDF_JOB = { '会社員': [[102.2, 125.0, 149.2, 156.8]], '自営業': [[132.6, 155.4, 149.2, 156.8]], 'アルバイト': [[163.0, 200.9, 149.2, 156.8]],
  '学生': [[208.5, 223.7, 149.2, 156.8]], 'その他': [[231.3, 246.5, 149.2, 156.8], [102.2, 109.8, 160.4, 168.0]] };
// item table columns: 備考（JAN）, 仕様・IMEI, 商品名, 状態, 容量, [査定金額], 数量, [合計]
var APP_PDF_COL = { note: [30, 108.7], spec: [111.7, 210.7], name: [213.7, 313.5], cond: [316.5, 366.7], cap: [369.7, 415.5], price: [419, 462.5], qty: [477.7, 507], line: [510, 554.5] };
var APP_PDF_GRAND = [437, 554.5, 581, 593.5];   // 総合計 (before the printed 円)
var APP_PDF_ROW0 = 429.7, APP_PDF_ROWH = 15;

function appPdfClean_(s) {   // one line of plain text: no control characters, no characters the font cannot print well
  return String(s == null ? '' : s).normalize('NFKC').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028\u2029\ufeff]/g, ' ').replace(/[\ud800-\udfff]/g, '').replace(/\s+/g, ' ').trim();
}
/* split text into lines no wider than w at this size; Japanese text may break between any two characters,
   Latin words are kept together where they fit */
function appPdfWrap_(font, text, size, w) {
  const out = []; let line = '';
  const tokens = text.match(/[A-Za-z0-9@._\-+\/:]+|\s+|./g) || [];
  tokens.forEach(function (t) {
    if (/^\s+$/.test(t)) { if (line) line += ' '; return; }
    const tryLine = line + t;
    if (font.widthOfTextAtSize(tryLine, size) <= w) { line = tryLine; return; }
    if (line.trim()) { out.push(line.trim()); line = ''; }
    // a token longer than the box: break it by characters
    let part = '';
    for (const ch of t) {
      if (font.widthOfTextAtSize(part + ch, size) > w && part) { out.push(part); part = ch; } else part += ch;
    }
    line = part;
  });
  if (line.trim()) out.push(line.trim());
  return out;
}
/* write text inside a box: the largest size from max down to min that fits on one line, otherwise wrapped lines,
   otherwise the smallest size with as many lines as needed (the box is never overflowed sideways) */
function appPdfFit_(page, font, text, box, opt) {
  text = appPdfClean_(text); if (!text) return;
  opt = opt || {};
  const max = opt.max || 9, min = opt.min || 4.5, align = opt.align || 'left', valign = opt.valign || 'middle';
  const w = box[1] - box[0], h = box[3] - box[2];
  let size = max, lines = [text];
  for (size = max; size >= min; size -= 0.25) {
    if (font.widthOfTextAtSize(text, size) <= w && size * 1.15 <= h) { lines = [text]; break; }
    if (opt.oneLine) continue;
    const l = appPdfWrap_(font, text, size, w);
    if (l.length * size * 1.15 <= h) { lines = l; break; }
  }
  if (size < min) { size = min; lines = opt.oneLine ? [text] : appPdfWrap_(font, text, size, w); }
  if (opt.oneLine && font.widthOfTextAtSize(text, size) > w) size = Math.max(2.5, size * w / font.widthOfTextAtSize(text, size));
  const lh = size * 1.15, total = lines.length * lh;
  let top = valign === 'top' ? box[2] + 0.5 : box[2] + (h - total) / 2;
  lines.forEach(function (ln) {
    const lw = font.widthOfTextAtSize(ln, size);
    const x = align === 'right' ? box[1] - lw : align === 'center' ? box[0] + (w - lw) / 2 : box[0];
    // baseline: about 0.86 of the font size below the top of the line (BIZ UD Gothic)
    page.drawText(ln, { x: x, y: APP_PDF_H - (top + (lh - size) / 2 + size * 0.86), size: size, font: font, color: opt.color });
    top += lh;
  });
}
function appPdfCircle_(page, PDFLib, b) {   // ring around a printed word or a ✓ in a printed □
  page.drawEllipse({ x: (b[0] + b[1]) / 2, y: APP_PDF_H - (b[2] + b[3]) / 2, xScale: (b[1] - b[0]) / 2 + 2.2, yScale: (b[3] - b[2]) / 2 + 1.6,
    borderColor: PDFLib.rgb(0, 0, 0), borderWidth: 0.8 });
}
function appPdfTick_(page, PDFLib, b) {
  const x = b[0], y = APP_PDF_H - b[3], w = b[1] - b[0], h = b[3] - b[2], k = PDFLib.rgb(0, 0, 0);
  page.drawLine({ start: { x: x + w * 0.18, y: y + h * 0.5 }, end: { x: x + w * 0.42, y: y + h * 0.22 }, thickness: 1.1, color: k });
  page.drawLine({ start: { x: x + w * 0.42, y: y + h * 0.22 }, end: { x: x + w * 0.9, y: y + h * 0.92 }, thickness: 1.1, color: k });
}
/* item rows: one row per line of the application; a line with several IMEI / serial numbers becomes one row per unit */
function appPdfRows_(items) {
  const rows = [];
  (items || []).forEach(function (it) {
    const qty = Math.max(1, Number(it.qty) || 1), ids = (Array.isArray(it.ids) ? it.ids : []).filter(String);
    const mk = appPdfClean_(it.maker), md = appPdfClean_(it.model);
    const name = (mk && md.toLowerCase().indexOf(mk.toLowerCase()) === 0 ? md : [mk, md].filter(String).join(' ')) || appPdfClean_(it.name);
    const note = [it.color, it.acc, it.note].map(appPdfClean_).filter(String).join(' / ');
    const price = Math.max(0, Math.round(Number(it.price) || 0));
    const base = { note: note, name: name, cond: appPdfClean_(it.cond), cap: appPdfClean_(it.cap), price: price };
    if (ids.length > 1) {
      ids.forEach(function (id) { rows.push(Object.assign({}, base, { spec: id, qty: 1 })); });
      if (qty > ids.length) rows.push(Object.assign({}, base, { spec: '', qty: qty - ids.length }));
    } else rows.push(Object.assign({}, base, { spec: ids[0] || appPdfClean_(it.spec), qty: qty }));
  });
  return rows;
}
/* ---------- font trimming ----------
   pdf-lib's own subsetting (subset: true) writes broken glyph data, so it is not used. Instead the TrueType font is
   copied with every glyph this form does not need left empty (and without its signature and layout tables, so each
   character is drawn with its plain glyph): glyph numbers, metrics and the character map stay
   exactly as they were, so nothing can shift, and the embedded font is small instead of 3 MB. */
function appFontTrim_(bytes, text) {
  const src = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes, function (b) { return b & 255; });
  const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
  const u16 = function (o) { return dv.getUint16(o); }, u32 = function (o) { return dv.getUint32(o); };
  const nt = u16(4), tabs = {};
  for (let i = 0; i < nt; i++) { const r = 12 + i * 16; tabs[String.fromCharCode(src[r], src[r + 1], src[r + 2], src[r + 3])] = { off: u32(r + 8), len: u32(r + 12) }; }
  ['head', 'maxp', 'loca', 'glyf', 'cmap', 'hmtx'].forEach(function (t) { if (!tabs[t]) throw new Error('font: no ' + t + ' table'); });
  const longLoca = dv.getInt16(tabs.head.off + 50) === 1, ng = u16(tabs.maxp.off + 4);
  const loca = function (g) { return longLoca ? u32(tabs.loca.off + g * 4) : u16(tabs.loca.off + g * 2) * 2; };
  // character → glyph, from the Unicode cmap (format 12 covers every character, format 4 the common ones)
  const c = tabs.cmap.off; let f12 = -1, f4 = -1;
  for (let i = 0; i < u16(c + 2); i++) {
    const r = c + 4 + i * 8, pid = u16(r), eid = u16(r + 2), so = c + u32(r + 4), fmt = u16(so);
    if (fmt === 12 && (f12 < 0 || (pid === 3 && eid === 10))) f12 = so;
    if (fmt === 4 && (f4 < 0 || (pid === 3 && eid === 1))) f4 = so;
  }
  const gidOf = function (cp) {
    if (f12 >= 0) { const n = u32(f12 + 12); for (let i = 0; i < n; i++) { const r = f12 + 16 + i * 12, a = u32(r), b = u32(r + 4); if (cp >= a && cp <= b) return u32(r + 8) + cp - a; } return 0; }
    if (f4 < 0 || cp > 0xFFFF) return 0;
    const segX2 = u16(f4 + 6), ends = f4 + 14, starts = ends + segX2 + 2, deltas = starts + segX2, ranges = deltas + segX2;
    for (let i = 0; i < segX2 / 2; i++) {
      if (cp > u16(ends + i * 2)) continue;
      const st = u16(starts + i * 2); if (cp < st) return 0;
      const ro = u16(ranges + i * 2), de = dv.getInt16(deltas + i * 2);
      if (!ro) return (cp + de) & 0xFFFF;
      const g = u16(ranges + i * 2 + ro + (cp - st) * 2); return g ? (g + de) & 0xFFFF : 0;
    }
    return 0;
  };
  const keep = {};
  const add = function (g) {   // a composite glyph also needs the glyphs it is made of
    if (g >= ng || keep[g]) return; keep[g] = true;
    const a = tabs.glyf.off + loca(g), len = loca(g + 1) - loca(g);
    if (len <= 0 || dv.getInt16(a) >= 0) return;
    let p = a + 10, fl;
    do { fl = u16(p); add(u16(p + 2)); p += 4 + (fl & 1 ? 4 : 2) + (fl & 8 ? 2 : fl & 0x40 ? 4 : fl & 0x80 ? 8 : 0); } while (fl & 0x20);
  };
  add(0); for (const ch of String(text)) add(gidOf(ch.codePointAt(0)));
  // new glyf + loca (long offsets), same glyph numbers; unused glyphs have no outline
  let size = 0; for (let g = 0; g < ng; g++) if (keep[g]) size += (loca(g + 1) - loca(g) + 3) & ~3;
  const glyf = new Uint8Array(Math.max(4, size)), locaNew = new Uint8Array((ng + 1) * 4), lv = new DataView(locaNew.buffer);
  let pos = 0;
  for (let g = 0; g < ng; g++) {
    lv.setUint32(g * 4, pos);
    const a = tabs.glyf.off + loca(g), len = loca(g + 1) - loca(g);
    if (keep[g] && len > 0) { glyf.set(src.subarray(a, a + len), pos); pos += (len + 3) & ~3; }
  }
  lv.setUint32(ng * 4, pos);
  const out = {};
  Object.keys(tabs).forEach(function (t) { if (['DSIG', 'GSUB', 'GPOS', 'meta'].indexOf(t) < 0) out[t] = src.slice(tabs[t].off, tabs[t].off + tabs[t].len); });
  out.glyf = glyf.subarray(0, Math.max(4, pos)); out.loca = locaNew;
  const hv = new DataView(out.head.buffer, out.head.byteOffset, out.head.byteLength);
  hv.setInt16(50, 1); hv.setUint32(8, 0);   // long loca; checkSumAdjustment is set at the end
  // the font file: table directory, then each table padded to 4 bytes
  const tags = Object.keys(out).sort(), n = tags.length;
  let total = 12 + n * 16; tags.forEach(function (t) { total += (out[t].length + 3) & ~3; });
  const res = new Uint8Array(total), rv = new DataView(res.buffer);
  const sum = function (arr) { let s = 0; for (let i = 0; i < arr.length; i += 4) s = (s + ((arr[i] << 24) | ((arr[i + 1] || 0) << 16) | ((arr[i + 2] || 0) << 8) | (arr[i + 3] || 0))) >>> 0; return s; };
  let es = 0; while ((2 << es) <= n) es++;
  rv.setUint32(0, 0x00010000); rv.setUint16(4, n); rv.setUint16(6, 16 << es); rv.setUint16(8, es); rv.setUint16(10, n * 16 - (16 << es));
  let off = 12 + n * 16, headAt = 0;
  tags.forEach(function (t, i) {
    const r = 12 + i * 16; for (let k = 0; k < 4; k++) res[r + k] = t.charCodeAt(k);
    rv.setUint32(r + 4, sum(out[t])); rv.setUint32(r + 8, off); rv.setUint32(r + 12, out[t].length);
    if (t === 'head') headAt = off;
    res.set(out[t], off); off += (out[t].length + 3) & ~3;
  });
  rv.setUint32(headAt + 8, (0xB1B0AFBA - sum(res)) >>> 0);
  return res;
}
/* every character the PDF may print: the customer's answers (as typed and after NFKC normalisation) and fixed text */
function appPdfChars_(d) {
  const s = JSON.stringify(d || {}) + '0123456789,（）/ -・T';
  const set = {}; for (const ch of s + s.normalize('NFKC')) set[ch] = 1;
  return Object.keys(set).join('');
}
async function appPdfBuild_(PDFLib, fontkit, templateBytes, fontBytes, d) {
  const tpl = await PDFLib.PDFDocument.load(templateBytes);
  const doc = await PDFLib.PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(appFontTrim_(fontBytes, appPdfChars_(d)), { subset: false });
  const ink = PDFLib.rgb(0.05, 0.05, 0.1);
  const rows = appPdfRows_(d.items);
  const pages = Math.max(1, Math.ceil(rows.length / APP_PDF_ROWS));
  const bg = await doc.embedPage(tpl.getPages()[0]);
  const date = String(d.date || '').split('-');
  for (let p = 0; p < pages; p++) {
    const page = doc.addPage([bg.width, bg.height]);
    page.drawPage(bg, { x: 0, y: 0, width: bg.width, height: bg.height });
    const B = APP_PDF_BOX, put = function (k, v, o) { appPdfFit_(page, font, v, B[k], Object.assign({ color: ink }, o || {})); };
    put('no', d.id + (pages > 1 ? '（' + (p + 1) + '/' + pages + '）' : ''), { max: 10, oneLine: true });
    put('dateY', date[0], { align: 'right', oneLine: true }); put('dateM', String(+date[1] || ''), { align: 'right', oneLine: true }); put('dateD', String(+date[2] || ''), { align: 'right', oneLine: true });
    put('kana', d.kana, { max: 8 });
    put('name', d.name, { max: 11 });
    if (p === 0) {
      if (d.gender === '男') appPdfCircle_(page, PDFLib, B.male); else if (d.gender === '女') appPdfCircle_(page, PDFLib, B.female);
      const dob = String(d.dob || '').split('-');
      if (dob.length === 3) { put('dobY', dob[0], { align: 'right', oneLine: true }); put('dobM', String(+dob[1]), { align: 'right', oneLine: true }); put('dobD', String(+dob[2]), { align: 'right', oneLine: true }); }
      if (d.age !== '' && d.age != null) put('age', String(d.age), { align: 'right', oneLine: true, max: 10 });
      put('member', d.member, { oneLine: true });
      put('tel', d.tel, { max: 10, oneLine: true });
      put('invoice', String(d.invoice || '').replace(/^T/i, ''), { oneLine: true, max: 10 });
      put('email', d.email, { max: 8.5, oneLine: true });
      const zip = String(d.zip || '').replace(/\D/g, '');
      if (zip.length === 7) { put('zip1', zip.slice(0, 3), { align: 'center', oneLine: true }); put('zip2', zip.slice(3), { align: 'center', oneLine: true }); }
      put('addr', [d.addr1, d.addr2].map(appPdfClean_).filter(String).join(' '), { max: 9, min: 4.5 });
      (APP_PDF_JOB[d.job] || []).forEach(function (b) { appPdfCircle_(page, PDFLib, b); });
      if (d.job === 'その他' && d.jobOther) {
        const t = appPdfClean_(d.jobOther);
        if (font.widthOfTextAtSize(t, 5.5) <= B.jobOther[1] - B.jobOther[0]) put('jobOther', t, { max: 7, align: 'center', oneLine: true });
        else put('jobAfter', t, { max: 7, min: 4 });
      }
      if (d.visits === 'first') appPdfTick_(page, PDFLib, B.first); else if (d.visits === 'repeat') appPdfTick_(page, PDFLib, B.repeat);
      if (d.bank) {
        put('bank', d.bank.name); put('branchNo', d.bank.branchNo, { oneLine: true, max: 10 }); put('branch', d.bank.branch);
        if (d.bank.type === '普通') appPdfTick_(page, PDFLib, B.futsu); else if (d.bank.type === '当座') appPdfTick_(page, PDFLib, B.toza);
        put('acct', d.bank.no, { oneLine: true, max: 10 }); put('holder', d.bank.holder);
      }
      if (d.way === 'mail' || d.pay === 'bank') appPdfTick_(page, PDFLib, B.transfer);
    }
    if (d.total > 0 && p === pages - 1) appPdfFit_(page, font, Math.round(d.total).toLocaleString('ja-JP'), APP_PDF_GRAND, { color: ink, align: 'right', oneLine: true, max: 10 });
    rows.slice(p * APP_PDF_ROWS, (p + 1) * APP_PDF_ROWS).forEach(function (r, i) {
      const top = APP_PDF_ROW0 + i * APP_PDF_ROWH + 0.8, bot = top + APP_PDF_ROWH - 1.6, C = APP_PDF_COL;
      const cell = function (k, v, o) { appPdfFit_(page, font, v, [C[k][0], C[k][1], top, bot], Object.assign({ color: ink, max: 7, min: 3.5 }, o || {})); };
      cell('note', r.note); cell('spec', r.spec, { oneLine: true }); cell('name', r.name); cell('cond', r.cond, { align: 'center' }); cell('cap', r.cap, { align: 'center' });
      cell('qty', String(r.qty), { align: 'center', oneLine: true, max: 8 });
      if (r.price > 0) { cell('price', r.price.toLocaleString('ja-JP'), { align: 'right', oneLine: true, max: 8 }); cell('line', (r.price * r.qty).toLocaleString('ja-JP'), { align: 'right', oneLine: true, max: 8 }); }
    });
  }
  doc.setTitle('買取申込書 ' + d.id); doc.setAuthor('買取日本'); doc.setCreator('買取日本 受付リレー'); doc.setProducer('買取日本');
  return await doc.save();
}
if (typeof module !== 'undefined') module.exports = { appPdfBuild_: appPdfBuild_, appPdfRows_: appPdfRows_ };
