# Native public search — R24

The existing `language-core` feature continues to use MAIN public search version 1.0.0 and generation `rebuild-20261206-1820`. It is part of the same Android application; it does not create a second app, account service, database or WebView.

## Implemented behavior

- `PublicSearchWorkspace` connects validated language hits to the existing dictionary detail. The product host receives the remaining typed targets. Both the on-screen return action and Android Back return to the search results.
- Draft text and the last executed query are independent. Activity recreation restores the draft, applied filters, sort, page and list position. Only the executed query is fetched again; the draft is never submitted by restoration, paging or retry.
- Result bodies are not written to saved state or device history. Restored results are fetched through the strict public-response validator, so withdrawal or changed rights can be enforced.
- Search history is opt-in, local to the current application installation and excluded from Android backup. It holds at most ten successful nonempty queries. Records older than thirty days are removed when the store is next opened or updated and are never shown after expiry. It normalizes the query key for duplicates and preserves the displayed query. No result body, member identifier or session data is stored.
- Each recent query can be run again or deleted. Clear-all preserves the enabled preference; disabling removes the history file and prevents subsequent collection. Failed persistence is shown as an error instead of claiming that the preference changed.
- The V2.9 `app-search` arrangement keeps one category tab strip and one search field. Dialect and sort use menu controls. Existing PDS buttons and colors are reused; no button or tab decorations are added.

## Formal requirements

| Requirement | Implementation |
| --- | --- |
| SEARCH-27 | Opt-in recent history; delete one, clear all, disable |
| SEARCH-33 | Draft, applied query, filters, sort and result page restore independently |
| SEARCH-34 | Return from dictionary detail and activity recreation restore list position |
| SEARCH-36 | Draft editing does not dispatch requests; explicit submit is required |
| SEARCH-110 | `LaunchedEffect` cancels old work and checks cancellation before applying results |
| SEARCH-137 | Bounded device-local storage, backup exclusion, visible deletion and persistence errors |

## Validation limits

The existing PDS R2 library remains the native UI dependency. Matching the V2.9 layout arrangement does not establish V2.9 pixel, GPU or accessibility acceptance. The shared feature is built and exercised through the existing isolated PDS lab host; this is not a new product app and does not establish full product-host navigation, signing, publication or formal acceptance. Fixtures used by instrumentation are synthetic, have no network permission and are never counted as public cultural data. Live API availability is reported separately from build, JVM and Emulator checks.
