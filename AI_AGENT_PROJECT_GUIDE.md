# AI Agent Project Guide

## IndexNow Ping Console — Complete Architecture, Data Flow, and Maintenance Guide

> This document is the handoff reference for any AI agent working on this project. Read it before changing the sitemap flow, single URL flow, search-engine integrations, debug reports, environment configuration, or deployment behavior.
>
> This document intentionally contains no real API keys or credentials. Always use environment variable names and placeholders.

---

## 1. Project purpose

This application is a React/Vite frontend with an Express/Node backend for submitting website URLs to search-engine discovery APIs.

The application supports two user-facing modes:

1. **Sitemap Mode**
   - Fetch a sitemap or sitemap index.
   - Recursively discover URLs.
   - Filter URLs by date and path rules.
   - Let the user select URLs.
   - Submit selected URLs in batches to four engines.
   - Show per-URL/per-engine status and optional deep debug data.

2. **Single URL Mode**
   - Accept one URL.
   - Submit it sequentially to the selected engines.
   - Fetch and extract page content for Bing Content Submission.
   - Show per-engine response and optional debug information.

The four supported engine IDs are:

| Engine ID | Display purpose | Integration |
|---|---|---|
| `indexnow` | IndexNow Hub | IndexNow bulk API |
| `bing` | Bing | Bing IndexNow endpoint, one URL per request |
| `bing-url` | Bing URL Submission | Bing Webmaster URL Submission API |
| `bing-content` | Bing Content Submission | Bing Webmaster Content Submission API |

The UI defaults to all four engines in both modes.

---

## 2. Technology stack

- React 18
- TypeScript
- Vite
- Express 5
- React Router 6
- Tailwind CSS
- Radix/shadcn-style UI components
- Zod for request validation
- `p-limit` for concurrency control
- JSDOM for server-side HTML parsing
- `fast-xml-parser` for sitemap parsing
- IndexedDB and localStorage for browser-side debug persistence
- Render-compatible Node production server
- Partial Netlify serverless adapter

The project uses TypeScript path aliases:

```text
@/*       -> client/*
@shared/* -> shared/*
```

The recommended working directory and application root is:

```text
code/
```

Read `code/AGENTS.md` before making architectural changes.

---

## 3. Repository map

### 3.1 Frontend

| File | Responsibility |
|---|---|
| `client/App.tsx` | SPA route registration |
| `client/pages/Index.tsx` | Main console page, tabs, shared state, result rendering |
| `client/components/SitemapScanner.tsx` | Sitemap form, filters, scan request |
| `client/components/SingleUrlPing.tsx` | Single URL form and sequential engine dispatch |
| `client/components/BulkPingButton.tsx` | Sitemap result batching, engine dispatch, progress, result aggregation |
| `client/components/ResultsTable.tsx` | Grouped result table and debug entry points |
| `client/components/BulkResultsSummary.tsx` | Bulk result totals |
| `client/components/RunSummary.tsx` | Single-run summary |
| `client/components/EngineStatus.tsx` | Engine status presentation |
| `client/components/StatusLegend.tsx` | Status/meaning explanation |
| `client/components/UrlPreview.tsx` | URL selection before bulk submission |
| `client/components/ExportButtons.tsx` | Result export |
| `client/components/SiteSelector.tsx` | Active site UI |
| `client/components/SiteConfigModal.tsx` | Browser-local site configuration form |
| `client/components/DebugModeToggle.tsx` | Debug toggle and browser persistence |
| `client/components/DebugOutputPanel.tsx` | Quick debug report view |
| `client/components/DeepDebugModal.tsx` | Stored engine-specific report view |
| `client/lib/fetch-utils.ts` | API base URL, retries, response parsing, API wrappers |
| `client/lib/site-manager.ts` | Environment site metadata and localStorage sites |
| `client/lib/debug-logger.ts` | In-memory debug logs, verdicts, content hashes |
| `client/lib/debug-storage.ts` | localStorage/IndexedDB report persistence |
| `client/lib/debug-report-builder.ts` | Converts results to client debug reports |
| `client/lib/sitemap.ts` | Separate/legacy client-side sitemap helper; not the main scan path |
| `client/global.css` | Global styling and design tokens |

### 3.2 Shared contracts

| File | Responsibility |
|---|---|
| `shared/indexnow.ts` | Engine definitions, sitemap schemas, IndexNow schemas, `PingResult` |
| `shared/bing-submission.ts` | Bing URL/content request schemas and result types |
| `shared/site-config.ts` | `SiteConfig`, `ApiConfig`, site form types |
| `shared/debug-types.ts` | Debug interfaces and shared debug structures |

### 3.3 Backend

| File | Responsibility |
|---|---|
| `server/index.ts` | Express setup, middleware, route registration, SPA serving |
| `server/middleware/site-middleware.ts` | Reads environment credentials and validates request domain |
| `server/routes/sitemap.ts` | Sitemap download, XML parsing, recursion, filtering |
| `server/routes/indexnow.ts` | IndexNow Hub, Bing IndexNow, key verification |
| `server/routes/bing-url-submission.ts` | Bing URL API handlers |
| `server/routes/bing-content-submission.ts` | Content extraction/submission handlers |
| `server/services/bing-submission/bing-api-client.ts` | External Bing API calls and retry behavior |
| `server/services/bing-submission/content-fetcher.ts` | HTML fetching, sanitization, extraction, schema parsing |
| `server/services/bing-submission/debug-instrumenter.ts` | Server debug logging and content hashing helpers |
| `server/services/bing-submission/debug-report-builder.ts` | Server-side report helper |
| `server/routes/demo.ts` | Demo endpoint |

### 3.4 Configuration/deployment

| File | Responsibility |
|---|---|
| `package.json` | Build, start, typecheck, test scripts |
| `.env.example` | Safe environment variable template; contains placeholders only |
| `.gitignore` | Ignores `.env*` except `.env.example` |
| `vite.config.ts` | Frontend build, aliases, development API proxy |
| `vite.config.server.ts` | Production server bundle configuration |
| `render.yaml` | Render Node web-service configuration |
| `netlify.toml` | Netlify static frontend configuration |
| `netlify/functions/api.ts` | Partial Netlify API adapter |
| `.github/workflows/` | CI/deployment workflows |

### 3.5 Documentation

The historical documentation files are useful for intent, but current code is authoritative:

- `README.md`
- `DEBUG_GUIDE.md`
- `ENV_CONFIGURATION.md`
- `MULTI_SITE_SETUP.md`
- `DEPLOYMENT_CHECKLIST.md`
- `IMPLEMENTATION_SUMMARY.md`
- `ENVIRONMENT_SETUP_SUMMARY.md`

When these documents conflict with current schemas/routes, trust the TypeScript implementation.

---

## 4. Main page architecture

`client/pages/Index.tsx` is the primary UI shell.

Important state:

```ts
const [scannedUrls, setScannedUrls] = useState<SitemapUrl[]>([]);
const [pingResults, setPingResults] = useState<PingResult[]>([]);
const [isScanning, setIsScanning] = useState(false);
const [isPinging, setIsPinging] = useState(false);
const [selectedUrls, setSelectedUrls] = useState<string[]>([]);
const [activeTab, setActiveTab] = useState("sitemap");
const [debugModeEnabled, setDebugModeEnabled] = useState(
  debugLogger.isDebugModeEnabled(),
);
const [activeSite, setActiveSite] = useState<SiteConfig | null>(null);
```

On mount, the page initializes the site manager and loads the active environment site:

```ts
await siteManager.init();
const site = await siteManager.getActiveSite();
setActiveSite(site);
```

The page renders two tabs:

```text
Sitemap Mode -> SitemapScanner -> UrlPreview -> BulkPingButton
Single URL   -> SingleUrlPing
```

After scanning, only URLs with `reason === "included"` are automatically selected:

```ts
const includedUrls = urls
  .filter((url) => url.reason === "included")
  .map((url) => url.url);

setSelectedUrls(includedUrls);
```

The user can then change selection in `UrlPreview` before running bulk submission.

Results are passed into the table and summary components. The table groups multiple engine results belonging to the same URL, then exposes quick and deep debug actions.

---

## 5. Sitemap Mode — complete flow

### 5.1 User input

`client/components/SitemapScanner.tsx` manages:

- Sitemap URL
- Date range
- Custom day range
- Include patterns
- Exclude patterns
- Engine checkbox UI
- Concurrency slider UI
- Retry slider UI

The default sitemap URL is derived from the active deployment site rather than a hardcoded production domain:

```ts
if (activeSite?.domain && !sitemapUrl) {
  setSitemapUrl(`https://${activeSite.domain}/sitemap.xml`);
}
```

The scan request currently sends:

```ts
const data = await sitemapApi.scan({
  sitemapUrl: sitemapUrl.trim(),
  days: finalDays,
  include,
  exclude,
});
```

Payload shape:

```json
{
  "sitemapUrl": "https://example.com/sitemap.xml",
  "days": 7,
  "include": ["/blog/"],
  "exclude": ["/admin/"]
}
```

Important implementation note: the engine selection, concurrency slider, and retry slider are currently UI state but are not included in the scan payload. The sitemap backend uses its own server-side concurrency settings. Do not claim those UI controls affect crawling unless this is implemented.

### 5.2 Frontend request

`client/lib/fetch-utils.ts` calls:

```text
POST /api/sitemap/scan
```

The API helper:

- Uses `VITE_API_BASE_URL` when provided.
- Otherwise uses same-origin API calls.
- Adds JSON headers.
- Retries network failures up to three times.
- Uses exponential backoff.
- Does not retry ordinary HTTP error responses.

### 5.3 Backend sitemap processing

`server/routes/sitemap.ts` validates the request with a Zod schema equivalent to:

```ts
z.object({
  sitemapUrl: z.string().url(),
  days: z.number().int().min(1).max(365),
  include: z.array(z.string()).optional(),
  exclude: z.array(z.string()).optional(),
});
```

Processing sequence:

1. Fetch the root sitemap.
2. Parse XML with `fast-xml-parser`.
3. Detect `sitemapindex` or `urlset`.
4. Recursively fetch child sitemaps when a sitemap index is found.
5. Limit child-sitemap fetch concurrency with server-side `p-limit`.
6. Normalize URLs.
7. Deduplicate URLs.
8. Apply exclude/include/date filters.
9. Return URL records and summary metadata.

The response has the general shape:

```json
{
  "urls": [
    {
      "url": "https://example.com/page",
      "lastmod": "2025-01-01T00:00:00Z",
      "reason": "included",
      "checked": false
    }
  ],
  "totalUrls": 1,
  "filteredUrls": 1,
  "sitemapType": "urlset"
}
```

### 5.4 Filter behavior

For each URL, the implementation generally applies:

1. URL normalization.
2. Duplicate detection.
3. Exclude patterns.
4. Include patterns.
5. Date cutoff from `days`.
6. Reason assignment.

Possible reasons include:

- `included`
- `excluded`
- `old`
- `no-lastmod`

Pattern behavior:

- A string wrapped in `/.../` is treated as a case-insensitive regular expression.
- Other strings are matched as case-insensitive substrings.

The UI may describe ordinary patterns as prefixes, but the implementation is substring matching, not strict `startsWith` matching.

### 5.5 Selection and batching

Once the scan completes:

```text
all included URLs -> automatically selected
all other URLs   -> visible but not automatically selected
```

`BulkPingButton.tsx` splits selected URLs into batches of 1,000:

```ts
const batchSize = 1000;
```

Processing order:

```text
for each selected engine:
  for each 1,000-URL batch:
    submit batch
    collect results
    update progress
    save debug reports when enabled
    wait briefly before next batch
```

This is sequential by engine and batch, not all engines concurrently.

---

## 6. Single URL Mode — complete flow

`client/components/SingleUrlPing.tsx` accepts one URL and defaults to all four engines:

```ts
const [selectedEngines, setSelectedEngines] = useState<EngineId[]>([
  "indexnow",
  "bing",
  "bing-url",
  "bing-content",
]);
```

For each selected engine, it sends a separate request sequentially.

### Engine dispatch

#### IndexNow Hub and Bing IndexNow

```ts
await indexnowApi.single({
  url: trimmedUrl,
  engines: [engineId],
});
```

Endpoint:

```text
POST /api/indexnow/single
```

#### Bing URL Submission

```ts
await bingApi.submitUrlSingleWithDebug(
  {
    url: trimmedUrl,
    engines: ["bing-url"],
  },
  debugModeEnabled,
);
```

Endpoint:

```text
POST /api/bing/submit-urls/single
```

#### Bing Content Submission

```ts
await bingApi.submitContentSingleWithDebug(
  {
    url: trimmedUrl,
    engines: ["bing-content"],
  },
  debugModeEnabled,
);
```

Endpoint:

```text
POST /api/bing/submit-content/single
```

If the platform cannot run the content endpoint and returns an unavailable/501-style error, the frontend creates a synthetic result explaining that full Node.js execution is required.

A per-engine request error is converted into a result with status `0`, an error message, and `final: true`, so one engine failure does not prevent the remaining selected engines from running.

---

## 7. Shared engine definitions and result model

`shared/indexnow.ts` defines the engine IDs and external endpoints.

Conceptually:

```ts
indexnow: {
  url: "https://api.indexnow.org/indexnow",
  type: "bulk",
},
bing: {
  url: "https://www.bing.com/indexnow",
  type: "single",
},
"bing-url": {
  url: "https://ssl.bing.com/webmaster/api.svc/json/SubmitUrlbatch",
  type: "bulk",
},
"bing-content": {
  url: "https://ssl.bing.com/webmaster/api.svc/json/SubmitContent",
  type: "bulk",
}
```

The primary result contract is:

```ts
interface PingResult {
  url: string;
  engine: EngineId;
  status: number;
  meaning: string;
  latency: number;
  attempts: number;
  final: boolean;
  response?: string;
  error?: string;
  debug?: Record<string, unknown>;
}
```

Common status meanings:

| Status | Meaning |
|---:|---|
| `200` | Processed/successful response |
| `202` | Accepted, pending validation or processing |
| `204` | Successful response with no body; supported by Bing client logic |
| `304` | Content unchanged/skipped in content hashing flow |
| `400` | Invalid request, unauthorized, or provider rejection |
| `422` | Provider accepted the shape but rejected a semantic parameter such as host/key mismatch |
| `429` | Rate limited |
| `501` | Feature unavailable in the current deployment adapter |
| `0` | Network or application-level failure before a normal provider response |

A `202` response means the provider accepted the request. It is not an immediate guarantee that the URL has been indexed.

---

## 8. IndexNow Hub integration

Backend file:

```text
server/routes/indexnow.ts
```

The bulk payload is conceptually:

```json
{
  "host": "example.com",
  "key": "<INDEXNOW_KEY>",
  "urlList": [
    "https://example.com/page-1",
    "https://example.com/page-2"
  ],
  "keyLocation": "<INDEXNOW_KEY_LOCATION>"
}
```

Request:

```text
POST https://api.indexnow.org/indexnow
Content-Type: application/json
User-Agent: IndexNow-Ping-Console/1.0
```

One upstream response is mapped to one `PingResult` for every URL in the submitted batch. Therefore multiple URL results can have the same HTTP status, latency, and response text.

The `bing` engine sends one URL at a time using the Bing IndexNow endpoint:

```text
GET https://www.bing.com/indexnow
  ?url=<encoded-url>
  &key=<INDEXNOW_KEY>
  &keyLocation=<INDEXNOW_KEY_LOCATION>
```

The environment values are read server-side through `siteMiddleware`. Never introduce a hardcoded key fallback.

### Key verification

The backend verifies the public key file at the equivalent of:

```text
<INDEXNOW_KEY_LOCATION>/<INDEXNOW_KEY>.txt
```

The response body must equal the configured `INDEXNOW_KEY` after trimming whitespace.

Important configuration convention:

- `INDEXNOW_KEY_LOCATION` should be the public origin/location expected by the current backend logic.
- Do not provide a full key filename if the route already appends `/<key>.txt`, or a duplicate path can result.

The current delete/update mode is accepted by schemas but does not materially change the outbound payload. Treat delete mode as incomplete unless explicitly implemented.

---

## 9. Bing URL Submission integration

Backend files:

```text
server/routes/bing-url-submission.ts
server/services/bing-submission/bing-api-client.ts
```

The route extracts the origin of the submitted URL:

```ts
const siteUrl = new URL(url).origin;
```

Payload:

```json
{
  "siteUrl": "https://example.com",
  "urlList": [
    "https://example.com/page-1",
    "https://example.com/page-2"
  ]
}
```

Request:

```text
POST https://ssl.bing.com/webmaster/api.svc/json/SubmitUrlbatch?apikey=<BING_SUBMISSION_API_KEY>
```

Bulk Bing URL requests are split into batches of 50, with at most two concurrent requests.

Retry behavior:

- `429`: retry using `Retry-After` when available.
- Network failure: retry with exponential backoff.
- Other HTTP errors: return the failure without normal retry.

Debug mode adds:

- Payload sent
- HTTP status
- Response preview
- Success boolean
- Latency
- Attempts

A provider response such as `NotAuthorized` usually means the Bing API key is invalid, expired, or not authorized for the submitted site. It is different from an HTML extraction failure.

---

## 10. Bing Content Submission integration

Backend files:

```text
server/routes/bing-content-submission.ts
server/services/bing-submission/content-fetcher.ts
server/services/bing-submission/bing-api-client.ts
server/services/bing-submission/debug-instrumenter.ts
```

### 10.1 High-level sequence

```text
receive URL
  -> fetch target HTML from backend
  -> validate response/content type/size
  -> parse HTML with JSDOM
  -> identify main content area
  -> sanitize HTML
  -> extract metadata
  -> extract JSON-LD/schema
  -> calculate content hash
  -> optionally skip unchanged content
  -> build Bing Content payload
  -> submit to Bing
  -> attach debug information
  -> return PingResult
```

### 10.2 HTML fetching

The fetcher uses:

- A browser-like User-Agent.
- A timeout of approximately 15 seconds.
- HTML content-type validation.
- Minimum response size checks.
- Server-side fetching, not browser fetching.

The implementation does not execute page JavaScript. Therefore content injected after hydration may not be present.

### 10.3 Extraction priority

The extractor generally prefers:

1. `<main>`
2. `<article>`
3. `<body>` fallback

It collects:

- Main content HTML/text
- Title
- Meta description
- Canonical URL
- Robots directive
- Publish date
- Last modified date
- JSON-LD/schema objects
- Warnings and extraction source

### 10.4 Sanitization

The sanitizer removes dangerous or irrelevant content such as:

- `script`
- `style`
- `iframe`
- `form`
- SVG/canvas where configured
- Event-handler attributes such as `onclick`
- Unsafe URLs/attributes

It preserves a controlled set of useful HTML elements and attributes so the Bing payload contains readable page content instead of navigation noise or executable content.

### 10.5 Bing payload

The generated payload is conceptually:

```ts
{
  siteUrl: new URL(extracted.url).origin,
  url: extracted.url,
  httpMessage: base64EncodedSanitizedHttpMessage,
  structuredData: JSON.stringify(extractedSchema),
  dynamicServing: "0",
}
```

Request:

```text
POST https://ssl.bing.com/webmaster/api.svc/json/SubmitContent?apikey=<BING_SUBMISSION_API_KEY>
```

### 10.6 Concurrency and hash behavior

Bulk content crawl concurrency is limited to three:

```ts
const limit = pLimit(3);
```

Content hashes are held in memory:

```ts
const contentHashStore = new Map<string, string>();
```

If a previously successful content hash matches, a later request can return:

```text
304 — Content unchanged - skipped
```

This hash store is lost after a process restart, redeploy, or serverless instance replacement. It is not a database.

Single content debug mode forces a fresh comparison/submission path. Bulk content debug mode has historically had different unchanged-content behavior; verify the current route before changing verdict logic.

---

## 11. Environment configuration and security model

### 11.1 Supported variables

| Variable | Purpose |
|---|---|
| `INDEXNOW_KEY` | IndexNow authentication key |
| `INDEXNOW_KEY_LOCATION` | Public key verification location/domain |
| `INDEXNOW_ENDPOINT` | Optional IndexNow endpoint override |
| `BING_SUBMISSION_API_KEY` | Bing Webmaster API key |
| `VITE_API_BASE_URL` | Optional separate frontend-to-backend URL |
| `NODE_ENV` | Development/production behavior |
| `API_PORT` | Local/standalone server port |

Real values belong in deployment environment settings, never in source files.

### 11.2 Server-side source of truth

`server/middleware/site-middleware.ts` reads credentials on every request:

```ts
req.siteConfig = {
  domain: configuredDomain,
  indexNowKey: process.env.INDEXNOW_KEY?.trim() || "",
  indexNowKeyLocation: process.env.INDEXNOW_KEY_LOCATION?.trim() || "",
  bingApiKey: process.env.BING_SUBMISSION_API_KEY?.trim() || "",
};
```

The route handlers read `req.siteConfig`, not hardcoded values.

### 11.3 Domain protection

The middleware derives a normalized configured hostname from `INDEXNOW_KEY_LOCATION` and compares it against request URLs in:

- `req.body.url`
- `req.body.sitemapUrl`
- `req.body.urls`

A request targeting another host receives a `400 Site domain mismatch` response. This prevents accidentally sending one deployment’s key to another domain.

Operational interpretation:

```text
one deployment = one configured domain = one credential set
```

### 11.4 Public configuration endpoint

`GET /api/config` returns metadata only:

```json
{
  "domain": "example.com",
  "indexNowKeyLocation": "https://example.com",
  "indexNowConfigured": true,
  "bingConfigured": true
}
```

It must not return `INDEXNOW_KEY` or `BING_SUBMISSION_API_KEY`.

### 11.5 Browser site manager

`client/lib/site-manager.ts` uses:

```text
localStorage key: site_api_config
```

It loads environment site metadata first, then merges additional browser-local records. The default environment site stores blank credentials in the browser because credentials remain server-side.

The Site Selector can still display/add local site records, but the backend does not trust browser-submitted credentials. Selecting a non-default site sends a `siteId`/logs a warning; it does not switch server credentials.

Do not describe the current system as secure multi-site credential switching. The correct description is:

```text
one server deployment credential set, with a browser-local site UI layered on top
```

A true multi-site backend requires authenticated server-side credential resolution, not client localStorage.

---

## 12. Debugging architecture

### 12.1 Debug toggle

`DebugModeToggle.tsx` controls the debug flag. The flag is persisted in browser storage through `debugLogger`.

When enabled:

- Frontend logs engine dispatch and responses.
- Bing requests include `debug: true`.
- Server Bing routes attach structured debug objects.
- Bulk results are converted into stored reports.

### 12.2 Server debug objects

Bing URL debug generally contains:

```text
payloadSent
httpStatus
responsePreview
success
latency
attempts
```

Bing Content debug generally contains:

```text
contentExtraction
metadata
schema
rendering
contentHash
previousHash
contentChanged
```

Rendering diagnostics inspect:

- JSON-LD presence
- Schema.org mentions
- `@context` declarations
- Next.js markers
- Number of extracted schemas

If schema is added by client-side JavaScript, the backend can report likely client-side rendering but cannot see the post-hydration content without browser automation.

### 12.3 Client debug logger

`client/lib/debug-logger.ts` keeps structured logs for:

- Content extraction
- Metadata extraction
- Schema extraction
- URL submission
- Content submission

It also calculates a client-side verdict. The verdict is a presentation heuristic, not proof of search indexing.

A successful provider response means the API accepted/processed the request. It does not prove that the URL is already indexed.

### 12.4 Browser report storage

`client/lib/debug-storage.ts` stores report data in localStorage and larger content snapshots in IndexedDB.

`ResultsTable.tsx` chooses an engine-aware debug action. `DeepDebugModal.tsx` loads the report using URL plus engine context to avoid showing the wrong engine’s report.

Known maintenance risks:

- IndexedDB object-store key path and composite key comments have historically been inconsistent.
- Some cleanup paths use old URL-only key names.
- Bulk async report saves use `forEach(async ...)` and are not awaited.
- Reloading the page can remove in-memory logs even if persisted reports remain.

When modifying debug storage, test two engines for the same URL and verify they do not overwrite one another.

---

## 13. Result display and verdict rules

`ResultsTable.tsx` groups results by URL and displays one row per URL with engine details.

A URL group can contain up to four results:

```text
indexnow
bing
bing-url
bing-content
```

The table supports:

- Status
- Meaning
- Latency
- Attempts
- Error text
- Quick debug panel
- Deep Debug modal

Engine-specific report lookup is important. A Bing Content report must not be displayed for a Bing URL result or an IndexNow result.

Typical interpretation:

- `200`: provider processed the request successfully.
- `202`: provider accepted the request and will validate/process it asynchronously.
- `304`: local content-hash logic skipped submission because content was unchanged.
- `400 NotAuthorized`: provider rejected the credentials/authorization.
- `422 Host Mismatch`: configured key location/domain does not match the submitted URL host.
- `0`: application/network failure before a normal provider result.

If a report says `Content: PASS` but `URL: SKIPPED`, inspect the engine ID used to build and retrieve the report. A successful Bing Content result should be evaluated using content-submission fields, not URL-submission fields.

---

## 14. Backend API reference

### Health

```text
GET /api/ping
```

Returns a pong message and timestamp.

### Public configuration metadata

```text
GET /api/config
```

Returns domain/configuration status only; never keys.

### Sitemap scan

```text
POST /api/sitemap/scan
```

Request:

```json
{
  "sitemapUrl": "https://example.com/sitemap.xml",
  "days": 7,
  "include": [],
  "exclude": []
}
```

### IndexNow bulk

```text
POST /api/indexnow/bulk
```

Request:

```json
{
  "urls": ["https://example.com/page"],
  "engines": ["indexnow"],
  "mode": "update"
}
```

### IndexNow single

```text
POST /api/indexnow/single
```

Request:

```json
{
  "url": "https://example.com/page",
  "engines": ["bing"]
}
```

### IndexNow key verification

```text
POST /api/indexnow/verify-key
```

Request:

```json
{
  "domain": "https://example.com"
}
```

The configured server key is used; client-provided key values must not be trusted.

### Bing URL single

```text
POST /api/bing/submit-urls/single
```

Request:

```json
{
  "url": "https://example.com/page",
  "engines": ["bing-url"],
  "debug": true
}
```

### Bing URL bulk

```text
POST /api/bing/submit-urls/bulk
```

Request:

```json
{
  "urls": ["https://example.com/page"],
  "engines": ["bing-url"],
  "debug": true
}
```

### Bing Content single

```text
POST /api/bing/submit-content/single
```

Request:

```json
{
  "url": "https://example.com/page",
  "engines": ["bing-content"],
  "debug": true
}
```

### Bing Content bulk

```text
POST /api/bing/submit-content/bulk
```

Request:

```json
{
  "urls": ["https://example.com/page"],
  "engines": ["bing-content"],
  "debug": true
}
```

---

## 15. Deployment architecture

### 15.1 Render / combined Node deployment

This is the most complete production architecture.

Build:

```bash
npm run build
```

Build outputs:

```text
dist/spa/
dist/server/index.mjs
```

Start:

```bash
npm start
```

Production Express behavior:

- API routes are registered first.
- Static frontend files are served from `dist/spa`.
- Non-API paths fall back to `dist/spa/index.html`.

Set credentials in Render Environment settings, not in source files.

The Render blueprint uses runtime environment variables for:

```text
INDEXNOW_KEY
INDEXNOW_KEY_LOCATION
BING_SUBMISSION_API_KEY
```

After changing environment values, redeploy/restart the service because the running process must receive the new environment.

### 15.2 Netlify

Netlify publishes the SPA and has a serverless adapter. It is not fully equivalent to the Express deployment.

Important limitations:

- Bing Content Submission may return an unavailable/501-style response.
- The adapter may not apply the same site middleware.
- `/api/config` and request-domain enforcement must be verified before treating Netlify as production-equivalent.
- If the frontend is deployed separately from the backend, set `VITE_API_BASE_URL` through the frontend build environment.

Never reintroduce a hardcoded production backend URL into `fetch-utils.ts` or `netlify.toml`. Use deployment environment configuration.

### 15.3 Local development

The Vite dev server proxies `/api` to the local backend according to `vite.config.ts`.

The backend needs to run with the required environment variables. The exact project launcher command may inject environment values externally; changing source code or deleting `.env` does not change a launcher command that explicitly provides old values.

If the preview still uses an old domain after code changes, inspect project/deployment Settings and restart the process with the desired environment.

---

## 16. Security rules for future agents

1. Never hardcode a real IndexNow key or Bing key.
2. Never return API keys from `/api/config`.
3. Never trust credentials sent from browser localStorage or request bodies.
4. Never log complete API keys.
5. Avoid logging complete request bodies in production.
6. Treat `VITE_*` variables as public because they are bundled into browser code.
7. Keep server-only credentials in backend environment variables.
8. Rotate any credential that was ever committed to Git history.
9. Do not place secrets in Markdown examples; use placeholders.
10. Validate submitted URL hosts against configured site policy.
11. Consider SSRF protection for sitemap/content fetches.
12. Be careful with API keys in query strings because upstream/service logs can retain them.

---

## 17. Current known limitations

### Multi-site

The UI has site records, but backend credentials are deployment-scoped. Current effective model:

```text
one deployment -> one domain -> one IndexNow key -> one Bing key
```

Implementing real multi-site support requires server-side credential storage and authenticated site selection.

### Sitemap controls

Engine, concurrency, and retry controls in the sitemap UI are not all wired into the scan request. Verify behavior before claiming they affect backend crawling/submission.

### JavaScript-rendered websites

The content fetcher does not run browser JavaScript. Hydrated text, metadata, and JSON-LD may be missing. A Puppeteer/Playwright-based renderer would be a separate feature with significant resource/security implications.

### Content hash persistence

Hashes are process-local only. Use a database or durable storage if change detection must survive deployments.

### Delete mode

The schema accepts `delete`, but outbound API behavior is not fully distinct from `update`.

### Report persistence

Test and potentially refactor IndexedDB keying before relying on long-term per-engine reports for the same URL.

### Provider indexing guarantee

A successful API response proves submission/acceptance, not search-index inclusion. Indexing remains controlled by the provider.

---

## 18. Recommended debugging procedure

When an engine fails, follow this order:

### Step 1: Check deployment metadata

Open:

```text
GET /api/config
```

Confirm:

- `domain` is the intended deployment domain.
- `indexNowConfigured` is true when IndexNow is required.
- `bingConfigured` is true when Bing is required.

Never expect the endpoint to return raw keys.

### Step 2: Check URL host

The submitted URL host must match the configured deployment domain after normalizing `www.`.

A mismatch should produce the application’s `Site domain mismatch` response before an upstream provider call.

### Step 3: Check IndexNow key file

Verify that the public key file exists at the location implied by:

```text
INDEXNOW_KEY_LOCATION + "/" + INDEXNOW_KEY + ".txt"
```

The file contents must equal the configured key exactly after trimming whitespace.

### Step 4: Interpret provider status

- `202`: accepted/pending validation.
- `200`: processed successfully.
- `400 NotAuthorized`: check the Bing API key and site authorization.
- `422 Host Mismatch`: check the domain, key location, and key-to-domain association.
- `429`: rate limit; inspect retry behavior.

### Step 5: For Bing Content failures

Use deep debug to inspect:

- fetched HTML size
- extraction source
- sanitized content length
- metadata
- schema count/types
- rendering diagnosis
- payload/submission response

A content extraction warning is separate from API authorization.

### Step 6: For missing debug reports

Verify:

- Debug mode was enabled before the request.
- The result contains `debug`.
- The report was built with the correct engine ID.
- The modal retrieves by URL plus engine.
- Browser storage is not full or cleared.
- Two engines for the same URL are not overwriting one another in IndexedDB.

---

## 19. Safe change checklist for AI agents

Before editing:

- Read `code/AGENTS.md`.
- Read the target file and nearby imports.
- Check the shared schema before changing request payloads.
- Check both Single URL and Sitemap/Bulk flows if changing engine behavior.
- Check server and client status-success rules.
- Check debug storage keying if changing reports.
- Check Render and Netlify behavior separately.

After editing:

- Run `npm run typecheck`.
- Run `npm run build` for server/client changes.
- Test `/api/config` without exposing secrets.
- Test one URL through Single URL mode.
- Test one URL through Sitemap Mode.
- Test all four engine IDs.
- Test a domain mismatch and confirm it is rejected safely.
- Test debug mode and engine-specific View Debug.
- Search for accidental hardcoded domains, keys, and backend URLs.
- Ensure `.env` is ignored and `.env.example` contains placeholders only.

Useful repository checks:

```bash
npm run typecheck
npm run build
git grep -n -E 'airi\\.health|onrender\\.com|INDEXNOW_KEY=|BING_SUBMISSION_API_KEY=' -- ':!dist'
git ls-files | grep -E '(^|/)\\.env($|\\.)'
```

Do not paste real key values into logs, commits, documentation, or AI prompts.

---

## 20. Authoritative mental model

The safest way to understand this project is:

```text
React UI
  -> scan sitemap or accept one URL
  -> choose engines
  -> call Express API
  -> middleware loads deployment environment credentials
  -> middleware validates URL host
  -> engine route calls external provider
  -> route returns PingResult objects
  -> frontend renders statuses
  -> optional debug data is persisted by URL + engine
```

For Sitemap Mode:

```text
sitemap XML
  -> recursive discovery
  -> filtering
  -> user selection
  -> 1,000 URL frontend batches
  -> engine-specific backend requests
  -> per-URL result rows
```

For Single URL Mode:

```text
one URL
  -> one request per selected engine
  -> sequential engine processing
  -> content extraction only for bing-content
  -> one result per engine
```

For credentials:

```text
deployment environment
  -> server middleware
  -> backend provider client
```

Not:

```text
browser localStorage
  -> trusted API credentials
```

When in doubt, trust current TypeScript route/schema behavior over historical documentation.
