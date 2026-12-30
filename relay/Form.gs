/* Filled-in 買取申込書 (A4 PDF) for every new buyback application (mail-in and store visit).
   handleOrder_ (Bot.gs) calls queueFilledForm_ right after the order row is written. It only stores a small job (script property
   FFQ_<order number>); a one-minute timer (formPdfRun, installed once with setupFormTrigger) builds the PDF, so the customer never waits for it.
   The PDF has the sections of the blank 買取日本_買取申込書.pdf (name, address, bank account, items, amounts, confirmation text, 社内用 box).
   It is built in a temporary spreadsheet and exported as A4 (same method as the monthly Excel report, so no new Google permission),
   then saved in a PRIVATE Drive folder, to be printed from Drive or by an email-print address once a printer is connected.
   The PDF holds the full bank account number and address: the folder is never shared. A failure here never stops an order.
   Printing: the tab プリンター has one row per store with the printer's own e-mail address (Epson Connect "Email Print", HP ePrint and
   the like: a PDF mailed there comes out on paper). Mail-in orders print at the main office (first row), store orders at their store.
     - mail-in and booked store visits: when the order is placed
     - every store order: when the price is accepted (or closed with ⚡), with the final amount
   An address prints real forms only after its test page was confirmed (/printtest, then the button), so a typing mistake can never
   mail a customer's bank details to a stranger; a changed address has to be confirmed again.
   Script property FORM_PDF=off stops it. FORM_FOLDER_ID is set by itself.
   Editor functions: setupFormTrigger() once; formPdfTest() makes a sample with made-up data; formPdfFor('KT-…') rebuilds an existing order. */

const FF_FOLDER_NAME = '買取日本 記入済み買取申込書（非公開・共有しないでください）';
const FF_ROWS = 10;   // item rows on the form; more items make the table longer (a second page)
const FF_COLS = 24, FF_W = 29;   // 24 columns of 29 px = the printable width of A4 at 0.4 inch margins

function ffFolder_() {
  let f = null; const id = prop_('FORM_FOLDER_ID');
  if (id) { try { f = DriveApp.getFolderById(id); if (f.isTrashed()) f = null; } catch (e) { f = null; } }
  if (!f) { f = DriveApp.createFolder(FF_FOLDER_NAME); props_().setProperty('FORM_FOLDER_ID', f.getId()); }
  if (f.getSharingAccess() !== DriveApp.Access.PRIVATE) f.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
  return f;
}
function ffYen_(n) { n = Number(n) || 0; return n ? String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + ' 円' : '円'; }
function ffBox_(on) { return on ? '☑' : '□'; }

/* d: { id, at, name, kana, tel, email, zip, addr, code, repeat, way, when, note, idType, idFiles,
        bank: { name, branch, type, no, holder } | null, items: [{ rjp, name, label, qty, unit }], total } */
function ffBuild_(d) {
  const ops = [], heights = [], borders = []; let r = 1;
  const add = function (c1, c2, t, k) { ops.push({ r: r, c1: c1, c2: c2, t: t == null ? '' : String(t), k: k || 'v' }); };
  const row = function (h) { heights.push([r, h]); r++; };

  // title and header
  add(1, 12, '買取日本', 'title'); add(14, 17, '予約番号', 'l'); add(18, 24, d.id, 'v'); row(30);
  add(1, 12, '買 取 申 込 書', 'sub'); add(14, 17, '記入日', 'l'); add(18, 24, d.at, 'v'); row(22);
  borders.push([1, 14, 2, 24]);
  row(6);

  // customer
  let s = r;
  add(1, 3, 'フリガナ', 'l'); add(4, 12, d.kana, 'v'); add(13, 15, '性別', 'l'); add(16, 24, '男　・　女', 'c'); row(22);
  add(1, 3, 'お名前', 'l'); add(4, 12, d.name, 'vb'); add(13, 15, '生年月日', 'l'); add(16, 24, '　　　　年　　　　月　　　　日', 'v'); row(26);
  add(1, 3, '電話番号', 'l'); add(4, 12, d.tel, 'v'); add(13, 15, '年齢', 'l'); add(16, 24, '　　　　　　　　　　歳', 'v'); row(22);
  add(1, 3, 'E-mail', 'l'); add(4, 12, d.email, 'v'); add(13, 15, '会員番号', 'l'); add(16, 24, d.code, 'v'); row(22);
  add(1, 3, '住所', 'l'); add(4, 24, (d.zip ? '〒' + d.zip + '　' : '') + (d.addr || ''), 'vw'); row(30);
  add(1, 3, '職業', 'l'); add(4, 12, '会社員・自営業・アルバイト・学生・その他（　　　）', 'small1'); add(13, 15, 'インボイス登録番号', 'l'); add(16, 24, 'T', 'v'); row(26);
  add(1, 6, '買取日本のご利用回数', 'l'); add(7, 24, ffBox_(!d.repeat) + ' 今回が初めて（新規）　　　　' + ffBox_(d.repeat) + ' 2回目以降', 'v'); row(22);
  borders.push([s, 1, r - 1, FF_COLS]);

  // bank
  add(1, 24, '振込をご希望の場合　※振込をご希望の場合は、必ず口座情報をご記入ください。', 'bar'); row(18);
  s = r; const bk = d.bank || {};
  add(1, 3, '銀行名', 'l'); add(4, 8, bk.name, 'v'); add(9, 11, '支店番号', 'l'); add(12, 16, '', 'v'); add(17, 19, '支店名', 'l'); add(20, 24, bk.branch, 'v'); row(24);
  add(1, 3, '口座種別', 'l'); add(4, 8, ffBox_(/普通/.test(bk.type || '')) + ' 普通　・　' + ffBox_(/当座/.test(bk.type || '')) + ' 当座', 'v');
  add(9, 11, '口座番号', 'l'); add(12, 16, bk.no, 'vb'); add(17, 19, '口座名義', 'l'); add(20, 24, bk.holder, 'v'); row(24);
  add(1, 3, '必要書類', 'l');
  add(4, 24, '※初回のみ、下記書類のどちらか1つ（原本）の添付が必要となります。\n□ 住民票の写し（原本）　　□ 印鑑登録証明書（原本）\n' +
    '※2回目以降のご利用の際は、下記いずれかの身分証のコピーのみの添付で振込対応が可能です。（振込手数料は2回目以降に限り買取日本が負担いたします）\n' +
    '□ 身分証明書のコピー（表裏）　□ マイナンバーカードのコピー（表面のみ）　□ 運転免許証のコピー（表裏）\n□ パスポートのコピー（写真面・住所記載面）　□ 在留カードのコピー（表裏）', 'small'); row(64);
  borders.push([s, 1, r - 1, FF_COLS]);

  // cash registered mail
  add(1, 24, '現金書留をご希望の場合', 'bar'); row(18);
  s = r;
  add(1, 3, '必要書類', 'l');
  add(4, 24, '※下記書類のいずれか1つのコピーの添付が必要となります。\n※50万円ごとに手数料一律2,000円をお客様にご負担いただき、査定金額から差し引いて送金いたします。\n※身分証に記載の住所へ現金書留にて送金いたします。\n' +
    '□ 運転免許証のコピー（裏面に記載がない場合は表面のみ）　□ 日本国パスポートのコピー（写真面・住所記載面）\n□ マイナンバーカードのコピー（表面のみ）　□ 官公庁発行の身分証のコピー（住所記載のあるもの）', 'small'); row(64);
  borders.push([s, 1, r - 1, FF_COLS]);

  // items
  add(1, 24, d.final ? '買取商品　（買取金額はお客様の承諾済みです）' : '買取商品　（査定金額は上限です。検品後に確定します）', 'bar'); row(18);
  s = r;
  add(1, 3, '備考（JAN）', 'th'); add(4, 6, '仕様・IMEI', 'th'); add(7, 12, '商品名', 'th'); add(13, 15, '状態', 'th'); add(16, 17, '容量', 'th'); add(18, 20, '査定金額', 'th'); add(21, 21, '数量', 'th'); add(22, 24, '合計', 'th'); row(18);
  const n = Math.max(FF_ROWS, d.items.length);
  for (let i = 0; i < n; i++) {
    const it = d.items[i];
    if (it) {
      const m = /(\d+(?:\.\d+)?\s?(?:GB|TB))/i.exec(it.label || '');
      const cap = m ? m[1] : '', cond = (it.label || '').replace(m ? m[0] : '', '').replace(/^[\s\/・,、]+|[\s\/・,、]+$/g, '');
      add(1, 3, it.rjp, 'small1'); add(4, 6, '', 'v'); add(7, 12, it.name, 'item'); add(13, 15, cond, 'item'); add(16, 17, cap, 'itemc'); add(18, 20, ffYen_(it.unit), 'num'); add(21, 21, it.qty, 'itemc'); add(22, 24, ffYen_(it.unit * it.qty), 'num');
    } else { add(1, 3, '', 'v'); add(4, 6, '', 'v'); add(7, 12, '', 'v'); add(13, 15, '', 'v'); add(16, 17, '', 'v'); add(18, 20, '円', 'num'); add(21, 21, '', 'v'); add(22, 24, '円', 'num'); }
    row(24);
  }
  add(1, 3, '買取方法', 'l'); add(4, 16, ffBox_(!!d.bank) + ' 振込　　　　' + ffBox_(false) + ' 現金書留' + (d.way === '店頭買取' ? '　　（店頭買取）' : ''), 'v'); add(17, 19, '総合計', 'l'); add(20, 24, ffYen_(d.total), 'numb'); row(24);
  borders.push([s, 1, r - 1, FF_COLS]);
  add(1, 24, '※書ききれない場合は、裏面にご記入ください。', 'note'); row(14);

  // confirmation text
  add(1, 24, '確認事項', 'bar'); row(18);
  add(1, 24,
    '・18歳未満の方は、保護者の方がご記入された保護者同意書を同封してください。\n・ご本人確認のため、身分証を確認いたします（確認できない場合はお取引できません）。\n' +
    '・買取商品が買取日本に到着するまでに生じた故障・破損・紛失につきましては、買取日本は一切の責任を負いません。\n・不正転売目的で入手された商品の買取はいたしかねます。何卒ご了承ください。\n' +
    '・おまかせロック等が設定されている携帯端末はお取引できません。SIMカード・FOMAカード・au ICカード等の各SIMカードは、必ず抜いてからお送りください。\n' +
    '・強制解約・契約中・盗品・偽造等による不正契約の端末、および割賦販売契約で残債が残っている携帯端末は買取できません。\n・買取成立後（お振込・現金書留送付後）のキャンセル・ご返品はできませんので、ご注意ください。\n・日本国内で免税購入された商品はお取引できません。', 'small'); row(104);
  add(1, 24, '買取日本（株式会社ROYAL JAPAN）　郵送先：〒171-0021 東京都豊島区西池袋1-10-2 日高503 買取日本 宛　TEL：03-5927-8278　古物商許可番号：305501407894', 'shop'); row(16);

  // accepted at the store: the customer signs here
  if (d.final && d.way === '店頭買取') {
    s = r; add(1, 3, 'ご署名', 'l'); add(4, 14, '', 'v'); add(15, 17, '日付', 'l'); add(18, 24, '　　　　年　　　月　　　日', 'v'); row(32);
    borders.push([s, 1, r - 1, FF_COLS]);
  }

  // staff box
  add(1, 24, '社内用', 'bar'); row(18);
  s = r;
  add(1, 3, '追跡番号', 'l'); add(4, 10, '', 'v'); add(11, 13, '入力者', 'l'); add(14, 17, '', 'v'); add(18, 20, '確認者', 'l'); add(21, 24, '　　　　　　印', 'v'); row(26);
  add(1, 3, '受付情報', 'l');
  add(4, 24, (d.final ? '買取金額 ' + yen_(d.total) + ' 承諾済み（' + d.agreed + '）　／　' : '') + (d.way === '郵送買取' ? '郵送買取　発送予定: ' : '店頭買取（' + (d.store || '') + '）　ご来店: ') + (d.when || '') + '　／　本人確認: ' + (d.idType ? d.idType + (d.idFiles ? '（写真' + d.idFiles + '枚・サイト提出）' : '') : '（未提出）') + (d.note ? '　／　備考: ' + d.note : ''), 'small'); row(40);
  borders.push([s, 1, r - 1, FF_COLS]);

  const total = r - 1;
  const ss = SpreadsheetApp.create('申込書（一時）');
  try {
    const sh = ss.getSheets()[0];
    if (sh.getMaxRows() > total) sh.deleteRows(total + 1, sh.getMaxRows() - total);
    if (sh.getMaxColumns() > FF_COLS) sh.deleteColumns(FF_COLS + 1, sh.getMaxColumns() - FF_COLS);
    sh.setColumnWidths(1, FF_COLS, FF_W);
    const all = sh.getRange(1, 1, total, FF_COLS);
    all.setNumberFormat('@').setFontSize(9).setVerticalAlignment('middle').setHorizontalAlignment('left').setWrap(true).setFontColor('#000000');
    const grid = []; for (let i = 0; i < total; i++) { grid.push(new Array(FF_COLS).fill('')); }
    ops.forEach(function (o) { grid[o.r - 1][o.c1 - 1] = o.t; });
    all.setValues(grid);
    heights.forEach(function (h) { sh.setRowHeight(h[0], h[1]); });
    ops.forEach(function (o) { if (o.c2 > o.c1) sh.getRange(o.r, o.c1, 1, o.c2 - o.c1 + 1).merge(); });
    const A = function (o) { return sh.getRange(o.r, o.c1, 1, o.c2 - o.c1 + 1).getA1Notation(); };
    const by = function (kinds) { return ops.filter(function (o) { return kinds.indexOf(o.k) >= 0; }).map(A); };
    const apply = function (kinds, fn) { const l = by(kinds); if (l.length) fn(sh.getRangeList(l)); };
    apply(['l', 'th'], function (l) { l.setBackground('#EDEDED').setFontWeight('bold').setFontSize(8).setHorizontalAlignment('center'); });
    apply(['bar'], function (l) { l.setBackground('#3A3A3A').setFontColor('#FFFFFF').setFontWeight('bold').setFontSize(9); });
    apply(['title'], function (l) { l.setFontSize(20).setFontWeight('bold').setFontColor('#C8102E'); });
    apply(['sub'], function (l) { l.setFontSize(13).setFontWeight('bold'); });
    apply(['vb'], function (l) { l.setFontSize(10).setFontWeight('bold'); });
    apply(['c', 'itemc'], function (l) { l.setHorizontalAlignment('center'); });
    apply(['num'], function (l) { l.setHorizontalAlignment('right').setFontSize(8); });
    apply(['numb'], function (l) { l.setHorizontalAlignment('right').setFontSize(11).setFontWeight('bold'); });
    apply(['item'], function (l) { l.setFontSize(8); });
    apply(['small'], function (l) { l.setFontSize(7).setVerticalAlignment('top'); });
    apply(['small1'], function (l) { l.setFontSize(7); });
    apply(['note'], function (l) { l.setFontSize(7); });
    apply(['shop'], function (l) { l.setFontSize(7).setFontWeight('bold'); });
    borders.forEach(function (b) { sh.getRange(b[0], b[1], b[2] - b[0] + 1, b[3] - b[1] + 1).setBorder(true, true, true, true, true, true, '#222222', SpreadsheetApp.BorderStyle.SOLID); });
    SpreadsheetApp.flush();
    const url = 'https://docs.google.com/spreadsheets/d/' + ss.getId() + '/export?format=pdf&size=A4&portrait=true&fitw=true&gridlines=false&printtitle=false&sheetnames=false&pagenum=UNDEFINED&attachment=false' +
      '&top_margin=0.4&bottom_margin=0.4&left_margin=0.4&right_margin=0.4&horizontal_alignment=CENTER&gid=' + sh.getSheetId();
    const res = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) throw new Error('pdf export ' + res.getResponseCode());
    return res.getBlob();
  } finally { try { DriveApp.getFileById(ss.getId()).setTrashed(true); } catch (e) { /* the temporary sheet is only clutter */ } }
}

function ffSave_(d) {
  const folder = ffFolder_(), name = '買取申込書_' + d.id + '_' + String(d.name || '').replace(/[\\\/:*?"<>|\s]+/g, '') + '.pdf';
  const old = folder.getFilesByName(name); while (old.hasNext()) old.next().setTrashed(true);   // a resent order replaces its own file
  return folder.createFile(ffBuild_(d).setName(name));
}
function ffDate_() { const t = today_().split('/'); return t[0] + '年' + Number(t[1]) + '月' + Number(t[2]) + '日'; }

// called by handleOrder_ right after the order row is written: stores a small job, never throws
function queueFilledForm_(id, o, items, total, who) {
  try {
    if (prop_('FORM_PDF') === 'off') return;
    const za = /^〒\s*(\d{3})-?(\d{4})\s*(.*)$/.exec(o.addr || '');
    let repeat = false;   // returning customer = an earlier row with the same e-mail in the 注文 tab (this order is already written there)
    try {
      const em = String(o.email || '').toLowerCase();
      if (em) { const rows = ordersTab_().getDataRange().getValues(); for (let i = 1; i < rows.length; i++) { if (String(rows[i][0]) !== id && String(rows[i][5] || '').toLowerCase() === em) { repeat = true; break; } } }
    } catch (e) { /* first-time is the safe default */ }
    const d = {
      id: id, pr: 1, store: o.way === '店頭買取' ? o.addr : '', at: ffDate_(), name: o.name, kana: o.kana, tel: o.tel, email: o.email, zip: za ? za[1] + '-' + za[2] : '', addr: za ? za[3] : (o.way === '店頭買取' ? '' : o.addr),
      code: (who && who.code) || '', repeat: repeat, way: o.way, when: o.when, note: o.note, idType: o.idDoc ? o.idDoc.type : '', idFiles: o.idDoc ? o.idDoc.files.length : 0,
      bank: o.bank ? { name: o.bank.name, branch: o.bank.branch, type: o.bank.type, no: o.bank.no, holder: o.bank.holder } : null,
      items: items.slice(0, 30).map(function (it) { return { rjp: it.rjp, name: it.name, label: it.label, qty: it.qty, unit: it.unit }; }), total: total
    };
    let json = JSON.stringify(d); if (json.length > 8800) { d.note = String(d.note || '').slice(0, 100); d.items = d.items.slice(0, 15); json = JSON.stringify(d); }
    props_().setProperty('FFQ_' + id, json);
  } catch (err) { console.error('form queue', err); }
}

// the price was accepted: the form is made again from the sheet with the final amount, and printed. Replaces a job still waiting.
function queueFinalForm_(id) { if (prop_('FORM_PDF') !== 'off') props_().setProperty('FFQ_' + id, JSON.stringify({ id: id, load: 1, pr: 1, now: 1 })); }
function reprintForm_(id) {
  if (prop_('FORM_PDF') === 'off') return 'FORM_PDF = off';
  if (!limit_('rp:' + id, 3, 600)) return '少し待ってからお試しください / Please wait a little';
  props_().setProperty('FFQ_' + id, JSON.stringify({ id: id, load: 1, pr: 1 })); return '';
}

// timer (every minute): builds the waiting PDFs, prints them, then tells the staff chat where each one is
function formPdfRun() { formJobs_(); }
// only: this order's job; soon: only jobs that somebody is waiting for at the counter. A job is claimed under the lock and built outside it,
// so the chat and Telegram never wait for a PDF.
function formJobs_(only, soon) {
  const props = props_(), lock = LockService.getScriptLock(), jobs = [], t = Date.now(); if (!lock.tryLock(5000)) return;
  try {
    const all = props.getProperties();
    Object.keys(all).forEach(function (k) {
      if (k.indexOf('FFW_') === 0) {   // claimed more than 7 minutes ago: that run was cut off
        let w = null; try { w = JSON.parse(all[k]); } catch (e) { /* broken job */ }
        if (!w || t - w.t > 420000) { props.deleteProperty(k); if (w && (w.a || 0) < 3) { w.a = (w.a || 0) + 1; props.setProperty('FFQ_' + k.slice(4), JSON.stringify(w)); } }
        return;
      }
      if (k.indexOf('FFQ_') !== 0 || jobs.length >= 3 || (only && k !== 'FFQ_' + only)) return;
      let d = null; try { d = JSON.parse(all[k]); } catch (e) { /* broken job */ }
      if (soon && !(d && d.now)) return;
      props.deleteProperty(k); if (!d || !d.id) return;
      d.t = t; props.setProperty('FFW_' + d.id, JSON.stringify(d)); jobs.push(d);
    });
  } finally { lock.releaseLock(); }
  jobs.forEach(function (j) {
    try {
      const d = j.load ? ffFromSheet_(j.id) : j;
      if (!j.url) { const f = ffSave_(d); j.url = f.getUrl(); j.file = f.getId(); }
      const pr = j.pr ? ffPrint_(d, j.file) : null;
      props.deleteProperty('FFW_' + j.id);
      if (pr && pr.ok && d.final) { try { chatAdd_(d.id, 'システム', 'print', ''); } catch (e) { console.error('print row', e); } }
      try { tgSend_((pr && pr.ok ? '🖨 買取申込書を印刷に送りました / Sent to the printer: ' + pr.name : '📄 記入済み買取申込書（A4・PDF）を保存しました' + (pr ? '\n⚠️ 印刷していません / Not printed: ' + pr.why : '')) + '\n' + d.id + ' / ' + d.name + (d.final ? ' / ' + yen_(d.total) + '（承諾済み）' : '') + '\n' + j.url + '\n（非公開フォルダ）',
        undefined, { inline_keyboard: [[{ text: '🖨 もう一度印刷 / Print again', callback_data: 'rp|' + d.id }]] }); } catch (e) { /* the file is saved either way */ }
    } catch (err) {
      console.error('filled form', j.id, err); props.deleteProperty('FFW_' + j.id);
      j.a = (j.a || 0) + 1;
      if (j.a >= 3) { try { tgSend_('⚠️ 申込書PDFを作れませんでした / The form could not be made: ' + j.id, undefined, { inline_keyboard: [[{ text: '🖨 もう一度 / Try again', callback_data: 'rp|' + j.id }]] }); } catch (e) { /* nothing more to do */ } }
      else if (!props.getProperty('FFQ_' + j.id)) props.setProperty('FFQ_' + j.id, JSON.stringify(j));
    }
  });
}

/* ---------- A4 printers, one per store ---------- */
const PRINTER_HEAD = ['店舗', 'プリンターのメールアドレス', '状態', '確認済みアドレス（自動）', '最終印刷（自動）'];
const PRINTER_ROWS = [['池袋店（本店・郵送買取）', /池袋/], ['新宿1号店', /新宿1号/], ['新大久保店', /新大久保|新宿2号/], ['鶴見店', /鶴見/]];
function printerTab_() {
  const sh = tab_('プリンター', PRINTER_HEAD);
  if (sh.getLastRow() < 2) PRINTER_ROWS.forEach(function (r) { sh.appendRow([r[0], '', '未設定', '', '']); });
  return sh;
}
function printers_() {
  return printerTab_().getDataRange().getValues().slice(1).map(function (v, i) {
    const mail = String(v[1] || '').trim(), ok = validEmail_(mail);
    return { row: i + 2, name: String(v[0]), mail: ok ? mail : '', ready: ok && mail.toLowerCase() === String(v[3] || '').trim().toLowerCase(), last: v[4] };
  });
}
function printerFor_(way, store) {
  const def = way === '郵送買取' ? PRINTER_ROWS[0] : PRINTER_ROWS.filter(function (r) { return r[1].test(store || ''); })[0];
  return def ? printers_().filter(function (p) { return def[1].test(p.name); })[0] || null : null;
}
function ffPrint_(d, fileId) {
  const p = printerFor_(d.way, d.store);
  if (!p) return { ok: false, why: 'プリンター未登録 / no printer for ' + (d.store || d.way) };
  if (!p.mail) return { ok: false, why: p.name + ' のプリンターが未設定 / printer not set' };
  if (!p.ready) return { ok: false, why: p.name + ' はテスト印刷の確認前 / test page not confirmed (/printtest)' };
  try { printMail_(p, '買取申込書 ' + d.id, DriveApp.getFileById(fileId).getBlob()); return { ok: true, name: p.name }; }
  catch (err) { console.error('print mail', err); return { ok: false, why: p.name + ' へ送信できませんでした / could not be sent' }; }
}
function printMail_(p, subject, blob) {   // the printer prints the attachment; the text stays empty so no extra page comes out
  GmailApp.sendEmail(p.mail, subject, ' ', { attachments: [blob], name: prop_('SHOP_NAME', '買取日本') });
  printerTab_().getRange(p.row, 5).setValue(now_());
}
function printersText_() {
  return '🖨 A4プリンター / Printers\n' + printers_().map(function (p) { return (p.ready ? '✅ ' : p.mail ? '🟡 ' : '⚪ ') + p.name + ' — ' + (p.ready ? '使用中 / ready' : p.mail ? 'テスト印刷の確認待ち / waiting for the test page' : '未設定 / not set'); }).join('\n') +
    '\n\nシートの「プリンター」タブに各プリンターのメールアドレスを入れて、/printtest を送ってください。\nPut each printer\'s e-mail address in the sheet tab プリンター, then send /printtest.';
}
function printTest_(chat) {
  const list = printers_().filter(function (p) { return p.mail; }); if (!list.length) return tgSend_(printersText_(), chat);
  if (!limit_('ptest', 3, 600)) return tgSend_('少し待ってからお試しください / Please wait a little.', chat);
  const pdf = ffBuild_(ffSample_()).setName('test.pdf');   // made-up data only
  list.forEach(function (p) {
    let ok = true; try { printMail_(p, 'テスト印刷', pdf); } catch (err) { ok = false; console.error('print test', err); }
    tgSend_(ok ? '🖨 テスト印刷を送りました / Test page sent: ' + p.name + '\n紙が出たら、下のボタンを押してください。数分かかることがあります。\nWhen the paper comes out of THIS store\'s printer, press the button. It can take a few minutes.' : '⚠️ 送信できませんでした / Could not be sent: ' + p.name, chat,
      ok ? { inline_keyboard: [[{ text: '✅ 印刷できました / It printed', callback_data: 'pt|' + p.row }]] } : undefined);
  });
}
function printerOk_(row) {
  const p = printers_().filter(function (x) { return x.row === row; })[0]; if (!p || !p.mail) return '見つかりません / Not found';
  printerTab_().getRange(row, 3, 1, 2).setValues([['使用中', p.mail]]); return '✅ ' + p.name + ' で自動印刷します / Automatic printing is on';
}

function setupFormTrigger() {   // run once in the editor
  const has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'formPdfRun'; });
  if (!has) ScriptApp.newTrigger('formPdfRun').timeBased().everyMinutes(1).create();
  console.log(has ? 'timer already installed' : 'timer installed');
}

/* ---- run in the editor ---- */
function formPdfTest() { const url = ffSave_(ffSample_()).getUrl(); console.log(url); return url; }   // the file is named after KT-TEST-0000 and can be deleted
function ffSample_() {   // made-up data only
  return {
    id: 'KT-TEST-0000', at: ffDate_(), name: 'テスト 太郎', kana: 'テスト タロウ', tel: '090-0000-0000', email: 'test@example.com', zip: '171-0021',
    addr: '東京都豊島区西池袋1-10-2 日高ビル503', code: 'KN00000000', repeat: false, way: '店頭買取', store: 'Royal Japan 新大久保店', final: true, agreed: '2026/12/28 10:05', when: 'ご来店中 2026/12/28 10:00', note: 'テストです', idType: '運転免許証', idFiles: 2,
    bank: { name: 'テスト銀行', branch: 'テスト支店', type: '普通', no: '1234567', holder: 'テスト タロウ' },
    items: [{ rjp: 'RJP-000586', name: 'Apple Pencil 第2世代 MU8F2J/A', label: '新品・未開封', qty: 1, unit: 8000 }, { rjp: 'RJP-000001', name: 'iPhone 14 Pro', label: '256GB / 中古A', qty: 2, unit: 90000 }],
    total: 188000
  };
}
function formPdfFor(id) { const url = ffSave_(ffFromSheet_(id)).getUrl(); console.log(url); return url; }
// an existing order from the 注文 tab (best effort for the item list; 会員番号 stays empty); with the accepted price once there is one
function ffFromSheet_(id) {
  const rows = ordersTab_().getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i]; if (String(r[0]) !== id) continue;
    const items = String(r[9] || '').split('\n').map(function (line) {
      const m = /^(?:\[(RJP-\d{6})\]\s*)?(.*?)(?:（([^（）]*)）)?\s*×(\d+)(?:\s*¥([\d,]+))?$/.exec(line.trim());
      return m ? { rjp: m[1] || '', name: m[2], label: m[3] || '', qty: Number(m[4]) || 1, unit: Number((m[5] || '0').replace(/,/g, '')) } : null;
    }).filter(Boolean);
    const store = r[2] === '店頭買取' ? String(r[8] || '') : '', addr = store ? String(r[24] || '') : String(r[8] || '');
    const za = /^〒\s*(\d{3})-?(\d{4})\s*(.*)$/.exec(addr);
    const deal = chatRows_(id).filter(function (x) { return x.kind === 'offer' && x.state === '承諾'; }).pop();
    if (deal) { const one = items.length === 1 && items[0].qty === 1; items.forEach(function (it) { it.unit = one ? deal.yen : 0; }); }   // several items: the parts are written by hand, the total is final
    let repeat = false; for (let j = 1; j < rows.length; j++) { if (j !== i && r[5] && String(rows[j][5] || '').toLowerCase() === String(r[5]).toLowerCase() && String(rows[j][1]) < String(r[1])) { repeat = true; break; } }
    return {
      id: id, store: store, final: !!deal, agreed: deal ? deal.at : '', at: ffDate_(), name: r[3], kana: r[4], tel: r[6], email: r[5], zip: za ? za[1] + '-' + za[2] : '', addr: za ? za[3] : addr, code: '', repeat: repeat, way: r[2], when: chatWhen_(r[7]), note: r[12],
      idType: r[20] || '', idFiles: parseInt(r[21], 10) || 0, bank: r[15] ? { name: r[15], branch: r[16], type: r[17], no: String(r[18]).replace(/^'/, ''), holder: r[19] } : null,
      items: items, total: deal ? deal.yen : Number(String(r[11]).replace(/[^\d]/g, '')) || 0
    };
  }
  throw new Error('order not found: ' + id);
}
