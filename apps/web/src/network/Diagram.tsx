import type { NetworkResponseBody } from '@resmap/shared';
import { NODE_H, NODE_W, place, strokeWidth } from './layout.ts';
import { nodeLabel } from './labels.ts';
import styles from './Network.module.css';

interface Props {
  body: NetworkResponseBody;
  selected: string | null;
  onSelect: (id: string) => void;
  format: (v: number) => string;
}

export function Diagram({ body, selected, onSelect, format }: Props) {
  const { nodes, width, height } = place(body);
  const max = Math.max(0, ...body.edges.map((e) => e.volume.p50));
  const balance = new Map(body.balances.map((b) => [b.market, b]));

  return (
    <div className={styles.scroller}>
      <div
        className={styles.canvas}
        style={{ width, height }}
        role="group"
        aria-label="Supply network. Each node is a button; the panel lists its flows."
      >
        <svg width={width} height={height} aria-hidden="true" className={styles.links}>
          <defs>
            <pattern
              id="syn-hatch"
              width="6"
              height="6"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <rect width="6" height="6" fill="#ffffff" />
              <rect width="2" height="6" fill="#e7e2f3" />
            </pattern>
          </defs>
          {body.edges.map((e) => {
            const a = nodes.get(e.from);
            const b = nodes.get(e.to);
            if (!a || !b) return null;
            const forward = b.x >= a.x;
            const x1 = forward ? a.x + NODE_W : a.x;
            const x2 = forward ? b.x : b.x + NODE_W;
            const y1 = a.y + NODE_H / 2;
            const y2 = b.y + NODE_H / 2;
            const mid = (x1 + x2) / 2;
            const isSelected = selected === e.id;
            return (
              <path
                key={e.id}
                d={`M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`}
                fill="none"
                strokeWidth={strokeWidth(e.volume.p50, max)}
                strokeDasharray={e.volume.p50 === 0 ? '4 4' : undefined}
                className={`${e.synthetic ? styles.linkSynthetic : styles.linkReal} ${isSelected ? styles.linkSelected : ''}`}
              />
            );
          })}
        </svg>
        {body.nodes.map((n) => {
          const p = nodes.get(n.id)!;
          const b = balance.get(n.id);
          const classes = [
            styles.node,
            n.kind === 'market' ? styles.market : styles.site,
            n.synthetic ? styles.synthetic : '',
            selected === n.id ? styles.nodeSelected : '',
          ].join(' ');
          return (
            <button
              key={n.id}
              type="button"
              className={classes}
              style={{ left: p.x, top: p.y, width: NODE_W, height: NODE_H }}
              aria-pressed={selected === n.id}
              onClick={() => onSelect(n.id)}
            >
              <span className={styles.nodeName}>{nodeLabel(n)}</span>
              <span className={styles.nodeMeta}>
                {n.synthetic ? 'Synthetic site' : n.kind === 'market' ? 'Market' : 'Site'}
                {b
                  ? ` · ${b.residual.p50 >= 0 ? '+' : '−'}${format(Math.abs(b.residual.p50))} ${b.residual.p50 >= 0 ? 'unplaced' : 'stock'}`
                  : ''}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
