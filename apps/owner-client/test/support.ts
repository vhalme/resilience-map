import { mkdtemp } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  certify,
  fromB64url,
  signingKeyFromSeed,
  type AggregatorList,
  type Invitation,
  type Party,
  type Request,
  type RequestCode,
} from '@resmap/crypto';
import { configFrom } from '../src/main/config.ts';
import { KeyStore, type SecretBox } from '../src/main/keys.ts';

/** protocol/test-vectors/v1.json: the same file the aggregators pass */
export const tv = JSON.parse(
  readFileSync(new URL('../../../protocol/test-vectors/v1.json', import.meta.url), 'utf8'),
) as {
  aggregator_list: AggregatorList;
  request: Request;
  invitation: Invitation;
  keys: {
    government: { public: string; kid: string };
    certification: { seed: string };
    aggregators: Record<Party, { hpke_private: string; sign_seed: string }>;
  };
  request_cases: {
    name: string;
    request: Request;
    expected: { owner: 'ok' | RequestCode };
  }[];
};

export const config = configFrom({
  apiUrl: 'http://api.test',
  issuer: 'http://idp.test/realms/resmap',
  aggregatorUrls: { A: 'http://a.test', B: 'http://b.test' },
  aggregatorList: tv.aggregator_list,
  governmentKeys: {
    t: { organisation: 'Demo economy ministry (synthetic)', pub: tv.keys.government.public },
  },
});

export const box: SecretBox = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(`enc:${Buffer.from(s).toString('hex')}`),
  decryptString: (b) => Buffer.from(b.toString().slice(4), 'hex').toString(),
};

/** A key store whose organisation is enrolled with the vectors' certification key */
export async function enrolledKeys(organisation: string): Promise<KeyStore> {
  const keys = new KeyStore(await mkdtemp(join(tmpdir(), 'owner-test-')), box);
  const { key } = await keys.load(organisation);
  const certificate = certify(
    {
      owner_id: organisation,
      owner_pub: key.public,
      owner_kid: key.kid,
      valid_from: '2026-12-01T00:00:00.000Z',
      valid_until: '2027-12-01T00:00:00.000Z',
    },
    signingKeyFromSeed(fromB64url(tv.keys.certification.seed)),
  );
  await keys.saveCertificate(organisation, certificate);
  return keys;
}
