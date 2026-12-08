# ADR 0022: The owner client, and where confidential totals go

Date: 2026-12-08 · Status: accepted (Vova, 2026-12-08)

## Context
Phase 6 builds the desktop app a company uses to answer a ministry's request (SPEC C8).
SPEC C8 was written before ADR 0020 and had owners register their keys through the API;
since then aggregator B certifies owners against one-time codes, and the API must not learn
more about owners than it needs. Separately, Phase 5 left open where a combined total goes
once it exists.

## Decisions

1. **The inbox comes from the API, filtered to the organisation.** `GET /api/owner/requests`
   returns the signed requests whose invitation includes the caller's organisation, open
   or recently closed. It returns the request only, never the invitation, so an owner does
   not learn who else was asked. The client runs PROTOCOL.md 5.1 itself against the
   government keys and aggregator list it pins; the API is only the mailbox.
   *Rejected:* the aggregators serving requests (they would have to learn owners'
   identities to filter); every request to every owner (leaks what other sectors are asked).

2. **Owners log in as their organisation.** One Keycloak user per company with the role
   `owner` and an `organisation` attribute equal to its owner id (`company:<id>`, the id in
   invitations). The app signs in through the system browser with a loopback redirect and
   PKCE (RFC 8252, OAuth for native apps), as a public client: a desktop app cannot keep a
   secret. Production: the company's own identity provider, federated (ADR 0016).

3. **The organisation's key never leaves the machine, and never passes the API.** An
   Ed25519 key is generated in Electron's main process on first run and stored encrypted
   with the OS keychain (`safeStorage`). The person types the code from B's operator once;
   the client signs an enrolment, sends it to B and keeps the certificate (PROTOCOL.md 4,
   5.3). The certificate is renewed by enrolling again with a new code.

4. **Main process holds everything that matters; the window holds nothing.** Keys,
   splitting, encryption, signing and every network call are in the main process. The
   renderer gets a preload API of a few named functions (status, sign in, enrol, list
   requests, answer, receipts) and sees neither keys, tokens nor shares. `contextIsolation` on, `nodeIntegration` and remote
   content off, a strict CSP, navigation and new windows refused. A test captures every
   request the app sends and finds no plaintext value.

5. **Tests at two levels.** Playwright drives the packaged app against stubbed services in
   `pnpm e2e` (fast, in CI). A full-stack test, `pnpm e2e:stack`, runs on the Compose stack:
   an analyst's request, an answer from the client, synthetic owners' answers, the deadline,
   both aggregators' results, the combined total on the request. It is its own CI job, not
   part of `pnpm check`.

6. **A synthetic owner generator** enrols synthetic owners (codes from B's CLI) and submits
   made-up answers through the same protocol code, so a demo reaches k answers. It can only
   produce synthetic answers, and every total in the PoC is labelled synthetic.

7. **A combined total stays with the ministry that asked** (closes the Phase 5 item). It
   is shown on the request, readable only by that tenant (row-level security). It does not
   become an observation in the shared log, which every tenant can read: owners answered
   one ministry's question under its legal basis (purpose limitation). Later, that
   ministry's own scenarios may use its totals; a shared observation waits for per-tenant
   visibility on observations (ADR 0021, option a).

## Consequences
- The API learns which organisations were invited (it signs the invitation) and which
  logged in, never who answered or what.
- Owners need a working B, a code from its operator, and a login: three steps before the
  first answer. The client walks them through it once.
- SPEC C4's "observation on the node group" is replaced by decision 7.

## Alternatives
- A web page for owners instead of Electron: the value would be split in a browser tab
  the server controls, which defeats the point (TECH-COVERAGE).
- Keys in a file protected by a password: weaker than the keychain and one more thing to
  forget.
