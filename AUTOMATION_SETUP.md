# Sitemap Automation Setup

This guide covers the additive MongoDB-backed monitoring and admin system. The original manual Sitemap Mode, Single URL Mode, provider APIs, and debug output remain separate and do not require MongoDB.

## Architecture

```text
External Cron
  -> POST /api/automation/cron (Bearer secret)
  -> due sitemap scans (recursive sitemap-index parsing)
  -> MongoDB URL comparison and idempotent jobs
  -> bounded queue processing with atomic job locks
  -> existing IndexNow and Bing submission services
  -> MongoDB result history and audit events
  -> protected /admin dashboard
```

The automation uses the deployment's existing `INDEXNOW_KEY`, `INDEXNOW_KEY_LOCATION`, and `BING_SUBMISSION_API_KEY`. It does not keep provider credentials in MongoDB or return them to the browser. A deployment remains scoped to the domain configured by `INDEXNOW_KEY_LOCATION`.

## Environment configuration

Set these on the backend only. Never prefix secrets with `VITE_`.

```env
MONGODB_URI=
MONGODB_DB_NAME=index_now_automation
ADMIN_SESSION_SECRET=
AUTOMATION_CRON_SECRET=
AUTOMATION_ENABLED=true
ADMIN_BOOTSTRAP_EMAIL=
ADMIN_BOOTSTRAP_PASSWORD=
```

`MONGODB_URI`, `ADMIN_SESSION_SECRET`, and `AUTOMATION_CRON_SECRET` are secrets. Generate independent, high-entropy values for the two application secrets. The admin session secret must be at least 32 characters. The bootstrap password must be at least 14 characters.

Optional worker limits are configured in `.env.example`; the defaults keep sitemap and content work conservative for a small Render instance. Dates are stored as UTC.

## Create the first admin

1. In a trusted backend environment, set `MONGODB_URI`, `MONGODB_DB_NAME`, `ADMIN_SESSION_SECRET`, `ADMIN_BOOTSTRAP_EMAIL`, and `ADMIN_BOOTSTRAP_PASSWORD`.
2. Run `pnpm bootstrap:admin` from the `code/` application directory.
3. The script creates an administrator only if the email does not already exist. It stores a salted scrypt password hash, never the password.
4. Remove `ADMIN_BOOTSTRAP_EMAIL` and `ADMIN_BOOTSTRAP_PASSWORD` from the runtime environment after the command completes.
5. Open `/admin/login` on the deployed application and sign in.

There is no default username or password. The bootstrap operation does not reset an existing account.

## Configure sitemaps

In Admin > Sitemaps:

1. Add a sitemap URL from the approved deployment domain.
2. Choose a check interval (5 minutes through 24 hours).
3. Select one or more engines. All four are selected by default.
4. Choose **Scan now** for the initial discovery. The scan reports total URLs, existing URLs, new URLs, changed URLs, and jobs created.
5. Pause/resume or archive a sitemap as needed. Archiving is soft deletion and preserves URL and submission history.

Sitemap indexes and nested child sitemap files are processed recursively. Duplicate URL entries are normalized and ignored. Fragments and trailing path slashes are removed for comparison; query parameter order is normalized. The `www` prefix is normalized for comparison. URL paths are not lowercased because paths can be case-sensitive.

First-seen URLs create a submission cycle, including when `<lastmod>` is missing. A missing value is stored as `null`. Later scans only create another cycle for changed `lastmod` values when change detection is enabled. If `<lastmod>` is absent or unchanged, the record is updated as seen but not submitted again. Administrators can submit an unchanged URL manually.

## Schedule automatic scans

Configure an external scheduler to make an authenticated request every 5–10 minutes:

```http
POST https://YOUR_BACKEND_HOST/api/automation/cron
Authorization: Bearer YOUR_AUTOMATION_CRON_SECRET
Content-Type: application/json
```

The body can be `{}`. The scheduler is only a trigger; all sitemap discovery, URL comparison, queue processing, retries, and persistence happen on the backend. The endpoint is idempotent and uses MongoDB uniqueness plus atomic job/sitemap locks. It processes bounded numbers of sitemaps and jobs per call.

Set `AUTOMATION_ENABLED=false` to disable cron processing without disabling the existing manual console.

## Submission states and meaning

Job states include `pending`, `processing`, `success`, `partial`, `failed`, and `retrying`. Individual engine states are stored separately. Provider results retain their HTTP status and are classified as processed, accepted, failed, rate-limited, network-error, or skipped.

- HTTP 200/204: provider processed/accepted the request according to that API's response.
- HTTP 202: provider accepted or queued the request; it is not proof of indexing.
- HTTP 304 for Bing Content in automation: the persisted content hash matched, so the request was skipped locally.
- HTTP 429, network errors, and HTTP 5xx: eligible for bounded exponential retry.
- Invalid credentials, host mismatches, and other client errors: not automatically retried.

One provider error does not stop the other engines. All attempts, response excerpts, latency, and retry timing are kept in `submission_results` and `submission_jobs`.

## Dashboard pages

- **Overview**: live database-backed counts, engine attempt statistics, recent jobs, and recent activity; refreshes every 20 seconds.
- **Sitemaps**: create, pause/resume, scan, archive, and review scan timing and discovery totals.
- **Discovered URLs**: server-side search, pagination, sitemap/engine/status/change/date filters, manual submission, and per-engine status.
- **Submissions**: inspect durable jobs and individual engine attempts, retry a failed job, or explicitly confirm a retry of up to 100 failed/partial jobs.
- **Automation logs**: filter structured scan, discovery, queue, engine, retry, and recovery events.
- **Settings**: reports whether server credentials exist but never returns their values.

## Security behavior

- Admin passwords are hashed with scrypt.
- Admin sessions are random, server-side MongoDB sessions; only an HttpOnly, SameSite=Strict cookie is sent to the browser. Session tokens are stored hashed.
- Admin APIs require a valid session and same-origin requests.
- Login attempts are rate-limited and session documents expire.
- Cron requests require the server-side bearer secret.
- Monitored sitemap and page fetches are restricted to the approved host, reject local/private/reserved targets, and validate each redirect destination.
- Provider keys and database credentials never enter the frontend bundle, automation logs, or MongoDB documents.

## Known operational limits

- Automation relies on external cron calls; Render's free web process is not assumed to remain awake.
- The automation crawler fetches initial server HTML and does not execute client-side JavaScript.
- A host can still have changing DNS answers between validation and connection; the checks reduce SSRF exposure but do not replace network-level egress controls.
- Large inventories are queried with server-side pagination. Cron scans and job attempts are deliberately bounded per invocation.
- Provider submission is not search-index verification. No dashboard status claims that a URL is indexed.
- Netlify's existing serverless adapter is not the target for Mongo-backed automation; deploy the combined Express service for this feature.

## Troubleshooting

- **Admin API says storage unavailable**: confirm `MONGODB_URI` and database network access/IP allowlisting. Manual console routes do not depend on MongoDB.
- **Cannot sign in**: confirm the bootstrap command created the email, `ADMIN_SESSION_SECRET` is at least 32 characters, and the backend/browser share the same origin.
- **Sitemap domain rejected**: `INDEXNOW_KEY_LOCATION` must point to the approved domain and the sitemap URL, nested sitemap URLs, and discovered URLs must remain within it.
- **Cron returns 401**: send exactly `Authorization: Bearer <AUTOMATION_CRON_SECRET>` and ensure the Render value matches the scheduler secret.
- **No automatic scans**: verify `AUTOMATION_ENABLED=true`, the sitemap is active, its `nextCheckAt` has passed, and cron is calling the correct backend.
- **Retries remain pending**: temporary failures use backoff and bounded attempts. Inspect per-engine history and automation logs.
- **Provider accepted but URL is not indexed**: the tool reports submission only. It cannot infer indexing without a separate search-engine verification service.
