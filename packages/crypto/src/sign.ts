import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { canonical } from './canonical.ts';
import { b64url, fromB64url, utf8 } from './encoding.ts';

/** Ed25519 signatures over canonical objects (PROTOCOL.md 2, 3), via @noble/curves. */

export interface SigningKey {
  /** 32-byte seed (RFC 8032 secret key) */
  secret: Uint8Array;
  public: Uint8Array;
  kid: string;
}

/** Key id: base64url of the first 16 bytes of SHA-256 of the raw public key */
export const kidOf = (pub: Uint8Array): string => b64url(sha256(pub).slice(0, 16));

export function signingKeyFromSeed(seed: Uint8Array): SigningKey {
  if (seed.length !== 32) throw new Error('Ed25519 seed must be 32 bytes');
  const pub = ed25519.getPublicKey(seed);
  return { secret: seed, public: pub, kid: kidOf(pub) };
}

export const randomSigningKey = (): SigningKey =>
  signingKeyFromSeed(ed25519.utils.randomSecretKey());

/** The exact bytes a signature covers: domain prefix, type, canonical form */
export function signedBytes(type: string, object: object): Uint8Array {
  const { signature: _ignored, ...rest } = object as Record<string, unknown>;
  return utf8(`resmap/v1/${type}\n${canonical(rest)}`);
}

export function sign<T extends object>(
  type: string,
  object: T,
  key: SigningKey,
): T & { signature: string } {
  return { ...object, signature: b64url(ed25519.sign(signedBytes(type, object), key.secret)) };
}

/** True only for a well-formed signature by `pub` over exactly this object */
export function verify(type: string, object: object, pub: Uint8Array): boolean {
  const signature = (object as { signature?: unknown }).signature;
  if (typeof signature !== 'string') return false;
  try {
    return ed25519.verify(fromB64url(signature), signedBytes(type, object), pub);
  } catch {
    return false;
  }
}
