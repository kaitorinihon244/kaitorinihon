// Cloudflare Pages worker (advanced mode) for kaitorinihon.jp.
// It answers only the paths listed in _routes.json; every other path is a plain file.
//  /                              home page: the built page with today's prices, the update time and the clock filled in
//  /kaitori/, /kaitori/<category>/, /kaitori/<category>/<model>/     buyback price pages, made from the live price feed
//  /kaitori/flow/, /kaitori/notes/, /company/, /faq/, /contact/, /terms/, /privacy/, /cookie/   content pages
//  /shops/, /shops/<shop>/        shop pages
//  /shop/, /shop/<product no.>, /shop/<model>/                       phones for sale, read only from web_products_for_sale
//  /sitemap.xml, /sitemap-shop.xml
// Pages are made on request and kept for a few minutes at the edge, so a new model, a price change or a sold
// phone shows without a rebuild or an upload.
const SITE = 'https://kaitorinihon.jp';
const SB = 'https://vqfreyiveytlolsaaypy.supabase.co/rest/v1/';
const KEY = 'sb_publishable_yqJcfi5QUeOzV7f8eucjFA_A9cVHAvH';   // public (publishable) key, read-only views
const BRAND = '買取日本（Kaitori Nihon）', SHORT = '買取日本';
const MIN = 1000, MAX = 500000;                                  // stock price range shown on the site
const TTL = 600;                                                  // seconds a page stays in the edge cache

/* ---------- small helpers ---------- */
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const yen = n => '¥' + Number(n).toLocaleString('en-US');
const json = o => JSON.stringify(o).replace(/</g, '\\u003c');
const key = s => String(s || '').toLowerCase().replace(/[\s　()（）\[\]【】・\-_/]/g, '');
const jst = d => new Date((d instanceof Date ? d : new Date(d)).getTime() + 9 * 3600e3);
const ja = d => { const x = jst(d); return `${x.getUTCFullYear()}年${x.getUTCMonth() + 1}月${x.getUTCDate()}日`; };
const jaTime = d => { const x = jst(d); return `${String(x.getUTCHours()).padStart(2, '0')}:${String(x.getUTCMinutes()).padStart(2, '0')}`; };
const md = d => { const x = jst(d); return `${x.getUTCMonth() + 1}/${x.getUTCDate()}`; };
// Google cuts titles after about 30 full-width characters and descriptions after about 80. A full-width character counts as 2.
// fit() takes the wordings from longest to shortest and gives the first that is short enough.
const TMAX = 60, DMAX = 160;
const wide = t => [...String(t)].reduce((n, c) => n + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(c) ? 2 : 1), 0);
const fit = (max, ...list) => list.find(t => wide(t) <= max) || list[list.length - 1];
const iso = d => jst(d).toISOString().slice(0, 10);
const parseJp = s => { const m = /^(\d{4})[\/-](\d{2})[\/-](\d{2})[ T](\d{2}):(\d{2})/.exec(s || ''); return m ? new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00+09:00`) : null; };
const telHref = t => 'tel:' + String(t || '').replace(/[^0-9+]/g, '');

/* ---------- data ---------- */
let CAT = null, CATAT = 0;
async function catalog(env) {
  if (CAT && Date.now() - CATAT < 300e3) return CAT;
  const r = await env.ASSETS.fetch(new Request(SITE + '/data/catalog.json'));
  if (!r.ok) throw new Error('catalog ' + r.status);
  CAT = await r.json(); CATAT = Date.now();
  return CAT;
}
// Buying prices: the stock system's web_buyback_prices when it has rows, otherwise the relay's feed (1-chome, every 2 hours),
// otherwise the catalogue's own prices. Returns { map: { RJP code: [new, used] }, at: Date, source }.
// A failed or slow feed never brings back the old build prices: the last good result is kept in memory and in the
// edge cache (__px, 7 days), and only when there has never been one does the catalogue's own price list show.
let PX = null, PXAT = 0;
const PXKEY = new Request(SITE + '/__px');
async function prices(cat) {
  if (PX && PX.source !== 'catalog' && Date.now() - PXAT < 300e3) return PX;
  if (PX && PX.source === 'catalog' && Date.now() - PXAT < 60e3) return PX;
  const got = await prices_(cat);
  if (got.source !== 'catalog') {
    PX = got; PXAT = Date.now();
    try { await caches.default.put(PXKEY, new Response(JSON.stringify({ map: got.map, items: got.items, at: got.at.getTime(), source: got.source }), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=0, s-maxage=604800' } })); } catch (e) { /* ignore */ }
    return PX;
  }
  if (PX && PX.source !== 'catalog') { PXAT = Date.now() - 240e3; return PX; }   // keep the last good prices, try the feed again in a minute
  try {
    const old = await caches.default.match(PXKEY);
    if (old) { const o = await old.json(); PX = { map: o.map, items: o.items || null, at: new Date(o.at), source: o.source + '-kept' }; PXAT = Date.now() - 240e3; return PX; }
  } catch (e) { /* ignore */ }
  PX = got; PXAT = Date.now(); return PX;
}
async function prices_(cat) {
  try {
    const r = await fetch(SB + 'web_buyback_prices?select=brand,model,category,storage,grade,price,updated_at&limit=5000', { headers: { apikey: KEY }, cf: { cacheTtl: 300, cacheEverything: true }, signal: AbortSignal.timeout(8000) });
    const rows = r.ok ? await r.json() : [];
    if (Array.isArray(rows) && rows.length > 20) {
      const by = {}; let newest = 0;
      rows.forEach(x => { const k = key((x.model || '') + ' ' + (x.storage || '')); (by[k] = by[k] || {})[x.grade] = Number(x.price) || 0; const t = Date.parse(x.updated_at); if (t > newest) newest = t; });
      const map = {};
      cat.models.forEach(m => m.r.forEach(p => { const g = by[key(p[1])]; if (!g) return; const u = g.used_a > 0 ? g.used_a : g.used_b > 0 ? g.used_b : g.used_c > 0 ? g.used_c : 0; map[p[0]] = [g.unused > 0 ? g.unused : p[3], u || p[4]]; }));
      if (Object.keys(map).length > 20) return { map, at: new Date(newest || Date.now()), source: 'supabase' };
    }
  } catch (e) { /* fall through */ }
  try {
    if (cat.relay) {
      const r = await fetch(cat.relay + '?prices=1', { redirect: 'follow', cf: { cacheTtl: 600, cacheEverything: true }, signal: AbortSignal.timeout(10000) });
      const o = await r.json();
      if (o && o.ok && o.items && Object.keys(o.items).length > 50) {
        const map = {}; for (const k in o.items) map[k] = [o.items[k][0], o.items[k][1]];
        return { map, items: o.items, at: parseJp(o.updated) || new Date(), source: 'relay' };
      }
    }
  } catch (e) { /* fall through */ }
  return { map: {}, at: new Date(cat.built), source: 'catalog' };
}
// the same prices for the home page's script: { ok, updated, items: { rjp: [new, used, opened, colour deltas] } }
const jpStamp = d => `${iso(d).replace(/-/g, '/')} ${jaTime(d)}`;
function pricesFeed(px) {
  if (px.source === 'catalog') return { ok: false };
  let items = px.items;
  if (!items) { items = {}; for (const k in px.map) items[k] = [px.map[k][0] || 0, px.map[k][1] || null, 0, {}]; }
  return { ok: true, updated: jpStamp(px.at), source: px.source, items };
}
async function pricesJson(env) {
  const cat = await catalog(env), px = await prices(cat), o = pricesFeed(px);
  return new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': o.ok ? 'public, max-age=60, s-maxage=120' : 'no-store', 'access-control-allow-origin': '*', 'x-content-type-options': 'nosniff' } });
}
// a row with the current prices: [rjp, name, storage, new, used, grades, opened, id]
function priced(p, px) {
  const f = px.map[p[0]]; let nn = p[3], uu = p[4], g = p[5], op = p[6];
  if (f) {
    const nr = p[3] && f[0] ? f[0] / p[3] : 1, ur = p[4] && f[1] ? f[1] / p[4] : 1;
    g = {}; for (const k in p[5]) g[k] = Math.round(p[5][k] * ur / 100) * 100;
    op = op ? Math.round(op * nr / 100) * 100 : 0; nn = f[0] || nn; uu = f[1] || uu;
  }
  return { rjp: p[0], name: p[1], storage: p[2], new: nn, used: uu, g, opened: op, id: p[7] };
}
// Nintendo consoles: no price list, the customer comes to a shop
const CONSULT = '価格相談ご来店のみ', consultM = m => ['nintendo', 'switch-soft', 'xbox', 'vr', 'ps5-soft', 'game-other'].includes(m.c) || (m.c === 'playstation' && /コントローラー|DualSense|Portal|VR2|PULSE|ディスクドライブ|リモートプレーヤー|ヘッドセット|イヤホン|CFI-?Z/i.test(m.n) && !/ダブルパック/.test(m.n));
const modelRows = (m, px) => m.r.map(p => consultM(m) ? { rjp: p[0], name: p[1], storage: p[2], new: 0, used: 0, g: {}, opened: 0, id: p[7] } : priced(p, px));
const modelMax = rows => Math.max(0, ...rows.map(r => Math.max(r.new || 0, r.used || 0, r.opened || 0)));
let STK = null, STKAT = 0;
async function stock(env) {
  if (STK && Date.now() - STKAT < 180e3) return STK;
  try { STK = await stock_(env); STKAT = Date.now(); }
  catch (e) { if (!STK) throw e; STKAT = Date.now() - 120e3; }   // database slow or down: keep the last list, try again in a minute
  return STK;
}
async function stock_(env) {
  const r = await fetch(SB + 'web_products_for_sale?select=*&limit=5000', { headers: { apikey: KEY }, cf: { cacheTtl: 300, cacheEverything: true }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('stock ' + r.status);
  return (await r.json()).filter(p => Number(p.selling_price) >= MIN && Number(p.selling_price) <= MAX);
}
const COND = { 'New': ['新品', 'https://schema.org/NewCondition'], 'Unused': ['未使用', 'https://schema.org/NewCondition'], 'Used S': ['中古S', 'https://schema.org/UsedCondition'], 'Used A': ['中古A', 'https://schema.org/UsedCondition'], 'Used B': ['中古B', 'https://schema.org/UsedCondition'], 'Used C': ['中古C', 'https://schema.org/UsedCondition'] };
const SHOP = { 'Akiba Mobile Store': 'Royal Japan 池袋店', 'Rj Mobile Ikebukuro': 'Royal Japan 池袋店', 'Istore Jp': 'Royal Japan 池袋店', 'Royal Japan Shinjuku 1': 'Royal Japan 新宿1号店', 'Royal Japan Shinjuku 2': 'Royal Japan 新大久保店' };
const COLOR = { Black: 'ブラック', White: 'ホワイト', Blue: 'ブルー', Purple: 'パープル', Green: 'グリーン', Red: 'レッド', Pink: 'ピンク', Yellow: 'イエロー', Gold: 'ゴールド', Silver: 'シルバー', Gray: 'グレー', Grey: 'グレー', Orange: 'オレンジ', 'Space Gray': 'スペースグレー', Midnight: 'ミッドナイト', Starlight: 'スターライト' };
const condOf = p => COND[p.condition] || [p.condition || '中古', 'https://schema.org/UsedCondition'];
// "{model} {storage} {colour} {condition} バッテリー{n}%": every phone gets its own title
const sameModel = (modelName, stockModel) => {
  const a = String(modelName).toLowerCase().replace(/\s+/g, ' ').trim(), b = String(stockModel || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!a || !b) return false;
  if (a === b) return true;
  return a.startsWith(b + ' ') && !/^(pro|max|plus|ultra|mini|air|se|lite|fe|duo|e)\b/.test(a.slice(b.length + 1));
};
const itemName = p => [p.model, p.storage, COLOR[p.color] || p.color, condOf(p)[0]].filter(Boolean).join(' ') + (p.battery_health ? ` バッテリー${p.battery_health}%` : '');
const slugify = s => String(s || '').normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/* ---------- shared page frame ---------- */
const CSS = `*{box-sizing:border-box;margin:0;padding:0}body{font-family:'Hiragino Sans','Yu Gothic','Meiryo',system-ui,sans-serif;color:#1E2A3B;background:#F6F9FD;line-height:1.75}
a{color:#2C74C4}header,main,footer{max-width:980px;margin:0 auto;padding:16px}header{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.logo{font-weight:900;font-size:20px;color:#16233A;text-decoration:none;display:flex;align-items:center;gap:8px}.cta{display:inline-block;background:#2C74C4;color:#fff;padding:10px 20px;border-radius:999px;text-decoration:none;font-weight:700}
nav.gn{display:flex;gap:14px;flex-wrap:wrap;font-size:14px}nav.gn a{text-decoration:none;font-weight:600}
nav.bc{font-size:13px;color:#6B7890;margin:8px 0}h1{font-size:26px;line-height:1.4;margin:8px 0 8px;color:#16233A}h2{font-size:19px;margin:30px 0 10px;color:#16233A}h3{font-size:16px;margin:16px 0 6px}
p{margin:8px 0}.note{font-size:13px;color:#6B7890}.lead{font-size:15px}.tw{overflow-x:auto}table{width:100%;border-collapse:collapse;background:#fff;margin:12px 0;font-size:14px}
th,td{border-bottom:1px solid #E1E8F2;padding:9px 8px;text-align:left;vertical-align:middle}th{background:#EAF2FB;font-size:13px;white-space:nowrap}td.p{text-align:right;font-weight:700;color:#E0475F;white-space:nowrap}td.p.u{color:#1E2A3B}
td img{width:40px;height:40px;object-fit:contain;vertical-align:middle;margin-right:8px}ul.cats{list-style:none;display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}ul.cats a{display:block;background:#fff;border:1px solid #E1E8F2;border-radius:999px;padding:6px 14px;text-decoration:none}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px;list-style:none}.grid li{background:#fff;border:1px solid #E1E8F2;border-radius:12px;padding:12px}.grid a{text-decoration:none;font-weight:700}
.tag{display:inline-block;background:#E6F7EE;color:#0B7A43;border-radius:999px;padding:1px 10px;font-size:12px;font-weight:700}.price{font-size:30px;font-weight:800;color:#E0475F}
dl.f dt{font-weight:700;margin-top:12px}dl.f dd{margin:2px 0 0 0}.map{width:100%;height:320px;border:0;border-radius:12px;background:#E1E8F2}
.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:12px}.box{background:#fff;border:1px solid #E1E8F2;border-radius:12px;padding:12px 14px;font-size:14px}.box b{display:block;font-size:15px}
footer{font-size:13px;color:#4B5870;border-top:1px solid #E1E8F2;margin-top:36px}footer .cols{margin:10px 0}footer .lk{display:flex;gap:6px 16px;flex-wrap:wrap;margin:12px 0}footer .lk a{text-decoration:none}
.lfab{position:fixed;right:16px;bottom:16px;z-index:9;display:flex;align-items:center;gap:8px;background:#06C755;color:#fff;font-weight:800;font-size:14px;text-decoration:none;padding:8px 18px 8px 10px;border-radius:999px;box-shadow:0 10px 24px -8px rgba(6,199,85,.65),0 2px 6px rgba(15,23,42,.16)}.lfab svg{width:30px;height:30px}@media(max-width:600px){.lfab{padding:11px}.lfab span{display:none}}body{padding-bottom:72px}
.prose h2{font-size:18px}.prose p,.prose li{font-size:15px}.prose ul{padding-left:1.3em}.steps{padding-left:1.4em}.steps li{margin:6px 0}`;
const LOGO = '<path fill="#3E8EE0" d="M6 9a3 3 0 0 1 3-3h16.2a4 4 0 0 1 2.83 1.17l14.8 14.8a4 4 0 0 1 0 5.66L29.63 40.83a4 4 0 0 1-5.66 0L7.17 24.03A4 4 0 0 1 6 21.2Z"/><circle fill="#E0475F" cx="15.6" cy="15.6" r="3.9"/>';
const FOOT_LINKS = [['会社概要', '/company/'], ['店舗一覧', '/shops/'], ['買取の流れ', '/kaitori/flow/'], ['よくある質問', '/faq/'], ['利用規約', '/terms/'], ['プライバシーポリシー', '/privacy/'], ['Cookieポリシー', '/cookie/'], ['買取時のご注意', '/kaitori/notes/'], ['お問い合わせ', '/contact/'], ['買取価格一覧', '/kaitori/'], ['iPhone買取相場', '/kaitori/soba/'], ['郵送買取', '/kaitori/mail/'], ['故障・ジャンク買取', '/kaitori/junk/'], ['売る前にやること', '/kaitori/guide/uru-mae/'], ['在庫一覧', '/shop/']];
// closed days (cat.closure {from,to}, Japan time): notice on every page until the last closed day is over
function closed(cat) {
  const c = cat.closure; if (!c || !c.from || !c.to || iso(new Date()) > c.to) return null;
  const a = c.from.split('-').map(Number), b = c.to.split('-').map(Number), n = new Date(Date.UTC(b[0], b[1] - 1, b[2] + 1));
  return { days: `${a[1]}月${a[2]}日` + (c.from === c.to ? '' : a[1] === b[1] ? `・${b[2]}日` : `〜${b[1]}月${b[2]}日`), next: `${n.getUTCMonth() + 1}月${n.getUTCDate()}日` };
}
const closedBar = w => w ? `<div role="note" style="background:#16233A;color:#fff;text-align:center;padding:10px 16px;font-size:14px"><b style="color:#FFD166">休業のお知らせ</b>　${w.days}は、全店舗・オフィスともに休業いたします。${w.next}より通常営業いたします。</div>` : '';
// "open all year" would contradict the notice while it is shown
const closedText = (w, s) => w ? s.replace(/(\d)年中無休/g, (m, a) => `${a}（${w.days}は休業）`).replace(/年中無休/g, () => `${w.days}は休業`) : s;
const orgLd = cat => ({ '@context': 'https://schema.org', '@type': 'Organization', '@id': SITE + '/#org', areaServed: { '@type': 'Country', name: 'Japan' }, name: SHORT, legalName: cat.texts.legal, alternateName: ['Kaitori Nihon', 'KAITORI', 'Kaitorinihon', 'kaitorinihon.jp', 'Royal Japan'], url: SITE + '/', logo: SITE + '/app-icon-512.png',
  sameAs: [cat.texts.x || 'https://x.com/KaitoriNihon', cat.texts.instagram, cat.texts.line, cat.texts.tiktok, cat.texts.youtube, cat.texts.facebook].filter(Boolean) });
const crumbLd = list => ({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: list.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: SITE + c.url })) });
const lineUrl = cat => /^https:\/\//.test(cat.texts.line || '') ? cat.texts.line : '';
const lineFab = cat => lineUrl(cat) ? `<a class="lfab" href="${esc(lineUrl(cat))}" target="_blank" rel="noopener noreferrer" aria-label="LINEで相談"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3C6.5 3 2 6.6 2 11c0 3.9 3.5 7.2 8.3 7.9.3.1.8.2.9.5.1.3.1.7 0 1l-.1.9c0 .3-.2 1 .9.5s5.9-3.5 8-6C21.4 14.2 22 12.7 22 11c0-4.4-4.5-8-10-8z"/></svg><span>LINEで相談</span></a>` : '';
const footerHtml = cat => `<footer><p><b>${esc(cat.texts.legal)}</b>　古物商許可 ${esc(cat.texts.license)}</p>
<div class="cols">${cat.stores.map(s => `<div class="box"><b><a href="/shops/${s.slug}/">${esc(s.name)}</a></b>${esc(s.addr)}<br>TEL <a href="${telHref(s.tel)}">${esc(s.tel)}</a></div>`).join('')}</div>
<p class="lk">${FOOT_LINKS.map(([n, u]) => `<a href="${u}">${n}</a>`).join('')}</p><p>${esc(cat.texts.copyright || '© 2026 買取日本 Kaitorinihon. All rights reserved.')}</p></footer>`;

function frame(cat, o) {   // o: title, desc, canon, h1, bc [{name,url}], body, ld [], noindex, status, ttl
  o.title = fit(TMAX, o.title, o.title.replace(BRAND, SHORT));
  const bc = o.bc || [{ name: 'トップ', url: '/' }];
  const ld = [orgLd(cat), ...(o.bc && o.bc.length > 1 ? [crumbLd(o.bc)] : []), ...(o.ld || [])];
  const off = closed(cat);
  const html = closedText(off, `<!doctype html><html lang="${o.lang || 'ja'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(o.title)}</title>
<meta name="description" content="${esc(o.desc)}">${o.noindex ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${esc(SITE + o.canon)}">`}
<meta property="og:type" content="website"><meta property="og:site_name" content="${esc(BRAND)}"><meta property="og:title" content="${esc(o.title)}"><meta property="og:description" content="${esc(o.desc)}"><meta property="og:url" content="${esc(SITE + o.canon)}"><meta property="og:image" content="${SITE}/share.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:locale" content="${o.lang === 'en' ? 'en_US' : 'ja_JP'}"><meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.ico" sizes="48x48"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><meta name="theme-color" content="#16233A"><style>${CSS}</style>${ld.map(x => `<script type="application/ld+json">${json(x)}</script>`).join('')}</head><body>${closedBar(off)}
<header><a class="logo" href="/"><svg viewBox="5 5 40 38" width="34" height="32" aria-hidden="true">${LOGO}</svg>${esc(SHORT)}<small style="font-weight:500;font-size:12px;color:#6B7890">KAITORI</small></a>
<nav class="gn" aria-label="メイン"><a href="/kaitori/">買取価格</a><a href="/shop/">在庫</a><a href="/shops/">店舗</a><a href="/kaitori/flow/">買取の流れ</a><a href="/faq/">よくある質問</a></nav><a class="cta" href="${o.apply || '/?apply=1'}">無料で査定する</a></header>
<main><nav class="bc" aria-label="パンくず">${bc.map((c, i) => i < bc.length - 1 ? `<a href="${c.url}">${esc(c.name)}</a>` : esc(c.name)).join(' › ')}</nav><h1>${esc(o.h1)}</h1>${o.body}</main>${footerHtml(cat)}${lineFab(cat)}<script src="/src.js?v=4" defer></script></body></html>`);
  return new Response(html, { status: o.status || 200, headers: {
    'content-type': 'text/html; charset=utf-8', 'cache-control': (o.status || 200) === 200 ? `public, max-age=0, s-maxage=${o.ttl || TTL}` : 'public, max-age=0, s-maxage=60',
    'content-security-policy': "default-src 'none'; script-src 'self' https://www.googletagmanager.com; connect-src https://www.googletagmanager.com https://*.google-analytics.com https://*.analytics.google.com; style-src 'unsafe-inline'; img-src 'self' data: https:; frame-src https://www.google.com https://maps.google.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'strict-transport-security': 'max-age=31536000; includeSubDomains', ...(o.noindex ? { 'x-robots-tag': 'noindex' } : {}) } });
}
const notFound = cat => frame(cat, { title: `ページが見つかりません｜${BRAND}`, desc: 'お探しのページは移動または削除された可能性があります。', canon: '/', h1: 'ページが見つかりません', noindex: true, status: 404,
  body: '<p>お探しのページは移動または削除された可能性があります。</p><p><a href="/kaitori/">買取価格一覧</a> ・ <a href="/shop/">在庫一覧</a> ・ <a href="/">トップページ</a></p>' });

/* ---------- home page ---------- */
async function topBlock(cat, px) {
  const ip = cat.models.filter(m => m.c === 'iphone').map(m => { const rows = modelRows(m, px); return { m, max: modelMax(rows), rows }; }).filter(x => x.max > 0).sort((a, b) => b.max - a.max).slice(0, 10);
  const rowsHtml = ip.map(x => `<tr><td><a href="/kaitori/iphone/${x.m.s}/">${esc(x.m.n)}</a></td><td class="p">${yen(Math.max(0, ...x.rows.map(r => r.new || 0)) || x.max)}</td><td class="p u">${Math.max(0, ...x.rows.map(r => r.used || 0)) ? yen(Math.max(...x.rows.map(r => r.used || 0))) : '—'}</td></tr>`).join('');
  return `<div class="seo-top"><h2>本日のiPhone買取価格ランキング（${ja(px.at)} ${jaTime(px.at)}更新）</h2>
<p class="seo-note">買取日本の買取価格の上位10機種です。新品・未使用と中古の上限価格を2時間ごとに自動更新しています（日本時間）。</p>
<div class="seo-tw"><table><thead><tr><th>機種</th><th>新品・未使用 上限</th><th>中古 上限</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>
<p class="seo-note">※上限価格。状態・付属品により変動します。</p><p class="seo-note seo-links"><a href="/kaitori/">買取価格一覧</a><a href="/kaitori/iphone/">iPhone買取価格一覧</a>${IPHONE_SERIES.map(x => `<a href="/kaitori/${x.s}/">${esc(x.n)}買取</a>`).join('')}${BRANDS.map(b => `<a href="/kaitori/brand/${b.s}/">${esc(b.n)}買取</a>`).join('')}<a href="/kaitori/guide/takaku-uru/">高く売るコツ</a></p></div>`;
}
async function home(env) {
  const r = await env.ASSETS.fetch(new Request(SITE + '/'));
  if (!r.ok) return r;
  let html = await r.text();
  const cat = await catalog(env), px = await prices(cat), now = new Date();
  const top = await topBlock(cat, px);
  html = html.replace(/<!--seo:top-->[\s\S]*?<!--\/seo:top-->/, () => `<!--seo:top-->${top}<!--/seo:top-->`)
    .replace(/(<span data-clock="d">)[^<]*/, (m, a) => a + ja(now))
    .replace(/(<span class="t num" data-clock="t">)[^<]*/, (m, a) => a + jaTime(now))
    .replace(/(<span class="num" data-clock="t">)[^<]*/, (m, a) => a + jaTime(now))
    .replace(/(data-t="texts\.updated">)[^<]*/g, (m, a) => a + `${iso(px.at).replace(/-/g, '/')} ${jaTime(px.at)}`);
  // footer: each store name links to its store page, plus area links ("池袋のiPhone買取" …) for local search
  html = html.replace(/<!--seo:foot-->[\s\S]*?<!--\/seo:foot-->/, foot => {
    cat.stores.forEach(st => { foot = foot.replace(`<b>${esc(st.name)}</b>`, `<b><a href="/shops/${st.slug}/">${esc(st.name)}</a></b>`); });
    return foot.replace('<!--/seo:foot-->', `<nav aria-label="エリア別のiPhone買取">${cat.stores.map(st => `<a href="/shops/${st.slug}/">${esc(st.area)}のiPhone買取</a>`).join('')}</nav><nav aria-label="売りたいものから探す"><a href="/kaitori/akarom/">赤ロム買取</a><a href="/kaitori/junk/">壊れたiPhone買取</a><a href="/kaitori/iphone/iphone-air/">iPhone Air買取</a></nav><!--/seo:foot-->`);
  });
  // today's prices for the page's script, so it never starts from the prices saved at build time (a data block, not run as code)
  const feed = pricesFeed(px);
  if (feed.ok) html = html.replace(/<script type="application\/json" id="px-now">[\s\S]*?<\/script>/, '').replace('</body>', () => `<script type="application/json" id="px-now">${json(feed)}</script></body>`);
  const h = new Headers(r.headers); h.delete('content-length'); h.set('cache-control', `public, max-age=0, s-maxage=${feed.ok ? 300 : 60}`);
  return new Response(html, { status: 200, headers: h });
}

/* ---------- buyback price pages ---------- */
const seriesOrder = (a, b) => { const n = s => parseFloat((/(\d+(?:\.\d+)?)/.exec(s) || [])[1]) || 0; return n(b) - n(a) || (a < b ? -1 : 1); };
async function kaitoriIndex(env) {
  const cat = await catalog(env), px = await prices(cat);
  const rows = cat.cats.map(c => { const ms = cat.models.filter(m => m.c === c.slug); const max = Math.max(0, ...ms.map(m => modelMax(modelRows(m, px)))); return `<tr><td><a href="/kaitori/${c.slug}/">${esc(c.label)}</a></td><td>${ms.length}機種</td><td class="p">${max ? yen(max) : '—'}</td></tr>`; }).join('');
  return frame(cat, { title: `買取価格一覧【${md(px.at)}更新】スマホ・iPad・ゲーム機｜${SHORT}`, desc: `iPhone・Android・iPad・Apple Watch・ゲーム機・MacBookの買取価格を機種別に毎日更新。池袋・新宿・新大久保・鶴見の店舗は現金即払い、郵送は全国対応。`,
    canon: '/kaitori/', h1: '買取価格一覧', bc: [{ name: 'トップ', url: '/' }, { name: '買取価格一覧', url: '/kaitori/' }],
    body: `<p class="lead">カテゴリーを選ぶと、機種ごとの買取価格をご覧いただけます。価格は${ja(px.at)} ${jaTime(px.at)}時点（日本時間）です。</p><div class="tw"><table><thead><tr><th>カテゴリー</th><th>掲載数</th><th>最高買取額</th></tr></thead><tbody>${rows}</tbody></table></div>${moreLinks('')}${shopCols(cat)}` });
}
const shopCols = cat => `<h2>店頭買取は現金即払い（4店舗）</h2><div class="cols">${cat.stores.map(s => `<div class="box"><b><a href="/shops/${s.slug}/">${esc(s.name)}</a></b>${esc(s.addr)}<br>TEL <a href="${telHref(s.tel)}">${esc(s.tel)}</a></div>`).join('')}</div>`;
// extra text for /kaitori/akarom/ (search: 赤ロム 買取, 利用制限 買取)
const AKAROM_FAQ = [
  { q: '赤ロムとは何ですか？', a: '携帯電話会社のネットワーク利用制限がかかり、判定が「×」になったスマホのことです。端末代金の未払いなどが主な原因で、対象の会社の回線では通話やモバイル通信が使えません。' },
  { q: '赤ロムのスマホも買取できますか？', a: 'はい。判定が「×」の端末も査定します。表にない機種は、機種名・容量・携帯電話会社・状態を確認して個別にお見積りします。' },
  { q: '分割払い中で「△」の端末は赤ロムですか？', a: 'いいえ。「△」は分割支払い中などで、今後制限がかかる可能性がある状態です。「△」の端末も査定しますが、価格は「◯」の端末と異なる場合があります。' },
  { q: '画面割れや故障した赤ロムも売れますか？', a: '故障品も査定します。利用制限と故障の両方を確認して、個別にお見積りします。' },
  { q: '赤ロムを売るときに必要なものは？', a: 'お売りいただく商品と、顔写真付きの本人確認書類です。「iPhoneを探す」などのロックは必ず解除してください。解除できない場合は買取できません。' },
  { q: '売った後、残っている分割代金はどうなりますか？', a: '端末を売っても、携帯電話会社への支払いはなくなりません。残りの代金はご契約どおりにお支払いください。' }];
const akaromTop = `<h2>赤ロムとは？ 判定の見方</h2><div class="tw"><table><thead><tr><th>判定</th><th>意味</th><th>買取</th></tr></thead><tbody><tr><td><b>◯</b></td><td>利用制限なし</td><td>査定できます</td></tr><tr><td><b>△</b></td><td>分割支払い中など、今後制限がかかる可能性あり</td><td>査定できます</td></tr><tr><td><b>×</b></td><td>利用制限中（赤ロム）</td><td>査定できます</td></tr><tr><td><b>－</b></td><td>携帯電話会社で確認できない端末（SIMフリー版など）</td><td>査定できます</td></tr></tbody></table></div>
<h2>自分のスマホが赤ロムか確認する方法</h2><ol class="steps"><li><b>IMEI（製造番号）を調べる</b>　電話アプリで「*#06#」と入力すると、15桁の番号が表示されます。iPhoneは「設定」→「一般」→「情報」でも確認できます。</li><li><b>携帯電話会社の確認ページで調べる</b>　購入した会社の「ネットワーク利用制限携帯電話機確認サイト」に番号を入力します。</li><li><b>判定を見る</b>　「×」が赤ロムです。わからない場合は、店頭でも確認しますのでそのままお持ちください。</li></ol>`;
const akaromEnd = `<h2>赤ロムを売る前にご確認ください</h2><ul class="prose"><li>「iPhoneを探す」（アクティベーションロック）と、Googleアカウントのロックは必ず解除してください。解除できない端末は買取できません。</li><li>盗難品・拾得物など、ご本人のものと確認できない端末は買取できません。</li><li>顔写真付きの本人確認書類が必要です。</li><li>壊れている場合は<a href="/kaitori/junk/">壊れたiPhone・ジャンクの買取</a>もご覧ください。</li></ul><h2>赤ロム買取についてよくある質問</h2>${AKAROM_FAQ.map(f => `<h3>${f.q}</h3><p>${f.a}</p>`).join('')}`;
async function categoryPage(env, slug) {
  const cat = await catalog(env), c = cat.cats.find(x => x.slug === slug); if (!c) return null;
  const px = await prices(cat);
  const ms = cat.models.filter(m => m.c === slug).map(m => ({ m, rows: modelRows(m, px) }));
  const groups = {}; ms.forEach(x => (groups[x.m.se] = groups[x.m.se] || []).push(x));
  const heads = Object.keys(groups).sort(seriesOrder);
  const body = heads.map(h => `<h2>${esc(h)}の買取価格</h2><div class="tw"><table><thead><tr><th>機種</th><th>新品・未使用 上限</th><th>中古 上限</th></tr></thead><tbody>${groups[h].sort((a, b) => modelMax(b.rows) - modelMax(a.rows)).map(x => {
    const nn = Math.max(0, ...x.rows.map(r => r.new || 0)), uu = Math.max(0, ...x.rows.map(r => r.used || 0));
    return `<tr><td>${x.m.i ? `<img src="/${esc(x.m.i)}" alt="" width="40" height="40" loading="lazy">` : ''}<a href="/kaitori/${slug}/${x.m.s}/">${esc(x.m.n)}</a></td><td class="p">${nn ? yen(nn) : consultM(x.m) ? CONSULT : 'お問い合わせ'}</td><td class="p u">${uu ? yen(uu) : '—'}</td></tr>`; }).join('')}</tbody></table></div>`).join('');
  const top = ms.slice().sort((a, b) => modelMax(b.rows) - modelMax(a.rows)).slice(0, 3).map(x => x.m.n).join('、');
  const aka = slug === 'akarom';
  return frame(cat, { title: aka ? `赤ロム買取｜利用制限「×」のiPhone・スマホも査定｜${SHORT}` : fit(TMAX, `${c.label}の買取価格一覧【${md(px.at)}更新】店頭・郵送｜${SHORT}`, `${c.label}の買取価格一覧【${md(px.at)}更新】｜${SHORT}`, `${c.label}の買取価格一覧｜${SHORT}`), desc: aka ? '赤ロム（ネットワーク利用制限×）のiPhone・スマホを買取査定。判定の見方とIMEIの調べ方も解説。画面割れ・分割払い中もご相談を。店頭は現金即払い、郵送は全国対応。' : fit(DMAX, ...[3, 2, 1, 0].map(n => `${c.label}の買取価格を${ms.length}機種掲載。${n && top ? top.split('、').slice(0, n).join('、') + 'など、' : ''}毎日更新。店頭なら即日現金、郵送買取は全国対応。`)),
    canon: `/kaitori/${slug}/`, h1: aka ? '赤ロム買取｜利用制限「×」のiPhone・スマホ' : `${c.label} 買取価格一覧`, ld: aka ? [faqLd(AKAROM_FAQ)] : [], bc: [{ name: 'トップ', url: '/' }, { name: '買取価格一覧', url: '/kaitori/' }, { name: c.label, url: `/kaitori/${slug}/` }],
    body: `${aka ? `<p class="lead">ネットワーク利用制限が「×」になった赤ロムのiPhone・スマホも買取査定します。携帯電話会社の下取りや他店で断られた端末も、一度ご相談ください。店頭は予約不要・現金即払い、郵送買取は全国対応です。</p><p><a class="cta" href="/?apply=1">赤ロムを無料で査定する</a></p>${akaromTop}<h2>赤ロムの買取価格</h2>` : ''}<p class="lead">${esc(c.label)}の買取価格です（${ms.length}機種）。機種名を選ぶと、容量別・状態別の価格をご覧いただけます。${ja(px.at)} ${jaTime(px.at)}時点（日本時間）の上限価格です。</p><p class="note">※上限価格。状態・付属品により変動します。${aka ? 'ここにない機種も個別にお見積りします。' : ''}</p>${body}${aka ? akaromEnd : ''}
<p><a class="cta" href="/?apply=1">査定を申し込む</a></p>${moreLinks('')}<h2>ほかのカテゴリー</h2><ul class="cats">${cat.cats.map(x => x.slug === slug ? `<li><b>${esc(x.label)}</b></li>` : `<li><a href="/kaitori/${x.slug}/">${esc(x.label)}</a></li>`).join('')}</ul>${shopCols(cat)}` });
}
function modelFaq(m, c, rows, px) {
  const nn = Math.max(0, ...rows.map(r => r.new || 0)), uu = Math.max(0, ...rows.map(r => r.used || 0));
  if (consultM(m)) return [
    { q: `${m.n}の買取価格はいくらですか？`, a: '価格相談・ご来店のみです。商品をお持ちのうえ、店頭でご相談ください。状態・付属品を確認して査定します。' },
    { q: `${m.n}の買取に必要なものは？`, a: 'お売りいただく商品と、顔写真付きの本人確認書類をお持ちください。' },
    { q: `店頭ですぐに現金をもらえますか？`, a: '店舗・オフィスにお持ち込みいただければ、査定金額にご納得いただいた後、その場で現金をお支払いします。予約は不要です。' }
  ];
  const price = [nn ? `新品・未使用は最大${yen(nn)}` : '', uu ? `中古は最大${yen(uu)}` : ''].filter(Boolean).join('、');
  return [
    { q: `${m.n}の買取価格はいくらですか？`, a: `${ja(px.at)}時点の上限価格は、${price || 'お問い合わせください'}です。容量・状態・付属品によって変わります。価格は毎日更新しています。` },
    { q: `${m.n}の買取に必要なものは？`, a: 'お売りいただく商品と、顔写真付きの本人確認書類をお持ちください。郵送買取はeKYC（スマホでの本人確認）が必要です。' },
    { q: `店頭ですぐに現金をもらえますか？`, a: `はい。店舗・オフィスにお持ち込みいただければ、査定金額にご納得いただいた後、その場で現金をお支払いします。予約は不要です。` },
    { q: `${m.n}は郵送でも買取してもらえますか？`, a: `はい。郵送買取は全国対応です。お申し込み日の当日に発送された商品が価格保証の対象となります。代金は検品完了の翌営業日にお振込みします。` },
    { q: `査定金額はいつまで有効ですか？`, a: '店頭は査定当日限りです。郵送はお申し込み日の当日に発送された商品が価格保証の対象です。' },
    { q: `画面割れや故障した${m.n}も買取できますか？`, a: '画面割れ・バッテリー劣化・電源が入らないなどの故障品も査定します。状態に応じて個別にお見積りします。' },
    { q: `${m.n}を売る前にやることは？`, a: 'データのバックアップ、「探す」機能（アクティベーションロック）のオフ、アカウントのサインアウト、初期化、SIMカードの取り外しを行ってください。' }
  ];
}
// what the condition columns of a model page mean (same wording as the product dialog on the home page)
const gradeHtml = (hasOpen, gk) => `<h2>状態・ランクの目安</h2><ul class="prose"><li><b>新品・未使用</b>：使用していない商品の上限価格です。</li>${hasOpen ? '<li><b>開封未使用</b>：箱を開けたが使用していない商品です。</li>' : ''}${gk.length ? `<li><b>中古ランク</b>：${gk.map(k => ({ S: 'S＝ほぼ新品', A: 'A＝使用感が少ない', B: 'B＝目立つ傷あり', C: 'C＝傷・不具合あり' }[k])).join('、')}。</li>` : ''}<li><b>ネットワーク利用制限</b>：◯/－ は利用制限なし、△ は分割支払い中（残債あり）です。</li><li>付属品の欠品、保証印字、本体の傷などにより減額となる場合があります。</li></ul>`;
// other models of the same series in the same category, and the maker page
function siblingsHtml(cat, m) {
  const sib = cat.models.filter(x => x.c === m.c && x.se === m.se && x.s !== m.s).slice(0, 15);
  const b = brandOf(m);
  if (!sib.length && !b && !seriesOf(m)) return '';
  const sr = seriesOf(m);
  return `${sr ? `<p><a href="/kaitori/${sr.s}/">${esc(sr.n)}シリーズ全機種の買取価格を比べる</a></p>` : ''}${sib.length ? `<h2>${esc(m.se)}のほかの機種</h2><ul class="cats">${sib.map(x => `<li><a href="/kaitori/${x.c}/${x.s}/">${esc(x.n)}</a></li>`).join('')}</ul>` : ''}${b ? `<p><a href="/kaitori/brand/${b.s}/">${esc(b.n)}の買取価格一覧（${b.mac ? '全機種' : '全キャリア'}）</a></p>` : ''}`;
}
const storageGb = st => { const v = parseFloat(st); return /TB/i.test(st) ? v * 1024 : v || 0; };
// iPhone model pages: price summary worked out from the same rows as the table, so it never says anything the table does not
function modelFacts(m, rows) {
  const n = rows.filter(r => r.new > 0).sort((a, b) => a.new - b.new); if (!n.length) return null;
  const lo = n[0], hi = n[n.length - 1], pairs = rows.filter(r => r.new > 0 && r.used > 0);
  const pct = pairs.length ? Math.round(pairs.reduce((t, r) => t + r.used / r.new, 0) / pairs.length * 100) : 0;
  const u = rows.filter(r => r.used > 0).sort((a, b) => a.used - b.used);
  const g = rows.find(r => r.g && r.g.A > 0 && r.g.B > 0 && r.g.A > r.g.B);
  const lines = [
    hi !== lo && hi.new > lo.new ? `新品・未使用の上限価格は、${lo.storage}が${yen(lo.new)}、${hi.storage}が${yen(hi.new)}です。容量による差は${yen(hi.new - lo.new)}です。` : `${hi.storage || m.n}の新品・未使用の上限価格は${yen(hi.new)}です。`,
    pct ? `中古の上限価格は、同じ容量の新品・未使用のおよそ${pct}%です。` : '',
    g ? `同じ${g.storage}の中古でも、ランクA（使用感が少ない）は${yen(g.g.A)}、ランクB（目立つ傷あり）は${yen(g.g.B)}で、${yen(g.g.A - g.g.B)}の差があります。` : ''
  ].filter(Boolean);
  const faq = [];
  if (u.length) faq.push({ q: `${m.n}の中古はいくらで売れますか？`, a: `中古の上限価格は、${u.length > 1 && u[u.length - 1].used > u[0].used ? `${u[0].storage}で${yen(u[0].used)}、${u[u.length - 1].storage}で${yen(u[u.length - 1].used)}` : `${yen(u[0].used)}`}です。傷やバッテリーの状態、付属品の有無で変わります。` });
  faq.push({ q: `分割払い中の${m.n}も売れますか？`, a: 'ネットワーク利用制限が「△」（分割支払い中）の端末も査定します。価格は「◯」の端末と異なる場合があります。' });
  return { lines, faq };
}
async function modelPage(env, cslug, mslug) {
  const cat = await catalog(env), c = cat.cats.find(x => x.slug === cslug); if (!c) return null;
  const m = cat.models.find(x => x.c === cslug && x.s === mslug); if (!m) return null;
  const px = await prices(cat), rows = modelRows(m, px).slice().sort((a, b) => storageGb(a.storage) - storageGb(b.storage)), max = modelMax(rows);
  const hasOpen = rows.some(r => r.opened), gk = ['S', 'A', 'B', 'C'].filter(k => rows.some(r => r.g[k]));
  const th = `<th>容量・型番</th><th>新品・未使用</th>${hasOpen ? '<th>開封未使用</th>' : ''}<th>中古</th>${gk.map(k => `<th>中古${k}</th>`).join('')}`;
  const cons = consultM(m);
  const tr = cons ? rows.map(r => `<tr><td>${esc(r.storage || r.name.replace(m.n, '').trim() || r.name)}</td><td class="p" colspan="${th.split('<th>').length - 2}">${CONSULT}</td></tr>`).join('') : rows.map(r => `<tr><td>${esc(r.storage || r.name.replace(m.n, '').trim() || r.name)}</td><td class="p">${r.new ? yen(r.new) : 'お問い合わせ'}</td>${hasOpen ? `<td class="p u">${r.opened ? yen(r.opened) : '—'}</td>` : ''}<td class="p u">${r.used ? yen(r.used) : '—'}</td>${gk.map(k => `<td class="p u">${r.g[k] ? yen(r.g[k]) : '—'}</td>`).join('')}</tr>`).join('');
  const facts = !cons && cslug === 'iphone' ? modelFacts(m, rows) : null;
  const faq = modelFaq(m, c, rows, px); if (facts) faq.splice(1, 0, ...facts.faq);
  let stockBlock = '';
  try {
    const items = (await stock(env)).filter(p => sameModel(m.n, p.model));
    if (items.length) stockBlock = `<h2>${esc(m.n)}の中古在庫</h2><p>${esc(m.n)}の中古スマホは現在${items.length}台の在庫があります。</p><ul class="grid">${items.slice(0, 12).map(p => `<li><a href="/shop/${esc(p.product_code)}">${esc(itemName(p))}</a><br><span class="tag">在庫あり</span> <b style="color:#E0475F">${yen(p.selling_price)}</b></li>`).join('')}</ul><p><a href="/shop/${slugify(items[0].model)}/">${esc(items[0].model)}の在庫をすべて見る</a></p>`;
  } catch (e) { /* stock unavailable: block stays hidden */ }
  // the same phone can be listed under two carriers: name the carrier so the two pages differ
  const mn = cat.models.some(x => x !== m && key(x.n) === key(m.n)) ? `${m.n}（${c.label}）` : m.n;
  const title = cons ? `${m.n} 買取｜${CONSULT}｜池袋・新宿・新大久保・鶴見｜${SHORT}` : fit(TMAX, `${mn} 買取価格・相場【${md(px.at)}更新】上限${yen(max)}｜${SHORT}`, `${mn} 買取価格・相場 上限${yen(max)}｜${SHORT}`, `${mn} 買取価格 上限${yen(max)}｜${SHORT}`, `${mn} 買取価格｜${SHORT}`, `${mn} 買取価格`, `${mn} 買取`);
  // no published price (価格相談): open for customers, but not for Google until the model has a price
  return frame(cat, { title, noindex: cons, desc: cons ? `${m.n}の買取は${CONSULT}。店舗にお持ち込みください。状態を確認して査定し、ご納得いただければその場で現金でお支払いします。` : (() => { const a = `${mn}の買取価格・相場を容量別・状態別に毎日更新`, b = `（${md(px.at)}時点の上限${yen(max)}）。`, e = '店頭なら即日現金、郵送買取は全国対応。';
      return fit(DMAX, `${a}${b}未使用・中古・画面割れなどの故障品も査定。${e}`, `${a}${b}中古・故障品も査定。${e}`, `${a}${b}${e}`, `${mn}の買取価格を毎日更新${b}${e}`, `${mn}の買取価格を毎日更新${b}`); })(), canon: `/kaitori/${cslug}/${mslug}/`, h1: `${m.n} 買取価格`,
    bc: [{ name: 'トップ', url: '/' }, { name: '買取価格一覧', url: '/kaitori/' }, { name: c.label, url: `/kaitori/${cslug}/` }, ...(seriesOf(m) ? [{ name: `${seriesOf(m).n}シリーズ`, url: `/kaitori/${seriesOf(m).s}/` }] : []), { name: m.n, url: `/kaitori/${cslug}/${mslug}/` }], apply: `/?sell=${rows[0].rjp}`,
    ld: [{ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faq.map(f => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) }],
    body: `<p class="lead">${cons ? esc(m.n) + 'の買取は' + CONSULT + 'です。店舗にお持ち込みのうえ、スタッフにご相談ください。' : esc(m.n) + 'の買取価格です。' + ja(px.at) + ' ' + jaTime(px.at) + '時点（日本時間）。価格は毎日更新しています。'}</p>
${m.i ? `<p><img src="/${esc(m.i)}" alt="${esc(m.n)}" width="${m.iw}" height="${m.ih}" style="max-width:200px;max-height:200px;width:auto;height:auto;object-fit:contain"></p>` : ''}
<div class="tw"><table><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table></div>${cons ? '<p class="note">※店頭でのご相談となります。</p><p><a class="cta" href="/shops/">店舗を見る</a></p>' : '<p class="note">※上限価格。状態・付属品により変動します。</p><p><a class="cta" href="/?sell=' + esc(rows[0].rjp) + '">この機種の査定を申し込む</a></p><p class="note">店頭は予約不要・現金即払い。郵送買取の送料は先払い（お客様負担）です。着払いではお受け取りできません。</p>'}${stockBlock}
${facts ? `<h2>${esc(m.n)}の買取相場のポイント</h2><ul>${facts.lines.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}${cons ? '' : gradeHtml(hasOpen, gk)}${siblingsHtml(cat, m)}<h2>${esc(m.n)}の買取についてよくある質問</h2>${faq.map(f => `<h3>${esc(f.q)}</h3><p>${esc(f.a)}</p>`).join('')}
${moreLinks('')}<h2>${esc(m.n)}を売れる店舗</h2>${shopCols(cat)}<p><a href="/kaitori/${cslug}/">${esc(c.label)}の買取価格一覧に戻る</a></p>` });
}

async function seriesPage(env, sslug) {
  const sr = IPHONE_SERIES.find(x => x.s === sslug); if (!sr) return null;
  const cat = await catalog(env), px = await prices(cat);
  const ms = cat.models.filter(m => m.c === 'iphone' && sr.se.includes(m.se)).map(m => ({ m, rows: modelRows(m, px) })).map(x => ({ ...x, max: modelMax(x.rows) }))
    .sort((a, b) => b.max - a.max);
  if (!ms.length) return null;
  const all = ms.flatMap(x => x.rows.map(r => ({ ...r, m: x.m })));
  const priced = all.filter(r => r.new > 0);
  const hi = priced.slice().sort((a, b) => b.new - a.new)[0], lo = priced.slice().sort((a, b) => a.new - b.new)[0];
  const usedPct = (() => { const pairs = all.filter(r => r.new > 0 && r.used > 0); return pairs.length ? Math.round(pairs.reduce((t, r) => t + r.used / r.new, 0) / pairs.length * 100) : 0; })();
  const gbN = st => { const v = parseFloat(st); return /TB/i.test(st) ? v * 1024 : v || 0; };
  const names = ms.map(x => x.m.n);
  const gk = ['S', 'A', 'B', 'C'].filter(k => all.some(r => r.g && r.g[k]));
  const hasOpen = all.some(r => r.opened);
  const th = `<th>機種・容量</th><th>新品・未使用</th>${hasOpen ? '<th>開封未使用</th>' : ''}<th>中古</th>${gk.map(k => `<th>中古${k}</th>`).join('')}`;
  const cell = v => v ? yen(v) : '—';
  const tables = ms.map(x => {
    const rows = x.rows.slice().sort((a, b) => gbN(a.storage) - gbN(b.storage));
    return `<h2>${esc(x.m.n)}の買取価格</h2><div class="tw"><table><thead><tr>${th}</tr></thead><tbody>${rows.map(r => `<tr><td><a href="/kaitori/iphone/${x.m.s}/">${esc(x.m.n)} ${esc(r.storage || '')}</a></td><td class="p">${r.new ? yen(r.new) : 'お問い合わせ'}</td>${hasOpen ? `<td class="p u">${cell(r.opened)}</td>` : ''}<td class="p u">${cell(r.used)}</td>${gk.map(k => `<td class="p u">${cell(r.g && r.g[k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div><p class="note"><a href="/kaitori/iphone/${x.m.s}/">${esc(x.m.n)}の買取価格・よくある質問を見る</a></p>`;
  }).join('');
  const summary = ms.map(x => `<tr><td><a href="#m-${x.m.s}">${esc(x.m.n)}</a></td><td>${esc(x.rows.map(r => r.storage).filter(Boolean).sort((a, b) => gbN(a) - gbN(b)).join('・'))}</td><td class="p">${x.max ? yen(x.max) : '—'}</td></tr>`).join('');
  const facts = [
    hi ? `${sr.n}シリーズで最も高く売れるのは、${hi.m.n} ${hi.storage}の新品・未使用で最大${yen(hi.new)}です。` : '',
    lo && lo !== hi ? `いちばん手ごろな${lo.m.n} ${lo.storage}でも、新品・未使用は最大${yen(lo.new)}です。` : '',
    usedPct ? `中古の上限価格は、同じ機種・容量の新品・未使用のおよそ${usedPct}%です。箱・付属品をそろえ、傷が少ないほど高くなります。` : ''
  ].filter(Boolean).join('');
  const faq = [
    { q: `${sr.n}の買取価格はいくらですか？`, a: `${ja(px.at)} ${jaTime(px.at)}時点で、${hi ? `${hi.m.n} ${hi.storage}の新品・未使用が最大${yen(hi.new)}です。` : ''}機種・容量・状態によって変わります。価格は毎日更新しています。` },
    { q: `${sr.n}の中古はいくらで売れますか？`, a: usedPct ? `中古の上限価格は、新品・未使用のおよそ${usedPct}%です。ランク（S＝ほぼ新品、A＝使用感が少ない、B＝目立つ傷あり、C＝傷・不具合あり）とバッテリーの状態で変わります。` : '状態を確認して査定します。ランクとバッテリーの状態で価格が変わります。' },
    { q: `分割払い中の${sr.n}も売れますか？`, a: 'ネットワーク利用制限が「△」（分割支払い中）の端末も査定します。価格は「◯」の端末と異なる場合があります。' },
    { q: `画面が割れた${sr.n}も買取できますか？`, a: '画面割れ・バッテリー劣化・電源が入らないなどの故障品も査定します。状態に応じて個別にお見積りします。' },
    { q: `${sr.n}を売る前にやることは？`, a: 'バックアップ、「iPhoneを探す」のオフ、Apple IDのサインアウト、初期化、SIMカード（eSIMは削除）を行ってください。' },
    { q: `新宿・池袋で${sr.n}を売れますか？`, a: `はい。${cat.stores.map(st => st.name).join('・')}で店頭買取をしています。予約不要で、その場で現金をお支払いします。郵送買取は全国対応です。` }
  ];
  const itemLd = { '@context': 'https://schema.org', '@type': 'ItemList', name: `${sr.n}シリーズの買取価格`, itemListElement: ms.map((x, i) => ({ '@type': 'ListItem', position: i + 1, name: x.m.n, url: `${SITE}/kaitori/iphone/${x.m.s}/` })) };
  const others = IPHONE_SERIES.filter(x => x !== sr);
  return frame(cat, {
    title: fit(TMAX, ...[4, 3, 2].map(k => `${sr.n} 買取価格・相場【${md(px.at)}更新】${names.slice(0, k).map(n => n.replace(/^iPhone\s*/, '')).join('・')}｜${SHORT}`), `${sr.n} 買取価格・相場【${md(px.at)}更新】｜${SHORT}`),
    desc: (() => { const a = `${sr.n}（${sr.kana}）シリーズの買取価格を容量別・状態別に毎日更新。`, b = hi ? `最高${yen(hi.new)}（${hi.m.n} ${hi.storage}）。` : '';
      return fit(DMAX, `${a}${b}新品・未使用・中古を高価買取。新宿・池袋・鶴見の店頭は現金即払い、郵送は全国対応。`, `${a}${b}新宿・池袋・鶴見の店頭は現金即払い、郵送は全国対応。`, `${a}${b}店頭は現金即払い、郵送は全国対応。`); })(),
    canon: `/kaitori/${sr.s}/`, h1: `${sr.n}（${sr.kana}）買取価格表`,
    bc: [TOP, { name: '買取価格一覧', url: '/kaitori/' }, { name: 'iPhone', url: '/kaitori/iphone/' }, { name: `${sr.n}シリーズ`, url: `/kaitori/${sr.s}/` }],
    ld: [faqLd(faq), itemLd], ttl: 1800,
    body: `<p class="lead">${esc(sr.n)}シリーズ（${esc(names.join('・'))}）の買取価格です。${ja(px.at)} ${jaTime(px.at)}時点（日本時間）の上限価格を、容量別・状態別に掲載しています。価格は毎日更新しています。</p>
<p>${esc(facts)}</p><p class="note">※上限価格。状態・付属品により変動します。</p>
<div class="tw"><table><thead><tr><th>機種</th><th>容量</th><th>最高買取額</th></tr></thead><tbody>${summary}</tbody></table></div>
<p><a class="cta" href="/?apply=1">${esc(sr.n)}の査定を申し込む</a></p>
${tables.replace(/<h2>(.*?)の買取価格<\/h2>/g, (all, n) => { const x = ms.find(y => esc(y.m.n) === n); return x ? `<h2 id="m-${x.m.s}">${n}の買取価格</h2>` : all; })}
${gradeHtml(hasOpen, gk)}
<h2>${esc(sr.n)}を高く売るには</h2><ol class="steps"><li><b>箱・付属品をそろえる</b>　欠品があると減額になることがあります。</li><li><b>早めに売る</b>　新しいiPhoneが出ると、前の機種の相場は下がりやすくなります。</li><li><b>「iPhoneを探す」をオフにして初期化</b>　手順は<a href="/kaitori/guide/uru-mae/">iPhoneを売る前にやること</a>をご覧ください。</li></ol><p><a href="/kaitori/guide/takaku-uru/">スマホを高く売るコツ7つ</a>もあわせてどうぞ。</p>
<h2>${esc(sr.n)}の買取についてよくある質問</h2>${faqBlock(faq)}
<h2>ほかのiPhoneシリーズ</h2><ul class="cats">${others.map(x => `<li><a href="/kaitori/${x.s}/">${esc(x.n)}の買取価格</a></li>`).join('')}<li><a href="/kaitori/iphone/">iPhone全機種の買取価格</a></li></ul>
${moreLinks(`/kaitori/${sr.s}/`)}${shopCols(cat)}` });
}

async function brandPage(env, bslug) {
  const b = BRANDS.find(x => x.s === bslug); if (!b) return null;
  const cat = await catalog(env), px = await prices(cat);
  const ms = brandModels(cat, b).map(m => ({ m, rows: modelRows(m, px) })).map(x => ({ ...x, max: modelMax(x.rows) }));
  if (!ms.length) return null;
  const CARRIER = { docomo: 'docomo', au: 'au・UQ mobile', softbank: 'SoftBank・Y!mobile', rakuten: '楽天モバイル', simfree: 'SIMフリー', mvno: '格安SIM' };
  const label = slug => CARRIER[slug] || (cat.cats.find(c => c.slug === slug) || { label: slug }).label;
  // phones: one table per carrier (docomo / au / SoftBank / 楽天 / SIMフリー); Mac: one per series
  const key = x => b.mac ? x.m.se : x.m.c;
  const order = b.mac ? [...new Set(ms.map(key))].sort() : PHONE_CATS.filter(c => ms.some(x => x.m.c === c));
  const head = k => b.mac ? `${esc(k)}の買取価格` : `${esc(label(k))}版 ${esc(b.n)}の買取価格`;
  const tables = order.map(k => { const list = ms.filter(x => key(x) === k).sort((p, q) => q.max - p.max);
    return `<h2>${head(k)}（${list.length}機種）</h2><div class="tw"><table><thead><tr><th>機種</th><th>新品・未使用 上限</th><th>中古 上限</th></tr></thead><tbody>${list.map(x => {
      const nn = maxNew(x.rows), uu = maxUsed(x.rows);
      return `<tr><td><a href="/kaitori/${x.m.c}/${x.m.s}/">${esc(x.m.n)}</a></td><td class="p">${nn ? yen(nn) : 'お問い合わせ'}</td><td class="p u">${uu ? yen(uu) : '—'}</td></tr>`; }).join('')}</tbody></table></div>`; }).join('');
  const best = ms.filter(x => x.max > 0).sort((p, q) => q.max - p.max);
  const top3 = best.slice(0, 3).map(x => x.m.n).join('、');
  const where = b.mac ? '年式・チップ別' : order.map(k => ({ docomo: 'docomo', au: 'au', softbank: 'SoftBank', rakuten: '楽天', simfree: 'SIMフリー', mvno: '格安SIM' }[k])).filter(Boolean).join('・');
  const stores = cat.stores.map(st => `<a href="/shops/${st.slug}/">${esc(st.name)}</a>`).join('・');
  const faq = b.mac ? [
    { q: `${b.n}の買取価格はいくらですか？`, a: `${ja(px.at)}時点で、${best[0] ? `${best[0].m.n}が最大${yen(best[0].max)}です。` : ''}年式・チップ・メモリ・ストレージ・状態によって変わります。機種ごとの価格はこのページの表をご覧ください。` },
    { q: `自分の${b.n}の年式やチップはどこで分かりますか？`, a: 'Appleメニューの「このMacについて」で、機種名・年式・チップ（M1〜M5、Intel）・メモリ・ストレージを確認できます。' },
    { q: `${b.n}を売る前にやることは？`, a: 'データのバックアップ、「探す」（Macを探す）のオフ、Apple IDのサインアウト、初期化を行ってください。充電器などの付属品があれば一緒にお持ちください。' },
    { q: `新宿・池袋で${b.n}を売れますか？`, a: `はい。${cat.stores.map(st => st.name).join('・')}で店頭買取をしています。予約不要で、査定金額にご納得いただければその場で現金をお支払いします。郵送買取は全国対応です。` }
  ] : [
    { q: `${b.n}の買取価格はいくらですか？`, a: `${ja(px.at)}時点で、${best[0] ? `${best[0].m.n}が最大${yen(best[0].max)}です。` : ''}機種・容量・キャリア・状態によって変わります。機種ごとの価格はこのページの表をご覧ください。` },
    { q: `docomo・au・SoftBankの${b.n}も買取できますか？`, a: 'はい。キャリア版とSIMフリー版のどちらも買取しています。同じ機種でもキャリアによって価格が違うため、キャリアごとの表をご覧ください。' },
    { q: `分割払い中（残債あり）の${b.n}も売れますか？`, a: 'ネットワーク利用制限が「△」（分割支払い中）の端末も査定します。価格は「◯」の端末と異なる場合があります。利用制限が「×」の端末は赤ロムの買取ページをご覧ください。' },
    { q: `${b.n}を売る前にやることは？`, a: 'データのバックアップ、Googleアカウントの削除、初期化、SIMカード・SDカードの取り外しを行ってください。Googleアカウントを削除せずに初期化すると、端末がロックされたままになります。' },
    { q: `新宿・池袋で${b.n}を売れますか？`, a: `はい。${cat.stores.map(st => st.name).join('・')}で店頭買取をしています。予約不要で、査定金額にご納得いただければその場で現金をお支払いします。郵送買取は全国対応です。` }
  ];
  const others = BRANDS.filter(x => x !== b && !!x.mac === !!b.mac);
  return frame(cat, {
    title: fit(TMAX, `${b.n}買取価格一覧【${md(px.at)}更新】${where}｜${SHORT}`, `${b.n}買取価格一覧【${md(px.at)}更新】${b.mac ? '' : '全キャリア'}｜${SHORT}`),
    desc: (() => { const a = `${b.n}（${b.kana}）の買取価格を${ms.length}機種掲載。`, e = '店頭は現金即払い、郵送買取は全国対応。', tops = [3, 2, 1].filter(n => best.length >= n).map(n => best.slice(0, n).map(x => x.m.n).join('、') + 'など、');
      return fit(DMAX, ...tops.map(t => `${a}${t}${where}の価格を毎日更新。新宿・池袋・鶴見の${e}`), ...tops.map(t => `${a}${t}毎日更新。${e}`), `${a}${where}の価格を毎日更新。${e}`, `${a}毎日更新。${e}`); })(),
    canon: `/kaitori/brand/${b.s}/`, h1: `${b.n}（${b.kana}）買取価格一覧`,
    bc: [TOP, { name: '買取価格一覧', url: '/kaitori/' }, { name: `${b.n}の買取価格`, url: `/kaitori/brand/${b.s}/` }],
    ld: [faqLd(faq)], ttl: 1800,
    body: `<p class="lead">${esc(b.maker)}の${esc(b.n)}の買取価格です（${ms.length}機種）。${b.mac ? '年式・チップ・メモリ・ストレージ別' : 'キャリア別・容量別'}の上限価格を、${ja(px.at)} ${jaTime(px.at)}時点（日本時間）で掲載しています。機種名を選ぶと、容量別・状態別の価格をご覧いただけます。</p><p class="note">※上限価格。状態・付属品により変動します。</p>
${best.length ? `<h2>${esc(b.n)}の高価買取 上位5機種</h2><div class="tw"><table><thead><tr><th>順位</th><th>機種</th><th>最高買取額</th></tr></thead><tbody>${best.slice(0, 5).map((x, i) => `<tr><td>${i + 1}</td><td><a href="/kaitori/${x.m.c}/${x.m.s}/">${esc(x.m.n)}</a></td><td class="p">${yen(x.max)}</td></tr>`).join('')}</tbody></table></div>` : ''}
${tables}<p><a class="cta" href="/?apply=1">無料で査定する</a></p>
<h2>新宿・池袋・鶴見で${esc(b.n)}を売るなら</h2><p>${stores}で${esc(b.n)}を店頭買取しています。予約不要で、査定金額にご納得いただければその場で現金をお支払いします。お店に来られない方は郵送買取（全国対応、送料は先払い）をご利用ください。${b.mac ? '' : ' 売る前の準備は<a href="/kaitori/guide/android-uru-mae/">Androidを売る前にやること</a>をご覧ください。'}</p>
<h2>${esc(b.n)}の買取についてよくある質問</h2>${faqBlock(faq)}
<h2>ほかのメーカー</h2><ul class="cats">${others.map(x => `<li><a href="/kaitori/brand/${x.s}/">${esc(x.n)}の買取価格</a></li>`).join('')}<li><a href="/kaitori/${b.mac ? 'macbook' : 'iphone'}/">${b.mac ? 'MacBook全機種' : 'iPhone'}の買取価格</a></li></ul>
${moreLinks(`/kaitori/brand/${b.s}/`)}${shopCols(cat)}` });
}

/* ---------- content pages ---------- */
const para = t => String(t || '').split(/\n+/).map(s => s.trim()).filter(Boolean);
function policyHtml(text, cat) {   // lines starting with ■ become headings
  const t = String(text || '').replace(/\{brand\}/g, SHORT).replace(/\{license\}/g, '古物商許可 ' + cat.texts.license);
  return para(t).map(l => l.startsWith('■') ? `<h2>${esc(l.replace(/^■\s*/, ''))}</h2>` : l.startsWith('・') ? `<p>・${esc(l.slice(1))}</p>` : `<p>${esc(l)}</p>`).join('');
}
const methodsHtml = METHODS => METHODS.map(m => `<h2>${esc(m[0])}</h2><p>${esc(m[1])}</p><ol class="steps">${m[2].map(s => `<li><b>${esc(s[0])}</b>　${esc(s[1])}</li>`).join('')}</ol>${m[3] ? `<p class="note">${esc(m[3])}</p>` : ''}`).join('');
const METHODS = [
  ['店頭買取', '予約不要。その場で現金払い。', [['ご来店', '商品と本人確認書類をお持ちください。'], ['査定', '専門スタッフが当日の相場で金額を出します。'], ['本人確認', '買取申込書のご記入と身分証の確認。'], ['現金でお支払い', 'ご納得いただければ、その場でお渡し。']], ''],
  ['郵送買取', '先払い（元払い）で送るだけ。全国対応。', [['会員登録・eKYC', 'スマホで身分証撮影と顔認証。'], ['買取予約', '商品と数量を選んで申込み。'], ['申込日当日に発送', '先払い（元払い）で依頼書と一緒に発送。'], ['検品・査定', '相違がある場合のみご連絡。'], ['お振込み', '検品完了の翌営業日にお振込みします。']], '送り先：Royal Japan 〒171-0021 東京都豊島区西池袋1-10-2 日高ビル503。申込日以外の発送は価格保証の対象外です。'],
  ['法人買取', '在庫・社用端末をまとめてお見積り。', [['お問い合わせ', '品目と数量をメールで。'], ['お見積り', '最短当日にご提示。'], ['引取り・発送', '都内は引取り可能。'], ['検品・ご精算', '検品後にお振込み。']], '登記事項証明書とご担当者様の身分証が必要です。'],
  ['eKYC本人確認', '書類撮影＋顔認証で最短即日。', [['書類を選ぶ', '運転免許証・マイナンバーカードなど。'], ['撮影', '表裏と厚みを撮影。'], ['顔認証', '画面の指示に沿って自撮り。'], ['完了', '最短即日で完了。']], '顔写真付きの本人確認書類が必要です。']
];
const faqLd = list => ({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: list.map(f => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) });
const TOP = { name: 'トップ', url: '/' };
const PAGES = {
  '/company/': cat => ({ title: `会社概要｜${cat.texts.legal}｜${BRAND}`, desc: `${BRAND}を運営する${cat.texts.legal}の会社概要。古物商許可 ${cat.texts.license}。池袋・新宿・新大久保・鶴見の4店舗で買取・販売を行っています。`, h1: '会社概要', bc: [TOP, { name: '会社概要', url: '/company/' }],
    body: `<dl class="f"><dt>会社名</dt><dd>${esc(cat.texts.legal)}</dd><dt>サービス名</dt><dd>${esc(BRAND)}</dd><dt>古物商許可</dt><dd>${esc(cat.texts.license)}</dd><dt>事業内容</dt><dd>スマートフォン・タブレット・ゲーム機・パソコンなどの買取および中古品の販売（古物営業）</dd><dt>本店・郵送買取の送り先</dt><dd>${esc(cat.stores[0].addr)}</dd><dt>営業時間</dt><dd>${esc(cat.texts.openFrom)}〜${esc(cat.texts.openTo)}（年中無休）</dd><dt>ウェブサイト</dt><dd><a href="${SITE}/">${SITE}/</a></dd></dl>${shopCols(cat)}` }),
  '/kaitori/flow/': cat => ({ title: `買取の流れ｜店頭・郵送・法人・eKYC｜${BRAND}`, desc: '店頭買取・郵送買取・法人買取の流れと、eKYC本人確認の手順をご案内します。店頭は予約不要でその場で現金払い、郵送は全国対応です。', h1: '買取の流れ', bc: [TOP, { name: '買取の流れ', url: '/kaitori/flow/' }],
    body: `<p class="lead">売り方は4つあります。ご都合に合わせてお選びください。</p>${methodsHtml(METHODS)}<p><a class="cta" href="/?apply=1">無料で査定する</a></p>` }),
  '/faq/': cat => ({ title: `よくある質問｜買取・本人確認・お支払い｜${BRAND}`, desc: '買取に必要なもの、使える本人確認書類、店頭買取の予約、郵送買取の送料やお支払い時期など、よくあるご質問にお答えします。', h1: 'よくある質問', bc: [TOP, { name: 'よくある質問', url: '/faq/' }], ld: [faqLd(cat.faq)],
    body: cat.faq.map(f => `<h2>${esc(f.q)}</h2><p>${esc(f.a)}</p>`).join('') + '<p><a class="cta" href="/?apply=1">無料で査定する</a></p>' }),
  '/contact/': cat => ({ title: `お問い合わせ｜店舗の電話番号・買取のご相談｜${BRAND}`, desc: '買取のご相談・お見積りは各店舗へお電話ください。掲載にない商品のご相談は、写真を送って個別にお見積りします。', h1: 'お問い合わせ', bc: [TOP, { name: 'お問い合わせ', url: '/contact/' }],
    body: `<p class="lead">ご来店前のお問い合わせは、各店舗へお電話ください。営業時間は${esc(cat.texts.openFrom)}〜${esc(cat.texts.openTo)}です。</p>${shopCols(cat)}${lineUrl(cat) ? `<h2>LINEでのお問い合わせ</h2><p>買取価格のご質問や査定のご相談は、LINEでも受け付けています。写真を送るだけで、査定額の目安をお知らせします。</p><p><a class="cta" style="background:#06C755" href="${esc(lineUrl(cat))}" target="_blank" rel="noopener noreferrer">LINEで相談する</a></p>` : ''}<h2>掲載にない商品のご相談</h2><p>商品名と状態をお知らせいただければ、個別にお見積りします。サイトのフォームから写真を送ってご相談いただけます。</p><p><a class="cta" href="/?apply=1">サイトから相談する</a></p>${cat.texts.contactEmail ? `<p>メール：${esc(cat.texts.contactEmail)}</p>` : ''}` }),
  '/privacy/': cat => ({ title: `プライバシーポリシー｜${BRAND}`, desc: `${cat.texts.legal}（${SHORT}）の個人情報の取り扱いについて。取得する情報、利用目的、第三者提供、安全管理、開示請求などを定めています。`, h1: 'プライバシーポリシー', bc: [TOP, { name: 'プライバシーポリシー', url: '/privacy/' }],
    body: `<div class="prose">${cat.texts.privacyDate ? `<p class="note">${esc(cat.texts.privacyDate)}</p>` : ''}${policyHtml(cat.texts.privacy, cat)}</div>` }),
  '/cookie/': cat => ({ title: `Cookieポリシー｜${BRAND}`, desc: `${SHORT}のサイトで使用するCookie等の種類と使い方、設定の変更方法をご案内します。`, h1: 'Cookieポリシー', bc: [TOP, { name: 'Cookieポリシー', url: '/cookie/' }],
    body: `<div class="prose">${policyHtml(cat.texts.cookie, cat)}</div>` }),
  '/terms/': cat => ({ title: `利用規約（買取利用規約）｜${BRAND}`, desc: `${SHORT}の買取サービスをご利用いただく際の規約です。本人確認、査定金額、お支払い、郵送買取、未成年のお客様について定めています。`, h1: '利用規約（買取利用規約）', bc: [TOP, { name: '利用規約', url: '/terms/' }],
    body: `<div class="prose"><p>この規約は、${esc(cat.texts.legal)}（以下「当店」）が運営する${esc(SHORT)}の買取サービスのご利用条件を定めるものです。お申込みの前にご確認ください。</p>
<h2>第1条（本人確認）</h2><p>買取には、顔写真付きの本人確認書類（運転免許証、マイナンバーカードの表面、パスポート、在留カードなど、現住所が確認できるもの）が必要です。郵送買取は、eKYC（スマホでの書類撮影と顔認証）で本人確認を行います。古物営業法に基づき、取引の記録を保存します。</p>
<h2>第2条（査定金額）</h2><p>サイトに表示する買取価格は上限価格です。商品の状態・付属品・色・容量などにより、実際の金額は変わります。店頭での査定金額は査定当日限りです。</p>
<h2>第3条（店頭買取）</h2><p>店頭買取は予約不要です。査定金額にご納得いただいた後、その場で現金をお支払いします。大量の場合は事前にご連絡いただくと査定がスムーズです。</p>
<h2>第4条（郵送買取）</h2><p>郵送買取は、お申し込み日の当日に発送された商品が価格保証の対象です。商品と買取依頼書を同封し、先払い（元払い）でお送りください。送料はお客様のご負担となり、着払いではお受け取りできません。検品後に金額をご連絡し、翌営業日にお振込みします。</p>
<h2>第5条（未成年のお客様）</h2><p>18歳未満のお客様は、保護者の同意書をご提出いただいた場合に限りお取引いただけます。高校生の方は、18歳以上でも保護者の同意が必要です。</p>
<h2>第6条（買取できない場合）</h2><p>盗品の疑いがある場合、本人確認ができない場合、法令に反する場合は、買取をお断りします。</p>
<h2>第7条（個人情報）</h2><p>個人情報は、<a href="/privacy/">プライバシーポリシー</a>に従って取り扱います。</p>
<h2>第8条（規約の変更）</h2><p>当店は、必要に応じて本規約を変更することがあります。変更後の内容は、当サイトに掲載した時点から効力を生じます。</p></div>` }),
  '/kaitori/notes/': cat => ({ title: `買取時のご注意事項｜${BRAND}`, desc: '買取のお申込み前にご確認いただきたい注意事項です。本人確認、価格の有効期間、郵送買取の発送日、返品についてまとめています。', h1: '買取時のご注意事項', bc: [TOP, { name: '買取時のご注意事項', url: '/kaitori/notes/' }],
    body: `<div class="prose"><ul><li>サイトの買取価格は上限価格です。状態・付属品により変動します。</li><li>顔写真付きの本人確認書類が必要です（郵送買取はeKYC）。</li><li>店頭の査定金額は査定当日限りです。</li><li>郵送買取は、お申し込み日の当日に発送された商品が価格保証の対象です。申込日以外の発送は対象外です。</li><li>代金は検品完了の翌営業日にお振込みします。</li><li>18歳未満のお客様は保護者の同意書が必要です。高校生の方は、18歳以上でも保護者の同意が必要です。</li><li>購入した商品は返品を承っていますが、商品によっては返品手数料がかかります。詳しくは店舗へお問い合わせください。</li></ul>
<p>詳しくは<a href="/terms/">利用規約</a>・<a href="/faq/">よくある質問</a>をご覧ください。</p></div>` })
};

/* ---------- keyword landing pages and guides (built from the live prices; no invented numbers) ---------- */
const GUIDE_LINKS = [['iPhoneを売る前にやること', '/kaitori/guide/uru-mae/'], ['スマホ買取はどこがいい？選び方', '/kaitori/guide/dokoga-ii/'], ['下取りと買取の違い', '/kaitori/guide/shitadori/'], ['Androidを売る前にやること', '/kaitori/guide/android-uru-mae/'], ['スマホを高く売るコツ7つ', '/kaitori/guide/takaku-uru/']];
const SELL_LINKS = [['iPhone買取相場・価格ランキング', '/kaitori/soba/'], ['未使用・新品iPhoneの買取', '/kaitori/unused/'], ['壊れたiPhone・ジャンクの買取', '/kaitori/junk/'], ['郵送買取（全国対応）', '/kaitori/mail/'], ['赤ロムの買取', '/kaitori/akarom/'], ['Sell your iPhone (English)', '/kaitori/english/']];
const linkList = (list, here) => `<ul class="cats">${list.filter(([, u]) => u !== here).map(([n, u]) => `<li><a href="${u}">${esc(n)}</a></li>`).join('')}</ul>`;
/* maker pages (people search "Galaxy 買取 新宿", "MacBook Pro 買取 新宿"): one page per maker, all carriers together */
const PHONE_CATS = ['docomo', 'au', 'softbank', 'rakuten', 'simfree', 'mvno'];
const BRANDS = [
  { s: 'galaxy', n: 'Galaxy', kana: 'ギャラクシー', maker: 'Samsung', re: /galaxy/i },
  { s: 'xperia', n: 'Xperia', kana: 'エクスペリア', maker: 'Sony', re: /xperia/i },
  { s: 'aquos', n: 'AQUOS', kana: 'アクオス', maker: 'シャープ', re: /aquos/i },
  { s: 'pixel', n: 'Google Pixel', kana: 'グーグルピクセル', maker: 'Google', re: /pixel/i },
  { s: 'arrows', n: 'arrows', kana: 'アローズ', maker: 'FCNT', re: /arrows/i },
  { s: 'oppo', n: 'OPPO', kana: 'オッポ', maker: 'OPPO', re: /\boppo\b|\breno\s?\d|find\s?x/i },
  { s: 'xiaomi', n: 'Xiaomi・Redmi・POCO', kana: 'シャオミ', maker: 'Xiaomi', re: /xiaomi|redmi|poco/i },
  { s: 'motorola', n: 'motorola', kana: 'モトローラ', maker: 'Motorola', re: /motorola|\bmoto\s?[a-z0-9]/i },
  { s: 'macbook-air', n: 'MacBook Air', kana: 'マックブックエア', maker: 'Apple', re: /macbook\s*air/i, cats: ['macbook'], mac: true },
  { s: 'macbook-pro', n: 'MacBook Pro', kana: 'マックブックプロ', maker: 'Apple', re: /macbook\s*pro/i, cats: ['macbook'], mac: true }
];
const brandModels = (cat, b) => cat.models.filter(m => (b.cats || PHONE_CATS).includes(m.c) && b.re.test(m.n));
const brandOf = m => BRANDS.find(b => (b.cats || PHONE_CATS).includes(m.c) && b.re.test(m.n));
const BRAND_LINKS = BRANDS.map(b => [`${b.n}の買取価格`, `/kaitori/brand/${b.s}/`]);
/* iPhone series pages (people search "iPhone17 買取", "iPhone16 買取価格"): every model of one generation on one page */
const IPHONE_SERIES = [
  { s: 'iphone18', n: 'iPhone18', kana: 'アイフォン18', se: ['iPhone 18'] },
  { s: 'iphone17', n: 'iPhone17', kana: 'アイフォン17', se: ['iPhone 17', 'iPhone Air', 'iPhone 17e'] },
  { s: 'iphone16', n: 'iPhone16', kana: 'アイフォン16', se: ['iPhone 16', 'iPhone 16e'] },
  { s: 'iphone15', n: 'iPhone15', kana: 'アイフォン15', se: ['iPhone 15'] },
  { s: 'iphone14', n: 'iPhone14', kana: 'アイフォン14', se: ['iPhone 14'] },
  { s: 'iphone13', n: 'iPhone13', kana: 'アイフォン13', se: ['iPhone 13'] },
  { s: 'iphone12', n: 'iPhone12', kana: 'アイフォン12', se: ['iPhone 12'] },
  { s: 'iphone11', n: 'iPhone11', kana: 'アイフォン11', se: ['iPhone 11'] },
  { s: 'iphone-se', n: 'iPhone SE', kana: 'アイフォンSE', se: ['iPhone SE', 'iPhone SE2'] }
];
const seriesOf = m => m.c === 'iphone' ? IPHONE_SERIES.find(x => x.se.includes(m.se)) : null;
const SERIES_LINKS = IPHONE_SERIES.map(x => [`${x.n}の買取価格`, `/kaitori/${x.s}/`]);
const TOP_MODELS = [['iPhone Airの買取価格', '/kaitori/iphone/iphone-air/'], ['iPhone 17 Pro Maxの買取価格', '/kaitori/iphone/iphone-17-pro-max/'], ['iPhone 16 Proの買取価格', '/kaitori/iphone/iphone-16-pro/'], ['iPhone 15の買取価格', '/kaitori/iphone/iphone-15/']];
const moreLinks = here => `<h2>よく検索されるiPhone</h2>${linkList(TOP_MODELS, here)}<h2>iPhoneシリーズから探す</h2>${linkList(SERIES_LINKS, here)}<h2>メーカー・機種から探す</h2>${linkList(BRAND_LINKS, here)}<h2>売り方・状態から探す</h2>${linkList(SELL_LINKS, here)}<h2>売る前に読むガイド</h2>${linkList(GUIDE_LINKS, here)}`;
const faqBlock = list => list.map(f => `<h3>${esc(f.q)}</h3><p>${esc(f.a)}</p>`).join('');
const ranked = (cat, px, cats, pick) => cat.models.filter(m => cats.includes(m.c)).map(m => { const rows = modelRows(m, px); return { m, rows, v: pick(rows) }; }).filter(x => x.v > 0).sort((a, b) => b.v - a.v);
const rankTable = (list, cols) => `<div class="tw"><table><thead><tr><th>順位</th><th>機種</th>${cols.map(c => `<th>${c[0]}</th>`).join('')}</tr></thead><tbody>${list.map((x, i) => `<tr><td>${i + 1}</td><td><a href="/kaitori/${x.m.c}/${x.m.s}/">${esc(x.m.n)}</a></td>${cols.map(c => { const v = c[1](x.rows); return `<td class="p${c[2] ? ' u' : ''}">${v ? yen(v) : '—'}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>`;
const maxNew = rows => Math.max(0, ...rows.map(r => r.new || 0)), maxUsed = rows => Math.max(0, ...rows.map(r => r.used || 0));
const SELL_PAGES = {
  // English page for people living in Japan who search "kaitori" or "sell iphone tokyo"
  '/kaitori/english/': async (cat, px) => {
    const ip = ranked(cat, px, ['iphone'], maxNew).slice(0, 20), off = closed(cat), t = cat.texts;
    const days = off ? [...new Set([cat.closure.from, cat.closure.to])].map(d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' })).join(' to ') : '';
    const EN = { ikebukuro: ['Ikebukuro', 'Ikebukuro Station (West Exit)', 'Room 503, Hidaka Bldg., 1-10-2 Nishi-Ikebukuro, Toshima-ku, Tokyo'], 'shinjuku-1': ['Shinjuku No. 1', 'Shin-Okubo Station', '1F Okadaya Bldg., 2-20-2 Hyakunincho, Shinjuku-ku, Tokyo'], 'shin-okubo': ['Shin-Okubo', 'Shin-Okubo Station', '1F Dai-2 Okadaya Bldg., 2-20-1 Hyakunincho, Shinjuku-ku, Tokyo'], tsurumi: ['Tsurumi (Yokohama)', 'Tsurumi Station', 'Room 208, GS Plaza Tsurumi, 1-2-4 Tsurumi-chuo, Tsurumi-ku, Yokohama'] };
    const faq = [
      { q: 'What does "kaitori" mean?', a: 'Kaitori (買取) means a shop buys a new or used item from you. We buy iPhones, Android phones, iPads, MacBooks and game consoles.' },
      { q: 'What do I need to bring?', a: 'Your device and a photo ID. No reservation is needed. Before you come, turn off "Find My" and sign out of your Apple or Google account.' },
      { q: 'How am I paid?', a: 'In the shop we pay in cash on the spot after checking the device. For mail-in sales we pay by bank transfer.' },
      { q: 'Can I sell a cracked or broken phone?', a: 'Yes, we check broken phones too. The price depends on the condition.' },
      { q: 'Can I sell a phone I am still paying for?', a: 'We check phones with unfinished payments (△) and restricted phones (×) too. The price can be different from an unrestricted phone (◯).' }];
    return { lang: 'en', title: 'Sell Your iPhone in Tokyo | Kaitori Prices Today | Kaitori Nihon', desc: 'Sell your iPhone, Android phone, iPad or game console in Tokyo and Yokohama. Prices updated daily, cash in store, no reservation. Mail-in from anywhere in Japan.',
      h1: 'Sell your iPhone in Tokyo: today’s kaitori prices', bc: [{ name: 'Home', url: '/?lang=en' }, { name: 'Sell your phone', url: '/kaitori/english/' }], ld: [faqLd(faq)], apply: '/?lang=en',
      body: `<p class="lead">Kaitori Nihon (買取日本, Royal Japan) buys new and used phones at four shops in Ikebukuro, Shinjuku, Shin-Okubo and Tsurumi, and by mail from anywhere in Japan.</p>${off ? `<p><b>All shops and our office are closed ${days}.</b></p>` : ''}
<p><a class="cta" href="/?lang=en">Check your price in English</a></p>
<h2>iPhone buying prices today</h2><p class="note">Highest prices as of ${px.at.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'Asia/Tokyo' })} (Japan time). The final price depends on storage, condition and accessories.</p><div class="tw"><table><thead><tr><th>Model</th><th>New / unused, up to</th><th>Used, up to</th></tr></thead><tbody>${ip.map(x => { const u = maxUsed(x.rows); return `<tr><td><a href="/kaitori/${x.m.c}/${x.m.s}/">${esc(x.m.n)}</a></td><td class="p">${yen(maxNew(x.rows))}</td><td class="p u">${u ? yen(u) : '—'}</td></tr>`; }).join('')}</tbody></table></div>
<h2>How to sell in a shop</h2><ol class="steps"><li><b>Check the price</b> in the table above or on our website.</li><li><b>Bring your device and a photo ID.</b> No reservation is needed.</li><li><b>Get cash.</b> We check the device, and if you agree with the price we pay you on the spot.</li></ol>
<h2>How to sell by mail</h2><p>Apply on our website and send your device by a tracked service such as Yamato or Sagawa. You pay the shipping when you send it (元払い, motobarai). We cannot accept parcels sent with shipping to be paid on delivery (着払い, chakubarai). We check it, tell you the final price, and pay by bank transfer if you accept.</p>
<h2>Our shops</h2><p>Open ${esc(t.openFrom)}–${esc(t.openTo)}, ${off ? `every day except ${days}` : 'every day'}.</p><div class="cols">${cat.stores.map(s => { const e = EN[s.slug]; return e ? `<div class="box"><b><a href="/shops/${s.slug}/">${e[0]}</a></b>${e[2]}<br>TEL <a href="${telHref(s.tel)}">${esc(s.tel)}</a>${s.station ? `<br>About ${s.station.walk} minutes on foot from ${e[1]}` : ''}</div>` : ''; }).join('')}</div>
<h2>Questions</h2>${faqBlock(faq)}<p><a class="cta" href="/?lang=en">Check your price in English</a></p>` };
  },
  '/kaitori/soba/': async (cat, px) => {
    const ip = ranked(cat, px, ['iphone'], maxNew).slice(0, 30), and = ranked(cat, px, ['simfree', 'docomo', 'au', 'softbank', 'rakuten', 'mvno'], rows => Math.max(maxNew(rows), maxUsed(rows))).filter(x => !/iphone/i.test(x.m.n)).slice(0, 15);
    const faq = [
      { q: 'iPhoneの買取相場はどうやって決まりますか？', a: '新品・中古の市場価格、在庫状況、モデルの新しさ、容量によって毎日変わります。当店では東京の相場をもとに価格を自動更新しています。' },
      { q: '一番高く売れるiPhoneは？', a: `${ja(px.at)}時点では${ip[0] ? ip[0].m.n + '（新品・未使用 上限' + yen(maxNew(ip[0].rows)) + '）' : '最新モデル'}が最も高い買取価格です。` },
      { q: '相場が下がる前に売るべきタイミングは？', a: '一般的に新モデルの発表・発売前後に旧モデルの相場は下がりやすくなります。使わなくなったら早めに売るのがおすすめです。' }];
    return { title: `iPhone買取相場・買取価格ランキング【${md(px.at)}更新】｜${BRAND}`, desc: `iPhoneの買取相場を毎日更新。${ip[0] ? ip[0].m.n + 'は最大' + yen(maxNew(ip[0].rows)) + '。' : ''}機種別の新品・中古の上限価格ランキング上位30。池袋・新宿・鶴見の店頭は現金即払い、郵送は全国対応。`,
      h1: 'iPhone買取相場・買取価格ランキング', bc: [TOP, { name: '買取価格一覧', url: '/kaitori/' }, { name: 'iPhone買取相場', url: '/kaitori/soba/' }], ld: [faqLd(faq)],
      body: `<p class="lead">${ja(px.at)} ${jaTime(px.at)}時点（日本時間）のiPhone買取相場です。新品・未使用と中古の上限価格を高い順に並べています。価格は2時間ごとに自動更新されます。</p>
<h2>iPhone買取価格ランキング 上位30機種</h2>${rankTable(ip, [['新品・未使用 上限', maxNew], ['中古 上限', maxUsed, 1]])}<p class="note">※上限価格。状態・付属品・容量により変動します。容量別の価格は機種名からご覧ください。</p>
${and.length ? `<h2>Android・SIMフリースマホの買取相場</h2>${rankTable(and, [['新品・未使用 上限', maxNew], ['中古 上限', maxUsed, 1]])}` : ''}
<h2>iPhone買取相場についてよくある質問</h2>${faqBlock(faq)}<p><a class="cta" href="/?apply=1">無料で査定する</a></p>${moreLinks('/kaitori/soba/')}${shopCols(cat)}` };
  },
  '/kaitori/unused/': async (cat, px) => {
    const ip = ranked(cat, px, ['iphone'], maxNew).slice(0, 40);
    const faq = [
      { q: '未開封・未使用のiPhoneはいくらで売れますか？', a: `機種と容量によります。${ja(px.at)}時点では${ip[0] ? ip[0].m.n + 'の新品・未使用が最大' + yen(maxNew(ip[0].rows)) : '最新モデルが最も高額'}です。下の一覧で機種ごとの上限価格をご確認ください。` },
      { q: '開封済みでも未使用として売れますか？', a: '開封済みで使用していない商品は「開封未使用」として査定します。機種によっては開封未使用の価格を掲載しています。' },
      { q: '未使用品を売るときに必要なものは？', a: '商品（箱・付属品を含む）と、顔写真付きの本人確認書類をお持ちください。郵送の場合はeKYCで本人確認を行います。' }];
    return { title: `未使用・新品iPhone買取｜未開封の買取価格【${md(px.at)}更新】｜${BRAND}`, desc: `未使用・未開封・新品のiPhoneを高価買取。${ip[0] ? ip[0].m.n + 'は最大' + yen(maxNew(ip[0].rows)) + '。' : ''}機種別の新品・未使用の上限価格を毎日更新。店頭は現金即払い、郵送は全国対応。`,
      h1: '未使用・新品iPhoneの買取', bc: [TOP, { name: '買取価格一覧', url: '/kaitori/' }, { name: '未使用・新品iPhone買取', url: '/kaitori/unused/' }], ld: [faqLd(faq)],
      body: `<p class="lead">未開封・未使用のiPhoneは、中古よりも高く買い取ります。${ja(px.at)} ${jaTime(px.at)}時点（日本時間）の新品・未使用の上限価格です。</p>
<h2>未使用・新品iPhoneの買取価格 上位40機種</h2>${rankTable(ip, [['新品・未使用 上限', maxNew]])}<p class="note">※上限価格。箱・付属品の有無や容量により変動します。</p>
<h2>未使用iPhoneの買取についてよくある質問</h2>${faqBlock(faq)}<p><a class="cta" href="/?apply=1">無料で査定する</a></p>${moreLinks('/kaitori/unused/')}${shopCols(cat)}` };
  },
  '/kaitori/junk/': async (cat, px) => {
    const ip = ranked(cat, px, ['iphone'], maxUsed).slice(0, 20);
    const faq = [
      { q: '画面が割れたiPhoneでも買取できますか？', a: 'はい。画面割れ・背面割れのiPhoneも査定します。状態により減額となりますが、お値段をおつけできる場合が多くあります。まずはお気軽にご相談ください。' },
      { q: '電源が入らない・水没したスマホも売れますか？', a: '故障・ジャンク品としてお見積りします。部品として価値がある場合もあるため、処分する前にご相談ください。' },
      { q: 'ジャンク品の査定に必要なものは？', a: '商品と、顔写真付きの本人確認書類が必要です。アクティベーションロック（iPhoneを探す）は必ず解除してください。解除できない場合は買取できません。' },
      { q: 'ネットワーク利用制限が「×」（赤ロム）のスマホは？', a: `赤ロムのスマホも買取しています。<a href="/kaitori/akarom/">赤ロムの買取価格</a>をご覧ください。` }];
    faq.splice(2, 0,
      { q: '修理してから売ったほうが高く売れますか？', a: '修理代が買取価格の上がり幅より高くなることがあります。修理に出す前に、壊れたままの状態で一度査定をご利用ください。' },
      { q: '画面が映らず初期化できないiPhoneは売れますか？', a: 'ご相談ください。別のスマホやパソコンのブラウザーからiCloudにサインインし、「探す」からそのiPhoneを消去してアカウントから削除すると、ロックを解除できる場合があります。' },
      { q: '壊れたiPhoneは郵送でも買取できますか？', a: 'はい、郵送買取は全国対応です。ただし、バッテリーが膨らんでいる端末は発火の危険があるため、送らずに必ず先にお電話でご相談ください。' });
    return { title: `壊れたiPhone買取｜画面割れ・水没・ジャンクも査定｜${BRAND}`, desc: '壊れたiPhoneの買取査定。画面割れ・背面割れ・電源が入らない・水没も、修理せずそのままご相談ください。池袋・新宿・新大久保・鶴見の店頭は現金即払い、郵送は全国対応。',
      h1: '壊れたiPhoneの買取｜画面割れ・故障・ジャンク品', bc: [TOP, { name: '買取価格一覧', url: '/kaitori/' }, { name: '壊れたiPhone買取', url: '/kaitori/junk/' }], ld: [faqLd(faq.map(f => ({ q: f.q, a: f.a.replace(/<[^>]+>/g, '') })))],
      body: `<p class="lead">画面割れ・背面割れ、電源が入らない、バッテリーが膨張した、水没したなど、壊れたiPhone・スマホも査定します。修理やクリーニングは不要です。故障の内容により個別にお見積りします。</p><p><a class="cta" href="/?apply=1">壊れたiPhoneを無料で査定する</a></p>
<h2>査定できる故障の例</h2><ul class="cats"><li>画面割れ・液晶不良</li><li>背面ガラス割れ</li><li>電源が入らない</li><li>水没・充電できない</li><li>カメラ・Face ID不良</li><li>バッテリー劣化・膨張</li></ul>
<h2>故障の内容別に、査定で確認すること</h2><div class="tw"><table><thead><tr><th>故障の内容</th><th>確認すること</th></tr></thead><tbody><tr><td>画面割れ</td><td>表示とタッチ操作ができるか、割れがガラスだけか液晶まであるか</td></tr><tr><td>背面割れ</td><td>カメラのレンズ、フレームのゆがみ、ワイヤレス充電</td></tr><tr><td>電源が入らない</td><td>充電の反応、水没の跡、製造番号（IMEI）</td></tr><tr><td>水没</td><td>電源、カメラのくもり、スピーカー・マイクの動作</td></tr><tr><td>Face ID・カメラ・ボタンの不良</td><td>どの機能が使えないか、ほかの機能が正常か</td></tr></tbody></table></div>
<h2>お見積りがスムーズになる4つの情報</h2><ol class="steps"><li><b>機種名と容量</b>　例：iPhone 14 Pro 256GB</li><li><b>故障の内容</b>　いつから、どの部分がどうなっているか</li><li><b>写真</b>　表・裏・割れている部分</li><li><b>ネットワーク利用制限の判定</b>　「×」の場合は<a href="/kaitori/akarom/">赤ロム買取</a>をご覧ください。</li></ol>
<h2>故障・ジャンク品を売るときの注意</h2><ol class="steps"><li><b>アクティベーションロックを解除</b>　「iPhoneを探す」がオンのままだと買取できません。</li><li><b>データは消去できる範囲で消去</b>　画面が見えない場合は店頭でご相談ください。</li><li><b>本人確認書類を用意</b>　顔写真付きの書類が必要です。</li></ol>
<h2>参考：iPhoneの中古買取 上限価格</h2><p>故障品はこの価格から状態に応じて減額となります。正常に動く中古品の上限価格の目安としてご覧ください。</p>${rankTable(ip, [['中古 上限（正常品）', maxUsed, 1]])}
<h2>壊れたiPhoneの買取についてよくある質問</h2>${faq.map(f => `<h3>${esc(f.q)}</h3><p>${f.a.includes('<a ') ? f.a : esc(f.a)}</p>`).join('')}<p><a class="cta" href="/?apply=1">無料で査定する（故障・ジャンクを選択）</a></p>${moreLinks('/kaitori/junk/')}${shopCols(cat)}` };
  },
  '/kaitori/mail/': async cat => {
    const steps = METHODS[1][2];
    const faq = cat.faq.filter(f => /郵送|送料|振り込|送れば/.test(f.q));
    return { title: `郵送買取（宅配買取）｜iPhone・スマホを全国から買取｜${BRAND}`, desc: 'iPhone・スマホ・ゲーム機の郵送買取（宅配買取）。全国どこからでも送れます（送料は先払い）。お申し込み日に発送すれば価格保証、検品完了の翌営業日にお振込み。梱包方法もご案内します。',
      h1: '郵送買取（全国対応）', bc: [TOP, { name: '買取の流れ', url: '/kaitori/flow/' }, { name: '郵送買取', url: '/kaitori/mail/' }], ld: faq.length ? [faqLd(faq)] : [],
      body: `<p class="lead">お近くに店舗がなくても、郵送で全国から買取できます。検品完了の翌営業日にお振込みします。送料はお客様のご負担です。先払い（元払い）でお送りください。着払いではお受け取りできません。</p>
<h2>郵送買取の流れ</h2><ol class="steps">${steps.map(x => `<li><b>${esc(x[0])}</b>　${esc(x[1])}</li>`).join('')}</ol><p class="note">${esc(METHODS[1][3])}</p>
<h2>iPhone・スマホの梱包方法</h2><ol class="steps"><li><b>初期化とロック解除</b>　「iPhoneを探す」をオフにして初期化します（<a href="/kaitori/guide/uru-mae/">手順はこちら</a>）。</li><li><b>SIMカードを抜く</b>　SIMカード・SDカードは取り外してください。</li><li><b>緩衝材で包む</b>　本体をプチプチなどで包み、箱の中で動かないようにします。</li><li><b>買取依頼書を同封</b>　依頼書を入れて封をし、先払い（元払い）で発送します。</li></ol>
${faq.length ? `<h2>郵送買取についてよくある質問</h2>${faqBlock(faq)}` : ''}<p><a class="cta" href="/?apply=1">郵送買取を申し込む</a></p>${moreLinks('/kaitori/mail/')}` };
  },
  '/kaitori/guide/': async cat => ({ title: `スマホを売る前に読むガイド｜${BRAND}`, desc: 'iPhone・Androidを売る前にやること、買取店の選び方、下取りと買取の違いなど、スマホを高く安全に売るためのガイドです。', h1: 'スマホ買取ガイド',
    bc: [TOP, { name: 'ガイド', url: '/kaitori/guide/' }], body: `<p class="lead">スマホを高く、安全に売るための基本をまとめました。</p>${linkList(GUIDE_LINKS, '')}<h2>売り方・状態から探す</h2>${linkList(SELL_LINKS, '')}` }),
  '/kaitori/guide/uru-mae/': async cat => {
    const steps = [['バックアップを取る', '設定 → 自分の名前 → iCloud → iCloudバックアップ、またはパソコンでバックアップします。'], ['LINEなどアプリの引き継ぎ', 'LINEはトーク履歴のバックアップと引き継ぎ設定を先に行います。'], ['Apple Watchのペアリング解除', 'Apple Watchを使っている場合は、先にペアリングを解除します。'], ['「iPhoneを探す」をオフにする', '設定 → 自分の名前 → 探す → iPhoneを探す をオフ。Apple IDのパスワードが必要です。これがオンのままだと買取できません（アクティベーションロック）。'], ['Apple IDからサインアウト', '設定 → 自分の名前 → 一番下の「サインアウト」。'], ['iPhoneを初期化する', '設定 → 一般 → 転送またはiPhoneをリセット → すべてのコンテンツと設定を消去。'], ['SIMカード・eSIMの扱い', 'SIMカードは抜いておきます。eSIMは初期化時に削除するか、事前に通信会社で手続きします。'], ['ネットワーク利用制限を確認', 'キャリアの分割払いが残っていると「△」になる場合があります。赤ロム（×）でも買取できます。']];
    const faq = [{ q: '初期化しないで売っても大丈夫ですか？', a: '店頭では、スタッフと一緒に初期化することもできます。ただし「iPhoneを探す」の解除にはApple IDのパスワードが必要なので、必ず確認してからお越しください。' }, { q: '分割払いが残っていても売れますか？', a: 'はい、売れます。ネットワーク利用制限が「△」の場合は買取価格が変わることがあります。' }, { q: '箱や付属品がなくても売れますか？', a: '本体のみでも買取できます。箱・付属品がそろっていると査定がプラスになる場合があります。' }];
    return { title: `iPhoneを売る前にやること8つ｜初期化・iPhoneを探すの解除・SIM｜${BRAND}`, desc: 'iPhoneを売る前・下取りに出す前にやることを8ステップで解説。バックアップ、LINEの引き継ぎ、「iPhoneを探す」のオフ、Apple IDのサインアウト、初期化のやり方、SIMカードの扱いまで。',
      h1: 'iPhoneを売る前にやること8つ（初期化のやり方）', bc: [TOP, { name: 'ガイド', url: '/kaitori/guide/' }, { name: 'iPhoneを売る前にやること', url: '/kaitori/guide/uru-mae/' }], ld: [faqLd(faq), { '@context': 'https://schema.org', '@type': 'HowTo', name: 'iPhoneを売る前にやること', step: steps.map((x, i) => ({ '@type': 'HowToStep', position: i + 1, name: x[0], text: x[1] })) }],
      body: `<p class="lead">iPhoneを買取に出す前・下取りに出す前に、この順番で準備すれば安心です。特に「iPhoneを探す」のオフは必須です。</p><ol class="steps">${steps.map(x => `<li><b>${esc(x[0])}</b><br>${esc(x[1])}</li>`).join('')}</ol>
<h2>よくある質問</h2>${faqBlock(faq)}<p><a class="cta" href="/kaitori/iphone/">iPhoneの買取価格を見る</a></p>${moreLinks('/kaitori/guide/uru-mae/')}` };
  },
  '/kaitori/guide/android-uru-mae/': async cat => {
    const steps = [['データのバックアップ', 'Googleアカウントへのバックアップ、写真はGoogleフォトなどに保存します。'], ['LINEなどアプリの引き継ぎ', 'トーク履歴のバックアップと引き継ぎを先に行います。'], ['Googleアカウントを削除', '設定 → パスワードとアカウント → Googleアカウントを削除。残したまま初期化すると「Googleアカウントの確認（FRP）」でロックがかかります。'], ['Galaxyはサムスンアカウントも削除', 'Galaxyはサムスンアカウントも削除しておきます。'], ['初期化（工場出荷状態に戻す）', '設定 → システム → リセット → すべてのデータを消去（機種により名称が異なります）。'], ['SIMカード・SDカードを抜く', 'SIMカードとmicroSDカードを取り外します。']];
    return { title: `Android・Galaxy・Pixel・Xperiaを売る前にやること｜初期化とGoogleアカウント削除｜${BRAND}`, desc: 'Androidスマホ（Galaxy・Pixel・Xperia・AQUOSなど）を売る前にやることを解説。バックアップ、Googleアカウントの削除、初期化、SIMカードの取り外しまで。',
      h1: 'Androidスマホを売る前にやること', bc: [TOP, { name: 'ガイド', url: '/kaitori/guide/' }, { name: 'Androidを売る前にやること', url: '/kaitori/guide/android-uru-mae/' }],
      ld: [{ '@context': 'https://schema.org', '@type': 'HowTo', name: 'Androidスマホを売る前にやること', step: steps.map((x, i) => ({ '@type': 'HowToStep', position: i + 1, name: x[0], text: x[1] })) }],
      body: `<p class="lead">Galaxy・Pixel・Xperia・AQUOSなどのAndroidスマホは、Googleアカウントを削除してから初期化するのがポイントです。</p><ol class="steps">${steps.map(x => `<li><b>${esc(x[0])}</b><br>${esc(x[1])}</li>`).join('')}</ol>
<p><a class="cta" href="/kaitori/simfree/">Android・SIMフリーの買取価格を見る</a></p>${moreLinks('/kaitori/guide/android-uru-mae/')}` };
  },
  '/kaitori/guide/takaku-uru/': async cat => {
    const tips = [
      ['付属品・箱をそろえる', '箱・ケーブル・説明書などの付属品が欠けていると減額になることがあります。売る前に探して、一緒にお持ちください。'],
      ['傷・汚れを落としてきれいにする', '画面や本体の皮脂・ほこりを柔らかい布で拭き取ります。保護フィルムやケースは、査定のときに外して状態を確認します。'],
      ['使わなくなったら早めに売る', '中古スマホの相場は日々変わり、新しい機種が出ると前の機種の価格は下がりやすくなります。使わないスマホは早めに売るのがおすすめです。'],
      ['買取価格を比べる', '機種・容量・キャリア別の価格を公開している店なら、事前に比べられます。当店の価格は買取価格一覧で毎日更新しています。'],
      ['ネットワーク利用制限を確認する', '分割支払い中（判定△）の端末は、支払い済み（判定◯）より価格が下がる場合があります。判定は各キャリアのサイトでIMEIを入力して確認できます。'],
      ['「探す」をオフにして初期化する', 'iPhoneの「探す」やAndroidのGoogleアカウントが残っていると、買取できない場合があります。手順は売る前のガイドをご覧ください。'],
      ['本人確認書類を用意する', '古物営業法により、買取には顔写真付きの本人確認書類が必要です。忘れると買取できません。']
    ];
    const faq = [
      { q: '画面が割れていても売れますか？', a: '画面割れ・電源が入らないなどの故障品も査定します。状態に応じて個別にお見積りします。' },
      { q: '箱がなくても売れますか？', a: '箱や付属品がなくても買取できます。ただし欠品により減額となる場合があります。' },
      { q: '査定だけでも大丈夫ですか？', a: 'はい。店頭は予約不要で、査定金額にご納得いただいた場合のみ買取します。' }
    ];
    return { title: `スマホ・iPhoneを高く売るコツ7つ｜買取前にやること｜${BRAND}`, desc: 'iPhone・Androidスマホを少しでも高く売るための7つのコツ。付属品、クリーニング、売るタイミング、価格の比べ方、ネットワーク利用制限、初期化、本人確認書類まで解説します。',
      h1: 'スマホ・iPhoneを高く売るコツ7つ', bc: [TOP, { name: 'ガイド', url: '/kaitori/guide/' }, { name: 'スマホを高く売るコツ', url: '/kaitori/guide/takaku-uru/' }], ld: [faqLd(faq)],
      body: `<p class="lead">スマホを売るときに、ちょっとした準備で査定額が変わることがあります。売る前にこの7つを確認しましょう。</p><ol class="steps">${tips.map(x => `<li><b>${esc(x[0])}</b><br>${esc(x[1])}</li>`).join('')}</ol>
<p>価格を比べるときは<a href="/kaitori/">買取価格一覧</a>、初期化の手順は<a href="/kaitori/guide/uru-mae/">iPhoneを売る前にやること</a>・<a href="/kaitori/guide/android-uru-mae/">Androidを売る前にやること</a>をご覧ください。</p>
<h2>よくある質問</h2>${faqBlock(faq)}<p><a class="cta" href="/?apply=1">無料で査定する</a></p>${moreLinks('/kaitori/guide/takaku-uru/')}${shopCols(cat)}` };
  },
  '/kaitori/guide/dokoga-ii/': async cat => ({ title: `スマホ・iPhone買取はどこがいい？高く売る店の選び方5つ｜${BRAND}`, desc: 'iPhone・スマホを売るならどこがいい？買取店・郵送買取・キャリア下取り・フリマアプリの違いと、高く売るための買取店の選び方を5つのポイントで解説します。', h1: 'スマホ・iPhone買取はどこがいい？選び方',
    bc: [TOP, { name: 'ガイド', url: '/kaitori/guide/' }, { name: 'スマホ買取はどこがいい？', url: '/kaitori/guide/dokoga-ii/' }],
    body: `<p class="lead">スマホを売る方法は大きく4つあります。手間・スピード・金額のバランスで選びましょう。</p>
<div class="tw"><table><thead><tr><th>売り方</th><th>現金化まで</th><th>手間</th><th>特徴</th></tr></thead><tbody><tr><td>買取店（店頭）</td><td>即日</td><td>少ない</td><td>その場で現金。査定額を見てから決められる</td></tr><tr><td>郵送買取</td><td>数日</td><td>少ない</td><td>全国から送るだけ。店に行けない人向け</td></tr><tr><td>キャリアの下取り</td><td>機種変更時</td><td>少ない</td><td>ポイントや割引で還元されることが多い</td></tr><tr><td>フリマアプリ</td><td>売れるまで</td><td>多い</td><td>出品・発送・やり取りが必要</td></tr></tbody></table></div>
<h2>買取店を選ぶ5つのポイント</h2><ol class="steps"><li><b>買取価格を公開している</b>　機種別・容量別の価格がサイトに載っている店は比較しやすく安心です。</li><li><b>価格を毎日更新している</b>　相場は日々変わります。更新日が新しいかを確認しましょう。</li><li><b>古物商許可番号を表示している</b>　中古品の買取には古物商許可が必要です。</li><li><b>すぐに現金化できる</b>　店頭で即日現金払いか、振込までの日数を確認しましょう。</li><li><b>故障品・赤ロムにも対応</b>　壊れたスマホも査定してくれる店なら、まとめて売れます。</li></ol>
<p>${esc(SHORT)}は、機種別の買取価格を毎日公開し（<a href="/kaitori/">買取価格一覧</a>）、池袋・新宿・新大久保・鶴見の店頭で現金即払い、郵送は全国対応しています。古物商許可 ${esc(cat.texts.license)}。</p>
<p><a class="cta" href="/?apply=1">無料で査定する</a></p>${moreLinks('/kaitori/guide/dokoga-ii/')}${shopCols(cat)}` }),
  '/kaitori/guide/shitadori/': async cat => ({ title: `iPhoneの下取りと買取の違い｜どっちが得？｜${BRAND}`, desc: 'iPhoneはキャリア・Appleの下取りと買取店の買取、どっちが得？還元方法・金額・手間の違いと、損しない選び方をわかりやすく解説します。', h1: 'iPhoneの下取りと買取、どっちが得？',
    bc: [TOP, { name: 'ガイド', url: '/kaitori/guide/' }, { name: '下取りと買取の違い', url: '/kaitori/guide/shitadori/' }],
    body: `<p class="lead">「下取り」は機種変更と同時に古い端末を引き取ってもらう方法、「買取」は端末だけを売って現金を受け取る方法です。</p>
<div class="tw"><table><thead><tr><th></th><th>下取り（キャリア・Apple）</th><th>買取（買取店）</th></tr></thead><tbody><tr><th>受け取り方</th><td>ポイント・割引が中心</td><td>現金（店頭は即日）</td></tr><tr><th>タイミング</th><td>機種変更のときだけ</td><td>いつでも</td></tr><tr><th>故障品</th><td>対象外や減額が多い</td><td>状態により査定</td></tr><tr><th>手間</th><td>機種変更と同時で楽</td><td>店頭・郵送で手続き</td></tr></tbody></table></div>
<h2>損しない選び方</h2><p>下取りの金額と、買取店の買取価格を比べてから決めるのがおすすめです。当店の価格は<a href="/kaitori/iphone/">iPhone買取価格一覧</a>で毎日公開しています。売る前の準備は<a href="/kaitori/guide/uru-mae/">iPhoneを売る前にやること</a>をご覧ください。</p>
<p><a class="cta" href="/?apply=1">無料で査定する</a></p>${moreLinks('/kaitori/guide/shitadori/')}` })
};
async function sellPage(env, path) {
  const cat = await catalog(env), px = await prices(cat), o = await SELL_PAGES[path](cat, px);
  return frame(cat, { ...o, canon: path, ttl: 1800 });
}

/* ---------- shops ---------- */
const hoursSpec = cat => [{ '@type': 'OpeningHoursSpecification', dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'], opens: cat.texts.openFrom, closes: cat.texts.openTo },
  ...(cat.closure ? [{ '@type': 'OpeningHoursSpecification', validFrom: cat.closure.from, validThrough: cat.closure.to, opens: '00:00', closes: '00:00' }] : [])];
async function shopsIndex(env) {
  const cat = await catalog(env);
  return frame(cat, { title: `店舗一覧｜池袋・新宿・新大久保・鶴見のスマホ買取｜${BRAND}`, desc: `${BRAND}の4店舗（池袋店・新宿1号店・新大久保店・鶴見店）の住所・電話番号・営業時間・最寄り駅からの行き方。店頭買取は現金即払い、予約不要です。`, canon: '/shops/', h1: '店舗一覧',
    bc: [TOP, { name: '店舗一覧', url: '/shops/' }], body: `<p class="lead">店頭買取は予約不要・現金即払いです。営業時間は${esc(cat.texts.openFrom)}〜${esc(cat.texts.openTo)}（年中無休）です。</p><div class="cols">${cat.stores.map(s => `<div class="box"><b><a href="/shops/${s.slug}/">${esc(s.name)}</a></b>${esc(s.addr)}<br>TEL <a href="${telHref(s.tel)}">${esc(s.tel)}</a>${s.station ? `<br>${esc(s.station.name)}から徒歩約${s.station.walk}分` : ''}</div>`).join('')}</div>` });
}
const AREA = {   // extra local words people search for (from Google suggestions), per shop
  ikebukuro: { words: '池袋駅西口・西池袋エリア', near: '池袋', also: ['池袋 iPhone買取', '池袋西口 スマホ買取', '池袋 中古スマホ'],
    title: '池袋のiPhone・スマホ買取｜毎日価格更新・現金即払い', h1: '池袋のiPhone買取・スマホ買取', brands: true, brandTables: ['galaxy', 'xperia', 'pixel'],
    route: '<ol class="steps"><li><b>池袋駅西口から</b>　徒歩約4分です。</li><li><b>大塚駅・目白駅から</b>　JR山手線で1駅、池袋駅で降ります。</li><li><b>新宿駅から</b>　JR山手線・埼京線・湘南新宿ラインで池袋駅へお越しください。</li></ol><p>西池袋1-10-2 日高ビルの503号室です。</p>',
    faq: [{ q: '池袋でGalaxyやXperia、Pixelも売れますか？', a: 'はい。docomo版・au版・SoftBank版・SIMフリー版を査定します。機種別の上限価格は、このページと各メーカーの買取価格一覧で毎日公開しています。' },
      { q: '池袋でスマホを売るときに必要なものは？', a: 'お売りいただく商品と、顔写真付きの本人確認書類をお持ちください。予約は不要です。' },
      { q: '分割払い中や赤ロムのスマホも売れますか？', a: '分割支払い中（△）の端末も、利用制限（×）の赤ロムも査定します。価格は「◯」の端末と異なる場合があります。' },
      { q: '池袋の店舗に行けないときは？', a: '郵送買取をご利用ください。送料は先払い（お客様負担）です。' }] },
  'shinjuku-1': { words: '新宿区百人町（新大久保駅・大久保駅エリア）', near: '新宿・大久保', also: ['新宿 iPhone買取', '大久保 iPhone買取', '新宿 スマホ買取'],
    title: '新宿のiPhone・Galaxy・Xperia買取｜スマホ買取・現金即払い｜新宿1号店', h1: '新宿のiPhone・Galaxy・Xperia買取｜スマホ買取', brandTables: ['galaxy', 'xperia'],
    route: '<ol class="steps"><li><b>新宿駅から</b>　JR山手線（池袋・上野方面）で1駅、新大久保駅で降ります。</li><li><b>新大久保駅から</b>　徒歩約4分です。</li><li><b>大久保駅（JR総武線）</b>からもお越しいただけます。</li></ol><p>店舗は新宿区百人町にあり、新宿駅の駅前ではありません。初めての方は地図をご確認ください。</p>',
    faq: [{ q: '新宿でGalaxyやXperiaも売れますか？', a: 'はい。docomo版・au版・SoftBank版・SIMフリー版のGalaxyとXperiaを査定します。機種別の上限価格は、このページと各メーカーの買取価格一覧で毎日公開しています。' },
      { q: '新宿駅からの行き方は？', a: 'JR山手線で1駅の新大久保駅で降り、徒歩約4分です。新宿区百人町2-20-2 岡田屋ビル1階にあります。' },
      { q: '新宿でスマホを売るときに必要なものは？', a: 'お売りいただく商品と、顔写真付きの本人確認書類をお持ちください。予約は不要です。' },
      { q: '分割払い中や赤ロムのスマホも売れますか？', a: '分割支払い中（△）の端末も、利用制限（×）の赤ロムも査定します。価格は「◯」の端末と異なる場合があります。' }] },
  'shin-okubo': { words: '新宿区百人町（新大久保駅・大久保駅エリア）', near: '新大久保・大久保', also: ['新大久保 iPhone買取', '大久保 スマホ買取', '新宿 中古スマホ'],
    title: '新大久保のiPhone買取・スマホ買取・携帯買取｜毎日価格更新・現金即払い', h1: '新大久保のiPhone買取・スマホ・携帯買取', brands: true,
    route: '<ol class="steps"><li><b>JR山手線 新大久保駅から</b>　徒歩約4分です。</li><li><b>JR総武線 大久保駅</b>からも歩いてお越しいただけます。</li><li><b>新宿駅・高田馬場駅から</b>　JR山手線で1駅、新大久保駅で降ります。</li></ol><p>新宿区百人町2-20-1 第2岡田屋ビルの1階です。</p>',
    faq: [{ q: '新大久保で携帯・スマホを売るときに必要なものは？', a: 'お売りいただく商品と、顔写真付きの本人確認書類をお持ちください。予約は不要です。' },
      { q: '高田馬場や大久保からも近いですか？', a: '高田馬場駅からはJR山手線で1駅の新大久保駅で降り、徒歩約4分です。大久保駅からも歩いてお越しいただけます。' },
      { q: '分割払い中や赤ロムのスマホも売れますか？', a: '分割支払い中（△）の端末も、利用制限（×）の赤ロムも査定します。価格は「◯」の端末と異なる場合があります。' }],
    en: (s, cat) => `<section lang="en"><h2>Sell your iPhone in Shin-Okubo (iPhone kaitori)</h2><p>"Kaitori" (買取) means a shop buys your used or new phone from you. ${esc(s.name.replace('新大久保店', 'Shin-Okubo'))} buys iPhones, Android phones, iPads and game consoles near Shin-Okubo Station in Shinjuku, Tokyo.</p><ol class="steps"><li><b>Check the price.</b> The table above shows our highest buying prices, updated every day. 新品・未使用 = new / unused, 中古 = used.</li><li><b>Bring your phone and a photo ID.</b> No reservation is needed. Please turn off "Find My iPhone" and sign out of your account first.</li><li><b>Get cash.</b> We check the phone and, if you agree with the price, pay you in cash in the shop.</li></ol><p>Address: 1F Dai-2 Okadaya Bldg., 2-20-1 Hyakunincho, Shinjuku-ku, Tokyo. About 4 minutes on foot from Shin-Okubo Station. Open every day ${esc(cat.texts.openFrom)}–${esc(cat.texts.openTo)}. Phone: <a href="${telHref(s.tel)}">${esc(s.tel)}</a></p><p>Cracked or broken phones can be checked too. <a href="/kaitori/english/">More about selling your phone in English</a></p></section>` },
  tsurumi: { words: '横浜市鶴見区・鶴見駅エリア', near: '鶴見・横浜', also: ['鶴見 スマホ買取', '横浜 iPhone買取', '鶴見 中古スマホ'],
    title: '鶴見のiPhone・スマホ買取｜毎日価格更新・現金即払い', h1: '鶴見のiPhone買取・スマホ買取', brands: true, brandTables: ['galaxy', 'xperia'],
    route: '<ol class="steps"><li><b>JR鶴見駅から</b>　徒歩約2分です。</li><li><b>川崎駅から</b>　JR京浜東北線で1駅、鶴見駅で降ります。</li><li><b>横浜駅から</b>　JR京浜東北線で鶴見駅へお越しください。</li></ol><p>横浜市鶴見区鶴見中央1-2-4 GSプラザ鶴見の208号室です。</p>',
    faq: [{ q: '川崎や横浜からも近いですか？', a: '川崎駅からはJR京浜東北線で1駅の鶴見駅で降り、徒歩約2分です。横浜駅からもJR京浜東北線で乗り換えなしでお越しいただけます。' },
      { q: '鶴見でスマホを売るときに必要なものは？', a: 'お売りいただく商品と、顔写真付きの本人確認書類をお持ちください。予約は不要です。' },
      { q: '分割払い中や赤ロムのスマホも売れますか？', a: '分割支払い中（△）の端末も、利用制限（×）の赤ロムも査定します。価格は「◯」の端末と異なる場合があります。' }] }
};
// price tables of single makers on a shop page (search: galaxy買取新宿, xperia買取新宿)
const shopBrandTables = (cat, px, area, slugs) => slugs.map(k => { const b = BRANDS.find(x => x.s === k);
  const list = brandModels(cat, b).map(m => { const rows = modelRows(m, px); return { m, n: maxNew(rows), u: maxUsed(rows) }; }).filter(x => x.n > 0 && x.u > 0).sort((p, q) => q.n - p.n).slice(0, 10);
  return list.length ? `<h2>${esc(area)}の${esc(b.n)}買取価格（上位${list.length}機種）</h2><div class="tw"><table><thead><tr><th>機種</th><th>新品・未使用 上限</th><th>中古 上限</th></tr></thead><tbody>${list.map(x => `<tr><td><a href="/kaitori/${x.m.c}/${x.m.s}/">${esc(x.m.n)}</a></td><td class="p">${yen(x.n)}</td><td class="p u">${yen(x.u)}</td></tr>`).join('')}</tbody></table></div><p><a href="/kaitori/brand/${b.s}/">${esc(b.n)}の買取価格をすべて見る</a></p>` : ''; }).join('');
async function shopPage(env, slug) {
  const cat = await catalog(env), s = cat.stores.find(x => x.slug === slug); if (!s) return null;
  const px = await prices(cat);
  const top = cat.models.map(m => ({ m, rows: modelRows(m, px) })).filter(x => ['iphone', 'simfree', 'ipad', 'nintendo', 'playstation'].includes(x.m.c) && x.m.n.length <= 36).map(x => ({ ...x, max: modelMax(x.rows) })).filter(x => x.max > 0).sort((a, b) => b.max - a.max).slice(0, 10);
  const addr = s.addr.replace(/^〒\S+\s*/, '');
  const ld = { '@context': 'https://schema.org', '@type': 'Store', '@id': `${SITE}/shops/${s.slug}/#store`, name: s.name, url: `${SITE}/shops/${s.slug}/`, image: [`${SITE}/hero-products-hd.jpg`], telephone: s.tel,
    address: { '@type': 'PostalAddress', postalCode: s.postal, addressRegion: s.region, addressLocality: s.locality, streetAddress: s.street, addressCountry: 'JP' },
    ...(s.geo ? { geo: { '@type': 'GeoCoordinates', latitude: s.geo[0], longitude: s.geo[1] } } : {}), openingHoursSpecification: hoursSpec(cat), priceRange: '¥¥',
    parentOrganization: { '@id': SITE + '/#org' }, ...(s.map ? { sameAs: [s.map], hasMap: s.map } : {}) };
  const embed = `https://www.google.com/maps?q=${encodeURIComponent(addr)}&output=embed&hl=ja`;
  return frame(cat, { title: AREA[s.slug]?.title ? `${AREA[s.slug].title}｜${BRAND}` : `${s.area}のiPhone・スマホ買取｜${s.name}｜${BRAND}`, desc: `${s.area}でiPhone・スマホ・ゲーム機を高価買取。${s.name}は${s.station ? s.station.name + 'から徒歩約' + s.station.walk + '分、' : ''}${cat.texts.openFrom}〜${cat.texts.openTo}年中無休、店頭は現金即払い。`,
    canon: `/shops/${s.slug}/`, h1: AREA[s.slug]?.h1 ? `${AREA[s.slug].h1}｜${SHORT} ${s.name}` : `${s.area}のiPhone・スマホ買取｜${SHORT} ${s.name}`, bc: [TOP, { name: '店舗一覧', url: '/shops/' }, { name: s.name, url: `/shops/${s.slug}/` }], ld: [ld],
    body: `<p class="lead">${esc(s.name)}は、${esc(s.area)}エリアでスマホ・ゲーム機・タブレットの買取を行っています。店頭買取は予約不要・現金即払いです。</p>
<p><a class="cta" href="/?apply=1">無料で査定・買取を申し込む</a> <a class="cta" style="background:#fff;color:#2C74C4;border:2px solid #2C74C4" href="${telHref(s.tel)}">電話する ${esc(s.tel)}</a></p><p class="note">お店に来られない方は郵送買取も使えます（送料は先払い・お客様負担）。</p>
<h2>店舗情報</h2><dl class="f"><dt>店名</dt><dd>${esc(s.name)}</dd><dt>住所</dt><dd>${esc(s.addr)}</dd><dt>電話番号</dt><dd><a href="${telHref(s.tel)}">${esc(s.tel)}</a></dd><dt>営業時間</dt><dd>${esc(cat.texts.openFrom)}〜${esc(cat.texts.openTo)}（年中無休）</dd>${s.rating ? `<dt>Googleマップの評価</dt><dd>★${esc(s.rating)}（${esc(s.reviews)}件、Googleマップ）</dd>` : ''}</dl>
<h2>${esc(s.area)}店への行き方</h2>${AREA[s.slug]?.route || ''}<p>${s.station ? `${esc(s.station.name)}から徒歩約${s.station.walk}分です（直線距離からの目安）。` : ''}お越しの際はGoogleマップでご確認ください。${s.map ? `<a href="${esc(s.map)}" rel="noopener">Googleマップで開く</a>` : ''}</p>
<iframe class="map" title="${esc(s.name)}の地図" src="${esc(embed)}" loading="lazy" referrerpolicy="no-referrer-when-downgrade"></iframe>
${AREA[s.slug]?.h1 ? (() => { const list = ['iphone-18-pro-max', 'iphone-18-pro', 'iphone-17-pro-max', 'iphone-17-pro', 'iphone-17', 'iphone-air', 'iphone-16-pro-max', 'iphone-16-pro', 'iphone-16', 'iphone-15-pro', 'iphone-15', 'iphone-14', 'iphone-13'].map(k => cat.models.find(m => m.c === 'iphone' && m.s === k)).filter(Boolean).map(m => ({ m, rows: modelRows(m, px) }));
  return `<h2>${esc(s.area)}のiPhone買取価格（機種別）</h2><p class="note">${ja(px.at)} ${jaTime(px.at)}時点（日本時間）の上限価格です。状態・付属品により変わります。</p><div class="tw"><table><thead><tr><th>機種</th><th>新品・未使用 上限</th><th>中古 上限</th></tr></thead><tbody>${list.map(x => { const n = Math.max(0, ...x.rows.map(r => r.new || 0)), u = Math.max(0, ...x.rows.map(r => r.used || 0)); return `<tr><td><a href="/kaitori/iphone/${x.m.s}/">${esc(x.m.n)}</a></td><td class="p">${n ? yen(n) : '—'}</td><td class="p u">${u ? yen(u) : '—'}</td></tr>`; }).join('')}</tbody></table></div><p><a href="/kaitori/junk/">壊れたiPhoneの買取</a>・<a href="/kaitori/akarom/">赤ロム買取</a>も${esc(s.area)}の店頭でご相談いただけます。${AREA[s.slug].brands ? '<a href="/kaitori/brand/galaxy/">Galaxy</a>・<a href="/kaitori/brand/xperia/">Xperia</a>・<a href="/kaitori/brand/pixel/">Google Pixel</a>・<a href="/kaitori/ipad/">iPad</a>・<a href="/kaitori/macbook/">MacBook</a>の買取価格も公開しています。' : ''}</p>${AREA[s.slug].brandTables ? shopBrandTables(cat, px, s.area, AREA[s.slug].brandTables) : ''}${AREA[s.slug].en ? AREA[s.slug].en(s, cat) : ''}`; })() : ''}
<h2>${esc(s.area)}店の本日の高価買取 上位10機種</h2><p class="note">${ja(px.at)} ${jaTime(px.at)}時点（日本時間）の上限価格です。</p><div class="tw"><table><thead><tr><th>機種</th><th>新品・未使用 上限</th></tr></thead><tbody>${top.map(x => `<tr><td><a href="/kaitori/${x.m.c}/${x.m.s}/">${esc(x.m.n)}</a></td><td class="p">${yen(x.max)}</td></tr>`).join('')}</tbody></table></div>
${(() => { const a = AREA[s.slug]; if (!a) return ''; const f = [
  { q: `${a.near}でiPhoneを売るならどこがいい？`, a: `${s.name}は${a.words}にあり、iPhone・Android・iPad・ゲーム機を買取しています。機種別の買取価格を毎日公開し、店頭では予約不要・その場で現金をお支払いします。` },
  { q: `${a.near}で壊れたiPhone・画面割れのスマホも売れますか？`, a: '画面割れ・電源が入らないなどの故障品も査定します。状態に応じて個別にお見積りします。' },
  { q: `${s.name}の営業時間は？`, a: `${cat.texts.openFrom}〜${cat.texts.openTo}、年中無休です。` }, ...(a.faq || [])];
  return `<h2>${esc(a.near)}でiPhone・スマホを売るなら</h2><p>${esc(s.name)}は${esc(a.words)}の買取店です。iPhoneの最新機種から古い機種、未使用品、画面割れなどの故障品まで査定します。</p><h2>よくある質問</h2>${f.map(x => `<h3>${esc(x.q)}</h3><p>${esc(x.a)}</p>`).join('')}<script type="application/ld+json">${json(faqLd(f))}</script>`; })()}
<h2>買取価格を見る</h2><ul class="cats">${cat.cats.map(x => `<li><a href="/kaitori/${x.slug}/">${esc(x.label)}</a></li>`).join('')}</ul>${moreLinks('')}<p><a class="cta" href="/?apply=1">無料で査定する</a></p>` });
}

/* ---------- phones for sale ---------- */
const describeStock = items => {
  const brands = [...new Set(items.map(p => p.brand).filter(Boolean))].slice(0, 4);
  return `${SHORT}の販売在庫一覧。${brands.length ? brands.join('・') + 'など' : ''}${items.length}台の中古スマホを、状態・バッテリー容量・価格つきで掲載。在庫は随時更新しています。`;
};
async function shopList(env) {
  const cat = await catalog(env), items = await stock(env);
  const sorted = items.slice().sort((a, b) => String(a.brand).localeCompare(String(b.brand)) || String(a.model).localeCompare(String(b.model)) || a.selling_price - b.selling_price);
  const models = {}; items.forEach(p => { const s = slugify(p.model); if (s) models[s] = models[s] || { n: p.model, c: 0 }, models[s].c++; });
  const ld = { '@context': 'https://schema.org', '@type': 'ItemList', name: '在庫一覧', url: SITE + '/shop/', numberOfItems: sorted.length, itemListElement: sorted.slice(0, 200).map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: `${SITE}/shop/${p.product_code}`, name: itemName(p) })) };
  return frame(cat, { title: `中古スマホ・iPhone 在庫一覧（${items.length}台）｜${BRAND}`, desc: describeStock(items), canon: '/shop/', h1: '中古スマホ・iPhone 在庫一覧', bc: [TOP, { name: '在庫一覧', url: '/shop/' }], ld: [ld], ttl: 300,
    body: `<p class="lead">現在の在庫は${items.length}台です。商品名を選ぶと、状態・バッテリー容量・価格をご覧いただけます。</p><h2>機種から探す</h2><ul class="cats">${Object.entries(models).sort((a, b) => a[1].n.localeCompare(b[1].n)).map(([s, x]) => `<li><a href="/shop/${s}/">${esc(x.n)}（${x.c}）</a></li>`).join('')}</ul>
<h2>在庫一覧</h2><ul class="grid">${sorted.map(p => `<li><a href="/shop/${esc(p.product_code)}">${esc(itemName(p))}</a><br><span class="tag">在庫あり</span> <b style="color:#E0475F">${yen(p.selling_price)}</b></li>`).join('')}</ul>` });
}
// Title of one phone for sale. Two phones can be the same in every detail, so a title that another phone also has gets the item number.
const itemTitle = p => { const a = [p.model, p.storage, COLOR[p.color] || p.color, condOf(p)[0]].filter(Boolean).join(' '), y = yen(p.selling_price);
  return fit(TMAX, `${itemName(p)} ${y}｜在庫あり｜${SHORT}`, `${itemName(p)} ${y}｜${SHORT}`, `${a} ${y}｜在庫あり｜${SHORT}`, `${a} ${y}｜${SHORT}`, `${a} ${y}`, `${p.model} ${p.storage || ''} ${y}`.replace(/\s+/g, ' ')); };
const itemTitleNo = p => { const a = [p.model, p.storage, COLOR[p.color] || p.color], c = condOf(p)[0], y = yen(p.selling_price), j = l => l.filter(Boolean).join(' ');
  return fit(TMAX, `${j([...a, c, y])}｜${p.product_code}｜${SHORT}`, `${j([...a, c, y])}｜${p.product_code}`, `${j([...a, c])}｜${p.product_code}`, `${j([a[0], a[1], c])}｜${p.product_code}`, `${p.model}｜${p.product_code}`); };
async function shopItem(env, code) {
  const cat = await catalog(env), all = await stock(env), rows = all.filter(p => p.product_code === code), p = rows[0];
  if (!p) return frame(cat, { title: `この商品は現在ご覧いただけません｜${BRAND}`, desc: 'この商品は売り切れ、または掲載を終了しました。', canon: '/shop/', h1: 'この商品は現在ご覧いただけません', noindex: true, status: 410, bc: [TOP, { name: '在庫一覧', url: '/shop/' }], body: '<p>売り切れ、または掲載を終了しました。</p><p><a href="/shop/">在庫一覧を見る</a> ・ <a href="/kaitori/">買取価格一覧</a></p>' });
  const name = itemName(p), [cj, cs] = condOf(p), shopName = SHOP[p.shop] || p.shop || '', price = Number(p.selling_price), url = `${SITE}/shop/${p.product_code}`;
  const desc = fit(DMAX, ...['郵送でのお届けにも対応。', ''].map(e => `${p.brand || ''} ${name}。${yen(price)}（税込）、在庫あり。商品番号 ${p.product_code}。${e}`.replace(/\s+/g, ' ').trim()));
  const ld = { '@context': 'https://schema.org', '@type': 'Product', name, sku: p.product_code, description: desc, image: [SITE + '/share.png'], ...(p.brand ? { brand: { '@type': 'Brand', name: p.brand } } : {}), ...(p.color ? { color: p.color } : {}), category: p.category || undefined,
    offers: { '@type': 'Offer', url, priceCurrency: 'JPY', price: String(price), itemCondition: cs, availability: 'https://schema.org/InStock', seller: { '@type': 'Organization', name: SHORT, url: SITE + '/' } } };
  const tr = [['商品番号', p.product_code], ['ブランド', p.brand], ['機種', p.model], ['容量', p.storage], ['カラー', COLOR[p.color] || p.color], ['状態', cj], ['バッテリー最大容量', p.battery_health ? p.battery_health + '%' : '']].filter(r => r[1]);
  return frame(cat, { title: all.some(x => x.product_code !== p.product_code && x.model === p.model && Number(x.selling_price) === price && itemTitle(x) === itemTitle(p)) ? itemTitleNo(p) : itemTitle(p), desc, canon: `/shop/${p.product_code}`, h1: name, bc: [TOP, { name: '在庫一覧', url: '/shop/' }, { name, url: `/shop/${p.product_code}` }], ld: [ld], apply: `/?buy=${encodeURIComponent(p.product_code)}`, ttl: 300,
    body: `<p><span class="tag">在庫あり</span></p><p class="price">${yen(price)}<small style="font-size:14px;font-weight:600;color:#6B7890">（税込）</small></p><div class="tw"><table><tbody>${tr.map(r => `<tr><th>${esc(r[0])}</th><td>${esc(r[1])}</td></tr>`).join('')}</tbody></table></div>
<p><a class="cta" href="/?buy=${encodeURIComponent(p.product_code)}">このスマホを購入する</a></p><p><a href="/shop/${slugify(p.model)}/">${esc(p.model)}の在庫一覧</a> ・ <a href="/shop/">在庫一覧</a></p><p class="note">在庫・価格は随時更新されます。お持ち込みは各店舗、郵送でのお届けにも対応しています。</p>` });
}
async function shopModel(env, slug) {
  const cat = await catalog(env), items = (await stock(env)).filter(p => slugify(p.model) === slug);
  if (!items.length) return null;
  const model = items[0].model, sorted = items.slice().sort((a, b) => a.selling_price - b.selling_price);
  const prices_ = sorted.map(p => p.selling_price);
  const ld = { '@context': 'https://schema.org', '@type': 'ItemList', name: `${model}の在庫`, url: `${SITE}/shop/${slug}/`, numberOfItems: sorted.length, itemListElement: sorted.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: `${SITE}/shop/${p.product_code}`, name: itemName(p) })) };
  return frame(cat, { title: `${model} 中古の在庫（${items.length}台）${yen(Math.min(...prices_))}から｜${BRAND}`, desc: `${model}の中古在庫${items.length}台。容量・カラー・状態・バッテリー容量つきで、${yen(Math.min(...prices_))}から。在庫あり。`, canon: `/shop/${slug}/`, h1: `${model} 中古の在庫`,
    bc: [TOP, { name: '在庫一覧', url: '/shop/' }, { name: model, url: `/shop/${slug}/` }], ld: [ld], ttl: 300,
    body: `<p class="lead">${esc(model)}の在庫は${items.length}台です。</p><ul class="grid">${sorted.map(p => `<li><a href="/shop/${esc(p.product_code)}">${esc(itemName(p))}</a><br><span class="tag">在庫あり</span> <b style="color:#E0475F">${yen(p.selling_price)}</b></li>`).join('')}</ul>
${(() => { const c = cat.models.find(m => key(m.n) === key(model)); return c ? `<p><a href="/kaitori/${c.c}/${c.s}/">${esc(model)}の買取価格を見る</a></p>` : ''; })()}<p><a href="/shop/">在庫一覧に戻る</a></p>` });
}

/* ---------- sitemap ---------- */
async function sitemap(env, onlyShop) {
  const cat = await catalog(env), px = await prices(cat);
  let items = []; try { items = await stock(env); } catch (e) { /* stock unavailable */ }
  const last = iso(px.at), urls = [];
  const add = (u, lm, pr) => urls.push(`  <url><loc>${SITE}${u}</loc><lastmod>${lm}</lastmod>${pr ? `<priority>${pr}</priority>` : ''}</url>`);
  if (!onlyShop) {
    add('/', last, '1.0'); add('/kaitori/', last, '0.9');
    cat.cats.forEach(c => add(`/kaitori/${c.slug}/`, last, '0.8'));
    cat.models.filter(m => !consultM(m)).forEach(m => add(`/kaitori/${m.c}/${m.s}/`, last, '0.7'));   // models without a published price are noindex (modelPage)
    ['/kaitori/flow/', '/kaitori/notes/', '/company/', '/faq/', '/contact/', '/terms/', '/privacy/', '/cookie/', '/shops/'].forEach(u => add(u, last, '0.5'));
    Object.keys(SELL_PAGES).forEach(u => add(u, last, '0.8'));
    BRANDS.forEach(b => add(`/kaitori/brand/${b.s}/`, last, '0.8'));
    IPHONE_SERIES.forEach(x => add(`/kaitori/${x.s}/`, last, '0.9'));
    cat.stores.forEach(s => add(`/shops/${s.slug}/`, last, '0.7'));
  }
  add('/shop/', iso(new Date()), '0.8');
  const ms = {}; items.forEach(p => { const s = slugify(p.model); if (s) ms[s] = Math.max(ms[s] || 0, Date.parse(p.created_at) || 0); });
  Object.keys(ms).forEach(s => add(`/shop/${s}/`, iso(new Date(ms[s] || Date.now())), '0.6'));
  items.forEach(p => add(`/shop/${p.product_code}`, iso(new Date(Date.parse(p.created_at) || Date.now())), '0.6'));
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=0, s-maxage=900' } });
}

/* ---------- receipt printer (Epson Server Direct Print) ----------
   The printer is set to POST to https://kaitorinihon.jp/print/<PRINT_KEY> every few seconds.
   GetRequest  -> ask the relay for the next job and answer with ePOS-Print XML (an empty answer when nothing is waiting)
   SetResponse -> the printer reports the result; tell the relay (printed / failed)
   The key is only forwarded to the relay, which checks it; nothing is stored here. */
const px2 = (s, n) => String(s == null ? '' : s).slice(0, n || 200);
const xe = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
function eposXml(job) {
  const r = job.receipt || {}, T = (s, o) => `<text${o || ''}>${xe(s)}&#10;</text>`, A = a => `<text align="${a}"/>`, rule = '<text>------------------------------------------------&#10;</text>';
  const L = ['<text lang="ja" smooth="true"/>', A('center'), '<text width="2" height="2"/>', T('買取日本'), '<text width="1" height="1"/>', T('Kaitori Nihon / Royal Japan'), '<feed line="1"/>', '<text em="true"/>', T(r.title || ''), '<text em="false"/>', A('left'), rule];
  L.push(T('受付番号: ' + (r.id || '')), T('受付日時: ' + (r.at || '')));
  (r.info || []).forEach(x => L.push(T(x[0] + ': ' + x[1])));
  if ((r.items || []).length) {
    L.push(rule, T('【商品】'));
    r.items.forEach(it => { L.push(T(it.n)); L.push(A('right'), T('x' + it.q + '   ' + (it.a ? yen(it.a) : '—')), A('left')); });
  }
  L.push(rule, A('right'), '<text em="true" width="1" height="2"/>', T((r.totalLabel || '合計') + ' ' + yen(r.total || 0)), '<text em="false" width="1" height="1"/>', A('left'));
  (r.notes || []).forEach(n => L.push(T(n)));
  L.push(A('center'), '<feed line="1"/>', `<barcode type="code39" hri="true" font="font_a" width="2" height="60">${xe(String(r.id || 'X').toUpperCase().replace(/[^A-Z0-9 .$/+%-]/g, ''))}</barcode>`, '<feed line="1"/>', T('株式会社ROYAL JAPAN'), '<feed line="3"/>', '<cut type="feed"/>');
  return `<?xml version="1.0" encoding="utf-8"?><PrintRequestInfo Version="2.00"><ePOSPrint><Parameter><devid>local_printer</devid><timeout>10000</timeout><printjobid>${xe(job.id)}</printjobid></Parameter><PrintData><epos-print xmlns="http://www.epson-pos.com/schemas/2011/03/epos-print">${L.join('')}</epos-print></PrintData></ePOSPrint></PrintRequestInfo>`;
}
async function relayPrint(cat, params) {
  const u = cat.relay + (cat.relay.includes('?') ? '&' : '?') + new URLSearchParams(params).toString();
  const r = await fetch(u, { redirect: 'follow' });
  return r.json();
}
const XML_H = { 'content-type': 'text/xml; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
/* A message or button of the staff Telegram bot, handed to the relay at once. The key is checked by the relay; anything but ok makes Telegram send it again. */
async function telegramHook(req, env, key) {
  const no = s => new Response('', { status: s, headers: { 'cache-control': 'no-store' } });
  const txt = await req.text(); if (txt.length > 50000) return no(200);
  let update; try { update = JSON.parse(txt); } catch (e) { return no(400); }
  const cat = await catalog(env); if (!cat.relay) return no(503);
  const r = await fetch(cat.relay, { method: 'POST', redirect: 'follow', headers: { 'content-type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ kind: 'tg', key, update }) });
  const o = await r.json();
  return no(o && o.ok ? 200 : o && o.error === 'key' ? 403 : 503);
}
async function printEndpoint(req, env, token, test) {
  const cat = await catalog(env);
  if (!cat.relay) return new Response('not configured', { status: 503, headers: { 'cache-control': 'no-store' } });
  if (test) {   // GET /print/<key>/test : puts a test receipt in the queue
    const o = await relayPrint(cat, { print: 'test', key: token });
    return new Response(o && o.ok ? '<!doctype html><meta charset="utf-8"><title>印字テスト</title><p>テスト伝票をキューに入れました。プリンターが次に確認した時に印字されます。</p>' : '<!doctype html><meta charset="utf-8"><p>キーが正しくありません。</p>', { status: o && o.ok ? 200 : 403, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
  }
  let form = new URLSearchParams();
  if (req.method === 'POST') { try { form = new URLSearchParams(await req.text()); } catch (e) { /* empty body */ } }
  const kind = form.get('ConnectionType') || 'GetRequest';
  if (kind === 'SetResponse') {
    const resp = form.get('ResponseFile') || '', job = (/<printjobid>([^<]{1,60})<\/printjobid>/.exec(resp) || [])[1] || '';
    const ok = /success="true"/.test(resp) ? '1' : '0';
    if (job) { try { await relayPrint(cat, { print: 'done', key: token, job, ok }); } catch (e) { console.error('print done', e); } }
    return new Response('', { status: 200, headers: XML_H });
  }
  const o = await relayPrint(cat, { print: 'next', key: token });
  if (!o || !o.ok) return new Response('forbidden', { status: 403, headers: { 'cache-control': 'no-store' } });
  if (!o.job) return new Response('', { status: 200, headers: XML_H });
  return new Response(eposXml(o.job), { status: 200, headers: XML_H });
}

/* ---------- old addresses ---------- */
// The site before this one had its price pages under /pricelist/… (also as /index.php/pricelist/…). Google still lists them with
// old prices, so each goes to the page that replaced it (301). Returns the new path, or null when nothing here matches (404).
const OLD_PRICE = /^\/(?:index\.php\/)?pricelist(\/.*)?$/i;
const OLD_WORDS = [   // first match wins; checked on the last part of the address, then on the whole address
  [/galaxy|samsung/, '/kaitori/brand/galaxy/'], [/xperia|sony/, '/kaitori/brand/xperia/'], [/aquos|sharp/, '/kaitori/brand/aquos/'], [/pixel|google/, '/kaitori/brand/pixel/'],
  [/arrows/, '/kaitori/brand/arrows/'], [/oppo/, '/kaitori/brand/oppo/'], [/xiaomi|redmi/, '/kaitori/brand/xiaomi/'], [/motorola/, '/kaitori/brand/motorola/'],
  [/macbook-?air/, '/kaitori/brand/macbook-air/'], [/macbook-?pro/, '/kaitori/brand/macbook-pro/'], [/macbook/, '/kaitori/macbook/'], [/ipad/, '/kaitori/ipad/'],
  [/apple-?watch|smart-?watch/, '/kaitori/smartwatch/'], [/switch|nintendo/, '/kaitori/nintendo/'], [/playstation|ps[45]/, '/kaitori/playstation/'], [/xbox/, '/kaitori/xbox/']
];
function oldPriceTarget(path, cat) {
  let p = path; try { p = decodeURIComponent(path); } catch (e) { /* keep as it is */ }
  const parts = (OLD_PRICE.exec(p)[1] || '').split('/').map(slugify).filter(Boolean);
  if (!parts.length) return '/kaitori/';
  const last = parts[parts.length - 1], all = parts.join('/');
  const m = /iphone-?(.*)$/.exec(last);
  if (m) {
    const k = m[1].replace(/-/g, ''), has = cat.models.filter(x => x.c === 'iphone');
    const hit = k && has.find(x => x.s.replace(/^iphone-/, '').replace(/-\d{5,}$/, '').replace(/-/g, '') === k);
    if (hit) return `/kaitori/iphone/${hit.s}/`;
    const n = /^(\d+)/.exec(k), se = n ? 'iphone' + n[1] : /^se/.test(k) ? 'iphone-se' : '';
    return se && IPHONE_SERIES.some(x => x.s === se) ? `/kaitori/${se}/` : '/kaitori/iphone/';
  }
  for (const s of [last, all]) for (const [re, to] of OLD_WORDS) if (re.test(s)) return to;
  if (/iphone/.test(all)) return '/kaitori/iphone/';
  return /^(smartphone|android|sim-?free|mobile)$/.test(last) ? '/kaitori/' : null;
}

/* ---------- router ---------- */
async function route(path, env) {
  let m;
  if (path === '/' || path === '/index.html') return home(env);
  if (path === '/data/prices.json') return pricesJson(env);
  if (path === '/sitemap.xml') return sitemap(env, false);
  if (path === '/sitemap-shop.xml') return sitemap(env, true);
  if (path === '/kaitori/') return kaitoriIndex(env);
  if (path === '/shops/') return shopsIndex(env);
  if (path === '/shop' || path === '/shop/') return shopList(env);
  if (PAGES[path]) { const cat = await catalog(env); return frame(cat, { ...PAGES[path](cat), canon: path, ttl: 3600 }); }
  if (SELL_PAGES[path]) return sellPage(env, path);
  if ((m = /^\/kaitori\/brand\/([a-z0-9-]+)\/$/.exec(path))) return brandPage(env, m[1]);
  if ((m = /^\/kaitori\/(iphone[0-9]+|iphone-se)\/$/.exec(path)) && IPHONE_SERIES.some(x => x.s === m[1])) return seriesPage(env, m[1]);
  if ((m = /^\/kaitori\/([a-z0-9-]+)\/$/.exec(path))) return categoryPage(env, m[1]);
  if ((m = /^\/kaitori\/([a-z0-9-]+)\/([a-z0-9-]+)\/$/.exec(path))) return modelPage(env, m[1], m[2]);
  if ((m = /^\/shops\/([a-z0-9-]+)\/$/.exec(path))) return shopPage(env, m[1]);
  if ((m = /^\/shop\/(P[0-9A-Za-z_-]{3,40})\/?$/.exec(path))) return shopItem(env, m[1]);
  if ((m = /^\/shop\/([a-z0-9-]+)\/$/.exec(path))) return shopModel(env, m[1]);
  return undefined;   // not ours: plain file
}
export default {
  async fetch(req, env, ctx) {
    const u = new URL(req.url);
    let path = u.pathname;
    { const tm = req.method === 'POST' && /^\/tg\/([A-Za-z0-9]{40,100})$/.exec(path);   // Telegram → relay (relay/Bot.gs setupTelegramHook)
      if (tm) { try { return await telegramHook(req, env, tm[1]); } catch (e) { console.error(String(e && e.stack || e)); return new Response('error', { status: 502, headers: { 'cache-control': 'no-store' } }); } } }
    { const pm = /^\/print\/([A-Za-z0-9_-]{16,100})(\/test)?\/?$/.exec(path);
      if (pm) { try { return await printEndpoint(req, env, pm[1], !!pm[2]); } catch (e) { console.error(String(e && e.stack || e)); return new Response('error', { status: 502, headers: { 'cache-control': 'no-store' } }); } } }
    if (req.method !== 'GET' && req.method !== 'HEAD') return env.ASSETS.fetch(req);
    // pages of an old, unrelated site that used this domain: tell Google they are gone for good (410) so they leave the index faster
    if (path === '/index.php' || /^\/product\/[0-9]+\.html?$/.test(path) || /^\/(lite|sustainability|kokuyo)\/?$/.test(path) || /^\/(review|cgi-sys)(\/|$)/.test(path)) {
      return new Response('<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>このページはありません｜買取日本</title><p>このページは削除されました。</p><p><a href="/">買取日本 トップページ</a> ・ <a href="/kaitori/">買取価格一覧</a></p>', { status: 410, headers: { 'content-type': 'text/html; charset=utf-8', 'x-robots-tag': 'noindex', 'cache-control': 'public, max-age=86400' } });
    }
    if (OLD_PRICE.test(path)) {
      try { const cat = await catalog(env), to = oldPriceTarget(path, cat); return to ? Response.redirect(SITE + to + u.search, 301) : notFound(cat); }
      catch (e) { console.error('old address', e); return Response.redirect(SITE + '/kaitori/', 302); }
    }
    if (path === '/faqs' || path === '/faqs/') return Response.redirect(SITE + '/faq/', 301);
    // paths that need a closing slash get one (301); the product page /shop/<no.> keeps its address without one
    if (/^\/(kaitori|shops|company|faq|contact|terms|privacy|cookie)(\/[a-z0-9-]+)*$/.test(path) && !path.endsWith('/') && !/\.[a-z0-9]+$/.test(path)) return Response.redirect(SITE + path + '/' + u.search, 301);
    const cache = caches.default, ck = new Request(SITE + path);
    const sk = new Request(SITE + '/__stale' + path);   // last good copy of each page, kept 7 days, served if making the page fails
    const hit = await cache.match(ck); if (hit) return hit;
    try {
      const r = await route(path, env);
      if (r === undefined) return env.ASSETS.fetch(req);
      if (r === null) { const cat = await catalog(env); return notFound(cat); }
      if (r.status === 200 && PX && PX.source === 'catalog' && PXAT > Date.now() - 120e3) {
        // made from the build's prices because no live price has been read yet: show it, but keep no copy
        const h = new Headers(r.headers); h.set('cache-control', 'no-store'); return new Response(r.body, { status: 200, headers: h });
      }
      if (r.status === 200) {
        ctx.waitUntil(cache.put(ck, r.clone()));
        const h = new Headers(r.headers); h.set('cache-control', 'public, max-age=0, s-maxage=604800');
        ctx.waitUntil(r.clone().arrayBuffer().then(b => cache.put(sk, new Response(b, { status: 200, headers: h }))));
      }
      return r;
    } catch (e) {
      console.error(String(e && e.stack || e));
      try {
        const old = await cache.match(sk);
        if (old) { const h = new Headers(old.headers); h.set('cache-control', 'public, max-age=0, s-maxage=60'); return new Response(old.body, { status: 200, headers: h }); }
      } catch (e2) { /* ignore */ }
      try { const a = await env.ASSETS.fetch(req); if (a.status !== 404) return a; } catch (e2) { /* ignore */ }
      return new Response('<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>ただいま混み合っています</title><p>時間をおいてもう一度お試しください。</p><p><a href="/">トップページ</a></p>', { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
    }
  }
};
