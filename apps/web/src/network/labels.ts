import type { NodeSummaryBody } from '@resmap/shared';
import { countryName } from '../overview/origins.ts';

const MATERIAL: Record<string, string> = {
  gallium: 'gallium',
  gaas_wafer: 'GaAs wafers',
  rf_amplifier: 'RF amplifiers',
};

export function materialName(id: string | null): string {
  return id ? (MATERIAL[id] ?? id) : '';
}

export function nodeLabel(
  n: Pick<NodeSummaryBody, 'kind' | 'country' | 'material' | 'name'>,
): string {
  return n.kind === 'market' ? `${countryName(n.country)} · ${materialName(n.material)}` : n.name;
}
