# Integrations

Code: `server/integrations/` (`index.ts` registry, `shared.ts` helpers, one file per platform).
Every integration is **off** until `<NAME>_ENABLED=true` and its keys are set (as Space secrets). Status and the
last 15 runs appear in Settings. Runs daily at `SCHEDULE_SYNC` (default 06:00 IST) or on demand from Settings.

Syncs are idempotent: rows are upserted by `(dept, source, external_id)`. On update the incoming fields are merged
into the existing JSON, so fields people edit by hand (e.g. MQL, SQL, notes on a synced campaign) are kept.

| Integration | File | Writes to | External id |
|---|---|---|---|
| Zoho CRM | `zoho.ts` | Sales — one row per Deal | Zoho deal id |
| Meta Ads | `meta.ts` | Marketing — one row per campaign per month | `meta:<campaign>:<YYYY-MM>` |
| Google Ads | `google-ads.ts` | Marketing — one row per campaign per month | `gads:<customer>:<campaign>:<YYYY-MM>` |
| LinkedIn Ads | `linkedin.ts` | Marketing — one row per campaign per month | `li:<campaign>:<YYYY-MM>` |

Ad platforms sync the previous and the current month on every run, so late-settling numbers are corrected.

## Zoho CRM (one-click connect)
1. https://api-console.zoho.in → **Add Client → Server-based Applications**.
   - Client name: `Board OS` · Homepage URL: `https://<user>-<space>.hf.space`
   - Authorized redirect URI: `https://<user>-<space>.hf.space/api/integrations/zoho/callback`
2. Copy the Client ID and Client Secret into the Space secrets `ZOHO_CLIENT_ID` and `ZOHO_CLIENT_SECRET`
   (the Space restarts).
3. Board OS → **Settings → Integrations → Connect Zoho** → approve on Zoho's screen. The refresh token is stored
   in the database; nobody has to copy it. Use **Sync integrations → Run now** for an immediate sync.
4. Field names: defaults match Andreal's Zoho (`Deal_Status`, `WORK_DONE_FOR`, `Product`, `Prospector`,
   `Reason_For_Loss__s`). Override with `ZOHO_FIELD_*` variables if they change.

Every run refreshes all Deals (≈20 API pages for 4,000 deals). Rows imported earlier from a Zoho CSV export are
adopted by their Zoho deal id, so they are updated instead of duplicated.

## Zoho Projects → Operations
Uses the same Zoho client as CRM, but its own connection (Projects can be a different Zoho organisation).
Settings → Integrations → **Connect Zoho Projects** → approve. Every sync reads the **Projects** list (active and archived)
of every portal the user can see (`ZOHO_PROJECTS_PORTAL_IDS` to limit) — one Operations row per project:
owner, start → committed date, % complete (closed ÷ all tasks), status → stage/delivery status, overdue → Delayed + risk.
Client and service come from custom fields named Client / Service when present, otherwise from the project name
("Baldwin Patna DM Dec 2026" → client Baldwin Patna, Digital Marketing). Company defaults to Andreal
(`ZOHO_PROJECTS_COMPANY=Anderson` to change; a custom field "Company" containing Anderson wins).
`/api/integrations/zoho-projects/sample` (admin) shows the raw project fields for tuning.

## Client dashboards → Marketing
The Standard Client Dashboard sheets ("<Brand> — Monthly Dashboard (FY26-27)"), read through the Accounts Apps Script
link (`feed=sheets`, `tab=all`). Every sheet must be shared with the account that deployed the script. Brands are listed
in `server/integrations/marketing-sheets.ts`; add more with `MARKETING_SHEET_IDS` (comma-separated ids).
- Each dashboard tab (Baldwin: Patna / Jamshedpur / Sophia) → one Marketing record per month: followers & growth
  (FB, IG), reach, engagement (likes + shares + comments), posts, organic traffic, ad spend, leads, qualified, forms /
  registrations, admissions, business value (→ ROI)
- SEO tab → keywords ranked, in top 10, average position, improved / dropped / lost from top 10 vs last month
- Settings tab → engagement benchmark
- Latest filled month per brand drives the KPI tiles and the alerts (engagement −30%, below benchmark, follower loss,
  SEO drops). Months are re-read every sync, so Saturday updates appear the next morning (or on "Run now").

## HR sheets → HR
Read through the same Apps Script link as the Accounts sheet (`feed=sheets`), so nothing new to paste — but the
script's deployment must be on the version that has `readSheets_`, and every HR sheet must be shared with the Google
account that deployed the script. Sheets (override with `HR_ATTENDANCE_SHEET_ID`, `HR_LEAVE_SHEET_ID`,
`HR_APPRAISAL_SHEET_ID`, `HR_HIRING_SHEET_ID`):
- Attendance — the current month's "… Attendance …" tab (e.g. "Dec Attendance Sheet Manual by HR"): roster, company,
  today's status (Leave / Half Day / WFH / OD), month totals (leave, WFH, OD, half day, late, extra leave)
- Leave tracker — latest "Leave Balance Left from <month>" column
- Hiring — name + position (new joiners)
- Appraisal — every filled column of the employee's row becomes a summary; a date column → review date, a rating/score column → rating
One HR record per employee (matched by name); people who drop off the roster are marked Exited.

## Accounts sheet → Cashflow (Google Sheets, free)
Source: "Andreal Accounts 26-27" → **Invoice Responses** tab, one Cashflow row per invoice line.
1. Open the sheet → **Extensions → Apps Script**, paste `docs/apps-script/accounts-sheet.gs`, save.
2. **Deploy → New deployment → Web app** · Execute as **Me** · Who has access **Anyone** → Deploy → authorize.
3. Deploy → Manage deployments → copy the Web app URL (…/exec) into `WEB_APP_URL` in the script, save, reload the
   sheet and use the new menu **Board OS → Copy link**: a box with a **Copy link** button appears.
4. Board OS → **Settings → Integrations → Accounts sheet** → paste → **Connect** (runs the first sync).

Mapping: Bill Amount with GST → invoice raised / collections due · "Remarks (Billing wise payment recv)" → collections
received · pending = due − received, aged by invoice date into 0–30 / 31–60 / 61–90 / 90+ days (re-aged every sync) ·
Non Billed lines → unbilled WIP · billing account ATPL → Anderson, all others → Andreal (`ACCOUNTS_ANDERSON_ACCOUNTS`).
Collections are dated by invoice date. Rows removed from the sheet are removed from Board OS on the next sync.
Manual fields (CEO decision, payment rows, bank balance) are never overwritten.

## Meta Ads
Business Settings → System users → generate a token with `ads_read` for the ad account(s).
`META_ACCESS_TOKEN`, `META_AD_ACCOUNT_IDS` (numbers, comma-separated, no `act_`), `META_COMPANY`, `META_ENABLED=true`.

## Google Ads
Developer token (API Center of a manager account — Basic/Explorer access is free), an OAuth client in Google Cloud,
and a refresh token with the `adwords` scope. `GOOGLE_ADS_DEVELOPER_TOKEN`, `GOOGLE_ADS_CLIENT_ID`,
`GOOGLE_ADS_CLIENT_SECRET`, `GOOGLE_ADS_REFRESH_TOKEN`, `GOOGLE_ADS_CUSTOMER_IDS` (no dashes), optional
`GOOGLE_ADS_LOGIN_CUSTOMER_ID`, `GOOGLE_ADS_ENABLED=true`. Primary conversions are counted as leads.

## LinkedIn Ads
Developer app with the Advertising API product (`r_ads_reporting`, `r_ads`), a 3-legged OAuth access token
(expires after 60 days — refresh it), `LINKEDIN_ACCESS_TOKEN`, `LINKEDIN_AD_ACCOUNT_IDS`, `LINKEDIN_ENABLED=true`.

## Status
The integrations follow each platform's documented API but have **not yet been run against the live accounts**.
Expect to adjust a field name or API version on the first run — versions are env variables (`ZOHO_API_VERSION`,
`META_API_VERSION`, `GOOGLE_ADS_API_VERSION`, `LINKEDIN_API_VERSION`). Errors are shown in Settings → Recent sync runs.

## Adding an integration
1. Create `server/integrations/<name>.ts` exporting `async function sync<Name>(): Promise<number>` that calls
   `upsertExternal(dept, source, externalId, data)` from `server/records.ts`.
2. Register it in `server/integrations/index.ts` (`INTEGRATIONS` array) with its env flag and required keys.
3. Document the env vars in `.env.example`.
