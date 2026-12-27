# Request relay setup (Gmail + Telegram + receipt)

**Live site:** https://kaitorinihon.jp (and www), served by Cloudflare Pages project `kaitorinihon` (also at kaitorinihon.pages.dev). The domain is registered at お名前.com, which can't be transferred to Cloudflare because Cloudflare doesn't register .jp. Its nameservers point to the Cloudflare account kaitorinihon777@gmail.com (hunts/ursula), set up 9 Nov 2026. The MX record (mail.gmell.site) was kept from the old setup.

**Status (2 Nov 2026):** deployed and connected to the site. Gmail and receipts work.
Web app URL: https://script.google.com/macros/s/AKfycbxAG-kODT-6sITS7capta4vWqdATSkk-A4B3tsFSIExgvYe4Vil7yUWsDAKmHRli1kp/exec
Apps Script project: 「買取日本 受付リレー」 in the kaitorinihon777 Google account.
**To add Telegram later:** open the project, put the bot token on the `TELEGRAM_TOKEN` line of
`saveSettings` (top of the code), Ctrl+S, Run. Then message the bot in Telegram and Run once more —
the chat id is saved automatically ("Telegram is now connected"). No redeploy needed.

The site's 「写真を送って相談する」 form sends each request to this Google Apps Script.
The script emails your Gmail (photos attached), posts to your Telegram, saves the photos
to Google Drive, logs a row in a Google Sheet, and makes a printable receipt.
It runs in your own Google account, for free. About 10 minutes.

## Member sign-in (Member.gs, installed 3 Nov 2026)
Customers sign in from the header (会員登録・ログイン) with their email + a 6-digit code sent from the shop's
Gmail. No passwords are stored. Members are listed in the 会員 tab (sign-in tokens are stored only as hashes).
New sign-ups are announced in Telegram. Signed-in customers get autofill on the 買取申込 form and a マイページ
with their order/request history. Gmail's sending limit for a normal account is about 100 emails a day.

## Online sales (Bot.gs, installed 2 Nov 2026, deployment version 4)
In 販売 mode every product shows 在庫あり and can be ordered from the 購入カート (store pickup or delivery).
Orders get an `S-…` number, go to the 販売注文 tab, your Gmail and Telegram, and the customer gets a
confirmation email. Payment is bank transfer within 3 days (status starts as 入金待ち).
- **Bank details:** add a Script property `BANK_INFO` (bank, branch, account type, number, holder name,
  one per line) for the customer email, and put the same text in the site editor:
  テキスト → オンライン販売（銀行振込） → 振込先. Until then the email says the bank details will follow.
- Statuses for S- orders: 入金待ち → 入金確認 → 発送済 / 受取済, or キャンセル (`/status S-261102-1234 入金確認`).
- The 20:00 summary lists unpaid orders and any past their payment deadline.

## Orders & stock bot (Bot.gs, installed 2 Nov 2026)
The project has a second file (shown as `Untitled.gs` in the editor) with the order/stock bot.
Triggers are installed (pollTelegram every minute, dailySummary at 20:00) and the sheet has 注文 and 在庫 tabs.
Once the Telegram token is saved, send the bot `/register <ADMIN_KEY>` (the ADMIN_KEY Script property; run `repairSettings` to see it in the log), then `/help`. The old receipt key no longer works for /register.

| Command | What it does |
|---|---|
| `/orders` | open orders (KT-…) and requests (RQ-…) |
| `/order KT-261102-1234` | full details |
| `/status KT-261102-1234 確認済` | change status (受付 確認済 来店待ち 到着待ち 査定中 査定済 支払済 完了 キャンセル) |
| `/in iPhone 15 Pro 256GB \| 中古A \| 115000 \| 138000 \| メモ` | add stock (name required, rest optional) |
| `/sold ST0001 [price]` | mark sold (shows profit) |
| `/stock [word]` | list in-stock items |
| `/del ST0001` | remove a mistaken entry |
| `/summary` | today's numbers (also sent automatically at 20:00) |

In-stock items (name, condition, selling price) appear on the site in 販売 mode, with an 在庫あり badge on matching products.

## 1. Create the script
1. Open https://script.google.com and sign in with the Gmail account that should receive requests.
2. Click **New project**. Rename it to `買取日本 受付リレー`.
3. Delete everything in `Code.gs`, then paste the whole contents of `relay/Code.gs` from this folder. Save (Ctrl+S).

## 2. Add the settings (kept out of the code)
1. Left menu: **Project Settings** (gear) → scroll to **Script properties** → **Add script property**.
2. Add these:

| Property | Value |
|---|---|
| `NOTIFY_EMAIL` | the Gmail address to receive requests |
| `TELEGRAM_TOKEN` | your bot's token from @BotFather (the same bot you already use is fine) |
| `TELEGRAM_CHAT_ID` | leave empty for now (step 3) |
| `RECEIPT_KEY` | any long random text, e.g. `kaitori-8f3k2m9q7x` — keeps receipt links private |
| `SHOP_NAME` | `買取日本` (optional) |

3. Click **Save script properties**.

## 3. Find your Telegram chat id
1. In Telegram, open your bot and send it any message (e.g. `hello`).
   To get requests in a group instead, add the bot to the group and send a message there.
2. Back in the script editor, choose `findTelegramChatId` in the function menu at the top and click **Run**.
   Google will ask for permission the first time: choose your account → **Advanced** → **Go to 買取日本 受付リレー** → **Allow**.
3. The log at the bottom shows `chat id: 123456789`. Put that number into the `TELEGRAM_CHAT_ID` property and save.

## 4. Deploy it
1. Click **Deploy** → **New deployment** → gear icon → **Web app**.
2. Description: `受付リレー`. **Execute as: Me**. **Who has access: Anyone**.
3. Click **Deploy**, allow access if asked, and copy the **Web app URL** (ends with `/exec`).

## 5. Test it
1. In the editor, choose `sendTest` and click **Run**. You should get a Gmail and a Telegram message,
   each with a link to the receipt. Open the receipt link and press 印刷する to check the printer.
2. Send the Web app URL to Claude (or paste it into the site editor:
   テキスト → 未掲載商品のご相談 → 受付システムのURL) and the form goes live.

## Receipt printer
Each Gmail and Telegram message has a 受付票 link: a receipt sized for 80mm paper.
Open it on the shop PC or tablet that has the receipt printer and press 印刷する.
For fully automatic printing, find the printer's model (label on the bottom or back):
- **Epson TM series** with Server Direct Print, or **Star** with CloudPRNT: the printer can
  pick up receipts from this script on its own. Send Claude the model and it can add that.
- **USB printer on a Windows PC**: a small script on that PC can print each new request.

## Changing the script later
After editing `Code.gs`, use **Deploy → Manage deployments → Edit (pencil) → Version: New version → Deploy**.
The Web app URL stays the same.

## Where things are
- Requests log: Google Drive → `買取日本 未掲載商品の相談` (Sheet; mark 対応状況 as you go)
- Photos: Google Drive → `買取日本 未掲載商品の相談（写真）` → one folder per request

## Security (3 Nov 2026, deployment version 6)
- **Spreadsheet safety:** text from the forms that starts with `= + - @` is stored as plain text, never as a formula.
- **Admin access:** `/register` needs `ADMIN_KEY` (Script property), which is not part of any link. 5 wrong tries per hour per chat.
- **Receipt links:** each link has its own signature; a forwarded link opens only that one receipt. Links made before v6 no longer open.
- **Rate limits:** per customer (email/phone): 5 orders, 5 purchases, 5 photo requests per hour; sign-in codes 6 per 6 hours per email and 40 per hour in total; customer confirmation emails 3 per address per 6 hours and 60 per hour in total; plus the overall 300 requests per hour.
- **Customer emails:** links typed into names, notes or items are removed before we email the customer.
- **Size limits:** orders/sign-in over 60 KB and photo requests over 12 MB are refused.
- **Prices:** order totals come from the customer's browser. Shop notifications say so; check the price before confirming payment or shipping.
- **Own domain:** `kaitori-site.zip` includes `_headers` (Content-Security-Policy with pinned script fingerprints, no framing, HTTPS-only, nosniff). Rebuild it with `work/build-site.ps1` after any page change, or the fingerprints will not match and the page will not run.
- `saveSettings` no longer deletes other settings.

## Stock bot and sales book (4 Nov 2026)
A second Telegram bot for stock staff. It sees stock and sales numbers only, never customer details.
- Setup: put its token on the `STOCK_BOT_TOKEN` line of `saveSettings`, Ctrl+S, Run, then restore the placeholder. Register with `/register <STOCK_KEY>` (Script property; printed by `setupStockBot`).
- Commands: `/in`, `/stock`, `/place`, `/places`, `/price`, `/sold`, `/del`, `/month`, `/model`, `/excel`, `/help`.
- **機種別集計** tab: totals per model (sold, sales, average/highest/lowest price, cost, gross). B2 = year, B3 = month (blank for the whole year).
- **売上記録** tab: one row per product model (機種名, 状態・カラー, 数量, 単価, 売上, 仕入原価, 粗利), added automatically by `/sold` (either bot) and when an S- order becomes 入金確認/発送済/受取済. キャンセル removes it. Rows can also be typed by hand.
- **月次集計** tab: live totals per month (sales, cost, gross, margin, stock in). Yellow cells (経費, メモ) are typed by hand. Change B2 to see another year.
- **Excel:** `monthlyReport` runs on the 1st at 09:00 and emails/sends last month's numbers with an .xlsx (月次集計, 機種別集計, 在庫, 売上記録 only, no customer tabs). `/excel` sends one any time.
- Link stock to an online order: `/sold ST0001 S-261104-1234` records the cost on that order instead of adding a second sale.
- These run from the saved code, so no new deployment is needed.

## Payment and customer emails (5 Nov 2026, deployment version 8)
Store pickup (deployment version 11): the customer pays at the store by cash, credit card, barcode payment and so on, with no bank details. The order starts as 来店待ち, is held for 3 days (`PAY_DAYS`), and is finished with `/status 番号 受取済`, which adds it to the sales log. `/paid` and `/ship` refuse these orders.

Out-of-stock items (deployment version 12): in 販売 mode, iPhones, Samsungs at or above `sell.stockMin` and anything on the stock sheet show 在庫あり. Everything else shows 在庫切れ・取り寄せ1〜2週間 and can still be ordered. Those orders are marked in the item lines, emails and Telegram, and staff must contact pickup customers when the item arrives.

Delivery orders (S-) are paid by bank transfer. The customer gets three emails:
1. **Order placed:** automatic, with the bank details from `BANK_INFO` and the payment deadline.
2. **Payment confirmed:** `/paid S-261105-1234 [入金額]` in the order bot. A different amount is refused and nothing is sent. `/status 番号 入金確認` does the same. The number can also be typed as it appears on the bank statement (`S2611051234`).
3. **Shipped:** `/ship S-261105-1234 ヤマト 123456789012` (ヤマト, 佐川 or 日本郵便) saves the tracking number and emails it with a tracking link. It needs payment confirmed first. A different number sends a correction email. Pickup orders have no third email: use `/status 番号 受取済`.

The order bot accepts `paid`, `ship`, `status`, `order`, `orders` and `help` with or without the slash, in any case. Each command a bot receives is written to the execution log (command and first word only).

Mail-in buyback (KT- 郵送買取) orders email the customer automatically with the order details and the shipping address (`MAIL_TO` in Bot.gs and in the page, deployment version 9). The Telegram alert says whether it was sent. The 予約承認メール is still sent by staff. In-store orders get no customer email.

Mail-in orders must include the customer's bank account (deployment version 10). The full details are only in the 注文 tab, columns P–T. Emails, Telegram alerts and `/order` show the last 4 digits. Limit who can open that sheet.

Changing the 状態 cell in the sheet by hand does not send anything. 販売注文 columns R–U hold the carrier, tracking number and when each email was sent. If an email fails, the bot says so and gives the command to resend. The stock bot never sees customer details, so these commands are on the order bot only.

## RJP codes (4 Nov 2026, deployment version 7)
Every product on the site has an RJP code (RJP-000001…). The JAN stays in the data, hidden from customers.
- **商品マスタ** tab: RJP code, model, category, JAN and buy prices, pushed from the site's data. After products or prices change, re-run it with `work/sync-master.ps1 -Site work\site.json -Key <ADMIN_KEY>` (the script has Japanese comments, so save a copy with a UTF-8 BOM if PowerShell complains). The tab is replaced on each sync; don't type into it.
- **Stock:** send one line to the stock bot, such as `RJP-000005 ブラック 新品`. `/in` is optional, the words can be in any order and `rjp5` also works. Numbers are the buy then selling price: `RJP-000005 ブラック 新品 190000 225000`. Stock has no locations, because it's shared across all stores (在庫 column K is hidden and unused). `/price ST0002 140000` changes every in-stock unit with the same code and 状態. With no buy price, 新品/未開封 and 中古 use the listed price from 商品マスタ. An unknown code is refused. Items with no code use `/in 商品名 | 状態 | 買取価格 | 販売価格 | 場所 | メモ`. 在庫 column L holds the code.
- **Sales:** 売上記録 column E and 機種別集計 column A hold the code. Online orders carry it in the item lines as `[RJP-000005] 機種名（カラー） ×1 ¥230,000`, so it also shows in order emails and Telegram.
- `/model RJP-000005` and `/stock RJP-000005` search by code. The Excel file now includes 商品マスタ.

## Automatic buying prices (19 Nov 2026, deployment version 13; every 2 hours since 19 Nov 16:11)

- `Prices.gs` downloads 1-chome.com's buying-price list every 2 hours (`autoPrices`, timer installed by `setupAutoPrices`).
  To change how often: edit `PRICE_EVERY_HOURS` at the top of Prices.gs (1, 2, 4, 6, 8 or 12), save, run `setupAutoPrices` once.
  Each run takes about 1.5 minutes of the daily Apps Script trigger time; if the Telegram bots ever stop with a quota error, raise it to 4 or 6.
  It matches our products the same way as `work/ichome-match.ps1` (JAN → name → model number with matching specs).
- Results go to the **買取価格** tab, and 商品マスタ columns E/F (the bots' listed price) follow.
- The site asks the relay for `?prices=1` when it opens and uses those prices over its own. If that fails, it keeps the prices in `site.json`.
- A price that would change by more than ×0.4–×2.5 is not changed; the Telegram summary lists it under ⚠️.
- Telegram gets a 💹 summary only when something changed.
- To stop it: Project Settings → Script properties → add `AUTO_PRICES` = `off`. Delete it (or set `on`) to resume.
- `AUTO_PRICES_LAST` shows the last good run; `AUTO_PRICES_ERROR` shows a failed download (the last good prices stay).
- First run (19 Nov 15:25): 7,043 items, 296 products matched, 17 changed, 0 skipped.

## SEO (19 Nov 2026)

- `work/build-site.ps1` runs `work/seo-build.js`, which adds the page title, canonical, social-preview tags, icons and
  structured data (company, 4 stores, FAQ) to index.html, and writes `/kaitori/` price pages (one per category),
  robots.txt, sitemap.xml and 404.html. Rebuild + upload to refresh the dated prices on those pages.
- Title/description can be overridden with `texts.seoTitle` / `texts.seoDescription` in site.json.
- www.kaitorinihon.jp → kaitorinihon.jp: Cloudflare Redirect Rule "Redirect from WWW to root" (301).
  kaitorinihon.pages.dev and www send `X-Robots-Tag: noindex` (in _headers).
- Google Search Console: Domain property kaitorinihon.jp, verified 19 Nov 2026 by DNS TXT record (google-site-verification=…, do not delete it
  in Cloudflare DNS). Sitemap submitted (21 pages). Account: kaitorinihon777@gmail.com.
- Still to do by the owner: a Google Business Profile per store.

## Languages (21 Nov 2026)

- The site is written in Japanese; the 🌐 button in the header switches to English, 繁體中文, 한국어, বাংলা, සිංහල or नेपाली
  (`?lang=en|zh-Hant|ko|bn|si|ne`). The page swaps the text in the browser from `data/i18n/<code>.json`; forms, orders,
  Telegram and staff data stay Japanese. Product names stay as they are; postal addresses stay in Japanese.
- Translations live in `work/i18n/tr/<code>.tsv` (one numbered line per text in `work/i18n/keys.json`).
  After changing Japanese text on the site:
  1. `node work/i18n-extract.js <root>` (texts in the page and site.json) and, with the local server running, open the page with
     `?lang=en`, click through, then `fetch('/__harvest',{method:'POST',body:JSON.stringify(I18N.missing())})` in the console.
  2. `node work/i18n-keys.js <root>` adds the new texts to the end of keys.json (existing numbers never move).
  3. Add a line for each new number to every .tsv, then `node work/i18n-build.js <root> en zh-hant ko bn si ne` — it checks
     every line ({0} placeholders, bold/link marks, nothing left in Japanese) and writes the .json files.
  4. Rebuild with `work/build-site.ps1` and upload.
- News and campaign posts written later in Japanese show in Japanese until they are added this way.
- Each language page names itself as canonical (`?lang=xx`) and the Japanese page lists all of them with hreflang.

## Logo (25 Nov 2026)

- Logo A (price tag): the mark is drawn in the page (`.ltag` in uridoki.html) and turns white on dark backgrounds. The four ideas and every
  platform size are in `logos/` (see logos/README.txt); icons and the share image the site serves are in `brand/` and the build copies them.
- Category price pages take their prices and date from the relay's price feed when built (site.json if the feed is down).

## Application form attached to the mail-in confirmation (26 Nov 2026; replaced on 27 Dec 2026, see below)

- Every 郵送買取 confirmation email now carries `買取日本_買取申込書.pdf` and asks the customer to print it, fill in the bank
  account and the device details (spec, IMEI, condition) as far as they know them, and put it in the parcel.
- The PDF is a file in the shop Google Drive (kaitorinihon777@gmail.com), named exactly `買取日本_買取申込書.pdf`; a copy is in `relay/`.
  The script finds it by name (and remembers its id in the property `APPLICATION_PDF_ID`).
- To change the form: upload the new PDF to Drive with the same name and move the old one to the bin.
- If the file cannot be found, the email still goes out without it (and without the paragraph about it) and Telegram shows a ⚠️.

## ID photos for mail-in sellers (26 Nov 2026, deployment version 16; confirmation email wording updated in version 17; store-visit orders show ご来店店舗 in version 18)
- Mail-in applications (郵送買取) carry 2 photos of one ID document (運転免許証 / パスポート / 在留カード / マイナンバーカード front only; photo 2 = the customer holding the front next to their face). Store applications are unchanged.
- The site shrinks each photo and sends it inside the order. The relay checks the document type, that both files are really JPEG/PNG/WebP (magic bytes) and the size, then saves them to a **private Drive folder** "買取日本 本人確認書類（非公開・共有しないでください）" (id kept in script property `ID_FOLDER_ID`; the script resets its sharing to private on every save). One sub-folder per order number, files `KT-…-1.jpg` / `-2.jpg` (no customer name in file names).
- 注文 sheet: 3 new columns on the right – 本人確認書類 / 本人確認写真 (2枚) / 写真フォルダ（非公開）(link). Photos are **never** attached to emails or sent to Telegram; the owner mail/Telegram only say the type, "写真2枚" and the folder link; the customer email confirms the document type.
- Account on send (23 Dec 2026): the forms send at once, without a login. The relay opens a free account (会員 tab) for the address in the form and gives it a KN code; the address counts as verified the first time the customer logs in with an emailed code (最終ログイン is filled then). Publish `Member.gs` and `Bot.gs` as a new version BEFORE the site. Leave `LOGIN_REQUIRED` unset. What was there before:
- Login to send (Dec 2026): the last button of both forms is ログインして申し込む / ログインして注文する; the emailed code signs the customer in and the form is sent by itself. Script property `LOGIN_REQUIRED` = `on` makes the relay refuse orders without a sign-in; set it only after that site version is live. `AUTH_PER_HOUR` (default 40) is how many login codes can be mailed per hour in total: raise it before a campaign, within the Google account's daily mail limit.
- Switch: script property `ID_PHOTO_REQUIRED` = `on` makes the photos mandatory for mail-in orders (server side). Leave it unset until the site that sends photos is live (old cached pages would otherwise be refused); if photos arrive they are always validated.
- Keep photos only as long as needed (privacy policy says 3 years); turn on 2-step verification for the shop Google account and do not share the folder.
- 27 Nov 2026: site with the ID-photo step uploaded to Cloudflare Pages; `ID_PHOTO_REQUIRED` set to `on` (photos are now mandatory for mail-in orders). To switch off, delete that property in Project Settings → Script properties.

## Inquiry auto-reply and mail from Telegram (25 Dec 2026, Reply.gs)
- New file in the Apps Script project: `Reply.gs` (paste it, save, then publish Code.gs + Bot.gs + Reply.gs together as a new version).
- **Automatic:** when someone sends a 未掲載商品の相談 with an e-mail address in the contact field the relay mails them straight away.
  - Price mail ("1点あたり ¥下限 〜 ¥上限") only when the model is found ONCE in the price list (商品マスタ + 買取価格 tab; same name and capacity, or an Apple model number such as MU8F2J/A) AND 状態 is 新品・未開封 (top = new price, low = 94 %) or 中古（傷が少ない） (top = used price, low = 65 %). Prices outside ¥1,000–¥500,000 are never quoted.
  - Every other case (開封済み・未使用, 傷・使用感あり, ジャンク, model not found or unclear) → a polite "received, we will contact you within 1 business day" mail without a price, and Telegram tells you to send the price yourself.
  - Phone / LINE contacts: nothing is sent.
  - Limits: 2 automatic mails per address per 6 hours, 40 per hour, `AUTO_REPLY_DAILY` (default 40) per day. Turn it all off: Script property `AUTO_REPLY` = `off`.
- **From Telegram** (registered chats only): `/mail RQ-261222-2155-589 本文` (or an e-mail address instead of the number) sends the text inside a professional mail (greeting by name, closing, shop details). `/quote RQ-… 6000` or `/quote RQ-… 4000-8000 補足` sends a price mail. Both answer with a copy of what was sent; 30 per hour at most.
- Everything sent is listed in the tab 返信ログ (time, number, address, kind, subject, content). The 相談 tab gets a column 自動返信.

## Stock from Supabase (27 Nov 2026)
- The 販売 mode stock badges ("在庫あり N点") now read the Supabase view `public.web_products_for_sale` (project vqfreyiveytlolsaaypy) with the publishable key, sent in the `apikey` header. If Supabase fails, the site falls back to the old `?stock=1` list of the relay. CSP `connect-src` allows the Supabase host (work/build-site.ps1).
- Phones appear when in stock and "show on website" is on; sold phones drop out by themselves.

## Google review request in customer emails (Version 21)

The mail-in buyback confirmation, the sale order confirmation and the sale payment/shipping mails end with a short request to write a Google review, with a link to the store page on Google Maps (`reviewLines_` in Bot.gs).

- Default link: the Ikebukuro store listing. To use another link (for example the direct review link from Google Business Profile > Get more reviews), add the Script property `REVIEW_URL` (Project Settings > Script properties).
- To leave the request out, set `REVIEW_URL` to `off`.

## Telegram buttons on new buyback applications (Version 22)

Every new 買取申込 (mail-in or store visit) message in Telegram has three buttons under it: **✅ 確認** (status 確認済), **📦 商品到着** (mail-in) or **🚶 ご来店** (store visit) (status 到着済), and **🏁 完了** (status 完了). A press is read by `pollTelegram` (it runs every minute, so allow up to a minute), updates the 状態 column of the 注文 tab, answers the press and marks the pressed button with ✔ on the message. Only registered chats can use the buttons. `到着済` is a new status in `ORDER_STATUSES`, so `/status KT-… 到着済` works too. The buttons only change the status; they do not email the customer.

## Receipt printer at the main office (Version 22)
Every new order (buyback application, mail-in or store visit, and online purchase order) is added to the **プリント** tab and printed on the printer at the main office (池袋). Nothing prints until the key exists.

How it works: the printer (Epson **Server Direct Print**) asks `https://kaitorinihon.jp/print/<PRINT_KEY>` every few seconds → the Cloudflare worker asks this script (`?print=next&key=…`) → the next receipt is returned as ePOS-Print XML → the printer reports back (`?print=done`). Rows: 待機 → 送信済 → 印刷済 (または 失敗; a job not confirmed after 2 minutes is sent again, 3 tries at most).

Receipt: 受付番号, 日時, type (買取申込（郵送/店頭）or 販売注文), name, phone, shop/address, items × qty × amount, total, notes, Code 39 barcode of the order number. No bank details, no ID photos.

Setup (once):
1. Deploy the relay (new version) with the updated `Bot.gs` and `Code.gs`.
2. In the editor run **createPrintKey** → the log shows the printer URL (secret; anyone with it can read the queue). Script property `PRINT_KEY` holds it.
3. Printer: Epson TM-m30II / TM-m30III / TM-T88VII (Japanese model, network). In Epson TM Utility / the printer's web page set **Server Direct Print**: URL = the address from step 2, interval 10–30 s, enable.
4. Open `…/print/<PRINT_KEY>/test` once: a test receipt prints at the next poll.
To stop printing: delete the `PRINT_KEY` property.

### Brother QL-820NWB(c) instead of Epson
Not Server Direct Print: a PC at the office runs `printer/brother_bridge.py` (see `printer/README.md`). It reads the same queue
(`?print=next` / `?print=done` with the PRINT_KEY) and prints on 62 mm tape. Use one printer type per key.

## Our buying prices stay below 1-chome (Versions 23–24)
`autoPrices` (Prices.gs) now writes a lower price than 1-chome's on every update: Android phones −¥3,000, iPads −¥2,000, Apple Watches −¥2,000, iPhone Duo −¥2,000; all other iPhones and other products are unchanged. New, 開封未使用 and 中古 prices are all lowered (never below ¥100). The type comes from the 3rd column of 商品マスタ (the site tab id: iphone, phone, google, samsung, tablet). The amounts are constants at the top of Prices.gs (`IC_CUT_*`). The site and worker read the feed, so they follow automatically. After deploying, run `autoPrices` once in the editor to apply it at once. The prices baked into `site.json` (fallback if the feed is down) are still 1-chome's.

### Used (中古) prices of iPhones and MacBooks +¥2,000 (Version 25)
`autoPrices` writes the 中古 price of every iPhone and MacBook ¥2,000 higher than 1-chome's (`IC_UP_USED`, `IC_UP_TABS` in Prices.gs). New prices are unchanged. The 買取価格 tab has a new last column 中古（加算前） with the price before the raise, so the raise never compounds when 1-chome has no used price and the value is derived.

### iPhone 18 Pro / Pro Max 1TB and 2TB −¥2,000 (Version 26)
`icCut_` in Prices.gs lowers new, 開封未使用 and 中古 of these four models by `IC_CUT_PRO_BIG` (¥2,000). Because every iPhone's used price is also +¥2,000, their used price ends up equal to 1-chome's.

## Price bot (Version 27)
A separate Telegram bot for the buying prices. The amounts (Android −, iPad −, Apple Watch −, iPhone Duo −, iPhone 18 Pro/Pro Max 1TB·2TB −, used iPhone +, used MacBook +) are no longer fixed in code: they live in the Script property `PRICE_RULES` (JSON; defaults in `IC_RULE_DEFAULTS` in Prices.gs) and are changed from Telegram.
Setup once: 1) in Telegram talk to @BotFather → `/newbot` → copy the token. 2) Apps Script → Project Settings → Script properties → add `PRICE_BOT_TOKEN` = that token (never paste it anywhere else). 3) Run `setupPriceBot` in the editor: the log shows the registration key (`prc-…`) and installs the one-minute timer `pollPriceBot`. 4) In the new bot send `/register prc-…`.
Commands: `/rules`, `/cut android|ipad|watch|duo|pro <yen>`, `/up iphone|mac <yen>`, `/update` (run the 1-chome update now), `/status`, `/auto on|off`, `/help`. Changing an amount runs the update at once (1–2 min) and reports the result. Update summaries go to the price bot once it has a registered chat (otherwise to the order bot as before).

## ポイント（お友だち紹介）
- 会員のマイページに紹介リンクが出ます。紹介された方の買取（支払済・完了）または購入（発送済・受取済）で、双方に 500pt。
- 状態はTelegramのボタンかコマンドで変えてください。シートを直接書き換えてもポイントは確定しません。
- ポイント数はScript properties の POINT_REFERRAL（0で停止）。
- 紹介した友だちが2回目以降に取引を完了するたび、紹介した人に POINT_REPEAT ポイント（未設定なら POINT_REFERRAL と同じ、0で初回のみ）。
- 不正防止: 対象はお友だちの初めてのお取引のみ。紹介者と同じメール・電話番号・振込口座は対象外。POINT_MIN円（初期値5000、0で下限なし）未満の取引は完了してもポイントになりません下限は注文タブの合計で判定します。価格未定の買取（合計0）は対象になるので、少額だった場合は「完了」の前に合計へ実際の金額を入力してください。
- 記録は「ポイント」タブ（自動で作られます）。
- 反映には Member.gs と Untitled.gs（Bot.gs）を貼り替えて、新しいバージョンでデプロイします。

## メール配信（Promo.gs）と取引履歴
- 新しいファイル **Promo.gs** を Apps Script に追加し、`Code.gs`（1行追加）・`Bot.gs`・`Member.gs` を更新して、新しいバージョンでデプロイします。
- 初回だけ、エディタで関数 `setupPromoTrigger` を選んで実行（10分ごとのタイマーを作り、タブ「顧客リスト」「配信設定」「配信」を用意します）。承認画面が出たら、ご自身で承認してください。
- 顧客リスト: 注文・販売注文・相談・会員のメールアドレスを自動で集めます（毎朝更新）。「メール配信」列に、配信に同意した人が「配信中」と出ます。
- 同意した人だけに送ります（特定電子メール法）。同意は、買取申込・購入フォームのチェック、またはマイページのスイッチ。フォームの場合は確認メールのリンクを開いた人だけが「配信中」になります。
- 配信: タブ「配信」に1行追加 → 件名・本文（`{{name}}` はお名前に置き換わります）・対象（全員／買取経験者／購入経験者／会員）を入れ、状態を「テスト送信」にすると NOTIFY_EMAIL に1通届きます。よければ状態を「送信」にします。予約日時（例 2026/12/25 10:00）を入れると、その時刻まで待ちます。「停止」で止められます。
- すべてのメールに停止リンクと会社名・住所が付きます。住所と電話は Script property `PROMO_ADDRESS` / `PROMO_TEL` で変更できます。1日の送信上限（Gmail）を超えないよう、注文メール用に30通を残して少しずつ送ります。
- マイページの「お取引履歴」には、買取・購入ごとの状態と、ポイントの付与（確定／確定待ち）・利用が出ます。ポイントはスタッフが状態を変更（Telegramのボタン等）して初めて確定します。

## Filled 買取申込書 PDF for every buyback application (27 Dec 2026, AppPdf.gs + AppForm.gs)

What it does: when a customer sends the buyback form (店頭 or 郵送), the relay saves the order exactly as before and then fills in
our 買取申込書 (the blank `買取日本_買取申込書.pdf` in Drive is the background, never changed) with the customer's answers.
This is the application form, not a receipt. The finished PDF goes to a private Drive folder:

    買取書/To Print/YYYY-MM/YYYY-MM-DD_KT-xxxxxx-xxxx.pdf      (no customer name in the file name)

and a row in the private Sheet `買取書/買取書 管理（非公開）`: application number, date, method, status, PDF link, times.
Status: `PDF pending` → `Not printed` (→ `Printed` later, see the printer section) or `PDF failed`.
Telegram gets only `📄 New 買取書 ready` and the number. Bank details, addresses and the PDF never go to Telegram, email or logs.
Left blank on purpose: 査定金額, 合計, 総合計, 必要書類 boxes, the seal box (印) and 買取日本 社内用.
If making the PDF fails 3 times, the application is still kept (注文 tab), the row says `PDF failed`, Telegram and NOTIFY_EMAIL get
`⚠️ 買取書 PDF failed: <number>`, and `/pdf <number>` in Telegram tries again.
Mail-in customers no longer get the blank form by email: the mail says the shop prepares it and asks for a note with the number.

### Publish it (owner, once)
1. Open the Apps Script project 買取日本 受付リレー.
2. Add two new script files with **＋ → Script**: name them `AppPdf` and `AppForm`, and paste the contents of `relay/AppPdf.gs`
   and `relay/AppForm.gs` from GitHub (the whole file each time).
3. Replace the contents of `Untitled.gs` (= Bot.gs) with `relay/Bot.gs`, and `Member.gs` with `relay/Member.gs`. Save (Ctrl+S).
4. In the function list at the top, choose `setupApplicationForms` and press **Run**. Google asks for permission to
   connect to external services (it downloads the PDF library and the font once): allow it.
   The log shows three links: the private folder, the private Sheet, and a TEST form made with made-up data
   (`買取書/_test/TEST_買取書.pdf`). Open the test form and check that it looks right.
5. **Deploy → Manage deployments → pencil → Version: New version → Deploy**. The web-app URL stays the same.
6. Share the folder `買取書` (this also covers the Sheet inside it) only with approved staff Google accounts:
   right-click → Share → add each address as Viewer (or Editor if they will move files). Keep "General access" on
   **Restricted**. Never choose "Anyone with the link". The script switches link sharing off again if it is ever turned on.

The library (pdf-lib 1.17.1, fontkit 1.1.1) and the font (BIZ UD Gothic, SIL Open Font License) are downloaded once into
`買取書/_system` and used only if their SHA-256 fingerprints match the ones in AppForm.gs.

### Printing later (not built yet; AUTO_PRINT = false)
Nothing prints today. The Script property `AUTO_PRINT` is set to `false` by the setup and nothing in the relay sends
anything to a printer. When an office printer is wanted, the plan is an office computer that does only this:
1. Install **Google Drive for desktop** on the office PC, signed in with a staff account that the owner shared `買取書` with
   (Editor, because it moves files). `買取書/To Print` and `買取書/Printed` then appear as normal folders.
2. A small watcher program (to be written then, e.g. PowerShell + SumatraPDF) checks `To Print/YYYY-MM` every minute and,
   only when its own setting `AUTO_PRINT = true`:
   - prints each new PDF **once** on A4, portrait, at **100 % / actual size** (no "fit to page"),
   - then moves the file to `Printed/YYYY-MM` (same name). A file is printed only if it is still in To Print, so it is
     never printed twice; a failed print leaves it in To Print.
3. Within an hour (the hourly run, or sooner after the next application) the relay sees the moved file and sets the Sheet row
   to `Printed` with the time. Nothing else is needed on the relay side.
Until then, staff open the folder or the Sheet link and print by hand (A4, 100 %).


## Member card points (27 Dec 2026, Member.gs + Code.gs)
- New members get 500 points (登録特典) that become usable with their first completed sale to us. Selling to us earns 500 points per item (online and in shops). Amounts: Script properties `POINT_SIGNUP`, `POINT_ITEM` (0 = off); `POINT_MIN` (¥5,000) applies.
- Publish: replace `Code.gs` and `Member.gs`, save, then Deploy → Manage deployments → pencil → Version: New version → Deploy.
- Run once from the editor: `grantSignupBonusAll` (gives older members their 500, pending) and `createShopPointsKey` (prints the shop key).
- In Netlify (stock app site) → Site configuration → Environment variables, add `RELAY_SHOP_POINTS_KEY` = that key, then redeploy the stock app. Never paste the key in chat, email or GitHub.



## Final-price deals (Deals.gs)
1. In Apps Script add a file `Deals.gs` (copy relay/Deals.gs) and replace `Code.gs`, `Untitled.gs` (= Bot.gs), `Member.gs` and `AppPdf.gs` with the repository versions. Save.
2. Deploy → Manage deployments → pencil → Version: New version → Deploy (same web-app URL).
3. If not done yet: run `createShopPointsKey()` once and put the key into Netlify as `RELAY_SHOP_POINTS_KEY` (stock app). The same key is used for member points and deals.
4. The tab 買取確定 and the Drive folder `買取書/確定` are made on the first deal. Share them only with staff accounts.
