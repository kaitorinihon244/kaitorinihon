/**
 * 買取日本 — filled 買取申込書 (buyback application form) for every buyback application (店頭 and 郵送).
 * This is the application form, not a receipt.
 *
 * 1. handleOrder_ (Bot.gs) saves the order as before, then calls appQueue_: the answers needed for the form go to a
 *    private Drive folder (買取書/_queue/<番号>.json) and the private Sheet gets a row with status "PDF pending".
 * 2. appBuildPending (a one-off trigger a few seconds later, plus an hourly safety run) draws the form (AppPdf.gs)
 *    and saves 買取書/To Print/YYYY-MM/YYYY-MM-DD_<番号>.pdf. The row becomes "Not printed" with the file link,
 *    the queued answers are deleted, and Telegram gets only "📄 New 買取書 ready" and the number.
 * 3. A failure keeps the application; after 3 tries the row is "PDF failed", Telegram and the notify address get the
 *    number only, and /pdf <番号> in Telegram tries again.
 * Printing is not part of this: AUTO_PRINT stays false. Later an office computer can print each new file in
 *    To Print once and move it to Printed; appSyncPrinted_ then marks the row "Printed" (see relay/SETUP.md).
 * Privacy: the folder and the Sheet are private to the owner (staff are added by the owner, by Google account);
 * bank details and addresses never go to Telegram, email, logs or the website.
 */
const APP_ROOT = '買取書';
const APP_SHEET_NAME = '買取書 管理（非公開）';
const APP_ST = { pending: 'PDF pending', ready: 'Not printed', failed: 'PDF failed', printed: 'Printed' };
const APP_MAX_TRIES = 3;
const APP_HEAD = ['申込番号 Application no.', '申込日 Date', '買取方法 Method', '状態 Status', 'PDF', '作成 Created', '印刷 Printed at', '試行 Tries', 'エラー Error'];
// code and font, fetched once and kept in 買取書/_system; each file must match its SHA-256 or it is not used
const APP_ASSETS = {
  pdflib: { file: 'pdf-lib-1.17.1.min.js', sha: '0f9a5cad07941f0826586c94e089d89b918c46e5c17cf2d5a3c6f666e3bc694f',
    urls: ['https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js', 'https://unpkg.com/pdf-lib@1.17.1/dist/pdf-lib.min.js'] },
  fontkit: { file: 'fontkit-1.1.1.umd.min.js', sha: 'd8df561b9fba98e24f2e5130e40948809281bbbc55a20c412359f1a0a5eb35a6',
    urls: ['https://cdn.jsdelivr.net/npm/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js', 'https://unpkg.com/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js'] },
  font: { file: 'BIZUDGothic-Regular.ttf', sha: '709fcd41e3209fb765da750472f55ccdf925653e9fa7e1eb007cb65c8f749c75',   // BIZ UD Gothic (SIL Open Font License)
    urls: ['https://raw.githubusercontent.com/google/fonts/d50d12f162efc7bde4ce60f64b03949c56c9f317/ofl/bizudgothic/BIZUDGothic-Regular.ttf'] }
};

/* ---------- private folders and Sheet ---------- */
function appFolder_(key, name, parent) {
  let f = null; const id = prop_(key);
  if (id) { try { f = DriveApp.getFolderById(id); if (f.isTrashed()) f = null; } catch (e) { f = null; } }
  if (!f) {
    const it = parent ? parent.getFoldersByName(name) : DriveApp.getRootFolder().getFoldersByName(name);
    f = it.hasNext() ? it.next() : (parent ? parent.createFolder(name) : DriveApp.createFolder(name));
    props_().setProperty(key, f.getId());
  }
  return f;
}
function appRoot_() {
  const f = appFolder_('APP_ROOT_ID', APP_ROOT, null);
  // never shared by link; staff get access only when the owner adds their Google account
  if (f.getSharingAccess() !== DriveApp.Access.PRIVATE) f.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
  return f;
}
function appSub_(name) { return appFolder_('APP_' + name.replace(/\W/g, '').toUpperCase() + '_ID', name, appRoot_()); }
function appMonth_(parentName, ym) { const p = appSub_(parentName), it = p.getFoldersByName(ym); return it.hasNext() ? it.next() : p.createFolder(ym); }
function appSheet_() {
  let ss = null; const id = prop_('APP_SHEET_ID');
  if (id) { try { ss = SpreadsheetApp.openById(id); if (DriveApp.getFileById(id).isTrashed()) ss = null; } catch (e) { ss = null; } }
  if (!ss) {
    ss = SpreadsheetApp.create(APP_SHEET_NAME);
    DriveApp.getFileById(ss.getId()).moveTo(appRoot_());
    props_().setProperty('APP_SHEET_ID', ss.getId());
    const sh = ss.getSheets()[0]; sh.setName('買取書'); sh.appendRow(APP_HEAD); sh.setFrozenRows(1); sh.getRange('A:A').setNumberFormat('@');
  }
  const file = DriveApp.getFileById(ss.getId());
  if (file.getSharingAccess() !== DriveApp.Access.PRIVATE) file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
  return ss.getSheetByName('買取書') || ss.getSheets()[0];
}
function appRow_(sh, id) {
  const v = sh.getDataRange().getValues();
  for (let i = 1; i < v.length; i++) if (String(v[i][0]) === id) return { row: i + 1, v: v[i] };
  return null;
}
function appSet_(sh, row, status, extra) {   // extra: { link, created, printed, tries, error }
  sh.getRange(row, 4).setValue(status);
  if (!extra) return;
  if (extra.link != null) sh.getRange(row, 5).setValue(extra.link);
  if (extra.created != null) sh.getRange(row, 6).setValue(extra.created);
  if (extra.printed != null) sh.getRange(row, 7).setValue(extra.printed);
  if (extra.tries != null) sh.getRange(row, 8).setValue(extra.tries);
  if (extra.error != null) sh.getRange(row, 9).setValue(String(extra.error).slice(0, 300));
}

/* ---------- answers from the website → data for the form ---------- */
const APP_JOBS = ['会社員', '自営業', 'アルバイト', '学生', 'その他'];
function appFromOrder_(b, o, id, who, visits) {
  const s = function (v, n) { return String(v == null ? '' : v).normalize('NFKC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n || 120); };
  const a = b.app && typeof b.app === 'object' ? b.app : {};
  const dob = /^\d{4}-\d{2}-\d{2}$/.test(a.dob) ? a.dob : '';
  const zip = s(a.zip, 10).replace(/\D/g, '');
  // the page sends one row per item with its details (app.items); older pages only send the cart lines
  const src = Array.isArray(a.items) && a.items.length ? a.items : (Array.isArray(b.items) ? b.items : []);
  const items = src.slice(0, 50).map(function (it) {
    const ids = (Array.isArray(it.ids) ? it.ids : []).map(function (x) { return s(x, 24).replace(/[\s-]/g, ''); }).filter(function (x) { return /^[0-9A-Za-z]{4,20}$/.test(x); }).slice(0, 99);
    return { maker: s(it.maker, 40), model: s(it.model || it.name, 120), name: s(it.name, 160), cap: s(it.cap, 20), cond: s(it.cond || it.label, 40).replace(/ · /g, '・'),
      color: s(it.color, 40), acc: s(it.acc, 80), ids: ids, qty: Math.max(1, Math.min(99, num_(it.qty) || 1)) };
  }).filter(function (it) { return it.model || it.name; });
  if (!items.length && b.freeText) items.push({ model: s(b.freeText, 200), qty: 1, ids: [] });
  const today = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
  return {
    id: id, date: today, way: o.way === '郵送買取' ? 'mail' : 'shop',
    kana: s(o.kana, 80), name: s(o.name, 80), gender: a.gender === '男' || a.gender === '女' ? a.gender : '',
    dob: dob, age: dob ? appAge_(dob, today) : '', member: who && who.memberCode ? who.memberCode : '',
    tel: s(o.tel, 40), email: s(o.email, 120), invoice: /^T?\d{13}$/.test(s(a.invoice, 20)) ? 'T' + s(a.invoice, 20).replace(/^T/, '') : '',
    zip: zip.length === 7 ? zip : '', addr1: s([a.pref, a.city, a.street].join(''), 200), addr2: s(a.bldg, 120),
    job: APP_JOBS.indexOf(a.job) >= 0 ? a.job : '', jobOther: a.job === 'その他' ? s(a.jobOther, 40) : '',
    visits: visits || '',
    bank: o.bank ? { name: o.bank.name, branchNo: o.bank.branchNo || '', branch: o.bank.branch, type: o.bank.type, no: o.bank.no, holder: o.bank.holder } : null,
    items: items
  };
}
function appAge_(dob, today) {
  const a = dob.split('-').map(Number), t = today.split('-').map(Number);
  let age = t[0] - a[0]; if (t[1] < a[1] || (t[1] === a[1] && t[2] < a[2])) age--;
  return age >= 0 && age < 130 ? age : '';
}
// 'first' when this email / phone has no earlier buyback application in 注文, else 'repeat'
function appVisits_(email, tel, id) {
  try {
    const e = String(email || '').toLowerCase().trim(), t = String(tel || '').replace(/\D/g, '');
    if (!e && t.length < 9) return '';
    const v = ordersTab_().getDataRange().getValues();
    for (let i = 1; i < v.length; i++) {
      if (String(v[i][0]) === id || /キャンセル/.test(String(v[i][13]))) continue;
      if ((e && String(v[i][5]).toLowerCase().trim() === e) || (t.length >= 9 && String(v[i][6]).replace(/\D/g, '') === t)) return 'repeat';
    }
    return 'first';
  } catch (err) { console.error('app visits', err && err.message); return ''; }
}

/* ---------- queue ---------- */
// Called by handleOrder_ after the order is saved. Never throws: a problem here must not lose the application.
function appQueue_(id, data) {
  try {
    const sh = appSheet_();
    if (appRow_(sh, id)) return;   // the same application again (a resend): one form only
    const q = appSub_('_queue'), name = id + '.json', old = q.getFilesByName(name);
    while (old.hasNext()) old.next().setTrashed(true);
    q.createFile(name, JSON.stringify(data), 'application/json');
    sh.appendRow(safeRow_([id, data.date, data.way === 'mail' ? '郵送買取' : '店頭買取', APP_ST.pending, '', '', '', 0, '']));
    appKick_();
  } catch (err) {
    console.error('app queue ' + id, err && err.message);
    appAlert_(id, 'queue');
  }
}
// runs appBuildPending once, about 20 seconds from now (one waiting run at a time)
function appKick_() {
  try {
    const c = CacheService.getScriptCache(); if (c.get('app:kick')) return;
    c.put('app:kick', '1', 90);
    ScriptApp.newTrigger('appBuildPending').timeBased().after(20 * 1000).create();
  } catch (err) { console.error('app kick', err && err.message); }
}

/* ---------- building ---------- */
function appHex_(bytes) { return bytes.map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join(''); }
function appAsset_(key) {
  const a = APP_ASSETS[key], dir = appSub_('_system'), it = dir.getFilesByName(a.file);
  const ok = function (bytes) { return appHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes)) === a.sha; };
  while (it.hasNext()) { const f = it.next(), b = f.getBlob().getBytes(); if (ok(b)) return b; f.setTrashed(true); }
  for (let i = 0; i < a.urls.length; i++) {
    try {
      const r = UrlFetchApp.fetch(a.urls[i], { muteHttpExceptions: true, followRedirects: true });
      if (r.getResponseCode() !== 200) continue;
      const b = r.getContent();
      if (!ok(b)) { console.error('app asset ' + key + ': fingerprint does not match, not used'); continue; }
      dir.createFile(Utilities.newBlob(b, 'application/octet-stream', a.file));
      return b;
    } catch (err) { console.error('app asset ' + key, err && err.message); }
  }
  throw new Error('asset ' + key + ' unavailable');
}
let APP_LIB_ = null;
function appLibs_() {
  if (APP_LIB_) return APP_LIB_;
  if (typeof globalThis.setTimeout !== 'function') globalThis.setTimeout = function (f) { f(); return 0; };   // pdf-lib waits "a tick" between objects
  const code = function (k) { return Utilities.newBlob(appAsset_(k)).getDataAsString('UTF-8'); };
  if (typeof globalThis.PDFLib === 'undefined') (new Function(code('pdflib'))).call(globalThis);
  if (typeof globalThis.fontkit === 'undefined') (new Function(code('fontkit'))).call(globalThis);
  const tpl = applicationForm_(); if (!tpl) throw new Error('blank form missing in Drive (' + FORM_NAME + ')');
  APP_LIB_ = { PDFLib: globalThis.PDFLib, fontkit: globalThis.fontkit, tpl: Uint8Array.from(tpl.getBytes()), font: Uint8Array.from(appAsset_('font')) };
  return APP_LIB_;
}
// draws one form → Blob (async: pdf-lib works with promises; Apps Script runs them before the execution ends)
async function appMakePdf_(data) {
  const L = appLibs_();
  const out = await appPdfBuild_(L.PDFLib, L.fontkit, L.tpl, L.font, data);
  const signed = new Array(out.length); for (let i = 0; i < out.length; i++) signed[i] = out[i] > 127 ? out[i] - 256 : out[i];
  return Utilities.newBlob(signed, 'application/pdf', data.date + '_' + data.id + '.pdf');
}
/** Trigger (one-off after each application, and hourly): makes every waiting form. */
async function appBuildPending() {
  const lock = LockService.getScriptLock(); if (!lock.tryLock(10000)) { appKick_(); return; }
  const c = CacheService.getScriptCache();
  if (c.get('app:busy')) { lock.releaseLock(); return; }
  c.put('app:busy', '1', 330); lock.releaseLock();   // a long build must not hold the shared lock (Telegram, printer, sign-ups use it)
  const started = Date.now();
  try {
    appCleanTriggers_();
    const sh = appSheet_(), v = sh.getDataRange().getValues();
    for (let i = 1; i < v.length; i++) {
      if (Date.now() - started > 240000) { appKick_(); break; }   // leave time; the rest is done by the next run
      if (String(v[i][3]) !== APP_ST.pending) continue;
      await appBuildOne_(sh, i + 1, String(v[i][0]), Number(v[i][7]) || 0);
    }
    appSyncPrinted_(sh);
  } finally { c.remove('app:busy'); }
}
async function appBuildOne_(sh, row, id, tries) {
  const q = appSub_('_queue'), qf = q.getFilesByName(id + '.json'), qfile = qf.hasNext() ? qf.next() : null;
  try {
    if (!qfile) throw new Error('answers not found');
    const data = JSON.parse(qfile.getBlob().getDataAsString('UTF-8'));
    const ym = data.date.slice(0, 7), dir = appMonth_('To Print', ym), name = data.date + '_' + id + '.pdf';
    // never two files for one application: an existing file (To Print or Printed) is used as it is
    let file = null; const same = dir.getFilesByName(name); if (same.hasNext()) file = same.next();
    if (!file) { const pr = appMonth_('Printed', ym).getFilesByName(name); if (pr.hasNext()) file = pr.next(); }
    if (!file) file = dir.createFile(await appMakePdf_(data));
    appSet_(sh, row, APP_ST.ready, { link: file.getUrl(), created: now_(), tries: tries + 1, error: '' });
    qfile.setTrashed(true);   // the answers are now in the PDF and in 注文; the queued copy is removed
    try { tgSend_('📄 New 買取書 ready\n' + id); } catch (e) { console.error('app tg', e && e.message); }
  } catch (err) {
    const n = tries + 1, msg = (err && err.message) || String(err);
    console.error('app pdf ' + id + ' try ' + n + ': ' + String(msg).slice(0, 120));
    if (n >= APP_MAX_TRIES) { appSet_(sh, row, APP_ST.failed, { tries: n, error: msg }); appAlert_(id, 'pdf'); }
    else { appSet_(sh, row, APP_ST.pending, { tries: n, error: msg }); appKick_(); }
  }
}
// only the number goes out: never the PDF, an address or bank details
function appAlert_(id, what) {
  const text = '⚠️ 買取書 PDF failed: ' + id + '\nThe application itself is saved. Retry with /pdf ' + id;
  try { tgSend_(text); } catch (e) { console.error('app alert tg', e && e.message); }
  try { const to = prop_('NOTIFY_EMAIL'); if (to && limit_('app:alert', 20, 3600)) GmailApp.sendEmail(to, '【' + prop_('SHOP_NAME', '買取日本') + '】買取書 PDF failed ' + id, text, { name: prop_('SHOP_NAME', '買取日本') + ' 受付' }); }
  catch (e) { console.error('app alert mail', e && e.message); }
}
// Telegram: /pdf KT-… — make the form again after "PDF failed" (or check where it stands)
function appRetryCommand_(arg) {
  const id = String(arg || '').trim().toUpperCase();
  if (!/^KT-\d{6}-\d{4}$/.test(id)) return '使い方: /pdf KT-261227-1234';
  const sh = appSheet_(), r = appRow_(sh, id);
  if (!r) {
    const o = findById_(id); if (!o || o.kind !== 'order') return id + ' は見つかりません。';
    return id + ' は買取書の対象外（この機能より前の申込）です。';
  }
  const st = String(r.v[3]);
  if (st === APP_ST.ready || st === APP_ST.printed) return id + ': ' + st + '（作成済み。買取書フォルダを確認してください）';
  appSet_(sh, r.row, APP_ST.pending, { tries: 0, error: '' });
  appKick_();
  return '🔁 ' + id + ' を作り直します。できたら「📄 New 買取書 ready」が届きます。';
}
// one-off triggers that already ran are removed; the hourly one (APP_HOURLY_ID) stays
function appCleanTriggers_() {
  try {
    const keep = prop_('APP_HOURLY_ID');
    ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'appBuildPending' && t.getUniqueId() !== keep) ScriptApp.deleteTrigger(t); });
  } catch (err) { console.error('app triggers', err && err.message); }
}
/* later, when the office printer is set up: a file moved from To Print/YYYY-MM to Printed/YYYY-MM marks its row "Printed" */
function appSyncPrinted_(sh) {
  try {
    if (!prop_('APP_PRINTED_ID')) return;
    const months = appSub_('Printed').getFolders(), done = {};
    while (months.hasNext()) { const fs = months.next().getFiles(); while (fs.hasNext()) { const m = fs.next().getName().match(/_(KT-\d{6}-\d{4})\.pdf$/); if (m) done[m[1]] = 1; } }
    const v = sh.getDataRange().getValues();
    for (let i = 1; i < v.length; i++) if (done[String(v[i][0])] && String(v[i][3]) === APP_ST.ready) appSet_(sh, i + 1, APP_ST.printed, { printed: now_() });
  } catch (err) { console.error('app printed', err && err.message); }
}

/* ---------- setup (run once in the editor) ---------- */
/** Run once: makes the private folders and Sheet, fetches and checks the code and font, installs the hourly run and
 *  makes one TEST form with made-up data in 買取書/_test, so you can open it and check. */
async function setupApplicationForms() {
  appRoot_(); appSub_('To Print'); appSub_('Printed'); appSub_('_queue'); appSub_('_system');
  appSheet_();
  if (!prop_('AUTO_PRINT')) props_().setProperty('AUTO_PRINT', 'false');
  const old = prop_('APP_HOURLY_ID');
  if (!old || !ScriptApp.getProjectTriggers().some(function (t) { return t.getUniqueId() === old; })) {
    const t = ScriptApp.newTrigger('appBuildPending').timeBased().everyHours(1).create();
    props_().setProperty('APP_HOURLY_ID', t.getUniqueId());
  }
  const blob = await appMakePdf_({ id: 'KT-000000-0000', date: Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd'), way: 'mail', kana: 'テスト タロウ', name: '試験 太郎',
    gender: '男', dob: '1990-01-01', age: 36, member: 'KN00000000', tel: '090-0000-0000', email: 'test@example.com', zip: '1000001', addr1: '東京都千代田区テスト1-2-3', addr2: 'テストビル101',
    job: '会社員', visits: 'first', bank: { name: 'テスト銀行', branchNo: '000', branch: 'テスト支店', type: '普通', no: '0000000', holder: 'テスト タロウ' },
    items: [{ maker: 'Apple', model: 'iPhone 16 Pro', cap: '256GB', cond: '中古（Aランク）', color: 'テスト', acc: '箱', ids: ['000000000000000'], qty: 1 }] });
  const f = appSub_('_test').createFile(blob.setName('TEST_買取書.pdf'));
  console.log('Ready. Folder (private): ' + appRoot_().getUrl());
  console.log('Sheet (private): ' + SpreadsheetApp.openById(prop_('APP_SHEET_ID')).getUrl());
  console.log('Test form with made-up data: ' + f.getUrl());
}
