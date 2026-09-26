# Admin Dashboard

The dashboard is a separate application area at `/admin/login`; the existing manual console at `/` is unchanged. Admin APIs are under `/api/admin/*` and require a valid server-side session.

## Sign in

An administrator must be created with the one-time `pnpm bootstrap:admin` command after the backend environment is configured. There is no default account. Passwords are stored only as salted scrypt hashes. The browser receives an HttpOnly, SameSite=Strict session cookie; there is no bearer token or admin password in localStorage.

## Overview

Overview values are live MongoDB data, not demo fixtures. It shows sitemap counts, discovered URL totals, pending/processing/failed/retrying jobs, and engine attempt totals. Active job data refreshes every 20 seconds. Engine statistics refer to request attempts and provider responses, not indexing.

## Sitemaps

Add one or more same-domain sitemap URLs. Each config has its own interval, selected engines, and lastmod-change policy. Available scan intervals are 5, 10, 15, 30 minutes, 1, 3, 6, 12, and 24 hours. Newly created sitemaps are immediately due; use **Scan now** for the first discovery. Pause stops scheduled scans but leaves URL and job history intact. Archive is a soft delete.

## URLs and jobs

The Discovered URLs page is server-paginated (50 rows per page, with a maximum API page size of 100). It supports URL substring search and sitemap, engine, status, changed/new, and discovery-date filters. **Submit** creates a manual job with the selected engines. Use the history action to inspect every stored engine attempt.

The Submissions page shows job-level status and separate per-engine state, HTTP status, attempt count, error, and next retry time. A single failed/partial job can be retried. **Retry failed** requires confirmation and processes at most 100 failed/partial jobs per click.

## Status language

- `pending`, `processing`, `retrying`: internal queue state.
- `success`: all requested engines returned processed/accepted/skipped outcomes.
- `partial`: at least one engine completed while another failed permanently.
- `failed`: no engine completed successfully.
- `accepted`: provider accepted/queued an individual attempt.
- `skipped`: duplicate content hash was detected locally for Bing Content.

None of these values is an indexing verdict. HTTP 202 explicitly means accepted/queued, not indexed.

## Logs and settings

Automation logs show structured audit events and related IDs. Settings reveals only whether server-side configuration exists and the approved domain; secret values are not returned.

For MongoDB, bootstrap, cron setup, retries, and deployment requirements, see `AUTOMATION_SETUP.md`, `MONGODB_SETUP.md`, and `RENDER_AUTOMATION.md`.
