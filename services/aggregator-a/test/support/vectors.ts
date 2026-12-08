import { readFileSync } from 'node:fs';
import type {
  AggregatorList,
  Invitation,
  Party,
  Request,
  RejectCode,
  RequestCode,
  Result,
  Submission,
} from '@resmap/crypto';
import { configFromEnv, type AggregatorConfig } from '../../src/config.ts';

/** protocol/test-vectors/v1.json: the file both aggregators must pass (PROTOCOL.md 8). */
export const tv = JSON.parse(
  readFileSync(new URL('../../../../protocol/test-vectors/v1.json', import.meta.url), 'utf8'),
) as {
  keys: {
    government: { seed: string; public: string; kid: string };
    aggregators: Record<
      Party,
      {
        hpke_private: string;
        hpke_public: string;
        sign_seed: string;
        sign_public: string;
        peer_private: string;
      }
    >;
  };
  aggregator_list: AggregatorList;
  request: Request;
  invitation: Invitation;
  request_cases: {
    name: string;
    request: Request;
    invitation: Invitation;
    expected: { owner: 'ok' | RequestCode; aggregator: 'ok' | RequestCode };
  }[];
  submissions: {
    label: string;
    owner_id: string;
    value: string;
    scaled: string;
    A: Submission;
    B: Submission;
    received_at: string;
  }[];
  expected: {
    shares: Record<Party, { label: string; share: string }[]>;
    results: Record<Party, Result>;
  };
  negative: {
    name: string;
    party: Party;
    received_at: string;
    submission: Submission;
    expected: RejectCode;
  }[];
};

/** The vectors' A computes its result at this time (`computed_at` of the expected result). */
export const CLOSE_AT = new Date(tv.expected.results.A.computed_at);

export const vectorEnv = (party: Party = 'A'): NodeJS.ProcessEnv => ({
  AGGREGATOR_LIST: JSON.stringify(tv.aggregator_list),
  GOVERNMENT_PUBLIC_KEYS: JSON.stringify({
    'vector-tenant': {
      organisation: 'Demo economy ministry (synthetic)',
      pub: tv.keys.government.public,
    },
  }),
  [`AGGREGATOR_${party}_HPKE_PRIVATE`]: tv.keys.aggregators[party].hpke_private,
  [`AGGREGATOR_${party}_SIGN_SEED`]: tv.keys.aggregators[party].sign_seed,
  [`AGGREGATOR_${party}_PEER_PRIVATE`]: tv.keys.aggregators[party].peer_private,
});

export const vectorConfig = (): AggregatorConfig => configFromEnv(vectorEnv('A'), 'A');
