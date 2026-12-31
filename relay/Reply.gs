/**
 * 買取日本 — Reply.gs : automatic replies to 相談 (inquiries) and customer mail typed into Telegram.
 *
 *  1. autoReplyConsult_(id, r)  — called by doPost (Code.gs) after a 相談 is saved.
 *       - contact has an e-mail address, the product matches ONE product of the price list exactly (name + capacity, or the
 *         Apple model number such as MU8F2J/A) and the 状態 is 新品・未開封 or 中古（傷が少ない）
 *           → the customer gets a price mail (range: top price down to the lowest rank, see AR_LOW_NEW / AR_LOW_USED).
 *       - any other inquiry with an e-mail address → the customer gets a polite "received, we will contact you" mail.
 *       - no e-mail address (phone / LINE) → nothing is sent, staff handle it from Telegram as before.
 *       Staff always still get the usual Telegram / mail notice, plus one line saying what was sent.
 *  2. Telegram (registered chats only), see Bot.gs handleCommand_:
 *       /mail  RQ番号またはメールアドレス  本文   → professional mail with the text typed
 *       /quote RQ番号  金額 または 下限-上限  [補足] → professional price mail with that amount
 *  Every mail is written to the tab 返信ログ. Script properties: AUTO_REPLY = off turns the automatic part off;
 *  AUTO_REPLY_DAILY (default 40) = most automatic mails per day (Gmail's own daily limit is shared with order mails).
 *  Customer-typed text never carries links into the mails (noLinks_ in Bot.gs).
 */
const AR_LOW_NEW = 94;     // % of the top price: lowest price quoted for 新品・未開封 (= the site's A rank)
const AR_LOW_USED = 65;    // % of the top price: lowest price quoted for 中古（傷が少ない） (= the site's C rank)
const AR_LOG_HEAD = ['日時', '受付番号', '宛先', '種類', '件名', '内容'];
const AR_COND_NEW = '新品・未開封';
const AR_COND_USED = '中古（傷が少ない）';
const AR_MIN_YEN = 1000, AR_MAX_YEN = 500000;   // same limits as the site: no price shown outside them

function arLogTab_() { return tab_('返信ログ', AR_LOG_HEAD); }

/* ---------- matching a typed product name to the price list ---------- */
const AR_WORDS = /docomo|ドコモ|softbank|ソフトバンク|楽天モバイル|simフリー|sim free|simfree|国内版|新品|中古|未開封|開封済み|未使用|美品|ジャンク/g;
const AR_COLORS = /スペースブラック|スペースグレイ|スペースグレー|ミッドナイト|スターライト|ブラック|ホワイト|ブルー|レッド|グリーン|ピンク|パープル|イエロー|ゴールド|シルバー|グレー|グレイ|ネイビー|チタニウム|ナチュラル|デザート|オレンジ|black|white|blue|red|green|pink|purple|yellow|gold|silver|gray|grey|navy|midnight|starlight|titanium|natural|orange|黒|白|青|赤|緑/g;

// name → { core: letters and digits only, caps: capacities in GB }
function arCore_(s) {
  let t = String(s || '').normalize('NFKC').toLowerCase();
  t = t.replace(/アイフォン|アイホン/g, 'iphone').replace(/アイパッド/g, 'ipad').replace(/アップル|apple/g, '');
  const caps = [];
  t = t.replace(/(\d+(?:\.\d+)?)\s*(gb|tb)/g, function (m, n, u) { caps.push(Math.round(Number(n) * (u === 'tb' ? 1024 : 1))); return ' '; });
  t = t.replace(AR_WORDS, ' ').replace(/(^|\s)au(?=\s|$)/g, ' ').replace(AR_COLORS, ' ');
  t = t.replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9fff]/g, '');
  return { core: t, caps: caps };
}

// Apple's Japanese model number, e.g. MU8F2J/A
function arModelNo_(s) { return (String(s || '').normalize('NFKC').toLowerCase().match(/[a-z0-9]{4,6}j\/a/) || [])[0] || ''; }

/** products: [{rjp, name, newP, usedP}] → {status:'ok', product} | {status:'none'} | {status:'ambiguous'} */
function arMatch_(query, products) {
  const q = arCore_(query);
  if (!q.core) return { status: 'none' };
  const tok = arModelNo_(query);
  const hits = [];
  products.forEach(function (p) {
    if (tok && String(p.name).normalize('NFKC').toLowerCase().indexOf(tok) >= 0) { hits.push(p); return; }
    const c = arCore_(p.name);
    if (c.core !== q.core) return;
    if (!c.caps.length && !q.caps.length) hits.push(p);
    else if (c.caps.length && q.caps.length === 1 && c.caps.indexOf(q.caps[0]) >= 0) hits.push(p);
  });
  if (!hits.length) return { status: 'none' };
  const key = function (h) { return h.newP + '/' + h.usedP; };
  if (hits.every(function (h) { return key(h) === key(hits[0]); })) return { status: 'ok', product: hits[0] };
  return { status: 'ambiguous' };
}

function arRound100_(v) { return Math.round(v / 100) * 100; }

/** → {top, low} or null when this 状態 is not quoted automatically */
function arQuote_(cond, p) {
  let top = 0, pct = 100;
  if (cond === AR_COND_NEW) { top = Number(p.newP) || 0; pct = AR_LOW_NEW; }
  else if (cond === AR_COND_USED) { top = Number(p.usedP) || 0; pct = AR_LOW_USED; }
  else return null;
  if (!(top >= AR_MIN_YEN && top <= AR_MAX_YEN)) return null;
  return { top: top, low: arRound100_(top * pct / 100) };
}

// master tab + automatic price tab → products with their current buying prices
function arProducts_() {
  const over = {};
  priceTab_().getDataRange().getValues().slice(1).forEach(function (r) {
    if (r[0]) over[r[0]] = [Number(r[2]) || 0, r[3] === '' || r[3] == null ? 0 : Number(r[3]) || 0];
  });
  const out = [];
  masterTab_().getDataRange().getValues().slice(1).forEach(function (r) {
    if (!r[0] || !r[1]) return;
    const o = over[r[0]] || [0, 0];
    out.push({ rjp: String(r[0]), name: String(r[1]), newP: o[0] > 0 ? o[0] : Number(r[4]) || 0, usedP: o[1] > 0 ? o[1] : Number(r[5]) || 0 });
  });
  return out;
}

/* ---------- mail text ---------- */
function arEmail_(contact) {
  const m = String(contact || '').normalize('NFKC').match(/[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}/);
  return m ? m[0] : '';
}
function arWho_(who) { const w = noLinks_(who).replace(/[\r\n]+/g, ' ').slice(0, 60); return w ? w + ' 様' : 'お客様'; }
function arDate_() { return Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy年M月d日'); }
// closed days (Japan time): these lines go into customer mails until the last closed day is over
const CLOSED_UNTIL = '2027-01-02';
function closedLines_() {
  if (Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd') > CLOSED_UNTIL) return [];
  return ['', '【休業のお知らせ】', '1月1日・2日は、全店舗・オフィスともに休業いたします。', '休業中にいただいたご連絡・お申し込みには、1月3日以降に順次対応いたします。'];
}
// '' when open, otherwise the first open day (change it together with closedLines_)
function closedNext_() { return closedLines_().length ? '1月3日以降の' : ''; }
function arFoot_() {
  const shop = prop_('SHOP_NAME', '買取日本');
  return closedLines_().concat(['', 'ご不明な点がございましたら、このメールにご返信ください。', '何卒よろしくお願いいたします。', '', shop, '株式会社ROYAL JAPAN', '営業時間 毎日10:00〜17:00', 'https://kaitorinihon.jp/']);
}
function arYenRange_(q) { return q.low >= q.top ? yen_(q.top) : yen_(q.low) + ' 〜 ' + yen_(q.top); }

function arPriceBody_(id, r, q, link) {
  const shop = prop_('SHOP_NAME', '買取日本');
  return [arWho_(r.who), '', 'このたびは' + shop + 'へお問い合わせいただき、ありがとうございます。', '以下の内容で、買取価格の目安をご案内いたします。', '',
    '受付番号: ' + id, '商品: ' + noLinks_(r.name), '状態: ' + r.cond, '数量: ' + r.qty, '',
    '【買取価格の目安】', '1点あたり ' + arYenRange_(q),
    '※' + arDate_() + '時点の相場です。価格は日々変動します。',
    '※最終的な買取価格は、実際の商品を検品して決定いたします。傷・付属品の有無・ネットワーク利用制限などにより、目安と異なる場合があります。', '',
    '【お申し込みについて】', '下記のページから、そのままお申し込みいただけます。', link,
    '・店頭買取（池袋・新宿・新大久保・鶴見）または郵送買取をお選びいただけます。',
    '・郵送買取の送料はお客様のご負担です。先払い（元払い）でお送りください。着払いではお受け取りできません。',
    '・お買取りには、本人確認書類（運転免許証・マイナンバーカード（表面のみ）・パスポート・在留カードなど）が必要です。']
    .concat(chatLines_(id), arFoot_()).join('\n');
}

function arReceiptBody_(id, r) {
  const shop = prop_('SHOP_NAME', '買取日本');
  return [arWho_(r.who), '', 'このたびは' + shop + 'へお問い合わせいただき、ありがとうございます。', '以下の内容で受け付けました。', '',
    '受付番号: ' + id, '商品: ' + noLinks_(r.name), '状態: ' + r.cond, '数量: ' + r.qty, '',
    '担当者が内容を確認し、営業時間内（毎日10:00〜17:00）に、原則として1営業日以内にご連絡いたします。',
    'お写真や追加の情報をお送りいただける場合は、このメールにご返信ください。']
    .concat(chatLines_(id), arFoot_()).join('\n');
}

function arSend_(to, subject, body, id, kind, note) {
  const shop = prop_('SHOP_NAME', '買取日本');
  const opt = { name: shop }; if (prop_('NOTIFY_EMAIL')) opt.replyTo = prop_('NOTIFY_EMAIL');
  GmailApp.sendEmail(to, subject, body, opt);
  try { arLogTab_().appendRow(safeRow_([now_(), id, to, kind, subject, note || ''])); } catch (err) { console.error('reply log', err); }
}

function arSentToday_() {
  const today = now_().slice(0, 10);
  const v = arLogTab_().getDataRange().getValues();
  let n = 0;
  for (let i = v.length - 1; i >= 1; i--) {
    if (String(v[i][0] instanceof Date ? Utilities.formatDate(v[i][0], 'Asia/Tokyo', 'yyyy/MM/dd HH:mm') : v[i][0]).slice(0, 10) !== today) break;
    if (/^自動/.test(String(v[i][3]))) n++;
  }
  return n;
}

// column 15 of the 相談 tab: what was sent
function arMark_(id, text) {
  try {
    const sh = sheet_(); const v = sh.getDataRange().getValues();
    if (sh.getRange(1, 15).getValue() !== '自動返信') sh.getRange(1, 15).setValue('自動返信').setFontWeight('bold');
    for (let i = 1; i < v.length; i++) if (v[i][0] === id) { sh.getRange(i + 1, 15).setValue(text); return; }
  } catch (err) { console.error('reply mark', err); }
}

/* ---------- 1. automatic reply to a new 相談 ---------- */
function autoReplyConsult_(id, r) {
  if (prop_('AUTO_REPLY', 'on').toLowerCase() === 'off') return;
  const to = arEmail_(r.contact);
  if (!to) return;                                                         // phone / LINE: staff handle it
  if (!limit_('ar:' + idKey_(to), 2, 21600) || !limit_('ar:all', 40, 3600)) { tgSend_('⚠️ 自動返信を見送りました（回数制限）: ' + id); return; }
  if (arSentToday_() >= (Number(prop_('AUTO_REPLY_DAILY', '40')) || 40)) { tgSend_('⚠️ 自動返信の本日の上限に達しました。' + id + ' は手動で返信してください。'); return; }
  const m = arMatch_(r.name, arProducts_());
  const q = m.status === 'ok' ? arQuote_(r.cond, m.product) : null;
  if (q) {
    const link = 'https://kaitorinihon.jp/?sell=' + encodeURIComponent(m.product.rjp);
    const subject = '【' + prop_('SHOP_NAME', '買取日本') + '】買取価格のご案内（' + id + '）';
    arSend_(to, subject, arPriceBody_(id, r, q, link), id, '自動（価格）', m.product.name + ' / ' + r.cond + ' / ' + arYenRange_(q));
    arMark_(id, '価格を自動返信 ' + arYenRange_(q) + ' ' + now_());
    tgSend_('🤖 自動返信しました（価格）\n' + id + ' → ' + to + '\n' + m.product.name + ' / ' + r.cond + '\n1点あたり ' + arYenRange_(q) + '\n内容は /order ' + id + '、追加の連絡は /mail ' + id + ' 本文');
  } else {
    const why = m.status === 'ok' ? '状態が「' + r.cond + '」のため' : m.status === 'ambiguous' ? '機種が1つに絞れないため' : '価格表に同じ機種がないため';
    const subject = '【' + prop_('SHOP_NAME', '買取日本') + '】お問い合わせを受け付けました（' + id + '）';
    arSend_(to, subject, arReceiptBody_(id, r), id, '自動（受付）', why);
    arMark_(id, '受付メールを自動返信（' + why + '） ' + now_());
    tgSend_('🤖 受付メールを自動返信しました（' + why + '価格は送っていません）\n' + id + ' → ' + to + '\n価格を送る: /quote ' + id + ' 金額（例: 6000 または 4000-8000）');
  }
}

/* ---------- 2. Telegram: /mail and /quote ---------- */
// target = RQ番号 or an e-mail address → {to, id, who, row}
function arTarget_(t) {
  t = String(t || '').normalize('NFKC').trim();
  if (/^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(t)) return { to: t, id: '', who: '', row: null };
  const row = findRow_(t.toUpperCase());
  if (!row) return { error: '見つかりません: ' + t + '（RQ番号またはメールアドレスを指定してください）' };
  const to = arEmail_(row.contact);
  if (!to) return { error: row.id + ' の連絡先にメールアドレスがありません（' + row.contact + '）。電話やLINEでご連絡ください。' };
  return { to: to, id: row.id, who: row.who, row: row };
}

function arSplit_(arg) {
  const m = String(arg || '').match(/^(\S+)(?:\s+([\s\S]*))?$/);
  return m ? { target: m[1], rest: (m[2] || '').trim() } : { target: '', rest: '' };
}

function mailCommand_(arg) {
  const usage = '使い方: /mail RQ番号またはメールアドレス 本文\n例: /mail RQ-261222-2155-589 お写真を拝見しました。状態が良好ですので、お送りください。';
  const s = arSplit_(arg); if (!s.target || !s.rest) return usage;
  if (!limit_('tgmail:all', 30, 3600)) return '1時間あたりの送信上限に達しました。しばらくしてからお試しください。';
  const t = arTarget_(s.target); if (t.error) return t.error;
  const shop = prop_('SHOP_NAME', '買取日本');
  const text = s.rest.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').slice(0, 3000);
  const body = [arWho_(t.who), '', 'ご連絡ありがとうございます。' + shop + 'でございます。', '', text].concat(arFoot_()).join('\n');
  const subject = '【' + shop + '】ご連絡' + (t.id ? '（' + t.id + '）' : '');
  arSend_(t.to, subject, body, t.id, '手動（/mail）', text.slice(0, 200));
  return '✅ 送信しました → ' + t.to + '\n件名: ' + subject + '\n\n' + text;
}

function quoteCommand_(arg) {
  const usage = '使い方: /quote RQ番号 金額 [補足]\n金額は 6000 または 4000-8000（範囲）\n例: /quote RQ-261222-2155-589 4000-8000 状態により変わります';
  const s = arSplit_(arg); if (!s.target || !s.rest) return usage;
  const am = s.rest.normalize('NFKC').match(/^(\d[\d,]*)(?:\s*[-~〜～–—ー]\s*(\d[\d,]*))?\s*(?:円)?\s*([\s\S]*)$/);
  if (!am) return usage;
  let a = Number(am[1].replace(/,/g, '')), b = am[2] ? Number(am[2].replace(/,/g, '')) : a;
  if (a > b) { const x = a; a = b; b = x; }
  if (a < 100 || b > 1000000) return '金額は100円〜1,000,000円の範囲で指定してください。';
  if (!limit_('tgmail:all', 30, 3600)) return '1時間あたりの送信上限に達しました。しばらくしてからお試しください。';
  const t = arTarget_(s.target); if (t.error) return t.error;
  if (!t.row) return '/quote は受付番号（RQ-…）で使います。メールアドレスだけに送る場合は /mail を使ってください。';
  const shop = prop_('SHOP_NAME', '買取日本');
  const note = am[3].trim().replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').slice(0, 800);
  const q = { low: a, top: b };
  const body = [arWho_(t.who), '', 'このたびは' + shop + 'へお問い合わせいただき、ありがとうございます。', '担当者より、買取価格の目安をご案内いたします。', '',
    '受付番号: ' + t.id, '商品: ' + noLinks_(t.row.name), '状態: ' + t.row.cond, '数量: ' + t.row.qty, '',
    '【買取価格の目安】', '1点あたり ' + arYenRange_(q)]
    .concat(note ? ['', note] : [])
    .concat(['', '※' + arDate_() + '時点の目安です。最終的な買取価格は、実際の商品を検品して決定いたします。', '', '【お申し込みについて】', '下記のページからお申し込みいただけます。', 'https://kaitorinihon.jp/?apply=1',
      '・店頭買取（池袋・新宿・新大久保・鶴見）または郵送買取をお選びいただけます。',
    '・郵送買取の送料はお客様のご負担です。先払い（元払い）でお送りください。着払いではお受け取りできません。',
      '・お買取りには、本人確認書類（運転免許証・マイナンバーカード（表面のみ）・パスポート・在留カードなど）が必要です。'])
    .concat(chatLines_(t.id), arFoot_()).join('\n');
  const subject = '【' + shop + '】買取価格のご案内（' + t.id + '）';
  arSend_(t.to, subject, body, t.id, '手動（/quote）', arYenRange_(q) + (note ? ' / ' + note.slice(0, 100) : ''));
  return '✅ 価格メールを送信しました → ' + t.to + '\n' + t.id + ' / ' + t.row.name + '\n1点あたり ' + arYenRange_(q) + (note ? '\n補足: ' + note : '');
}
