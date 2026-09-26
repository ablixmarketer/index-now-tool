# MongoDB Setup

MongoDB is an optional backend dependency for the new admin automation area. The existing manual Sitemap Mode, Single URL Mode, and their APIs do not connect to MongoDB.

## Backend variables

```env
MONGODB_URI=
MONGODB_DB_NAME=index_now_automation
```

Set `MONGODB_URI` only in the backend runtime (Render environment or local server environment). Never set it as `VITE_MONGODB_URI`, include it in client code, commit it, or send it from the browser. `.env.example` contains blank placeholders only.

The MongoDB driver connection is lazy and cached. It is first created when an admin/automation API is used, so an unavailable database does not prevent the manual console from starting. Collections and indexes are created idempotently on first use.

## Collections

- `admin_users`: email, scrypt password hash, active flag, role, created/updated/login timestamps.
- `admin_sessions`: hashed random session token, admin ID, expiry/revocation/last-seen timestamps. A TTL index removes expired records.
- `admin_login_attempts`: short-lived per-address login throttle counters.
- `sitemaps`: independent URL, active flag, interval, engine list, lastmod policy, next/last scan times, and scan totals.
- `discovered_urls`: normalized URL unique within a sitemap, nullable sitemap `lastmod`, first/last-seen dates, content hash, and latest job summary.
- `submission_jobs`: durable reason/engine job state, retry timing, attempt count, and worker lock metadata. A unique URL/event key makes cycle creation idempotent.
- `submission_results`: append-only per-engine attempt outcomes, HTTP status, response excerpt, error, latency, attempt, and timestamp.
- `automation_logs`: structured event trail referencing sitemap, URL, job, or engine IDs.

All timestamps are UTC `Date` values. No collection stores the Mongo connection string or IndexNow/Bing credentials.

## Indexes

On initialization the backend creates unique indexes for admin email, sitemap URL, `(sitemapId, normalizedUrl)`, and `(urlId, eventKey)`. Scheduling, retry eligibility, stuck-job recovery, paginated discovery, results history, session expiry, and logs have supporting query indexes.

## First administrator

Set temporary server environment variables `ADMIN_BOOTSTRAP_EMAIL` and `ADMIN_BOOTSTRAP_PASSWORD`, then run:

```bash
pnpm bootstrap:admin
```

The password must be at least 14 characters. The one-time script never resets an existing account; it only creates the first account for a previously unused email. Remove both bootstrap variables immediately afterward. Do not commit credentials or add a default `admin/admin` login.

## Access and data growth

Admin APIs use the backend connection and session middleware. Results and audit logs are retained for operational traceability; this release does not automatically delete historical submission data. For production, set MongoDB Atlas network access to the backend's supported egress policy and monitor storage use. Do not allow public network access without the required database authentication and network controls.
