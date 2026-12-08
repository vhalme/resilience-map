import {
  MATERIAL_NAME,
  materialOrder,
  stockBasis,
  survival,
  usersOf,
  type Scenario,
} from './model.ts';
import styles from './Scenario.module.css';

/** Time to Survive and Time to Recover per site, grouped by step (SPEC 5, scenario view 2). */
export function SurvivalChart({ scenario, week }: { scenario: Scenario; week: number }) {
  const horizon = scenario.assumptions.horizon;
  const pct = (w: number) => `${(Math.max(0, Math.min(horizon, w)) / horizon) * 100}%`;
  return (
    <div>
      {materialOrder(scenario).map((material) => (
        <section key={material} aria-label={MATERIAL_NAME[material] ?? material}>
          <h4 className={styles.groupHead}>{MATERIAL_NAME[material] ?? material} users</h4>
          <ul className={styles.survival}>
            {usersOf(scenario, material).map((u) => {
              const r = survival(u, horizon);
              const tts = u.timeToSurvive;
              const ttr = u.timeToRecover;
              const basis = stockBasis(u);
              const text = !tts
                ? `No shortfall within ${horizon} weeks`
                : `Short from week ${tts.p50}${tts.p10 !== tts.p90 ? ` (range ${tts.p10}–${tts.p90})` : ''}; ${
                    r.recovered
                      ? `recovers in week ${ttr!.p50}`
                      : `not recovered within ${horizon} weeks`
                  }${basis ? `; on ${basis.kind} stock` : ''}`;
              return (
                <li key={u.id}>
                  <span className={styles.barLabel}>
                    {u.name}
                    {u.synthetic && <span className={styles.synMark}> (synthetic)</span>}
                  </span>
                  <span className={styles.timeTrack} aria-hidden="true">
                    <span className={styles.survive} style={{ left: 0, width: pct(r.survive) }} />
                    {r.gap > 0 && (
                      <span
                        className={styles.gapSeg}
                        style={{ left: pct(r.survive), width: pct(r.gap) }}
                      />
                    )}
                    {r.recovered && (
                      <span
                        className={styles.recover}
                        style={{ left: pct(r.survive + r.gap), right: 0 }}
                      />
                    )}
                    {u.qualifiedFromWeek > 0 &&
                      scenario.assumptions.substitutes &&
                      material === 'gallium' && (
                        <span
                          className={styles.qualTick}
                          style={{ left: pct(u.qualifiedFromWeek) }}
                          title="qualified for substitute supply"
                        />
                      )}
                    <span className={styles.weekTick} style={{ left: pct(week) }} />
                  </span>
                  <span className={styles.barValue}>{text}</span>
                  {basis && (
                    <span className={styles.stockBasis}>
                      <span
                        className={basis.kind === 'reported' ? styles.reported : styles.assumed}
                      >
                        {basis.label}:
                      </span>{' '}
                      {basis.detail}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <ul className={styles.legend}>
        <li>
          <i className={styles.lgSurvive} aria-hidden="true" /> Survives on stock and remaining
          supply
        </li>
        <li>
          <i className={styles.lgGap} aria-hidden="true" /> Short
        </li>
        <li>
          <i className={styles.lgRecover} aria-hidden="true" /> Recovered
        </li>
        <li>
          <i className={styles.lgQual} aria-hidden="true" /> Qualified for substitute supply
        </li>
      </ul>
    </div>
  );
}
