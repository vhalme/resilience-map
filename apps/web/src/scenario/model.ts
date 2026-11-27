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
