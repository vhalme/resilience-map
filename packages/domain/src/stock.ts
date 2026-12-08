/**
 * A site's stock at the start of a run (SPEC C2a, rule `stock/site` v1, ADR 0021 decision 7).
 *
 * A reading is the stock on its own date; a run needs it on the run's date T.
 * - Which reading: the latest by date among those received by T (vintages).
 * - Central value: the reading, carried forward unchanged. Rolling it forward with our own
 *   estimate of inflows and use would add our model's error to the company's figure; in the
 *   baseline a site receives what it uses, so this is the same steady-state assumption.
 * - Range: deviations from steady state build up like a random walk, so the half-width
 *   grows with the square root of the age a in weeks: 5% + 7% x sqrt(a).
 * - Cut-off: older than 13 weeks the range is as wide as the assumption's own (+-30%), so
 *   the reading adds nothing and the site falls back to its assumed weeks of cover.
 * - Confidence: the reporter's trust, unchanged by age. The figure was right when reported;
 *   precision (the range) and likelihood (confidence) are kept apart (ADR 0009).
 *
 * All four numbers are versioned guesses until calibration compares readings with later
 * readings of the same site (SPEC 7).
 */
export const STOCK_RULE = {
  version: 'stock/site@1',
  freshHalfWidth: 0.05,
  perSqrtWeek: 0.07,
  maxAgeWeeks: 13,
} as const;

const WEEK_MS = 7 * 86_400_000;

export interface StockReading {
  /** observation id */
  id: string;
  /** site node id */
  siteId: string;
  kg: number;
  /** the day the stock was counted, YYYY-MM-DD */
  asOf: string;
  receivedAt: Date;
  trust: number;
}

export type SiteStock =
  | {
      kind: 'reported';
      reading: StockReading;
      ageWeeks: number;
      halfWidth: number;
      kg: number;
      low: number;
      high: number;
    }
  | { kind: 'assumed'; reason: 'no_reading' }
  | { kind: 'assumed'; reason: 'too_old'; reading: StockReading; ageWeeks: number };

/** Half-width of a reading's range at an age in weeks */
export const stockHalfWidth = (ageWeeks: number): number =>
  STOCK_RULE.freshHalfWidth + STOCK_RULE.perSqrtWeek * Math.sqrt(Math.max(0, ageWeeks));

/** The stock a site starts a run at T with, from its readings (any site's are ignored). */
export function siteStock(siteId: string, readings: readonly StockReading[], t: Date): SiteStock {
  const known = readings.filter(
    (r) =>
      r.siteId === siteId &&
      r.receivedAt.getTime() <= t.getTime() &&
      Date.parse(`${r.asOf}T00:00:00Z`) <= t.getTime(),
  );
  if (known.length === 0) return { kind: 'assumed', reason: 'no_reading' };
  const latest = known.reduce((a, b) =>
    b.asOf > a.asOf || (b.asOf === a.asOf && b.receivedAt > a.receivedAt) ? b : a,
  );
  const ageWeeks = (t.getTime() - Date.parse(`${latest.asOf}T00:00:00Z`)) / WEEK_MS;
  if (ageWeeks > STOCK_RULE.maxAgeWeeks)
    return { kind: 'assumed', reason: 'too_old', reading: latest, ageWeeks };
  const halfWidth = stockHalfWidth(ageWeeks);
  return {
    kind: 'reported',
    reading: latest,
    ageWeeks,
    halfWidth,
    kg: latest.kg,
    low: latest.kg * (1 - halfWidth),
    high: latest.kg * (1 + halfWidth),
  };
}
