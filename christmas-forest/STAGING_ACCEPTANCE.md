# Christmas Forest deployment and acceptance record

## Staging

The isolated Staging Worker and D1 are deployed. The latest known Staging Worker version is `9ab74ddd-5953-4178-83fa-a91f7c7f7775`. Its visitor gate is enabled only on Staging: an authenticated administrator can issue a 30-minute browser grant, and logout revokes access.

The following end-to-end checks completed against Staging with synthetic content:

- Turnstile-verified tree submission, administrator review, approval, and public display.
- Star and report actions; the report was reviewed and resolved as unfounded.
- Owner privacy request and administrator deletion.
- Final public tree and lamp counts returned to zero; moderation audit history remained.

During testing, the browser's Turnstile challenge had transient hostname-resolution errors. The successful mutations were accepted by server-side Siteverify; no challenge token was bypassed or recorded. No synthetic tree was written to Production.

## Production

The latest known Production Worker version is `a5fb7094-e15d-40cc-a5f8-cc5ffd5986e5`. Health and configuration checks showed public submissions closed, the Staging visitor gate absent, no pending D1 migration, and zero public trees. The public GitHub Pages client still needs the field-serialization fix in this candidate before Production submissions can open.

The actual remote Production Cron attachment has not been independently verified. Keep public mutations closed until the client fix is released and the deployed schedule and remaining operational checks are confirmed. No Production deployment or mutation was performed for this acceptance record.

## Local release-candidate checks

The main-based candidate regenerates the seven-file noindex Static Assets package from the current public page, disconnects its API from Production, and omits the main-site BGM assets that are not hosted by the Worker. Its Forest test suite passed **36/36** on 2026-11-29, including the Worker, editor serialization, staging visitor gate, static asset build, and local preview tests. This local result does not replace remote Production trigger verification or a Production deployment.
