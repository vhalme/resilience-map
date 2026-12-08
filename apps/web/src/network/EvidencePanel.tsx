import { api } from '../auth/api.ts';
import {
  EvidenceResponse,
  type EvidenceResponseBody,
  type NetworkResponseBody,
} from '@resmap/shared';
import { useEffect, useState } from 'react';
import { QuantityView } from '../QuantityView.tsx';
import { nodeLabel } from './labels.ts';
import styles from './Network.module.css';

interface Props {
  body: NetworkResponseBody;
  selected: string;
  onSelect: (id: string) => void;
  format: (v: number) => string;
}

const date = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' });
const month = new Intl.DateTimeFormat('en', { month: 'short', year: 'numeric', timeZone: 'UTC' });

export function EvidencePanel({ body, selected, onSelect, format }: Props) {
  const node = body.nodes.find((n) => n.id === selected);
  const edge = body.edges.find((e) => e.id === selected);
  const label = (id: string) => {
    const n = body.nodes.find((x) => x.id === id);
    return n ? nodeLabel(n) : id;
  };

  if (node) {
    const balance = body.balances.find((b) => b.market === node.id);
    const flows = (dir: 'in' | 'out') =>
      body.edges.filter((e) => (dir === 'in' ? e.to === node.id : e.from === node.id));
    return (
      <aside className={styles.panel} aria-labelledby="panel-h">
        <h3 id="panel-h">{nodeLabel(node)}</h3>
        <p className={styles.panelMeta}>
          {node.kind === 'market'
            ? 'National market (country level)'
            : `Site of ${node.company} · ${node.sector}`}
          {node.synthetic && (
            <span className={styles.synTag}>Synthetic: invented for the demo</span>
          )}
        </p>
        {balance && (
          <div className={styles.balance}>
            <QuantityView label="Inflow this month" value={balance.inflow} />
            <QuantityView label="Drawn by known sites" value={balance.knownDraws} />
            <QuantityView
              label={
                balance.flag === null
                  ? 'Unattributed: no known site accounts for it'
                  : 'Flagged: known sites drew more than came in (from stock, or supply we do not see)'
              }
              value={{
                ...balance.residual,
                p10: Math.abs(
                  balance.residual.p90 < 0 ? balance.residual.p90 : balance.residual.p10,
                ),
                p50: Math.abs(balance.residual.p50),
                p90: Math.abs(
                  balance.residual.p90 < 0 ? balance.residual.p10 : balance.residual.p90,
                ),
              }}
            />
          </div>
        )}
        {(['in', 'out'] as const).map((dir) =>
          flows(dir).length ? (
            <section key={dir}>
              <h4>{dir === 'in' ? 'Flows in' : 'Flows out'}</h4>
              <ul className={styles.flowList}>
                {flows(dir)
                  .sort((a, b) => b.volume.p50 - a.volume.p50)
                  .map((e) => (
                    <li key={e.id}>
                      <button
                        type="button"
                        className={styles.flowButton}
                        onClick={() => onSelect(e.id)}
                      >
                        {label(dir === 'in' ? e.from : e.to)}: {format(e.volume.p50)}
                        {e.synthetic ? ' (synthetic)' : ''}
                      </button>
                    </li>
                  ))}
              </ul>
            </section>
          ) : null,
        )}
      </aside>
    );
  }

  if (edge) {
    return (
      <aside className={styles.panel} aria-labelledby="panel-h">
        <h3 id="panel-h">
          {label(edge.from)} → {label(edge.to)}
        </h3>
        <p className={styles.panelMeta}>
          {edge.kind === 'trade'
            ? 'Trade between markets'
            : edge.kind === 'draw'
              ? 'A site drawing from its market'
              : 'A site’s output'}
          {edge.synthetic && (
            <span className={styles.synTag}>Synthetic: invented for the demo</span>
          )}
        </p>
        <QuantityView label="Volume this month" value={edge.volume} />
        <Vintages subject={edge.id} format={format} />
        <p>
          <button type="button" className={styles.flowButton} onClick={() => onSelect(edge.from)}>
            Go to {label(edge.from)}
          </button>{' '}
          <button type="button" className={styles.flowButton} onClick={() => onSelect(edge.to)}>
            Go to {label(edge.to)}
          </button>
        </p>
      </aside>
    );
  }
  return null;
}

/** The observations behind a flow: every period and vintage we hold, newest first. */
function Vintages({ subject, format }: { subject: string; format: (v: number) => string }) {
  const [state, setState] = useState<{
    subject: string;
    body?: EvidenceResponseBody;
    error?: string;
  } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    api(`/api/evidence?subject=${encodeURIComponent(subject)}&field=volume`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        const parsed = EvidenceResponse.safeParse(await res.json());
        setState(
          parsed.success
            ? { subject, body: parsed.data }
            : { subject, error: 'Invalid evidence response.' },
        );
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted)
          setState({ subject, error: e instanceof Error ? e.message : 'Request failed.' });
      });
    return () => controller.abort();
  }, [subject]);

  const current = state?.subject === subject ? state : null;
  if (!current) return <p role="status">Loading evidence…</p>;
  if (current.error) return <p role="alert">{current.error}</p>;
  const rows = current.body!.observations;
  return (
    <table className={styles.vintages}>
      <caption>Observations behind this flow (latest {rows.length})</caption>
      <thead>
        <tr>
          <th scope="col">Period</th>
          <th scope="col" className={styles.num}>
            Value
          </th>
          <th scope="col">Received</th>
          <th scope="col">Source</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((o) => (
          <tr key={o.id}>
            <th scope="row">{month.format(new Date(o.value.period.start))}</th>
            <td className={styles.num}>{format(o.value.p50)}</td>
            <td>{date.format(new Date(o.value.receivedAt))}</td>
            <td>
              {o.value.source.name}
              {o.value.synthetic ? ' (synthetic)' : ''}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
