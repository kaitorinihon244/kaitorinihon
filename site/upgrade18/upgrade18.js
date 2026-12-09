/* /upgrade18/ — trade-in calculator for the iPhone 18 Pro campaign.
   The price table in index.html is the only source of prices: each <tr> carries data-model, data-storage and data-buy,
   each target <th> carries data-target, data-name and data-price. Change prices there; this script reads them. */
(function(){
  'use strict';
  var $ = function(s){ return document.querySelector(s); };
  var yen = function(n){ return '¥' + n.toLocaleString('en-US'); };

  var models = [].map.call(document.querySelectorAll('#tbl tbody tr'), function(tr){
    return { model: tr.dataset.model, storage: tr.dataset.storage, buy: +tr.dataset.buy, tr: tr };
  });
  var targets = [].map.call(document.querySelectorAll('#tbl thead th[data-target]'), function(th){
    return { id: th.dataset.target, name: th.dataset.name, price: +th.dataset.price };
  });
  if(!models.length || !targets.length) return;

  /* ?m=16promax&t=max preselects (for ads that link to one model); default = first row, 18 Pro */
  var slug = function(s){ return s.toLowerCase().replace(/iphone/g,'').replace(/[^a-z0-9]/g,''); };
  var qs = new URLSearchParams(location.search);
  var mi = Math.max(0, models.findIndex(function(m){ return slug(m.model) === slug(qs.get('m') || ''); }));
  var ti = Math.max(0, targets.findIndex(function(t){ return t.id === qs.get('t'); }));

  var sel = $('#model');
  models.forEach(function(m, i){
    var o = document.createElement('option'); o.value = i; o.textContent = m.model + ' ' + m.storage; sel.appendChild(o);
  });
  sel.value = mi;

  var seg = $('#target');
  var btns = targets.map(function(t, i){
    var b = document.createElement('button'); b.type = 'button';
    b.innerHTML = t.name.replace(/ 256GB$/, '') + '<small>256GB ' + yen(t.price) + '</small>';
    b.addEventListener('click', function(){ ti = i; draw(); track('upgrade18_target', { target: t.id }); });
    seg.appendChild(b); return b;
  });

  sel.addEventListener('change', function(){ mi = +sel.value; draw(); track('upgrade18_model', { model: cur().m.model }); });

  function cur(){ return { m: models[mi], t: targets[ti] }; }

  function draw(){
    var c = cur(), d = c.t.price - c.m.buy, big = $('#rBig');
    btns.forEach(function(b, i){ b.setAttribute('aria-pressed', i === ti ? 'true' : 'false'); });
    models.forEach(function(m, i){ m.tr.classList.toggle('hl', i === mi); });
    if(d <= 0){
      $('#rLine').textContent = '差額なし・お客様へのお支払い（目安）';
      big.textContent = yen(-d) + ' お受け取り'; big.classList.add('get');
    } else {
      $('#rLine').textContent = 'お支払いの差額（目安）';
      big.textContent = '＋' + yen(d); big.classList.remove('get');
    }
    $('#rBd').innerHTML = c.t.name + ' <b>' + yen(c.t.price) + '</b> − ' + c.m.model + ' ' + c.m.storage + ' 下取り <b>' + yen(c.m.buy) + '</b>';
  }

  function message(){
    var c = cur(), d = c.t.price - c.m.buy;
    return '【iPhone 18 下取りキャンペーン】\n'
      + '下取り機種：' + c.m.model + ' ' + c.m.storage + '\n'
      + '乗り換え先：' + c.t.name + '\n'
      + 'サイトの目安：' + (d <= 0 ? yen(-d) + ' お受け取り' : '差額 ＋' + yen(d)) + '\n'
      + '状態（傷・バッテリー状態など）：\n'
      + 'ご希望（来店する店舗と日時 / 郵送）：';
  }

  var toastT;
  function toast(t){ var el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(function(){ el.classList.remove('on'); }, 3500); }

  /* LINE buttons: copy the prepared message (best effort), record the click, then open LINE */
  document.querySelectorAll('[data-line]').forEach(function(a){
    a.addEventListener('click', function(){
      var c = cur();
      track('upgrade18_line', { model: c.m.model + ' ' + c.m.storage, target: c.t.id, place: a.id || a.parentNode.id || 'header' });
      if(navigator.clipboard && navigator.clipboard.writeText){
        navigator.clipboard.writeText(message()).then(function(){ toast('メッセージをコピーしました。LINEのトークに貼り付けて送ってください。'); }, function(){});
      }
    });
  });

  /* sticky LINE button on phones once the calculator is out of view */
  var sticky = $('#sticky'), calc = $('#calc');
  if('IntersectionObserver' in window){
    new IntersectionObserver(function(es){ sticky.classList.toggle('on', !es[0].isIntersecting); }).observe(calc);
  }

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

  draw();
})();
