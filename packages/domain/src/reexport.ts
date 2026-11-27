import { isEuMember } from './countries.ts';

/**
 * Re-exports within the EU (SPEC C2, decision 2026-11-27, option B).
 *
 * A member state that supplies the focus country passes on what it imported. The share of
 * its supply traced to the shocked origin = its imports from the origin / its imports from
 * everyone, over the baseline months. One step only: what it re-imported from other
 * members is not traced further back.
 *
 * Where an exporter has no recorded imports at all, the EU-wide share of imports from
 * outside the EU that came from the origin is used instead, marked as a fallback:
 * assuming zero would understate the shock, which is the costlier error (principle 4).
 */

export interface TradeTotal {
  origin: string;
  destination: string;
  kg: number;
}

export interface TracedShare {
  share: number;
  method: 'direct' | 'traced' | 'fallback' | 'none';
}

export function originShares(
  trade: readonly TradeTotal[],
  exporters: readonly string[],
  origin: string,
): Map<string, TracedShare> {
  const into = (dest: string) => trade.filter((t) => t.destination === dest);
  const sum = (ts: readonly TradeTotal[]) => ts.reduce((a, t) => a + t.kg, 0);

  const extraEu = trade.filter((t) => isEuMember(t.destination) && !isEuMember(t.origin));
  const euTotal = sum(extraEu);
  const euShare = euTotal > 0 ? sum(extraEu.filter((t) => t.origin === origin)) / euTotal : 0;

  const out = new Map<string, TracedShare>();
  for (const e of exporters) {
    if (e === origin) {
      out.set(e, { share: 1, method: 'direct' });
    } else if (!isEuMember(e)) {
      // Outside the EU we don't see their imports; the PoC treats them as their own source.
      out.set(e, { share: 0, method: 'none' });
    } else {
      const imports = into(e);
      const total = sum(imports);
      out.set(
        e,
        total > 0
          ? { share: sum(imports.filter((t) => t.origin === origin)) / total, method: 'traced' }
          : { share: euShare, method: 'fallback' },
      );
    }
  }
  return out;
}
