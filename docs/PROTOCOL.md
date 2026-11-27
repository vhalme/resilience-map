# Aggregation protocol (draft)

The contract between owner client, aggregators and API. Both aggregators (TypeScript and
Kotlin) implement this document and must pass `protocol/test-vectors/`. See ADR 0005.

## Parameters

- Field: integers mod `p`, `p` = 2^61 - 1 (Mersenne prime) unless changed by ADR.
- Scale: each request defines `scale` (e.g. 1000) and `max_value`; owners submit
  `round(value * scale)`; `n_max * max_value * scale < p` must hold.
- Encodings: bytes as base64url; integers as decimal strings in JSON.

## Request (created by API)

```
{ request_id, question, unit, scale, max_value, k_min, legal_basis, deadline,
  target_group, aggregator_keys: { A: x25519_pub, B: x25519_pub },
  issuer_key_id, signature }      -- Ed25519 over the canonical JSON without signature
```

## Submission (from owner client, one per aggregator)

```
{ request_id, owner_id, party: "A"|"B", nonce, ciphertext,   -- XChaCha20-Poly1305 of share
  ephemeral_pub, submitted_at, owner_key_id, signature }     -- Ed25519 over the rest
```

Share generation: `s_A = random in [0, p)`, `s_B = (x - s_A) mod p`.

## Aggregator behaviour

1. Verify owner signature and that owner_id is in the request's target group.
2. Decrypt the share with the party's private key; keep only the latest submission per
   (request_id, owner_id).
3. On `GET /requests/{id}/sum` (after deadline, API-authenticated): return
   `{ request_id, party, sum, count, owners_hash }` where `owners_hash` is a hash of the
   sorted owner ids, so the API can check A and B summed the same set.

## Combination (API)

Check `owners_hash` and `count` equal across A and B, `count >= k_min`; then
`total = (sum_A + sum_B) mod p / scale`. Else `suppressed`.

## Test vectors

`protocol/test-vectors/*.json`: fixed keys, fixed randomness, inputs, expected shares,
ciphertexts and sums. Generated once by the TS implementation, checked into git, consumed
by both aggregators' test suites.
