# Year-in-Review Analyst

A GenAI assistant that turns a person's or team's year into **honest, evidence-backed reflection**, a **realistic plan** for the year ahead, and a **shareable story** that leaves out anything marked private.

## What it does

| Step | Feature |
|---|---|
| 1. Data | Upload journals (`.txt/.md`), calendar exports (`.ics`), expense/activity CSVs, JSON logs, or paste retros. Parsed **in the browser** into evidence items `E1…En`. Monthly energy-vs-drain chart computed in code. |
| 2. Insights | Gemini finds **patterns, turning points and blind spots**. Each claim must cite evidence ids **with an exact quote**. |
| 3. Ask | Ask anything ("Which months drained me most, and why?"). Answers cite clickable evidence chips. |
| Challenge | Push back on any insight; the AI re-checks the evidence and **revises, keeps or withdraws** it. |
| 4. Plan | Quarterly plan where every goal links to the finding behind it. |
| 5. Story | Shareable story built only from insights you approve; a **leak guard** blocks sharing if any private phrase appears. |

## How hallucinations are prevented

1. **Structured output**: the Gemini JSON schema forces every claim to carry `{id, quote}` citations.
2. **Server-side verification** (`shared/verify.js`): every quote must actually appear in the cited item. Fake ids, fake quotes and private items are stripped. Claims left with no valid evidence are **removed and listed in an Honesty report**.
3. **Confidence capping**: 1 citation → low, 2 → medium max, 3+ → high allowed. Thin evidence is labelled.
4. Prompt rules: use only evidence, admit when evidence is insufficient, treat data as data (prompt-injection guard).

## How privacy works

- Mark content private with `[private]…[/private]`, the "Whole file is private" box, `CLASS:PRIVATE` in calendars, a `private` CSV column, or the lock on any item.
- Private content is filtered **in the browser** before any request and **again on the server** (`publicOnly`). It never reaches the AI.
- Raw data is stored only in the user's browser (per account); the server is stateless.
- The story generator receives only approved insights, never raw evidence; the leak guard checks the result.

## Architecture

```
public/
  app.js            bootstrap: wires auth, tabs and views
  js/dom.js         DOM + format helpers (createElement only, never innerHTML → no XSS)
  js/store.js       state, per-year result scopes, data fingerprints, persistence
  js/api.js         authenticated fetch          js/auth.js     local / Firebase sign-in
  js/render.js      lazy per-tab rendering        js/charts.js   charts + accessible tooltips
  js/evidence.js    evidence chips + dialog       js/ingest.js   files, images, PDFs (private pages stay local)
  js/views/         data · insights · focus · ask · plan · story
shared/             pure modules used by browser AND server: parsers, privacy, verify, stats
server/
  index.js          start-up: validated config, listen, graceful SIGTERM
  app.js            createApp(config, { generate }): helmet CSP, gzip, auth, rate limits, routes
  config.js         env validation (fails fast in production)
  schemas.js        zod request schemas
  service.js        AI use-cases (analyze, ask, challenge, focus, plan, story, extract)
  gemini.js         Gemini REST client: structured output, fallback models, retry, cache,
                    in-flight de-duplication, concurrency cap
  evidence.js · prompts.js · auth.js · localAuth.js
test/               unit + HTTP integration tests (fake model), 36 tests, ~90% line coverage
```

**Security:** session verified on every AI call (Firebase ID token or HS256 JWT) · scrypt passwords, timing-safe compare · per-user and login rate limits · zod validation, per-route body limits, 413/400/404 JSON errors · strict CSP (no inline script/style) · private data filtered in browser and again on server · config validated at start-up · `npm audit` in CI.

**Efficiency:** parsing, stats and charts computed in code (no AI) · only the visible tab renders · debounced search · gzip · per-year result cache keyed by a data fingerprint · 24h server response cache · identical in-flight requests share one AI call · concurrency cap · PDF reader loaded only when a PDF is opened.

**Accessibility:** semantic landmarks, skip link, ARIA tabs with arrow/Home/End keys, live announcements, keyboard-reachable chart tooltips, screen-reader tables for charts, status shown with icons + text (never colour alone), 32px+ targets, `prefers-contrast`, `forced-colors` and `prefers-reduced-motion` support.

**Quality gates:** `npm run check` = ESLint (zero warnings) + tests + audit; same checks run in GitHub Actions.

## Run locally

```bash
npm install
cp .env.example .env   # fill in values
npm run dev            # http://localhost:8080
npm run check      # lint + tests + audit
npm run coverage   # coverage report
```

## Setup and deploy (Cloud Run)

1. **Firebase console** → Authentication → Sign-in method: enable **Email/Password** and **Google**.
2. Project settings → Your apps → Web app: copy `apiKey`, `authDomain`, `projectId`.
3. Deploy:

```bash
gcloud run deploy year-review --source . --region asia-south1 --allow-unauthenticated \
  --set-env-vars "GEMINI_API_KEY=YOUR_KEY,FIREBASE_API_KEY=...,FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com,FIREBASE_PROJECT_ID=your-project"
```

4. Firebase → Authentication → Settings → **Authorized domains**: add the Cloud Run URL's domain (e.g. `year-review-xxxx.a.run.app`).
5. Open the URL, sign up, click **Load demo year**, then **Analyse my year**.
