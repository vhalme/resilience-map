# ADR 0005: Electron owner client with two-server additive secret sharing

Date: 2026-11-08 · Status: proposed (Vova to accept)

## Context
The ad's hardest problem: answering resilience questions "with data that its owners guard
closely". A company will not hand its stock levels or spare capacity to a platform operator
or to a government database in clear text, and a privacy policy is not a technical
guarantee. The ad also lists Electron and cryptography.

## Decision
1. A government analyst creates a **request** (question, unit, target group, legal basis,
   k minimum, deadline). The API **signs it with Ed25519** (government key).
2. The company answers in the **Electron owner client**: it verifies the signature and shows
   the legal basis, the analyst's organisation and what will be published (only aggregates,
   only if at least k contributors).
3. The client **splits the value into two additive shares** over a prime field
   (`x = s_A + s_B mod p`, `s_A` uniformly random), encrypts each share to one aggregator's
   public key (X25519 + XChaCha20-Poly1305), signs the submission with the organisation's
   Ed25519 key, and sends both.
4. **Aggregator A (TypeScript, run by "the platform")** and **aggregator B (Kotlin, run by
   "a statistical office")** each sum the shares they received. Neither learns any single
   value. Each publishes its sum and the contributor count.
5. The API combines the two sums only if the contributor count is at least k, and records
   the result with provenance `synthetic` (in the PoC) and the request id in the audit log.

Integers only: values are scaled (e.g. tonnes x 1000) before sharing; p is a 61-bit or
larger prime; ranges are bounded so the sum cannot wrap.

## Consequences
- Security holds as long as A and B don't collude (the standard two-server assumption).
  Two operators on two stacks make that assumption concrete.
- **Known limitation: the dominance rule** (no single contributor above p% of the total)
  can't be checked on secret-shared data with simple addition. Options for later: a secure
  comparison protocol, a TEE-based aggregator, or each client self-reporting a range proof.
  The PoC enforces k only, and says so in the UI. This is a good interview discussion.
- MPC can't stop an owner from lying about its input (signed submissions make it
  attributable, not true).
- The real product's options are compared in ADR 0008 (later): this protocol, TEEs
  (confidential VMs), or the data-space model (Catena-X style federation).

## Alternatives
- Web form + server-side encryption at rest: the operator still sees plaintext. Rejected.
- TEE (confidential computing): strong and practical, but needs cloud hardware and remote
  attestation; noted as the production alternative.
- Full MPC framework (e.g. MP-SPDZ, Sharemind): overkill for sums; a PoC should show the
  idea in readable code.
