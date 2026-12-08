import type { ScenarioResponseBody } from '@resmap/shared';

/** View helpers for a scenario result: pure, so they can be unit-tested. */

export type Scenario = ScenarioResponseBody;
export type SiteResult = Scenario['sites'][number];

/** Material order along the steps, from the markets' material and the sites' markets. */
export function materialOrder(s: Scenario): string[] {
  const order = ['gallium', 'gaas_wafer', 'rf_amplifier'];
  const present = new Set(s.markets.map((m) => m.material));
  return [
    ...order.filter((m) => present.has(m)),
    ...[...present].filter((m) => !order.includes(m)),
  ];
}

export function marketOf(s: Scenario, material: string) {
  return s.markets.find((m) => m.material === material);
}

/** Sites drawing from a material's market, largest demand first, unattributed last. */
export function usersOf(s: Scenario, material: string): SiteResult[] {
  const market = marketOf(s, material);
  return s.sites
    .filter((x) => x.market === market?.id)
    .sort((a, b) => (a.kind === b.kind ? b.demand.p50 - a.demand.p50 : a.kind === 'site' ? -1 : 1));
}

export interface SurvivalRow {
  site: SiteResult;
  /** weeks of full supply before the first shortfall (horizon if never) */
  survive: number;
  /** weeks short before recovering (to the horizon if not recovered) */
  gap: number;
  recovered: boolean;
}

/** Survive / gap / recover segments for the Time to Survive and Recover chart. */
export function survival(site: SiteResult, horizon: number): SurvivalRow {
  const tts = site.timeToSurvive?.p50 ?? horizon;
  const ttr = site.timeToRecover?.p50 ?? horizon;
  const recovered = site.timeToRecover !== null && ttr < horizon;
  return {
    site,
    survive: tts,
    gap: site.timeToSurvive ? (recovered ? ttr : horizon) - tts : 0,
    recovered,
  };
}

const kg = new Intl.NumberFormat('en', { maximumFractionDigits: 0 });
export const formatKgWeek = (v: number) => `${kg.format(v)} kg/wk`;

export const MATERIAL_NAME: Record<string, string> = {
  gallium: 'Gallium',
  gaas_wafer: 'GaAs wafers',
  rf_amplifier: 'RF amplifiers',
};

const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const weeksText = (w: number) =>
  `${new Intl.NumberFormat('en', { maximumFractionDigits: 1 }).format(w)} ${w === 1 ? 'week' : 'weeks'}`;

/**
 * Where a site's stock at week 0 comes from (SPEC C2a), in words: a company's consented
 * reading with its date, age, consent and source, or the weeks-of-cover assumption and why
 * a reading was not used. null for runs saved before scenario-engine@2.
 */
export function stockBasis(
  site: SiteResult,
): { kind: 'reported' | 'assumed'; label: string; detail: string } | null {
  const st = site.initialStock;
  if (!st) return null;
  const q = st.stock;
  const range = `${kg.format(q.p10)}–${kg.format(q.p90)}`;
  if (st.kind === 'reported' && st.reading) {
    const r = st.reading;
    return {
      kind: 'reported',
      label: 'Reported stock',
      detail:
        `${kg.format(q.p50)} kg (${range}), counted ${day.format(new Date(r.asOf))}, ` +
        `${weeksText(r.ageWeeks)} before the run · consent ${r.consentRef ?? 'none recorded'} · ${q.source.name}`,
    };
  }
  const cover = site.demand.p50 > 0 ? q.p50 / site.demand.p50 : 0;
  return {
    kind: 'assumed',
    label: 'Assumed stock',
    detail:
      `${kg.format(q.p50)} kg (${range}), ${weeksText(Math.round(cover * 10) / 10)} of cover` +
      (st.note ? ` · ${st.note}` : ''),
  };
}

/** Names of the sites whose stock in this run is a company's reported count (SPEC C2a) */
export const reportedSites = (s: Scenario): string[] =>
  s.sites.filter((x) => x.initialStock?.kind === 'reported').map((x) => x.name);

/**
 * Time to Survive and Recover in words. Time to Survive's p50 is the central run; when only
 * the low-stock run runs short, its p50 is the horizon, and saying "short from week 52"
 * would read as a shortfall the central run never has.
 */
export function survivalText(site: SiteResult, horizon: number, stockKind?: string): string {
  const tts = site.timeToSurvive;
  const on = stockKind ? `; on ${stockKind} stock` : '';
  if (!tts) return `No shortfall within ${horizon} weeks${on}`;
  if (tts.p50 >= horizon)
    return `No shortfall within ${horizon} weeks in the central run; with less stock, short from week ${tts.p10}${on}`;
  const range = tts.p10 !== tts.p90 ? ` (range ${tts.p10}–${tts.p90})` : '';
  const r = survival(site, horizon);
  const after = r.recovered
    ? `recovers in week ${site.timeToRecover!.p50}`
    : `not recovered within ${horizon} weeks`;
  return `Short from week ${tts.p50}${range}; ${after}${on}`;
}
