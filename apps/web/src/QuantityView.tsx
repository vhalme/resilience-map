import type { Quantity } from '@resmap/shared';
import { useId, useState } from 'react';
import {
  describeRange,
  formatCentral,
  formatConfidence,
  formatPeriod,
  formatRange,
  formatReceived,
} from './format.ts';
import styles from './QuantityView.module.css';

interface Props {
  label: string;
  value: Quantity;
}

/**
 * One number with its provenance: central value, range and confidence always visible; a
 * synthetic marker that can't be missed; a short summary on hover or focus; and the full
 * evidence on demand (a disclosure, so it works with keyboard and touch too).
 */
export function QuantityView({ label, value }: Props) {
  const [open, setOpen] = useState(false);
  const tipId = useId();
  const panelId = useId();

  return (
    <figure className={value.synthetic ? `${styles.card} ${styles.synthetic}` : styles.card}>
      <figcaption className={styles.label}>{label}</figcaption>

      {value.synthetic && (
        <p className={styles.syntheticTag}>
          <span aria-hidden="true">◇ </span>Synthetic: invented for the demo, not a real figure
        </p>
      )}

      <p className={styles.value} aria-label={describeRange(value)}>
        <span className={styles.central}>{formatCentral(value)}</span>
        <span className={styles.range}>{formatRange(value)}</span>
      </p>

      <p className={styles.meta}>
        {formatConfidence(value)} · {value.basis}
      </p>

      <div className={styles.evidenceRow}>
        <button
          type="button"
          className={styles.evidenceButton}
          aria-expanded={open}
          aria-controls={panelId}
          aria-describedby={tipId}
          onClick={() => setOpen((o) => !o)}
        >
          Evidence
        </button>
        <span role="tooltip" id={tipId} className={styles.tooltip}>
          {value.source.name}, received {formatReceived(value)}
        </span>
      </div>

      <dl id={panelId} className={styles.panel} hidden={!open}>
        <div>
          <dt>Source</dt>
          <dd>{value.source.name}</dd>
        </div>
        <div>
          <dt>Period described</dt>
          <dd>{formatPeriod(value)}</dd>
        </div>
        <div>
          <dt>Received</dt>
          <dd>{formatReceived(value)}</dd>
        </div>
        <div>
          <dt>Basis</dt>
          <dd>{value.basis}</dd>
        </div>
        <div>
          <dt>Confidence</dt>
          <dd>{value.confidence.toFixed(2)} (how likely the value is right)</dd>
        </div>
        <div>
          <dt>Range</dt>
          <dd>
            P10 {value.p10} · P50 {value.p50} · P90 {value.p90} {value.unit}
          </dd>
        </div>
      </dl>
    </figure>
  );
}
