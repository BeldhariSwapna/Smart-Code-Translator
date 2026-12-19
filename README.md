<div align="center">
  <h1>Smart Code Translater</h1>
  <p>AI-powered code translation, analysis, optimization, and mentorship — powered by <strong>Google Gemini</strong>.</p>
  <p>
    <a href="#features">Features</a> •
    <a href="#tech-stack">Tech Stack</a> •
    <a href="#getting-started">Getting Started</a> •
    <a href="#deployment">Deployment</a> •
    <a href="#api-reference">API</a>
  </p>
</div>

---

## Overview

Smart Code Translater is a full-stack web application that leverages Google's Gemini AI to help developers translate code between 18+ programming languages, analyze complexity, optimize performance, explain code logic, and get real-time mentorship through an AI chatbot.

---

## Features

| Feature | Description |
|---|---|
| **Translate** | Convert code between 18+ languages with syntax-perfect output |
| **Analyze** | Get time & space complexity analysis with improvement suggestions |
| **Optimize** | Receive performance-optimized code alternatives |
| **Explain** | Understand complex code in simple natural language |
| **AI Mentor** | Floating chatbot that's aware of your current editor code — ask questions conversationally |
| **History** | Search, filter by type/language, bookmark favorites, paginated |
| **Auth** | Email/password registration + Google OAuth |
| **Diff View** | Side-by-side comparison of original vs translated code |
| **Download** | Export translated/optimized code as files |

---

## Tech Stack

```
Frontend         React 19 · Vite · Tailwind CSS 3 · Monaco Editor
Backend          Node.js · Express 5 · Mongoose
Database         MongoDB Atlas
AI               Google Gemini (gemini-3.5-flash)
Auth             JWT · Google OAuth 2.0
Logging          Winston (structured + file logs, request IDs)
Monitoring       Sentry (optional) · /api/metrics · /api/health
Rate Limiting    express-rate-limit (per IP / per user)
Testing          Vitest · Supertest
CI/CD            GitHub Actions
```

---

## Getting Started

### Prerequisites

- Node.js 20+
- MongoDB Atlas cluster (or local instance)
- Google Gemini API key ([get one free](https://aistudio.google.com/apikey))
- Google OAuth 2.0 Client ID ([create in GCP Console](https://console.cloud.google.com/apis/credentials))

### Installation

```bash
# Clone the repository
git clone https://github.com/BeldhariSwapna/Smart-Code-Translator.git
cd smart-code-translater

# Install server dependencies
cd server
npm install

# Install client dependencies
cd ../client
npm install
```

### Configuration

**Server** — `server/.env`

```env
PORT=5000
NODE_ENV=development
CLIENT_URL=http://localhost:5173
MONGODB_URI=mongodb+srv://<user>:<pass>@cluster0.xxxxx.mongodb.net/smartCodeTranslator
JWT_SECRET=<64-char-random-string>
JWT_EXPIRES_IN=7d
GOOGLE_CLIENT_ID=<your-google-client-id>
GEMINI_API_KEY=<your-gemini-api-key>

# Observability & rate limiting (all optional — see .env.example)
LOG_LEVEL=info
TRUST_PROXY=1
SENTRY_DSN=
METRICS_TOKEN=
RATE_LIMIT_MAX=100
AI_RATE_LIMIT_MAX=10
AUTH_RATE_LIMIT_MAX=20
```

> On Render set `TRUST_PROXY=1` so rate limiting sees real client IPs. See [.env.example](.env.example) for the full list of logging, monitoring, and rate-limit settings.

**Client** — `client/.env`

```env
VITE_API_URL=http://localhost:5000/api
VITE_GOOGLE_CLIENT_ID=<your-google-client-id>
```

### Run Locally

```bash
# Terminal 1 — Server
cd server
npm run dev

# Terminal 2 — Client
cd client
npm run dev
```

Open [http://localhost:5173](http://localhost:5173)

### Run Tests

```bash
# All tests
npm test

# Server only
cd server && npm test

# Client only
cd client && npm test
```

---

## Logging, Monitoring & Rate Limiting

### Logging

Every request gets a correlation ID (reused from a safe incoming `X-Request-Id` header or generated), returned on the `X-Request-Id` response header and included in error bodies. `req.log` is a child logger carrying that ID.

- **Access logs** — one structured line per request: method, path, status, duration, IP, user ID, user agent, request ID. Level follows the outcome (`5xx` → `error`, `4xx` → `warn`, otherwise `info`). Health/metrics probes log at `debug` only.
- **Application logs** — auth events (registration, login success/failure with masked email, logout), Gemini calls (operation, model, duration, token counts — never prompt/response content), rate-limit rejections, and unhandled errors.
- **Sensitive data** — fields matching password, token, secret, authorization, cookie, API key, etc. are automatically replaced with `[REDACTED]`.
- **Output** — pretty console logs in development; JSON logs in production. In production, logs are also written to `server/logs/combined.log` and `server/logs/error.log` (10 MB rotation, 5 files) unless `LOG_TO_FILE=false`.
- **Process-level** — `unhandledRejection` and `uncaughtException` are logged (and sent to Sentry when configured); `SIGTERM`/`SIGINT` trigger a graceful shutdown with log + Sentry flush.

### Monitoring

- **Sentry** (optional) — set `SENTRY_DSN` to enable error tracking. 5xx errors are captured automatically; errors include `requestId` and the authenticated user ID. Set `SENTRY_TRACES_SAMPLE_RATE` (0–1) to control performance tracing.
- **`GET /api/health`** — liveness/readiness probe. Returns `200 { status: "ok" }` when MongoDB is connected and `503 { status: "degraded" }` otherwise, plus DB state and uptime.
- **`GET /api/metrics`** — JSON snapshot of in-process metrics: request totals, status-code breakdown, average/max latency, 5xx count, rate-limit rejections per limiter, AI call counts/errors/latency per operation, memory usage and uptime. Send `Authorization: Bearer <METRICS_TOKEN>` or `X-Metrics-Token: <METRICS_TOKEN>` when a token is configured; without a token the endpoint is only exposed outside production.
- **Request IDs in error bodies** — use the returned `requestId` to find the matching log line, or `eventId` to look up the Sentry event.

### Rate limiting

| Limiter | Scope | Default | Env overrides | Key |
|---|---|---|---|---|
| `api` | All `/api` routes (health/metrics excluded) | 100 / 15 min | `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_MS` | Client IP |
| `ai` | `/api/code/*` (translate, analyze, optimize, explain, chat) | 10 / 1 min | `AI_RATE_LIMIT_MAX`, `AI_RATE_LIMIT_WINDOW_MS` | `user:<id>` when authenticated, else IP |
| `auth` | `/api/auth/register`, `/login`, `/google` | 20 / 15 min (successful attempts don't count) | `AUTH_RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_WINDOW_MS` | Client IP |

Responses include standard `RateLimit-Policy`/`RateLimit` headers. When a limit is exceeded the API returns `429` with `Retry-After`, plus:

```json
{
  "success": false,
  "code": "RATE_LIMITED",
  "message": "Too many AI requests. Please slow down.",
  "limiter": "ai",
  "retryAfterSeconds": 42,
  "requestId": "…"
}
```

Every rejection is logged and counted in `/api/metrics`. Counters are stored in memory per instance; if you scale to multiple instances, configure a shared store (e.g. Redis) in `rateLimit.middleware.js`.

---

## Deployment

### Frontend — Vercel

| Step | Action |
|---|---|
| 1 | Push repo to GitHub |
| 2 | Import repo in [Vercel](https://vercel.com/new) |
| 3 | Set **Root Directory** to `client/` |
| 4 | Add env vars: `VITE_API_URL`, `VITE_GOOGLE_CLIENT_ID` |
| 5 | Deploy |

### Backend — Render

| Step | Action |
|---|---|
| 1 | Create [Render Web Service](https://render.com) from same repo |
| 2 | Set **Root Directory** to `server/` |
| 3 | **Build Command:** `npm install` |
| 4 | **Start Command:** `npm start` |
| 5 | Set the secret env vars in the Render dashboard (`MONGODB_URI`, `JWT_SECRET`, `GOOGLE_CLIENT_ID`, `GEMINI_API_KEY`); `render.yaml` references them with `sync: false` so no secrets live in the repo |
| 6 | Set `NODE_ENV=production` and `CLIENT_URL` to your Vercel domain (already set in `render.yaml`), and keep `TRUST_PROXY=1` so rate limiting sees real client IPs |
| 7 | Deploy |

---

## API Reference

All endpoints except `/api/auth/*`, `/api/health`, and `/api/metrics` require a `Bearer <token>` in the `Authorization` header.

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `POST` | `/api/auth/register` | — | Register with name, email, password |
| `POST` | `/api/auth/login` | — | Login with email, password |
| `POST` | `/api/auth/google` | — | Google OAuth sign-in |
| `GET` | `/api/auth/me` | ✓ | Get authenticated user profile |
| `POST` | `/api/code/translate` | ✓ | Translate code between languages |
| `POST` | `/api/code/analyze` | ✓ | Analyze time/space complexity |
| `POST` | `/api/code/optimize` | ✓ | Suggest optimized code |
| `POST` | `/api/code/explain` | ✓ | Explain code in plain language |
| `POST` | `/api/code/chat` | ✓ | AI mentor conversation |
| `GET` | `/api/history` | ✓ | List history (paginated) |
| `POST` | `/api/history` | ✓ | Save history entry |
| `DELETE` | `/api/history/:id` | ✓ | Delete history entry |
| `PATCH` | `/api/history/:id` | ✓ | Update entry (favorite toggle, etc.) |
| `GET` | `/api/health` | — | Health/readiness check (200 ok, 503 degraded) |
| `GET` | `/api/metrics` | Token (see above) | Monitoring metrics snapshot |

---

## Project Structure

```
smart-code-translater/
├── client/                   # React frontend
│   ├── public/
│   ├── src/
│   │   ├── components/       # UI components
│   │   ├── constants/        # Language definitions
│   │   ├── context/          # React context providers
│   │   ├── pages/            # Route pages
│   │   └── services/         # API client functions
│   ├── vercel.json           # Vercel deployment config
│   └── vite.config.js
├── server/                   # Express backend
│   ├── src/
│   │   ├── config/           # DB, Gemini, Google Auth config
│   │   ├── constants/        # Prompts, language mappings
│   │   ├── controllers/      # Route handlers
│   │   ├── middleware/        # Auth, request context/access logs, rate limiting, error handling
│   │   ├── models/           # Mongoose schemas
│   │   ├── routes/           # Route definitions (+ system routes: health, metrics)
│   │   ├── services/         # Business logic
│   │   └── utils/            # Logger (redaction), metrics registry, JWT, prompt parser
│   └── tests/
├── .github/workflows/        # CI/CD pipelines
├── .env.example              # Environment variable reference
├── .gitignore
└── README.md
```

---

## License

[MIT](LICENSE)
