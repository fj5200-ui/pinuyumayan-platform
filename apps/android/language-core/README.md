# Native dictionary and public search — R25

One product feature module using the existing native PDS dependency; no additional product app or WebView. Dictionary uses the shared public language v1.0.0 contract. Public search supports the current v1.1.0 six-category contract, with an explicit v1.0.0 five-category compatibility branch. See `SEARCH.md` for state/history behavior, transport policy, host navigation and validation limits.

Published scope, approval, dialect, source, audio-index, paging and response bounds are checked before display. Audio playback still requires exact authorized media mapping. Isolated builds use the existing PDS R2 dependency; V2.9 full visual adoption and full product-host acceptance remain separate gates. Fixture, JVM, real Android and real public API evidence are recorded separately in the verification documents.
