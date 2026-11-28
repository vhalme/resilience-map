# ADR 0016: Web login through a backend for frontend (BFF)

Date: 2026-11-28 · Status: accepted

## Context
The analyst web app shows data that its owners guard closely, to government users (SPEC C5).
It logs in with Keycloak (OIDC, authorization code + PKCE). The open question is where the
tokens live. A single-page app can hold the access token in memory and send it as a bearer
token; then any script injected into the page (XSS) can read the token and use it from
elsewhere until it expires. The IETF guidance on OAuth for browser-based apps ranks that
pattern lowest and recommends a BFF for sensitive data.

## Decision
1. The API is a confidential Keycloak client for the web app. It runs the authorization code
   + PKCE flow itself (`/auth/login`, `/auth/callback`, `/auth/logout`) and keeps the tokens
   on the server, in a session table.
2. The browser holds only an opaque session id in an `httpOnly`, `Secure`, `SameSite=Strict`
   cookie. Requests that change state must also carry a custom header (CSRF check).
3. Other clients (the MCP agent, the Electron owner client) send bearer tokens, checked
   against Keycloak's signing keys (JWKS).
4. Both paths end in one principal: user, tenant, organisation, roles. Every route declares
   the roles it needs; an architecture test fails if a route has no declaration.

## Consequences
- Tokens never reach browser JavaScript; an XSS can act only inside the open tab.
- More code than the SPA pattern: a session table, three auth routes, refresh on the server,
  the CSRF check.
- Two ways into the API, kept small by ending in the same principal and the same tests.
- The web app no longer needs an OIDC library; it calls `/auth/me` to learn who is logged in.
