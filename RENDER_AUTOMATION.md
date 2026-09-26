# Render Automation Deployment

The existing combined Node web service remains the deployment target. The automation runs inside its Express API and uses MongoDB for durable state. A separate continuously running worker service is not required.

## Render environment

The Render blueprint declares the additional runtime variables. Configure secret values in the Render service environment settings; do not add them to `render.yaml` or frontend build variables.

Required:

```env
MONGODB_URI=<MongoDB Atlas connection string>
MONGODB_DB_NAME=index_now_automation
ADMIN_SESSION_SECRET=<independent random secret, 32+ characters>
AUTOMATION_CRON_SECRET=<different independent random secret>
AUTOMATION_ENABLED=true
```

Keep the existing provider settings in the backend environment:

```env
INDEXNOW_KEY=
INDEXNOW_KEY_LOCATION=
BING_SUBMISSION_API_KEY=
INDEXNOW_ENDPOINT=https://api.indexnow.org/indexnow
```

Do not use `VITE_` on secrets. `MONGODB_URI` is never sent to the browser. Set `AUTOMATION_ENABLED=false` to pause the automated layer while leaving the manual console running.

## Bootstrap

Create the initial admin from a trusted environment with the application dependencies and network access to MongoDB:

```env
ADMIN_BOOTSTRAP_EMAIL=admin@example.com
ADMIN_BOOTSTRAP_PASSWORD=<strong unique password>
```

Run `pnpm bootstrap:admin` from the application directory, then remove both bootstrap values from the Render environment. The account creation script is insert-only; it does not overwrite a password.

## External cron service

Create an external schedule at 5- or 10-minute intervals. Configure it to call:

```text
POST https://YOUR_RENDER_SERVICE.onrender.com/api/automation/cron
Authorization: Bearer <the same AUTOMATION_CRON_SECRET>
Content-Type: application/json
Body: {}
```

Do not put the secret into a query string or request body. The endpoint validates it using constant-time comparison and returns 401 when absent or incorrect. Render's free service can sleep; the external caller wakes it, and the backend then performs the work.

Each invocation scans only a configurable small number of due sitemaps and processes a bounded number of queue jobs. Tune `AUTOMATION_MAX_SITEMAPS_PER_CRON`, `AUTOMATION_MAX_JOBS_PER_CRON`, `AUTOMATION_SCAN_CONCURRENCY`, and `AUTOMATION_JOB_CONCURRENCY` conservatively. MongoDB locks and unique indexes prevent concurrent cron calls from creating duplicate discovery cycles/jobs; stale processing locks are recovered on the next queue run.

## Health and verification

1. Deploy with `npm run build` and `npm start` as already configured.
2. Check `GET /api/ping` to confirm the web service responds.
3. Sign in at `/admin/login`; Settings should report database and cron configuration present without revealing values.
4. Add an approved-domain sitemap and run **Scan now** once.
5. Confirm discovered URLs, per-engine submission results, and audit logs are present in the dashboard.
6. Trigger the external cron and inspect its JSON summary and audit event.
7. Disable a sitemap and confirm later cron calls skip it.
8. Set `AUTOMATION_ENABLED=false` to verify automation stops while manual APIs remain available.

The existing Netlify function adapter is intentionally not used for automation: it does not include the same Express middleware and does not support Bing Content Submission. Keep this feature on the combined Express/Render service.
