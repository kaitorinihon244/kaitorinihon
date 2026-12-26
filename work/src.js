/* 買取日本: remembers where a visitor came from (流入元) on the price pages, the same way the home page does,
   so an order placed after browsing /kaitori/… still shows Google検索 / Instagram / LINE … (see srcNow in uridoki.html) */
(function(){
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
if(consentAll()&&!window.gtag){ window.dataLayer=window.dataLayer||[]; window.gtag=function(){ window.dataLayer.push(arguments); }; window.gtag('js',new Date()); window.gtag('config',GA_ID,{anonymize_ip:true});
  const s=document.createElement('script'); s.async=true; s.src='https://www.googletagmanager.com/gtag/js?id='+GA_ID; document.head.appendChild(s); }
})();
