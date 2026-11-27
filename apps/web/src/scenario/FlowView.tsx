import { countryName } from '../overview/origins.ts';
import {
  MATERIAL_NAME,
  formatKgWeek,
  marketOf,
  materialOrder,
  usersOf,
  type Scenario,
} from './model.ts';
import styles from './Scenario.module.css';

interface Props {
  scenario: Scenario;
  week: number;
}

/**
 * Flow by step at one week: who supplies each market and how much each user receives.
 * Drawn as accessible lists of bars (not a Sankey: every value stays readable text);
 * bar length is the share of the largest demand in its step.
 */
export function FlowView({ scenario, week }: Props) {
  const steps = materialOrder(scenario);
  const shocked = scenario.inflows.filter((f) => f.shocked);
  return (
    <div className={styles.flow}>
      {steps.map((material, i) => {
        const market = marketOf(scenario, material)!;
        const mw = market.weeks[week]!;
        const users = usersOf(scenario, material);
        const scale = Math.max(1, ...users.map((u) => u.demand.p50), mw.demand.p50 / 2);
        const sources =
          i === 0
            ? scenario.inflows
                .filter((f) => f.market === market.id)
                .sort((a, b) => b.weekly.p50 - a.weekly.p50)
            : [];
        return (
          <section
            key={material}
            className={styles.step}
            aria-label={`Step ${i + 1}: ${MATERIAL_NAME[material] ?? material}`}
          >
            <h4>
              Step {i + 1} · {MATERIAL_NAME[material] ?? material}
            </h4>
            {i === 0 && (
              <ul className={styles.sources}>
                {sources.slice(0, 6).map((f) => {
                  // Strike through only what stops entirely; a re-export loses only its
                  // traced share, so it is labelled, not struck through.
                  const active = scenario.assumptions.shock.fromWeek <= week && f.shocked;
                  const whole =
                    f.originShare.p50 >= 1 && scenario.assumptions.shock.remaining === 0;
                  return (
                    <li
                      key={f.id}
                      className={active ? (whole ? styles.lost : styles.partLost) : ''}
                    >
                      {countryName(f.origin)} {formatKgWeek(f.weekly.p50)}
                      {f.shocked &&
                        (whole
                          ? ' · stopped'
                          : ` · loses ${Math.round(f.originShare.p50 * (1 - scenario.assumptions.shock.remaining) * 100)}% (traced to ${countryName(scenario.assumptions.shock.origin)})`)}
                    </li>
                  );
                })}
                {mw.substituteUsed.p50 > 0 && (
                  <li className={styles.substitute}>
                    Substitutes {formatKgWeek(mw.substituteUsed.p50)} used
                  </li>
                )}
              </ul>
            )}
            <p className={styles.marketLine}>
              Market supply this week <strong>{formatKgWeek(mw.supply.p50)}</strong> for demand{' '}
              {formatKgWeek(mw.demand.p50)}
            </p>
            <ul className={styles.bars}>
              {users.map((u) => {
                const w = u.weeks[week]!;
                const usedPct = (w.used.p50 / scale) * 100;
                const shortPct = (w.short.p50 / scale) * 100;
                return (
                  <li key={u.id}>
                    <span className={styles.barLabel}>
                      {u.name}
                      {u.synthetic && <span className={styles.synMark}> (synthetic)</span>}
                      {u.priority && <span className={styles.priMark}> · priority</span>}
                    </span>
                    <span className={styles.barTrack} aria-hidden="true">
                      <span className={styles.barUsed} style={{ width: `${usedPct}%` }} />
                      <span className={styles.barShort} style={{ width: `${shortPct}%` }} />
                    </span>
                    <span className={styles.barValue}>
                      {w.short.p50 > 0.01 * u.demand.p50
                        ? `short ${formatKgWeek(w.short.p50)} of ${formatKgWeek(u.demand.p50)}`
                        : `supplied ${formatKgWeek(w.used.p50)}`}
                      {w.stock.p50 > 0 &&
                        ` · stock ${Math.round(w.stock.p50 / Math.max(u.demand.p50, 1))} wk`}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {shocked.length === 0 && <p>No inflow is affected by this shock.</p>}
    </div>
  );
}
