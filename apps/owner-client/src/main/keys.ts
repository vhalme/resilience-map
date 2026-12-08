import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  b64url,
  fromB64url,
  signingKeyFromSeed,
  type Certificate,
  type SigningKey,
} from '@resmap/crypto';

/**
 * The organisation's signing key (ADR 0022 decision 3). Generated on this machine, stored
 * only encrypted by the OS keychain (Electron's safeStorage: Keychain on macOS, the Secret
 * Service on Linux), and never sent anywhere: B certifies its public half.
 *
 * `SecretBox` is safeStorage's shape, so tests can pass a stand-in.
 */
export interface SecretBox {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

interface KeyFile {
  v: '1';
  organisation: string;
  /** the Ed25519 seed, encrypted by the OS keychain */
  encrypted_seed: string;
  public: string;
  kid: string;
  certificate: Certificate | null;
}

export interface OrganisationKey {
  key: SigningKey;
  certificate: Certificate | null;
}

export class KeyStore {
  private readonly dir: string;
  private readonly box: SecretBox;

  constructor(dir: string, box: SecretBox) {
    this.dir = dir;
    this.box = box;
  }

  private file(organisation: string): string {
    // One key per organisation that signs in on this machine
    return join(this.dir, `key-${organisation.replace(/[^a-z0-9._-]/gi, '_')}.json`);
  }

  /** The organisation's key, created on first use. Refuses to store a key unencrypted. */
  async load(organisation: string): Promise<OrganisationKey> {
    if (!this.box.isEncryptionAvailable())
      throw new Error('the system keychain is not available: the key cannot be stored safely');
    const existing = await readFile(this.file(organisation), 'utf8').catch(() => null);
    if (existing) {
      const f = JSON.parse(existing) as KeyFile;
      const seed = fromB64url(this.box.decryptString(Buffer.from(f.encrypted_seed, 'base64')));
      const key = signingKeyFromSeed(seed);
      if (key.kid !== f.kid) throw new Error('stored key does not match its record');
      return { key, certificate: f.certificate };
    }
    const seed = new Uint8Array(randomBytes(32));
    const key = signingKeyFromSeed(seed);
    await this.write(organisation, key, seed, null);
    return { key, certificate: null };
  }

  async saveCertificate(organisation: string, certificate: Certificate): Promise<void> {
    const f = JSON.parse(await readFile(this.file(organisation), 'utf8')) as KeyFile;
    await this.writeFile(organisation, { ...f, certificate });
  }

  private async write(
    organisation: string,
    key: SigningKey,
    seed: Uint8Array,
    certificate: Certificate | null,
  ): Promise<void> {
    await this.writeFile(organisation, {
      v: '1',
      organisation,
      encrypted_seed: this.box.encryptString(b64url(seed)).toString('base64'),
      public: b64url(key.public),
      kid: key.kid,
      certificate,
    });
  }

  /** Written to a temporary file first, so a crash never leaves half a key file */
  private async writeFile(organisation: string, f: KeyFile): Promise<void> {
    const path = this.file(organisation);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(`${path}.tmp`, JSON.stringify(f, null, 2), { mode: 0o600 });
    await rename(`${path}.tmp`, path);
  }
}
