/* Filled-in 買取申込書 (A4 PDF) for every new buyback application (mail-in and store visit).
   handleOrder_ (Bot.gs) calls queueFilledForm_ right after the order row is written. It only stores a small job (script property
   FFQ_<order number>); a one-minute timer (formPdfRun, installed once with setupFormTrigger) builds the PDF, so the customer never waits for it.
   The PDF has the sections of the blank 買取日本_買取申込書.pdf (name, address, bank account, items, amounts, confirmation text, 社内用 box).
   It is built in a temporary spreadsheet and exported as A4 (same method as the monthly Excel report, so no new Google permission),
   then saved in a PRIVATE Drive folder, to be printed from Drive or by an email-print address once a printer is connected.
   The PDF holds the full bank account number and address: the folder is never shared. A failure here never stops an order.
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
  add(1, 24, '買取商品　（査定金額は上限です。検品後に確定します）', 'bar'); row(18);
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

  // staff box
  add(1, 24, '社内用', 'bar'); row(18);
  s = r;
  add(1, 3, '追跡番号', 'l'); add(4, 10, '', 'v'); add(11, 13, '入力者', 'l'); add(14, 17, '', 'v'); add(18, 20, '確認者', 'l'); add(21, 24, '　　　　　　印', 'v'); row(26);
  add(1, 3, '受付情報', 'l');
  add(4, 24, (d.way === '郵送買取' ? '郵送買取　発送予定: ' : '店頭買取　ご来店予定: ') + (d.when || '') + '　／　本人確認: ' + (d.idType ? d.idType + (d.idFiles ? '（写真' + d.idFiles + '枚・サイト提出）' : '') : '（未提出）') + (d.note ? '　／　備考: ' + d.note : ''), 'small'); row(40);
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
  return folder.createFile(ffBuild_(d).setName(name)).getUrl();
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
      id: id, at: ffDate_(), name: o.name, kana: o.kana, tel: o.tel, email: o.email, zip: za ? za[1] + '-' + za[2] : '', addr: za ? za[3] : (o.way === '店頭買取' ? '' : o.addr),
      code: (who && who.code) || '', repeat: repeat, way: o.way, when: o.when, note: o.note, idType: o.idDoc ? o.idDoc.type : '', idFiles: o.idDoc ? o.idDoc.files.length : 0,
      bank: o.bank ? { name: o.bank.name, branch: o.bank.branch, type: o.bank.type, no: o.bank.no, holder: o.bank.holder } : null,
      items: items.slice(0, 30).map(function (it) { return { rjp: it.rjp, name: it.name, label: it.label, qty: it.qty, unit: it.unit }; }), total: total
    };
    let json = JSON.stringify(d); if (json.length > 8800) { d.note = String(d.note || '').slice(0, 100); d.items = d.items.slice(0, 15); json = JSON.stringify(d); }
    props_().setProperty('FFQ_' + id, json);
  } catch (err) { console.error('form queue', err); }
}

// timer (every minute): builds the waiting PDFs, then tells the staff chat where each one is
function formPdfRun() {
  const lock = LockService.getScriptLock(); if (!lock.tryLock(5000)) return;
  try {
    const props = props_(), all = props.getProperties();
    Object.keys(all).filter(function (k) { return k.indexOf('FFQ_') === 0; }).slice(0, 3).forEach(function (k) {
      let d = null; try { d = JSON.parse(all[k]); } catch (e) { /* broken job */ }
      if (!d || !d.id) { props.deleteProperty(k); return; }
      try {
        const url = ffSave_(d); props.deleteProperty(k);
        try { tgSend_('📄 記入済み買取申込書（A4・PDF）を保存しました\n' + d.id + ' / ' + d.name + '\n' + url + '\n（非公開フォルダ。印刷はDriveから）'); } catch (e) { /* the file is saved either way */ }
      } catch (err) {
        console.error('filled form', d.id, err);
        d.a = (d.a || 0) + 1;
        if (d.a >= 3) { props.deleteProperty(k); try { tgSend_('⚠️ 申込書PDFを作れませんでした: ' + d.id + '（Apps Scriptのエディタで formPdfFor("' + d.id + '") を実行すると作り直せます）'); } catch (e) { /* nothing more to do */ } }
        else props.setProperty(k, JSON.stringify(d));
      }
    });
  } finally { lock.releaseLock(); }
}
function setupFormTrigger() {   // run once in the editor
  const has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'formPdfRun'; });
  if (!has) ScriptApp.newTrigger('formPdfRun').timeBased().everyMinutes(1).create();
  console.log(has ? 'timer already installed' : 'timer installed');
}

/* ---- run in the editor ---- */
function formPdfTest() {   // made-up data only; the file is named after KT-TEST-0000 and can be deleted
  const url = ffSave_({
    id: 'KT-TEST-0000', at: ffDate_(), name: 'テスト 太郎', kana: 'テスト タロウ', tel: '090-0000-0000', email: 'test@example.com', zip: '171-0021',
    addr: '東京都豊島区西池袋1-10-2 日高ビル503', code: 'KN00000000', repeat: false, way: '郵送買取', when: '2026/12/28', note: 'テストです', idType: '運転免許証', idFiles: 2,
    bank: { name: 'テスト銀行', branch: 'テスト支店', type: '普通', no: '1234567', holder: 'テスト タロウ' },
    items: [{ rjp: 'RJP-000586', name: 'Apple Pencil 第2世代 MU8F2J/A', label: '新品・未開封', qty: 1, unit: 8000 }, { rjp: 'RJP-000001', name: 'iPhone 14 Pro', label: '256GB / 中古A', qty: 2, unit: 90000 }],
    total: 188000
  });
  console.log(url); return url;
}
function formPdfFor(id) {   // rebuild the PDF of an existing order from the 注文 tab (best effort for the item list; 会員番号 stays empty)
  const rows = ordersTab_().getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i]; if (String(r[0]) !== id) continue;
    const items = String(r[9] || '').split('\n').map(function (line) {
      const m = /^(?:\[(RJP-\d{6})\]\s*)?(.*?)(?:（([^（）]*)）)?\s*×(\d+)(?:\s*¥([\d,]+))?$/.exec(line.trim());
      return m ? { rjp: m[1] || '', name: m[2], label: m[3] || '', qty: Number(m[4]) || 1, unit: Number((m[5] || '0').replace(/,/g, '')) } : null;
    }).filter(Boolean);
    const za = /^〒\s*(\d{3})-?(\d{4})\s*(.*)$/.exec(r[8] || '');
    let repeat = false; for (let j = 1; j < rows.length; j++) { if (j !== i && r[5] && String(rows[j][5] || '').toLowerCase() === String(r[5]).toLowerCase() && String(rows[j][1]) < String(r[1])) { repeat = true; break; } }
    const url = ffSave_({
      id: id, at: ffDate_(), name: r[3], kana: r[4], tel: r[6], email: r[5], zip: za ? za[1] + '-' + za[2] : '', addr: za ? za[3] : r[8], code: '', repeat: repeat, way: r[2], when: r[7], note: r[12],
      idType: r[20] || '', idFiles: parseInt(r[21], 10) || 0, bank: r[15] ? { name: r[15], branch: r[16], type: r[17], no: String(r[18]).replace(/^'/, ''), holder: r[19] } : null,
      items: items, total: Number(String(r[11]).replace(/[^\d]/g, '')) || 0
    });
    console.log(url); return url;
  }
  throw new Error('order not found: ' + id);
}
