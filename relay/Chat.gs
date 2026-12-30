/**
 * 買取日本 — Chat.gs : お取引チャット. One thread per buyback application (KT-…) or inquiry (RQ-…), on the website and in Telegram.
 *
 *  Customer (website): reads the thread, writes messages, presses 承諾する / 辞退する under a price, sees the steps that follow.
 *  Staff (Telegram, registered chats only):
 *     /offer 番号 金額 [補足]            → the fixed price goes into the chat (and by mail) with the accept / decline buttons
 *     /offer 番号 0                      → takes back a price the customer has not answered
 *     /chat 番号 本文                    → a message
 *     /return 番号 配送業者 追跡番号     → a declined mail-in item was sent back
 *     replying to a 💬 message in Telegram sends the reply to that customer ("price 45000" as a reply sends a price)
 *
 *  The thread is opened with a secret made from its number (chatSig_); the link is only given to the browser that sent the form,
 *  to the customer's own mail address and to a signed-in member. Nothing in a thread shows bank or ID details.
 *  Tab チャット: one row per message. Do not sort it or delete rows in the middle (a price is found by its row).
 *  Script properties: CHAT = off closes it. CHAT_RETURN_FEE = shop / customer: who pays the postage of a returned item
 *  (unset = shop, decided 30 Dec 2026; any other word: staff will tell them in the chat).
 */
const CHAT_HEAD = ['日時', '受付番号', '送信者', '種類', '本文', '金額', '状態', '更新日時'];
const CHAT_URL = 'https://kaitorinihon.jp/#chat=';
const CHAT_MAX_YEN = 5000000;
const CHAT_ENDED = ['支払済', '完了', 'キャンセル'];

function chatTab_() { return tab_('チャット', CHAT_HEAD); }
function chatOn_() { return prop_('CHAT', 'on').toLowerCase() !== 'off' && !!prop_('RECEIPT_KEY'); }
function chatSig_(id) { return prop_('RECEIPT_KEY') ? sha_('chat|' + String(id) + '|' + prop_('RECEIPT_KEY')).slice(0, 32) : ''; }
function chatLink_(id) { return CHAT_URL + id + '.' + chatSig_(id); }
function chatText_(v, n) { return String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, n || 1000); }
function chatWhen_(v) { return v && typeof v.getTime === 'function' ? Utilities.formatDate(v, 'Asia/Tokyo', 'yyyy/MM/dd HH:mm') : String(v || ''); }
// paragraph for the customer's mails
function chatLines_(id) { return chatOn_() ? ['', '【お取引チャット】', '買取金額のご確認・承諾、ご質問は、下のリンクのチャットからできます（お客様専用のリンクです。他の方に渡さないでください）。', chatLink_(id)] : []; }

// the application or inquiry behind a thread
function chatOf_(id) {
  const f = findById_(id); if (!f || f.kind === 'sale') return null;
  const v = f.values, order = f.kind === 'order';
  const items = order ? String(v[9]).split('\n').filter(function (x) { return x && x.indexOf('ポイント特典') !== 0; }).map(function (x) { return x.replace(/^\[RJP-\d+\]\s*/, ''); }) : [String(v[2])];
  return { id: String(v[0]), f: f, order: order, way: order ? (v[2] === '郵送買取' ? 'mail' : 'shop') : 'rq', name: String(order ? v[3] : v[8] || ''),
    email: order ? (validEmail_(String(v[5]).trim()) ? String(v[5]).trim() : '') : arEmail_(v[9]), items: items.slice(0, 10), total: order ? Number(v[11]) || 0 : 0, status: String(v[f.statusCol - 1] || '') };
}
function chatRows_(id) {
  const v = chatTab_().getDataRange().getValues(), out = [];
  for (let i = 1; i < v.length; i++) if (String(v[i][1]) === id) out.push({ n: i + 1, at: chatWhen_(v[i][0]), who: v[i][2] === 'お客様' ? 'me' : v[i][2] === '当店' ? 'shop' : 'sys', kind: String(v[i][3]), text: String(v[i][4]), yen: Number(v[i][5]) || 0, state: String(v[i][6]) });
  return out;
}
function chatAdd_(id, who, kind, text, yen, state) {
  chatTab_().appendRow(safeRow_([now_(), id, who, kind, text ? "'" + text : '', yen || '', state || '', '']));
  chatFresh_(id);
}
function chatFresh_(id) { SpreadsheetApp.flush(); CacheService.getScriptCache().remove('chat:' + id); }
function chatLastOffer_(rows) { for (let i = rows.length - 1; i >= 0; i--) if (rows[i].kind === 'offer' && rows[i].state !== '取下げ') return rows[i]; return null; }

// what the website draws. flow: wait (no price yet) / offer / accept / decline; done = how many steps are finished
function chatView_(c, rows) {
  const last = chatLastOffer_(rows), back = rows.filter(function (r) { return r.kind === 'return'; }).pop();
  const paid = c.status === '支払済' || c.status === '完了';
  let flow = 'wait', done = 0;
  if (c.order && c.status === 'キャンセル' && !(last && last.state === '辞退')) flow = 'closed';
  else if (last && last.state === '承諾') { flow = 'accept'; done = c.way === 'rq' ? 1 : paid ? 4 : 2; }
  else if (last && last.state === '辞退') { flow = 'decline'; done = c.way === 'mail' ? (back ? 3 : 1) : c.way === 'shop' ? (c.status === 'キャンセル' ? 2 : 1) : 2; }
  else if (paid) flow = 'closed';
  else if (last && last.state === '提示中') { flow = 'offer'; done = c.way === 'rq' ? 2 : 3; }
  else if (c.order) done = ['到着済', '査定中', '査定済'].indexOf(c.status) >= 0 ? 2 : 1; else done = 1;
  return { ok: true, id: c.id, way: c.way, items: c.items, flow: flow, done: done, fee: ({ shop: 'shop', customer: 'customer' })[prop_('CHAT_RETURN_FEE', 'shop')] || '', msgs: rows.slice(-120) };
}

/* ---------- website ---------- */
function handleChat_(b) {
  if (!chatOn_()) return { ok: false, error: 'off' };
  const id = String(b.id || '').toUpperCase(), key = String(b.k || '');
  if (!/^(KT|RQ)-[0-9-]{6,20}$/.test(id) || key.length !== 32 || key !== chatSig_(id)) return { ok: false, error: 'link' };   // checked before any sheet is read
  const cache = CacheService.getScriptCache();
  if (b.kind === 'chat_get') {
    if (!limit_('cg:' + id, 900, 3600)) return { ok: false, error: 'busy' };
    if (b.open) cache.put('cs:' + id, '1', 60);                    // the customer is looking at the chat: no mail for a new message
    const hit = cache.get('chat:' + id); if (hit) return JSON.parse(hit);
    const c = chatOf_(id); if (!c) return { ok: false, error: 'link' };
    const out = chatView_(c, chatRows_(id)), s = JSON.stringify(out);
    if (s.length < 30000) cache.put('chat:' + id, s, 60);          // status buttons in Telegram clear it too
    return out;
  }
  if (b.hp) return { ok: true };
  if (b.kind === 'chat_send') {
    const text = chatText_(b.text, 1000); if (!text) return { ok: false, error: 'empty' };
    if (!limit_('cp:' + id, 20, 600) || !limit_('cp:all', 200, 3600)) return { ok: false, error: 'busy' };
    const c = chatOf_(id); if (!c) return { ok: false, error: 'link' };
    chatAdd_(id, 'お客様', 'text', text);
    chatStaff_(c, text);
    return chatView_(c, chatRows_(id));
  }
  if (b.kind === 'chat_answer') {
    if (!limit_('ca:' + id, 20, 3600)) return { ok: false, error: 'busy' };
    const lock = LockService.getScriptLock(); if (!lock.tryLock(15000)) return { ok: false, error: 'busy' };
    let c, last;
    try {
      c = chatOf_(id); if (!c) return { ok: false, error: 'link' };
      last = chatLastOffer_(chatRows_(id));
      // only the price on the customer's screen can be answered, and only once
      if (!last || last.n !== Number(b.n) || last.yen !== Number(b.yen) || last.state !== '提示中' || (c.order && CHAT_ENDED.indexOf(c.status) >= 0)) return Object.assign(chatView_(c, chatRows_(id)), { ok: false, error: 'changed' });
      chatTab_().getRange(last.n, 7, 1, 2).setValues([[b.yes === true ? '承諾' : '辞退', now_()]]);
      chatAdd_(id, 'お客様', b.yes === true ? 'accept' : 'decline', '', last.yen);
      if (!c.order) { c.f.sh.getRange(c.f.row, c.f.statusCol).setValue(b.yes === true ? '承諾済' : 'キャンセル'); }
    } finally { lock.releaseLock(); }
    try { chatAnswered_(c, last.yen, b.yes === true); } catch (err) { console.error('chat answer', err); }
    return chatView_(c, chatRows_(id));
  }
  return { ok: false, error: 'kind' };
}

const CHAT_HOW = '↩️ このメッセージに返信すると、お客様に送信されます。/ Reply to this message to answer the customer.\n価格の提示 / Send a price: 返信で「price 45000」';
function chatHead_(c) { return c.id + '　' + (c.name ? c.name + ' 様' : 'お客様') + '\n' + c.items.join('\n').slice(0, 300); }
function chatStaff_(c, text) { try { tgSend_('💬 チャット ' + chatHead_(c) + '\n\n' + text + '\n\n' + CHAT_HOW); } catch (err) { console.error('chat tg', err); } }

function chatAnswered_(c, yen, yes) {
  const way = c.order ? String(c.f.values[2]) : '';
  const next = yes ? (c.way === 'mail' ? 'お振込みが済んだら、下の「お支払い済」を押してください。/ After the bank transfer, press 💴.' : c.way === 'shop' ? 'お支払いが済んだら、下の「お支払い済」を押してください。/ After paying, press 💴.' : 'お客様は次に申込フォームへ進みます。/ The customer now fills in the application form.')
    : (c.way === 'mail' ? '返送したら / After sending it back:\n/return ' + c.id + ' ヤマト 追跡番号' : c.way === 'shop' ? 'お品物をお返ししたら / After handing it back:\n/status ' + c.id + ' キャンセル' : '対応は不要です。/ Nothing to do.');
  tgSend_('💬 ' + (yes ? '✅ 承諾 / ACCEPTED ' : '❌ 辞退 / DECLINED ') + yen_(yen) + '\n' + chatHead_(c) + '\n\n' + next, undefined, yes && c.order ? orderKeyboard_(c.id, way, c.status) : undefined);
  const steps = yes
    ? (c.way === 'mail' ? ['1. お振込み手続き：お申し込み時の口座へお振込みします', '2. お振込みが完了しましたら、チャットとメールでお知らせします'] : c.way === 'shop' ? ['1. 店頭でお支払いします', '2. お取引完了です'] : ['1. 申込フォームのご入力（チャットのボタンから進めます）', '2. お品物の発送、またはご来店', '3. 検品のうえ、正式な金額を確定してお支払い'])
    : (c.way === 'mail' ? ['1. お品物の返送を準備します', '2. ' + chatFee_(), '3. 発送しましたら、追跡番号をお知らせします'] : c.way === 'shop' ? ['1. 店頭でお品物をお返しします'] : ['お手続きはこれで終了です。お品物をお送りいただく必要はありません。']);
  chatMail_(c, yes ? '買取金額の承諾を受け付けました' : '辞退を受け付けました', [yes ? '次の金額で、買取の承諾を受け付けました。' : '次の金額について、辞退を受け付けました。', '', '金額: ' + yen_(yen), '', '【今後の流れ】'].concat(steps), true);
}
function chatFee_() { const f = prop_('CHAT_RETURN_FEE', 'shop'); return f === 'shop' ? '返送料は当店が負担します' : f === 'customer' ? '返送料はお客様のご負担となります' : '返送方法と返送料は、チャットでご案内します'; }

// → '' when sent, else why not (for staff)
function chatMail_(c, title, lines, always) {
  if (!c.email) return 'メールアドレスなし / no e-mail address';
  if (!always && CacheService.getScriptCache().get('cs:' + c.id)) return 'お客様はチャットを表示中 / customer has the chat open';
  if (!always && !limit_('cmt:' + c.id, 1, 600)) return '10分以内にお知らせ済み / already notified within 10 minutes';
  if (!limit_('cmx:' + c.id, 15, 21600) || !limit_('cmx:all', 40, 3600)) return '送信上限 / mail limit reached';
  try {
    const shop = prop_('SHOP_NAME', '買取日本'), opt = { name: shop }; if (prop_('NOTIFY_EMAIL')) opt.replyTo = prop_('NOTIFY_EMAIL');
    GmailApp.sendEmail(c.email, '【' + shop + '】' + title + '（' + c.id + '）',
      [arWho_(c.name), '', 'いつもありがとうございます。' + shop + 'です。', ''].concat(lines, ['', '受付番号: ' + c.id, '商品: ' + noLinks_(c.items.join(' / ')).slice(0, 300)], chatLines_(c.id), arFoot_()).join('\n'), opt);
    return '';
  } catch (err) { console.error('chat mail', err); return 'メール送信エラー / mail error'; }
}

/* ---------- Telegram (pollTelegram already holds the script lock) ---------- */
function chatTold_(why) { return why ? '✉️ メールなし / No mail: ' + why : '✉️ お客様にメールでもお知らせしました。/ The customer was also e-mailed.'; }
function chatLinkLine_(c) { return c.email ? '' : '\nお客様に送るリンク / Link to give the customer:\n' + chatLink_(c.id); }

function chatCommand_(arg) {
  const s = arSplit_(arg); if (!s.target || !s.rest) return '使い方 / Usage: /chat 番号 本文\n例: /chat KT-261230-1234 お品物が届きました。検品後に金額をご案内します。';
  if (!chatOn_()) return 'チャットは停止中です（CHAT = off）。';
  const c = chatOf_(s.target); if (!c) return '見つかりません / Not found: ' + s.target;
  const text = chatText_(s.rest, 1500);
  chatAdd_(c.id, '当店', 'text', text);
  return '✅ チャットに送信しました / Sent → ' + c.id + (c.name ? ' ' + c.name + ' 様' : '') + '\n' + chatTold_(chatMail_(c, 'メッセージが届いています', ['担当者からのメッセージです。', '', text])) + chatLinkLine_(c);
}

function offerCommand_(arg) {
  const usage = '使い方 / Usage: /offer 番号 金額 [補足]\n例: /offer KT-261230-1234 45000 画面に小さな傷があります\n取り消し / Take back: /offer 番号 0';
  const s = arSplit_(arg); if (!s.target || !s.rest) return usage;
  if (!chatOn_()) return 'チャットは停止中です（CHAT = off）。';
  const am = s.rest.normalize('NFKC').match(/^[¥￥\\]?\s*(\d{1,3}(?:,\d{3})+|\d+)\s*円?(?=\s|$)\s*([\s\S]*)$/); if (!am) return usage;   // one amount only: "45000-50000" or "4.5" is refused
  const yen = Number(am[1].replace(/,/g, '')), c = chatOf_(s.target); if (!c) return '見つかりません / Not found: ' + s.target;
  if (c.order && CHAT_ENDED.indexOf(c.status) >= 0) return c.id + ' は「' + c.status + '」のため、価格を送れません。/ This order is already closed.';
  const last = chatLastOffer_(chatRows_(c.id));
  if (last && last.state === '承諾') return c.id + ' は ' + yen_(last.yen) + ' で承諾済みです。変更できません。/ Already accepted; it cannot be changed.';
  const pull = function () { if (last && last.state === '提示中') { chatTab_().getRange(last.n, 7, 1, 2).setValues([['取下げ', now_()]]); return true; } return false; };
  if (yen === 0) { const did = pull(); chatFresh_(c.id); return did ? '✅ 価格の提示を取り消しました / Price taken back: ' + c.id + ' ' + yen_(last.yen) : '取り消す提示がありません。/ There is no open price.'; }
  if (yen < 100 || yen > CHAT_MAX_YEN) return '金額は ¥100 〜 ' + yen_(CHAT_MAX_YEN) + ' で指定してください。';
  pull();
  const note = chatText_(am[2], 500);
  chatAdd_(c.id, '当店', 'offer', note, yen, '提示中');
  if (c.order) { c.f.sh.getRange(c.f.row, c.f.statusCol).setValue('査定済'); c.f.sh.getRange(c.f.row, 15).setValue(now_()); c.status = '査定済'; }
  else c.f.sh.getRange(c.f.row, c.f.statusCol).setValue('価格提示済');
  chatFresh_(c.id);
  const why = chatMail_(c, '買取金額のご案内', [c.order ? 'お品物の査定が完了しました。買取金額をご案内いたします。' : 'ご相談の商品の買取金額をご案内いたします。', '', '買取金額: ' + yen_(yen)].concat(note ? [note] : [], c.order ? [] : ['※実際のお品物の検品後に、正式な金額を確定します。'], ['', '下のリンクのチャットで、「承諾する」または「辞退する」をお選びください。']), true);
  return '✅ 価格を送りました / Price sent: ' + yen_(yen) + '\n' + chatHead_(c) + (note ? '\n補足: ' + note : '') +
    (c.total && yen > c.total ? '\n⚠️ 申込時の上限 ' + yen_(c.total) + ' より高い金額です。間違いなら / Higher than the maximum in the application. If wrong: /offer ' + c.id + ' 0' : '') + '\n' + chatTold_(why) + chatLinkLine_(c);
}

function returnCommand_(arg) {
  const usage = '使い方 / Usage: /return 番号 配送業者 追跡番号\n例: /return KT-261230-1234 ヤマト 123456789012';
  const m = String(arg || '').normalize('NFKC').match(/^(\S+)\s+(\S+)\s+([0-9A-Za-z-]{6,30})$/); if (!m) return usage;
  const c = chatOf_(m[1]); if (!c) return '見つかりません / Not found: ' + m[1];
  if (c.way !== 'mail') return '/return は郵送買取（KT-…）で使います。/ Only for mail-in orders.';
  const rows = chatRows_(c.id), last = chatLastOffer_(rows);
  if (!last || last.state !== '辞退') return c.id + ' はお客様が辞退していません。/ The customer has not declined.';
  if (rows.some(function (r) { return r.kind === 'return' && r.n > last.n; })) return c.id + ' は返送済みです。/ Already sent back.';
  chatAdd_(c.id, '当店', 'return', m[2] + ' ' + m[3]);
  const st = setStatus_(c.id + ' キャンセル');   // also cancels pending points
  return '📦 返送を記録しました / Return recorded: ' + c.id + '\n' + st + '\n' + chatTold_(chatMail_(c, 'お品物を返送しました', ['お品物を返送いたしました。', '', '配送業者: ' + m[2], '追跡番号: ' + m[3]], true));
}

/** A Telegram reply to one of our 💬 messages goes to that customer. → true when it was handled. */
function chatReply_(m, chat) {
  const r = m.reply_to_message, t = String((m && m.text) || '').trim();
  if (!r || !r.from || !r.from.is_bot || !/^💬/.test(String(r.text || '')) || t.charAt(0) === '/' || chats_().indexOf(chat) < 0) return false;
  const id = (String(r.text).match(/(?:KT|RQ)-[0-9-]{6,20}/) || [])[0]; if (!id) return false;
  const p = t.match(/^(?:price|offer|価格|金額)[\s:：]*([\s\S]+)$/i);
  tgSend_(p && /^[¥￥]?\s*[\d０-９]/.test(p[1]) ? offerCommand_(id + ' ' + p[1]) : chatCommand_(id + ' ' + t), chat);
  return true;
}

/** Called by setStatus_ (Bot.gs): the thread follows the order. Only orders with an accepted price get a message. */
function chatStatus_(id, status) {
  try {
    CacheService.getScriptCache().remove('chat:' + id);
    if (status !== '支払済' && status !== '完了') return;
    const rows = chatRows_(id), last = chatLastOffer_(rows);
    if (!last || last.state !== '承諾' || rows.some(function (r) { return r.kind === 'paid'; })) return;
    const c = chatOf_(id); chatAdd_(id, 'システム', 'paid', '', last.yen);
    if (c.way === 'mail') chatMail_(c, 'お振込みが完了しました', ['買取代金のお振込みが完了しました。', '', '金額: ' + yen_(last.yen), '', 'ご利用いただき、ありがとうございました。'], true);
  } catch (err) { console.error('chat status', err); }
}
