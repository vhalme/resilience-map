# ADR 0020: Aggregators: who runs them, who they trust, how they connect

Date: 2026-12-06 · Status: accepted (decisions 1-6 with Vova, 2026-12-06)

## Context
Secret sharing (ADR 0005) protects an owner's value only while aggregators A and B do not
pool their shares. Cryptography cannot enforce that: pooling leaves no trace. What it can do
is turn "trust one operator" into "trust that two organisations with opposing interests
will not conspire". This ADR decides how the PoC makes that assumption concrete, and what
the production answer is. Phase 5 builds the two aggregators on it.

## Decisions

1. **Owners talk to the aggregators directly; aggregators open every connection to the
   API.** An owner client sends each submission straight to its aggregator. Each aggregator
   polls the API for new signed requests and invitations and posts its signed result after
   the deadline, authenticated as a Keycloak service account (client credentials) with the
   role `aggregator`. The API never sees a submission, a receipt or an owner's address; it
   learns only the count, through the results. Aggregators accept no calls from the API,
   which suits operators who are other organisations.
   *Rejected:* routing submissions through the API (it would learn who answered and when);
   the API pushing requests to the aggregators (every operator would have to expose an
   endpoint to us, for no gain at deadlines measured in days).

2. **Each aggregator has its own Postgres, on its own network.** In Compose: one database
   container per aggregator, each on a network that only that aggregator joins; the API's
   own database likewise sits on a network only the API and its migrations join. The API
   has no route to either aggregator database, and A and B cannot reach each other's or
   the API's. `scripts/check-isolation.sh` checks this from inside each service's
   containers, by name and by IP, in CI; in Kubernetes (Phase 7) the same split becomes
   NetworkPolicies. Shares are deleted once the result is signed.
   *Rejected:* memory only (a restart loses submissions); separate databases on the shared
   server (one superuser, backup and host could read all three).

3. **Aggregator B certifies owners against a one-time enrolment code from B's operator.**
   B's operator hands each company a code through its own channel (a letter from the
   statistical office; a CLI on B in the PoC). The owner client sends the code and its
   public key, signed with that key; B certifies the key for that owner. Codes are stored
   hashed, single use, expire, are rate-limited and logged in B's own log. Nothing at B
   depends on the API side's identity system.
   *Rejected:* trusting our Keycloak (it belongs to the API's operator, whose admins can
   create a user for any organisation, so B would certify whatever the API side says).
   **Production:** eIDAS qualified electronic seals checked against the EU trusted lists,
   with no enrolment step (ADR 0005 decision 3).

4. **Aggregator B is Kotlin with Spring Boot, using Bouncy Castle** for all cryptography.
   See ADR 0007. *Superseded by ADR 0021: B runs the same TypeScript service as A.*

5. **The fingerprint key `K_AB` is derived per request, never sent.** Each aggregator has
   an X25519 "peer" key pair whose public half is on the aggregator list (decision 6). Both
   compute `K_AB = HKDF-SHA256(X25519(own private, other's public), info = request id)`
   (PROTOCOL.md 3). No secret travels between the two organisations, A and B recognise each
   other through the same list the owners trust, and a key exposed for one request says
   nothing about another.
   *Rejected:* a pre-shared static secret (sent between organisations, hard to rotate, and
   in the PoC it would sit in the same `.env` as everything else); an unkeyed hash (ADR 0005
   decision 4).

6. **Authority over the aggregators sits outside the API: a pinned aggregator list.**
   In the first design the signed request named the aggregators' keys and the owner client
   trusted whatever it named. So the party the scheme protects owners from chose the
   aggregators: a compromised API, or a ministry acting in bad faith, could name two keys
   it controls and decrypt every value, with every signature valid. Now:
   - the owner client pins an **aggregator list**: for each party, the operator's name and
     its encryption, signing and peer keys. It refuses a request whose aggregator keys are
     not exactly the listed ones (`unlisted_aggregator`, PROTOCOL.md 5);
   - each aggregator pins the same list and refuses to take a request that does not name
     itself and its listed peer;
   - each aggregator operator configures which ministries' keys it serves, so it chooses
     whom it works for rather than acting on whatever the API sends.

   **Production:** the list becomes a *trust list* signed by a body independent of the
   requesting ministries (for example the national statistical office, or an EU-level
   body, in the manner of the eIDAS trusted lists), published, and the only way to appoint,
   retire or re-key an aggregator. Changes go into an append-only public log, so a quietly
   swapped aggregator is visible.

## What makes an operator eligible (production)
- A different legal entity from the requester and from the other aggregator, with
  different interests: best, one on each side of the interest line (one run for the
  ministry, one by the companies' side, such as an industry association), or a body with a
  legal duty of statistical confidentiality.
- A legal framework that forbids exchanging shares and allows external audit.
- Separate hosting (ideally separate jurisdictions), separate administrators, no shared
  credentials, private keys in each operator's own HSM.

Options beyond that, named but not built: a third aggregator (all three must then
collude); per-request encryption keys destroyed after the result (collusion then works
only while a request is open); aggregators in hardware enclaves with remote attestation
checked by the owner client (moves trust to the chip vendor, so an extra layer, not a
replacement).

## Relation to IETF DAP
The IETF's Distributed Aggregation Protocol (draft-ietf-ppm-dap, version 19 in July 2026,
still a draft) standardises the same two-server model: a Leader and a Helper run by
different organisations, HPKE to each, a minimum batch size like our k. Its Prio3
construction adds a validity proof per input, which ours lacks (ADR 0005, dishonest
inputs). The approach is proven at scale: Prio (Corrigan-Gibbs and Boneh, 2017) was run by
ISRG and others for the COVID exposure-notification analytics from 2020. DAP leaves out
what a government setting needs: signed requests with a legal basis, invitations and
certified owners. **Production path:** DAP underneath for the cryptographic core, once
stable, with our request, invitation, certification and trust-list layer on top. The PoC
keeps its own protocol to show the mechanism and the governance end to end.

## Consequences
- Two more public endpoints (the aggregators), two more databases and a polling loop in
  each aggregator.
- The owner client and both aggregators share one more piece of configuration, the
  aggregator list; PROTOCOL.md gains its format and the checks against it, and the test
  vectors gain a negative case for an unlisted aggregator.
- In the PoC all three operators are us, so the separation is structural (networks,
  databases, keys, code bases), not organisational. The demo says so.
