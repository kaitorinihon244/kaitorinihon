# Handover to Claude Code (31 Dec 2026)

Work done in a claude.ai session that is NOT live yet. Every item is on its own GitHub branch; `main` was not touched.
Open Claude Code in the repository folder and say, for example: "Read HANDOFF.md and continue with item 1."

Rules still in force (owner): show the changes and ask before pushing to `main`; never force push; never ask for or paste passwords,
tokens or keys; bank details, addresses and PDFs never go to GitHub, public links, logs, Telegram or email; use fake data in tests;
explain Japanese text in English; for relay/*.gs changes give the exact Apps Script steps (relay/SETUP.md).

## Website repo — kaitorinihon244/kaitorinihon

1. `activity/customers` — READY. Based on today's `main` (62f2891).
   Relay `Report.gs` (customer report for the stock app, `kind:'report'`, key `REPORT_KEY` from `createReportKey()`),
   sign-up / sign-in log tab 会員ログ (`actLog_` in Member.gs), route in Code.gs. Notes in CLAUDE.md and relay/SETUP.md.
   Publish: merge to main, then Apps Script: add Report.gs, replace Code.gs + Member.gs, run createReportKey, New version → Deploy.
   Goes with stock app branch `website-customers`.

2. `deals/full-flow` — NEEDS A DECISION, do not publish as it is.
   Built on an OLDER main (9852ea4). Contains: filled 買取申込書 PDF (AppPdf.gs, AppForm.gs), member barcode points
   (500pt sign-up, 500pt per item, `shopPoints`), and final-price deals (Deals.gs, I agree / refuse on My Page, `deal*` kinds).
   Meanwhile `main` got a live price-offer chat (Chat.gs, accept / decline) and a filled A4 form (Form.gs) that overlap with it.
   Ask the owner which parts to keep, then port only those onto current `main` (expect conflicts in Bot.gs, Code.gs, Member.gs,
   uridoki.html and the translations; site/ must be rebuilt and the CSP hashes in site/_headers recomputed).
   The two branches it was made from are also pushed: `feature/kaitori-application-pdf`, `points/member-barcode`.
   Test scripts used (not in the repo): a mock of Apps Script services, deals / points / relay tests, puppeteer page tests.

## Stock app repo — Tanzida999/royal-japan-stock-management-system (Lovable-connected: no force push, no history rewrite)

3. `website-customers` — READY. Based on today's `main` (2748307).
   Owner page /website-customers (Admin → Website customers): totals, date range, activity feed, all customers (CSV),
   who referred whom. Server fn src/lib/website-customers.functions.ts needs Netlify env `RELAY_REPORT_KEY`.
   151 tests pass, `bun run build` OK. Publish: merge to main (Lovable syncs), owner adds RELAY_REPORT_KEY in Netlify.

4. `member-points` — NEEDS A DECISION (goes with item 2).
   Member card scan, then "Customer deals" (send final price, mark paid), customer code field in Add Product,
   migration supabase/migrations/20261228090000_product_customer_code.sql (NOT applied to the live database).
