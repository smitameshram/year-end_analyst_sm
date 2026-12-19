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
public/      vanilla JS UI (no build step); login via Firebase Auth (email + Google) when configured,
             otherwise built-in email/password auth (salted scrypt, 12h signed sessions)
shared/      pure modules used by browser AND server: parsers, privacy, verify, stats
server/      Express API: auth (Firebase ID-token verification via JWKS), zod validation,
             rate limiting, Helmet CSP, Gemini REST client with response cache
test/        node:test unit tests (parsers, privacy, verification, service with fake model)
```

**Security:** session verified on every API call (Firebase ID token or HS256 JWT) · scrypt password hashing with timing-safe compare · rate-limited login · per-user rate limit · zod validation and size limits · strict CSP, no `innerHTML` with user data · API key only on the server · private data filtered twice.

**Efficiency:** parsing and stats run in the browser · compact one-line evidence format · budgeted sampling and keyword retrieval for questions · SHA-256-keyed response cache · zero-build frontend, 5 small dependencies.

**Accessibility:** semantic landmarks, skip link, ARIA tabs with arrow-key navigation, live status announcements, screen-reader table for the chart, 44px targets, visible focus, reduced-motion support.

## Run locally

```bash
npm install
cp .env.example .env   # fill in values
npm run dev            # http://localhost:8080
npm test
```

## Setup and deploy (Cloud Run)

0. Firebase is optional: without `FIREBASE_*` values the app uses its built-in login. Set `SESSION_SECRET` to a long random string.
1. **Firebase console** (optional) → Authentication → Sign-in method: enable **Email/Password** and **Google**.
2. Project settings → Your apps → Web app: copy `apiKey`, `authDomain`, `projectId`.
3. Deploy:

```bash
gcloud run deploy year-review --source . --region asia-south1 --allow-unauthenticated \
  --set-env-vars "GEMINI_API_KEY=YOUR_KEY,SESSION_SECRET=LONG_RANDOM_STRING"
```

4. Firebase → Authentication → Settings → **Authorized domains**: add the Cloud Run URL's domain (e.g. `year-review-xxxx.a.run.app`).
5. Open the URL, sign up, click **Load demo year**, then **Analyse my year**.
