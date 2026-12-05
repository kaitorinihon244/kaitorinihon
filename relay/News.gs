/* ---------- SNS posts -> the site's news ----------
   Send a post link (Instagram / TikTok / X / YouTube) to the order bot in Telegram. The bot reads the preview (picture + caption),
   saves a row in the tab SNS投稿 and the site shows it in the news (the site reads ?news=1). /sns lists the latest, /snsdel N removes one. */
const SNS_HEAD = ['日付', 'プラットフォーム', 'リンク', 'タイトル', '本文', '画像'];
function snsTab_() { return tab_('SNS投稿', SNS_HEAD); }

function snsPlatform_(url) {
  const h = ((String(url).match(/^https?:\/\/([^\/?#]+)/i) || [])[1] || '').toLowerCase().replace(/^(www|m|mobile|vm|vt)\./, '');
  if (h === 'instagram.com' || h === 'instagr.am') return 'instagram';
  if (h === 'tiktok.com') return 'tiktok';
  if (h === 'x.com' || h === 'twitter.com') return 'x';
  if (h === 'youtube.com' || h === 'youtu.be') return 'youtube';
  return '';
}
function snsDecode_(s) {
  return String(s || '').replace(/&#x([0-9a-f]+);/gi, function (m, h) { return String.fromCodePoint(parseInt(h, 16)); })
    .replace(/&#(\d+);/g, function (m, d) { return String.fromCodePoint(Number(d)); })
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
function snsGet_(url, ua) {
  const r = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true, headers: { 'User-Agent': ua || 'Mozilla/5.0 (compatible; KaitoriNews/1.0)', 'Accept-Language': 'ja,en;q=0.8' } });
  return r.getResponseCode() === 200 ? r.getContentText() : '';
}
function snsMeta_(html, prop) {
  const a = new RegExp('<meta[^>]+(?:property|name)="' + prop + '"[^>]+content="([^"]*)"', 'i').exec(html), b = new RegExp('<meta[^>]+content="([^"]*)"[^>]+(?:property|name)="' + prop + '"', 'i').exec(html);
  return snsDecode_((a || b || [])[1] || '');
}
function snsFolder_() {
  const id = prop_('SNS_FOLDER');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { } }
  const f = DriveApp.createFolder('買取日本_SNS画像');
  f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  props_().setProperty('SNS_FOLDER', f.getId());
  return f;
}
/* social CDNs give pictures that stop working after a few days, so the picture is copied into a public Drive folder */
function snsSaveImage_(imgUrl, name) {
  try {
    const r = UrlFetchApp.fetch(imgUrl, { muteHttpExceptions: true, followRedirects: true, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; KaitoriNews/1.0)' } });
    if (r.getResponseCode() !== 200) return '';
    const blob = r.getBlob().setName(name + '.jpg'), f = snsFolder_().createFile(blob);
    f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    return 'https://drive.google.com/thumbnail?id=' + f.getId() + '&sz=w1000';
  } catch (err) { console.error('sns image', err); return ''; }
}
function snsOneLine_(s, n) { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

/** {title, text, img} for a post link; empty fields when the platform gives nothing */
function snsPreview_(url, plat) {
  const out = { title: '', text: '', img: '' }, stamp = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyMMddHHmmss');
  if (plat === 'youtube') {
    const id = (url.match(/[?&]v=([\w-]{6,})/) || url.match(/youtu\.be\/([\w-]{6,})/) || url.match(/\/(?:shorts|live|embed)\/([\w-]{6,})/) || [])[1];
    try { const j = JSON.parse(snsGet_('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(url))); out.title = j.title || ''; if (!id) out.img = j.thumbnail_url || ''; } catch (e) { }
    if (id) out.img = 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg';   // permanent address, no copy needed
    return out;
  }
  if (plat === 'tiktok') {
    try { const j = JSON.parse(snsGet_('https://www.tiktok.com/oembed?url=' + encodeURIComponent(url))); out.text = j.title || ''; if (j.thumbnail_url) out.img = snsSaveImage_(j.thumbnail_url, 'tt-' + stamp); } catch (e) { }
    return out;
  }
  if (plat === 'x') {
    try { const j = JSON.parse(snsGet_('https://publish.twitter.com/oembed?omit_script=1&url=' + encodeURIComponent(url))); const p = /<p[^>]*>([\s\S]*?)<\/p>/.exec(j.html || ''); out.text = snsDecode_((p ? p[1] : '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')).trim(); } catch (e) { }
    return out;
  }
  // instagram: the public page's Open Graph tags (works for public posts and reels)
  const html = snsGet_(url, 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)');
  if (html) {
    const desc = snsMeta_(html, 'og:description'), q = /[“"]([\s\S]+)[”"]/.exec(desc);
    out.text = q ? q[1] : '';
    const img = snsMeta_(html, 'og:image'); if (img) out.img = snsSaveImage_(img, 'ig-' + stamp);
  }
  return out;
}

const SNS_NAME = { instagram: 'Instagram', tiktok: 'TikTok', x: 'X', youtube: 'YouTube' };
/** a Telegram message that contains a supported post link adds it to the news; returns the reply, or null when there is no such link */
function snsFromText_(text) {
  const url = ((String(text).match(/https?:\/\/[^\s<>"']+/) || [])[0] || '').replace(/[)\]、。]+$/, '');
  const plat = url ? snsPlatform_(url) : '';
  if (!plat) return null;
  const tab = snsTab_(), vals = tab.getDataRange().getValues();
  for (let i = 1; i < vals.length; i++) if (String(vals[i][2]) === url) return 'ℹ️ このリンクはすでにニュースに載っています（' + SNS_NAME[plat] + '）。';
  const pv = snsPreview_(url, plat);
  const title = snsOneLine_(pv.title || pv.text.split('\n')[0] || (SNS_NAME[plat] + 'の新着投稿'), 60);
  const body = pv.title ? snsOneLine_(pv.text, 300) : snsOneLine_(pv.text.split('\n').slice(1).join(' '), 300);
  tab.appendRow([today_(), plat, url, title, body, pv.img]);
  CacheService.getScriptCache().remove('news');
  return '✅ ニュースに追加しました（' + SNS_NAME[plat] + '）\n' + title + (pv.img ? '' : '\n※ 画像は取得できませんでした（文字だけで表示します）') + '\n数分以内にサイトに表示されます。削除: /snsdel 番号（一覧: /sns）';
}
function snsList_() {
  const vals = snsTab_().getDataRange().getValues().slice(1);
  if (!vals.length) return 'SNS投稿はまだありません。Instagram / TikTok / X / YouTube の投稿リンクをこのチャットに送ると、ニュースに追加されます。';
  return ['📰 最近のSNS投稿（番号は /snsdel 用）'].concat(vals.map(function (r, i) { return (i + 1) + '. ' + fmtD_(r[0]) + ' ' + SNS_NAME[r[1]] + ' ' + snsOneLine_(r[3], 30); }).slice(-10)).join('\n');
}
function snsDelete_(arg) {
  const n = Number(String(arg).trim());
  const tab = snsTab_(), last = tab.getLastRow();
  if (!(n >= 1) || n + 1 > last) return '番号が見つかりません。/sns で一覧を確認してください。';
  const t = tab.getRange(n + 1, 4).getValue();
  tab.deleteRow(n + 1);
  CacheService.getScriptCache().remove('news');
  return '🗑 ニュースから削除しました: ' + snsOneLine_(t, 40);
}

/** ?news=1 : the site's news list from the posts (cached 5 minutes) */
function newsJson_() {
  const c = CacheService.getScriptCache(), hit = c.get('news');
  if (hit) return ContentService.createTextOutput(hit).setMimeType(ContentService.MimeType.JSON);
  const items = snsTab_().getDataRange().getValues().slice(1).filter(function (r) { return r[2]; }).map(function (r) {
    return { date: fmtD_(r[0]), type: 'sns', platform: String(r[1]), title: String(r[3]), text: String(r[4]), link: String(r[2]), linkLabel: '', img: String(r[5] || ''), auto: 1 };
  }).sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; }).slice(0, 30);
  const out = JSON.stringify({ ok: true, items: items });
  if (out.length < 90000) c.put('news', out, 300);
  return ContentService.createTextOutput(out).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- YouTube: new videos are added by themselves (public channel feed, no key needed) ---------- */
const YT_CHANNEL = 'UCRWNjXZ9fgmllsKm0hanB3g';
/** every 30 minutes (installNewsTrigger): videos from the last 14 days that are not in the tab yet are added to the news */
function youtubeSync() {
  const xml = snsGet_('https://www.youtube.com/feeds/videos.xml?channel_id=' + YT_CHANNEL);
  if (!xml) { console.log('YouTube feed unavailable'); return 0; }
  const tab = snsTab_(), have = {}; tab.getDataRange().getValues().slice(1).forEach(function (r) { have[String(r[2])] = 1; });
  const added = [];
  xml.split('<entry>').slice(1).forEach(function (e) {
    const id = (/<yt:videoId>([^<]+)</.exec(e) || [])[1], title = snsDecode_((/<title>([^<]*)</.exec(e) || [])[1] || ''), pub = (/<published>([^<]+)</.exec(e) || [])[1];
    if (!id || !pub) return;
    const link = 'https://www.youtube.com/watch?v=' + id, t = new Date(pub);
    if (have[link] || have['https://www.youtube.com/shorts/' + id] || Date.now() - t.getTime() > 14 * 86400000) return;
    added.push([Utilities.formatDate(t, 'Asia/Tokyo', 'yyyy/MM/dd'), 'youtube', link, snsOneLine_(title, 60), '', 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg']);
  });
  added.reverse().forEach(function (row) { tab.appendRow(row); });
  if (added.length) { CacheService.getScriptCache().remove('news'); tgSend_('📺 YouTubeの新着動画をニュースに追加しました（' + added.length + '件）\n' + added.map(function (r) { return r[3]; }).join('\n')); }
  return added.length;
}
/** run once from the editor */
function installNewsTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'youtubeSync') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('youtubeSync').timeBased().everyMinutes(30).create();
  console.log('YouTube sync every 30 minutes: added ' + youtubeSync());
}

/* ---------- Instagram: new posts are added by themselves (Instagram API, needs the Script property IG_TOKEN) ---------- */
const IG_API = 'https://graph.instagram.com';
function igWarn_(msg) {   // at most one warning a day
  if (prop_('IG_WARN') === today_()) return;
  props_().setProperty('IG_WARN', today_());
  tgSend_('⚠️ Instagramの自動取得でエラー: ' + msg + '\nトークンの期限切れの可能性があります（SETUP.mdを参照）。');
}
/** every 30 minutes (installInstagramTrigger): posts from the last 14 days that are not in the tab yet are added to the news */
function instagramSync() {
  const tok = prop_('IG_TOKEN'); if (!tok) { console.log('IG_TOKEN is not set'); return 0; }
  const r = UrlFetchApp.fetch(IG_API + '/me/media?fields=id,caption,media_type,media_url,thumbnail_url,permalink,timestamp&limit=10&access_token=' + encodeURIComponent(tok), { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) { igWarn_(r.getResponseCode() + ' ' + r.getContentText().slice(0, 150)); return 0; }
  const list = (JSON.parse(r.getContentText()).data || []), tab = snsTab_(), have = {};
  tab.getDataRange().getValues().slice(1).forEach(function (x) { have[String(x[2])] = 1; });
  const rows = [];
  list.forEach(function (m) {
    const t = new Date(m.timestamp), link = String(m.permalink || '');
    if (!link || have[link] || Date.now() - t.getTime() > 14 * 86400000) return;
    const cap = String(m.caption || '').trim(), first = cap.split(String.fromCharCode(10))[0];
    const img = snsSaveImage_(m.media_type === 'VIDEO' ? (m.thumbnail_url || '') : (m.media_url || ''), 'ig-' + m.id);
    rows.push([Utilities.formatDate(t, 'Asia/Tokyo', 'yyyy/MM/dd'), 'instagram', link, snsOneLine_(first || 'Instagramの新着投稿', 60), snsOneLine_(cap.split(String.fromCharCode(10)).slice(1).join(' '), 300), img]);
  });
  rows.reverse().forEach(function (row) { tab.appendRow(row); });
  if (rows.length) { CacheService.getScriptCache().remove('news'); tgSend_('📷 Instagramの新着投稿をニュースに追加しました（' + rows.length + '件）\n' + rows.map(function (x) { return x[3]; }).join(String.fromCharCode(10))); }
  return rows.length;
}
/** the token lasts 60 days; every refresh makes it last 60 days again (needs a token that is at least a day old) */
function instagramRefreshToken() {
  const tok = prop_('IG_TOKEN'); if (!tok) return;
  const r = UrlFetchApp.fetch(IG_API + '/refresh_access_token?grant_type=ig_refresh_token&access_token=' + encodeURIComponent(tok), { muteHttpExceptions: true });
  if (r.getResponseCode() === 200) { const n = JSON.parse(r.getContentText()).access_token; if (n) props_().setProperty('IG_TOKEN', n); } else igWarn_('refresh ' + r.getResponseCode() + ' ' + r.getContentText().slice(0, 150));
}
/** run once from the editor after IG_TOKEN is saved in Project Settings > Script properties */
function installInstagramTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (['instagramSync', 'instagramRefreshToken'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('instagramSync').timeBased().everyMinutes(30).create();
  ScriptApp.newTrigger('instagramRefreshToken').timeBased().everyDays(7).create();
  console.log('Instagram sync every 30 minutes: added ' + instagramSync());
}
