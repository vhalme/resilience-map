import { Chacha20Poly1305 } from '@hpke/chacha20poly1305';
import { CipherSuite, HkdfSha256 } from '@hpke/core';
import { DhkemX25519HkdfSha256 } from '@hpke/dhkem-x25519';
import { x25519 } from '@noble/curves/ed25519.js';

/**
 * HPKE (RFC 9180) base mode, DHKEM(X25519, HKDF-SHA256) / HKDF-SHA256 / ChaCha20-Poly1305
 * (PROTOCOL.md 4). A thin wrapper over @hpke/core with raw-byte keys; no cryptography of
 * our own. Checked against the RFC's test vector in test/hpke.test.ts.
 */
export const suite = new CipherSuite({
  kem: new DhkemX25519HkdfSha256(),
  kdf: new HkdfSha256(),
  aead: new Chacha20Poly1305(),
});

export interface HpkeKeyPair {
  public: Uint8Array;
  private: Uint8Array;
}

const bytes = (b: ArrayBuffer) => new Uint8Array(b);
const buf = (u: Uint8Array): ArrayBuffer =>
  u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;

/** Deterministic key pair from input keying material (RFC 9180 DeriveKeyPair) */
export async function hpkeKeyPairFromIkm(ikm: Uint8Array): Promise<HpkeKeyPair> {
  const kp = await suite.kem.deriveKeyPair(buf(ikm));
  return {
    public: bytes(await suite.kem.serializePublicKey(kp.publicKey)),
    private: bytes(await suite.kem.serializePrivateKey(kp.privateKey)),
  };
}

/**
 * The public key of a serialized private key, so a service can check its configured key
 * against the aggregator list before it starts. For DHKEM(X25519) the serialized private
 * key is the raw X25519 scalar (RFC 9180 7.1.2), so this is X25519 with the base point.
 */
export function hpkePublicKeyOf(privateKey: Uint8Array): Uint8Array {
  if (privateKey.length !== 32) throw new Error('X25519 private key must be 32 bytes');
  return x25519.getPublicKey(privateKey);
}

export async function randomHpkeKeyPair(): Promise<HpkeKeyPair> {
  const kp = await suite.kem.generateKeyPair();
  return {
    public: bytes(await suite.kem.serializePublicKey(kp.publicKey)),
    private: bytes(await suite.kem.serializePrivateKey(kp.privateKey)),
  };
}

/**
 * Encrypts to `recipientPublic`. `ephemeralIkm` fixes the ephemeral key: only for test
 * vectors, never in real use.
 */
export async function seal(p: {
  recipientPublic: Uint8Array;
  info: Uint8Array;
  aad: Uint8Array;
  plaintext: Uint8Array;
  ephemeralIkm?: Uint8Array;
}): Promise<{ enc: Uint8Array; ct: Uint8Array }> {
  const sender = await suite.createSenderContext({
    recipientPublicKey: await suite.kem.deserializePublicKey(buf(p.recipientPublic)),
    info: buf(p.info),
    ...(p.ephemeralIkm ? { ekm: await suite.kem.deriveKeyPair(buf(p.ephemeralIkm)) } : {}),
  });
  const ct = await sender.seal(buf(p.plaintext), buf(p.aad));
  return { enc: bytes(sender.enc), ct: bytes(ct) };
}

/** Decrypts, or throws if the key, `info`, `aad` or ciphertext don't match. */
export async function open(p: {
  recipientPrivate: Uint8Array;
  enc: Uint8Array;
  info: Uint8Array;
  aad: Uint8Array;
  ct: Uint8Array;
}): Promise<Uint8Array> {
  const recipient = await suite.createRecipientContext({
    recipientKey: await suite.kem.deserializePrivateKey(buf(p.recipientPrivate)),
    enc: buf(p.enc),
    info: buf(p.info),
  });
  return bytes(await recipient.open(buf(p.ct), buf(p.aad)));
}
