# 買取日本 (Kaitorinihon) — project notes for Claude

Buyback and sales website for 株式会社ROYAL JAPAN. Live at https://kaitorinihon.jp/ . No passwords, tokens or keys are stored in this repo; the owner signs in to every account themself.

## Layout
- `uridoki.html` — the whole single-page site (HTML, CSS, JS). Source of truth.
- `work/site.json` — all site content (texts, products, news, campaigns, stores, FAQ). Served as `/data/site.json`.
- `work/i18n/` — translations for en, zh-hant, ko, bn, si, ne. `keys.json` is append-only; `tr/<code>.tsv` lines are `index|first 2 chars|translation`; digits become `{0}`,`{1}`… Validate with `node work/i18n-build.js <root> en zh-hant ko bn si ne`.
- `work/seo-build.js` — home page head, structured data, server-HTML blocks (today's prices, footer facts), robots.txt, 404, and `data/catalog.json` (run by the build). `work/catalog-build.js` makes the catalogue (models, slugs, stores, FAQ, texts).
- `work/_worker.js` — Cloudflare Pages worker that makes, on request and cached for minutes: the home page's live prices, `/kaitori/`, `/kaitori/<category>/`, `/kaitori/<category>/<model>/`, `/shops/…`, `/company/`, `/faq/`, `/contact/`, `/terms/`, `/privacy/`, `/cookie/`, `/kaitori/flow/`, `/kaitori/notes/`, `/shop/…` and `/sitemap.xml`. Maker pages `/kaitori/brand/<galaxy|xperia|aquos|pixel|arrows|oppo|xiaomi|motorola|macbook-air|macbook-pro>/` (list `BRANDS`; models matched by name, all carriers) are linked from every page's "メーカー・機種から探す" block and the home price block. Model pages show 状態・ランクの目安 and same-series links. Guide `/kaitori/guide/takaku-uru/`. iPhone series pages `/kaitori/iphone18/` … `/kaitori/iphone11/`, `/kaitori/iphone-se/` (list `IPHONE_SERIES`, grouped by the catalogue's `se`; iPhone 17 page also holds Air and 17e, iPhone 16 holds 16e) for searches like "iPhone17 買取"; model pages' breadcrumb goes through them. Prices come from Supabase `web_buyback_prices` when it has rows, else the relay feed. The worker keeps the last good prices (memory + edge cache key `/__px`, 7 days) and never falls back to the build's prices while it has them; pages made from build prices are not cached. It serves them as `/data/prices.json` and puts them into the home page as `<script type="application/json" id="px-now">`; the page script (`pxInline()` / `fetchPrices()` in uridoki.html) uses that copy first, then `/data/prices.json`, then the relay, and retries a failed try instead of keeping the build's prices. Stock comes only from `web_products_for_sale`. Paths the worker serves are listed in `_routes.json` (written by `build-site.ps1`).
- Old addresses: `/pricelist/…` and `/index.php/pricelist/…` (the previous site, still in Google) are sent with a 301 to the matching page by `oldPriceTarget()` in `work/_worker.js`; no match = 404.
- `work/make-webp.js` — makes `img/*.webp` and `img/meta.json` (needs the sharp package; run only when images change).
- `work/build-site.ps1` — builds `site/` and `kaitori-site.zip`.
- `relay/*.gs` — Google Apps Script relay (orders, Telegram, emails, prices). `relay/SETUP.md` explains it.
- `site/` — build output (committed). `kaitori-site.zip` is not committed.

## Build and preview
```
powershell -NoProfile -ExecutionPolicy Bypass -File work/build-site.ps1 -Root "<absolute path of this folder>"
```
Local preview: `.claude/launch.json`, server name `kaitori` (port 8766). The preview serves `uridoki.html` and `work/site.json`; translations and the `/shop` worker are not served locally.

## Deploying
- **Site → Cloudflare Pages** (project `kaitorinihon`, Production): automatic. After rebuilding, commit `site/` and push to `main`; the GitHub Action `.github/workflows/deploy.yml` uploads `site/` (it needs the repository secret `CLOUDFLARE_API_TOKEN`, created by the owner). Check the Actions tab and https://kaitorinihon.jp/ afterwards. Manual fallback: dash.cloudflare.com → Workers & Pages → kaitorinihon → Create deployment → upload `kaitori-site.zip` (includes `_worker.js` and `_routes.json`) → Save and deploy.
- **Relay → Apps Script** (project 買取日本 受付リレー): edit `Code.gs`, `Untitled.gs` (= Bot.gs), `Member.gs`, `Prices.gs`; Deploy → Manage deployments → pencil → Version: New version → Deploy. Same web-app URL stays. Keep `relay/*.gs` in sync with what is deployed.
- **Claude artifact** `36b4ef68-4bfc-46d3-b29d-724b03867a41` (public, https://claude.ai/artifact/7kpFiP6j2thVvCtGQrXHH2): published from files: `index.html` (= uridoki.html), `data/site.json`, `data/i18n/*.json`. Forms, stock and analytics cannot work inside the artifact sandbox.
- GitHub: `kaitorinihon244/kaitorinihon`, branch `main`.

## Integrations
- Supabase `https://vqfreyiveytlolsaaypy.supabase.co`, publishable key `sb_publishable_yqJcfi5QUeOzV7f8eucjFA_A9cVHAvH` (public; header `apikey`, not Bearer). Views `web_products_for_sale`, `web_buyback_prices`, `web_shops`; RPC `submit_buyback_request`. Stock rule: model+storage in `web_products_for_sale` → 在庫あり with its `selling_price`; otherwise 7日以内にお届け with the site price. Never show 在庫なし. Out-of-stock iPhones say 48時間以内にお届け; every other out-of-stock model says 7日以内にお届け (`waitTxt()` in uridoki.html, same wording in the relay order mails). Hide prices above ¥500,000 or below ¥1,000.
- Google Analytics 4 `G-GJCHT41QT0`, loaded only after the visitor accepts cookies. Search Console and Bing Webmaster are set up (Bing tag in the home page head).
- Telegram: new buyback applications carry ✅確認 / 📦商品到着 or 🚶ご来店 / 🏁完了 buttons (relay Bot.gs `orderKeyboard_`, read by `pollTelegram`).
- Points (1pt = ¥1): each member has a referral link `/?ref=KN…`; a friend's completed 買取 (支払済・完了) or purchase (発送済・受取済) gives both `POINT_REFERRAL` points (default 500, 0 = off). Only the friend's first transaction counts, of `POINT_MIN` yen or more (default 5000); same email, phone or bank account as the member earns nothing. Each member's code (`KN` + 8 hex, from `refCode_`) never changes; it can be typed into the 紹介コード field of the buyback and purchase forms (`#fRef`, `#byRef`, `refVal()`) or arrive by link. After the first order, every later completed order of the same friend (matched by email through the ledger's 紹介特典 row, `introducerOf_`) pays the introducer `POINT_REPEAT` points (default = `POINT_REFERRAL`; 0 = off) as 紹介（継続）; the friend's own bonus is once. The header ポイント button (`#ptBtn`) is always shown; guests see the sign-up promo. Ledger in the relay tab ポイント; logic in relay Member.gs. Points confirm only when status is changed by Telegram button or command, not by editing the sheet.
- Mail marketing and history: relay `Promo.gs` keeps the tab 顧客リスト (every email that ordered, bought, asked or joined, rebuilt each morning), 配信設定 (who agreed: 確認待ち / 配信中 / 停止) and 配信 (campaigns: set 状態 テスト送信 → 送信; 対象 全員/買取経験者/購入経験者/会員; 予約日時) with 配信ログ. Only people who agreed get mail (checkbox `#fPromo` / `#byPromo` in the forms → confirmation mail first, or the switch `#acPromo` on マイページ); every mail has the stop link (`?promo=unsub&e=&t=` handled in uridoki.html). Run `setupPromoTrigger()` once in Apps Script. マイページ shows the full 取引履歴 (買取 + 購入, with points earned / pending / used per order); points still confirm only on staff status change.
- Receipt printer (main office, Epson Server Direct Print): every new order is queued in the relay tab プリント; the printer polls `https://kaitorinihon.jp/print/<PRINT_KEY>` (worker `printEndpoint`, relay `printApi_`); key made by `createPrintKey()`, kept only in Script properties. See relay/SETUP.md.
- 流入元 (order source): uridoki.html `srcNow()/srcText()` keeps the first real source for 30 days (utm_source, gclid/fbclid/ttclid, or the referrer: Google検索, Instagram, X, LINE, TikTok, AI検索 …) plus the landing page, and `relaySend` / the 相談 form send it as `src`. The worker pages and /upgrade18/ load `/src.js` (work/src.js, same logic) so the source survives browsing price pages first. Relay `Source.gs` writes it to column 24 of 注文, 22 of 販売注文, 14 of the 相談 sheet, adds 📍 流入元 to staff Telegram/mail (never customer mail) and rebuilds the tab 流入元集計 after every order. `gaOrder()` sends GA4 `generate_lead` / `purchase` (consented visitors only). Social links should carry `?utm_source=instagram|x|line|tiktok|gbp&utm_campaign=…`.
- Relay Script properties (Telegram, NOTIFY_EMAIL, ID_PHOTO_REQUIRED, REVIEW_URL …) live only in Apps Script project settings.

## Business facts used on the site
- Hours 10:00–17:00 every day. Licence 東京都公安委員会 第305501407894号.
- Stores: 池袋店, 新宿1号店, 新大久保店 (was 新宿2号店), 鶴見店. Phone numbers and Google Maps links are in `work/site.json` (`stores`). Google ratings per store are stored there (`rating`, `reviews`).
- Repair booking was removed on purpose (the owner has another site for it). The 高校生限定キャンペーン news post must stay.

## Working rules
- The user signs in to Cloudflare, Google and other accounts in their own browser. Never ask for or enter passwords or tokens, and never paste them into chat.
- Do not submit real buyback or order forms for testing without asking: they send real email, Telegram and sheet rows.
- After changing `uridoki.html` or `work/site.json`, rebuild, commit, push, then upload `kaitori-site.zip`. Keep translations in step when Japanese text changes.
- Public data files contain no secrets. Do not add any.
