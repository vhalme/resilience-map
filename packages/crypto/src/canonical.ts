/**
 * Canonical JSON for signing (PROTOCOL.md 2): RFC 8785 (JCS) restricted to objects, arrays
 * and strings. With no numbers, booleans or null, JCS reduces to: keys sorted by UTF-16
 * code units, no whitespace, strings escaped as JSON.stringify does. That subset is small
 * enough for the Kotlin aggregator to reproduce exactly.
 */
export type Canon = string | Canon[] | { [key: string]: Canon };

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

export function canonical(value: unknown): string {
  if (typeof value === 'string') {
    // UTF-8 cannot encode a lone surrogate; JS and Kotlin would disagree on the bytes.
    if (LONE_SURROGATE.test(value)) throw new Error('string with a lone surrogate');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (
    value !== null &&
    typeof value === 'object' &&
    Object.getPrototypeOf(value) === Object.prototype
  ) {
    const keys = Object.keys(value).sort(); // default sort compares UTF-16 code units
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  throw new Error(`not allowed in a signed object: ${value === null ? 'null' : typeof value}`);
}
