/**
 * 買取日本 — 会員ログイン (same Apps Script project as Code.gs / Bot.gs)
 *
 * Password-free sign-in: the customer enters their email, receives a 6-digit code by email,
 * and enters it on the site. No passwords are stored. Members live in the 会員 tab.
 *
 * The site POSTs {kind: ...}:
 *   auth_start  {email}                       → emails a code (valid 10 min, 5 tries)
 *   auth_verify {email, code}                 → {token, member}   (token valid 30 days)
 *   me          {token}                       → {member, orders, requests, points}
 *   profile     {token, name, kana, tel, zip, addr}
 *   logout      {token}
 */

const SESSION_DAYS = 30;

function membersTab_() { return tab_('会員', ['会員ID', '登録日', 'メール', 'お名前', 'フリガナ', '電話', '郵便番号', '住所', '最終ログイン', 'トークン', 'トークン期限']); }
function sha_(s) { return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8).map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join(''); }
function normEmail_(e) { return String(e || '').trim().toLowerCase().slice(0, 120); }
function validEmail_(e) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e); }

function findMember_(pred) {
  const sh = membersTab_(); const v = sh.getDataRange().getValues();
  for (let i = 1; i < v.length; i++) if (pred(v[i])) return { sh: sh, row: i + 1, v: v[i] };
  return null;
}
function memberOut_(v) { return { id: v[0], email: v[2], name: v[3], kana: v[4], tel: v[5], zip: v[6], addr: v[7] }; }
function byToken_(token) {
  if (!token || String(token).length < 20) return null;
  const h = sha_(String(token));
  const m = findMember_(function (r) { return r[9] === h; });
  if (!m) return null;
  const exp = m.v[10] instanceof Date ? m.v[10].getTime() : Date.parse(m.v[10]);
  return exp && exp > Date.now() ? m : null;
}

// Who is ordering. A signed-in customer's order always goes under the address they proved with the code, whatever the form says,
// so their history and points stay together. Script property LOGIN_REQUIRED = on refuses orders without a valid sign-in
// (leave it unset: the site sends without a login since Dec 2026, and accountForOrder_ opens the account).
function orderMember_(b) {
  const m = b.token ? byToken_(b.token) : null;
  if (!m) return prop_('LOGIN_REQUIRED') === 'on' ? { error: 'auth' } : { line: '' };
  return { email: normEmail_(m.v[2]), line: '会員: ' + m.v[0] + ' / コード ' + refCode_(m.v[0]) };
}

// adds a row to 会員; the lock keeps two customers from getting the same number
function addMember_(email, info, last, hash, exp) {
  const lock = LockService.getScriptLock(), got = lock.tryLock(8000);
  try {
    const same = function (r) { return String(r[2]).toLowerCase() === email; };
    const old = findMember_(same); if (old) return { m: old, fresh: false };
    const n = Number(prop_('MEMBER_SEQ', '0')) + 1; props_().setProperty('MEMBER_SEQ', String(n));
    membersTab_().appendRow(safeRow_(['M' + ('0000' + n).slice(-5), now_(), email].concat(info, [last, hash, exp])));
    SpreadsheetApp.flush();
    return { m: findMember_(same), fresh: true };
  } finally { if (got) lock.releaseLock(); }
}
// Sending a form also opens a free account for the address in it, so every customer has a KN code. The address is not verified yet
// (最終ログイン stays empty): nothing is shown and no points can be used until the customer logs in with a code mailed to it.
// The code goes back to the site only for a new account, so typing somebody else's address does not reveal theirs.
// Never stops an order: on any problem the order is saved without an account.
function accountForOrder_(o, who, zip, addr) {
  try {
    const email = normEmail_(o.email); if (who.email || !validEmail_(email)) return who;
    let m = findMember_(function (r) { return String(r[2]).toLowerCase() === email; }), fresh = false;
    if (!m) {
      if (!limit_('acct:all', 200, 3600)) return who;
      const a = addMember_(email, [o.name, o.kana, o.tel, zip || '', addr || ''], '', '', ''); m = a.m; fresh = a.fresh;
    }
    const code = refCode_(m.v[0]);
    who.line = '会員: ' + m.v[0] + ' / コード ' + code + (fresh ? '（新規・自動登録、メール未確認）' : m.v[8] ? '（ログインせずに送信）' : '（メール未確認）');
    if (fresh) who.code = code;
  } catch (err) { console.error('account', err); }
  return who;
}
// paragraph for the customer's confirmation mail when an account was just opened
function accountLines_(who) {
  return who.code ? ['', '【会員登録（無料）】', 'このお申し込みと同時に、会員登録が完了しました。パスワードは不要です。', '会員コード: ' + who.code,
    'https://kaitorinihon.jp/ の「会員登録・ログイン」にこのメールアドレスを入力し、届いた確認コードでログインすると、状況と履歴を確認できます。'] : [];
}

function handleMember_(b) {
  const c = CacheService.getScriptCache();
  const s = function (v, n) { return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n || 120); };

  if (b.kind === 'auth_start') {
    const email = normEmail_(b.email);
    if (!validEmail_(email)) return { ok: false, error: 'email' };
    if (c.get('cool:' + email)) return { ok: false, error: 'wait' };
    if (!limit_('auth:all', Number(prop_('AUTH_PER_HOUR', '40')) || 40, 3600) || !limit_('auth:' + idKey_(email), 6, 21600)) return { ok: false, error: 'wait' };
    const code = String(Math.floor(100000 + Math.random() * 900000));
    c.put('otp:' + email, JSON.stringify({ h: sha_(code + email), t: 0 }), 600);
    c.put('cool:' + email, '1', 60);
    const shop = prop_('SHOP_NAME', '買取日本');
    GmailApp.sendEmail(email, '【' + shop + '】ログイン確認コード ' + code,
      shop + ' のログイン確認コードです。\n\n' + code + '\n\nこのコードは10分間有効です。お心当たりがない場合は、このメールを破棄してください。',
      { name: shop });
    return { ok: true };
  }

  if (b.kind === 'auth_verify') {
    const email = normEmail_(b.email); const code = String(b.code || '').replace(/\D/g, '');
    const raw = c.get('otp:' + email);
    if (!raw) return { ok: false, error: 'expired' };
    const o = JSON.parse(raw);
    if (o.t >= 5) { c.remove('otp:' + email); return { ok: false, error: 'expired' }; }
    if (sha_(code + email) !== o.h) { o.t++; c.put('otp:' + email, JSON.stringify(o), 600); return { ok: false, error: 'code' }; }
    c.remove('otp:' + email);
    const token = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, '');
    const exp = new Date(Date.now() + SESSION_DAYS * 864e5);
    let m = findMember_(function (r) { return String(r[2]).toLowerCase() === email; });
    if (!m) {
      m = addMember_(email, ['', '', '', '', ''], now_(), sha_(token), exp).m;
      if (m.v[9] !== sha_(token)) m.sh.getRange(m.row, 9, 1, 3).setValues([[now_(), sha_(token), exp]]);
      try { tgSend_('👤 新規会員登録\n' + m.v[0] + ' ' + email); } catch (e) {}
    } else {
      const first = !m.v[8];   // opened by sending a form; this login proves the address
      m.sh.getRange(m.row, 9, 1, 3).setValues([[now_(), sha_(token), exp]]);
      m.v[8] = now_();
      if (first) try { tgSend_('✅ 会員のメール確認が完了\n' + m.v[0] + ' ' + email); } catch (e) {}
    }
    return { ok: true, token: token, member: memberOut_(m.v) };
  }

  const m = byToken_(b.token);
  if (!m) return { ok: false, error: 'auth' };

  if (b.kind === 'me') {
    const email = String(m.v[2]).toLowerCase();
    // 取引履歴: every 買取 and 購入 of this address, newest first, each with the points it earned or used and whether staff confirmed them
    const led = pointsTab_().getDataRange().getValues().slice(1).filter(function (r) { return normEmail_(r[1]) === email && r[5] !== '取消'; });
    const ptsOf = function (id) {
      let earned = 0, used = 0, pending = 0;
      led.forEach(function (r) {
        if (String(r[4]) !== String(id)) return;
        const p = Number(r[2]) || 0;
        if (r[3] === '利用') used += -Math.abs(p);
        else if (r[5] === '確定') earned += p; else pending += p;
      });
      return { earn: earned, wait: pending, used: used };
    };
    const offered = offeredIds_();   // Chat.gs: orders that already have a price
    const orders = ordersTab_().getDataRange().getValues().slice(1)
      .filter(function (r) { return String(r[5]).toLowerCase() === email; })
      .map(function (r) { return { id: r[0], date: String(r[1]), kind: 'kaitori', way: r[2], items: String(r[9]), total: Number(r[11]) || 0, status: r[13], pt: ptsOf(r[0]), ck: chatOn_() ? chatSig_(r[0]) : '', can: custCan_(false, String(r[13]), !!offered[r[0]]) }; })
      .concat(salesTab_().getDataRange().getValues().slice(1)
        .filter(function (r) { return String(r[6]).toLowerCase() === email; })
        .map(function (r) { return { id: r[0], date: String(r[1]), kind: 'sale', way: '購入・' + r[2], items: String(r[10]), total: Number(r[12]) || 0, status: r[15], pt: ptsOf(r[0]), can: custCan_(true, String(r[15]), false) }; }))
      .sort(function (a, b) { return a.date < b.date ? 1 : -1; }).slice(0, 60);
    const requests = sheet_().getDataRange().getValues().slice(1)
      .filter(function (r) { return String(r[9]).toLowerCase().indexOf(email) >= 0; })
      .slice(-20).reverse()
      .map(function (r) { return { id: r[0], date: String(r[1]), name: r[2], status: r[12], ck: chatOn_() && arEmail_(r[9]).toLowerCase() === email ? chatSig_(r[0]) : '' }; });
    const points = pointsOf_(email); points.code = refCode_(m.v[0]); points.each = referralPoints_(); points.repeat = repeatPoints_(); points.min = pointMin_();
    const mine = pointsTab_().getDataRange().getValues().slice(1).filter(function (r) { return normEmail_(r[1]) === email && (r[3] === '紹介' || r[3] === '紹介（継続）') && r[5] !== '取消'; });
    points.friends = mine.filter(function (r) { return r[3] === '紹介'; }).length;
    points.earned = mine.filter(function (r) { return r[5] === '確定'; }).reduce(function (a, r) { return a + (Number(r[2]) || 0); }, 0);
    return { ok: true, member: memberOut_(m.v), orders: orders, requests: requests, points: points, promo: promoState_(email) };
  }

  if (b.kind === 'profile') {
    const vals = [s(b.name, 80), s(b.kana, 80), s(b.tel, 40), s(b.zip, 10), s(b.addr, 200)];
    m.sh.getRange(m.row, 4, 1, 5).setValues([safeRow_(vals)]);
    m.v[3] = vals[0]; m.v[4] = vals[1]; m.v[5] = vals[2]; m.v[6] = vals[3]; m.v[7] = vals[4];
    return { ok: true, member: memberOut_(m.v) };
  }

  if (b.kind === 'order_cancel') {   // マイページ: the customer cancels an own order (Chat.gs)
    const o = cancelOf_(String(b.id || '').slice(0, 30));
    if (!o || o.email.toLowerCase() !== String(m.v[2]).toLowerCase()) return { ok: false, error: 'late' };
    return custCancel_(o.id);
  }

  if (b.kind === 'logout') {
    m.sh.getRange(m.row, 10, 1, 2).setValues([['', '']]);
    return { ok: true };
  }
  return { ok: false, error: 'kind' };
}

/* ---------- ポイント (1pt = 1円) ----------
   Every member has a referral code (link https://kaitorinihon.jp/?ref=CODE). When someone orders through it, the member and
   the friend each get POINT_REFERRAL points (Script property, default 500; 0 turns it off) as 保留, and they become 確定 only
   when staff completes the order (買取: 支払済・完了 / 販売: 発送済・受取済). キャンセル voids them and gives used points back.
   Points are kept by email address in the ポイント tab, so a friend who signs up later still finds theirs.
   Against cheating: only the friend's first transaction counts (no earlier order or purchase with that email or phone), the
   friend must not share the member's email, phone or bank account, and the transaction must be POINT_MIN yen or more
   (Script property, default 5000; 0 = no minimum; a 買取 with no listed price is left to staff).
   The code never changes. After that first order, every later order of the same friend (matched by email) that is completed
   earns the introducer POINT_REPEAT points as 紹介（継続） (Script property, default = POINT_REFERRAL; 0 = only the first order).
   The friend's own bonus is given once. The same checks apply to each order (same email, phone as the introducer = nothing). */
function pointsTab_() { return tab_('ポイント', ['日時', 'メール', 'ポイント', '種類', '注文番号', '状態', '更新日時']); }
function referralPoints_() { const v = Number(prop_('POINT_REFERRAL', '500')); return v > 0 ? Math.floor(v) : 0; }
function pointMin_() { const v = Number(prop_('POINT_MIN', '5000')); return v > 0 ? Math.floor(v) : 0; }
// the same mailbox or phone written differently still matches (Gmail dots and +tags; +81, hyphens, a leading 0 the sheet dropped)
function mailKey_(e) {
  const p = normEmail_(e).split('@'); if (p.length !== 2) return '';
  let user = p[0].split('+')[0]; const host = p[1] === 'googlemail.com' ? 'gmail.com' : p[1];
  if (host === 'gmail.com') user = user.replace(/\./g, '');
  return user + '@' + host;
}
function telKey_(v) { const d = String(v || '').normalize('NFKC').replace(/\D/g, '').replace(/^81/, '').replace(/^0+/, ''); return d.length >= 9 ? d : ''; }
function bankKey_(name, no) { const d = String(no || '').normalize('NFKC').replace(/\D/g, '').replace(/^0+/, ''); return d ? String(name || '').normalize('NFKC').replace(/\s|銀行$/g, '') + ':' + d : ''; }
// every order and purchase that was not cancelled
function dealings_() {
  const out = [];
  ordersTab_().getDataRange().getValues().slice(1).forEach(function (r) { if (r[13] !== 'キャンセル') out.push({ mail: mailKey_(r[5]), tel: telKey_(r[6]), bank: bankKey_(r[15], r[18]) }); });
  salesTab_().getDataRange().getValues().slice(1).forEach(function (r) { if (r[15] !== 'キャンセル') out.push({ mail: mailKey_(r[6]), tel: telKey_(r[7]), bank: '' }); });
  return out;
}
// why this order earns no referral points; '' when it does
function referralBlock_(owner, me, friend, tel, bank) {
  const mine = mailKey_(owner.v[2]), his = mailKey_(friend), phone = telKey_(tel), account = bank ? bankKey_(bank.name, bank.no) : '';
  if (mine === his || (me && mailKey_(me.v[2]) === mine)) return '本人の申し込み';
  const all = dealings_();
  const own = all.filter(function (d) { return d.mail === mine; });
  if (phone && (phone === telKey_(owner.v[5]) || own.some(function (d) { return d.tel === phone; }))) return '紹介者と同じ電話番号';
  if (account && own.some(function (d) { return d.bank === account; })) return '紹介者と同じ振込口座';
  if (all.some(function (d) { return d.mail === his || (phone && d.tel === phone) || (account && d.bank === account); })) return '初めてのお取引ではありません';
  const given = pointsTab_().getDataRange().getValues().slice(1).some(function (r) { return r[3] === '紹介特典' && r[5] !== '取消' && mailKey_(r[1]) === his; });
  return given ? '紹介特典は1回のみ' : '';
}
// POINT_REPEAT: what the introducer earns for each later completed order of the friend (default: the same as POINT_REFERRAL; 0 = off)
function repeatPoints_() { const raw = prop_('POINT_REPEAT', ''); if (raw === '') return referralPoints_(); const v = Number(raw); return v > 0 ? Math.floor(v) : 0; }
// who introduced this email address: the 紹介 row of the same order as the friend's (not cancelled) 紹介特典 row
function introducerOf_(friendEmail) {
  const key = mailKey_(friendEmail), rows = pointsTab_().getDataRange().getValues().slice(1);
  const gift = rows.filter(function (r) { return r[3] === '紹介特典' && r[5] !== '取消' && mailKey_(r[1]) === key; })[0];
  if (!gift) return null;
  const give = rows.filter(function (r) { return r[3] === '紹介' && r[4] === gift[4] && r[5] !== '取消'; })[0];
  return give ? findMember_(function (r) { return normEmail_(r[2]) === normEmail_(give[1]); }) : null;
}
function refCode_(memberId) {
  let salt = prop_('REF_SALT'); if (!salt) { salt = Utilities.getUuid(); props_().setProperty('REF_SALT', salt); }
  return 'KN' + sha_(salt + memberId).slice(0, 8).toUpperCase();
}
function memberByRef_(code) {
  code = String(code || '').toUpperCase();
  return /^KN[0-9A-F]{8}$/.test(code) ? findMember_(function (r) { return r[0] && refCode_(r[0]) === code; }) : null;
}
// balance: confirmed points less points already set aside for open orders; pending: points still waiting for a completed order
function pointsOf_(email) {
  email = normEmail_(email);
  const rows = pointsTab_().getDataRange().getValues().slice(1).filter(function (r) { return normEmail_(r[1]) === email; });
  let balance = 0, pending = 0;
  rows.forEach(function (r) {
    const n = Number(r[2]) || 0;
    if (r[5] === '確定' || (r[5] === '保留' && n < 0)) balance += n; else if (r[5] === '保留') pending += n;
  });
  return { balance: Math.max(0, balance), pending: pending,
    history: rows.slice(-10).reverse().map(function (r) { return { date: String(r[0]), points: Number(r[2]) || 0, kind: r[3], order: r[4], status: r[5] }; }) };
}
// Called once for each new order. Sets aside the points the signed-in member asked to use and records a referral.
// max: the most that can be used (a purchase total); 0 means no limit (a 買取 bonus is added on top).
function pointsForOrder_(id, b, email, tel, max) {
  const out = { use: 0, notes: [] };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(8000)) return out;
  try {
    if (pointsTab_().getDataRange().getValues().slice(1).some(function (r) { return r[4] === id; })) return out;   // sent twice at once
    const me = b.token ? byToken_(b.token) : null;
    const add = function (to, n, kind) { pointsTab_().appendRow(safeRow_([now_(), normEmail_(to), n, kind, id, '保留', now_()])); };
    if (me && b.usePoints) {
      let n = pointsOf_(me.v[2]).balance; if (max) n = Math.min(n, max);
      if (n > 0) { out.use = n; add(me.v[2], -n, '利用'); }
    }
    const pt = referralPoints_(), friend = normEmail_(email), ref = pt && validEmail_(friend) ? memberByRef_(b.ref) : null;
    let first = false;
    if (ref) {
      const why = referralBlock_(ref, me, friend, tel, b.way === 'mail' ? b.bank : null), min = pointMin_();
      if (why) out.notes.push('紹介: ' + ref.v[0] + ' さんのコードですが、初回特典は対象外（' + why + '）');
      else { first = true; add(ref.v[2], pt, '紹介'); add(friend, pt, '紹介特典'); out.notes.push('紹介: ' + ref.v[0] + ' さんの紹介（' + (min ? yen_(min) + '以上の' : '') + '取引が完了すると双方に ' + pt + 'pt）'); }
    }
    // every later order of a friend who was introduced earlier: the introducer earns again (POINT_REPEAT) once that order is completed
    const rp = repeatPoints_();
    if (!first && rp && validEmail_(friend)) {
      const owner = introducerOf_(friend);
      if (owner && mailKey_(owner.v[2]) !== mailKey_(friend) && !(me && mailKey_(me.v[2]) === mailKey_(owner.v[2])) && !(telKey_(tel) && telKey_(tel) === telKey_(owner.v[5]))) {
        add(owner.v[2], rp, '紹介（継続）'); out.notes.push('紹介（継続）: ' + owner.v[0] + ' さんが以前ご紹介（取引が完了すると ' + rp + 'pt）');
      }
    }
  } catch (err) { console.error('points', err); } finally { lock.releaseLock(); }
  return out;
}
const POINT_DONE = { order: ['支払済', '完了'], sale: ['発送済', '受取済'] };
function pointsSettle_(id, kind, status) {
  const next = status === 'キャンセル' ? '取消' : (POINT_DONE[kind] || []).indexOf(status) >= 0 ? '確定' : '';
  if (!next) return;
  try {
    const sh = pointsTab_(), v = sh.getDataRange().getValues();
    // the amount actually traded, read from the sheet now (staff may have corrected it after the assessment)
    let small = false; const min = pointMin_();
    if (next === '確定' && min) {
      const f = findById_(id);
      if (f) {
        let amount = Number(f.values[kind === 'sale' ? 12 : 11]) || 0;
        if (kind === 'order') v.forEach(function (r) { if (r[4] === id && r[3] === '利用') amount += Number(r[2]) || 0; });   // the bonus is not part of the goods
        small = amount < min && (kind === 'sale' || amount > 0);
      }
    }
    for (let i = 1; i < v.length; i++) {
      if (v[i][4] !== id) continue;
      const to = small && v[i][3] !== '利用' ? '取消' : next;
      if (v[i][5] !== to) sh.getRange(i + 1, 6, 1, 2).setValues([[to, now_()]]);
    }
  } catch (err) { console.error('points settle', err); }
}
