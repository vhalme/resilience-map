import { useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { GALLIUM_EVENTS } from './events.ts';
import { SERIES, SERIES_COLOR, countryName } from './origins.ts';
import { formatMonth, niceMax, type MonthStack } from './stack.ts';
import styles from './Overview.module.css';

interface Props {
  stacks: MonthStack[];
  format: (v: number) => string;
  selected: string | null;
  onSelect: (month: string) => void;
  label: string;
}

const W = 960;
const H = 300;
const M = { l: 64, r: 12, t: 40, b: 30 };
const PLOT_W = W - M.l - M.r;
const PLOT_H = H - M.t - M.b;
const GAP = 2; // surface gap between stacked segments and between bars

/** Rectangle with rounded top corners (the data end), square at the baseline. */
function topRounded(x: number, y: number, w: number, h: number, r: number): string {
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h} V${y + rr} Q${x},${y} ${x + rr},${y} H${x + w - rr} Q${x + w},${y} ${x + w},${y + rr} V${y + h} Z`;
}

export function ImportsChart({ stacks, format, selected, onSelect, label }: Props) {
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const n = stacks.length;
  const band = PLOT_W / Math.max(n, 1);
  const barW = Math.max(1, band - GAP);
  const yMax = niceMax(Math.max(0, ...stacks.map((s) => s.total ?? 0)));
  const y = (v: number) => M.t + PLOT_H - (v / yMax) * PLOT_H;
  const xOf = (i: number) => M.l + i * band + GAP / 2;
  const selectedIndex = stacks.findIndex((s) => s.month === selected);

  function indexAt(e: MouseEvent<SVGSVGElement>): number | null {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const x = ((e.clientX - rect.left) / rect.width) * W - M.l;
    const i = Math.floor(x / band);
    return i >= 0 && i < n ? i : null;
  }

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const current = selectedIndex >= 0 ? selectedIndex : n - 1;
    const next =
      e.key === 'ArrowLeft'
        ? current - 1
        : e.key === 'ArrowRight'
          ? current + 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? n - 1
              : null;
    if (next === null) return;
    e.preventDefault();
    const clamped = Math.max(0, Math.min(n - 1, next));
    onSelect(stacks[clamped]!.month);
  }

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * yMax);
  const shown = hover ?? (selectedIndex >= 0 ? selectedIndex : null);
  const tip = shown !== null ? stacks[shown] : undefined;

  return (
    <div
      className={styles.chartWrap}
      role="group"
      tabIndex={0}
      aria-label={`${label}. Use the left and right arrow keys to choose a month.`}
      onKeyDown={onKey}
    >
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className={styles.chart}
        aria-hidden="true"
        onMouseMove={(e) => setHover(indexAt(e))}
        onMouseLeave={() => setHover(null)}
        onClick={(e) => {
          const i = indexAt(e);
          if (i !== null) onSelect(stacks[i]!.month);
        }}
      >
        <defs>
          <pattern
            id="no-data"
            width="6"
            height="6"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <rect width="6" height="6" fill="#f6f7f9" />
            <rect width="1.5" height="6" fill="#c9d1d9" />
          </pattern>
        </defs>
        {stacks.map((s, i) =>
          s.covered ? null : (
            <rect
              key={`nd-${s.month}`}
              x={xOf(i) - GAP / 2}
              y={M.t}
              width={band}
              height={PLOT_H}
              fill="url(#no-data)"
            />
          ),
        )}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={M.l} x2={W - M.r} y1={y(t)} y2={y(t)} className={styles.grid} />
            <text x={M.l - 8} y={y(t) + 4} textAnchor="end" className={styles.axisText}>
              {format(t)}
            </text>
          </g>
        ))}

        {selectedIndex >= 0 && (
          <rect
            x={xOf(selectedIndex) - GAP / 2}
            y={M.t}
            width={band}
            height={PLOT_H}
            className={styles.selectedColumn}
          />
        )}

        {stacks.map((s, i) => {
          let base = 0;
          const present = SERIES.filter((k) => s.values[k] > 0);
          const topKey = present[present.length - 1];
          return (
            <g key={s.month}>
              {present.map((k) => {
                const v = s.values[k];
                const y0 = y(base);
                const y1 = y(base + v);
                base += v;
                const h = y0 - y1;
                const isTop = k === topKey;
                const drawn = isTop ? h : Math.max(0, h - GAP);
                if (drawn < 0.5) return null;
                return isTop ? (
                  <path
                    key={k}
                    d={topRounded(xOf(i), y1, barW, drawn, barW >= 8 ? 4 : 2)}
                    fill={SERIES_COLOR[k]}
                  />
                ) : (
                  <rect
                    key={k}
                    x={xOf(i)}
                    y={y1 + GAP}
                    width={barW}
                    height={drawn}
                    fill={SERIES_COLOR[k]}
                  />
                );
              })}
            </g>
          );
        })}

        {GALLIUM_EVENTS.map((ev, k) => {
          const i = stacks.findIndex((s) => s.month === ev.month);
          if (i < 0) return null;
          const x = xOf(i) + barW / 2;
          return (
            <g key={ev.month}>
              <line x1={x} x2={x} y1={M.t - 6} y2={M.t + PLOT_H} className={styles.eventLine} />
              <text x={x + 4} y={M.t - 10 - (k % 2) * 14} className={styles.eventText}>
                {ev.label}
              </text>
            </g>
          );
        })}

        {stacks.map((s, i) =>
          s.month.endsWith('-01') ? (
            <text key={s.month} x={xOf(i)} y={H - 10} className={styles.axisText}>
              {s.month.slice(0, 4)}
            </text>
          ) : null,
        )}
        <line
          x1={M.l}
          x2={W - M.r}
          y1={M.t + PLOT_H}
          y2={M.t + PLOT_H}
          className={styles.baseline}
        />
      </svg>

      {tip && (
        <div
          className={styles.tooltip}
          style={{ left: `${((xOf(shown!) + band / 2) / W) * 100}%` }}
          aria-hidden="true"
        >
          <strong>{formatMonth(tip.month)}</strong>
          <span>
            {!tip.covered
              ? 'no data loaded'
              : tip.total === null
                ? 'no imports'
                : `total ${format(tip.total)}`}
          </span>
          {[...SERIES].reverse().map((k) =>
            tip.values[k] > 0 ? (
              <span key={k} className={styles.tipRow}>
                <i style={{ background: SERIES_COLOR[k] }} />
                {countryName(k)} {format(tip.values[k])}
              </span>
            ) : null,
          )}
        </div>
      )}
    </div>
  );
}
