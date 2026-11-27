/** EU member states (ISO 3166-1 alpha-2; Greece as GR, not Eurostat's EL). */
export const EU27 = [
  'AT',
  'BE',
  'BG',
  'CY',
  'CZ',
  'DE',
  'DK',
  'EE',
  'ES',
  'FI',
  'FR',
  'GR',
  'HR',
  'HU',
  'IE',
  'IT',
  'LT',
  'LU',
  'LV',
  'MT',
  'NL',
  'PL',
  'PT',
  'RO',
  'SE',
  'SI',
  'SK',
] as const;

const EU = new Set<string>(EU27);

export function isEuMember(country: string): boolean {
  return EU.has(country);
}
