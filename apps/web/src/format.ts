import type { Quantity } from '@resmap/shared';
import { isPointValue } from '@resmap/shared';

const number = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
const date = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' });

/** A value in its unit: shares as percentages ("40%"), others with the unit */
function bare(q: Quantity, v: number): string {
  return q.unit === 'share' ? `${number.format(v * 100)}%` : number.format(v);
}
const withUnit = (q: Quantity, v: number) =>
  q.unit === 'share' ? bare(q, v) : `${bare(q, v)} ${q.unit}`;

/** "15.5 t/month" — the central value; a share reads "40%". */
export function formatCentral(q: Quantity): string {
  return withUnit(q, q.p50);
}

/** "range 13–18" for a range, empty for a single figure. */
export function formatRange(q: Quantity): string {
  return isPointValue(q) ? '' : `range ${bare(q, q.p10)}–${bare(q, q.p90)}`;
}

/** Spoken form, so screen readers don't read "13–18" as a subtraction. */
export function describeRange(q: Quantity): string {
  return isPointValue(q)
    ? withUnit(q, q.p50)
    : `${withUnit(q, q.p50)}, likely between ${bare(q, q.p10)} and ${bare(q, q.p90)}`;
}

export function formatConfidence(q: Quantity): string {
  return `confidence ${q.confidence.toFixed(2)}`;
}

export function formatPeriod(q: Quantity): string {
  const { start, end, fromSource } = q.period;
  const text =
    start === end
      ? date.format(new Date(start))
      : `${date.format(new Date(start))} – ${date.format(new Date(end))}`;
  return fromSource ? text : `${text} (assumed from the date received)`;
}

export function formatReceived(q: Quantity): string {
  return date.format(new Date(q.receivedAt));
}
