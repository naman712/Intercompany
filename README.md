# Meridian IC Reco – intercompany reconciliation demo

A working demo of an intercompany (IC) reconciliation tool for the fictional Meridian Group:

| Code | Company | Country |
|---|---|---|
| 1000 | Meridian Global Holdings Inc | US |
| 2000 | Meridian Technologies India Pvt Ltd | India |
| 3000 | Meridian Asia Pacific Pte Ltd | Singapore |
| 4000 | Meridian Europe Ltd | UK |
| 5000 | Meridian Australia Pty Ltd | Australia |

The tool loads each company's SAP extracts, by file upload or by API pull from a mock SAP OData service. It then reconciles every company pair across five streams:
- trade invoices
- AR/AP open items
- cash
- loans and interest
- recharges and settlements

For each pair it produces a reconciliation statement in which every cent of difference is explained by a reason code. The **unexplained difference is 0** on every pair.

## Quick start

Requirements: Node 18.17+ and npm. Nothing else; SQLite is the database and nothing calls the internet.

```bash
npm install && npm run setup
```

```bash
npm run dev
```

Then open http://localhost:3000.

`npm run setup` takes about 5 seconds. It does the following:
1. Resets the SQLite database (`prisma/dev.db`).
2. Seeds the master data, users and settings.
3. Loads the seed files for all five companies (**1000, 2000, 3000, 4000 and 5000**).
4. Runs a first reconciliation.

| Command | What it does |
|---|---|
| `npm run dev` | Development server on port 3000 |
| `npm test` | Vitest: normalisation, ingestion, engine passes, answer-key accuracy |
| `npm run accuracy` | Full engine run on all six seed files, scored against the answer key; exits 1 below target |
| `npm run setup` | Reset and re-seed. Settings → Reset demo does the same from the UI |

`.env` holds `DATABASE_URL`, `NEXTAUTH_URL` (the app's own address, used for the mock SAP base URL) and `ERP_SECRET_KEY`, the AES-256-GCM key for ERP secrets at rest. `.env.example` has demo values.

### Chat on Firebase (needed on Vercel)

Conversations, reminders, verdicts, read markers and chat attachments are stored in Firestore when `FIREBASE_SERVICE_ACCOUNT` is set, so every server and every user sees the same chat. Without it they stay in the local database, which is fine on one machine. Open pages check for changes every 3 seconds.

1. In the [Firebase console](https://console.firebase.google.com), create a project (Google Analytics can be off).
2. **Build → Firestore Database → Create database**, production mode, any region. Production mode blocks browser access; the app reads and writes from the server with the Admin SDK only.
3. **Project settings → Service accounts → Generate new private key**. This downloads a JSON file. Keep it private and never commit it.
4. Copy the key as one line: `base64 -i path/to/key.json | tr -d '\n' | pbcopy` (macOS). In Vercel, **Project → Settings → Environment Variables**, add `FIREBASE_SERVICE_ACCOUNT` and paste that as its value, for Production and Preview. Then redeploy. Pasting the JSON file itself also works, but the dashboard can alter multi-line values; the one-line form avoids that.

If chat cannot reach Firebase, the reconciliation page still loads and shows why messages are unavailable.

With Firebase configured, the **audit log** is also kept in Firestore (collection `auditLog`), so every action on every server is recorded permanently; Reset demo does not clear it. It records chat messages, verdicts, reminders, attachment uploads and downloads, matches, journal entries, uploads, exports, settings changes, runs and profile switches.

### Auto reminders

Settings → Reconciliation parameters → **Auto reminders**. When switched on, every item still under Not matched gets a reminder to both companies a set number of days before the cut-off (as-of) date (3 by default, so 13-Nov for a 16-Nov cut-off). Vercel Cron calls `/api/auto-reminders` once a day (`vercel.json`); each cut-off date's reminders go out once. **Send reminders now** sends them straight away. Set a `CRON_SECRET` environment variable in Vercel so only Vercel's scheduler can call it.

Settings → Reset demo also clears the chat in Firestore. Attachments are up to 4 MB, Vercel's request limit.

## Profiles (no sign-in)

There is no login. The app opens as the **Group Controller**. To act as someone else, open the avatar menu at the top right and pick a profile under **Switch profile**. The page reloads as that profile. The choice is kept in a cookie (`ic_profile`) and every switch is written to the audit log.

| Profile | Role | Scope |
|---|---|---|
| Group Controller | Group IC Controller | All companies; settings; accepts resolutions |
| Emily Carter | IC Specialist | 1000 US |
| Rahul Sharma | IC Specialist | 2000 India |
| Wei Tan | IC Specialist | 3000 Singapore |
| Oliver Brown | IC Specialist | 4000 UK |
| Mia Wilson | IC Specialist | 5000 Australia |
| Audit Reviewer | Viewer / Auditor | All companies, read-only |

Specialists see only pairs that include their own company. They can load data only for that company, and only when the upload responsibility matrix lists them as primary or backup uploader. The server enforces these rules on every API route for the active profile.

Because there is no sign-in, anyone who can reach the app can pick any profile. That is fine for a local demo. Do not expose it on a shared network.

## Demo script (about 10 minutes)

1. **Oliver re-uploads the UK file.** (All five companies are loaded by default.)
   - Switch profile to Oliver Brown → Data Inbox → drop `seed/4000_UK_…xlsx`.
   - All five sheets are detected (Sales, Purchases, AR, AP, GL), with company 4000 at 100% confidence.
   - Load them: the rows already loaded are reported as *unchanged*. A reconciliation run starts automatically.
   - Dropping another company's file shows every sheet as blocked.
2. **Rahul pulls from SAP.**
   - Switch to Rahul Sharma → Data Inbox → 2000 India → **Test connection**, then **Pull now**.
   - The pull pages through the mock SAP OData API (`/api/mock-sap/2000/...`) and goes through the same pipeline as an upload.
   - Rows already loaded are reported as *unchanged*.
3. **The controller reconciles.**
   - Switch to Group Controller → Dashboard → **Run reconciliation**. A run takes about 0.1 s.
   - Click the **1000 US / 2000 India** cell. The statement takes the balances of both companies to the difference, explains it line by line, and shows *Unexplained difference 0.00*.
   - Use the Trade / Open items / Cash / Loans & interest / Recharges tabs to see the matches behind each line.
   - Select records to match or unmatch them by hand.
   - **Export Excel** and **Statement PDF** download the pack.
4. **Work an exception.**
   - As Rahul, open Exceptions, expand an item, set it to *In progress*, comment, then *Proposed*. The suggested journal entry is pre-filled.
   - Rahul cannot accept it.
   - As the controller, set it to **Accepted**. Every change appears in the Audit log.

## How it is built

| Layer | Choice |
|---|---|
| App | Next.js 14 App Router, TypeScript |
| UI | [`@neofloai/atoms`](https://github.com/neofloai/atoms) 4.6.1 (Neoflo design system on MUI): app shell, buttons, tags, tabs, fields, cards. Tailwind is used for layout only, with colours mapped to the Atoms theme variables. Charts use Recharts |
| Data | Prisma + SQLite |
| Profiles | No sign-in; the active profile is a user id in a cookie, switched from the account menu |
| Files | SheetJS (xlsx/xls), Papa Parse (csv), exceljs and pdf-lib for exports |
| Tests | Vitest |

```
lib/ingest/     header detection (weighted signatures), column mapping, normalisation → canonical IcRecord
lib/reco/       the engine – pure functions, no database:
  keys.ts         reference normalisation and derived keys
  trade.ts        trade waterfall P1–P12
  cash.ts         payments vs receipts
  gl.ts           loans & interest, recharges, settlements
  statement.ts    open items, pair statements, exceptions
  index.ts        runReconciliation()
lib/server/     database-backed services: auth, ingest, runner, ERP client, mock SAP, exports, audit
app/            pages and API routes
components/     client UI (AppShell, Dashboard, PairDetail, Exceptions, DataInbox, Settings, …)
tests/          unit, engine and accuracy tests
seed/           the six source workbooks (00_ is the answer key)
```

**How runs work**
- A run reads every record, applies manual matches, runs the engine, and stores the match groups, statements and exceptions.
- Exception workflow state (status, owner, comments, proposed entry) carries over to the next run through a fingerprint of stream, reason and record IDs.
- Only the last 5 runs keep their detail.

**Determinism**
- The engine sorts every input and breaks every tie on stable keys.
- The same data and parameters always give the same result.

**The answer key**
- `seed/00_…xlsx` is used only for FX closing rates, the default loan map and scoring.
- The engine never reads its expected classifications.

## Rules

[RECO_RULES.md](RECO_RULES.md) lists every matching rule, tolerance and reason code as implemented.

## Known limitations

- Two 3000→2000 invoices (SG-2026-007514 and SG-2026-007528) land in the other of two short-booked consolidations. Both partitions balance to the cent and no field tells them apart, so the accuracy page shows them as misses rather than hiding them. Consolidated membership is 98.94%.
- One timing document (S01086) is classed *Timing – after cut-off* where the key says *Not booked by buyer*.
- WHT amounts on two Indian receipts that carry no TDS line differ from the key's figures. Their status is correct.
- The ERP schedule runs only while the app process is running. The mock SAP service implements just the five endpoints the demo needs.
