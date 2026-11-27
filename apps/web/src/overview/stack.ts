import type { ImportsSeriesResponseBody } from '@resmap/shared';
import { SERIES, seriesOf, type SeriesKey } from './origins.ts';

export interface MonthStack {
  month: string;
  /** false: no data loaded for this month (not the same as zero imports) */
  covered: boolean;
  total: number | null;
  values: Record<SeriesKey, number>;
}

/** Central values per series and month; months without imports have total null. */
export function toStacks(body: ImportsSeriesResponseBody): MonthStack[] {
  return body.months.map((m) => {
    const values = Object.fromEntries(SERIES.map((s) => [s, 0])) as Record<SeriesKey, number>;
    for (const o of m.byOrigin) values[seriesOf(o.origin)] += o.value.p50;
    return { month: m.month, covered: m.covered, total: m.total?.p50 ?? null, values };
  });
}

/** Drops months after the last loaded one (the latest published month). */
export function trimTrailingEmpty(stacks: MonthStack[]): MonthStack[] {
  let end = stacks.length;
  while (end > 0 && !stacks[end - 1]!.covered) end--;
  return stacks.slice(0, end);
}

/** A round axis maximum: 1, 2, 2.5 or 5 times a power of ten, at least the data max. */
export function niceMax(max: number): number {
  if (max <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(max));
  for (const step of [1, 2, 2.5, 5, 10]) if (step * power >= max) return step * power;
  return 10 * power;
}

const monthName = new Intl.DateTimeFormat('en', {
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

export function formatMonth(month: string): string {
  return monthName.format(new Date(`${month}-01T00:00:00Z`));
}
