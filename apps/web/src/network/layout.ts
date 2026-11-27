import type { NetworkResponseBody } from '@resmap/shared';

export const NODE_W = 180;
export const NODE_H = 60;
export const COL_GAP = 48;
export const ROW_GAP = 16;
export const PAD = 16;

export interface Placed {
  id: string;
  x: number;
  y: number;
}

/**
 * Pixel positions from the API's columns. Empty columns are skipped (the stage layout
 * leaves gaps where a material has no foreign markets); within a column, nodes with the
 * largest flow come first, so the main supply sits at the top.
 */
export function place(body: NetworkResponseBody): {
  nodes: Map<string, Placed>;
  width: number;
  height: number;
} {
  const flow = new Map<string, number>();
  for (const e of body.edges) {
    flow.set(e.from, (flow.get(e.from) ?? 0) + e.volume.p50);
    flow.set(e.to, (flow.get(e.to) ?? 0) + e.volume.p50);
  }
  const used = [...new Set(body.nodes.map((n) => n.column))].sort((a, b) => a - b);
  const xIndex = new Map(used.map((c, i) => [c, i]));
  const byColumn = new Map<number, typeof body.nodes>();
  for (const n of body.nodes) byColumn.set(n.column, [...(byColumn.get(n.column) ?? []), n]);

  const nodes = new Map<string, Placed>();
  let rows = 0;
  for (const [column, list] of byColumn) {
    list.sort(
      (a, b) => (flow.get(b.id) ?? 0) - (flow.get(a.id) ?? 0) || a.name.localeCompare(b.name),
    );
    rows = Math.max(rows, list.length);
    list.forEach((n, i) => {
      nodes.set(n.id, {
        id: n.id,
        x: PAD + xIndex.get(column)! * (NODE_W + COL_GAP),
        y: PAD + i * (NODE_H + ROW_GAP),
      });
    });
  }
  return {
    nodes,
    width: PAD * 2 + used.length * NODE_W + Math.max(0, used.length - 1) * COL_GAP,
    height: PAD * 2 + rows * NODE_H + Math.max(0, rows - 1) * ROW_GAP,
  };
}

/** Stroke width for a flow: square root, so small flows stay visible next to big ones. */
export function strokeWidth(value: number, max: number): number {
  if (max <= 0 || value <= 0) return 1;
  return 1.5 + 10 * Math.sqrt(value / max);
}
