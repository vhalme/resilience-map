/**
 * Chart identity for origins. Colour follows the country, never its rank: five named
 * origins hold fixed categorical slots 1-5 (an order validated for colour-vision safety
 * on adjacent stacked segments), everything else folds into "Other". Missing origins stack
 * as zero, so no slot is ever skipped (skipping slots fails the adjacency check).
 */

export const NAMED_ORIGINS = ['CN', 'CA', 'RU', 'TW', 'JP'] as const;
export type NamedOrigin = (typeof NAMED_ORIGINS)[number];
export const OTHER = 'OTHER';
export type SeriesKey = NamedOrigin | typeof OTHER;
export const SERIES: readonly SeriesKey[] = [...NAMED_ORIGINS, OTHER];

export const SERIES_COLOR: Record<SeriesKey, string> = {
  CN: '#257de0',
  CA: '#f47230',
  RU: '#00b894',
  TW: '#f2a600',
  JP: '#ee7fac',
  OTHER: '#a3acb5',
};

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });

export function countryName(code: string): string {
  if (code === OTHER) return 'Other origins';
  if (code === 'EU') return 'European Union';
  try {
    return regionNames.of(code) ?? code;
  } catch {
    return code;
  }
}

export function seriesOf(origin: string): SeriesKey {
  return (NAMED_ORIGINS as readonly string[]).includes(origin) ? (origin as NamedOrigin) : OTHER;
}
