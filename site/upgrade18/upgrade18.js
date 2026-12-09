/* /upgrade18/ — step-by-step trade-in flow for the iPhone 18 campaign.
   Steps: 1 pick your phone and storage → 2 see the buyback price → 3 pick 18 Pro / Pro Max → 4 pay the difference once → LINE / visit.
   Buyback prices: the table rows in index.html at first, then every storage from /data/site.json (used price), then the
   stock system's live prices (Supabase web_buyback_prices, best used grade) — the same rule as the main page.
   iPhone 18 prices: data-* on the table's <th data-target>.
   ?m=16promax&s=1tb opens step 2 for that phone; add &t=pro or &t=max to open step 4. */
(function(){
  'use strict';
  var $ = function(s){ return document.querySelector(s); };
  var $$ = function(s){ return [].slice.call(document.querySelectorAll(s)); };
  var yen = function(n){ return '¥' + n.toLocaleString('en-US'); };
  var img = function(k){ return '/img/' + k + '.webp'; };

  var key = function(x){ return String(x || '').toLowerCase().replace(/[\s　()（）\[\]【】・\-_/]/g, ''); };
  var GB = function(x){ var m = /(\d+)\s*(GB|TB)/i.exec(x || ''); return m ? +m[1] * (/t/i.test(m[2]) ? 1024 : 1) : 0; };
  var SB = 'https://vqfreyiveytlolsaaypy.supabase.co/rest/v1/', SB_KEY = 'sb_publishable_yqJcfi5QUeOzV7f8eucjFA_A9cVHAvH';
  /* campaign models in display order, with their photo */
  var ORDER = [
    ['iPhone 17 Pro Max','iphone17pro'],['iPhone 17 Pro','iphone17pro'],['iPhone 17','iphone17'],['iPhone Air','iphoneair'],['iPhone 17e','iphone17'],
    ['iPhone 16 Pro Max','iphone16pro'],['iPhone 16 Pro','iphone16pro'],['iPhone 16 Plus','iphone16'],['iPhone 16','iphone16'],['iPhone 16e','iphone16e'],
    ['iPhone 15 Pro Max','iphone15pro'],['iPhone 15 Pro','iphone15pro'],['iPhone 15 Plus','iphone15'],['iPhone 15','iphone15']
  ];
  /* one entry per model + storage, biggest storage first; prices: table rows now, then /data/site.json, then live */
  function build(listFor){
    var out = [];
    ORDER.forEach(function(o){
      listFor(o[0]).filter(function(x){ return x.buy > 0; }).sort(function(a, b){ return GB(b.storage) - GB(a.storage); })
        .forEach(function(x){ out.push({ model: o[0], storage: x.storage, buy: x.buy, img: o[1] }); });
    });
    return out;
  }
  function fromTable(){
    var by = {};
    $$('#tbl tbody tr').forEach(function(tr){ if(tr.dataset.model) (by[tr.dataset.model] = by[tr.dataset.model] || []).push({ storage: tr.dataset.storage, buy: +tr.dataset.buy }); });
    return build(function(n){ return by[n] || []; });
  }
  function fromSite(site){
    var by = {};
    (site.products || []).forEach(function(p){
      var n = String(p.n || ''), st = (/\s(\d+\s*(?:GB|TB))$/i.exec(n) || [])[1];
      if(!st || /赤ロム/.test(n) || !(+p.used > 0)) return;
      var base = n.slice(0, n.length - st.length).trim();
      (by[base] = by[base] || []).push({ storage: st.replace(/\s/g, ''), buy: +p.used });
    });
    return build(function(n){ return by[n] || []; });
  }
  function applyLive(rows){
    if(!Array.isArray(rows) || !rows.length) return false;
    var by = {}, changed = false;
    rows.forEach(function(r){ var k = key((r.model || '') + ' ' + (r.storage || '')); (by[k] = by[k] || {})[r.grade] = Number(r.price) || 0; });
    models.forEach(function(m){
      var g = by[key(m.model + ' ' + m.storage)]; if(!g) return;
      var u = g.used_a > 0 ? g.used_a : g.used_b > 0 ? g.used_b : g.used_c > 0 ? g.used_c : 0;
      if(u && u !== m.buy){ m.buy = u; changed = true; }
    });
    return changed;
  }

  var models = fromTable();
  var targets = $$('#tbl thead th[data-target]').map(function(th){
    return { id: th.dataset.target, name: th.dataset.name, storage: th.dataset.storage, price: +th.dataset.price };
  });
  if(!models.length || !targets.length) return;

  var mi = -1, ti = -1, step = 1;

  /* step 1: a card per model, a price button per storage */
  function drawTiles(){
    var tiles = $('#tiles'), last = '', card = null, row = null, lastModel = ''; tiles.innerHTML = '';
    models.forEach(function(m, i){
      var ser = (/iPhone (\d+)/.exec(m.model) || [,'17'])[1];
      if(ser !== last){ last = ser; var h = document.createElement('p'); h.className = 'series'; h.textContent = 'iPhone ' + ser + ' シリーズ'; tiles.appendChild(h); }
      if(m.model !== lastModel){
        lastModel = m.model; card = document.createElement('div'); card.className = 'mcard';
        card.innerHTML = '<img src="' + img(m.img) + '" alt="" width="56" height="56" loading="lazy"><b>' + m.model + '</b>';
        row = document.createElement('div'); row.className = 'srow'; card.appendChild(row); tiles.appendChild(card);
      }
      var b = document.createElement('button'); b.type = 'button'; b.className = 'sbtn';
      b.innerHTML = '<small>' + m.storage + '</small><span>' + yen(m.buy) + '</span>';
      b.setAttribute('aria-label', m.model + ' ' + m.storage + ' 買取 ' + yen(m.buy));
      b.addEventListener('click', function(){ mi = i; ti = -1; track('upgrade18_model', { model: m.model + ' ' + m.storage }); go(2); });
      row.appendChild(b);
    });
  }

  /* the full table at the bottom: every model and storage */
  function drawTable(){
    $('#tbl tbody').innerHTML = models.map(function(m){
      return '<tr><th scope="row">' + m.model + ' <small>' + m.storage + '</small></th><td class="num">' + yen(m.buy) + '</td>'
        + targets.map(function(t){ var d = t.price - m.buy; return '<td class="num">' + (d <= 0 ? '<span class="get">' + yen(-d) + ' お受け取り</span>' : '＋' + yen(d)) + '</td>'; }).join('') + '</tr>';
    }).join('');
  }
  drawTiles();

  /* step 3 cards (filled per model) */
  function drawTargets(){
    var m = models[mi], box = $('#targets'); box.innerHTML = '';
    $('#tSub').textContent = m.model + ' ' + m.storage + ' を ' + yen(m.buy) + ' で下取りした場合の差額';
    targets.forEach(function(t, i){
      var d = t.price - m.buy, b = document.createElement('button'); b.type = 'button'; b.className = 'tcard';
      b.innerHTML = '<img src="/img/iphone18pro.webp" alt="" width="110" height="110"><b>' + t.name.replace('iPhone ', '') + '</b><small>' + t.storage + ' 新品 ' + yen(t.price) + '</small>'
        + '<span class="payl">' + (d <= 0 ? 'お受け取り' : '差額（一括）') + '</span><span class="pay' + (d <= 0 ? ' get' : '') + '">' + (d <= 0 ? yen(-d) : '＋' + yen(d)) + '</span>';
      b.addEventListener('click', function(){ ti = i; track('upgrade18_target', { target: t.id }); go(4); });
      box.appendChild(b);
    });
  }

  function draw(){
    var m = models[mi], t = targets[ti];
    if(m){
      $('#sImg').src = img(m.img); $('#sModel').textContent = m.model + ' ' + m.storage; $('#sBuy').textContent = yen(m.buy);
    }
    if(m && t){
      var d = t.price - m.buy;
      $('#fT').textContent = t.name + ' ' + t.storage + '（新品）'; $('#fTp').textContent = yen(t.price);
      $('#fM').textContent = m.model + ' ' + m.storage + ' 下取り'; $('#fMp').textContent = '−' + yen(m.buy);
      $('#fL').textContent = d <= 0 ? '差額なし・お客様へお支払い（目安）' : '一括払いの差額（目安）';
      var p = $('#fPay'); p.textContent = d <= 0 ? yen(-d) + ' お受け取り' : yen(d); p.classList.toggle('get', d <= 0);
    }
  }

  function go(n, quiet){
    if(n >= 2 && mi < 0) n = 1;
    if(n >= 4 && ti < 0) n = 3;
    step = n;
    if(n === 3) drawTargets();
    draw();
    $$('.step').forEach(function(s){ s.classList.toggle('on', +s.dataset.step === n); });
    $$('.prog li').forEach(function(li){ var s = +li.dataset.s; li.classList.toggle('on', s === n); li.classList.toggle('done', s < n); });
    if(!quiet){
      var w = $('#wiz'), top = w.getBoundingClientRect().top + window.scrollY - 66;
      if(Math.abs(window.scrollY - top) > 40) window.scrollTo({ top: top, behavior: 'smooth' });
      var h = $('.step.on .q'); if(h){ h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
    }
  }
  $$('[data-go]').forEach(function(b){ b.addEventListener('click', function(){ go(+b.dataset.go); }); });

  /* deep links from ads: ?m=16promax&s=1tb&t=pro (storage optional: biggest first) */
  var slug = function(x){ return (x || '').toLowerCase().replace(/iphone/g, '').replace(/[^a-z0-9]/g, ''); };
  var qs = new URLSearchParams(location.search), picked = false;
  function pick(){
    if(!qs.get('m') || picked) return;
    var want = (qs.get('s') || '').toLowerCase();
    mi = models.findIndex(function(m){ return slug(m.model) === slug(qs.get('m')) && (!want || m.storage.toLowerCase() === want); });
    if(mi < 0) mi = models.findIndex(function(m){ return slug(m.model) === slug(qs.get('m')); });
    ti = targets.findIndex(function(t){ return t.id === qs.get('t'); });
  }
  pick(); go(mi < 0 ? 1 : qs.get('m') && ti >= 0 ? 4 : qs.get('m') ? 2 : 1, true);

  /* fuller prices: the site's data (all storages), then the stock system's live prices; keep what the visitor chose */
  function refresh(list){
    var keep = mi >= 0 ? models[mi] : null;
    if(list) models = list;
    drawTiles(); drawTable();
    if(keep){ mi = models.findIndex(function(m){ return m.model === keep.model && m.storage === keep.storage; }); }
    if(!picked) pick();
    go(mi < 0 ? 1 : step, true);
  }
  $('#tiles').addEventListener('click', function(){ picked = true; }, true);
  fetch('/data/site.json', { cache: 'no-cache' }).then(function(r){ return r.ok ? r.json() : null; }).then(function(site){
    var list = site ? fromSite(site) : [];
    if(list.length >= 13) refresh(list);
    return fetch(SB + 'web_buyback_prices?select=model,storage,grade,price&limit=5000', { headers: { apikey: SB_KEY } });
  }).then(function(r){ return r && r.ok ? r.json() : null; }).then(function(rows){
    if(rows && applyLive(rows)) refresh(null);
  }).catch(function(){});

  /* LINE message: what they picked, so staff can quote quickly */
  function message(place){
    var m = models[mi], t = targets[ti], L = ['【iPhone 18 下取り機種変更】'];
    if(m) L.push('下取り機種：' + m.model + ' ' + m.storage + '（サイト表示 最大' + yen(m.buy) + '）');
    if(t) L.push('乗り換え先：' + t.name + ' ' + t.storage);
    if(m && t){ var d = t.price - m.buy; L.push('サイトの目安：' + (d <= 0 ? yen(-d) + ' お受け取り' : '差額 ' + yen(d) + '（一括）')); }
    if(place === 'sell-only') L.push('（買取のみ希望）');
    L.push('状態（傷・バッテリー状態など）：', '他店の査定額（あれば）：', 'ご希望（来店する店舗と日時 / 郵送）：');
    return L.join('\n');
  }

  var toastT;
  function toast(t){ var el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(function(){ el.classList.remove('on'); }, 3500); }

  $$('[data-line]').forEach(function(a){
    a.addEventListener('click', function(){
      var m = models[mi], t = targets[ti], place = a.dataset.line;
      track('upgrade18_line', { place: place, step: step, model: m ? m.model + ' ' + m.storage : '', target: t ? t.id : '' });
      if(mi >= 0 && navigator.clipboard && navigator.clipboard.writeText){
        navigator.clipboard.writeText(message(place)).then(function(){ toast('メッセージをコピーしました。LINEのトークに貼り付けて送ってください。'); }, function(){});
      }
    });
  });

  /* Google Analytics 4: same rule as the main site — only after the visitor accepted all cookies there */
  var GA_ID = 'G-GJCHT41QT0', gaOn = false;
  function consentAll(){ try{ return localStorage.getItem('kaitori-consent') === 'all'; }catch(e){ return false; } }
  function loadGA(){
    if(gaOn || !consentAll()) return; gaOn = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function(){ window.dataLayer.push(arguments); };
    gtag('js', new Date()); gtag('config', GA_ID, { anonymize_ip: true });
    var s = document.createElement('script'); s.async = true; s.src = 'https://www.googletagmanager.com/gtag/js?id=' + GA_ID; document.head.appendChild(s);
  }
  function track(name, params){ if(gaOn && window.gtag) gtag('event', name, params || {}); }
  loadGA();
})();
