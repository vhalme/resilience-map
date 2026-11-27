# ADR 0007: Aggregator B in Kotlin (Spring Boot)

Date: 2026-11-08 · Status: proposed (Vova to accept)

## Context
The secret-sharing protocol (ADR 0005) needs two non-colluding aggregators. In a real
deployment they would be run by different organisations, for example the platform and a
national statistical office, each with its own stack and security team.

## Decision
Implement aggregator B as a small Kotlin Spring Boot service, independently of aggregator A
(TypeScript), against the protocol spec in `docs/PROTOCOL.md` and a shared set of **test
vectors** (inputs, shares, ciphertexts, expected sums) that both implementations must pass
in CI.

## Consequences
- Proves the protocol is specified well enough for a second team to implement it.
- Catches spec ambiguity early (the test vectors are the contract).
- Kotlin is Prewave's core platform language; a natural place for it.
- Cost: a JVM build in CI (Gradle), a second crypto library (e.g. libsodium bindings via
  lazysodium, or Bouncy Castle) whose outputs must match the TypeScript side.

## Alternatives
Both aggregators in TypeScript (simpler; loses the independent-implementation proof);
Go or Rust (no particular reason here).
