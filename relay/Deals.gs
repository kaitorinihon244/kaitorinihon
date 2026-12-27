/**
 * 買取日本 — deals: the agreed final price for a customer's phones (28 Dec 2026).
 *
 * Flow (shop and mail-in):
 * 1. Staff add the customer's phones in the stock app (Add Product with the customer's KN code; purchase price = agreed price)
 *    and press "Send final price". The stock app's server calls kind 'deal' / action 'create' with SHOP_POINTS_KEY.
 * 2. Here: a row in the tab 買取確定 (status 提示中), a final-price 買取申込書 (prices filled in) made in the background
 *    (dealBuildPending → private Drive 買取書/確定/YYYY-MM/), a mail to the customer (amount only) and a Telegram note.
 * 3. The customer opens My Page: the price card and the PDF (kind 'dealPdf'), then "同意する" (bank transfer: their account is asked
 *    there) or "辞退する" (kind 'dealAnswer', signed-in member only, own deals only). Telegram says what to do next.
 * 4. Staff pay (cash at the counter or bank transfer) and mark it paid (stock app or Telegram /paid DL-…): the points are
 *    confirmed (POINT_ITEM per item; mail-in deals complete their KT order so its points confirm as before).
 * Privacy: bank details stay in this private spreadsheet; Telegram and mail never carry them (only the last 4 digits).
 */
const DEAL_HEAD = ['取引番号', '作成日時', '会員ID', 'メール', '会員コード', '種類', '申込番号', '店舗', '担当', '商品', '合計', '支払方法', '状態',
  'PDF', '回答日時', '支払日時', 'お振込先', 'ref', 'PDF状態'];
const DEAL_ST = { offer: '提示中', agreed: '承諾', refused: '辞退', paid: '支払済', cancelled: '取消' };
function dealsTab_() { return tab_('買取確定', DEAL_HEAD); }
function dealRow_(id) {
  const v = dealsTab_().getDataRange().getValues();
  for (let i = 1; i < v.length; i++) if (String(v[i][0]) === id) return { row: i + 1, v: v[i] };
  return null;
}
function dealItems_(v) { try { return JSON.parse(String(v[9] || '[]')); } catch (e) { return []; } }
function dealCount_(items) { return items.reduce(function (t, it) { return t + (Number(it.qty) || 1); }, 0); }
function dealPublic_(v) {   // what the customer and the stock app may see (no bank number)
  const items = dealItems_(v);
  return { id: v[0], date: String(v[1]), way: v[5], order: v[6] || '', shop: v[7] || '', items: items.map(function (it) { return { name: it.name, cap: it.cap || '', cond: it.cond || '', qty: Number(it.qty) || 1, price: Number(it.price) || 0, pcode: it.pcode || '' }; }),
    total: Number(v[10]) || 0, pay: v[11] === '振込' ? 'bank' : 'cash', status: v[12], pdf: String(v[18]) === 'ready', answered: String(v[14] || ''), paidAt: String(v[15] || '') };
}
function dealsOf_(email) {
  const key = mailKey_(email);
  return dealsTab_().getDataRange().getValues().slice(1).filter(function (r) { return mailKey_(r[3]) === key && r[12] !== DEAL_ST.cancelled; })
    .map(dealPublic_).sort(function (a, b) { return a.date < b.date ? 1 : -1; }).slice(0, 30);
}

/* ---------- staff (stock app server, SHOP_POINTS_KEY) ---------- */
function staffDeal_(b) {
  const key = prop_('SHOP_POINTS_KEY');
  if (!key || typeof b.key !== 'string' || b.key !== key) { limit_('shopkey:bad', 30, 3600); return { ok: false, error: 'key' }; }
  if (!limit_('deal:ok', 600, 3600)) return { ok: false, error: 'busy' };
  const s = function (v, n) { return String(v == null ? '' : v).normalize('NFKC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n); };
  if (b.action === 'status') {
    const ids = (Array.isArray(b.ids) ? b.ids : [b.id]).map(function (x) { return s(x, 20); }).slice(0, 100);
    const rows = dealsTab_().getDataRange().getValues().slice(1).filter(function (r) { return ids.indexOf(String(r[0])) >= 0; });
    return { ok: true, deals: rows.map(dealPublic_) };
  }
  if (b.action === 'list') {   // one member's deals (newest first), for the stock app's customer page
    const code = s(b.code, 20).toUpperCase().replace(/\s/g, '');
    if (!/^KN[0-9A-F]{8}$/.test(code)) return { ok: false, error: 'member' };
    const rows = dealsTab_().getDataRange().getValues().slice(1).filter(function (r) { return String(r[4]) === code; });
    return { ok: true, deals: rows.reverse().slice(0, 30).map(dealPublic_) };
  }
  if (b.action === 'paid' || b.action === 'cancel') return dealSetPaid_(s(b.id, 20), b.action, s(b.staff, 60));
  if (b.action !== 'create') return { ok: false, error: 'action' };
  const m = memberByRef_(s(b.code, 20).toUpperCase().replace(/\s/g, '')); if (!m) return { ok: false, error: 'member' };
  const ref = s(b.ref, 60); if (!/^[A-Za-z0-9_-]{8,60}$/.test(ref)) return { ok: false, error: 'ref' };
  const items = (Array.isArray(b.items) ? b.items : []).slice(0, 30).map(function (it) {
    return { name: s(it.name, 120), cap: s(it.cap, 20), cond: s(it.cond, 40), color: s(it.color, 40), imei: s(it.imei, 20).replace(/[^0-9A-Za-z]/g, ''), pcode: s(it.pcode, 20),
      qty: Math.max(1, Math.min(50, Math.floor(Number(it.qty) || 1))), price: Math.floor(Number(it.price)) };
  }).filter(function (it) { return it.name && it.price >= 0 && it.price <= 5000000; });
  if (!items.length) return { ok: false, error: 'items' };
  const pay = b.pay === 'bank' ? '振込' : '現金';
  const order = /^KT-\d{6}-\d{4}$/.test(s(b.order, 20)) ? s(b.order, 20) : '';
  const total = items.reduce(function (t, it) { return t + it.price * it.qty; }, 0);
  const lock = LockService.getScriptLock(); if (!lock.tryLock(10000)) return { ok: false, error: 'busy' };
  let id;
  try {
    const old = dealsTab_().getDataRange().getValues().slice(1).filter(function (r) { return String(r[17]) === ref; })[0];
    if (old) return { ok: true, duplicate: true, deal: dealPublic_(old) };   // the same "Send" again: one deal only
    id = 'DL-' + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyMMdd') + '-' + ('000' + Math.floor(Math.random() * 10000)).slice(-4);
    while (dealRow_(id)) id = id.slice(0, 10) + ('000' + Math.floor(Math.random() * 10000)).slice(-4);
    dealsTab_().appendRow(safeRow_([id, now_(), m.v[0], normEmail_(m.v[2]), refCode_(m.v[0]), order ? '郵送' : '店頭', order, s(b.shop, 40), s(b.staff, 60),
      JSON.stringify(items), total, pay, DEAL_ST.offer, '', '', '', '', ref, 'pending']));
  } finally { lock.releaseLock(); }
  dealKick_();
  const shop = prop_('SHOP_NAME', '買取日本'), name = String(m.v[3] || '');
  try {
    GmailApp.sendEmail(normEmail_(m.v[2]), '【' + shop + '】最終買取価格のご案内 ' + id,
      (name ? name + ' 様\n\n' : '') + 'お売りいただく商品の最終買取価格をお知らせします。\n\n' +
      items.map(function (it) { return '・' + it.name + (it.cap ? ' ' + it.cap : '') + ' × ' + it.qty + '　¥' + (it.price * it.qty).toLocaleString(); }).join('\n') +
      '\n\n合計 ¥' + total.toLocaleString() + '（' + (pay === '振込' ? '銀行振込' : '店頭で現金') + '）\n\n' +
      'マイページで買取申込書（PDF）をご確認のうえ、「同意する」または「辞退する」を押してください。\n' + (prop_('SITE_URL', 'https://kaitorinihon.jp') + '/?account=1') + '\n\n' + shop,
      { name: shop });
  } catch (e) { console.error('deal mail', e && e.message); }
  try { tgSend_('📝 最終価格を提示 ' + id + '\n' + m.v[0] + ' ' + items.length + '件 ¥' + total.toLocaleString() + '（' + pay + '）' + (order ? ' / ' + order : '') + (b.shop ? ' / ' + s(b.shop, 40) : '') + (b.staff ? ' / ' + s(b.staff, 60) : '') + '\nお客様の「同意」を待っています。'); } catch (e) { console.error('deal tg', e && e.message); }
  return { ok: true, deal: dealPublic_(dealRow_(id).v), name: name, member: m.v[0] };
}
// paid: points (shop: POINT_ITEM per item at once; mail-in: the KT order is completed, which confirms its points) / cancel
function dealSetPaid_(id, action, staff) {
  const r = dealRow_(id); if (!r) return { ok: false, error: 'deal' };
  const st = String(r.v[12]);
  if (action === 'cancel') {
    if (st === DEAL_ST.paid) return { ok: false, error: 'paid' };
    dealsTab_().getRange(r.row, 13).setValue(DEAL_ST.cancelled);
    try { tgSend_('🚫 取消 ' + id + (staff ? '（' + staff + '）' : '')); } catch (e) {}
    return { ok: true, deal: dealPublic_(dealRow_(id).v) };
  }
  if (st === DEAL_ST.paid) return { ok: true, duplicate: true, deal: dealPublic_(r.v) };
  if (st !== DEAL_ST.agreed) return { ok: false, error: st === DEAL_ST.offer ? 'not_agreed' : 'status' };
  dealsTab_().getRange(r.row, 13).setValue(DEAL_ST.paid); dealsTab_().getRange(r.row, 16).setValue(now_());
  const items = dealItems_(r.v), n = Math.min(50, dealCount_(items)), total = Number(r.v[10]) || 0, email = r.v[3];
  let added = 0;
  try {
    if (r.v[6]) {   // mail-in: the order gets the final amount and is completed (its 買取ポイント and the sign-up bonus confirm there)
      const f = findById_(String(r.v[6]));
      if (f && f.kind === 'order') { ordersTab_().getRange(f.row, 12).setValue(total); setStatus_(r.v[6] + ' 完了'); }
    } else {
      const per = itemPoints_(), min = pointMin_();
      if (per && !(min && total < min)) {
        added = per * n;
        pointsTab_().appendRow(safeRow_([now_(), normEmail_(email), added, '店頭買取', id, '確定', now_()]));
      }
      if (!(min && total < min)) signupConfirm_(email);
    }
  } catch (e) { console.error('deal points', e && e.message); }
  try { tgSend_('💴 支払済 ' + id + ' ¥' + total.toLocaleString() + (added ? '\n🎁 ' + added + 'pt' : '') + (staff ? '（' + staff + '）' : '')); } catch (e) {}
  return { ok: true, added: added, deal: dealPublic_(dealRow_(id).v) };
}
// Telegram: /paid DL-… (after a bank transfer)
function dealPaidCommand_(arg) {
  const id = String(arg || '').trim().toUpperCase();
  if (!/^DL-\d{6}-\d{4}$/.test(id)) return '使い方: /paid DL-261228-1234';
  const r = dealSetPaid_(id, 'paid', 'Telegram');
  if (r.ok) return r.duplicate ? id + ' は支払済です。' : '✅ ' + id + ' を支払済にしました。';
  return id + ': ' + ({ deal: '見つかりません', not_agreed: 'お客様の同意がまだです', status: '辞退または取消です' }[r.error] || r.error);
}

/* ---------- customer (website, signed-in member) ---------- */
function memberDeal_(b) {
  const m = byToken_(b.token); if (!m) return { ok: false, error: 'auth' };
  const id = String(b.id || '').trim().toUpperCase(), r = /^DL-\d{6}-\d{4}$/.test(id) ? dealRow_(id) : null;
  if (!r || mailKey_(r.v[3]) !== mailKey_(m.v[2])) return { ok: false, error: 'deal' };
  if (b.kind === 'dealPdf') {
    if (String(r.v[18]) !== 'ready' || !r.v[13]) return { ok: false, error: 'pdf' };
    const fid = (/\/d\/([^/]+)/.exec(String(r.v[13])) || [])[1];
    const blob = DriveApp.getFileById(fid).getBlob();
    return { ok: true, name: blob.getName(), pdf: Utilities.base64Encode(blob.getBytes()) };
  }
  if (String(r.v[12]) !== DEAL_ST.offer) return { ok: false, error: 'answered', deal: dealPublic_(r.v) };
  if (!limit_('dealans:' + id, 10, 3600)) return { ok: false, error: 'wait' };
  const items = dealItems_(r.v), total = Number(r.v[10]) || 0;
  if (b.answer === 'refuse') {
    dealsTab_().getRange(r.row, 13).setValue(DEAL_ST.refused); dealsTab_().getRange(r.row, 15).setValue(now_());
    try { tgSend_('❌ 辞退 ' + id + ' ' + r.v[2] + ' ¥' + total.toLocaleString() + '\n' + (r.v[6] ? '商品をお客様へ返送してください（' + r.v[6] + '）。' : '商品はお客様へお返しください。在庫に登録済みなら、オーナーが削除してください。')); } catch (e) {}
    return { ok: true, deal: dealPublic_(dealRow_(id).v) };
  }
  if (b.answer !== 'agree') return { ok: false, error: 'answer' };
  let bankCell = '';
  if (r.v[11] === '振込') {
    const bank = bankIn_(b.bank);
    if (!bank || !/^\d{3}$/.test(bank.branchNo || '') || !/^\d{7}$/.test(bank.no)) return { ok: false, error: 'bank' };
    bankCell = JSON.stringify(bank);
  }
  dealsTab_().getRange(r.row, 13).setValue(DEAL_ST.agreed); dealsTab_().getRange(r.row, 15).setValue(now_());
  if (bankCell) dealsTab_().getRange(r.row, 17).setValue(bankCell);
  try {
    tgSend_('✅ 同意 ' + id + ' ' + r.v[2] + ' ¥' + total.toLocaleString() + '（' + dealCount_(items) + '点）\n' +
      (r.v[11] === '振込' ? '振込をお願いします（口座 ****' + JSON.parse(bankCell).no.slice(-4) + '、詳細は 買取確定 タブ）。振込後 /paid ' + id : '店頭で現金をお支払いし、在庫アプリで「支払済」にしてください。'));
  } catch (e) {}
  return { ok: true, deal: dealPublic_(dealRow_(id).v) };
}

/* ---------- final-price PDF (background, like AppForm.gs) ---------- */
function dealKick_() {
  try {
    const c = CacheService.getScriptCache(); if (c.get('deal:kick')) return;
    c.put('deal:kick', '1', 90);
    ScriptApp.newTrigger('dealBuildPending').timeBased().after(15 * 1000).create();
  } catch (err) { console.error('deal kick', err && err.message); }
}
async function dealBuildPending() {
  const c = CacheService.getScriptCache();
  if (c.get('deal:busy')) return; c.put('deal:busy', '1', 330);
  try {
    try { ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'dealBuildPending') ScriptApp.deleteTrigger(t); }); } catch (e) {}
    const sh = dealsTab_(), v = sh.getDataRange().getValues();
    for (let i = 1; i < v.length; i++) {
      const st = String(v[i][18]); if (st !== 'pending' && !/^try\d$/.test(st)) continue;
      try {
        const m = findMember_(function (r) { return r[0] === v[i][2]; });
        const items = dealItems_(v[i]), day = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
        let addr1 = m ? String(m.v[7] || '') : '', zip = m ? String(m.v[6] || '').replace(/\D/g, '') : '';
        const bank = v[i][16] ? JSON.parse(v[i][16]) : null;
        const data = { id: v[i][0], date: day, way: v[i][5] === '郵送' ? 'mail' : 'shop', pay: v[i][11] === '振込' ? 'bank' : 'cash',
          kana: m ? m.v[4] : '', name: m ? m.v[3] : '', tel: m ? m.v[5] : '', email: v[i][3], member: v[i][4], zip: zip.length === 7 ? zip : '', addr1: addr1, addr2: '',
          bank: bank, total: Number(v[i][10]) || 0,
          items: items.map(function (it) { return { model: it.name, cap: it.cap, cond: it.cond, color: it.color, note: it.pcode, ids: it.imei ? [it.imei] : [], qty: it.qty, price: it.price }; }) };
        const dir = appMonth_('確定', day.slice(0, 7)), name = day + '_' + v[i][0] + '.pdf';
        const same = dir.getFilesByName(name);
        const file = same.hasNext() ? same.next() : dir.createFile(await appMakePdf_(data));
        sh.getRange(i + 1, 14).setValue(file.getUrl()); sh.getRange(i + 1, 19).setValue('ready');
      } catch (err) {
        const n = st === 'pending' ? 1 : Number(st.slice(3)) + 1;
        console.error('deal pdf ' + v[i][0] + ' try ' + n + ': ' + String(err && err.message).slice(0, 100));
        sh.getRange(i + 1, 19).setValue(n >= 3 ? 'failed' : 'try' + n);
        if (n >= 3) { try { tgSend_('⚠️ 最終価格PDFを作れませんでした: ' + v[i][0] + '（お客様は金額をマイページで確認できます）'); } catch (e) {} } else dealKick_();
      }
    }
  } finally { c.remove('deal:busy'); }
}
