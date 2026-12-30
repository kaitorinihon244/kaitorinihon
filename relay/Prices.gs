/**
 * 買取日本 — automatic buying prices from 1-chome.com (same Apps Script project as Code.gs / Bot.gs)
 *
 * iPhone 12–18 (incl. 16e/17e/Air/Duo) USED prices and all iPad prices (new + used) are priced from mobileone.co.jp (総合買取ドラゴンモバイル): iPhone 12–18 used = their 中古 + rules.moiphone (¥1,000), Pro / Pro Max + rules.mopro (¥2,000); 12 mini, 12 Pro, 13 and 13 mini are kept on the 1-chome rules; iPhone 11 and older = exactly their price (new and used); iPad new and used = their price + rules.moipad (¥0), used iPads from 2021 + rules.moipad21 (¥1,000). If their pages cannot be read, those products fall back to the 1-chome rules.
 * MacBooks (商品マスタ category pc) are priced from Amemoba (amemoba.com) instead: their buying price + AM_PLUS yen (new and used).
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
   AirPods 5 ¥2,000. PS5 consoles ¥6,000 (new and used; the controller double pack CFIJ-10018 used ¥12,700) — rules ps5 / ps5pack.
   Android phones ¥3,000 (OPPO a further ¥2,000 on top, so ¥5,000), iPads ¥2,000, Apple Watches ¥2,000, iPhone Duo ¥2,000, iPhone Air ¥2,000. All other iPhones and everything else stay equal to 1-chome.
   The 中古 (used) price of every iPhone and MacBook is the opposite: ¥2,000 HIGHER than 1-chome (new prices unchanged).
   The type comes from the 3rd column of the 商品マスタ tab, which holds the site's tab id (iphone / phone / google / samsung / tablet ...). Change the amounts here. */
const IC_ANDROID_TABS = ['phone', 'google', 'samsung'];
const IC_CUT_MIN = 100;
/* The amounts are kept in the Script property PRICE_RULES (JSON) and changed with the price bot (/cut, /up). These are the defaults. */
const IC_RULE_DEFAULTS = { android: 3000, oppo: 2000, ipad: 2000, watch: 2000, duo: 2000, air: 2000, pro: 2000, usediphone: 2000, moiphone: 1000, mopro: 2000, moipad: 0, moipad21: 1000, usedmac: 2000, amemoba: 1000, ps5: 6000, ps5pack: 12700, airpods5: 2000, ipadlow: 2000, new18: 2000, duolow: 3500 };
const IC_RULE_LABELS = { duolow: 'iPhone Duo 新品・開封・中古（さらに安く）', ipadlow: 'iPad 新品・中古（モバイルワンの価格から引く）', new18: 'iPhone 18 Pro/Pro Max 新品・未開封（全容量・さらに安く）', airpods5: 'AirPods 5（安く）', ps5: 'PS5本体（新品・中古とも安く）', ps5pack: 'PS5 Slim コントローラー ダブルパック CFIJ-10018 の中古（安く）', android: 'Androidスマホ（1丁目より安く）', oppo: 'OPPO（Androidの金額に加えて、さらに安く）', ipad: 'iPad（安く）', watch: 'Apple Watch（安く）', duo: 'iPhone Duo（安く）', air: 'iPhone Air（安く）', pro: 'iPhone 18 Pro/Pro Max 1TB・2TB（安く）', usediphone: 'iPhone 12 mini・12 Pro・13・13 mini 中古（1丁目より高く）', moiphone: 'iPhone 12〜18 中古（モバイルワンの価格に加算）', mopro: 'iPhone Pro / Pro Max 中古（モバイルワンの価格に加算）', moipad: 'iPad 新品・中古（モバイルワンの価格に加算）', moipad21: 'iPad 中古 2021年以降のモデル（さらに加算）', usedmac: 'MacBook 中古（高く・アメモバ外）', amemoba: 'MacBook（アメモバの価格に加算）' };
// Products that 1-chome lists under a different wording (checked by hand): RJP -> their title
const IC_ALIAS = {
  'RJP-000123': 'Google Pixel 11 Pro Fold 512GB',
  'RJP-000171': 'AQUOS sense10 SH-M33 256G SIMフリー',
  'RJP-000172': 'AQUOS sense10 SH-M33 128GB SIMフリー',
  'RJP-000173': 'POCO X7 Pro 8G+256G',
  'RJP-000175': 'POCO X7 Pro 12G+512G',
  'RJP-000180': 'Galaxy Z Fold7 SM-F966Q 12G+512G SIMフリー',
  'RJP-000185': 'Redmi Note 14 Pro 5G 12G+512G',
  'RJP-000216': 'Redmi Note 13 Pro+ 5G 12G+512G',
  'RJP-000217': 'Redmi Note 13 Pro+ 5G 8G+256G',
  'RJP-000596': '2026年 iPad Air (M4) 11インチ Wi-Fi 128GB',
  'RJP-000597': '2026年 iPad Air (M4) 11インチ Wi-Fi 256GB',
  'RJP-000599': '2026年 iPad Air (M4) 13インチ Wi-Fi 128GB',
  'RJP-000600': '2026年 iPad Air (M4) 13インチ Wi-Fi 256GB'
};
function icRules_() {
  let o = {}; try { o = JSON.parse(prop_('PRICE_RULES', '{}')) || {}; } catch (err) { o = {}; }
  const r = {}; Object.keys(IC_RULE_DEFAULTS).forEach(function (k) { const v = Number(o[k]); r[k] = (isFinite(v) && v >= 0 && o[k] !== '' && o[k] != null) ? v : IC_RULE_DEFAULTS[k]; });
  return r;
}
/* PS5 consoles (27 Dec 2026): new and used rules.ps5 below the market price. Consoles are names that spell out
   PlayStation 5 / プレイステーション5 (also double packs and limited editions); controllers, Portal, VR2, the disc drive
   and games are not consoles. The controller double pack CFIJ-10018 has its own used cut (rules.ps5pack). */
const PS5_PACK_RJP = 'RJP-000829';
/* 1-chome gives some consoles only a new or only a used price; the other side used to stay as it was (new) or follow the new price
   (used). For those sides the cut is taken from the console's price before the cut (27 Dec 2026 14:40): [new, used]. The used side
   still follows 1-chome's new price when there is one. Never compounds: the base here never changes by itself. */
const PS5_BASE = { 'RJP-000825': [118000, 77000], 'RJP-000826': [103000, 67000], 'RJP-000827': [203000, 136000], 'RJP-000828': [81000, 68000],
  'RJP-000829': [137000, 53700], 'RJP-000830': [129000, 50300], 'RJP-000832': [116700, 78000], 'RJP-000857': [126900, 0], 'RJP-000858': [60000, 0], 'RJP-000863': [54000, 36000] };
function icIsPs5Console_(name) {
  const n = String(name || '').normalize('NFKC');
  if (!/(playstation|プレイステーション)\s*(\((r|tm)\)|®|™)?\s*5(?!\d)/i.test(n)) return false;
  return !/コントローラー(?!.*ダブルパック)|controller(?!.*double)|portal|ポータル|リモートプレーヤー|vr\s*2|ディスクドライブ|ソフト|CFI-Z/i.test(n);
}
// the used price's cut: the double pack has its own; everything else uses the same cut as the new price
function icUsedCut_(rjp, tab, name, rules, cut) { rules = rules || icRules_(); return rjp === PS5_PACK_RJP && icIsPs5Console_(name) ? rules.ps5pack : cut; }
function icCut_(tab, name, rules) {
  tab = String(tab || ''); name = String(name || ''); rules = rules || icRules_();
  if (icIsPs5Console_(name)) return rules.ps5;
  if (/airpods\s*5(?!\d)/i.test(name.normalize('NFKC'))) return rules.airpods5;   // AirPods 5 (27 Dec 2026)
  if (IC_ANDROID_TABS.indexOf(tab) >= 0 && !/iphone|ipad|apple/i.test(name)) return rules.android + (/oppo/i.test(name) ? rules.oppo : 0);   // OPPO: lower than the other Androids by rules.oppo
  if (tab === 'tablet' && /ipad/i.test(name)) return rules.ipad;
  if (tab === 'tablet' && /apple\s*watch/i.test(name)) return rules.watch;
  if (tab === 'iphone' && /iphone\s*duo/i.test(name)) return rules.duo;
  if (tab === 'iphone' && /iphone\s*air/i.test(name)) return rules.air;
  if (tab === 'iphone' && /iphone\s*18\s*pro(\s*max)?(?![a-z])/i.test(name)) return rules.new18 + (/(?:^|[^0-9])(1|2)\s?tb/i.test(name) ? rules.pro : 0);   // iPhone 18 Pro / Pro Max: new18 on every capacity (30 Dec 2026), 1TB and 2TB also rules.pro
  return 0;
}
const icDuoLow_ = function (tab, name, rules) { return String(tab) === 'iphone' && /^iphone\s*duo/i.test(String(name).normalize('NFKC')) ? rules.duolow : 0; };   // iPhone Duo: every price a further rules.duolow lower (30 Dec 2026)
function icUp_(tab, rules) { rules = rules || icRules_(); tab = String(tab || ''); return tab === 'iphone' ? rules.usediphone : (tab === 'pc' ? rules.usedmac : 0); }   // pc = MacBook
function icRaise_(v, up) { return (v > 0 && up !== 0) ? Math.max(v + up, IC_CUT_MIN) : v; }   // up may be negative (iPad: mobileone price minus rules.ipadlow)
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

/* ---------- iPhone 12–18 (used) and iPad: mobileone.co.jp buying prices ----------
   mobileone lists every product with its JAN, 新品 and 中古 buying price (sell.html?cat1=140&cat2=144 iPhone, cat2=149 iPad, several pages each).
   A listing can group several capacities in one name ("iPhone 12 64GB 128GB 256GB"): it is expanded to one entry per capacity.
   iPhone 12–18 (with e / Plus / Pro / Max / mini / Air / Duo): used price = their 中古 + rules.moiphone; Pro and Pro Max (not the 12 Pro) + rules.mopro. New prices stay on the 1-chome rules.
   Kept as they were (1-chome rules, not mobileone): iPhone 12 mini, 12 Pro, 13 and 13 mini.
   iPhone 11 and older (SE, 8, X, XS, XR): new and used = exactly their price.
   iPad (the tablets themselves, not keyboards or Pencils): new and used = their price + rules.moipad; used iPads released 2021 or later also + rules.moipad21.
   If the pages cannot be read or look different, those products fall back to the 1-chome rules and nothing is written from a partial download. */
const MO_BASE = 'https://mobileone.co.jp';
// Products the site splits per capacity (src split:) whose 商品マスタ row is one grouped row ("iPhone 11 64GB/256GB/512GB"): [rjp, name, price on the site when this list was made, parent rjp]. 12 mini is left out on purpose (kept on its old prices).
const MO_SPLIT = [["RJP-000067","iPhone 11 Pro Max 64GB",37000,""],
  ["RJP-001089","iPhone 11 Pro Max 256GB",40000,"RJP-000067"],
  ["RJP-001090","iPhone 11 Pro Max 512GB",43000,"RJP-000067"],
  ["RJP-000068","iPhone 11 Pro 64GB",32000,""],
  ["RJP-001091","iPhone 11 Pro 256GB",35000,"RJP-000068"],
  ["RJP-001092","iPhone 11 Pro 512GB",37000,"RJP-000068"],
  ["RJP-000069","iPhone 11 64GB",23000,""],
  ["RJP-001093","iPhone 11 128GB",25000,"RJP-000069"],
  ["RJP-001094","iPhone 11 256GB",27000,"RJP-000069"],
  ["RJP-000070","iPhone Xs Max 64GB",28000,""],
  ["RJP-001095","iPhone Xs Max 256GB",30000,"RJP-000070"],
  ["RJP-001096","iPhone Xs Max 512GB",33000,"RJP-000070"],
  ["RJP-000071","iPhone Xs 64GB",20000,""],
  ["RJP-001097","iPhone Xs 256GB",22000,"RJP-000071"],
  ["RJP-001098","iPhone Xs 512GB",23000,"RJP-000071"],
  ["RJP-000072","iPhone XR 64GB",18000,""],
  ["RJP-001099","iPhone XR 128GB",19000,"RJP-000072"],
  ["RJP-001100","iPhone XR 256GB",21000,"RJP-000072"],
  ["RJP-000073","iPhone 8 Plus 64GB",15000,""],
  ["RJP-001101","iPhone 8 Plus 256GB",16000,"RJP-000073"],
  ["RJP-000074","iPhone 8 64GB",12000,""],
  ["RJP-001102","iPhone 8 256GB",13000,"RJP-000074"],
  ["RJP-000085","iPhone SE2 64GB",13000,""],
  ["RJP-001103","iPhone SE2 128GB",14000,"RJP-000085"],
  ["RJP-001104","iPhone SE2 256GB",15000,"RJP-000085"],
  ["RJP-000095","iPhone 12 64GB",20000,""],
  ["RJP-001107","iPhone 12 128GB",25000,"RJP-000095"],
  ["RJP-001108","iPhone 12 256GB",26000,"RJP-000095"]];
const MO_SECTIONS = [['iphone', '144', 60], ['ipad', '149', 60]];   // [kind, cat2, minimum rows to trust the page]
// 12 mini, 12 Pro, 13, 13 mini stay on the 1-chome rules (the owner wants their prices as they were)
function moKept_(name) { return /^iphone\s*(12\s*mini|12\s*pro|13|13\s*mini)\s+\d+\s*(gb|tb)/i.test(String(name || '').normalize('NFKC')); }
// release year of an iPad from its name (0 = unknown)
function moIpadYear_(name) {
  const n = String(name || '').normalize('NFKC').toLowerCase(), y = /(20\d\d)\s*年/.exec(n); if (y) return Number(y[1]);
  if (/\bm5\b/i.test(n)) return 2025;
  if (/\bm4\b/i.test(n)) return /ipad pro/i.test(n) ? 2024 : 2026;
  if (/a17 pro/i.test(n)) return 2024;
  if (/a16/i.test(n)) return 2025;
  if (/\bm3\b/i.test(n)) return 2025;
  if (/\bm2\b/i.test(n)) return 2024;
  if (/ipad mini.*第6世代/.test(n)) return 2021;
  if (/ipad mini.*第5世代/.test(n)) return 2019;
  if (/ipad air.*第5世代/.test(n)) return 2022;
  if (/ipad air.*第4世代/.test(n)) return 2020;
  if (/ipad pro.*(11|13).*第4世代|ipad pro.*12\.9.*第6世代/.test(n)) return 2022;
  if (/ipad pro.*第[1-3]世代|ipad pro.*12\.9.*第[1-5]世代/.test(n)) return 2021;
  const g = /ipad.*第(\d+)世代/.exec(n);
  if (g) { const k = Number(g[1]); return k >= 10 ? 2022 : k === 9 ? 2021 : k === 8 ? 2020 : 2019; }
  return 0;
}
// the amounts added to mobileone's price: { setNew, newPlus, usedPlus }
function moPlus_(kind, name, rules) {
  if (kind === 'ipad') return { setNew: true, newPlus: rules.moipad - rules.ipadlow, usedPlus: rules.moipad - rules.ipadlow + (moIpadYear_(name) >= 2021 ? rules.moipad21 : 0) };   // iPad: mobileone price - rules.ipadlow (30 Dec 2026)
  if (kind === 'old') return { setNew: true, newPlus: 0, usedPlus: 0 };
  return { setNew: false, newPlus: 0, usedPlus: /\bpro\b|\bpro\s*max\b/i.test(String(name).normalize('NFKC')) ? rules.mopro : rules.moiphone };
}
function moKind_(tab, name) {
  name = String(name || '').normalize('NFKC');
  if (String(tab) === 'iphone' && /^iphone\s*(1[2-8])(e|\s|$)/i.test(name)) return moKept_(name) ? '' : 'iphone';
  if (String(tab) === 'iphone' && /^iphone\s*(air|duo)\b/i.test(name)) return 'iphone';
  if (String(tab) === 'iphone' && /^iphone\s*(11|x|xs|xr|se|8|7|6)/i.test(name)) return 'old';   // iPhone 11 and older: exactly mobileone's price
  if (String(tab) === 'tablet' && /ipad/i.test(name) && !/用|keyboard|folio|pencil|ケース|フィルム|trackpad/i.test(name)) return 'ipad';
  return '';
}
function moFetch_(path) {
  for (let t = 0; t < 3; t++) {
    try { const r = UrlFetchApp.fetch(MO_BASE + path, { muteHttpExceptions: true, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; KaitoriPriceCheck/1.0)' } }); if (r.getResponseCode() === 200) return r.getContentText(); } catch (err) { }
    Utilities.sleep(3000 * (t + 1));
  }
  throw new Error('モバイルワンのページを取得できませんでした: ' + path);
}
// one list page → [{jan, name, new, used}]
function moParse_(html) {
  const out = [];
  String(html).split('<div class="list3">').slice(1).forEach(function (c) {
    const name = /splist1">\s*([^<]*?)\s*</.exec(c); if (!name) return;
    const jan = /JAN:\s*(\d{13})\b/.exec(c), nw = /新品<\/font>\s*¥([\d,]+)/.exec(c), us = /中古<\/font>\s*¥([\d,]+)/.exec(c);
    out.push({ jan: jan ? jan[1] : '', name: name[1].replace(/\s+/g, ' '), new: nw ? Number(nw[1].replace(/,/g, '')) : 0, used: us ? Number(us[1].replace(/,/g, '')) : 0 });
  });
  return out;
}
// "iPhone 12 mini 64GB 128GB 256GB" / "iPhone 12 Pro 128GB/256GB/512GB" → one entry per capacity
function moExpand_(e) {
  const m = /^(.*?)\s+((?:\d+\s*(?:GB|TB)\s*[\/\s]\s*)+\d+\s*(?:GB|TB))\s*$/i.exec(e.name);
  if (!m) return [e];
  const caps = m[2].match(/\d+\s*(?:GB|TB)/gi) || [];
  return caps.length < 2 ? [e] : caps.map(function (c) { return { jan: '', name: m[1] + ' ' + c.replace(/\s+/g, ''), new: e.new, used: e.used }; });
}
function moDownload_() {
  const byJan = {}, byName = {}; let rows = 0, pages = 0;
  MO_SECTIONS.forEach(function (sec) {
    const path = '/sell.html?cat1=140&cat2=' + sec[1];
    let html = moFetch_(path), last = 1; const rx = /cat2=\d+(?:&amp;|&)page=(\d+)/g; let m;
    while ((m = rx.exec(html))) last = Math.max(last, Number(m[1]));
    let n = 0;
    for (let p = 1; p <= Math.min(last, 15); p++) {
      if (p > 1) { Utilities.sleep(400); html = moFetch_(path + '&page=' + p); }
      pages++;
      moParse_(html).forEach(function (e) {
        n++;
        moExpand_(e).forEach(function (x) {
          const h = { kind: sec[0], title: x.name, new: x.new, used: x.used };
          if (x.jan) byJan[x.jan] = h;
          const k = icNorm_(x.name); if (k) byName[k] = h;
        });
      });
    }
    if (n < sec[2]) throw new Error('モバイルワンの価格表の形式が変わったようです（' + sec[0] + ' ' + n + '行）');
    rows += n;
  });
  return { byJan: byJan, byName: byName, rows: rows, pages: pages };
}
function moMatch_(tab, name, jan, mo) {
  const kind = moKind_(tab, name); if (!kind) return null;
  const sec = kind === 'ipad' ? 'ipad' : 'iphone';
  let h = null;
  if (/^\d{13}$/.test(jan) && mo.byJan[jan] && mo.byJan[jan].kind === sec && icSame_(name, mo.byJan[jan].title)) h = mo.byJan[jan];
  if (!h && mo.byName[icNorm_(name)] && mo.byName[icNorm_(name)].kind === sec) h = mo.byName[icNorm_(name)];
  return h && (h.new > 0 || h.used > 0) ? { kind: kind, title: h.title, new: h.new, used: h.used } : null;
}

/** One-off (24 Dec 2026): iPhone 12 mini is kept on its old prices, but the first mobileone run had overwritten them in 商品マスタ. Run once from the editor after deploying. */
function restoreKeptPrices() {
  const want = { 'RJP-000094': ['', 19000], 'RJP-001105': ['', 20000], 'RJP-001106': ['', 22000] };
  const master = masterTab_(), mv = master.getDataRange().getValues(); let n = 0;
  for (let i = 1; i < mv.length; i++) if (want[mv[i][0]]) { master.getRange(i + 1, 5, 1, 2).setValues([want[mv[i][0]]]); n++; }
  console.log('restored ' + n + ' iPhone 12 mini rows');
  return n;
}

/* ---------- MacBooks: Amemoba (amemoba.com) buying prices ----------
   Every MacBook is matched by Apple model number (the J/A codes in its name). AM_MAP lists the products whose name has no matching
   number: RJP code → Amemoba model numbers. New price = Amemoba 新品買取価格 + rules.amemoba, used = Amemoba's best 中古買取価格 + rules.amemoba.
   If the pages cannot be read or look different, the MacBooks fall back to the 1-chome rules and nothing is written from a partial download. */
const AM_BASE = 'https://amemoba.com';
const AM_SECTIONS = ['macbook-air', 'macbook-pro', 'macbook-neo', 'macbook'];
const AM_MAP = {
  'RJP-000983': 'MHFH4J MHFA4J MHFD4J MHFF4J',
  'RJP-000984': 'MHFG4J MHFC4J MHFE4J MHFJ4J',
  'RJP-000962': 'MDH74J MDHE4J MDHA4J MDHH4J',
  'RJP-000982': 'MDH74J MDHE4J MDHA4J MDHH4J',
  'RJP-000961': 'MDHF4J MDHJ4J MDHC4J MDH84J',
  'RJP-000981': 'MDHF4J MDHJ4J MDHC4J MDH84J',
  'RJP-000980': 'MDH94J MDHG4J MDHD4J MDHK4J',
  'RJP-000965': 'MDV94J MDVH4J MDVD4J MDVQ4J',
  'RJP-000964': 'MDVE4J MDVK4J MDVA4J MDVT4J',
  'RJP-000963': 'MDVU4J MDVN4J MDVF4J MDVC4J',
  'RJP-000969': 'MC6T4J MW123J MW0Y3J MW0W3J',
  'RJP-000968': 'MW133J MC6U4J MW103J MW0X3J',
  'RJP-000971': 'MW1L3J MW1G3J MW1J3J MC7A4J',
  'RJP-000970': 'MW1H3J MW1M3J MW1K3J MC7C4J',
  'RJP-000978': 'MRXV3J MRXT3J MRXN3J MRXQ3J',
  'RJP-000977': 'MRXW3J MRXU3J MRXP3J MRXR3J',
  'RJP-000976': 'MXCV3J MXCU3J MXCR3J MXCT3J',
  'RJP-000975': 'MRYU3J MRYR3J MRYM3J MRYP3J',
  'RJP-000974': 'MRYV3J MRYT3J MRYN3J MRYQ3J',
  'RJP-000973': 'MXD43J MXD33J MXD13J MXD23J',
  'RJP-000986': 'MLXY3J MLY33J MLXW3J MLY13J',
  'RJP-001022': 'MXK62J',
  'RJP-001025': 'MXK72J',
  'RJP-001031': 'MVVK2J',
  'RJP-001034': 'MUHQ2J',
  'RJP-001035': 'MV912J',
  'RJP-001036': 'MV922J'
};
function amFetch_(path) {
  for (let t = 0; t < 3; t++) {
    try { const r = UrlFetchApp.fetch(AM_BASE + path, { muteHttpExceptions: true, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; KaitoriPriceCheck/1.0)' } }); if (r.getResponseCode() === 200) return r.getContentText(); } catch (err) { }
    Utilities.sleep(3000 * (t + 1));
  }
  throw new Error('アメモバのページを取得できませんでした: ' + path);
}
function amDownload_() {
  const pages = [];
  AM_SECTIONS.forEach(function (sec) {
    const html = amFetch_('/pc/mac/' + sec + '/'), rx = new RegExp('href="(/pc/mac/' + sec + '/[^/"]+/)"', 'g'); let m;
    while ((m = rx.exec(html))) if (pages.indexOf(m[1]) < 0 && !/-(2015|2016)\/$/.test(m[1])) pages.push(m[1]);
    Utilities.sleep(400);
  });
  const byCode = {}; let rows = 0;
  pages.forEach(function (p) {
    amFetch_(p).split('p-purchaseArchive__tableRow').slice(1).forEach(function (c) {
      const nm = /p-purchaseArchive__termName">\s*([^<]*?)\s*</.exec(c); if (!nm) return;
      const code = /([A-Z0-9]{4,7}J)\/A/.exec(nm[1]); if (!code) return;
      const old = c.split('p-purchaseArchive__priceOld'), nw = /content="(\d+)"/.exec((old[0].split('p-purchaseArchive__priceNew')[1]) || ''), us = /content="(\d+)"/.exec(old[1] || '');
      const n = nw ? Number(nw[1]) : 0, u = us ? Number(us[1]) : 0; rows++;
      const h = byCode[code[1]] || (byCode[code[1]] = { new: 0, used: 0, title: nm[1] });
      h.new = Math.max(h.new, n); h.used = Math.max(h.used, u);
    });
    Utilities.sleep(400);
  });
  if (rows < 100) throw new Error('アメモバの価格表の形式が変わったようです（' + rows + '行）');
  return { byCode: byCode, rows: rows, pages: pages.length };
}
function amMatch_(rjp, name, am) {
  const codes = AM_MAP[rjp] ? AM_MAP[rjp].split(' ') : (String(name).normalize('NFKC').toUpperCase().match(/[A-Z0-9]{4,7}J(?=\/A)/g) || []);
  let best = null;
  codes.forEach(function (c) {
    const h = am.byCode[c]; if (!h) return;
    if (!best) best = { new: h.new, used: h.used, title: h.title }; else { best.new = Math.max(best.new, h.new); best.used = Math.max(best.used, h.used); }
  });
  return best && (best.new > 0 || best.used > 0) ? best : null;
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
  let am = null; try { am = amDownload_(); props_().deleteProperty('AM_ERROR'); } catch (err) { console.error(err); props_().setProperty('AM_ERROR', now_() + ' ' + err.message); }   // MacBooks fall back to the 1-chome rules
  let mo = null; try { mo = moDownload_(); props_().deleteProperty('MO_ERROR'); } catch (err) { console.error(err); props_().setProperty('MO_ERROR', now_() + ' ' + err.message); }   // iPhone 12–18 used / iPad fall back to the 1-chome rules
  const master = masterTab_(); const mv = master.getDataRange().getValues();
  const prev = {}; priceTab_().getDataRange().getValues().slice(1).forEach(function (r) { prev[r[0]] = [Number(r[2]) || 0, Number(r[3]) || 0, Number(r[9]) || 0]; });
  const ok = function (o, n) { if (o <= 0 || n <= 0) return true; const q = n / o; return q >= 0.4 && q <= 2.5; };
  const rows = [], skipped = [], changes = [], stamp = now_(), rules = icRules_();
  for (let i = 1; i < mv.length; i++) {
    const rjp = mv[i][0], name = String(mv[i][1]), jan = String(mv[i][3] || ''), oldNew = Number(mv[i][4]) || 0, oldUsed = Number(mv[i][5]) || 0;
    const amHit = (am && String(mv[i][2]) === 'pc') ? amMatch_(rjp, name, am) : null;
    if (amHit) {   // MacBook: Amemoba's price + rules.amemoba
      const pvA = prev[rjp], plus = rules.amemoba;
      const hasNew = oldNew > 0 || (pvA && pvA[0] > 0) || !(oldUsed > 0);   // used-only models (older Intel Macs) stay used-only
      const newA = hasNew ? (amHit.new > 0 ? amHit.new + plus : oldNew) : 0;
      const baseA = amHit.used > 0 ? amHit.used : '', usedA = baseA === '' ? (oldUsed > 0 ? oldUsed : '') : baseA + plus;
      if ((newA > 0 && oldNew > 0 && !ok(oldNew, newA)) || (usedA !== '' && oldUsed > 0 && !ok(oldUsed, usedA))) { skipped.push(rjp + ' ' + name.slice(0, 30) + ' 新品 ' + oldNew + '→' + newA + ' 中古 ' + oldUsed + '→' + usedA); continue; }
      rows.push([rjp, name, newA || 0, usedA, '', '{}', amHit.title, 'アメモバ', stamp, baseA]);
      const beforeA = pvA || [oldNew, oldUsed];
      if (newA !== beforeA[0] || (usedA !== '' && usedA !== beforeA[1])) changes.push({ rjp: rjp, name: name, from: beforeA[0] || beforeA[1], to: newA || usedA });
      master.getRange(i + 1, 5, 1, 2).setValues([[newA || '', usedA]]);
      continue;
    }
    let r = null, how = '';
    if (/^\d{13}$/.test(jan) && cat.byJan[jan] && icSame_(name, cat.byJan[jan].title)) { r = cat.byJan[jan]; how = 'JAN'; }
    if (!r && cat.theirs[icNorm_(name)]) { r = cat.theirs[icNorm_(name)]; how = '名称'; }
    if (!r && IC_ALIAS[rjp] && cat.theirs[icNorm_(IC_ALIAS[rjp])]) { r = cat.theirs[icNorm_(IC_ALIAS[rjp])]; how = '別名'; }   // checked by hand: same product, different wording
    if (!r) { const codes = icCodes_(name); for (let c = 0; c < codes.length; c++) { const cand = cat.byCode[codes[c]]; if (cand && cand !== 'AMBIG' && icSame_(name, cand.title)) { r = cand; how = '型番'; break; } } }
    const moHit = mo ? moMatch_(mv[i][2], name, jan, mo) : null;
    if (!r && moHit) { r = { title: moHit.title, new: 0, opened: 0, used: 0, colors: {} }; how = 'モバイルワン'; }
    if (!r || (r.new <= 0 && r.used <= 0 && !moHit)) continue;
    const cut = icCut_(mv[i][2], name, rules), up = icUp_(mv[i][2], rules), pv = prev[rjp];
    const baseNew = pv && pv[0] > 0 ? pv[0] : oldNew, baseUsed = pv ? (pv[2] > 0 ? pv[2] : pv[1]) : oldUsed;   // what we stored last time (without the raise)
    const padLow = (mv[i][2] === 'tablet' && /ipad/i.test(name)) ? rules.ipadlow : 0;   // iPad: also off the opened price and off 1-chome's prices when mobileone has none (30 Dec 2026)
    const duoLow = icDuoLow_(mv[i][2], name, rules);   // new and opened here, used at the end (whatever its source is)
    const lowNew = icLower_(r.new, cut + padLow + duoLow), lowUsed = icLower_(r.used, icUsedCut_(rjp, mv[i][2], name, rules, cut) + (moHit ? 0 : padLow));   // with a mobileone match usedPlus already holds it
    const bad = [];   // the check accepts a move to 1-chome's price or to our lowered price (the first run after a change still compares with the old, unlowered price)
    if (r.new > 0 && !ok(oldNew, lowNew) && !ok(oldNew, r.new)) bad.push('新品 ' + oldNew + '→' + lowNew);
    if (r.used > 0 && oldUsed > 0 && !ok(oldUsed, lowUsed) && !ok(oldUsed, r.used)) bad.push('中古 ' + oldUsed + '→' + lowUsed);
    if (bad.length) { skipped.push(rjp + ' ' + name.slice(0, 30) + ' ' + bad.join(', ')); continue; }
    let newP = r.new > 0 ? lowNew : oldNew;
    let usedBase = icUsedBase_(r, lowUsed, baseUsed, baseNew, newP), usedUp = up;
    const pb = PS5_BASE[rjp];
    if (pb && icIsPs5Console_(name)) {   // PS5 consoles: the side 1-chome does not price is cut from the price before the cut
      if (!(r.new > 0) && pb[0] > 0) newP = icLower_(pb[0], cut);
      if (!(r.used > 0) && pb[1] > 0) usedBase = icLower_(r.new > 0 && pb[0] > 0 ? icRound100_(pb[1] * r.new / pb[0]) : pb[1], icUsedCut_(rjp, mv[i][2], name, rules, cut));
    }
    if (moHit) {   // mobileone's price + the raise: iPhone 12–18 used only; iPhone 11 and older and iPad new and used
      const pl = moPlus_(moHit.kind, name, rules);
      if (pl.setNew && moHit.new > 0) newP = Math.max(moHit.new + pl.newPlus, IC_CUT_MIN);
      usedUp = pl.usedPlus;
      if (moHit.used > 0) usedBase = moHit.used;
      if (moHit.new > 0 || moHit.used > 0) how = how === 'モバイルワン' ? how : how + '+モバイルワン';
      const usedNow = usedBase === '' ? 0 : icRaise_(usedBase, usedUp);
      const bad2 = [];
      if (pl.setNew && moHit.new > 0 && !ok(oldNew, newP)) bad2.push('新品 ' + oldNew + '→' + newP);
      if (moHit.used > 0 && oldUsed > 0 && !ok(oldUsed, usedNow)) bad2.push('中古 ' + oldUsed + '→' + usedNow);
      if (bad2.length) { skipped.push(rjp + ' ' + name.slice(0, 30) + ' ' + bad2.join(', ')); continue; }
    }
    const usedP = usedBase === '' ? '' : icRaise_(usedBase, usedUp - duoLow);
    rows.push([rjp, name, newP, usedP, r.opened ? icLower_(r.opened, cut + padLow + duoLow) : '', JSON.stringify(r.colors), r.title, how, stamp, usedBase]);
    const before = prev[rjp] || [oldNew, oldUsed];
    if (newP !== before[0] || (usedP !== '' && usedP !== before[1])) changes.push({ rjp: rjp, name: name, from: before[0], to: newP });
    master.getRange(i + 1, 5, 1, 2).setValues([[newP, usedP]]);   // the bots' listed price follows
  }
  // grouped master rows: price each capacity by its own name (iPhone 11 and older exactly mobileone, iPhone 12 plain + the raise), and the grouped master row follows its first capacity
  if (mo) {
    const have = {}; rows.forEach(function (r) { have[r[0]] = true; });
    const mIdx = {}; for (let i = 1; i < mv.length; i++) mIdx[mv[i][0]] = i;
    MO_SPLIT.forEach(function (s) {
      const rjp = s[0], name = s[1]; if (have[rjp]) return;
      const hit = moMatch_('iphone', name, '', mo); if (!hit) return;
      const pl = moPlus_(hit.kind, name, rules), pv = prev[rjp], oldU = (pv && pv[1] > 0) ? pv[1] : s[2];
      const newP = pl.setNew && hit.new > 0 ? hit.new + pl.newPlus : 0, usedBase = hit.used > 0 ? hit.used : '';
      const usedP = usedBase === '' ? '' : icRaise_(usedBase, pl.usedPlus);
      if (usedP !== '' && oldU > 0 && !ok(oldU, usedP)) { skipped.push(rjp + ' ' + name.slice(0, 30) + ' 中古 ' + oldU + '→' + usedP); return; }
      if (usedP === '' && !(newP > 0)) return;
      rows.push([rjp, name, newP, usedP, '', '{}', hit.title, 'モバイルワン', stamp, usedBase]);
      if (usedP !== '' && usedP !== oldU) changes.push({ rjp: rjp, name: name, from: oldU, to: usedP });
      const par = s[3] || rjp;   // the grouped master row (the first capacity's price)
      if (!s[3] && mIdx[par]) master.getRange(mIdx[par] + 1, 5, 1, 2).setValues([[newP || '', usedP]]);
    });
  }
  // overwrite in place, then clear only the rows left over below: the tab is never empty, so the site never reads a half-written list
  const sh = priceTab_(), oldLast = sh.getLastRow();
  sh.getRange(1, 1, 1, PRICE_HEAD.length).setValues([PRICE_HEAD]).setFontWeight('bold');
  if (rows.length) sh.getRange(2, 1, rows.length, PRICE_HEAD.length).setValues(rows.map(safeRow_));
  if (oldLast > rows.length + 1) sh.getRange(rows.length + 2, 1, oldLast - rows.length - 1, sh.getMaxColumns()).clearContent();
  sh.setFrozenRows(1);
  SpreadsheetApp.flush();
  CacheService.getScriptCache().remove('prices');
  try { pricesJson_(); } catch (err) { console.error(err); }   // fill the cache with the new list straight away
  props_().setProperty('AUTO_PRICES_LAST', stamp + ' ' + rows.length + '件'); props_().deleteProperty('AUTO_PRICES_ERROR');
  console.log('mobileone: ' + (mo ? mo.rows + ' rows, ' + mo.pages + ' pages' : 'unavailable') + '; amemoba: ' + (am ? am.rows + ' rows, ' + am.pages + ' pages' : 'unavailable') + '; downloaded ' + got.items.length + ' items in ' + got.requests + ' requests; matched ' + rows.length + '; changed ' + changes.length + '; skipped ' + skipped.length);
  if (changes.length || skipped.length) {
    const up = changes.filter(function (c) { return c.to > c.from; }).length;
    const top = changes.slice().sort(function (a, b) { return Math.abs(b.to - b.from) - Math.abs(a.to - a.from); }).slice(0, 8)
      .map(function (c) { return c.rjp + ' ' + c.name.slice(0, 26) + ' ' + yen_(c.from) + '→' + yen_(c.to); });
    priceNotify_(['💹 買取価格を自動更新しました（1丁目・iPhone中古とiPadはモバイルワン・MacBookはアメモバ）', '変更 ' + changes.length + '件（↑' + up + ' ↓' + (changes.length - up) + '）'].concat(top)
      .concat(skipped.length ? ['', '⚠️ 差が大きいため変更しなかった商品 ' + skipped.length + '件'].concat(skipped.slice(0, 5)) : []).join('\n'));
  }
  if (!mo) priceNotify_('⚠️ モバイルワンの価格を取得できなかったため、iPhone 12〜18の中古とiPadは1丁目の価格ルールで更新しました。\n' + prop_('MO_ERROR'));
  if (!am) priceNotify_('⚠️ アメモバの価格を取得できなかったため、MacBookは1丁目の価格ルールで更新しました。\n' + prop_('AM_ERROR'));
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
    '/rules  現在の金額を表示', '/cut グループ 金額  1丁目より安くする金額（android / oppo / ipad / watch / duo / air / pro / ps5 / ps5pack / airpods5 / ipadlow / new18 / duolow）', '/up グループ 金額  モバイルワンの価格に加える金額（iphone＝iPhone12〜18の中古 / pro＝Pro・Pro Maxの中古 / ipad＝iPad新品・中古 / ipad21＝2021年以降のiPad中古に追加）／ old＝12 mini・12 Pro・13・13 miniの中古（1丁目より高く）／ MacBookの中古（mac）／ MacBookのアメモバ加算額（amemoba）',
    '/update  今すぐ価格を更新', '/status  最終更新と設定', '/auto on|off  2時間ごとの自動更新を入/切', '', '例: /cut android 3000   /cut oppo 2000（OPPOはandroidに加えてさらに安く）   /up iphone 1000   /up pro 2000   /up ipad21 1000   /cut air 2000   /up amemoba 1000   /cut duo 0（0で解除）',
    '金額を変えるとすぐに価格更新を実行します（1〜2分）。', '', 'duo=iPhone Duo、duolow=iPhone Duoの新品・開封・中古すべてからさらに引く金額、air=iPhone Air、pro=iPhone 18 Pro/Pro Max 1TB・2TB、ps5=PS5本体（新品・中古）、ps5pack=PS5 Slim ダブルパック CFIJ-10018 の中古、airpods5=AirPods 5、ipadlow=iPad新品・中古をモバイルワンの価格から引く金額、new18=iPhone 18 Pro/Pro Max 新品・未開封（全容量）を安くする金額。'].join('\n');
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
    case 'rules': return { reply: '現在の金額（1丁目・モバイルワン・アメモバの価格との差）\n' + priceRulesText_() };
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
      const alias = { iphone: 'moiphone', dragon: 'moiphone', pro: 'mopro', ipad: 'moipad', ipad21: 'moipad21', old: 'usediphone', mac: 'usedmac', macbook: 'usedmac' };
      let g = (parts[0] || '').toLowerCase(); if (cmd === 'up') g = alias[g] || g;
      const ok = cmd === 'cut' ? ['android', 'oppo', 'ipad', 'watch', 'duo', 'air', 'pro', 'ps5', 'ps5pack', 'airpods5', 'ipadlow', 'new18', 'duolow'] : ['usediphone', 'moiphone', 'mopro', 'moipad', 'moipad21', 'usedmac', 'amemoba'];
      const y = priceYen_(parts[1]);
      if (ok.indexOf(g) < 0 || y === null) return { reply: '使い方: /' + cmd + ' ' + (cmd === 'cut' ? 'android|oppo|ipad|watch|duo|air|pro|ps5|ps5pack|airpods5|ipadlow|new18|duolow' : 'iphone|pro|ipad|ipad21|old|mac|amemoba') + ' 金額（0〜50,000円。0で解除）\n例: /' + cmd + (cmd === 'cut' ? ' android 3000' : ' iphone 2000') };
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
    if (!r[0] || !(Number(r[2]) > 0 || Number(r[3]) > 0)) return;
    let colors = {}; try { colors = JSON.parse(r[5] || '{}'); } catch (err) { }
    items[r[0]] = [Number(r[2]) || 0, r[3] === '' ? null : Number(r[3]), Number(r[4]) || 0, colors];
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
