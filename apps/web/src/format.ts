import type { Quantity } from '@resmap/shared';
import { isPointValue } from '@resmap/shared';

const number = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
const date = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' });

/** "15.5 t/month" — the central value. */
export function formatCentral(q: Quantity): string {
  return `${number.format(q.p50)} ${q.unit}`;
}

/** "range 13–18" for a range, empty for a single figure. */
export function formatRange(q: Quantity): string {
  return isPointValue(q) ? '' : `range ${number.format(q.p10)}–${number.format(q.p90)}`;
}

/** Spoken form, so screen readers don't read "13–18" as a subtraction. */
export function describeRange(q: Quantity): string {
  return isPointValue(q)
    ? `${number.format(q.p50)} ${q.unit}`
    : `${number.format(q.p50)} ${q.unit}, likely between ${number.format(q.p10)} and ${number.format(q.p90)}`;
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
