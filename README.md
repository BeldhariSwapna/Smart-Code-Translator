<div align="center">

# Smart Code Translator

**AI-powered code translation, analysis, optimization, explanation and mentorship — powered by Google Gemini.**

[Features](#features) · [Tech Stack](#tech-stack) · [Screenshots](#screenshots) · [Getting Started](#getting-started) · [API](#api-reference) · [Operations](#operations) · [Deployment](#deployment)

</div>

---

## Overview

Smart Code Translator is a full-stack MERN application that uses Google Gemini to
translate code between 18+ languages, analyse time/space complexity, suggest
optimizations, explain code in plain language, and answer follow-up questions in
an AI mentor chat.

The project is hardened for production: structured logs with request IDs,
error tracking, Prometheus-compatible metrics, layered rate limiting, cookie
sessions with refresh-token rotation, input validation, account lockout,
password reset, automated backups and CI that lints, tests, builds and audits.

## Problem Statement

Imagine a company hires a Python developer to join a team whose codebase is
written in Java. The developer cannot learn an entire language, its ecosystem,
and an unfamiliar production codebase overnight — yet they are expected to
understand, modify, and deliver working code. The traditional approach is to
juggle language documentation, tutorials, generic AI chat tools, and separate
complexity/optimization utilities. That workflow is slow, breaks context, and
makes it difficult to verify whether translated code, complexity estimates, or
suggestions actually match the code being worked on.

Students switching languages for coursework, employees moving to a new project,
and developers maintaining polyglot systems face the same gap. **Smart Code
Translator** solves it in one workspace by combining code translation,
time/space complexity analysis, optimization, plain-language explanation, and
a code-aware AI mentor — with secure authentication and saved history — for
students, employees, and developers.

## Features

| Feature | Description |
|---|---|
| **Translate** | Convert code between 18+ languages with syntax-aware output |
| **Analyze** | Time and space complexity with improvement suggestions |
| **Optimize** | Performance-optimized alternatives |
| **Explain** | Plain-language walkthrough of complex code |
| **AI Mentor** | Context-aware chatbot that sees the current editor code |
| **History** | Search, filter by type/language, favourites, pagination |
| **Auth** | Email/password + Google OAuth (links matching verified email), httpOnly cookie sessions |
| **Account security** | Refresh rotation, reuse detection, lockout, password reset |
| **Diff View** | Side-by-side original vs translated code |
| **Download** | Export translated/optimized code as files |
| **Observability** | Health, JSON/Prometheus metrics, Sentry, structured logs |
| **Backups** | Nightly MongoDB backup workflow + restore script |

## Tech Stack

```
Frontend        React 19 · Vite · Tailwind CSS 3 · Monaco Editor
Backend         Node.js 20+ · Express 5 · Mongoose 9
Database        MongoDB Atlas
AI              Google Gemini (gemini-2.5-flash + fallbacks)
Auth            Short-lived JWT access tokens + rotating refresh sessions, Google OAuth 2.0
Validation      Zod schemas on every write endpoint
Logging         Winston (structured JSON, request IDs, secret redaction)
Monitoring      Sentry (optional) · /api/health · /api/metrics (JSON + Prometheus)
Rate limiting   express-rate-limit (per IP / per user, optional Redis store)
Testing         Vitest · Supertest
CI/CD           GitHub Actions
```

---

## Live Demo

- **Application:** <https://smart-code-translator.vercel.app>
- **API health check:** <https://smart-code-translater-api.onrender.com/api/health>

> The backend runs on a free Render instance, so the first request after a
> period of inactivity can take 30–60 seconds while it spins up.

---

## Screenshots

Screenshots from the live deployment at
[smart-code-translator.vercel.app](https://smart-code-translator.vercel.app).

| Login | Translate |
|---|---|
| ![Login page](docs/screenshots/01-login.png) | ![Python to C translation](docs/screenshots/02-translate.png) |
| **Email/password or Google sign-in** | **Side-by-side Python → C translation** |

| Analyze | Optimize |
|---|---|
| ![Complexity analysis](docs/screenshots/03-analyze.png) | ![Optimized code and suggestions](docs/screenshots/04-optimize.png) |
| **Time and space complexity with explanation** | **Optimized code, suggestions and diff view** |

| Explain | AI Mentor |
|---|---|
| ![Step-by-step explanation](docs/screenshots/05-explain.png) | ![AI Mentor chat](docs/screenshots/06-ai-mentor.png) |
| **Plain-language code walkthrough** | **Context-aware AI Mentor chat** |

### History

![History page with saved operations, filters and output](docs/screenshots/07-history.png)

---

## Architecture

```mermaid
flowchart LR
  U[Browser] -->|HTTPS| FE[React SPA<br/>Vercel]
  FE -->|JSON + httpOnly cookies| BE[Express API<br/>Render]
  BE --> MW[Middleware<br/>Helmet · CORS · Origin/CSRF · rate limits · Zod validation · auth]
  MW --> C[Controllers]
  C --> S[Services<br/>AI operations · auth/session · history · email]
  S --> DB[(MongoDB Atlas<br/>users · sessions · histories)]
  S --> AI[Google Gemini API<br/>timeout · retry · fallback · circuit breaker]
  S --> MAIL[Resend<br/>password-reset emails]
  BE --> OBS[Winston logs · Sentry · /api/health · /api/metrics]
```

### Request flow

1. The React client calls the Express API with `withCredentials: true`; the
   access token is stored in an httpOnly cookie (API clients can use
   `Authorization: Bearer`).
2. Express middleware adds a request ID, access logging and metrics, applies
   Helmet/CORS, checks the `Origin` on state-changing requests, enforces rate
   limits, and validates the body/query/params with Zod.
3. Protected routes verify the access JWT, check that its database session is
   still active, and load the user.
4. Controllers call services: AI services build prompts and call Gemini through
   the resilient client (timeouts, retries, fallback models, circuit breaker);
   auth/session services manage hashed refresh tokens and revocation; history
   services persist results in MongoDB.
5. Responses are JSON; errors pass through the central error handler, which logs
   with the request ID, reports 5xx errors to Sentry when configured, and hides
   internal details in production.

### Layers

| Layer | Responsibility | Examples |
|---|---|---|
| Routes | Endpoint wiring, limiter and validation chains | `server/src/routes/` |
| Controllers | HTTP request/response handling | `server/src/controllers/` |
| Services | Business logic and third-party calls | `server/src/services/` |
| Models | Mongoose schemas and indexes | `server/src/models/` |
| Middleware | Auth, CSRF, validation, rate limits, logging, errors | `server/src/middleware/` |
| Client services | Typed API calls and refresh-on-401 interceptor | `client/src/services/` |

---

## Getting Started

### Prerequisites

- Node.js 20+
- MongoDB Atlas cluster (or local MongoDB)
- Google Gemini API key — <https://aistudio.google.com/apikey>
- Google OAuth 2.0 Client ID — <https://console.cloud.google.com/apis/credentials>
- Optional: Resend API key for password-reset emails

### Installation

```bash
git clone https://github.com/BeldhariSwapna/Smart-Code-Translator.git
cd Smart-Code-Translator

cd server && npm install
cd ../client && npm install
```

### Configuration

Copy [`.env.example`](./.env.example) to `server/.env` and fill in the values.
The server validates configuration at startup and exits with a clear message if
required values are missing or invalid.

Minimum for local development:

```env
PORT=5000
NODE_ENV=development
CLIENT_URL=http://localhost:5173
MONGODB_URI=mongodb+srv://<user>:<pass>@<cluster>.mongodb.net/<db>
JWT_SECRET=<at-least-32-random-characters>
GOOGLE_CLIENT_ID=<google-oauth-client-id>
GEMINI_API_KEY=<gemini-api-key>
```

Generate a JWT secret:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Client `client/.env`:

```env
VITE_API_URL=http://localhost:5000/api
# VITE_SENTRY_DSN=<optional>
```

The frontend's Google OAuth Client ID is set in `client/src/main.jsx`; the
backend's `GOOGLE_CLIENT_ID` must be the same value. In Google Cloud Console,
add every origin that serves the app (for example `http://localhost:5173` and
your deployed frontend URL) under **Authorized JavaScript origins** for that
OAuth client.

### Run Locally

Install dependencies in `server/` and `client/` as shown above, then start each
app in its own terminal:

```bash
# Terminal 1 — backend (http://localhost:5000)
cd server
npm run dev

# Terminal 2 — frontend (http://localhost:5173)
cd client
npm run dev
```

> The root `package.json` also has a `dev` script that runs both apps with
> `concurrently`; install `concurrently` first if you want to use it
> (`npm install --no-save concurrently`). Running the two commands above is the
> zero-extra-dependency option.

### Tests and Checks

```bash
# From the repository root
npm test                     # server + client tests

# Server
cd server
npm run lint                 # ESLint
npm test                     # Vitest + Supertest (no database required)
npm run check                # lint + tests

# Client
cd client
npm run lint
npm test
npm run build
```

---

## API Reference

Base URL: `/api`. Browser requests authenticate with httpOnly cookies; API
clients can send `Authorization: Bearer <access-token>`.

### Auth

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `POST` | `/auth/register` | — | Create account; sets session cookies |
| `POST` | `/auth/login` | — | Email/password login; sets session cookies |
| `POST` | `/auth/google` | — | Google credential login; sets session cookies |
| `POST` | `/auth/refresh` | Refresh cookie | Rotate refresh token, issue new access token |
| `POST` | `/auth/logout` | Optional | Revoke current session, clear cookies |
| `GET` | `/auth/me` | Yes | Current user profile |
| `POST` | `/auth/logout-all` | Yes | Revoke every session (bumps token version) |
| `POST` | `/auth/forgot-password` | — | Email a single-use reset link (generic response) |
| `POST` | `/auth/reset-password` | — | Set a new password; revokes all sessions |

### Code

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `POST` | `/code/translate` | Yes | `{ code, sourceLanguage, targetLanguage }` |
| `POST` | `/code/analyze` | Yes | `{ code, language }` |
| `POST` | `/code/optimize` | Yes | `{ code, language }` |
| `POST` | `/code/explain` | Yes | `{ code, language }` |
| `POST` | `/code/chat` | Yes | `{ code, language, messages[] }` |

### History

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/history` | Yes | Paginated list (`page`, `limit`, `type`, `language`, `favorite`) |
| `GET` | `/history/:id` | Yes | Single entry |
| `DELETE` | `/history/:id` | Yes | Delete entry |
| `DELETE` | `/history/clear` | Yes | Delete all entries |
| `PATCH` | `/history/:id/favorite` | Yes | Toggle favourite |

### System

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/health` | — | `200` when MongoDB is connected, `503` otherwise |
| `GET` | `/metrics` | Token | JSON metrics; `?format=prometheus` for text exposition |

Errors are JSON with a stable shape:

```json
{
  "success": false,
  "code": "VALIDATION_ERROR",
  "message": "email: Invalid email address",
  "details": [{ "field": "email", "message": "Invalid email address" }],
  "requestId": "…"
}
```

---

## Testing

### Automated tests

| Area | What is covered |
|---|---|
| Observability & rate limiting | Request IDs, access logs, metrics counters, draft-7 headers, 429 body, per-user keys, error handler, health/metrics protection, full app wiring |
| Auth & tokens | Access-token signing/verification, cookie flags (`HttpOnly`, path, clearing), middleware rejection of missing/revoked/legacy tokens, token-version checks |
| Session security | Refresh-token rotation, expiry, reuse detection that revokes all sessions, revocation, session activity checks |
| Auth service | Account lockout after repeated failures, identical error for unknown email vs wrong password, public user projection, hashed single-use reset tokens |
| CSRF | Allowed origin accepted, unknown origins rejected on state-changing methods, safe methods unaffected |
| Validation | Field-level errors, email normalization, invalid languages, oversized payloads, chat message shape, pagination bounds, malformed ObjectIds |
| Gemini resilience | Retry on 429, no retry on 400, fallback models on 5xx/timeout, prompt-size guard, all-models-down 503, circuit breaker |
| Metrics | Counter aggregation, per-operation AI stats, Prometheus exposition format |
| Client | API service module surface (Vitest); lint and production build verified in CI |

```bash
cd server && npm test      # 65 tests, 7 files (models and Gemini fetch are mocked; no DB needed)
cd client && npm test      # Vitest client test
cd server && npm run lint  # ESLint
cd client && npm run lint  # ESLint
cd client && npm run build # production build
```

CI runs all of the above plus `npm audit --omit=dev --audit-level=high` for both
packages on every push and pull request.

### Manual smoke test

1. Register and log in; confirm cookies are `HttpOnly` and history loads.
2. Run Translate, Analyze, Optimize and Explain, then check History saved them.
3. Open the AI Mentor chat and ask a follow-up question.
4. Log out and confirm authenticated routes return `401`.
5. Request a password reset (requires `RESEND_API_KEY`), set a new password, and
   confirm old sessions are invalidated.

---

## Code0 Usage Experience

This project is developed in VS Code with the **CodeZero (Code0) AI IDE**
extension — [`frigga.code0`](https://marketplace.visualstudio.com/items?itemName=frigga.code0),
v2.3.5 — alongside the regular editor and terminal workflow.

### Setup in this project

- Installed `frigga.code0` v2.3.5 in VS Code and opened the Smart Code
  Translator repository in the Code0 workspace.
- Code0's local workspace (`~/.code0`) provides the **Code-Zero** lead agent,
  which can delegate to read-only specialist agents (PR Reviewer, Security
  Reviewer, Git Helper, Bug Hunter, Test Writer).
- Code0 views used while working on this repository: **Chat** (codebase-aware
  assistant), **Graph** (module/repository dependency graph), **Functions**
  (cross-file call tracing), **Git Tree** (diff, blame, history) and **Tasks**.

### Activities

> The activity log will be filled in from actual Code0 sessions on this
> repository (goal/task, how Code0 helped, what was verified independently,
> and the final outcome). No activities are listed here until they have
> actually been performed.

---

## Known Limitations

- **Password policy:** minimum 8 characters; breached-password checks and
  mandatory email verification are not implemented.
- **Reset email delivery:** requires `RESEND_API_KEY`; without it, production
  does not deliver reset emails (links are logged only in development).
- **In-memory limits and metrics:** rate-limit counters and `/api/metrics` are
  per process unless `RATE_LIMIT_STORE=redis` and `REDIS_URL` are configured.
- **AI availability:** depends on Gemini quotas and network health; when every
  configured model fails the API returns `503` and the user retries. Responses
  are not streamed.
- **Input size:** code is capped at 100,000 characters per request (JSON body
  limit 1 MB).
- **Account deletion:** users can delete individual or all history entries, but
  there is no self-service account deletion endpoint.
- **Infrastructure:** single MongoDB Atlas cluster and a single Render web
  service; no multi-region failover. Free Render instances spin down after
  inactivity.
- **Backups:** application backups are artifacts retained for 30 days; they
  complement, not replace, Atlas point-in-time backups.
- **Client tests:** automated coverage is concentrated on the backend; the
  client suite only checks service wiring while lint/build are enforced in CI.

---

## Security

- **Sessions** — access JWT (15 min) is bound to a database session (`sid`) and
  the user's `tokenVersion`. Refresh tokens (7 days) are opaque, stored only as
  SHA-256 hashes, rotated on every refresh, and revoked on logout.
- **Refresh reuse detection** — replaying a rotated token revokes every session
  for that user and is logged as a security event.
- **Cookies** — `httpOnly`, `Secure` in production, `SameSite=None` for the
  cross-site Vercel → Render setup. The refresh cookie is scoped to `/api/auth`.
- **CSRF** — state-changing requests are rejected unless the `Origin` header is
  `CLIENT_URL` or the API's own origin. Bearer-token clients without an Origin
  header are unaffected.
- **Passwords** — bcrypt cost 12, hashes excluded from queries by default.
- **Lockout** — accounts lock after `MAX_FAILED_LOGINS` failures for
  `LOGIN_LOCK_MINUTES`; login responses never reveal whether an email exists.
- **Password reset** — single-use hashed token, 30-minute expiry, all sessions
  revoked on success.
- **Validation** — Zod schemas bound code size (100k chars), languages,
  pagination, ObjectIds and chat message shape.
- **Headers/transport** — Helmet, HSTS in production, CORS restricted to
  `CLIENT_URL`, 1 MB JSON body limit.
- **Secrets** — `.env` is git-ignored; `render.yaml` uses `sync: false`.
  See [PRODUCTION_CHECKLIST.md](./docs/PRODUCTION_CHECKLIST.md) for rotation
  steps, including secrets that were previously committed.

---

## Logging, Monitoring & Rate Limiting

### Logging

- Every request gets a correlation ID (safe incoming `X-Request-Id` or
  generated), returned as `X-Request-Id` and included in error bodies.
- One structured access log per request: method, path, status, duration, IP,
  user ID, user agent, request ID. Level follows the outcome.
- Application events: auth (masked emails), Gemini calls (operation, model,
  duration, token counts — never prompts/responses), rate-limit rejections,
  validation failures, unhandled errors.
- Sensitive fields (`password`, `token`, `secret`, `authorization`, `cookie`,
  `api_key`, …) are redacted automatically.
- JSON logs in production; pretty logs in development. Optional rotating file
  logs under `server/logs/` (`LOG_TO_FILE=false` disables).

### Monitoring

- **Sentry** — set `SENTRY_DSN` to capture 5xx errors and client exceptions.
- **`GET /api/health`** — readiness probe (MongoDB state + uptime).
- **`GET /api/metrics`** — request totals, status breakdown, latency, 5xx,
  rate-limit rejections per limiter, AI counts/errors/latency, memory, uptime.
  Send `Authorization: Bearer <METRICS_TOKEN>` or
  `X-Metrics-Token: <METRICS_TOKEN>`. Without a token the endpoint is only
  available outside production.
- **Prometheus** — `GET /api/metrics?format=prometheus` returns text
  exposition format (`sc_*` metrics) for scraping.

### Rate limiting

| Limiter | Scope | Default | Env overrides | Key |
|---|---|---|---|---|
| `api` | All `/api` routes (health/metrics excluded) | 100 / 15 min | `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_MS` | IP |
| `ai` | `/api/code/*` | 10 / 1 min | `AI_RATE_LIMIT_MAX`, `AI_RATE_LIMIT_WINDOW_MS` | User ID, else IP |
| `auth` | register / login / google / password reset | 20 / 15 min (successes excluded) | `AUTH_RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_WINDOW_MS` | IP |
| `refresh` | `/api/auth/refresh` | 60 / 15 min | `REFRESH_RATE_LIMIT_MAX` | IP |

Responses include `RateLimit` / `RateLimit-Policy` headers; rejections return
`429` with `Retry-After`, `code: "RATE_LIMITED"`, `limiter`,
`retryAfterSeconds` and `requestId`. Counters are in memory per instance by
default; set `RATE_LIMIT_STORE=redis` and `REDIS_URL` to share them across
instances.

### Gemini resilience

Requests have a timeout (`GEMINI_TIMEOUT_MS`), bounded exponential-backoff
retries on 429/5xx/network errors, automatic fallback models
(`GEMINI_FALLBACK_MODELS`), a per-model circuit breaker (60 s after 3 failures)
and a prompt-size guard (`GEMINI_MAX_PROMPT_CHARS`). When every model is
unavailable the API returns `503` with a retry message.

---

## Backups

Application-level backups use gzipped MongoDB Extended JSON, preserving
`ObjectId`/`Date` types.

```bash
cd server
npm run backup                                  # -> backups/backup-<timestamp>.json.gz
npm run restore -- backups/<file>.json.gz        # upsert documents
npm run restore -- backups/<file>.json.gz --wipe # replace collection contents
```

`.github/workflows/backup.yml` runs daily at 02:15 UTC (and on demand) using the
`MONGODB_URI` repository secret, then uploads the backup as a 30-day artifact.
Atlas backups should remain enabled as a second layer.

See [RUNBOOK.md](./docs/RUNBOOK.md#4-backups) for the restore rehearsal.

---

## Deployment

### Frontend — Vercel

1. Import the repository at <https://vercel.com/new>.
2. Set **Root Directory** to `client/`.
3. Add `VITE_API_URL=https://<render-service>/api` and optionally
   `VITE_SENTRY_DSN`. The Google OAuth client ID is already configured in
   `client/src/main.jsx`.
4. Deploy.

### Backend — Render

1. Create a Web Service from the repository.
2. Set **Root Directory** to `server/`, build `npm ci --omit=dev`, start
   `npm start`.
3. `render.yaml` configures `NODE_ENV`, `CLIENT_URL`, `TRUST_PROXY`,
   `JWT_ACCESS_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_DAYS` and the health check.
4. Add secrets in the Render dashboard (they are `sync: false` in
   `render.yaml`): `MONGODB_URI`, `JWT_SECRET`, `GOOGLE_CLIENT_ID`,
   `GEMINI_API_KEY`.
5. Recommended: `RESEND_API_KEY`, `EMAIL_FROM`, `APP_URL`, `METRICS_TOKEN`,
   `SENTRY_DSN`.
6. Deploy, then verify `/api/health` returns `200`.

> **Before going live:** rotate the MongoDB password and `JWT_SECRET` — earlier
> versions of `render.yaml` contained live credentials in git history. Follow
> [PRODUCTION_CHECKLIST.md](./docs/PRODUCTION_CHECKLIST.md).

---

## Project Structure

```
smart-code-translator/
├── client/                     # React frontend
│   ├── src/
│   │   ├── components/         # UI (editor, output, chatbot, error boundary)
│   │   ├── constants/          # Language definitions
│   │   ├── context/            # Auth + code context
│   │   ├── pages/              # Login, register, reset, home, history
│   │   └── services/           # Axios client (refresh interceptor) + API calls
│   └── vercel.json
├── server/                     # Express backend
│   ├── scripts/                # backup.js, restore.js
│   ├── src/
│   │   ├── config/             # env validation, DB, Gemini, Google
│   │   ├── constants/          # Prompts, languages
│   │   ├── controllers/        # Route handlers
│   │   ├── middleware/         # Auth, validation, CSRF, rate limits, errors, logs
│   │   ├── models/             # User, Session, History
│   │   ├── routes/             # Auth, code, history, system
│   │   ├── services/           # Business logic + session/email/AI
│   │   ├── utils/              # Logger, metrics, tokens, prompt parsing
│   │   └── validation/         # Zod schemas
│   └── tests/                  # Vitest + Supertest
├── docs/
│   ├── PRODUCTION_CHECKLIST.md
│   ├── RUNBOOK.md
│   └── screenshots/            # Application screenshots used in this README
├── .github/workflows/          # CI + nightly backup
├── .env.example
├── render.yaml
└── README.md
```

---

## Operations

- [Production readiness checklist](./docs/PRODUCTION_CHECKLIST.md)
- [Operations runbook](./docs/RUNBOOK.md) — deploy, incidents, backups,
  secret rotation, rollback

---

## License

[MIT](LICENSE)
