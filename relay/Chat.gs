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
 *     buttons: 💰 asks for the amount and sends it as a price, 💬 ready-made messages, ⚡ closes an order at once with the paid amount
 *  The customer has ready-made messages (CHAT_Q) instead of a text box; staff see them with an English line.
 *  Store orders: when the price is accepted, the filled A4 買取申込書 is printed at the order's store (Form.gs).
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
const CHAT_NOW = 'ご来店中';   // start of ご来店予定 for a customer who is in the store right now
// ready-made messages of the customer: code → [shown in the chat, English for staff]. The site has the same codes (CT_Q in uridoki.html)
const CHAT_Q = {
  sent: ['お品物を発送しました。', 'I have shipped the item.'], got: ['お品物は届きましたか？', 'Has my item arrived?'], when: ['査定はいつ頃終わりますか？', 'When will the appraisal be finished?'],
  why: ['この金額の理由を教えてください。', 'Please tell me the reason for this price.'], more: ['もう少し高く買い取っていただけませんか？', 'Could you buy it for a little more?'], think: ['少し考える時間をください。', 'Please give me some time to think.'],
  pay: ['お振込みはいつ頃になりますか？', 'When will the bank transfer be made?'], back: ['お品物の返送はいつ頃になりますか？', 'When will my item be sent back?'],
  staff: ['スタッフを呼んでください。', 'Please call a staff member.'], call: ['お電話でのご連絡を希望します。', 'I would like a phone call.'], cancel: ['キャンセルしたいです。', 'I want to cancel.']
};
// ready-made messages of the shop (💬 button in Telegram)
const CHAT_S = [
  ['お品物が届きました。これから検品します。', 'Your item arrived; we will inspect it now'], ['ただいま査定中です。少しお待ちください。', 'Appraising now, please wait a moment'],
  ['本日中に買取金額をご案内します。', 'We will send the price today'], ['検品に時間がかかっています。もう少しお待ちください。', 'The inspection needs a little more time'],
  ['担当者からお電話でご連絡します。', 'We will phone you'], ['本人確認書類をご提示ください。', 'Please show your ID'], ['スタッフがまいります。少々お待ちください。', 'A staff member is coming to you']
];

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
  return { id: String(v[0]), f: f, order: order, way: order ? (v[2] === '郵送買取' ? 'mail' : 'shop') : 'rq', now: order && String(v[7]).indexOf(CHAT_NOW) === 0,
    pts: order ? (String(v[9]).match(/ポイント特典 \+¥[\d,]+/) || [''])[0] : '', name: String(order ? v[3] : v[8] || ''),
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
  const printed = last && rows.some(function (r) { return r.kind === 'print' && r.n > last.n; });
  let flow = 'wait', done = 0;
  if (c.order && c.status === 'キャンセル' && !(last && last.state === '辞退')) flow = 'closed';
  else if (last && last.state === '承諾') { flow = 'accept'; done = c.way === 'rq' ? 1 : c.way === 'shop' ? (paid ? 5 : printed ? 2 : 1) : paid ? 4 : 2; }
  else if (last && last.state === '辞退') { flow = 'decline'; done = c.way === 'mail' ? (back ? 3 : 1) : c.way === 'shop' ? (c.status === 'キャンセル' ? 2 : 1) : 2; }
  else if (paid) flow = 'closed';
  else if (last && last.state === '提示中') { flow = 'offer'; done = c.way === 'rq' ? 2 : 3; }
  else if (c.order) done = ['到着済', '査定中', '査定済'].indexOf(c.status) >= 0 ? 2 : 1; else done = 1;
  return { ok: true, id: c.id, way: c.now ? 'now' : c.way, items: c.items, flow: flow, done: done, fee: ({ shop: 'shop', customer: 'customer' })[prop_('CHAT_RETURN_FEE', 'shop')] || '', can: c.order && custCan_(false, c.status, !!last), msgs: rows.slice(-120) };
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
    const q = b.q && Object.prototype.hasOwnProperty.call(CHAT_Q, String(b.q)) ? CHAT_Q[b.q] : null;
    const text = q ? q[0] : chatText_(b.text, 1000); if (!text) return { ok: false, error: 'empty' };   // free text: only from pages opened before the ready-made messages
    if (!limit_('cp:' + id, 20, 600) || !limit_('cp:all', 200, 3600)) return { ok: false, error: 'busy' };
    const c = chatOf_(id); if (!c) return { ok: false, error: 'link' };
    chatAdd_(id, 'お客様', q ? 'quick' : 'text', text);
    chatStaff_(c, q ? text + '\n(' + q[1] + ')' : text);
    return chatView_(c, chatRows_(id));
  }
  if (b.kind === 'chat_print') {   // sent by the site right after 承諾する, so the form does not wait for the one-minute timer
    if (limit_('cf:' + id, 6, 3600)) formJobs_(id);
    return { ok: true };
  }
  if (b.kind === 'chat_cancel') {
    const out = custCancel_(id), c = chatOf_(id); if (!c) return { ok: false, error: 'link' };
    return Object.assign(chatView_(c, chatRows_(id)), out);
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
      else if (b.yes === true && c.way === 'shop') queueFinalForm_(id);
    } finally { lock.releaseLock(); }
    try { chatAnswered_(c, last.yen, b.yes === true); } catch (err) { console.error('chat answer', err); }
    return chatView_(c, chatRows_(id));
  }
  return { ok: false, error: 'kind' };
}

const CHAT_HOW = '↩️ このメッセージに返信すると、お客様に送信されます。/ Reply to this message to answer the customer.\n価格の提示 / Send a price: 返信で「price 45000」';
function chatHead_(c) { return c.id + '　' + (c.name ? c.name + ' 様' : 'お客様') + '\n' + c.items.join('\n').slice(0, 300); }
function chatStaff_(c, text) { try { tgSend_('💬 チャット ' + chatHead_(c) + '\n\n' + text + '\n\n' + CHAT_HOW, undefined, chatKeyboard_(c.id, c.order)); } catch (err) { console.error('chat tg', err); } }

function chatAnswered_(c, yen, yes) {
  const way = c.order ? String(c.f.values[2]) : '';
  const next = yes ? (c.way === 'mail' ? 'お振込みが済んだら、下の「お支払い済」を押してください。/ After the bank transfer, press 💴.' : c.way === 'shop' ? '買取申込書を印刷します。ご署名とお支払いが済んだら、下の「お支払い済」を押してください。/ The form is being printed. After the signature and payment, press 💴.' : 'お客様は次に申込フォームへ進みます。/ The customer now fills in the application form.')
    : (c.way === 'mail' ? '返送したら / After sending it back:\n/return ' + c.id + ' ヤマト 追跡番号' : c.way === 'shop' ? 'お品物をお返ししたら / After handing it back:\n/status ' + c.id + ' キャンセル' : '対応は不要です。/ Nothing to do.');
  tgSend_('💬 ' + (yes ? '✅ 承諾 / ACCEPTED ' : '❌ 辞退 / DECLINED ') + yen_(yen) + '\n' + chatHead_(c) + '\n\n' + next, undefined, yes && c.order ? orderKeyboard_(c.id, way, c.status) : undefined);
  const steps = yes
    ? (c.way === 'mail' ? ['1. お振込み手続き：お申し込み時の口座へお振込みします', '2. お振込みが完了しましたら、チャットとメールでお知らせします'] : c.way === 'shop' ? ['1. 買取申込書をお渡しします。内容をご確認のうえ、ご署名ください', '2. 本人確認書類を確認します', '3. 店頭でお支払いします'] : ['1. 申込フォームのご入力（チャットのボタンから進めます）', '2. お品物の発送、またはご来店', '3. 検品のうえ、正式な金額を確定してお支払い'])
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
    (c.pts ? '\n⚠️ ' + c.pts + ' を使った申込です。この金額に含まれていなければ加算してお支払いください。/ Points were used: add them if this price does not include them.' : '') +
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
  const r = m.reply_to_message, t = String((m && m.text) || '').trim(), cache = CacheService.getScriptCache();
  // the amount after a 💰 / ⚡ button: as a reply to the question, or simply as the next message in this chat
  if (t.charAt(0) !== '/' && chats_().indexOf(chat) >= 0) {
    const q = r && r.from && r.from.is_bot ? String(r.text || '').match(/^(💰|⚡)[\s\S]*?(KT-[0-9-]{6,20}|RQ-[0-9-]{6,20})/) : null, ask = cache.get('ask:' + chat);
    const job = q ? (q[1] === '💰' ? 'pr|' : 'dc|') + q[2] : !r && ask && /^[¥￥]?\s*[\d０-９][\d０-９,，]*\s*円?(\s|$)/.test(t) ? ask : '';
    if (job) {
      const id = job.slice(3), out = job.slice(0, 2) === 'pr' ? offerCommand_(id + ' ' + t) : directDone_(id, t);
      if (out.charAt(0) === '✅') cache.remove('ask:' + chat);
      tgSend_(out, chat, out.indexOf('✅ 価格を送りました') === 0 ? { inline_keyboard: [[{ text: '↩️ 取り消す / Take back', callback_data: 'px|' + id }]] } : undefined);
      return true;
    }
  }
  if (!r || !r.from || !r.from.is_bot || !/^💬/.test(String(r.text || '')) || t.charAt(0) === '/' || chats_().indexOf(chat) < 0) return false;
  const id = (String(r.text).match(/(?:KT|RQ)-[0-9-]{6,20}/) || [])[0]; if (!id) return false;
  const p = t.match(/^(?:price|offer|価格|金額)[\s:：]*([\s\S]+)$/i);
  tgSend_(p && /^[¥￥]?\s*[\d０-９]/.test(p[1]) ? offerCommand_(id + ' ' + p[1]) : chatCommand_(id + ' ' + t), chat);
  return true;
}

/* ---------- buttons under the Telegram messages ---------- */
function chatKeyboard_(id, order) {
  if (!chatOn_()) return undefined;
  const a = [{ text: '💰 価格を送る / Price', callback_data: 'pr|' + id }, { text: '💬 定型文 / Message', callback_data: 'qs|' + id }];
  return { inline_keyboard: order ? [a, [{ text: '⚡ 直接完了 / Finish directly', callback_data: 'dc|' + id }]] : [a] };
}
// → true when the button was one of ours
function chatButton_(q, chat, answer) {
  const m = String(q.data || '').match(/^(pr|px|dc|qs|qm|rp|pt)\|([A-Za-z0-9-]+)(?:\|(\d{1,2}))?$/); if (!m) return false;
  if (m[1] === 'pt') { answer(printerOk_(Number(m[2]))); return true; }
  const c = chatOf_(m[2]); if (!c) { answer('見つかりません / Not found'); return true; }
  const cache = CacheService.getScriptCache();
  if (m[1] === 'pr' || m[1] === 'dc') {
    if (c.order && CHAT_ENDED.indexOf(c.status) >= 0) { answer('終了した注文です / Already closed: ' + c.status); return true; }
    const last = chatLastOffer_(chatRows_(c.id));
    if (last && last.state === '承諾') {
      if (m[1] === 'pr') { answer('承諾済みです / Already accepted: ' + yen_(last.yen)); return true; }
      const out = directDone_(c.id, ''); answer(out); tgSend_(out, chat); return true;   // the price is already agreed: nothing to ask
    }
    cache.put('ask:' + chat, m[1] + '|' + c.id, 900);
    answer('金額を入力してください / Type the amount');
    tgSend_(m[1] === 'pr' ? '💰 買取金額を入力してください / Type the price\n' + chatHead_(c) + '\n\n例 / Example: 45000　または / or: 45000 画面に小傷'
      : '⚡ 直接完了：お支払い済みの金額を入力してください / Finish directly: type the amount you PAID\n' + chatHead_(c) + '\n\n⚠️ お客様へのお支払いが済んでから使ってください。注文は「完了」になります。/ Use this only after the customer has been paid. The order becomes "completed".',
      chat, { force_reply: true, input_field_placeholder: '45000' });
    return true;
  }
  if (m[1] === 'px') { const out = offerCommand_(c.id + ' 0'); answer(out); tgSend_(out, chat); return true; }
  if (m[1] === 'rp') { const why = reprintForm_(c.id); answer(why || '🖨 印刷します / Printing'); return true; }
  if (!chatOn_()) { answer('チャットは停止中です'); return true; }
  if (m[1] === 'qs') {
    answer('送る文を選んでください / Choose a message');
    tgSend_('💬 送る文を選んでください / Choose a message\n' + chatHead_(c), chat, { inline_keyboard: CHAT_S.map(function (s, i) { return [{ text: s[1], callback_data: 'qm|' + c.id + '|' + i }]; }) });
    return true;
  }
  const s = CHAT_S[Number(m[3])]; if (!s) { answer('不明な操作です'); return true; }
  if (!limit_('qm:' + c.id + ':' + m[3], 1, 20)) { answer('送信済みです / Already sent'); return true; }   // a double tap
  chatAdd_(c.id, '当店', 'quick', s[0]);
  const why = chatMail_(c, 'メッセージが届いています', ['担当者からのメッセージです。', '', s[0]]);
  answer('✅ 送信しました / Sent'); tgSend_('✅ ' + c.id + ' に送信 / Sent: ' + s[0] + '\n(' + s[1] + ')\n' + chatTold_(why) + chatLinkLine_(c), chat);
  return true;
}

/** ⚡ For a customer who finds the chat too complicated: staff record the agreed amount and close the order in one step. */
function directDone_(id, text) {
  const c = chatOf_(id); if (!c || !c.order) return '見つかりません / Not found: ' + id;
  if (c.status === '完了' || c.status === 'キャンセル') return c.id + ' は「' + c.status + '」です。/ Already closed.';
  const rows = chatRows_(c.id), last = chatLastOffer_(rows); let yen;
  if (last && last.state === '承諾') yen = last.yen;
  else {
    const am = String(text || '').normalize('NFKC').match(/^[¥￥\\]?\s*(\d{1,3}(?:,\d{3})+|\d+)\s*円?\s*$/); if (!am) return '金額だけを数字で入力してください（例: 45000）/ Type only the amount, e.g. 45000';
    yen = Number(am[1].replace(/,/g, '')); if (yen < 100 || yen > CHAT_MAX_YEN) return '金額は ¥100 〜 ' + yen_(CHAT_MAX_YEN) + ' で指定してください。';
    if (last && last.state === '提示中') chatTab_().getRange(last.n, 7, 1, 2).setValues([['取下げ', now_()]]);
    chatAdd_(c.id, '当店', 'offer', '', yen, '承諾');
    chatAdd_(c.id, '当店', 'accept', '', yen);   // 当店 in the 送信者 column: recorded by staff, not pressed by the customer
    if (c.way === 'shop') queueFinalForm_(c.id);
  }
  setStatus_(c.id + ' 完了');   // points, the customer's steps
  return '✅ 完了しました / Completed: ' + yen_(yen) + '\n' + chatHead_(c) + (c.way === 'shop' && !(last && last.state === '承諾') ? '\n🖨 買取申込書を印刷します / The form will be printed' : '') + (c.pts ? '\n⚠️ ' + c.pts : '');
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

/* ---------- cancel an order / customer did not come (Telegram) ----------
   Buttons 🚫 and ❌ under the order message, or /noshow and /cancel. Both show a confirmation first; the customer is mailed only after ✅.
   A no-show keeps the order open (the mail says: come any time without a new reservation, or do nothing); a cancel sets キャンセル, which also cancels pending points. */
const CANCEL_CLOSED = ['支払済', '完了', 'キャンセル', '入金確認', '発送済', '受取済'];
function cancelRow_(id, way, current) {
  if (CANCEL_CLOSED.indexOf(current) >= 0) return [];
  const no = { text: '🚫 ご来店なし / No-show', callback_data: 'cx|' + id + '|n' }, ca = { text: '❌ キャンセル / Cancel', callback_data: 'cx|' + id + '|c' };
  return [way === '郵送買取' || way === '配送' ? [ca] : [no, ca]];
}
function cancelOf_(id) {
  const f = findById_(id); if (!f || f.kind === 'request') return null;
  const v = f.values, sale = f.kind === 'sale', way = String(v[2]), at = sale ? v[14] : v[7];
  const mail = String(sale ? v[6] : v[5]).trim(), when = at instanceof Date ? Utilities.formatDate(at, 'Asia/Tokyo', 'yyyy/MM/dd') : String(at || '');
  return { id: String(v[0]), sale: sale, post: way === '郵送買取' || way === '配送', now: !sale && when.indexOf(CHAT_NOW) === 0, name: String(sale ? v[4] : v[3]), email: validEmail_(mail) ? mail : '',
    when: when, shop: String(sale ? v[3] : v[8]), items: String(sale ? v[10] : v[9]).replace(/\[RJP-\d+\]\s*/g, ''), status: String(v[f.statusCol - 1] || '') };
}
// '' = allowed, otherwise the reason why not
function cancelWhy_(o, mode) {
  if (CANCEL_CLOSED.indexOf(o.status) >= 0) return o.id + ' は「' + o.status + '」のため操作できません。/ Not possible: already ' + ({ 'キャンセル': 'cancelled', '支払済': 'paid', '完了': 'completed', '入金確認': 'paid by the customer (refund first)', '発送済': 'shipped', '受取済': 'handed over' })[o.status] + '.';
  if (mode === 'n' && (o.post || o.now)) return o.id + ' は来店予約ではありません。/ This is not a store reservation.';
  if (mode === 'n' && !o.email) return o.id + ' はメールアドレスがありません。お電話でご連絡ください。/ No e-mail address: please call the customer.';
  return '';
}
function cancelAsk_(arg, mode, chat) {
  const id = String(arg || '').trim().split(/\s+/)[0];
  if (!id) return tgSend_(mode === 'n' ? '使い方 / Usage: /noshow KT-261230-1234' : '使い方 / Usage: /cancel KT-261230-1234', chat);
  const o = cancelOf_(id); if (!o) return tgSend_('見つかりません / Not found: ' + id, chat);
  const why = cancelWhy_(o, mode); if (why) return tgSend_(why, chat);
  const d = o.when.match(/(\d{4})\D(\d{1,2})\D(\d{1,2})/), day = d ? d[1] + '/' + ('0' + d[2]).slice(-2) + '/' + ('0' + d[3]).slice(-2) : '';
  const early = mode === 'n' && !o.sale && day && day > now_().slice(0, 10);
  const b = function (text, code) { return { text: text, callback_data: 'cy|' + o.id + '|' + code }; };
  const rows = mode === 'n' ? [[b('✅ メールを送る / Send mail', 'n')]] : (o.email ? [[b('✅ キャンセルしてメール / Cancel + mail', 'c')]] : []).concat([[b('キャンセルのみ（メールなし）/ Cancel, no mail', 'q')]]);
  tgSend_((mode === 'n' ? '🚫 ご来店がなかったお客様にメールを送りますか？/ Send the no-show mail?' : '❌ この注文をキャンセルしますか？/ Cancel this order?') +
    '\n\n' + o.id + '　' + o.name + ' 様\n' + o.items.slice(0, 300) + (o.when ? '\n' + (o.sale ? '期限 / Due: ' : '予定 / Planned: ') + o.when : '') + '\n状態 / Status: ' + o.status + '\nメール / Mail: ' + (o.email || 'なし / none') +
    (early ? '\n\n⚠️ ご予約日はまだ来ていません。/ The reserved day has not come yet.' : ''), chat, { inline_keyboard: rows.concat([[b('戻る / Back', 'x')]]) });
}
// → true when the button was one of ours
function cancelButton_(q, chat, answer) {
  const m = String(q.data || '').match(/^c([xy])\|([A-Za-z0-9-]+)\|([cnqx])$/); if (!m) return false;
  if (m[1] === 'x') { answer('確認してください / Please confirm'); cancelAsk_(m[2], m[3] === 'n' ? 'n' : 'c', chat); return true; }
  const out = m[3] === 'x' ? '何も変更していません。/ Nothing was changed: ' + m[2] : cancelDo_(m[2], m[3]);
  answer(out);
  tg_('editMessageText', { chat_id: chat, message_id: String(q.message.message_id), text: out.slice(0, 4000), disable_web_page_preview: 'true' });   // the buttons go away: no second mail
  return true;
}
function cancelDo_(id, mode) {
  const o = cancelOf_(id); if (!o) return '見つかりません / Not found: ' + id;
  const why = cancelWhy_(o, mode); if (why) return why;
  if (mode === 'n') {
    if (!limit_('noshow:' + o.id, 1, 3600)) return o.id + ' には1時間以内に送信済みです。/ Already sent within the last hour.';
    const err = cancelMail_(o, 'ご来店の確認', ['ご予約の日時にご来店を確認できませんでしたので、ご連絡いたしました。', ''].concat(
      o.when ? [(o.sale ? 'お受け取り期限: ' : 'ご予約: ') + noLinks_(o.when)] : [], o.shop ? ['店舗: ' + noLinks_(o.shop)] : [], ['',
      '■ 日を改めてのご来店をご希望の場合', 'あらためてのご予約は不要です。' + closedNext_() + '営業時間内（毎日10:00〜17:00）で、ご都合のよいときにそのままご来店ください。', '',
      '■ ご希望でない場合', 'ご返信やお手続きは必要ありません。', ''],
      o.sale ? ['※お受け取り期限を過ぎた商品は、売り切れている場合がございます。'] : ['※買取金額は、ご来店当日の相場により変わる場合がございます。'], ['※すでにご来店・ご連絡をいただいている場合は、行き違いをご容赦ください。']));
    if (err) return '⚠️ ' + o.id + ' のメールを送れませんでした。/ The mail was not sent: ' + err;
    if (!o.sale && chatOn_()) chatAdd_(o.id, '当店', 'quick', 'ご予約の日時にご来店を確認できませんでした。日を改めてご来店いただける場合、ご予約は不要です。営業時間内にそのままお越しください。ご希望でない場合、ご返信は必要ありません。');
    return '🚫 ' + o.id + ' ' + o.name + ' 様に、ご来店がなかった旨のメールを送りました。注文はそのままです。/ No-show mail sent. The order stays open; press ❌ if it should be cancelled.';
  }
  const st = setStatus_(o.id + ' キャンセル'); if (st.charAt(0) !== '✅') return st;
  if (mode === 'q') return '❌ ' + o.id + ' をキャンセルしました（メールなし）。/ Cancelled, no mail sent.';
  const here = ['到着済', '査定中', '査定済'].indexOf(o.status) >= 0;
  const err = cancelMail_(o, 'キャンセルのお知らせ', ['下記の' + (o.sale ? 'ご注文' : 'お申し込み') + 'をキャンセルいたしました。'].concat(
    !o.post ? [] : o.sale ? ['', 'お振込みがまだの場合は、お振込みされないようお願いいたします。', 'すでにお振込み済みの場合は、お手数ですが、このメールにご返信ください。']
      : here ? ['', 'お預かりしているお品物はご返送いたします。' + (prop_('CHAT_RETURN_FEE', 'shop') === 'shop' ? '返送料は当店が負担します。' : '')]
      : ['', 'お品物をまだ発送されていない場合は、発送されないようお願いいたします。', 'すでに発送済みの場合は、お手数ですが、このメールにご返信ください。'],
    ['', 'お心当たりがない場合も、このメールにご返信ください。', 'またのご利用を心よりお待ちしております。']));
  return '❌ ' + o.id + ' ' + o.name + ' 様をキャンセルしました。/ Cancelled.\n' + (err ? '⚠️ メールは送れませんでした / The mail was NOT sent: ' + err : '📧 お客様にメールを送りました / The customer was mailed: ' + o.email) + (here && o.post && !o.sale ? '\n📦 お品物の返送をお願いします。/ Please send the item back.' : '');
}
// → '' when sent, otherwise the reason
function cancelMail_(o, title, lines) {
  if (!o.email) return 'メールアドレスなし / no e-mail address';
  if (!limit_('cxm:all', 40, 3600)) return '送信上限 / mail limit reached';
  try {
    const shop = prop_('SHOP_NAME', '買取日本');
    arSend_(o.email, '【' + shop + '】' + title + '（' + o.id + '）', [arWho_(o.name), '', 'いつもありがとうございます。' + shop + 'です。', ''].concat(lines, ['', '受付番号: ' + o.id, '商品: ' + noLinks_(o.items.split('\n').join(' / ')).slice(0, 300)], arFoot_()).join('\n'), o.id, title, '');
    return '';
  } catch (err) { console.error('cancel mail', err); return 'メール送信エラー / mail error'; }
}

/* ---------- the customer cancels on the website (chat or マイページ) ----------
   Only before anything has happened: no parcel received, no price given, no money transferred. Staff get a Telegram message, the customer a mail. */
const CUST_CANCEL = { order: ['受付', '確認済', '来店待ち', '到着待ち'], sale: ['来店待ち', '入金待ち'] };
function custCan_(sale, status, offered) { return !offered && CUST_CANCEL[sale ? 'sale' : 'order'].indexOf(status) >= 0; }
function offeredIds_() {
  const out = {}; if (!chatOn_()) return out;
  chatTab_().getDataRange().getValues().forEach(function (r) { if (r[3] === 'offer' && r[6] !== '取下げ') out[r[1]] = 1; });
  return out;
}
function custCancel_(id) {
  if (!limit_('cc:' + id, 5, 3600) || !limit_('cc:all', 60, 3600)) return { ok: false, error: 'busy' };
  const lock = LockService.getScriptLock(); if (!lock.tryLock(15000)) return { ok: false, error: 'busy' };
  let out;
  try {
    const o = cancelOf_(id);
    if (!o || !custCan_(o.sale, o.status, !o.sale && !!chatLastOffer_(chatRows_(o.id)))) return { ok: false, error: 'late' };
    out = cancelDo_(o.id, 'c'); if (out.charAt(0) !== '❌') return { ok: false, error: 'busy' };
  } finally { lock.releaseLock(); }
  try { tgSend_('🙋 お客様がサイトでキャンセルしました / Cancelled BY THE CUSTOMER on the website\n\n' + out); } catch (err) { console.error('customer cancel tg', err); }
  return { ok: true };
}

/* ---------- open orders with buttons (/open) ---------- */
function openSend_(from, chat) {
  const list = [], add = function (v, sale, st) { if (v[0] && CLOSED.indexOf(v[st]) < 0) list.push({ id: String(v[0]), at: String(v[0]).replace(/^\D+/, ''), way: String(v[2]), status: String(v[st]), o: v, sale: sale }); };
  ordersTab_().getDataRange().getValues().slice(1).forEach(function (v) { add(v, false, 13); });
  salesTab_().getDataRange().getValues().slice(1).forEach(function (v) { add(v, true, 15); });
  list.sort(function (a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : 0; });
  if (!list.length) return tgSend_('未完了の注文はありません。/ No open orders.', chat);
  const page = list.slice(from, from + 10), left = list.length - from - page.length;
  page.forEach(function (x) {
    const v = x.o, when = x.sale ? v[14] : v[7];
    tgSend_((x.sale ? '🛍 ' : '🛒 ') + x.id + '　' + (x.sale ? v[4] : v[3]) + ' 様\n' + x.way + (when ? '　' + (when instanceof Date ? Utilities.formatDate(when, 'Asia/Tokyo', 'yyyy/MM/dd') : when) : '') +
      '\n' + String(x.sale ? v[10] : v[9]).slice(0, 600) + '\n合計 / Total: ' + yen_(x.sale ? v[12] : v[11]) + '\n状態 / Status: ' + x.status, chat, orderKeyboard_(x.id, x.way, x.status));
  });
  tgSend_('未完了 / Open: ' + list.length + '件' + (left > 0 ? '（残り / left: ' + left + '）' : '（以上 / end）'), chat, left > 0 ? { inline_keyboard: [[{ text: '次の10件 / Next 10', callback_data: 'oo|' + (from + page.length) }]] } : undefined);
}

/* ---------- who can use the order bot ----------
   Someone new opens the bot and presses Start: the managers get ✅ 許可 / ❌ 拒否. TG_STAFF (Script property) holds the chats added this way;
   managers = registered chats that are not in TG_STAFF (added with /register). Only managers can allow or remove people. */
function staffIds_() { return prop_('TG_STAFF').split(',').map(function (x) { return x.trim(); }).filter(String); }
function managers_() { const s = staffIds_(); return chats_().filter(function (c) { return s.indexOf(c) < 0; }); }
function tgName_(u) { return noLinks_([u && u.first_name, u && u.last_name].filter(String).join(' ').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')).slice(0, 60) + (u && u.username ? ' (@' + String(u.username).slice(0, 40) + ')' : ''); }
// → true when the message came from someone who is not registered and was answered here
function accessAsk_(m, chat) {
  if (chats_().indexOf(chat) >= 0 || /^\s*\/?register\b/i.test(String(m.text || '')) || !m.chat || m.chat.type !== 'private' || !managers_().length) return false;
  const cache = CacheService.getScriptCache();
  if (!limit_('ua:' + chat, 5, 3600)) return true;
  if (cache.get('uaq:' + chat)) { tgSend_('⏳ 管理者の許可を待っています。/ Waiting for a manager to allow you.', chat); return true; }
  if (!limit_('ua:all', 10, 3600)) return true;
  cache.put('uaq:' + chat, '1', 21600);
  const b = function (text, code) { return { text: text, callback_data: 'ua|' + chat + '|' + code }; };
  managers_().forEach(function (c) {
    tgSend_('👤 このボットの利用申請です / Someone asks to use this bot\n\n' + (tgName_(m.from) || '名前なし / no name') + '\nID: ' + chat + '\n\n⚠️ 許可すると、お客様のお名前・電話番号・住所を見られ、価格の送信や注文の変更ができます。知っている人だけ許可してください。\nIf allowed, this person sees customers\' names, phone numbers and addresses, and can send prices and change orders. Allow only people you know.', c,
      { inline_keyboard: [[b('✅ 許可 / Allow', 'y'), b('❌ 拒否 / Refuse', 'n')]] });
  });
  tgSend_('📨 管理者に利用申請を送りました。許可されると、ここにお知らせします。/ Your request was sent to a manager. You will get a message here when you are allowed.', chat);
  return true;
}
function staffSave_(all, staff) { props_().setProperty('TELEGRAM_CHAT_ID', all.join(',')); props_().setProperty('TG_STAFF', staff.join(',')); }
function staffList_(chat) {
  if (managers_().indexOf(chat) < 0) return tgSend_('管理者だけが使えます。/ Managers only.', chat);
  const s = staffIds_(), rows = [];
  const text = chats_().map(function (c) {
    let n = ''; try { n = tgName_((JSON.parse(tg_('getChat', { chat_id: c }).getContentText()) || {}).result); } catch (err) { console.error('staff name', err); }
    n = n || 'ID ' + c; if (s.indexOf(c) >= 0) rows.push([{ text: '🗑 ' + n + ' を削除 / Remove', callback_data: 'ua|' + c + '|r' }]);
    return (s.indexOf(c) >= 0 ? '👤 ' : '⭐ ') + n;
  }).join('\n');
  tgSend_('👥 このボットを使える人 / People who can use this bot\n⭐ = 管理者 / manager\n\n' + text + '\n\n追加: 新しい人がこのボットを開いて Start を押すと、許可ボタンが届きます。/ To add someone: they open this bot and press Start.', chat, rows.length ? { inline_keyboard: rows } : undefined);
}
// → true when the button was one of ours
function staffButton_(q, chat, answer) {
  const o = String(q.data || '').match(/^oo\|(\d{1,4})$/); if (o) { answer('OK'); openSend_(Number(o[1]), chat); return true; }
  const m = String(q.data || '').match(/^ua\|(\d{1,20})\|([ynr])$/); if (!m) return false;
  if (managers_().indexOf(chat) < 0) { answer('管理者だけが使えます / Managers only'); return true; }
  const id = m[1], all = chats_(), s = staffIds_(), cache = CacheService.getScriptCache(), first = String((q.message && q.message.text) || '').split('\n')[2] || '';
  let out;
  if (m[2] === 'r') {
    if (s.indexOf(id) < 0) out = 'すでに一覧にありません。/ Already removed.';
    else { staffSave_(all.filter(function (x) { return x !== id; }), s.filter(function (x) { return x !== id; })); out = '🗑 削除しました。このボットは使えなくなりました。/ Removed: this person can no longer use the bot. ID: ' + id; }
    answer(out); tgSend_(out, chat); return true;
  }
  if (all.indexOf(id) >= 0) out = 'すでに許可されています。/ Already allowed: ' + first;
  else if (!cache.get('uaq:' + id)) out = 'この申請は期限切れか、拒否済みです。もう一度 Start を押してもらってください。/ This request has expired or was refused. Ask them to press Start again.';
  else if (m[2] === 'y') { cache.remove('uaq:' + id); staffSave_(all.concat(id), s.concat(id)); out = '✅ 許可しました / Allowed: ' + first + '\n取り消す / To undo: /staff';
    tgSend_('✅ 登録されました。新しい注文がここに届きます。/ You are registered. New orders will arrive here.\n\n🔘 /open — 未完了の注文 / open orders\n/help — コマンド一覧 / all commands', id); }
  else { cache.remove('uaq:' + id); out = '❌ 拒否しました / Refused: ' + first; tgSend_('登録されませんでした。/ Your request was not accepted.', id); }
  answer(out); tg_('editMessageText', { chat_id: chat, message_id: String(q.message.message_id), text: out.slice(0, 4000) });
  return true;
}
