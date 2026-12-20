# Operations Runbook

Day-2 operations for Smart Code Translator: deploy, monitor, diagnose, back up,
restore and roll back.

- **Frontend:** Vercel (root `client/`)
- **Backend:** Render web service (root `server/`)
- **Database:** MongoDB Atlas
- **AI:** Google Gemini

---

## 1. Deploy

### Normal deploy

1. Merge to `main` after CI passes (server lint/test/audit, client lint/build/test/audit).
2. Render auto-deploys the API; Vercel auto-deploys the frontend.
3. Watch the Render deploy log for `MongoDB connected`, `Sentry initialized`
   (if configured) and `Server running on port ...`.
4. Verify:
   - `curl -s https://<api-domain>/api/health` → `200` with `"status":"ok"`.
   - Sign in, run one translate request.
   - `GET /api/metrics` with the metrics token returns counters.

### First deploy / new environment

Follow [PRODUCTION_CHECKLIST.md](./PRODUCTION_CHECKLIST.md) first. At minimum:

```env
NODE_ENV=production
CLIENT_URL=https://<frontend-domain>
TRUST_PROXY=1
MONGODB_URI=<atlas-uri>
JWT_SECRET=<48-byte random>
GOOGLE_CLIENT_ID=<oauth-client-id>
GEMINI_API_KEY=<gemini-key>
METRICS_TOKEN=<long-random>
RESEND_API_KEY=<resend-key>
EMAIL_FROM=Smart Code Translator <no-reply@yourdomain.com>
```

`npm start` fails fast with a list of missing/invalid variables.

### Manual redeploy / restart

- Render: **Manual Deploy → Deploy latest commit** (or **Restart**).
- Vercel: **Deployments → Redeploy**.

---

## 2. Health and monitoring

| Signal | Where | Healthy |
|---|---|---|
| Liveness/readiness | `GET /api/health` | `200`, `status: ok`, `db: connected` |
| Metrics (JSON) | `GET /api/metrics` | `200` with token |
| Metrics (Prometheus) | `GET /api/metrics?format=prometheus` | `200` text/plain |
| Errors | Sentry (if `SENTRY_DSN` set) | No new high-volume issues |
| Logs | Render log stream / log drain | No `error` spike, no restart loop |

Useful metrics:

- `sc_requests_by_status_total{status="5xx"}` — server errors.
- `sc_errors_5xx_total` — total 5xx.
- `sc_request_duration_ms_sum` / `sc_request_duration_ms_count` — mean latency.
- `sc_rate_limited_by_limiter_total{limiter="ai"}` — AI abuse or too-tight limits.
- `sc_ai_request_errors_total{operation="translate"}` — Gemini failures.
- `sc_process_memory_bytes{type="heapUsed"}` — memory pressure.

Every response carries `X-Request-Id`; error bodies include `requestId` and,
when Sentry captured the error, `eventId`.

---

## 3. Common incidents

### `/api/health` returns 503 (`db: disconnected`)

1. Check Atlas status and the cluster's IP allow-list (Render egress IPs or
   `0.0.0.0/0` if that is your policy).
2. Check `MONGODB_URI` in Render: correct user, password, database, and
   `retryWrites=true&w=majority`.
3. Check Atlas user password/rotation and connection limits.
4. Restart the Render service after fixing credentials.

### Users get 401 and are logged out unexpectedly

1. `JWT_SECRET` changed → all sessions invalid. Expected after rotation.
2. Password reset / "log out everywhere" bumps `tokenVersion` → expected.
3. Refresh token reuse detected → all sessions revoked. Look for
   `Refresh token reuse detected` in logs; treat as possible token theft.
4. Cookies not sent: confirm `CLIENT_URL` exactly matches the browser origin,
   HTTPS is used, `SameSite=None; Secure` cookies are present in DevTools, and
   the frontend axios instance has `withCredentials: true`.

### 403 `ORIGIN_NOT_ALLOWED`

The browser sent an `Origin` that is not `CLIENT_URL` or the API's own origin.
Fix `CLIENT_URL` (scheme, host, port, no trailing slash) and redeploy.

### 429 `RATE_LIMITED`

- Check `limiter` in the response body and `retryAfterSeconds`.
- Raise `AI_RATE_LIMIT_MAX` / `RATE_LIMIT_MAX` only if the limit is genuinely
  too low for real usage.
- If multiple instances are running, configure Redis (`RATE_LIMIT_STORE=redis`,
  `REDIS_URL`) so limits are shared.
- Repeated 429s from one IP may be abuse; consider platform-level blocking.

### AI requests fail (503, slow, or `All Gemini models failed`)

1. Check Google AI Studio status and the Gemini API key/quota.
2. The client retries 429/5xx with backoff, falls back to
   `GEMINI_FALLBACK_MODELS`, and opens a 60-second circuit per model after
   3 failures. Logs show `Gemini circuit opened` / `Skipping Gemini model`.
3. If all models are down, users receive `503` with a retry message. No action
   is needed on the app side; monitor and wait.
4. Oversized prompts are rejected with `413` (`GEMINI_MAX_PROMPT_CHARS`).

### High memory / restarts

1. Check `sc_process_memory_bytes` and Render memory graphs.
2. Look for large request bodies (capped at 1 MB / 100k chars) or a log file
   filling disk (`LOG_TO_FILE=false` disables file logs on ephemeral disks).
3. Restart the service; if it recurs, capture a heap snapshot and investigate.

### Password reset email not received

1. Confirm `RESEND_API_KEY` and `EMAIL_FROM` are set and the sending domain is
   verified in Resend.
2. Check logs for `Password reset email failed` (status/detail).
3. The API always returns a generic success message, so check the account email
   spelling and spam folder.

---

## 4. Backups

### Automatic

`.github/workflows/backup.yml` runs daily at 02:15 UTC and on demand. It
requires the repository secret `MONGODB_URI`. Each run:

1. `npm run backup` in `server/` → `server/backups/backup-<timestamp>.json.gz`
   (gzipped MongoDB Extended JSON, preserves ObjectId/Date types).
2. Uploads it as a GitHub Actions artifact (`mongodb-backup-<run_id>`,
   30-day retention).

Run manually: **Actions → Database Backup → Run workflow**.

### Manual local backup

```bash
cd server
npm run backup
# -> backups/backup-2026-12-20T02-15-00-000Z.json.gz
```

`BACKUP_DIR` and `BACKUP_RETAIN_DAYS` control location and local pruning.

### Restore

> Restoring writes to the database in `MONGODB_URI`. Always restore to a
> staging database first, and take a fresh backup before restoring production.

```bash
cd server
# Merge/upsert documents (safer; keeps documents created after the backup)
npm run restore -- backups/backup-<timestamp>.json.gz

# Replace collection contents (destructive; matches the backup exactly)
npm run restore -- backups/backup-<timestamp>.json.gz --wipe
```

The restore script upserts by `_id` and reports per-collection counts.

### Rehearsal checklist

- [ ] Download an artifact from the latest workflow run.
- [ ] Create a staging database.
- [ ] Run restore with `--wipe` against staging.
- [ ] Verify user count, history count, and that login works.
- [ ] Record restore duration (target: within your RTO).

---

## 5. Secret rotation

Rotating `JWT_SECRET` logs everyone out. Rotate during a low-traffic window.

1. Generate a new value:
   `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`
2. Update the Render environment variable and redeploy.
3. Confirm `/api/health` is 200 and users can sign in again.
4. For MongoDB: rotate the Atlas user password, update `MONGODB_URI` in Render,
   redeploy, then confirm health and a history read/write.
5. For Gemini/Resend/Google OAuth: create the new key, update Render, redeploy,
   verify the feature, then revoke the old key.

---

## 6. Rollback

### Backend (Render)

1. **Deploys → previous successful deploy → Redeploy**.
2. If the database schema changed, roll back the code only when it is
   backward-compatible; otherwise restore the pre-deploy backup.

### Frontend (Vercel)

1. **Deployments → previous production deployment → Promote to Production**.

### Emergency stop

- Render: **Suspend** the service (returns platform errors to clients).
- Vercel: disable the project or roll back to the last good deployment.

---

## 7. CI failures

| Failure | Fix |
|---|---|
| Server lint | `cd server && npm run lint`, fix reported issues |
| Server tests | `cd server && npm test`; tests use mocks and need no MongoDB |
| Client lint | `cd client && npm run lint` |
| Client build | `cd client && npm run build` |
| Audit | `npm audit --omit=dev`; upgrade or override the vulnerable package |

The backup workflow fails if `MONGODB_URI` is missing or the database is
unreachable; check the repository secret and Atlas allow-list.
