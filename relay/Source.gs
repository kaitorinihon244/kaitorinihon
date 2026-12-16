/* ---------- 流入元 (where the customer came from) ----------
   The site sends `src` with every order: e.g. "Google検索／入口: /kaitori/iphone17/" or "Instagram／キャンペーン: dec-reel／入口: /".
   It goes in its own column of each tab (after all existing columns), in the staff Telegram / mail (never in customer mail),
   and the tab 流入元集計 counts orders per source per month. */
const SRC_COL = { '注文': 24, '販売注文': 22, consult: 14 };

function srcIn_(b) {
  return String((b && b.src) || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 300) || '不明（記録前のページから送信）';
}
// row padded to the source column, source last
function withSrc_(row, col, src) {
  const r = row.slice(0, col - 1);
  while (r.length < col - 1) r.push('');
  r.push(src);
  return r;
}
function srcHeader_(sh, col) {
  try { if (sh.getRange(1, col).getValue() !== '流入元') sh.getRange(1, col).setValue('流入元').setFontWeight('bold'); } catch (err) { console.error('src header', err); }
}
const srcMain_ = function (s) { return String(s || '不明').split('／')[0].replace(/（.*$/, '') || '不明'; };

// 流入元集計: one row per month and source, counts of 買取申込 / 販売注文 / 相談 and the amounts (上限・合計)
function sourceStats_() {
  try {
    const book = book_();
    const months = {};
    const add = function (when, src, kind, amount) {
      const m = String(when instanceof Date ? Utilities.formatDate(when, 'Asia/Tokyo', 'yyyy/MM') : when).slice(0, 7);
      if (!/^\d{4}\/\d{2}$/.test(m)) return;
      const k = m + '\t' + srcMain_(src);
      const x = months[k] || (months[k] = { order: 0, sale: 0, consult: 0, orderYen: 0, saleYen: 0 });
      x[kind]++; if (kind === 'order') x.orderYen += Number(amount) || 0; if (kind === 'sale') x.saleYen += Number(amount) || 0;
    };
    const read = function (sh, col, kind, amountCol) {
      if (!sh || sh.getLastRow() < 2 || sh.getLastColumn() < col) return;
      sh.getRange(2, 1, sh.getLastRow() - 1, col).getValues().forEach(function (r) {
        if (!r[0] || !r[col - 1]) return;   // orders from before tracking started are left out
        add(r[1], r[col - 1], kind, amountCol ? r[amountCol - 1] : 0);
      });
    };
    read(book.getSheetByName('注文'), SRC_COL['注文'], 'order', 12);
    read(book.getSheetByName('販売注文'), SRC_COL['販売注文'], 'sale', 13);
    read(sheet_(), SRC_COL.consult, 'consult', 0);
    const rows = Object.keys(months).sort().reverse().map(function (k) {
      const p = k.split('\t'), x = months[k];
      return [p[0], p[1], x.order + x.sale + x.consult, x.order, x.orderYen, x.sale, x.saleYen, x.consult];
    });
    let sh = book.getSheetByName('流入元集計');
    if (!sh) sh = book.insertSheet('流入元集計');
    sh.clearContents();
    const head = ['月', '流入元', '合計件数', '買取申込', '買取申込（上限合計）', '販売注文', '販売注文（合計）', '相談'];
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
    if (rows.length) sh.getRange(2, 1, rows.length, head.length).setValues(rows);
    sh.getRange(rows.length + 3, 1).setValue('毎回の注文で自動更新。流入元の詳しい内容（キャンペーン・入口ページ）は各タブの「流入元」列にあります。');
    sh.setFrozenRows(1);
  } catch (err) { console.error('source stats', err); }
}
