import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { b64url } from '@resmap/crypto';
import { describe, expect, it } from 'vitest';
import { KeyStore, type SecretBox } from '../src/main/keys.ts';

// ADR 0022 decision 3: the key is made here and stored only encrypted by the keychain.

/** Stands in for safeStorage: reversible, and visibly not the plaintext */
const box = (available = true): SecretBox => ({
  isEncryptionAvailable: () => available,
  encryptString: (s) => Buffer.from(`enc:${Buffer.from(s).toString('hex')}`),
  decryptString: (b) => {
    const t = b.toString();
    if (!t.startsWith('enc:')) throw new Error('not ours');
    return Buffer.from(t.slice(4), 'hex').toString();
  },
});
const dir = () => mkdtemp(join(tmpdir(), 'owner-keys-'));

describe('KeyStore', () => {
  it('creates a key on first use and gives the same one back', async () => {
    const d = await dir();
    const first = await new KeyStore(d, box()).load('company:demo-radar-systems');
    const again = await new KeyStore(d, box()).load('company:demo-radar-systems');
    expect(again.key.kid).toBe(first.key.kid);
    expect(again.certificate).toBeNull();
  });

  it('never writes the key in the clear', async () => {
    const d = await dir();
    const { key } = await new KeyStore(d, box()).load('company:demo-radar-systems');
    const [file] = await readdir(d);
    const text = await readFile(join(d, file!), 'utf8');
    const seed = Buffer.from(key.secret).toString('base64url');
    expect(text).not.toContain(seed);
    expect(text).not.toContain(b64url(key.secret));
    expect(JSON.parse(text)).toMatchObject({ public: b64url(key.public), kid: key.kid });
  });

  it('refuses to create a key when the keychain is unavailable', async () => {
    await expect(new KeyStore(await dir(), box(false)).load('company:x')).rejects.toThrow(
      /keychain is not available/,
    );
  });

  it('keeps one key per organisation', async () => {
    const s = new KeyStore(await dir(), box());
    const a = await s.load('company:a');
    const b = await s.load('company:b');
    expect(a.key.kid).not.toBe(b.key.kid);
  });

  it('notices a record whose key does not match it', async () => {
    const d = await dir();
    await new KeyStore(d, box()).load('company:x');
    const [file] = await readdir(d);
    const f = JSON.parse(await readFile(join(d, file!), 'utf8')) as Record<string, unknown>;
    await writeFile(join(d, file!), JSON.stringify({ ...f, kid: 'someone-else' }));
    await expect(new KeyStore(d, box()).load('company:x')).rejects.toThrow(/does not match/);
  });
});
