/**
 * 買取日本 — お客様のメールアドレス一覧（顧客リスト）と、キャンペーンメールの自動配信
 * (same Apps Script project as Code.gs / Bot.gs / Member.gs)
 *
 * Tabs (made automatically):
 *   顧客リスト   every email address that ever ordered, bought, asked or signed up, with counts and totals (rebuilt every morning
 *                and before each campaign; do not type into it).
 *   配信設定     who agreed to receive campaign mail (状態: 確認待ち / 配信中 / 停止). Japanese law (特定電子メール法) allows
 *                promotional mail only to people who agreed, so a customer is NOT on this list just because they bought.
 *                People agree (1) with the checkbox in the application / purchase forms or on their マイページ, (2) a signed-in
 *                member is registered at once, anyone else gets a confirmation mail first (double opt-in).
 *   配信         one row per campaign. Fill 件名 and 本文 ({{name}} = お客様のお名前), choose 対象, then set 状態:
 *                  テスト送信 → sends one copy to NOTIFY_EMAIL (状態 goes back to 下書き)
 *                  送信       → sends to everybody who agreed, in small batches (the day's mail quota is shared with order mails)
 *                  停止       → stops a running campaign
 *                予約日時 (e.g. 2026/12/25 10:00) holds a campaign until then. 対象: 全員 / 買取経験者 / 購入経験者 / 会員.
 *   配信ログ     one line per mail sent (a campaign never sends twice to the same address).
 * Every mail ends with the sender's name and address and a stop link. Run setupPromoTrigger() once to start the 10-minute timer.
 *
 * The site POSTs {kind: promo_set | promo_confirm | promo_unsub, ...}; the member page also gets 'promo' (state) from 'me'.
 */

const PROMO_SITE = 'https://kaitorinihon.jp/';
const PROMO_PER_RUN = 40;        // mails per 10-minute run
const PROMO_DAILY_CAP = 70;       // campaign mails per day (Script property PROMO_DAILY_CAP overrides); the rest of Gmail's daily limit stays free for order and sign-in mails
const CAMPAIGN_TARGETS = ['全員', '買取経験者', '購入経験者', '会員', '取引のお客様'];
const TARGET_CUSTOMERS = '取引のお客様';   // one-off notice to everybody who really traded with us (買取 or 購入), whether or not they ticked the mail box; anybody who stopped is skipped

function promoTab_() { return tab_('配信設定', ['メール', '状態', '同意日時', '経路', 'お名前', '確認日時', '停止日時']); }
function customersTab_() { return tab_('顧客リスト', ['メール', 'お名前', '電話', '会員ID', '初回', '最終', '買取回数', '購入回数', '相談回数', '買取合計', '購入合計', 'メール配信', '更新日時']); }
function campaignsTab_() { return tab_('配信', ['ID', '件名', '本文', '対象', '状態', '予約日時', '対象数', '送信済', '開始', '完了', 'メモ']); }
function mailLogTab_() { return tab_('配信ログ', ['日時', 'ID', 'メール', '結果']); }

function dateStr_(v) { return v instanceof Date ? Utilities.formatDate(v, 'Asia/Tokyo', 'yyyy/MM/dd HH:mm') : String(v == null ? '' : v); }
function promoSig_(email) {
  let salt = prop_('PROMO_SALT'); if (!salt) { salt = Utilities.getUuid(); props_().setProperty('PROMO_SALT', salt); }
  return sha_(salt + ':promo:' + normEmail_(email)).slice(0, 24);
}
function promoLink_(what, email) { return PROMO_SITE + '?promo=' + what + '&e=' + encodeURIComponent(normEmail_(email)) + '&t=' + promoSig_(email); }

/* ---------- who agreed ---------- */
function promoRow_(email) {
  const key = mailKey_(email), sh = promoTab_(), v = sh.getDataRange().getValues();
  for (let i = 1; i < v.length; i++) if (mailKey_(v[i][0]) === key) return { sh: sh, row: i + 1, v: v[i] };
  return null;
}
function promoWrite_(email, state, via, name) {
  const cur = promoRow_(email), t = now_();
  if (!cur) {
    promoTab_().appendRow(safeRow_([normEmail_(email), state, t, via || '', name || '', state === '配信中' ? t : '', state === '停止' ? t : '']));
    return;
  }
  const v = cur.v.slice();
  v[1] = state; if (name && !v[4]) v[4] = name;
  if (state === '確認待ち') { v[2] = t; v[3] = via || v[3]; v[6] = ''; }
  if (state === '配信中') { v[5] = t; if (!v[2]) v[2] = t; v[6] = ''; }
  if (state === '停止') v[6] = t;
  cur.sh.getRange(cur.row, 1, 1, 7).setValues([safeRow_(v)]);
}
function promoState_(email) { const r = promoRow_(email); return r ? String(r.v[1]) : ''; }

function promoFooter_(email, notice) {
  const addr = prop_('PROMO_ADDRESS', '〒171-0021 東京都豊島区西池袋1-10-2 日高ビル503'), tel = prop_('PROMO_TEL', '03-5927-8278'), shop = prop_('SHOP_NAME', '買取日本');
  return '\n\n――――――――――――――――――――\n' +
    (notice ? 'このメールは、これまでに' + shop + 'をご利用いただいたお客様へ、サービスのお知らせとしてお送りしています。\n' : 'このメールは、' + shop + 'のキャンペーン情報の配信にご同意いただいた方にお送りしています。\n') +
    '今後このようなメールが不要な方は、こちらから停止できます（いつでも停止できます）:\n' + promoLink_('unsub', email) + '\n\n' +
    shop + '（株式会社ROYAL JAPAN）\n' + addr + '\nTEL ' + tel + '（10:00〜17:00）\n' + PROMO_SITE;
}
function promoMail_(to, subject, body) {
  const opt = { name: prop_('SHOP_NAME', '買取日本') }; if (prop_('NOTIFY_EMAIL')) opt.replyTo = prop_('NOTIFY_EMAIL');
  GmailApp.sendEmail(to, subject, body, opt);
}

/* ---------- requests from the site ---------- */
function handlePromo_(b) {
  const s = function (v, n) { return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n || 120); };
  const shop = prop_('SHOP_NAME', '買取日本');
  if (b.kind === 'promo_set') {
    const me = b.token ? byToken_(b.token) : null;
    if (b.token && !me) return { ok: false, error: 'auth' };
    const email = me ? normEmail_(me.v[2]) : normEmail_(b.email), name = s(me ? me.v[3] : b.name, 80);
    if (!validEmail_(email)) return { ok: false, error: 'email' };
    if (!limit_('promo:' + idKey_(email), 8, 3600) || !limit_('promo:all', 120, 3600)) return { ok: false, error: 'wait' };
    const cur = promoState_(email);
    if (b.on === false) {
      if (!me) return { ok: false, error: 'auth' };
      if (cur) promoWrite_(email, '停止'); return { ok: true, state: '停止' };
    }
    if (cur === '配信中') return { ok: true, state: '配信中' };
    if (me) {   // a signed-in member already proved the address
      promoWrite_(email, '配信中', s(b.via, 40) || 'マイページ', name);
      try { promoMail_(email, '【' + shop + '】メール配信のご登録ありがとうございます', (name ? name + ' 様\n\n' : '') + 'キャンペーン情報のメール配信に登録しました。お得な情報をお届けします。' + promoFooter_(email)); } catch (e) { console.error('promo welcome', e); }
      return { ok: true, state: '配信中' };
    }
    // anyone else: confirm the address first, so nobody can sign up somebody else
    promoWrite_(email, '確認待ち', s(b.via, 40) || 'フォーム', name);
    try {
      promoMail_(email, '【' + shop + '】メール配信のご登録確認', (name ? name + ' 様\n\n' : '') + shop + 'のキャンペーン情報メールのご登録を受け付けました。\n' +
        '下のリンクを開くと登録が完了します（お心当たりがない場合は、このメールを破棄してください。登録されません）。\n\n' + promoLink_('confirm', email) + '\n\n' + shop + '\n' + PROMO_SITE);
    } catch (e) { console.error('promo confirm', e); return { ok: false, error: 'mail' }; }
    return { ok: true, state: '確認待ち' };
  }
  if (b.kind === 'promo_confirm' || b.kind === 'promo_unsub') {
    const email = normEmail_(b.e);
    if (!validEmail_(email) || String(b.t || '') !== promoSig_(email)) return { ok: false, error: 'link' };
    if (!limit_('promo:l:' + idKey_(email), 20, 3600)) return { ok: false, error: 'wait' };
    const cur = promoRow_(email);
    if (b.kind === 'promo_unsub') { if (cur) promoWrite_(email, '停止'); else promoWrite_(email, '停止', 'リンク'); return { ok: true, state: '停止' }; }
    if (!cur || cur.v[1] === '停止') return { ok: false, error: 'link' };   // an old link must not undo a stop
    if (cur.v[1] !== '配信中') {
      promoWrite_(email, '配信中');
      try { promoMail_(email, '【' + shop + '】メール配信のご登録ありがとうございます', (cur.v[4] ? cur.v[4] + ' 様\n\n' : '') + 'キャンペーン情報のメール配信に登録しました。お得な情報をお届けします。' + promoFooter_(email)); } catch (e) { console.error('promo welcome', e); }
    }
    return { ok: true, state: '配信中' };
  }
  return { ok: false, error: 'kind' };
}

/* ---------- 顧客リスト ---------- */
// every address with what it did, merged by mailbox (Gmail dots / +tags count as one)
function customerMap_() {
  const map = {};
  const rec = function (email, name, tel) {
    const e = normEmail_(email), key = mailKey_(e); if (!key || !validEmail_(e)) return null;
    let r = map[key]; if (!r) r = map[key] = { email: e, name: '', tel: '', member: '', first: '', last: '', buy: 0, sale: 0, ask: 0, buyYen: 0, saleYen: 0 };
    if (name && !r.name) r.name = String(name).slice(0, 80); if (tel && !r.tel) r.tel = String(tel).slice(0, 40);
    return r;
  };
  const touch = function (r, d) { d = dateStr_(d); if (!d) return; if (!r.first || d < r.first) r.first = d; if (!r.last || d > r.last) r.last = d; };
  ordersTab_().getDataRange().getValues().slice(1).forEach(function (x) {
    const r = rec(x[5], x[3], x[6]); if (!r) return;
    if (x[13] !== 'キャンセル') { r.buy++; r.buyYen += Number(x[11]) || 0; touch(r, x[1]); }
  });
  salesTab_().getDataRange().getValues().slice(1).forEach(function (x) {
    const r = rec(x[6], x[4], x[7]); if (!r) return;
    if (x[15] !== 'キャンセル') { r.sale++; r.saleYen += Number(x[12]) || 0; touch(r, x[1]); }
  });
  sheet_().getDataRange().getValues().slice(1).forEach(function (x) {
    const m = String(x[9] || '').match(/[^\s@,;<>()"']+@[^\s@,;<>()"']+\.[A-Za-z]{2,}/); if (!m) return;
    const r = rec(m[0], x[2], ''); if (!r) return; r.ask++; touch(r, x[1]);
  });
  membersTab_().getDataRange().getValues().slice(1).forEach(function (x) {
    const r = rec(x[2], x[3], x[5]); if (!r) return; r.member = x[0]; touch(r, x[1]);
  });
  promoTab_().getDataRange().getValues().slice(1).forEach(function (x) { rec(x[0], x[4], ''); });
  return map;
}
function promoMap_() { const m = {}; promoTab_().getDataRange().getValues().slice(1).forEach(function (x) { const k = mailKey_(x[0]); if (k) m[k] = { email: normEmail_(x[0]), state: String(x[1]), name: String(x[4] || '') }; }); return m; }

function customersRebuild() {
  const map = customerMap_(), pm = promoMap_(), t = now_();
  const rows = Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) { return a.last < b.last ? 1 : a.last > b.last ? -1 : 0; }).map(function (r) {
    const p = pm[mailKey_(r.email)];
    return [r.email, r.name, r.tel, r.member, r.first, r.last, r.buy, r.sale, r.ask, r.buyYen, r.saleYen, p ? p.state : '', t];
  });
  const sh = customersTab_(); const last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, 13).clearContent();
  if (rows.length) sh.getRange(2, 1, rows.length, 13).setValues(rows.map(safeRow_));
  props_().setProperty('PROMO_REBUILT', today_());
  return rows.length;
}

/* ---------- campaigns ---------- */
function setupPromoTrigger() {
  const has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'promoTick'; });
  if (!has) ScriptApp.newTrigger('promoTick').timeBased().everyMinutes(10).create();
  campaignsTab_(); promoTab_(); customersRebuild();
  console.log(has ? 'promoTick trigger already set' : 'promoTick trigger created (every 10 minutes)');
}
function campaignBody_(body, name) { return String(body || '').replace(/\{\{\s*name\s*\}\}/g, name || 'お客様'); }
function campaignAudience_(target) {
  const map = customerMap_(), pm = promoMap_(), out = [];
  if (target === TARGET_CUSTOMERS) {
    Object.keys(map).forEach(function (k) {
      const c = map[k]; if (!(c.buy > 0 || c.sale > 0)) return;
      if (pm[k] && pm[k].state === '停止') return;
      out.push({ email: c.email, name: c.name || (pm[k] && pm[k].name) || '' });
    });
    return out;
  }
  Object.keys(pm).forEach(function (k) {
    if (pm[k].state !== '配信中') return;
    const c = map[k] || {};
    if (target === '買取経験者' && !(c.buy > 0)) return;
    if (target === '購入経験者' && !(c.sale > 0)) return;
    if (target === '会員' && !c.member) return;
    out.push({ email: pm[k].email, name: (c.name || pm[k].name || '') });
  });
  return out;
}
function parseWhen_(v) {
  if (v instanceof Date) return v.getTime();
  const m = String(v || '').trim().match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?$/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)).getTime() : 0;   // script time zone is Asia/Tokyo
}

function promoTick() {
  const lock = LockService.getScriptLock(); if (!lock.tryLock(5000)) return;
  try {
    if (prop_('PROMO_REBUILT') !== today_() && Number(Utilities.formatDate(new Date(), 'Asia/Tokyo', 'H')) >= 4) { try { customersRebuild(); } catch (e) { console.error('rebuild', e); } }
    const sh = campaignsTab_(), v = sh.getDataRange().getValues();
    for (let i = 1; i < v.length; i++) {
      const st = String(v[i][4]);
      if (st === 'テスト送信') { campaignTest_(sh, i + 1, v[i]); continue; }
    }
    for (let i = 1; i < v.length; i++) {
      const st = String(v[i][4]);
      if (st !== '送信' && st !== '送信中') continue;
      const when = parseWhen_(v[i][5]); if (when && when > Date.now()) continue;
      campaignRun_(sh, i + 1, v[i]); break;   // one campaign per run
    }
  } catch (e) { console.error('promoTick', e); } finally { lock.releaseLock(); }
}
function campaignTest_(sh, row, v) {
  const to = prop_('NOTIFY_EMAIL'); const target = CAMPAIGN_TARGETS.indexOf(String(v[3])) >= 0 ? String(v[3]) : '全員';
  let n = ''; try { n = campaignAudience_(target).length; sh.getRange(row, 7).setValue(n); } catch (e) { console.error('count', e); }
  const memo = to ? 'テスト送信しました ' + now_() + '（対象 ' + n + '件）' : 'NOTIFY_EMAIL が未設定です';
  if (to) { try { promoMail_(to, '[テスト] ' + (v[1] || '(件名なし)'), campaignBody_(v[2], 'テスト') + promoFooter_(to, target === TARGET_CUSTOMERS)); } catch (e) { sh.getRange(row, 5, 1, 1).setValue('下書き'); sh.getRange(row, 11).setValue('失敗: ' + String(e).slice(0, 80)); return; } }
  sh.getRange(row, 5).setValue('下書き'); sh.getRange(row, 11).setValue(memo);
}
function campaignRun_(sh, row, v) {
  const id = String(v[0] || '').trim() || ('C' + row), subject = String(v[1] || '').trim(), body = String(v[2] || '').trim();
  if (!subject || !body) { sh.getRange(row, 5).setValue('下書き'); sh.getRange(row, 11).setValue('件名と本文を入れてください'); return; }
  const target = CAMPAIGN_TARGETS.indexOf(String(v[3])) >= 0 ? String(v[3]) : '全員';
  if (String(v[4]) === '送信') { try { customersRebuild(); } catch (e) { console.error('rebuild', e); } }
  const list = campaignAudience_(target);
  const log = mailLogTab_(), allLog = log.getDataRange().getValues().slice(1), logged = allLog.filter(function (r) { return String(r[1]) === id; });
  const done = {}; logged.forEach(function (r) { done[mailKey_(r[2])] = 1; });
  if (String(v[4]) === '送信') {
    sh.getRange(row, 5).setValue('送信中'); sh.getRange(row, 7).setValue(list.length); sh.getRange(row, 9).setValue(now_());
    try { tgSend_('📣 メール配信を開始します\n' + id + '「' + subject + '」\n対象: ' + target + '（' + list.length + '件）'); } catch (e) {}
  }
  const today = now_().slice(0, 10);   // counted from our own log, so no extra Google permission is needed
  const sentToday = allLog.filter(function (r) { const d = r[0] instanceof Date ? Utilities.formatDate(r[0], 'Asia/Tokyo', 'yyyy/MM/dd') : String(r[0]).slice(0, 10); return d === today && String(r[3]) === '送信'; }).length;
  const quota = (Number(prop_('PROMO_DAILY_CAP', String(PROMO_DAILY_CAP))) || PROMO_DAILY_CAP) - sentToday;
  const todo = list.filter(function (r) { return !done[mailKey_(r.email)]; });
  const n = Math.max(0, Math.min(PROMO_PER_RUN, quota, todo.length)), out = [];
  for (let i = 0; i < n; i++) {
    const r = todo[i]; let res = '送信';
    try { promoMail_(r.email, subject, campaignBody_(body, r.name) + promoFooter_(r.email, target === TARGET_CUSTOMERS)); } catch (e) { res = '失敗: ' + String(e).slice(0, 60); }
    out.push([now_(), id, r.email, res]);
  }
  if (out.length) log.getRange(log.getLastRow() + 1, 1, out.length, 4).setValues(out.map(safeRow_));
  const sent = logged.length + out.length;
  sh.getRange(row, 8).setValue(sent);
  if (todo.length - n <= 0) {
    sh.getRange(row, 5).setValue('完了'); sh.getRange(row, 10).setValue(now_());
    try { tgSend_('✅ メール配信が完了しました\n' + id + '「' + subject + '」 ' + sent + '件'); } catch (e) {}
  } else if (quota <= 0) { sh.getRange(row, 11).setValue('本日の送信上限に達しました。明日続きを送ります（' + now_() + '）'); }
}

// a customer ticked "キャンペーンのメールを受け取る" in a form: ask for confirmation by mail (a form cannot prove the address)
function promoFromForm_(b, o) {
  try {
    if (b.promo !== true && b.promo !== 'on' && b.promo !== 1) return;
    if (!validEmail_(normEmail_(o.email))) return;
    handlePromo_({ kind: 'promo_set', email: o.email, name: o.name, via: String(o.way || 'フォーム') });
  } catch (e) { console.error('promoFromForm', e); }
}

/* ---------- 紹介コード・ポイントのご案内（一度だけ） ----------
   announcePointsDraft()  → adds the campaign POINTS-INTRO in the tab 配信 with 状態 テスト送信 (one copy goes to NOTIFY_EMAIL, 対象数 is filled in)
   announcePointsSend()   → sets it to 送信 (goes to every customer who traded with us and has not stopped; one mail per address, ever) */
const POINTS_INTRO_ID = 'POINTS-INTRO';
function announcePointsDraft() {
  const sh = campaignsTab_(), v = sh.getDataRange().getValues();
  for (let i = 1; i < v.length; i++) if (String(v[i][0]) === POINTS_INTRO_ID) { sh.getRange(i + 1, 5).setValue('テスト送信'); return 'already there; test send requested'; }
  const each = Number(prop_('POINT_REFERRAL', '500')) || 500, rep = Number(prop_('POINT_REPEAT', String(each)));
  const min = Number(prop_('POINT_MIN', '5000')) || 5000;
  const body = [
    '{{name}} 様', '',
    'いつも買取日本をご利用いただき、ありがとうございます。',
    'このたび、お友だちやご家族がご利用になるたびにポイントが貯まる「紹介コード」を始めました。', '',
    '■ ポイントの貯まり方',
    '・会員登録（無料）をすると、あなた専用の紹介コードとリンクが、ずっと変わらない形でもらえます。',
    '・お友だちやご家族が、そのコードを入力する（またはリンクから申し込む）と、最初のお取引の完了後に、あなたとお友だちに' + each + 'ptずつ差し上げます。',
    (rep > 0 ? '・その後も、紹介したお友だちが買取・購入のお取引を完了するたびに、あなたに' + rep + 'ptが加算されます（回数の制限はありません）。' : ''),
    '・1pt＝1円。ご購入の値引き、または買取金額への上乗せにお使いいただけます。', '',
    '■ ご注意',
    '・対象はお取引金額が' + min.toLocaleString('ja-JP') + '円以上の場合です。',
    '・ポイントは、当店でお取引の完了を確認した後に付与されます（それまでは「確定待ち」と表示されます）。',
    '・ご自身のお申し込みや、同じメールアドレス・電話番号・口座のお取引は対象外です。現金との交換はできません。', '',
    '■ 紹介コードの確認方法',
    'https://kaitorinihon.jp/ を開き、右上の「ポイント」から、メールアドレスに届く確認コードでログインしてください（パスワードは不要です）。マイページで、紹介コード・ポイント残高・お取引の履歴をご覧いただけます。', '',
    '今後ともよろしくお願いいたします。'].filter(function (x, i, a) { return x !== '' || a[i - 1] !== ''; }).join('\n');
  sh.appendRow(safeRow_([POINTS_INTRO_ID, '【買取日本】お友だち・ご家族のご利用のたびにポイントが貯まります（紹介コードのご案内）', body, TARGET_CUSTOMERS, 'テスト送信', '', '', '', '', '', '']));
  return 'added; test send requested';
}
function announcePointsSend() {
  const sh = campaignsTab_(), v = sh.getDataRange().getValues();
  for (let i = 1; i < v.length; i++) if (String(v[i][0]) === POINTS_INTRO_ID) {
    if (String(v[i][4]) === '完了') return 'already sent';
    sh.getRange(i + 1, 5).setValue('送信'); return 'set to 送信; promoTick sends it in batches';
  }
  return 'campaign not found; run announcePointsDraft first';
}
