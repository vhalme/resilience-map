import { z } from 'zod';
import { KIND_KEY } from './quantity.ts';

/**
 * Architecture check: every number in an API contract must be a Quantity (or an explicit
 * `plainNumber`). Returns the JSON paths of numbers that are neither.
 *
 * Works on the JSON Schema form of a zod schema, so it sees exactly what clients see.
 */
export function findBareNumbers(schema: z.ZodType): string[] {
  const json = z.toJSONSchema(schema, { unrepresentable: 'any', io: 'output' });
  const found: string[] = [];
  walk(json, '$', found);
  return found;
}

type JsonNode = Record<string, unknown>;

function walk(node: unknown, path: string, found: string[]): void {
  if (node === null || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    node.forEach((child, i) => walk(child, `${path}[${i}]`, found));
    return;
  }
  const n = node as JsonNode;
  const kind = n[KIND_KEY];
  if (kind === 'quantity' || kind === 'plain') return;

  const type = n.type;
  const types = Array.isArray(type) ? type : [type];
  if (types.includes('number') || types.includes('integer')) found.push(path);

  if (n.properties && typeof n.properties === 'object') {
    for (const [key, child] of Object.entries(n.properties as JsonNode)) {
      walk(child, `${path}.${key}`, found);
    }
  }
  if (n.items) walk(n.items, `${path}[]`, found);
  if (n.additionalProperties && typeof n.additionalProperties === 'object') {
    walk(n.additionalProperties, `${path}.*`, found);
  }
  for (const key of ['anyOf', 'oneOf', 'allOf', 'prefixItems'] as const) {
    if (Array.isArray(n[key])) walk(n[key], `${path}<${key}>`, found);
  }
  if (n.$defs && typeof n.$defs === 'object') {
    for (const [key, child] of Object.entries(n.$defs as JsonNode)) {
      walk(child, `$defs.${key}`, found);
    }
  }
}
