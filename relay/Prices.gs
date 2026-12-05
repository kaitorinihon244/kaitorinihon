/**
 * 買取日本 — automatic buying prices from 1-chome.com (same Apps Script project as Code.gs / Bot.gs)
 *
 * autoPrices() runs every 2 hours (setupAutoPrices installs the timer). It downloads 1-chome's
 * price list, matches it to our products with the same rules as work/ichome-match.ps1 (JAN, then
 * normalised name, then model number with matching specs), and writes the result to the 買取価格 tab.
 * The site reads that tab from ?prices=1 and applies it over its own data, so no upload is needed.
 * A price that would move beyond ×0.4–×2.5 is skipped and reported. Turn it off with the Script
 * property AUTO_PRICES = off.
 */

const PRICE_HEAD = ['RJPコード', '機種名', '買取（新品）', '買取（中古）', '開封未使用', 'カラー差額', '1丁目の商品名', '照合', '更新日時', '中古（加算前）'];
const PRICE_EVERY_HOURS = 2;   // how often autoPrices runs (1, 2, 4, 6, 8 or 12); run setupAutoPrices after changing
const IC_LISTS = [['goods', 'R0000002'], ['keitai', 'R0000001'], ['goods', 'R0000004']];
const IC_NEW_EX = /開封済|開封品|開封未使用|開封新品|使用感|傷|ジャンク|来店|難あり|欠品|中古|箱なし|本体のみ/;
const IC_OPEN = /開封済|開封品|開封未使用|開封新品/;

/* Our buying price is always lower than 1-chome's, by a fixed amount per product type (applied on every update):
   Android phones ¥3,000, iPads ¥2,000, Apple Watches ¥2,000, iPhone Duo ¥2,000, iPhone Air ¥2,000. All other iPhones and everything else stay equal to 1-chome.
   The 中古 (used) price of every iPhone and MacBook is the opposite: ¥2,000 HIGHER than 1-chome (new prices unchanged).
   The type comes from the 3rd column of the 商品マスタ tab, which holds the site's tab id (iphone / phone / google / samsung / tablet ...). Change the amounts here. */
const IC_ANDROID_TABS = ['phone', 'google', 'samsung'];
const IC_CUT_MIN = 100;
/* The amounts are kept in the Script property PRICE_RULES (JSON) and changed with the price bot (/cut, /up). These are the defaults. */
const IC_RULE_DEFAULTS = { android: 3000, ipad: 2000, watch: 2000, duo: 2000, air: 2000, pro: 2000, usediphone: 2000, usedmac: 2000 };
const IC_RULE_LABELS = { android: 'Androidスマホ（1丁目より安く）', ipad: 'iPad（安く）', watch: 'Apple Watch（安く）', duo: 'iPhone Duo（安く）', air: 'iPhone Air（安く）', pro: 'iPhone 18 Pro/Pro Max 1TB・2TB（安く）', usediphone: 'iPhone 中古（高く）', usedmac: 'MacBook 中古（高く）' };
function icRules_() {
  let o = {}; try { o = JSON.parse(prop_('PRICE_RULES', '{}')) || {}; } catch (err) { o = {}; }
  const r = {}; Object.keys(IC_RULE_DEFAULTS).forEach(function (k) { const v = Number(o[k]); r[k] = (isFinite(v) && v >= 0 && o[k] !== '' && o[k] != null) ? v : IC_RULE_DEFAULTS[k]; });
  return r;
}
function icCut_(tab, name, rules) {
  tab = String(tab || ''); name = String(name || ''); rules = rules || icRules_();
  if (IC_ANDROID_TABS.indexOf(tab) >= 0 && !/iphone|ipad|apple/i.test(name)) return rules.android;
  if (tab === 'tablet' && /ipad/i.test(name)) return rules.ipad;
  if (tab === 'tablet' && /apple\s*watch/i.test(name)) return rules.watch;
  if (tab === 'iphone' && /iphone\s*duo/i.test(name)) return rules.duo;
  if (tab === 'iphone' && /iphone\s*air/i.test(name)) return rules.air;
  if (tab === 'iphone' && /iphone\s*18\s*pro(\s*max)?\s+(1|2)tb/i.test(name)) return rules.pro;   // iPhone 18 Pro / Pro Max 1TB and 2TB
  return 0;
}
function icUp_(tab, rules) { rules = rules || icRules_(); tab = String(tab || ''); return tab === 'iphone' ? rules.usediphone : (tab === 'pc' ? rules.usedmac : 0); }   // pc = MacBook
function icRaise_(v, up) { return (v > 0 && up > 0) ? v + up : v; }
// The used price before the raise: from 1-chome (lowered by cut), else the last stored base scaled with the new price. Never compounds.
function icUsedBase_(r, lowUsed, baseUsed, baseNew, newP) {
  if (r.used > 0) return lowUsed;
  return (baseUsed > 0 && r.new > 0 && baseNew > 0) ? icRound100_(baseUsed * newP / baseNew) : (baseUsed || '');
}
function icLower_(v, cut) { return (v > 0 && cut > 0) ? Math.max(v - cut, IC_CUT_MIN) : v; }

function priceTab_() { return tab_('買取価格', PRICE_HEAD); }

function icNorm_(t) {
  if (!t) return '';
  t = String(t).normalize('NFKC').toLowerCase();
  t = t.replace(/[【\[（(][^】\]）)]*(新品|中古|国内版|simフリー|sim free|正規品)[^】\]）)]*[】\]）)]/g, '');
  t = t.replace(/simフリー|sim free|国内版|正規品|新品|未開封/g, '');
  return t.replace(/[\s　・\-_/【】\[\]（）()「」"'◆★☆,.、。]/g, '');
}
// .NET Math.Round rounds halves to even; kept so results match the PowerShell matcher
function icRound100_(v) {
  const x = v / 100, f = Math.floor(x), d = x - f;
  return (d > 0.5 ? f + 1 : d < 0.5 ? f : (f % 2 === 0 ? f : f + 1)) * 100;
}
function icCodes_(t) {
  const u = String(t || '').normalize('NFKC').toUpperCase();
  const out = (u.match(/(?<![A-Z0-9])[A-Z]{1,5}-?\d[A-Z0-9]{2,8}(?:\/A)?(?:-[A-Z0-9]{2,6})?(?![A-Z0-9])/g) || [])
    .filter(function (c) { return /[A-Z]/.test(c) && /\d/.test(c) && c.length >= 5 && !/^\d+(GB|TB|MM)$|^(GPS|USB|WIFI)/.test(c); });
  return out.filter(function (c, i) { return out.indexOf(c) === i; }).sort();
}
// key specs that must agree before two listings count as the same product
function icSpecs_(t) {
  const u = String(t || '').normalize('NFKC').toLowerCase();
  const caps = []; u.replace(/(\d+(?:\.\d+)?)\s*(tb|gb|g)(?![a-z])/g, function (m, v, unit) { caps.push(unit === 'tb' ? Number(v) * 1024 : Number(v)); return m; });
  const words = (u.match(/(?<![a-z])(pro|max|plus|mini|ultra|air|fold|flip|fe|lite|duo|xl|se|edge)(?![a-z])/g) || []);
  const big = caps.filter(function (c) { return c >= 32; });
  const one = function (rx) { const m = u.match(rx); return m ? m[1] : null; };
  return {
    cap: caps.length ? Math.max.apply(null, caps) : null,
    ncap: big.filter(function (c, i) { return big.indexOf(c) === i; }).length,
    words: words.filter(function (w, i) { return words.indexOf(w) === i; }).sort().join(','),
    inch: one(/(\d{2})(?:\.\d)?\s*(インチ|inch|型)/), mm: one(/(\d{2})\s*mm/), gen: one(/第\s*(\d+)\s*世代/),
    num: one(/(?:iphone|pixel|galaxy [sazn]|switch|ps|series|watch series)\s*(\d+[a-z]?)/)
  };
}
function icSame_(a, b) {
  const x = icSpecs_(a), y = icSpecs_(b);
  if (x.ncap > 1) return false;   // our listing groups several capacities
  const keys = ['cap', 'inch', 'mm', 'gen', 'num'];
  for (let i = 0; i < keys.length; i++) { const k = keys[i]; if (x[k] != null && y[k] != null && String(x[k]) !== String(y[k])) return false; }
  const model = function (c) { return /\/A$|^SM-|^SC[G-]|^[A-Z]\d{3}[A-Z]{2}$/.test(c); };
  const ca = icCodes_(a).filter(model), cb = icCodes_(b).filter(model);
  if (ca.length && cb.length && !ca.some(function (c) { return cb.indexOf(c) >= 0; })) return false;
  return x.words === y.words;
}

// their catalogue → one record per normalised title, plus JAN and model-number indexes
function icCatalogue_(items) {
  const theirs = {}, byJan = {}, byCode = {};
  const maxOf = function (list) { return list.reduce(function (m, d) { return Math.max(m, d.kbDetailPrice); }, 0); };
  items.forEach(function (g) {
    const k = icNorm_(g.title); if (!k) return;
    const r = theirs[k] = theirs[k] || { title: g.title, new: 0, opened: 0, used: 0, colors: {} };
    const d = (g.goodsKbDetails || []).filter(function (x) { return x.kbDetailPrice > 0; });
    if (g.kbName === '中古品') {
      const best = maxOf(d.filter(function (x) { return !/ジャンク|^J/i.test(x.kbDetailName); }));
      if (best > r.used) r.used = best;
    } else {
      const fresh = d.filter(function (x) { return !IC_NEW_EX.test(x.kbDetailName); });
      const nw = maxOf(fresh), op = maxOf(d.filter(function (x) { return IC_OPEN.test(x.kbDetailName); }));
      if (nw > r.new) r.new = nw;
      if (op > r.opened) r.opened = op;
      // colour adjustments on the 未開封/新品 detail
      const top = fresh.slice().sort(function (a, b) { return b.kbDetailPrice - a.kbDetailPrice; })[0];
      (g.keitaiColorOptions || []).forEach(function (c) {
        if (!c) return;
        const rel = top ? (c.keitaiKbDetailColorRels || []).filter(function (x) { return x.keitaiKbDetailId === top.allGoodsKbDetailId; })[0] : null;
        const cn = icNorm_(c.color); if (cn) r.colors[cn] = rel && rel.varPrice ? rel.varPrice : 0;
        if (c.jan) byJan[String(c.jan)] = r;
      });
    }
    if (g.jan) byJan[String(g.jan)] = r;
    (String(g.title).match(/\b\d{13}\b/g) || []).forEach(function (j) { byJan[j] = r; });
    icCodes_(g.title).forEach(function (c) { if (!byCode[c]) byCode[c] = r; else if (byCode[c] !== r) byCode[c] = 'AMBIG'; });
  });
  return { theirs: theirs, byJan: byJan, byCode: byCode };
}

function icDownload_() {
  const items = []; let requests = 0;
  IC_LISTS.forEach(function (l) {
    let page = 1, pages = 1;
    while (page <= pages) {
      const url = 'https://www.1-chome.com/api/' + l[0] + '/listPage?cateCode=' + l[1] + '&page=' + page + '&size=200&keyword=&isImpo=false&isCampaign=false&kbNames=&cateName=&accCode=';
      let res = null;
      for (let t = 0; t < 3 && !res; t++) {
        try { const r = UrlFetchApp.fetch(url, { muteHttpExceptions: true, headers: { Referer: 'https://www.1-chome.com/' } }); if (r.getResponseCode() === 200) res = JSON.parse(r.getContentText()); } catch (err) { }
        if (!res) Utilities.sleep(5000 * (t + 1));
      }
      if (!res || !res.data) throw new Error('1丁目の価格を取得できませんでした: ' + l[1] + ' p' + page);
      pages = Number(res.data.totalPages) || 0; requests++;
      (res.data.content || []).forEach(function (g) { items.push(g); });
      page++; Utilities.sleep(1500);
    }
  });
  return { items: items, requests: requests };
}

/** Runs every 2 hours. Safe to run by hand; does nothing while AUTO_PRICES is off. */
function autoPrices() {
  if (prop_('AUTO_PRICES', 'on') === 'off') { console.log('AUTO_PRICES is off'); return { off: true }; }
  let got;
  try { got = icDownload_(); } catch (err) {
    console.error(err); props_().setProperty('AUTO_PRICES_ERROR', now_() + ' ' + err.message);
    return { error: String(err && err.message || err) };   // keep the last good prices; nothing is written from a partial download
  }
  const cat = icCatalogue_(got.items);
  const master = masterTab_(); const mv = master.getDataRange().getValues();
  const prev = {}; priceTab_().getDataRange().getValues().slice(1).forEach(function (r) { prev[r[0]] = [Number(r[2]) || 0, Number(r[3]) || 0, Number(r[9]) || 0]; });
  const ok = function (o, n) { if (o <= 0 || n <= 0) return true; const q = n / o; return q >= 0.4 && q <= 2.5; };
  const rows = [], skipped = [], changes = [], stamp = now_(), rules = icRules_();
  for (let i = 1; i < mv.length; i++) {
    const rjp = mv[i][0], name = String(mv[i][1]), jan = String(mv[i][3] || ''), oldNew = Number(mv[i][4]) || 0, oldUsed = Number(mv[i][5]) || 0;
    let r = null, how = '';
    if (/^\d{13}$/.test(jan) && cat.byJan[jan] && icSame_(name, cat.byJan[jan].title)) { r = cat.byJan[jan]; how = 'JAN'; }
    if (!r && cat.theirs[icNorm_(name)]) { r = cat.theirs[icNorm_(name)]; how = '名称'; }
    if (!r) { const codes = icCodes_(name); for (let c = 0; c < codes.length; c++) { const cand = cat.byCode[codes[c]]; if (cand && cand !== 'AMBIG' && icSame_(name, cand.title)) { r = cand; how = '型番'; break; } } }
    if (!r || (r.new <= 0 && r.used <= 0)) continue;
    const cut = icCut_(mv[i][2], name, rules), up = icUp_(mv[i][2], rules), pv = prev[rjp];
    const baseNew = pv && pv[0] > 0 ? pv[0] : oldNew, baseUsed = pv ? (pv[2] > 0 ? pv[2] : pv[1]) : oldUsed;   // what we stored last time (without the raise)
    const lowNew = icLower_(r.new, cut), lowUsed = icLower_(r.used, cut);
    const bad = [];   // the check accepts a move to 1-chome's price or to our lowered price (the first run after a change still compares with the old, unlowered price)
    if (r.new > 0 && !ok(oldNew, lowNew) && !ok(oldNew, r.new)) bad.push('新品 ' + oldNew + '→' + lowNew);
    if (r.used > 0 && oldUsed > 0 && !ok(oldUsed, lowUsed) && !ok(oldUsed, r.used)) bad.push('中古 ' + oldUsed + '→' + lowUsed);
    if (bad.length) { skipped.push(rjp + ' ' + name.slice(0, 30) + ' ' + bad.join(', ')); continue; }
    const newP = r.new > 0 ? lowNew : oldNew;
    const usedBase = icUsedBase_(r, lowUsed, baseUsed, baseNew, newP), usedP = usedBase === '' ? '' : icRaise_(usedBase, up);
    rows.push([rjp, name, newP, usedP, r.opened ? icLower_(r.opened, cut) : '', JSON.stringify(r.colors), r.title, how, stamp, usedBase]);
    const before = prev[rjp] || [oldNew, oldUsed];
    if (newP !== before[0] || (usedP !== '' && usedP !== before[1])) changes.push({ rjp: rjp, name: name, from: before[0], to: newP });
    master.getRange(i + 1, 5, 1, 2).setValues([[newP, usedP]]);   // the bots' listed price follows
  }
  const sh = priceTab_(); sh.clearContents();
  sh.getRange(1, 1, 1, PRICE_HEAD.length).setValues([PRICE_HEAD]).setFontWeight('bold');
  if (rows.length) sh.getRange(2, 1, rows.length, PRICE_HEAD.length).setValues(rows.map(safeRow_));
  sh.setFrozenRows(1);
  CacheService.getScriptCache().remove('prices');
  props_().setProperty('AUTO_PRICES_LAST', stamp + ' ' + rows.length + '件'); props_().deleteProperty('AUTO_PRICES_ERROR');
  console.log('downloaded ' + got.items.length + ' items in ' + got.requests + ' requests; matched ' + rows.length + '; changed ' + changes.length + '; skipped ' + skipped.length);
  if (changes.length || skipped.length) {
    const up = changes.filter(function (c) { return c.to > c.from; }).length;
    const top = changes.slice().sort(function (a, b) { return Math.abs(b.to - b.from) - Math.abs(a.to - a.from); }).slice(0, 8)
      .map(function (c) { return c.rjp + ' ' + c.name.slice(0, 26) + ' ' + yen_(c.from) + '→' + yen_(c.to); });
    priceNotify_(['💹 買取価格を自動更新しました（1丁目）', '変更 ' + changes.length + '件（↑' + up + ' ↓' + (changes.length - up) + '）'].concat(top)
      .concat(skipped.length ? ['', '⚠️ 差が大きいため変更しなかった商品 ' + skipped.length + '件'].concat(skipped.slice(0, 5)) : []).join('\n'));
  }
  return { matched: rows.length, changed: changes.length, skipped: skipped.length, at: stamp };
}

/* ---------- price bot: a separate Telegram bot to change the amounts and run the price update ---------- */
// Setup: create a bot with @BotFather, save its token as the Script property PRICE_BOT_TOKEN, run setupPriceBot once, then send /register <key> to the bot.
function priceTg_(method, payload) { return UrlFetchApp.fetch('https://api.telegram.org/bot' + prop_('PRICE_BOT_TOKEN') + '/' + method, { method: 'post', payload: payload, muteHttpExceptions: true }); }
function priceChats_() { return prop_('PRICE_CHAT_ID').split(',').map(function (x) { return x.trim(); }).filter(String); }
function priceSend_(text, chat) {
  for (let i = 0; i < text.length; i += 3900) {
    const r = priceTg_('sendMessage', { chat_id: chat, text: text.slice(i, i + 3900) });
    if (r.getResponseCode() !== 200) console.error('Price bot reply failed: ' + r.getContentText().slice(0, 200));
  }
}
// price news goes to the price bot when it is set up, otherwise to the order bot as before
function priceNotify_(text) {
  if (prop_('PRICE_BOT_TOKEN') && priceChats_().length) priceChats_().forEach(function (c) { priceSend_(text, c); });
  else tgSend_(text);
}
function priceKey_() {
  let k = prop_('PRICE_KEY');
  if (!k) { k = 'prc-' + Utilities.getUuid().replace(/-/g, '').slice(0, 20); props_().setProperty('PRICE_KEY', k); }
  return k;
}
function priceRulesText_() {
  const r = icRules_();
  return Object.keys(IC_RULE_LABELS).map(function (k) { return '・' + IC_RULE_LABELS[k] + ': ' + (r[k] ? yen_(r[k]) : 'なし（0円）') + '  [' + k + ']'; }).join('\n');
}
function priceHelp_() {
  return ['💹 価格ボット', '',
    '/rules  現在の金額を表示', '/cut グループ 金額  1丁目より安くする金額（android / ipad / watch / duo / air / pro）', '/up グループ 金額  中古を高くする金額（iphone / mac）',
    '/update  今すぐ価格を更新', '/status  最終更新と設定', '/auto on|off  2時間ごとの自動更新を入/切', '', '例: /cut android 3000   /up iphone 2000   /cut air 2000   /cut duo 0（0で解除）',
    '金額を変えるとすぐに価格更新を実行します（1〜2分）。', '', 'duo=iPhone Duo、air=iPhone Air、pro=iPhone 18 Pro/Pro Max 1TB・2TB。'].join('\n');
}
function priceYen_(t) { const n = Number(String(t || '').normalize('NFKC').replace(/[,\s¥円]/g, '')); return (isFinite(n) && n >= 0 && n <= 50000 && String(t || '').trim() !== '') ? Math.round(n / 100) * 100 : null; }
// returns { reply, run }  (run = start a price update after replying)
function priceCommand_(text, chat) {
  text = String(text || '').normalize('NFKC').trim();
  const cmd = ((text.match(/^\/(\w+)/) || [])[1] || '').toLowerCase();
  const arg = text.replace(/^\/\w+(@\w+)?\s*/, '');
  const sent = (cmd === 'register' ? arg : text).normalize('NFKC').replace(/[^\w-]/g, '');
  if (sent === priceKey_()) {
    const list = priceChats_(); if (list.indexOf(chat) < 0) list.push(chat);
    props_().setProperty('PRICE_CHAT_ID', list.join(','));
    return { reply: '✅ 価格ボットに登録しました。/help でコマンド一覧を表示します。' };
  }
  if (cmd === 'register') {
    if (!limit_('preg:' + chat, 5, 3600)) return { reply: '' };   // too many wrong keys from this chat
    return { reply: '登録キーが違います（正しいキーは prc- で始まります）。' };
  }
  if (priceChats_().indexOf(chat) < 0) return { reply: 'このチャットは未登録です。/register 登録キー を送ってください。' };
  const parts = arg.split(/\s+/).filter(String);
  switch (cmd) {
    case 'start': case 'help': return { reply: priceHelp_() };
    case 'rules': return { reply: '現在の金額（1丁目の価格との差）\n' + priceRulesText_() };
    case 'status': {
      const err = prop_('AUTO_PRICES_ERROR');
      return { reply: ['最終更新: ' + (prop_('AUTO_PRICES_LAST') || 'まだありません'), '自動更新: ' + (prop_('AUTO_PRICES', 'on') === 'off' ? 'オフ' : 'オン（' + PRICE_EVERY_HOURS + '時間ごと）')].concat(err ? ['⚠️ 直近のエラー: ' + err] : []).concat(['', priceRulesText_()]).join('\n') };
    }
    case 'update': return { reply: '価格更新を開始します…（1〜2分かかります）', run: true };
    case 'auto': {
      const v = (parts[0] || '').toLowerCase(); if (v !== 'on' && v !== 'off') return { reply: '使い方: /auto on または /auto off' };
      props_().setProperty('AUTO_PRICES', v); return { reply: '自動更新を' + (v === 'on' ? 'オン' : 'オフ') + 'にしました。' };
    }
    case 'cut': case 'up': {
      const alias = { iphone: 'usediphone', mac: 'usedmac', macbook: 'usedmac' };
      let g = (parts[0] || '').toLowerCase(); if (cmd === 'up') g = alias[g] || g;
      const ok = cmd === 'cut' ? ['android', 'ipad', 'watch', 'duo', 'air', 'pro'] : ['usediphone', 'usedmac'];
      const y = priceYen_(parts[1]);
      if (ok.indexOf(g) < 0 || y === null) return { reply: '使い方: /' + cmd + ' ' + (cmd === 'cut' ? 'android|ipad|watch|duo|air|pro' : 'iphone|mac') + ' 金額（0〜50,000円。0で解除）\n例: /' + cmd + (cmd === 'cut' ? ' android 3000' : ' iphone 2000') };
      const o = icRules_(); o[g] = y; props_().setProperty('PRICE_RULES', JSON.stringify(o));
      return { reply: '✅ ' + IC_RULE_LABELS[g] + ' を ' + (y ? yen_(y) : 'なし（0円）') + ' にしました。\nすぐに価格更新を実行します…', run: true };
    }
    default: return { reply: '分からないコマンドです。/help で一覧を表示します。' };
  }
}
/** Runs every minute: reads the price bot's messages. Does nothing until PRICE_BOT_TOKEN is saved. */
function pollPriceBot() {
  if (!prop_('PRICE_BOT_TOKEN')) return;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  let runFor = [];
  try {
    const offset = Number(prop_('PRICE_TG_OFFSET', '0')) || 0;
    const res = JSON.parse(priceTg_('getUpdates', { offset: String(offset), timeout: '0', allowed_updates: '["message"]' }).getContentText());
    if (!res.ok) { console.log('Price bot error: ' + res.description); return; }
    let next = offset;
    (res.result || []).forEach(function (u) {
      next = Math.max(next, u.update_id + 1);
      const m = u.message; if (!m || !m.text) return;
      const chat = String(m.chat.id);
      try {
        const out = priceCommand_(m.text, chat);
        if (out.reply) priceSend_(out.reply, chat);
        if (out.run && runFor.indexOf(chat) < 0) runFor.push(chat);
      } catch (err) { console.error(err); priceSend_('エラー: ' + err.message, chat); }
    });
    if (next !== offset) props_().setProperty('PRICE_TG_OFFSET', String(next));
  } finally { lock.releaseLock(); }
  // the update itself runs after the lock is released (it takes 1-2 minutes)
  if (runFor.length) {
    let res; try { res = autoPrices() || {}; } catch (err) { res = { error: String(err && err.message || err) }; }
    const msg = res.error ? '⚠️ 価格更新に失敗しました: ' + res.error : res.off ? '自動更新がオフのため更新しませんでした（/auto on）' : '✅ 価格更新が完了しました。照合 ' + res.matched + '件・変更 ' + res.changed + '件・保留 ' + res.skipped + '件';
    runFor.forEach(function (c) { priceSend_(msg, c); });
  }
}
/** Safe to run again: creates the key and the one-minute timer, and checks the token. */
function setupPriceBot() {
  console.log('PRICE_KEY (send /register <key> to the price bot): ' + priceKey_());
  const have = ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); });
  if (have.indexOf('pollPriceBot') < 0) ScriptApp.newTrigger('pollPriceBot').timeBased().everyMinutes(1).create();
  if (prop_('PRICE_BOT_TOKEN')) { const r = JSON.parse(priceTg_('getMe', {}).getContentText()); console.log('Price bot: ' + (r.ok ? 'OK @' + r.result.username : r.description)); } else console.log('Price bot: token not saved yet (Project Settings > Script properties > PRICE_BOT_TOKEN).');
}

// read by the site: rjp → [new, used, opened, colour deltas]
function pricesJson_() {
  const c = CacheService.getScriptCache(); const hit = c.get('prices');
  if (hit) return ContentService.createTextOutput(hit).setMimeType(ContentService.MimeType.JSON);
  const items = {}; let updated = '';
  priceTab_().getDataRange().getValues().slice(1).forEach(function (r) {
    if (!r[0] || !(Number(r[2]) > 0)) return;
    let colors = {}; try { colors = JSON.parse(r[5] || '{}'); } catch (err) { }
    items[r[0]] = [Number(r[2]), r[3] === '' ? null : Number(r[3]), Number(r[4]) || 0, colors];
    updated = r[8] instanceof Date ? Utilities.formatDate(r[8], 'Asia/Tokyo', 'yyyy/MM/dd HH:mm') : String(r[8]);
  });
  const out = JSON.stringify({ ok: true, updated: updated, items: items });
  if (out.length < 90000) c.put('prices', out, 600);
  return ContentService.createTextOutput(out).setMimeType(ContentService.MimeType.JSON);
}

/** Run once from the editor: installs the timer (replaces the old one; safe to run again). */
function setupAutoPrices() {
  priceTab_();
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'autoPrices') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('autoPrices').timeBased().everyHours(PRICE_EVERY_HOURS).create();
  console.log('autoPrices runs every ' + PRICE_EVERY_HOURS + ' hours. AUTO_PRICES = ' + prop_('AUTO_PRICES', 'on'));
}
