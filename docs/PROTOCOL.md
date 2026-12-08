# Aggregation protocol, version 1

The contract between the API, the owner client and the two aggregators (SPEC C4, ADRs 0005
and 0020). Aggregators A and B run the same implementation (`services/aggregator`, ADR
0021) under separate operators, keys and databases; it must pass
`protocol/test-vectors/v1.json`.

Roles and what each may learn:

| Party | Learns | Must not learn |
| --- | --- | --- |
| Owner | its own value | anyone else's value or participation |
| Aggregator A, B | its own shares (uniformly random), who submitted | any value |
| API, analyst | the combined total and the count, if count >= k | any value, who answered |

Security assumes A and B do not collude. B also certifies owners (ADR 0005, decision 3).
Who may be A and B is fixed by the **aggregator list** (section 3), which the API cannot
change (ADR 0020, decision 6).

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

## 3. Keys and the aggregator list

| Key | Type | Held by | Used for |
| --- | --- | --- | --- |
| Government signing key, per tenant | Ed25519 | API | requests, invitations |
| Aggregator HPKE key, per party | X25519 | A, B | receiving shares |
| Aggregator signing key, per party | Ed25519 | A, B | receipts, results |
| Aggregator peer key, per party | X25519 | A, B | deriving `K_AB` |
| Certification key | Ed25519 | B | owner certificates |
| Owner signing key | Ed25519 | owner client | enrolments, submissions |

### Aggregator list

```
{ "type": "aggregator_list", "v": "1", "issued_at",
  "aggregators": {
    "A": { "operator", "hpke_pub", "hpke_kid", "sign_pub", "sign_kid", "peer_pub" },
    "B": { "operator", "hpke_pub", "hpke_kid", "sign_pub", "sign_kid", "peer_pub" } },
  "certification": { "pub", "kid" } }
```

The owner client and both aggregators pin the list. In the PoC it is configuration,
distributed out of band; in production it is a trust list signed by a body independent of
the requesting ministries (ADR 0020). The owner client also pins the government key of
each tenant it answers; each aggregator pins the government keys of the tenants it serves.

### Fingerprint key `K_AB`

Derived per request by A and B, never sent:

```
shared = X25519(own peer private key, other party's peer_pub)      (RFC 7748)
         abort if shared is all zero bytes
K_AB   = HKDF-SHA256(salt = empty, ikm = shared,
                     info = UTF-8 "resmap/v1/owners-key\n" + request_id, length = 32)
```

X25519 is symmetric, so A and B obtain the same key. The API holds neither peer key.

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

### Enrolment (owner -> B)

```
{ "type": "enrolment", "v": "1", "owner_id", "owner_pub", "owner_kid", "code",
  "requested_at", "signature" }                          signed by the owner key itself
```

`code` is the one-time enrolment code B's operator gave the owner out of band: 20 random
bytes, base32 (RFC 4648, no padding), so a plain SHA-256 of it is safe to store. The
signature proves the owner holds the private key.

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

## 5. Checks

### 5.1 Owner client, before showing a request

1. The request verifies with the pinned government key of its issuer: `request_signature`.
2. For A and B, `hpke_pub` and `hpke_kid` equal the aggregator list's: `unlisted_aggregator`.

The client shows the legal basis, the issuer and what will be published only after both.

### 5.2 Aggregator, before taking a request

1. The request verifies with the government key of a tenant this aggregator serves:
   `request_signature`.
2. Its aggregators are exactly the listed ones (as 5.1 step 2), so this party is named and
   so is its listed peer: `unlisted_aggregator`.
3. The invitation verifies with the same key and names the same `request_id`:
   `invitation_signature`.

A request that fails is not taken; the aggregator logs the code.

### 5.3 B, on an enrolment

The code exists for this `owner_id`, is unused and unexpired; `owner_kid` matches
`owner_pub`; the enrolment verifies with `owner_pub`. On success B marks the code used and
returns a certificate valid for one year, from the moment it is issued. The signature is
checked before the code is looked up, so a forged enrolment cannot use up an owner's code;
using the code and recording the certificate happen at once, so a code yields at most one
certificate. Every failure, a malformed body included, gives the same code,
`enrolment_refused`, so the response does not say which owner ids have codes; B's own log
records the reason. Attempts are limited per client address (429).

### 5.4 Aggregator, on a submission

In this order; the first failure rejects it with the code given:

1. A taken request is known for `request_id`, the invitation too: `unknown_request`.
2. `party` is this aggregator: `wrong_party`.
3. Received before the request's deadline (aggregator clock): `late`.
4. The certificate verifies with the certification key: `certificate_signature`.
5. Certificate `owner_id` equals the submission's, and `submitted_at` lies within
   `valid_from`..`valid_until`: `certificate_mismatch`, `certificate_expired`.
6. The owner is invited: `not_invited`.
7. The submission verifies with the certificate's `owner_pub`: `submission_signature`.
8. HPKE decryption succeeds: `decrypt_failed`.
9. The share is below `p`: `share_out_of_range`.

Then it stores the submission, replacing any earlier one from the same owner for the same
request, and returns a receipt. A share alone is uniformly random and reveals nothing about
a value; even so, an aggregator stores the HPKE ciphertext as received, not the decrypted
share, so a copy of both aggregators' databases still reveals nothing without both private
keys. Submissions are kept only until the result is computed.

After the deadline: `sum` = the shares (decrypted now) added mod p, `count` = number of
owners, and `owners_mac` under the request's `K_AB`. The signed result is stored and the
submissions deleted in one transaction; the result is then posted to the API, and again
each round until the API accepts it (202) or says it has it (409).

## 6. Combination (API)

1. Both results verify with the parties' signing keys and name the request.
2. `count` and `owners_mac` are equal in both, else **inconsistent** (an owner's update
   reached one aggregator only; ask for resubmission).
3. `count >= k_min`, else **suppressed**: nothing about the total is released.
4. `total = (sum_A + sum_B) mod p`. If `total > count x max_value x scale`, **rejected**:
   some input was out of range (no range proofs, ADR 0005).
5. Otherwise the value is `total / scale`, an exact decimal.

## 7. Transport (HTTP, JSON bodies)

Both aggregators serve the same interface to owners, over TLS in production:

| Route | Party | Body | Responses |
| --- | --- | --- | --- |
| `POST /v1/submissions` | A, B | Submission | 200 Receipt; 422 `{ "code" }` (5.4); 400 `{ "code": "malformed" }` |
| `POST /v1/enrolments` | B | Enrolment | 200 Certificate; 422 `{ "code": "enrolment_refused" }`; 429 |
| `GET /v1/health` | A, B | | 200 `{ "status": "ok", "party" }`; 503 if its database is down |

A body that is not a message of the right type, or that has fields beyond the ones listed
in section 4, is `malformed`: a field the signer added but the aggregator dropped would
make a genuine signature fail for no visible reason. Bodies are capped at 32 KiB.

Aggregators call the API (ADR 0020 decision 1), with a client-credentials token whose
principal has the role `aggregator`:

| Route | Body | Responses |
| --- | --- | --- |
| `GET /api/aggregation/requests` | | 200 `{ "items": [{ "request", "invitation" }] }`: requests whose deadline has not passed, or whose result from this party is missing |
| `POST /api/aggregation/results` | Result | 202; 409 if this party already posted one; 422 if it does not verify |

## 8. Test vectors

`protocol/test-vectors/v1.json` is generated deterministically by
`pnpm --filter @resmap/crypto vectors` from fixed seeds: keys, the aggregator list, a
request, an invitation, certificates, submissions with fixed share randomness and fixed
HPKE ephemeral keys, the expected `K_AB`, decrypted shares, results and combination, and
negative cases with the expected code: for submissions (5.4) and for requests (5.1, 5.2).
CI regenerates the file and fails if it changes. Both aggregators' test suites read it.
