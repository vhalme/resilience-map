import type { Party } from '@resmap/crypto';

/** Which party this process is (AGGREGATOR_PARTY), and a reader for required variables. */
export function partyFromEnv(env: NodeJS.ProcessEnv): {
  party: Party;
  need: (name: string) => string;
} {
  const party = env.AGGREGATOR_PARTY;
  if (party !== 'A' && party !== 'B') throw new Error('AGGREGATOR_PARTY must be A or B');
  const need = (name: string) => {
    const v = env[name];
    if (!v) throw new Error(`${name} is not set`);
    return v;
  };
  return { party, need };
}
