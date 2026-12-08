# ADR 0007: Aggregator B in Kotlin (Spring Boot)

Date: 2026-11-08 · Revised 2026-12-06 · Status: superseded by ADR 0021 (2026-12-08): B runs the TypeScript aggregator; Kotlin moves to a corporate-platform stand-in

## Context
The secret-sharing protocol (ADR 0005) needs two non-colluding aggregators. In a real
deployment they would be run by different organisations, for example the platform and a
national statistical office, each with its own stack and security team (ADR 0020).

## Decision
Implement aggregator B as a small Kotlin Spring Boot service (Gradle), independently of
aggregator A (TypeScript): it shares no code with the TypeScript side, only
`docs/PROTOCOL.md` and the test vectors in `protocol/test-vectors/v1.json`, which both
implementations must pass in CI.

**Cryptography: Bouncy Castle** for everything: Ed25519, X25519, HPKE
(`org.bouncycastle.crypto.hpke`, which supports our suite), HKDF, HMAC-SHA256, SHA-256.
B's tests first run the RFC 8032 and RFC 9180 test vectors the TypeScript side passes, then
the protocol vectors, so a disagreement between the two libraries shows up where it is.
B writes only the protocol layer itself: the canonical JSON subset, the checks in
PROTOCOL.md's order and the field arithmetic. That is what "independent implementation"
means here.

## Consequences
- Proves the protocol is specified well enough for a second team to implement it, and
  catches ambiguity in the spec early: the test vectors are the contract.
- A bug in one implementation's checks is not repeated in the other.
- Kotlin is Prewave's core platform language; a natural place for it.
- Cost: a JVM build in CI and a second crypto library.

## Alternatives
- Both aggregators in TypeScript: simpler, and just as secure; loses the proof that the
  protocol can be implemented from the document alone.
- Java 21's built-in cryptography: has Ed25519, X25519 and ChaCha20-Poly1305 but no HPKE
  and no HKDF, so we would assemble HPKE ourselves (hand-rolling, which CLAUDE.md rules
  out).
- libsodium via lazysodium: no HPKE either, plus a native library in the image.
- Go or Rust: no particular reason here.
