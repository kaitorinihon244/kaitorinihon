/* ---------- Website customer report for the stock app (owner 2026-12-31) ----------
 * "I want to see all the clients of the website in the system: who registered, who referred who, who is doing what, how many."
 * The stock app (owner / manager only) posts {kind:'report', key, from, to} with REPORT_KEY (made by createReportKey(); the stock
 * app keeps it as the Netlify variable RELAY_REPORT_KEY). Everything is read from the existing tabs; nothing is changed.
 * Sent back: names, e-mail, phone, member no. and KN code, counts and amounts. Never addresses, bank details, ID photos or tokens.
 * Sign-ins are logged in the tab 会員ログ (the 会員 tab keeps only the last one). */

const REPORT_MAX_PEOPLE = 3000, REPORT_MAX_FEED = 500;
function actTab_() { return tab_('会員ログ', ['日時', 'メール', '会員ID', '種類', '内容']); }
function actLog_(email, id, kind, text) {
  try { actTab_().appendRow(safeRow_([now_(), normEmail_(email), id || '', kind, String(text || '').slice(0, 200)])); } catch (e) { console.error('act log', e); }
}

function createReportKey() {
  const k = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  props_().setProperty('REPORT_KEY', k);
  console.log('REPORT_KEY made. Copy it into Netlify (stock app) as RELAY_REPORT_KEY:\n' + k);
}
function reportKeyOk_(k) {
  const want = prop_('REPORT_KEY'); k = String(k || '');
  if (!want || k.length !== want.length) return false;
  let d = 0; for (let i = 0; i < k.length; i++) d |= k.charCodeAt(i) ^ want.charCodeAt(i);
  return d === 0;
}

// 'yyyy/MM/dd HH:mm' (or a Date) → same text; '' when empty
function rpWhen_(v) { return v instanceof Date ? Utilities.formatDate(v, 'Asia/Tokyo', 'yyyy/MM/dd HH:mm') : String(v == null ? '' : v).trim(); }
function rpDay_(v) { const s = rpWhen_(v); return /^\d{4}\/\d{2}\/\d{2}/.test(s) ? s.slice(0, 10) : ''; }
function rpRows_(sh) { return sh && sh.getLastRow() > 1 ? sh.getDataRange().getValues().slice(1) : []; }
const RP_DONE_SELL = ['支払済', '完了'], RP_DONE_BUY = ['発送済', '受取済', '完了'];

function adminReport_(b) {
  if (!reportKeyOk_(b.key)) return { ok: false, error: 'key' };
  const to = /^\d{4}\/\d{2}\/\d{2}$/.test(String(b.to || '')) ? b.to : today_();
  const from = /^\d{4}\/\d{2}\/\d{2}$/.test(String(b.from || '')) ? b.from : Utilities.formatDate(new Date(Date.now() - 29 * 864e5), 'Asia/Tokyo', 'yyyy/MM/dd');
  const inRange = function (v) { const d = rpDay_(v); return !!d && d >= from && d <= to; };

  const people = {};   // mailKey → person
  const person = function (email, name, tel) {
    const e = normEmail_(email), k = mailKey_(e); if (!k || !validEmail_(e)) return null;
    let p = people[k];
    if (!p) p = people[k] = { key: k, email: e, name: '', tel: '', member: '', code: '', joined: '', how: '', lastLogin: '', logins: 0, first: '', last: '',
      sells: 0, sellsDone: 0, sellYen: 0, sellsOpen: 0, buys: 0, buysDone: 0, buyYen: 0, asks: 0, chats: 0, accepted: 0, declined: 0,
      points: 0, pending: 0, earned: 0, used: 0, refBy: null, referred: 0, referredDone: 0, source: '', promo: '' };
    if (name && !p.name) p.name = String(name).slice(0, 80);
    if (tel && !p.tel) p.tel = String(tel).slice(0, 40);
    return p;
  };
  const touch = function (p, v) { const d = rpWhen_(v); if (!/^\d{4}\//.test(d)) return; if (!p.first || d < p.first) p.first = d; if (!p.last || d > p.last) p.last = d; };
  const feed = [];
  const ev = function (when, p, type, text, yen, status) {
    if (!inRange(when)) return;
    feed.push({ at: rpWhen_(when), type: type, name: p ? p.name : '', email: p ? p.email : '', member: p ? p.member : '', text: String(text || '').slice(0, 160), yen: Number(yen) || 0, status: status || '' });
  };
  const days = {};
  const day = function (v, k) { if (!inRange(v)) return; const d = rpDay_(v); const x = days[d] || (days[d] = { day: d, signups: 0, sells: 0, buys: 0, asks: 0, logins: 0 }); x[k]++; };
  const sources = {};
  const src = function (v, s, kind) { if (!inRange(v) || !s) return; const k = srcMain_(s); const x = sources[k] || (sources[k] = { source: k, sells: 0, buys: 0, asks: 0 }); x[kind]++; };
  const tot = { signups: 0, selfSignups: 0, logins: 0, activeMembers: 0, sells: 0, sellYen: 0, sellsDone: 0, sellDoneYen: 0, buys: 0, buyYen: 0, buysDone: 0,
    asks: 0, chatMsgs: 0, accepted: 0, declined: 0, offers: 0, referrals: 0, referralsDone: 0, pointsGiven: 0, pointsUsed: 0, cancelled: 0 };
  const orderOwner = {};   // order id → person (for chat rows)

  // members
  rpRows_(membersTab_()).forEach(function (r) {
    const p = person(r[2], r[3], r[5]); if (!p) return;
    p.member = String(r[0] || ''); p.code = p.member ? refCode_(p.member) : ''; p.joined = rpWhen_(r[1]); p.lastLogin = rpWhen_(r[8]);
    touch(p, r[1]);
    if (inRange(r[1])) { tot.signups++; day(r[1], 'signups'); }
  });
  // sign-in log (from 31 Dec 2026); before that only the last sign-in is known
  const logged = {};
  rpRows_(actTab_()).forEach(function (r) {
    const p = people[mailKey_(r[1])]; if (!p) return;
    if (r[3] === 'login') { p.logins++; touch(p, r[0]); if (inRange(r[0])) { tot.logins++; logged[p.key] = 1; day(r[0], 'logins'); ev(r[0], p, 'login', 'Signed in'); } }
    if (r[3] === 'signup') { if (!p.how) p.how = 'self'; if (inRange(r[0])) tot.selfSignups++; }
  });
  Object.keys(people).forEach(function (k) {
    const p = people[k];
    if (!p.how && p.member) p.how = p.lastLogin ? 'self' : 'order';   // accounts opened by a form keep 最終ログイン empty until the first sign-in
    if (p.lastLogin && inRange(p.lastLogin) && !logged[k]) { logged[k] = 1; if (!p.logins) ev(p.lastLogin, p, 'login', 'Signed in (last sign-in)'); }
    if (p.joined && inRange(p.joined)) ev(p.joined, p, 'signup', p.how === 'self' ? 'Registered on the website' : 'Account opened by their first order');
  });
  tot.activeMembers = Object.keys(logged).length;

  // sell applications (買取)
  rpRows_(ordersTab_()).forEach(function (r) {
    if (!r[0]) return;
    const p = person(r[5], r[3], r[6]); if (!p) return;
    orderOwner[r[0]] = p; touch(p, r[1]);
    const st = String(r[13] || ''), yen = Number(r[11]) || 0;
    if (st === 'キャンセル') { if (inRange(r[1])) tot.cancelled++; return; }
    p.sells++; p.sellYen += yen;
    if (RP_DONE_SELL.indexOf(st) >= 0) p.sellsDone++; else p.sellsOpen++;
    if (!p.source && r[23]) p.source = srcMain_(r[23]);
    if (inRange(r[1])) { tot.sells++; tot.sellYen += yen; if (RP_DONE_SELL.indexOf(st) >= 0) { tot.sellsDone++; tot.sellDoneYen += yen; } }
    day(r[1], 'sells'); src(r[1], r[23], 'sells');
    ev(r[1], p, 'sell', r[0] + ' · ' + String(r[2] || '') + ' · ' + String(r[9] || '').split('\n')[0] + (Number(r[10]) > 1 ? ' (' + r[10] + ' items)' : ''), yen, st);
  });
  // purchases (販売)
  rpRows_(salesTab_()).forEach(function (r) {
    if (!r[0]) return;
    const p = person(r[6], r[4], r[7]); if (!p) return;
    orderOwner[r[0]] = p; touch(p, r[1]);
    const st = String(r[15] || ''), yen = Number(r[12]) || 0;
    if (st === 'キャンセル') { if (inRange(r[1])) tot.cancelled++; return; }
    p.buys++; p.buyYen += yen; if (RP_DONE_BUY.indexOf(st) >= 0) p.buysDone++;
    if (!p.source && r[21]) p.source = srcMain_(r[21]);
    if (inRange(r[1])) { tot.buys++; tot.buyYen += yen; if (RP_DONE_BUY.indexOf(st) >= 0) tot.buysDone++; }
    day(r[1], 'buys'); src(r[1], r[21], 'buys');
    ev(r[1], p, 'buy', r[0] + ' · ' + String(r[2] || '') + ' · ' + String(r[10] || '').split('\n')[0], yen, st);
  });
  // inquiries (相談) — counted for a person when the contact holds an e-mail address
  rpRows_(sheet_()).forEach(function (r) {
    if (!r[0]) return;
    const m = String(r[9] || '').match(/[^\s@,;<>()"']+@[^\s@,;<>()"']+\.[A-Za-z]{2,}/);
    const p = m ? person(m[0], r[8], '') : null;
    if (p) { p.asks++; touch(p, r[1]); if (!p.source && r[13]) p.source = srcMain_(r[13]); }
    if (inRange(r[1])) tot.asks++;
    day(r[1], 'asks'); src(r[1], r[13], 'asks');
    ev(r[1], p || { name: String(r[8] || ''), email: '', member: '' }, 'ask', r[0] + ' · ' + String(r[2] || '') + (r[4] ? ' · ' + r[4] : ''), 0, String(r[12] || ''));
  });
  // transaction chat
  rpRows_(chatTab_()).forEach(function (r) {
    const p = orderOwner[r[1]] || null, kind = String(r[3]), fromCustomer = r[2] === 'お客様';
    if (kind === 'offer' && r[6] === '提示中' && inRange(r[0])) tot.offers++;
    if (!fromCustomer) return;
    if (p) { touch(p, r[0]); if (kind === 'accept') p.accepted++; else if (kind === 'decline') p.declined++; else p.chats++; }
    if (inRange(r[0])) { if (kind === 'accept') tot.accepted++; else if (kind === 'decline') tot.declined++; else tot.chatMsgs++; }
    const what = kind === 'accept' ? 'Accepted our price' : kind === 'decline' ? 'Declined our price' : 'Chat: ' + String(r[4] || '').replace(/\s+/g, ' ');
    ev(r[0], p, kind === 'accept' ? 'accept' : kind === 'decline' ? 'decline' : 'chat', r[1] + ' · ' + what, r[5], '');
  });
  // points and referrals
  const pts = rpRows_(pointsTab_());
  pts.forEach(function (r) {
    const p = people[mailKey_(r[1])]; if (!p) return;
    const n = Number(r[2]) || 0, st = String(r[5] || '');
    if (st === '取消') return;
    if (st === '確定' || (st === '保留' && n < 0)) p.points += n; else if (st === '保留') p.pending += n;
    if (n > 0 && st === '確定') p.earned += n; if (n < 0) p.used -= n;
    if (inRange(r[0])) { if (n > 0) tot.pointsGiven += n; else tot.pointsUsed -= n; }
    ev(r[0], p, 'points', (n > 0 ? '+' : '') + n + 'pt · ' + String(r[3] || '') + (r[4] ? ' · ' + r[4] : ''), 0, st);
  });
  const referrals = [];
  pts.forEach(function (g) {   // friend's 紹介特典 row + introducer's 紹介 row of the same order
    if (g[3] !== '紹介特典' || g[5] === '取消') return;
    const give = pts.filter(function (r) { return r[3] === '紹介' && r[4] === g[4] && r[5] !== '取消'; })[0];
    const friend = people[mailKey_(g[1])], intro = give ? people[mailKey_(give[1])] : null;
    if (!friend || !intro) return;
    const done = g[5] === '確定';
    if (!friend.refBy) friend.refBy = { name: intro.name, email: intro.email, member: intro.member };
    intro.referred++; if (done) intro.referredDone++;
    if (inRange(g[0])) { tot.referrals++; if (done) tot.referralsDone++; }
    referrals.push({ at: rpWhen_(g[0]), by: { name: intro.name, email: intro.email, member: intro.member, code: intro.code },
      friend: { name: friend.name, email: friend.email, member: friend.member }, order: String(g[4] || ''), status: done ? 'done' : 'waiting', points: Number(g[2]) || 0 });
  });
  // mail agreement
  try { const pm = promoMap_(); Object.keys(pm).forEach(function (k) { if (people[k]) people[k].promo = pm[k].state; }); } catch (e) {}

  const list = Object.keys(people).map(function (k) { const p = people[k]; delete p.key; p.points = Math.max(0, p.points); return p; })
    .sort(function (a, b) { return a.last < b.last ? 1 : a.last > b.last ? -1 : 0; });
  const memberCount = list.filter(function (p) { return p.member; }).length;
  feed.sort(function (a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : 0; });
  return {
    ok: true, from: from, to: to, now: now_(),
    all: { people: list.length, members: memberCount, selfMembers: list.filter(function (p) { return p.how === 'self'; }).length,
      orderMembers: list.filter(function (p) { return p.how === 'order'; }).length, guests: list.length - memberCount,
      sellers: list.filter(function (p) { return p.sells > 0; }).length, buyers: list.filter(function (p) { return p.buys > 0; }).length,
      referrers: list.filter(function (p) { return p.referred > 0; }).length, mailOk: list.filter(function (p) { return p.promo === '配信中'; }).length,
      points: list.reduce(function (t, p) { return t + p.points; }, 0) },
    range: tot,
    days: Object.keys(days).sort().map(function (d) { return days[d]; }),
    sources: Object.keys(sources).map(function (k) { return sources[k]; }).sort(function (a, b) { return (b.sells + b.buys + b.asks) - (a.sells + a.buys + a.asks); }),
    people: list.slice(0, REPORT_MAX_PEOPLE), more: Math.max(0, list.length - REPORT_MAX_PEOPLE),
    referrals: referrals.sort(function (a, b) { return a.at < b.at ? 1 : -1; }),
    feed: feed.slice(0, REPORT_MAX_FEED), feedMore: Math.max(0, feed.length - REPORT_MAX_FEED),
  };
}
