# R37 search publication lifecycle verification

Source: ea91aa12fb51f07ac09a8d877572ad403a16859d (R36 baseline ed1fa6ad9bbc200a747fafea1d53281d6cd56deb).
- New forward migration 023 uses current public knowledge publication relations in the shared search relation graph. Dedicated knowledge suggestions rank explicit reverse relations before inferred similarities.
- Z1: isolated database, all 23 migrations, 15 lifecycle checks, transaction rollback and fixture cleanup. W1/Z1 migration and SQL test source hashes matched for all 24 transferred files. No production data used.
- W1: real Chromium/Web/BFF/API/temporary PostGIS, 13 pre-withdrawal and 7 post-withdrawal assertions. Eight approved synthetic records across the six currently implemented kinds; five withdrawn/revoked and three remain. Reused unchanged R36 Web build after checking Web, packages, and lockfile diff; API runs candidate source.
- W1: 46 targeted assertions; first full test pass 200/201 due to git absent from image. Single failed test passed with existing git-capable image, then full rerun 201/201; API typecheck and Python receipt tests 7/7.
- This is partial validation, not completion of eng-12-01 or eng-13-01. Archive integration, complete search governance and cross-module curation remain. No production migration, release, L1 write, or new schedule.
- Fixtures: tests/r37-search-lifecycle.sql (disposable database guard and rollback), tests/r37-search-http-seed.sql (disposable database only), tests/r37-search-browser.mjs. Existing application roles and network-isolated temporary fixture procedure; temporary credentials excluded from evidence.
- Original planning ZIP raw-byte retrieval remains unauthorized in the file tool. Scope ledger unchanged; V2.9 source lock ZIP verified against existing W1 file.
