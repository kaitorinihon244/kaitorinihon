/* 買取日本: remembers where a visitor came from (流入元) on the price pages, the same way the home page does,
   so an order placed after browsing /kaitori/… still shows Google検索 / Instagram / LINE … (see srcNow in uridoki.html) */
(function(){
/* closed-days notice on /upgrade18/: shown until the last closed day (Japan time) is over */
{ const n=document.getElementById('clNote'); if(n&&new Date(Date.now()+9*3600e3).toISOString().slice(0,10)<=n.dataset.until) n.hidden=false; }
const consentAll=()=>{ try{ return localStorage.getItem('kaitori-consent')==='all'; }catch(e){ return false; } };
const store=()=>consentAll()?localStorage:sessionStorage;
const SRC_KEY='kaitori-src';
const UTM_NAMES={instagram:'Instagram',ig:'Instagram',x:'X（Twitter）',twitter:'X（Twitter）',line:'LINE',tiktok:'TikTok',facebook:'Facebook',fb:'Facebook',youtube:'YouTube',google:'Google',gbp:'Googleマップ（店舗ページ）',maps:'Googleマップ（店舗ページ）',threads:'Threads'};
const REF_SITES=[[/chatgpt\.com|openai\.com|perplexity\.ai|claude\.ai|gemini\.google|copilot\.microsoft/,'AI検索（ChatGPTなど）'],[/(^|\.)google\./,'Google検索'],[/(^|\.)yahoo\.co\.jp$|search\.yahoo/,'Yahoo!検索'],[/(^|\.)bing\.com$/,'Bing検索'],[/duckduckgo/,'DuckDuckGo'],[/instagram\.com$/,'Instagram'],[/(^|\.)threads\.(net|com)$/,'Threads'],[/facebook\.com$|(^|\.)fb\.(me|com)$/,'Facebook'],[/^t\.co$|twitter\.com$|(^|\.)x\.com$/,'X（Twitter）'],[/line\.me$|lin\.ee$|line-apps/,'LINE'],[/tiktok\.com$/,'TikTok'],[/youtube\.com$|youtu\.be$/,'YouTube']];
function srcNow(){ const q=new URLSearchParams(location.search), cut=(v,n)=>String(v||'').slice(0,n||60);
  let ref=''; try{ ref=document.referrer?new URL(document.referrer).hostname.toLowerCase():''; }catch(e){}
  if(ref===location.hostname||/(^|\.)kaitorinihon\.jp$/.test(ref)) ref='';
  const us=(q.get('utm_source')||'').toLowerCase(); let s='';
  if(us) s=UTM_NAMES[us]||cut(us,40);
  else if(q.get('gclid')||q.get('gbraid')||q.get('wbraid')) s='Google広告';
  else if(q.get('fbclid')) s='Facebook・Instagram';
  else if(q.get('ttclid')) s='TikTok広告';
  else if(q.get('yclid')) s='Yahoo!広告';
  else if(ref){ const h=REF_SITES.find(([re])=>re.test(ref)); s=h?h[1]:'他のサイト（'+cut(ref,50)+'）'; }
  else if(q.get('ref')) s='紹介リンク';
  return s?{s,m:cut(q.get('utm_medium'),40),c:cut(q.get('utm_campaign'),60),lp:cut(location.pathname,80),t:Date.now()}:null; }
function srcData(){ try{ const d=JSON.parse(localStorage.getItem(SRC_KEY)||sessionStorage.getItem(SRC_KEY)||'null'); return d&&d.first&&Date.now()-d.first.t<30*864e5?d:null; }catch(e){ return null; } }
{ const cur=srcNow(); let d=srcData()||{first:null,last:null};
  if(!d.first||(d.first.s==='直接'&&cur)) d.first=cur||{s:'直接（ブックマーク・URL入力など）',m:'',c:'',lp:location.pathname.slice(0,80),t:Date.now()};
  if(cur) d.last=cur;
  try{ store().setItem(SRC_KEY,JSON.stringify(d)); }catch(e){} }
/* Google Analytics 4, same rule as loadGA() in uridoki.html: only for visitors who accepted all cookies.
   Skipped when the page has already loaded it (/upgrade18/ has its own loader). */
const GA_ID='G-GJCHT41QT0';
function loadGA(){ if(!consentAll()||window.gtag) return; window.dataLayer=window.dataLayer||[]; window.gtag=function(){ window.dataLayer.push(arguments); }; window.gtag('js',new Date()); window.gtag('config',GA_ID,{anonymize_ip:true});
  const s=document.createElement('script'); s.async=true; s.src='https://www.googletagmanager.com/gtag/js?id='+GA_ID; document.head.appendChild(s); }
loadGA();

/* Cookie banner on the worker's pages: same text, choices and storage key as #ckBar in uridoki.html (keep them in step).
   Not on /upgrade18/, which is its own page. */
const consent=()=>{ try{ return localStorage.getItem('kaitori-consent')||''; }catch(e){ return 'off'; } };   // storage blocked: the choice could not be kept, so do not ask
function showBar(){
  if(consent()||document.getElementById('ckBar')) return;
  const css=document.createElement('style');
  css.textContent='.ckb{position:fixed;left:50%;bottom:16px;z-index:20;transform:translateX(-50%);width:min(860px,calc(100% - 24px));display:flex;flex-wrap:wrap;align-items:center;gap:10px 16px;padding:14px 18px;border-radius:16px;background:#fff;color:#1E2A3B;border:1px solid #D5DEEA;box-shadow:0 18px 40px -16px rgba(15,23,42,.45)}.ckb p{flex:1;min-width:min(260px,100%);margin:0;font-size:13px;line-height:1.7}.ckb b{display:block;font-size:14px}.ckb a{color:#1D4ED8;text-decoration:underline;margin-left:4px}.ckb div{display:flex;gap:8px}.ckb button{font:inherit;font-size:14px;font-weight:700;min-height:44px;padding:8px 18px;border-radius:999px;border:1px solid #16233A;background:#fff;color:#16233A;cursor:pointer}.ckb #ckAll{background:#16233A;color:#fff}.ckb button:focus-visible,.ckb a:focus-visible{outline:3px solid #60A5FA;outline-offset:2px}body:has(.ckb) .lfab{display:none}@media(max-width:600px){.ckb{bottom:8px;padding:12px 14px}.ckb p{font-size:12px;line-height:1.6;min-width:100%}.ckb div{width:100%}.ckb button{flex:1;padding:8px 10px}}@media print{.ckb{display:none}}';
  const bar=document.createElement('div'); bar.className='ckb'; bar.id='ckBar'; bar.setAttribute('role','region'); bar.setAttribute('aria-label','Cookieの使用について');
  bar.innerHTML='<p><b>Cookieの使用について</b>当サイトでは、お気に入り・表示設定・ログイン状態の保存のためにCookie等（ブラウザの保存機能）を使用します。「同意する」を選ぶと、アクセス解析（Googleアナリティクス）にも使用します。広告には使用しません。<a href="/cookie/">Cookieポリシー</a></p><div><button type="button" id="ckMin">必要なもののみ</button><button type="button" id="ckAll">同意する</button></div>';
  const choose=v=>{ try{ localStorage.setItem('kaitori-consent',v); }catch(e){} bar.remove(); css.remove(); loadGA(); };
  bar.querySelector('#ckMin').onclick=()=>choose('essential'); bar.querySelector('#ckAll').onclick=()=>choose('all');
  document.head.appendChild(css); document.body.appendChild(bar);
}
if(!location.pathname.startsWith('/upgrade18')) setTimeout(showBar,2600);
})();
