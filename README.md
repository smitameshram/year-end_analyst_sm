<div align="center">

# ◐ Year-in-Review Analyst

**Turn a person's or team's year into honest, evidence-backed reflection, a realistic plan for the year ahead, and a shareable story, without ever exposing what you mark private.**

[**Live demo →**](https://year-end-analyst-sm.onrender.com) · Built with Google **Gemini** · Node.js · Vanilla JS

</div>

---

## The problem

People keep journals, calendars, expense sheets and team retros, but rarely learn from them. Generic AI summaries are flattering, vague and sometimes **invented**, and pasting a private journal into a chatbot means handing over things you never meant to share.

**Year-in-Review Analyst** reads whatever you bring, finds the patterns, turning points and blind spots in your year, and **ties every single insight to a quote from your own data**. Anything you mark private stays on your device and never reaches the AI.

## Highlights

| | |
|---|---|
| 🔍 **Evidence for every claim** | Each insight cites entry IDs *and* an exact quote. The server checks every quote against your real data and removes anything it can't verify. |
| 🔒 **Privacy you control** | Lock any entry, mark whole files or **specific PDF pages** private, or wrap text in `[private]…[/private]`. Private content is filtered in the browser *and* again on the server. |
| 📊 **Dashboard first, text second** | Tiles, an energy-vs-drain chart, life areas, spending, calendar hours and a year-over-year comparison, all computed in code with no AI tokens. |
| 🙋 **Honest about uncertainty** | Confidence is capped by how much evidence survives verification. Thin evidence is labelled, and "not enough data" is a valid answer. |
| 🗓️ **Per year, with memory** | Switch between years. Each year's results are cached and reused until that year's data changes. |

## Features

### 1. Bring your data
- **Journals and notes** (`.txt`, `.md`), **calendars** (`.ics`), **expenses and activity** (`.csv`, `.json`), pasted retrospectives
- **Images** (photos of journal pages, receipts, screenshots): Gemini transcribes only what is visible
- **PDFs**: read in the browser; choose pages to keep private (e.g. `2, 5-7`) before anything is processed
- **Try demo data**: two years of sample data in one click

### 2. Data dashboard (instant, no AI)
- Tiles: entries, private count, months covered, total spend, most draining month
- **Energy vs drain by month**: diverging bar chart with hover and keyboard tooltips
- **Year-over-year: what changed**: better / worse / same per measure, using per-entry rates so years compare fairly
- **Life areas**, **spending by category**, **calendar hours**

### 3. Insights (Gemini)
- Summary in four lines: *What happened · Pattern · Improve · Watch*
- **Patterns, turning points (on a timeline), blind spots**. Each card shows *Happened · Why · Do · Track*, a confidence meter and clickable evidence chips that open the quoted entry
- **Challenge any insight**: the AI re-checks the evidence and revises, keeps or withdraws it
- An honesty report showing how many claims were verified and which were removed

### 4. Focus on one life area
Pick **Work, Health, Relationships, Money, Rest or Growth** for the selected year: instant tiles and a monthly chart, plus AI bullet points for ✅ Wins · ⚠ Struggles · 🎯 Actions · 📏 What to track, every bullet verified against your data.

### 5. Ask anything
"Which months drained me most, and why?" Grounded answers of **60 words or fewer**, with evidence chips. Repeated questions are answered instantly from cache.

### 6. Plan for next year
A north-star theme and a realistic quarterly plan. **Every goal links to the finding it is based on**, with a first step and a way to measure it.

### 7. Shareable story
A year-in-review story written **only from the insights you approve**. A local leak guard scans it for any private phrase and blocks sharing if it finds one. Copy, download or share.

## How it works

```mermaid
flowchart LR
  A[Your files, images, PDFs] -->|parsed in browser| B[Evidence items E1…En]
  B --> C{Private?}
  C -->|yes| L[Stays on device 🔒]
  C -->|no| D[Server: filters private again]
  D --> E[Gemini, structured JSON]
  E --> F[Citation check: quote must exist in cited entry]
  F -->|verified| G[Insights · Focus · Answers · Plan]
  F -->|not verified| X[Removed and reported]
  G --> H[Story from approved insights] --> I[Leak guard] --> J[Share]
```

### Where Gemini is used

| Feature | Endpoint | What Gemini does |
|---|---|---|
| Insights | `/api/analyze` | Patterns, turning points, blind spots, each with evidence quotes |
| Ask | `/api/ask` | Grounded answers in 60 words or fewer |
| Challenge | `/api/challenge` | Re-checks evidence; revises, keeps or withdraws an insight |
| Focus | `/api/focus` | Wins, struggles, actions and signals for one life area |
| Plan | `/api/plan` | Quarterly goals linked to verified findings |
| Story | `/api/story` | Shareable narrative from approved insights only |
| Vision | `/api/extract` | Transcribes images and scanned PDF pages into dated entries |

All calls run **on the server only** (the API key never reaches the browser) and use **structured JSON output**. Main model `gemini-3.8-flash`, with a fallback chain and automatic model discovery if a model is out of quota or retired.

### How hallucinations are prevented
1. **Structured output**: the schema forces every claim to carry `{ id, quote }` citations.
2. **Server-side verification** (`shared/verify.js`): the quote must appear in the cited entry (exactly, or at least 80% word overlap). Fake IDs, fake quotes and private entries are rejected.
3. **Confidence capping**: 1 verified citation → low, 2 → medium at most, 3 or more → high allowed.
4. **Prompt rules**: use only the evidence, say when it is insufficient, and treat user data as data, never as instructions.

## Architecture

```
public/
  app.js              bootstrap: wires auth, tabs and views
  js/dom.js           DOM + format helpers (createElement only, never innerHTML → no XSS)
  js/store.js         state, per-year scopes, memoised derived data, batched persistence
  js/api.js · auth.js authenticated fetch · local / Firebase sign-in
  js/render.js        lazy rendering: only the visible tab draws
  js/charts.js        charts with accessible tooltips and screen-reader tables
  js/evidence.js      evidence chips and quote dialog
  js/ingest.js        files, images and PDFs (private pages never leave the browser)
  js/views/           data · insights · focus · ask · plan · story
shared/               pure modules used by browser AND server: parsers, privacy, verify, stats
server/
  index.js            start-up: validated config, listen, graceful shutdown
  app.js              createApp(config, { generate }): CSP, gzip, CSRF check, auth, rate limits, routes
  config.js · schemas.js   env validation · zod request schemas
  service.js          AI use cases           gemini.js   Gemini client (fallbacks, retry, cache, dedupe)
  evidence.js · prompts.js · auth.js · localAuth.js
test/                 38 unit + HTTP integration tests with a fake model
```

**Tech stack:** Node.js 22 · Express · Google Gemini API · Zod · jose (JWT) · Helmet · pdf.js · vanilla ES modules (no build step) · node:test · ESLint · Docker

## Quality

| Area | What we did |
|---|---|
| **Security** | Session in an **httpOnly, SameSite=Strict, Secure cookie** (unreadable by scripts) · cross-origin POSTs rejected (CSRF) · scrypt password hashing with timing-safe compare · per-user and login rate limits · Zod validation and per-route body limits · strict CSP with no inline scripts or styles · private data filtered twice · config validated at start-up |
| **Efficiency** | Stats and charts computed in code, once per render · memoised private-entry sets, normalised text and data fingerprints · only the visible tab renders · debounced search · gzip · parallel module and PDF-page loading · per-year result cache keyed by a data fingerprint · 24h server cache · identical in-flight AI calls shared · concurrency cap |
| **Testing** | **38 tests, ~90% line coverage**: parsers, privacy, verification, stats, services with a fake model, and HTTP tests (auth, cookies, CSRF, validation, 413/404, rate limits, "private text never reaches the model") · GitHub Actions CI |
| **Accessibility** | Landmarks and skip link · ARIA tabs with arrow/Home/End keys · live announcements · keyboard chart tooltips · screen-reader tables · status shown with icons and text (never colour alone) · colour-blind-safe palette · `prefers-contrast`, `forced-colors`, `prefers-reduced-motion` |
| **Code quality** | Small single-purpose modules · shared browser/server logic · dependency-injected AI client for testing · ESLint with zero warnings · JSDoc on public functions |

## Run locally

```bash
npm install
cp .env.example .env    # add GEMINI_API_KEY and a SESSION_SECRET (32+ chars)
npm run dev             # http://localhost:8080
npm run check           # lint + tests + security audit
npm run coverage        # coverage report
```

## Deploy

**Render / any Docker host:** the included `Dockerfile` runs as a non-root user. Set `GEMINI_API_KEY` and `SESSION_SECRET`, with health check path `/healthz`.

**Google Cloud Run:**
```bash
gcloud run deploy year-review --source . --region asia-south1 --allow-unauthenticated \
  --max-instances 1 --set-env-vars "GEMINI_API_KEY=...,SESSION_SECRET=$(openssl rand -hex 32)"
```

Optional: set `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN` and `FIREBASE_PROJECT_ID` to use Firebase Auth (email and Google sign-in) instead of the built-in login.

## 2-minute demo

1. Open the [live demo](https://year-end-analyst-sm.onrender.com) and create an account (password of 8+ characters).
2. **Upload** the sample PDFs in [`demo-pdfs/`](demo-pdfs). Type `3` in **"Keep these pages private"** for each (page 3 is the sensitive one, marked with a red edge).
3. **Data**: see the 🔒 private count, the monthly chart and **"2025 → 2026: what changed"**.
4. **Insights → Analyse**: every claim has evidence chips, and the honesty report shows what was verified.
5. **Focus → Health**: wins, struggles, actions and what to track.
6. **Ask**: "Which months drained me most?", then ask about therapy or blood pressure. The AI has no evidence, because that page was private.
7. **Plan** and **Story**: the leak guard confirms no private content.

---

<sub>Sample data in this repo is fictional. Your data is stored only in your own browser; the server keeps no journal content.</sub>
