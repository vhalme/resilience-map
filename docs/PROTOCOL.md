# Aggregation protocol, version 1

The contract between the API, the owner client and the two aggregators (SPEC C4, ADR 0005).
Aggregator A (TypeScript) and aggregator B (Kotlin) are independent implementations of
this document; both must pass `protocol/test-vectors/v1.json`.

Roles and what each may learn:

| Party | Learns | Must not learn |
| --- | --- | --- |
| Owner | its own value | anyone else's value or participation |
| Aggregator A, B | its own shares (uniformly random), who submitted | any value |
| API, analyst | the combined total and the count, if count >= k | any value, who answered |

Security assumes A and B do not collude. B also certifies owners (ADR 0005, decision 3).

## 1. Parameters and encodings

- **Field:** integers mod `p = 2^61 - 1` (2305843009213693951).
- **Integers** in JSON are decimal strings without sign or leading zeros (`"0"`, `"1000"`).
- **Bytes** are base64url without padding.
- **Times** are RFC 3339 UTC strings with milliseconds, e.g. `2026-12-06T10:00:00.000Z`.
- **Identifiers:** `request_id` and `submission_id` are UUIDs (lower case). `owner_id`
  matches `^[a-z0-9][a-z0-9:._-]{0,127}$`, so its sort order is plain byte order.
- **Key id** (`kid`): base64url of the first 16 bytes of SHA-256 of the raw public key.
- **Values:** a request fixes `scale` (a power of ten, e.g. `"1000"`) and `max_value`. An
  owner submits `x = round(value x scale)` with `0 <= x <= max_value x scale`. The API refuses
  a request unless `10000 x max_value x scale < p` (at most 10000 contributors).

## 2. Canonical form and signatures

Signed objects contain only JSON objects, arrays and strings: no numbers, booleans or
null. Their **canonical form** is RFC 8785 (JCS) restricted to that subset: object keys
sorted by UTF-16 code units, no whitespace, strings escaped exactly as ECMAScript
`JSON.stringify` does (`\"`, `\\`, `\b \f \n \r \t`, other code points below U+0020 as
`\u00xx` in lower-case hex, everything else literal UTF-8).

A signature is Ed25519 (RFC 8032) over the UTF-8 bytes of

```
"resmap/v1/" + type + "\n" + canonical(object without its "signature" field)
```

The type prefix keeps a signature for one kind of object from being valid for another.

## 3. Keys

| Key | Type | Held by | Used for |
| --- | --- | --- | --- |
| Government signing key | Ed25519 | API | requests, invitations |
| Aggregator HPKE key, per party | X25519 | A, B | receiving shares |
| Aggregator signing key, per party | Ed25519 | A, B | receipts, results |
| Certification key | Ed25519 | B | owner certificates |
| Owner signing key | Ed25519 | owner client | submissions |
| Fingerprint key `K_AB` | 32 random bytes | A and B only | contributor fingerprint |

Public keys are distributed out of band in the PoC (configuration). The owner client pins
the government key; both aggregators pin the government and certification keys.

## 4. Messages

### Request (API -> owners and aggregators)

```
{ "type": "request", "v": "1", "request_id", "question", "field", "unit",
  "scale", "max_value", "k_min", "legal_basis", "target_group", "issued_at", "deadline",
  "issuer": { "organisation", "kid" },
  "aggregators": { "A": { "hpke_pub", "hpke_kid" }, "B": { "hpke_pub", "hpke_kid" } },
  "signature" }                                          signed by the government key
```

### Invitation (API -> aggregators only)

```
{ "type": "invitation", "v": "1", "request_id", "owner_ids": [sorted], "kid",
  "signature" }                                          signed by the government key
```

Who was invited is not shown to owners; an aggregator accepts submissions only from them.

### Certificate (B -> owner, embedded in every submission)

```
{ "type": "certificate", "v": "1", "owner_id", "owner_pub", "owner_kid",
  "valid_from", "valid_until", "kid", "signature" }      signed by the certification key
```

### Submission (owner -> each aggregator)

The owner client draws `s_A` uniformly from `[0, p)` (rejection sampling on 61 random
bits), sets `s_B = (x - s_A) mod p`, and sends one submission to each party with the same
`submission_id`:

```
{ "type": "submission", "v": "1", "submission_id", "request_id", "owner_id", "party",
  "enc", "ct", "submitted_at", "certificate",
  "signature" }                                          signed by the owner key
```

`enc` and `ct` are HPKE (RFC 9180) **base mode** with suite DHKEM(X25519, HKDF-SHA256)
(0x0020), HKDF-SHA256 (0x0001), ChaCha20-Poly1305 (0x0003), to the party's HPKE key:

- `info` = UTF-8 `"resmap/v1/share"`
- `aad` = UTF-8 `"resmap/v1/share\n" + canonical({ request_id, owner_id, party, submission_id })`
- plaintext = the share as 8 bytes, unsigned big-endian.

The associated data binds the share to its request, owner, party and submission: a share
moved anywhere else fails to decrypt.

### Receipt (aggregator -> owner)

```
{ "type": "receipt", "v": "1", "submission_id", "request_id", "party", "received_at",
  "kid", "signature" }                                   signed by the party's signing key
```

### Result (aggregator -> API, after the deadline)

```
{ "type": "result", "v": "1", "request_id", "party", "sum", "count", "owners_mac",
  "computed_at", "kid", "signature" }                    signed by the party's signing key
```

`owners_mac` = base64url(HMAC-SHA256(`K_AB`, UTF-8 of
`"resmap/v1/owners\n" + request_id + "\n" + lines`)), where `lines` is
`owner_id + " " + submission_id` for every counted owner, sorted, joined by `"\n"`.
Including the submission id catches A and B having counted different versions of one
owner's answer, whose shares would not add up.

## 5. Aggregator behaviour

On a submission, in this order; the first failure rejects it with the code given:

1. A signed request is known for `request_id`, the invitation too: `unknown_request`.
2. `party` is this aggregator: `wrong_party`.
3. Received before the request's deadline (aggregator clock): `late`.
4. The certificate verifies with the certification key: `certificate_signature`.
5. Certificate `owner_id` equals the submission's, and `submitted_at` lies within
   `valid_from`..`valid_until`: `certificate_mismatch`, `certificate_expired`.
6. The owner is invited: `not_invited`.
7. The submission verifies with the certificate's `owner_pub`: `submission_signature`.
8. HPKE decryption succeeds: `decrypt_failed`.
9. The share is below `p`: `share_out_of_range`.

Then it stores the share, replacing any earlier submission from the same owner for the
same request, and returns a receipt. Shares are uniformly random on their own; storing them
reveals nothing about a value, but they are kept only until the result is computed.

After the deadline: `sum` = the stored shares added mod p, `count` = number of owners.

## 6. Combination (API)

1. Both results verify with the parties' signing keys and name the request.
2. `count` and `owners_mac` are equal in both, else **inconsistent** (an owner's update
   reached one aggregator only; ask for resubmission).
3. `count >= k_min`, else **suppressed**: nothing about the total is released.
4. `total = (sum_A + sum_B) mod p`. If `total > count x max_value x scale`, **rejected**:
   some input was out of range (no range proofs, ADR 0005).
5. Otherwise the value is `total / scale`, an exact decimal.

## 7. Test vectors

`protocol/test-vectors/v1.json` is generated deterministically by
`pnpm --filter @resmap/crypto vectors` from fixed seeds: keys, a request, an invitation,
certificates, submissions with fixed share randomness and fixed HPKE ephemeral keys, the
expected decrypted shares, results and combination, and negative cases with the expected
rejection code. CI regenerates the file and fails if it changes. Both aggregators' test
suites read it.
