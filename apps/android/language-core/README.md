# Native dictionary and public search — R25

One product feature module using the existing native PDS dependency; no additional product app or WebView. Dictionary uses the shared public language v1.0.0 contract. Public search supports the current v1.1.0 six-category contract, with an explicit v1.0.0 five-category compatibility branch. See `SEARCH.md` for state/history behavior, transport policy, host navigation and validation limits.

Published scope, approval, dialect, source, audio-index, paging and response bounds are checked before display. The dictionary submits a new keyword only through its query action. Facet changes preserve the applied keyword and any unfinished draft, then return to page one. Audio playback still requires exact authorized media mapping. Isolated builds use the existing PDS R2 dependency; V2.9 full visual adoption and full product-host acceptance remain separate gates. Fixture, JVM, real Android and real public API evidence are recorded separately in the verification documents.

The native dictionary vocabulary detail exposes Android Share only after the public detail has been validated and the host supplies the verified beta Web origin. The chooser receives only the `/learn/dictionary/<id>` link. The search workspace passes its existing optional Web origin through. Public deployment and the production host's origin configuration have separate acceptance.

The related vocabulary panel loads the existing public reviewed relation projection only when opened. It checks the requested source identifier and shows reviewed language targets only. Opening a related target fetches its public dictionary detail again, and Back returns to the previous word. Unavailable and empty relation results are displayed separately.

The public corpus source sheet uses the catalog counts from the validated result snapshot, including when the active query returns no matches. Selecting a dialect and source applies those filters without submitting any unfinished text.
