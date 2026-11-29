# Christmas Forest · Worker and Static Assets

This folder contains the source for the isolated Christmas Forest Staging and Production Workers. Staging has completed isolated end-to-end verification; Production is deployed with public mutations closed. Keep `SUBMISSIONS_OPEN=false` in Production until the public client fix is released and the actual production triggers and remaining operational checks are confirmed. Reuse the existing Worker and D1 resources; do not create duplicates or apply migrations without checking the target first.

## Components

- `src/index.js` — Cloudflare Worker module: config, public reads, submissions, stars, reports, privacy requests, admin session, moderation, audit, and scheduled cleanup.
- `migrations/0001_christmas_forest_schema.sql` — Forest schema baseline. Check the target database's migration list before applying it; never run it against the forum or Halloween database.
- `wrangler.example.toml` — non-deployable template with placeholders. It documents the Static Assets and `/api/*` plus `/health` routing contract.
- `build-worker-assets.mjs` — builds the generated `staging-assets/` package from the existing editor sources and adds the admin UI. The owner-provided fan HTML is kept as a local-only private preview and is deliberately excluded from the Staging package until redistribution rights for its embedded music and third-party artwork are confirmed. The editor and admin page use relative same-origin API requests; no second implementation of the editor is maintained.
- `staging-preflight.mjs` — read-only local config/package checks. It never contacts Cloudflare and explicitly leaves account quota, remote resources, Secrets and real Siteverify unverified.
- `test/worker.test.mjs` — Node test harness running the real Worker module against ephemeral SQLite and a mocked Siteverify endpoint.
- `../christmas-forest-client.js` — static gallery/submission/voting/privacy client used by the DIY page.
- `../christmas-forest-admin.html` and `../christmas-forest-admin.js` — noindex administrator review UI. The page contains no credentials; the master token is entered for the current login only, exchanged for a 4-hour signed session, then cleared from the field. The session is kept in tab `sessionStorage` and can be revoked.

## API outline

- `GET /health`, `GET /api/v1/config`
- `GET /api/v1/trees?sort=latest|popular|random&limit=&offset=`; only approved works are returned.
- `GET /api/v1/trees/:uuid`, `GET /api/v1/community-tree`
- `POST /api/v1/trees`, `POST /api/v1/trees/:uuid/stars`, `POST /api/v1/trees/:uuid/reports`
- `POST /api/v1/privacy-requests`, `POST /api/v1/privacy-requests/status`
- Admin: `POST /api/v1/admin/session`, `GET /api/v1/admin/session`, `POST /api/v1/admin/logout`, `GET /api/v1/admin/queue`, `/reports`, `/privacy-requests`, `/audit`, and state-transition POST routes.

Mutations require exact `Origin`, a short-lived signed CSRF header token, a signed anonymous visitor token, and Siteverify for public submissions/votes/reports/privacy requests/admin login. The API allows CORS only for `PUBLIC_ORIGIN`, with explicit request headers; it does not use cookies, IP identity, device fingerprinting, or external analytics. This avoids relying on third-party cookies between `github.io` and `workers.dev`. The random visitor token is browser-local and resettable; it is abuse friction, not proof of one human/one identity. D1 uniqueness, rate limits, Turnstile, and moderation provide additional controls.

Turnstile Siteverify checks `success`, exact `hostname`, and exact `action`. The server never trusts the client-supplied artwork: it validates title/wish length, allowed scene/tree values, allowed ornament types/colors, coordinates, size, count and JSON byte limit, then stores normalized JSON only. No images, HTML documents or script fields are accepted. All public UI output uses text nodes and generated SVG.

Submission idempotency hashes are bound to the signed visitor token. The submitter generates and keeps a random private owner capability locally before sending; the server stores only its hash. This capability is never part of public responses. It is required for a privacy request about the submitter's work. The returned privacy reference is also stored as a hash server-side and is needed to check the request status. If a browser's storage is cleared, those capabilities cannot be recovered; no account recovery is offered.

Star insertion and rate-limit accounting are in a D1 batch; `(tree_id,voter_digest)` is unique and star count is recalculated from actual rows. Reports, moderation and privacy transitions use conditional state changes and audit rows. Pending/rejected/hidden trees are never enumerated publicly. Approved tree count is the source for the public-tree lamp count—there are no fabricated counters.

## Data minimization and retention (candidate policy)

- No names, student IDs, email, raw IP, user-agent fingerprints, uploaded images, or free-text report/request details are stored by the application.
- D1 stores artwork, status/audit, hashes of owner/idempotency/privacy-reference capabilities, hashed voter tokens, and hashed operation-rate keys.
- Approved artwork remains public until the owner withdraws it through a verified privacy request or an administrator hides it. Rejected/hidden artwork and resolved report/privacy records are removed after 120 days; expired rate-limit rows and expired/revoked admin sessions are removed by the daily scheduled handler. Pending requests/works are not silently deleted by that cleanup.
- This is an implementation proposal, not a final legal disclosure. Before Staging, provide a project-specific privacy page with controller/contact details, purpose/legal basis, service-provider processing, retention, data-subject rights and complaint route. Do not claim legal compliance until that text is reviewed and real contact details are approved.
- Cloudflare may process connection data for network delivery/security even though this application does not persist or key on IP. Its current plan, logging behavior, quotas, and data-retention terms must be verified before creating remote resources.

## Local test

From this folder, with Node.js 22+ (Node 24 is available on the current host):

```sh
node --test --test-concurrency=1 test/worker.test.mjs test/christmas-editor.test.mjs test/dev-server.test.mjs test/static-assets.test.mjs
```

The tests run the actual Worker route code and schema against a fresh ephemeral SQLite database, exercise the source-built Static Assets package and inspect the Wrangler routing contract. The Siteverify endpoint is mocked. **This is not Cloudflare D1, real Turnstile, real browser, physical-phone, or production verification.**

## Operational guardrails

1. Staging and Production use separate Workers, D1 databases, and Turnstile configuration. Never cross-bind them.
2. The Staging visitor gate is enabled only on Staging and requires a short-lived grant issued through the authenticated admin session. Never configure this gate on Production.
3. Keep `SESSION_SECRET`, `TURNSTILE_SECRET_KEY`, and `ADMIN_API_TOKEN` in Cloudflare secret storage only; never put their values in source or build output.
4. Verify the deployed Production triggers and cleanup schedule before opening public mutations. Local Wrangler configuration alone is not evidence of remote trigger state.
5. Do not deploy or migrate Production from a local preview or build command.

## Single-origin Staging package

Run `node christmas-forest/build-worker-assets.mjs` to regenerate `christmas-forest/staging-assets/` from the canonical editor sources. The build disconnects the editor from the Production API, omits the main-site BGM assets that are not hosted by the Worker, and marks the package noindex. It contains the DIY page at `/` and `/christmas-2026.html`, the noindex admin page and its local assets. The owner-provided fan HTML and local preview link are excluded from the Static Assets package. The editor and admin page use relative same-origin API requests; no second implementation of the editor is maintained. Worker Static Assets serves matching files without invoking the Worker; the Wrangler `assets.run_worker_first` rules send `/api/*` and `/health` to the Worker. The Worker enforces CSRF, Turnstile, authentication and rate limits. Admin GET requests that omit Origin must provide same-origin Fetch Metadata or referrer evidence, a signed CSRF token and a valid admin session; POST requests still require the exact Origin.

The static package has no secrets and cannot open submissions. Public mutations remain controlled by the Worker configuration; the Production Worker currently remains closed.
