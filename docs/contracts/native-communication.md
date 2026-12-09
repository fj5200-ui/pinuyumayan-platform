# Native communication resource contract

2026-12-09, Asia/Taipei. The Web and Android clients use the same communication
service, tables, permissions, session context, JSON validators and audit transaction.

## Entrypoints

| Client | Path | Credentials |
| --- | --- | --- |
| Web server BFF | `/api/v1/identity/member/communication` | Existing BFF key plus identity session bearer |
| Native client | `/api/v1/native/member/communication` | Identity session bearer plus generation compatibility header |

Both paths support only GET and POST with the queries/mutations defined in
`packages/platform-contract/communication.ts`. The native resource registration
does not expose login, account administration, CMS, recovery or Passkey endpoints.

## Native request

Send `Authorization: Bearer <opaque identity session token>`,
`x-pinu-generation: rebuild-20261206-1820`, and for POST
`Content-Type: application/json`. Release clients use their approved HTTPS API
origin. Never ship a BFF key in an application.

The bearer must pass the existing database-backed identity actor check: its
token hash maps to a live, unrevoked, non-idle session and an active validation
account with the member/self grant. Database `require_self` independently checks
the same session and grant while locking them during the operation. The generation
header is a compatibility check and cannot authenticate a request.

The native scope rejects Cookie, Origin, Sec-Fetch-Site, Sec-Fetch-Dest and
Sec-Fetch-User headers. Sec-Fetch-Mode alone is permitted because server/native
Fetch implementations can send it; it provides no authority. There is no cookie
fallback, browser CORS permission or client-selected actor. Existing Web BFF
requirements remain unchanged.

Missing/malformed bearer returns 401. An unknown/revoked bearer returns 401 through
the shared actor. Incompatible/missing generation returns 409. Browser credential
headers return 403. A valid request keeps the existing private/no-store response
and session-bound communication context. A POST from another session context
returns 409 before mutation.

## Shared authorization and privacy

Invitation consent, discovery preferences, block state, conversation participation,
read-receipt consent, pagination, clientId idempotency and database limits are
unchanged. The two paths return the same projection for the same session.
Communication mutations and their content-free audit entries commit together.

## Current boundary

This change adds a native resource path for an already-issued identity session.
Native login is now provided by the separately gated sibling adapter described in
`native-identity.md`. This resource itself still does not register login, adopt
browser cookies, migrate production accounts or verify native SSO/Passkey. Identity runtime currently
requires `validation_only=true`. Isolated synthetic HTTP and Android interoperability
are engineering verification, not production identity acceptance or a release.

Replay the native resource authorization/transaction fixture with:

```sh
PINU_COMMUNICATION_NATIVE=1 bash scripts/communication-http-isolated.sh
```

The fixture creates only internal Docker networks and disposable PostgreSQL
storage, sends no external mail, and never binds a public port.
