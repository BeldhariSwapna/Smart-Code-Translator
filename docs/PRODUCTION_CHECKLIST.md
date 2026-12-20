# Production Readiness Checklist

Use this before pointing real users at the app, and again before any major
release. Items marked **[owner]** need action from the repository owner
(dashboard or external accounts), not from code changes.

## 1. Secrets and credentials

- [ ] **[owner] Rotate the MongoDB Atlas database user password.** Earlier
      versions of `render.yaml` contained a live connection string in git
      history; treat that password as compromised.
- [ ] **[owner] Generate a new `JWT_SECRET`** (at least 32 chars, ideally 48
      random bytes):
      `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`
      Rotating it logs every user out, which is the safe default.
- [ ] **[owner] Rotate the Google OAuth client secret** if it was ever shared,
      and confirm the authorised JavaScript origins include the Vercel domain.
- [ ] **[owner] Rotate the Gemini API key** if it was ever committed or shared.
- [ ] All secrets are set in the Render dashboard (Environment), never in
      `render.yaml`, `.env` files, or source code. `render.yaml` uses
      `sync: false` for secrets.
- [ ] `.env` is not committed (`git check-ignore server/.env`).
- [ ] Consider `git filter-repo`/BFG to purge historical secrets from the
      repository (optional once everything above is rotated).

## 2. Runtime configuration

- [ ] `NODE_ENV=production`.
- [ ] `CLIENT_URL` is the exact https frontend origin (no trailing slash,
      no wildcard). It is used for CORS, CSRF Origin checks and reset links.
- [ ] `TRUST_PROXY=1` on Render so rate limiting sees real client IPs.
- [ ] `JWT_ACCESS_EXPIRES_IN=15m`, `JWT_REFRESH_EXPIRES_DAYS=7`.
- [ ] `APP_URL` set to the frontend URL if it differs from `CLIENT_URL`.
- [ ] `RESEND_API_KEY` and `EMAIL_FROM` set, otherwise password-reset emails
      are not delivered in production.
- [ ] `METRICS_TOKEN` set to a long random value (otherwise `/api/metrics`
      returns 404 in production).
- [ ] Optional: `SENTRY_DSN` + `SENTRY_ENVIRONMENT` + `SENTRY_TRACES_SAMPLE_RATE`.
- [ ] Optional (multi-instance only): `RATE_LIMIT_STORE=redis` and `REDIS_URL`.
- [ ] `npm start` exits immediately with a clear message if required env vars
      are missing or invalid (fail-fast validation).

## 3. Database

- [ ] Atlas cluster allows connections from Render (IP allow-list or private
      endpoint), and the database user has only the required privileges.
- [ ] Automated Atlas backups are enabled (in addition to the app backup job).
- [ ] Indexes exist: `users.email` (unique), `sessions.refreshTokenHash`
      (unique), `sessions.expiresAt` (TTL), `histories.userId`.
- [ ] `MONGODB_URI` includes `retryWrites=true&w=majority` and points at the
      production database, not a dev/test one.

## 4. Authentication and sessions

- [ ] Browser auth uses httpOnly cookies; no tokens are stored in
      `localStorage` or `sessionStorage`.
- [ ] Production cookies are `Secure` + `SameSite=None` (cross-site Vercel ->
      Render), and the API is served over HTTPS only.
- [ ] Refresh-token rotation works: calling `/api/auth/refresh` twice with the
      same token returns 401 and revokes the user's sessions.
- [ ] Logout revokes the session server-side immediately.
- [ ] "Log out everywhere" (`POST /api/auth/logout-all`) invalidates access
      tokens via `tokenVersion`.
- [ ] Password reset invalidates all sessions and cannot be used to enumerate
      accounts.
- [ ] Account lockout is active after `MAX_FAILED_LOGINS` failures.

## 5. Transport and headers

- [ ] Frontend and API are HTTPS-only; HSTS is enabled by `helmet`.
- [ ] CORS allows only `CLIENT_URL` and sends credentials.
- [ ] CSRF Origin check rejects unknown origins on POST/PATCH/DELETE.
- [ ] JSON body limit is 1 MB; code inputs are additionally capped at
      100,000 characters by validation.

## 6. Rate limiting and abuse

- [ ] `api`, `ai`, `auth` and `refresh` limiters are active.
- [ ] 429 responses include `Retry-After` and `RateLimit` headers.
- [ ] For more than one instance, a shared Redis store is configured;
      otherwise limits are per process.
- [ ] Consider an edge/WAF rate limit at the platform level as defence in
      depth.

## 7. Observability

- [ ] `GET /api/health` returns 200; Render health check points at it.
- [ ] `GET /api/metrics` is protected by `METRICS_TOKEN` and returns JSON;
      `?format=prometheus` returns Prometheus text.
- [ ] Logs are JSON in production, include `requestId`, and redact secrets.
- [ ] `X-Request-Id` is returned on every response and included in error
      bodies.
- [ ] Sentry receives a test error and the event includes the request ID.
- [ ] A log drain or platform log retention is configured; logs are not only
      on the ephemeral instance disk.
- [ ] Uptime monitor hits `/api/health` from outside Render.

## 8. Backups and recovery

- [ ] `MONGODB_URI` is stored as a GitHub Actions secret named `MONGODB_URI`.
- [ ] The nightly `Database Backup` workflow runs successfully
      (Actions -> Database Backup -> Run workflow).
- [ ] A restore has been rehearsed against a non-production database:
      `npm run restore -- <file>.json.gz --wipe`.
- [ ] Backup artifacts have a retention period that matches your policy
      (default 30 days).
- [ ] Atlas backups cover the gap between application backups.

## 9. CI/CD

- [ ] CI runs server lint + tests + production dependency audit.
- [ ] CI runs client lint + build + tests + production dependency audit.
- [ ] Branch protection requires CI to pass before merging to `main`.
- [ ] Render and Vercel deploy only from `main` (or from reviewed PRs).
- [ ] Rollback path is known: redeploy the previous Render deploy / Vercel
      deployment.

## 10. Product and legal

- [ ] Privacy policy / terms describe what code and account data is stored.
- [ ] Users can delete history and their account data (support process at
      minimum).
- [ ] Support contact and status page exist.
- [ ] Gemini usage and costs are monitored; quotas and billing alerts are set.
