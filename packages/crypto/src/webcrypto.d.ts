/**
 * @hpke/core's types name the WebCrypto `CryptoKeyPair` as a global, as browsers have it.
 * Node's types keep it under `node:crypto`; declare the global so the types resolve.
 */
import type { webcrypto } from 'node:crypto';

declare global {
  type CryptoKeyPair = webcrypto.CryptoKeyPair;
}
