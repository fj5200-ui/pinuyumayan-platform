# Native public search — R25

The existing `language-core` feature supports MAIN public search version 1.1.0 and generation `rebuild-20261206-1820`. It explicitly retains the version 1.0.0 five-category response branch. It is part of the same Android application; it does not create a second app, account service, database or WebView.

## Implemented behavior

- Six categories use the existing single `PdsTabs` strip: culture, places, language, events, news and knowledge (服務與支援). Version 1.1.0 requires all six facets; version 1.0.0 requires exactly the original five and cannot carry knowledge hits.
- Knowledge targets require a UUID, a validated slug, one of the twelve shared help categories, a null dialect and a non-null published UTC timestamp. The host receives a typed `SearchTarget`, never an untrusted href.
- `PublicSearchWorkspace` connects validated language hits to the existing dictionary detail. Both the on-screen return action and Android Back return to the search results. Other typed targets remain owned by the product host.
- The host may explicitly configure `knowledgeWebOrigin` and optionally `onOpenExternal`. `KnowledgeWebNavigation` currently permits only the observed `https://beta.pinuyumayan.tw` origin and maps to `/support/help/<slug>`. This is opt-in and does not assert that the old beta deployment already contains the new route. No production Web canonical is guessed. Opening failures preserve the result list and show a retryable error.
- Draft text and the last executed query are independent. Activity recreation restores the draft, applied filters, sort, page and list position. Only the executed query is fetched again; the draft is never submitted by restoration, paging or retry.
- A successful search exposes the native share chooser when the host configures the verified Web origin. Its `/search` link carries the last applied keyword, filters, sort and page using the Web query contract. Editing the draft does not alter that link.
- Applied category, dialect and non-default sort can be removed individually. Reset all filters keeps the last applied keyword and leaves the current draft untouched. Filter changes return to page one.
- Result bodies are not written to saved state or device history. Restored results are fetched through the strict public-response validator, so withdrawal or changed rights can be enforced.
- Search history is opt-in, local to the current application installation and excluded from Android backup. It holds at most ten successful nonempty queries. Records older than thirty days are removed when the store is next opened or updated and are never shown after expiry. It normalizes the query key for duplicates and preserves the displayed query. No result body, member identifier or session data is stored.
- Each recent query can be run again or deleted. Clear-all preserves the enabled preference; disabling removes the history file and prevents subsequent collection. Failed persistence is shown as an error instead of claiming that the preference changed.
- The V2.9 `app-search` arrangement keeps one category tab strip and one search field. Dialect and sort use menu controls. Existing PDS buttons and colors are reused; no button or tab decorations are added.

## Transport and environment policy

`HttpsSearchTransport` and `HttpsDictionaryTransport` share strict, bounded JSON/UTF-8 decoding and cancellation checks. Release origins require HTTPS, the existing `api.pinuyumayan.tw` or `beta-api.pinuyumayan.tw` host, a root path, no credentials/query/fragment, and the standard HTTPS port. The public route family is validated before connection. Redirects are not followed, TLS verification is unchanged, no browser identity is impersonated, and no automatic private fallback exists. HTTP failures remain errors rather than empty public results.

`PrivateValidationApi` exists only in the debug source set. It accepts the existing WireGuard peer `http://10.77.64.12:4281` and the same strict public endpoint families. Any Android debug host must separately allow that exact peer in its debug network-security configuration and request the ordinary INTERNET permission; this library does not relax its release manifest. The release AAR is checked for absence of the debug factory and private-peer literal.

`LivePublicApiProbeTest` is an explicit JVM network diagnostic. Ordinary tests skip it. It requires `PINU_NATIVE_LIVE_PROBE=1` and an output path in `PINU_NATIVE_LIVE_REPORT`. `PINU_NATIVE_LIVE_EXPECT_READY=1` additionally requires successful current private-validation contracts. A diagnostic run returning an HTTP error is evidence of the observed transport outcome, not feature acceptance. It stores only status, MIME, version/count metadata and allowlisted error codes, never content bodies or credentials. JVM results are not Android-device results.

## Formal requirements

| Requirement | Implementation |
| --- | --- |
| SEARCH formal scope, service/support FAQ | Version 1.1.0 knowledge category and help navigation |
| SEARCH-27 | Opt-in recent history; delete one, clear all, disable |
| SEARCH-31 | Individual removal of applied category, dialect and sort |
| SEARCH-32 | Reset filters and sort while retaining the applied keyword and draft |
| SEARCH-33 | Draft, applied query, filters, sort and result page restore independently |
| SEARCH-34 | Return from dictionary detail and activity recreation restore list position |
| SEARCH-35 | Native share chooser with a public Web search link |
| SEARCH-36 | Draft editing does not dispatch requests; explicit submit is required |
| SEARCH-110 | `LaunchedEffect` cancels old work and checks cancellation before applying results |
| SEARCH-137 | Bounded device-local storage, backup exclusion, visible deletion and persistence errors |

## Validation limits

The existing PDS R2 library remains the native UI dependency. Matching the V2.9 layout arrangement does not establish V2.9 pixel, GPU or accessibility acceptance. The shared feature is built and exercised through the existing isolated PDS lab host; this is not a new product app and does not establish full product-host navigation, signing, publication or formal acceptance. The R24 instrumentation fixtures were synthetic and network-disabled. Any later real-network check is explicitly identified with its actual deployed API version, environment and device/runtime; it does not retroactively turn fixture results into live data acceptance. Actual public records, authorized audio, content rights and production rollout remain separately verified.
