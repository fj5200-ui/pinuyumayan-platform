# R38 search governance — partial eng-12-03

Source: 264646adee5bc9c7659f363f328112071d51a3d9. R37 baseline 4cb54f76373dfa32c5d81b22e6031f5ec219b1fa.

- New system CMS read-only governance screen, current publication-gated six-source counts and pending/effective/revoked alias aggregates, private no-store. DB locks and rechecks strong session and both member and system grant; only the scoped procedure is exposed, no record-level alias or evidence payload. Exact login return route and server/client envelope checks.
- W1 isolated PostgreSQL/PostGIS: all 24 migrations and 6 governance assertions passed, using synthetic R37 seed and real identity runtime role; no production data. Browser real Chromium/Web/BFF/API/PostgreSQL and actual password/TOTP login 9/9, including member/editor denial and 390px layout. Full Node 205/205, Python 7/7, API typecheck, production-mode Web build passed.
- Z1 isolated database applied all 24 migrations and prior R37 lifecycle 15/15; migration 024 source hash matches W1. Transfer of the new R38 SQL test was blocked by a tool safety check, so the new governance-specific SQL assertions ran only on W1; did not bypass the block.
- First build failed on read-only next-env.d.ts; scoped writable generated files, then successful rebuild. First browser run lacked dependency mount; fixed in disposable runtime only. Both fixtures cleaned up.
- Not full eng-12-03: no CMS alias/relationship approval, mutation, audit, bulk operations or full visual design acceptance; no production deployment. No new completed work item or scope weight. S3 and Android not newly implemented this round.
- V2.9 zip hash matched source lock; original Dec 3 planning ZIP not recovered. Existing planning ledger retained.

Build log line endings and trailing whitespace normalized for Git; no result changed.
