import { niceMax } from '../overview/stack.ts';
import { MATERIAL_NAME, formatKgWeek, type Scenario } from './model.ts';
import styles from './Scenario.module.css';

const W = 640;
const H = 220;
const M = { l: 64, r: 12, t: 12, b: 28 };

/**
 * Gap curve for one step: the shortfall per week with its band (low/high stock runs), and
 * the same gap without substitutes, dashed (SPEC 5, scenario view 3).
 */
export function GapChart({
  scenario,
  week,
  material,
}: {
  scenario: Scenario;
  week: number;
  material: string;
}) {
  const gap = scenario.gaps.find((g) => g.material === material);
  if (!gap) return null;
  const n = gap.weeks.length;
  const max = niceMax(
    Math.max(1, ...gap.weeks.map((w) => w.short.p90), ...gap.weeksWithout.map((w) => w.short.p50)),
  );
  const x = (w: number) => M.l + (w / Math.max(1, n - 1)) * (W - M.l - M.r);
  const y = (v: number) => M.t + (1 - v / max) * (H - M.t - M.b);
  const line = (vals: number[]) =>
    vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const band =
    `M${gap.weeks.map((w, i) => `${x(i).toFixed(1)},${y(w.short.p90).toFixed(1)}`).join(' L')}` +
    ` L${[...gap.weeks]
      .reverse()
      .map((w) => `${x(w.week).toFixed(1)},${y(w.short.p10).toFixed(1)}`)
      .join(' L')} Z`;
  const current = gap.weeks[week]!.short;
  const ticks = [0, 0.5, 1].map((f) => f * max);
  const label = `Shortfall of ${MATERIAL_NAME[material] ?? material} per week; in week ${week}: ${formatKgWeek(current.p50)}`;

  return (
    <figure className={styles.gapFigure}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={label}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={M.l} x2={W - M.r} y1={y(t)} y2={y(t)} stroke="#e6eaee" />
            <text x={M.l - 6} y={y(t) + 4} textAnchor="end" className={styles.axisText}>
              {formatKgWeek(t)}
            </text>
          </g>
        ))}
        <path d={band} fill="#a84a06" fillOpacity={0.16} />
        {scenario.assumptions.substitutes && (
          <path
            d={line(gap.weeksWithout.map((w) => w.short.p50))}
            fill="none"
            stroke="#5b6b7b"
            strokeWidth={1.5}
            strokeDasharray="5 4"
          />
        )}
        <path
          d={line(gap.weeks.map((w) => w.short.p50))}
          fill="none"
          stroke="#a84a06"
          strokeWidth={2.5}
        />
        <line
          x1={x(week)}
          x2={x(week)}
          y1={M.t}
          y2={H - M.b}
          stroke="#14212e"
          strokeOpacity={0.6}
        />
        {[0, Math.round((n - 1) / 2), n - 1].map((w) => (
          <text
            key={w}
            x={x(w)}
            y={H - 8}
            textAnchor={w === 0 ? 'start' : w === n - 1 ? 'end' : 'middle'}
            className={styles.axisText}
          >
            {w === 0 ? 'now' : `wk ${w}`}
          </text>
        ))}
      </svg>
      <figcaption className={styles.caption}>
        <span>
          <i className={styles.lgLine} aria-hidden="true" /> Shortfall (central run)
        </span>
        <span>
          <i className={styles.lgBand} aria-hidden="true" /> Range: low and high stock runs (bounds,
          not P10–P90)
        </span>
        {scenario.assumptions.substitutes && (
          <span>
            <i className={styles.lgDashed} aria-hidden="true" /> Without substitutes
          </span>
        )}
      </figcaption>
    </figure>
  );
}
