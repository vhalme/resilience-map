# ADR 0005: Electron owner client with two-server additive secret sharing

Date: 2026-11-08 · Revised 2026-12-06 · Status: accepted (decisions 2-4 below with Vova,
2026-12-06)

## Context
The ad's hardest problem: answering resilience questions "with data that its owners guard
closely". A company will not hand its stock levels or spare capacity to a platform operator
or to a government database in clear text, and a privacy policy is not a technical
guarantee. The ad also lists Electron and cryptography.

## Decision
1. A government analyst creates a **request** (question, unit, scale, target group, legal
   basis, k minimum, deadline). The API **signs it with Ed25519** (government key).
2. The company answers in the **Electron owner client**: it verifies the signature and shows
   the legal basis, the analyst's organisation and what will be published (only aggregates,
   only if at least k contributors).
3. The client **splits the value into two additive shares** over the prime field
   p = 2^61 - 1 (`x = s_A + s_B mod p`, `s_A` uniformly random), encrypts each share to one
   aggregator with **HPKE (RFC 9180)**, signs each submission with the organisation's
   Ed25519 key, and sends both.
4. **Aggregator A (run by "the platform")** and **aggregator B (run by "a statistical
   office")**, the same TypeScript service under two operators (ADR 0021), each sum the shares they received. Neither learns any single
   value. Each publishes its sum, the contributor count and a keyed fingerprint of the
   contributor set, signed.
5. The API combines the two sums only if count and fingerprint agree and count >= k, and
   records the result (synthetic in the PoC) and the request id in the audit log.

Integers only: values are scaled (e.g. kg x 1000) before sharing; ranges are bounded so the
sum cannot wrap. Protocol details: `docs/PROTOCOL.md`.

### Revision 2026-12-06: four weaknesses of the first draft, and their fixes

- **Context binding (fix).** An encrypted share could be replayed into another request or
  swapped between A and B. The request id, owner id, party and submission id are now the
  HPKE associated data: a moved share fails to decrypt.
- **Decision 2: HPKE instead of our own composition.** The draft composed X25519, a key
  derivation of our design and XChaCha20-Poly1305. That is hand-rolling one level up, and
  the Kotlin aggregator would have composed it again, differently. HPKE base mode with
  DHKEM(X25519, HKDF-SHA256), HKDF-SHA256 and ChaCha20-Poly1305 is the IETF standard for
  encrypting to a public key; `@hpke/core` (TypeScript) and BouncyCastle (Kotlin) implement
  it, and the TypeScript library is checked against the RFC's own test vector.
- **Decision 3: aggregator B certifies owners.** If the API alone decided who is an owner,
  a dishonest operator could register k-1 fake owners who submit zero, and the published
  "aggregate" would be one real company's value. Now an owner's signing key counts only if
  aggregator B has certified it; both aggregators check the certificate. The API cannot
  create an owner unless it colludes with B, the same assumption the secret sharing
  already makes. Statistical offices already keep business registers and know their
  respondents, so this is close to their real role. **Production answer:** eIDAS qualified
  electronic seals, which bind the key to a registered legal entity without any party in
  the system vouching for it.
- **Decision 4: keyed fingerprint of the contributor set.** The draft's plain hash of the
  sorted owner ids let the API try every subset of a target group (2^20 for 20 firms) and
  learn who answered. A and B now report HMAC-SHA256 under a key only they share; the API
  can only compare the two. The analyst sees the count. The aggregators still see who
  answered (they check signatures); hiding that from them too would need anonymous
  credentials, the next step if participation itself is sensitive. If aggregator A and the
  API are run by the same organisation, that organisation learns participation through A.
  How A and B obtain the key (derived per request, never sent) is ADR 0020 decision 5.

Who may act as an aggregator, and how the owner client knows the request names the right
ones, is ADR 0020 (decision 6: a pinned aggregator list the API cannot change).

## Consequences
- Security holds as long as A and B don't collude (the standard two-server assumption).
  Two operators on two stacks make that assumption concrete.
- **Known limitation: the dominance rule** (no single contributor above p% of the total)
  can't be checked on secret-shared data with simple addition. Options for later: a secure
  comparison protocol, a TEE-based aggregator, or range proofs from each client. The PoC
  enforces k only, and says so in the UI.
- **Known limitation: dishonest inputs.** Additive shares carry no range proof, so an owner
  can shift the total arbitrarily. The signature makes it attributable, not impossible; the
  API's sanity check (total <= count x max) catches only gross cases.
- The aggregators are honest-but-curious: each could report a wrong sum. Their signed
  results make that attributable.

## Alternatives
- Web form + server-side encryption at rest: the operator still sees plaintext. Rejected.
- TEE (confidential computing): strong and practical, but needs cloud hardware and remote
  attestation; noted as the production alternative.
- Full MPC framework (e.g. MP-SPDZ, Sharemind): overkill for sums; a PoC should show the
  idea in readable code.
- IETF DAP (draft-ietf-ppm-dap) with Prio3: the standardised form of the same two-server
  model, with a validity proof per input. Still a draft; the production path for the
  cryptographic core (ADR 0020).
