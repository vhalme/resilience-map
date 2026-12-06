/**
 * Additive secret sharing over the prime field p = 2^61 - 1 (PROTOCOL.md 1, 4).
 *
 * x = s_A + s_B (mod p) with s_A uniformly random. Either share alone is uniformly random,
 * so it says nothing about x; only the sum of both reveals it.
 */
export const P = (1n << 61n) - 1n;

export const mod = (a: bigint): bigint => ((a % P) + P) % P;

/**
 * A uniformly random field element from a source of random bytes: take 61 bits and reject
 * the one value (p itself... and above) outside the field, so there is no bias.
 */
export function randomElement(randomBytes: (n: number) => Uint8Array): bigint {
  for (;;) {
    const v = fromBytes8(randomBytes(8)) & P; // keep the low 61 bits
    if (v < P) return v;
  }
}

/** Splits x into two shares; `sA` may be given (test vectors), otherwise it is drawn. */
export function split(
  x: bigint,
  randomBytes: (n: number) => Uint8Array,
  sA: bigint = randomElement(randomBytes),
): { A: bigint; B: bigint } {
  if (x < 0n || x >= P) throw new Error('value outside the field');
  if (sA < 0n || sA >= P) throw new Error('share outside the field');
  return { A: sA, B: mod(x - sA) };
}

export const sum = (shares: Iterable<bigint>): bigint => {
  let s = 0n;
  for (const v of shares) s = mod(s + v);
  return s;
};

/** 8 bytes, unsigned big-endian */
export function toBytes8(v: bigint): Uint8Array {
  if (v < 0n || v >= 1n << 64n) throw new Error('does not fit in 8 bytes');
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, v);
  return out;
}

export function fromBytes8(b: Uint8Array): bigint {
  if (b.length !== 8) throw new Error('expected 8 bytes');
  return new DataView(b.buffer, b.byteOffset, 8).getBigUint64(0);
}

/** A non-negative decimal integer string as PROTOCOL.md 1 writes them */
export function parseUint(s: string): bigint {
  if (!/^(0|[1-9][0-9]*)$/.test(s)) throw new Error(`not a decimal integer: ${s}`);
  return BigInt(s);
}
