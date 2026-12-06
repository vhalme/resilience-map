import { api } from '../auth/api.ts';
import {
  ImportsSeriesResponse,
  NetworkResponse,
  StartNodesResponse,
  type NetworkResponseBody,
  type NodeSummaryBody,
} from '@resmap/shared';
import { useEffect, useState } from 'react';
import { formatMonth } from '../overview/stack.ts';
import { Diagram } from './Diagram.tsx';
import { EvidencePanel } from './EvidencePanel.tsx';
import { nodeLabel } from './labels.ts';
import styles from './Network.module.css';

const kg = new Intl.NumberFormat('en', { maximumFractionDigits: 0 });
const format = (v: number) => `${kg.format(v)} kg`;

async function getJson<T>(
  url: string,
  schema: { safeParse: (x: unknown) => { success: true; data: T } | { success: false } },
  signal: AbortSignal,
): Promise<T> {
  const res = await api(url, { signal });
  if (!res.ok) throw new Error(`The API answered ${res.status}.`);
  const parsed = schema.safeParse(await res.json());
  if (!parsed.success) throw new Error('The API sent values without valid provenance.');
  return parsed.data;
}

function lastYearRange(): { from: string; to: string } {
  const d = new Date();
  const to = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  const f = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 14, 1));
  return { from: `${f.getUTCFullYear()}-${String(f.getUTCMonth() + 1).padStart(2, '0')}`, to };
}

export function NetworkView() {
  const [starts, setStarts] = useState<NodeSummaryBody[]>([]);
  const [months, setMonths] = useState<string[]>([]);
  const [start, setStart] = useState('site:demo-ww-a');
  const [steps, setSteps] = useState(2);
  const [month, setMonth] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [result, setResult] = useState<{
    key: string;
    body?: NetworkResponseBody;
    error?: string;
  } | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);

  // Start nodes and the months that have data (from Germany's gallium imports).
  useEffect(() => {
    const controller = new AbortController();
    const { from, to } = lastYearRange();
    Promise.all([
      getJson('/api/network/start-nodes?country=DE', StartNodesResponse, controller.signal),
      getJson(
        `/api/markets/DE/gallium/imports/series?from=${from}&to=${to}`,
        ImportsSeriesResponse,
        controller.signal,
      ),
    ])
      .then(([s, series]) => {
        setStarts(s.nodes);
        const covered = series.months.filter((m) => m.covered).map((m) => m.month);
        setMonths(covered);
        setMonth((m) => m ?? covered.at(-1) ?? null);
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted)
          setSetupError(e instanceof Error ? e.message : 'Request failed.');
      });
    return () => controller.abort();
  }, []);

  const key = `${start}|${steps}|${month}`;
  useEffect(() => {
    if (!month) return;
    const controller = new AbortController();
    const requestKey = `${start}|${steps}|${month}`;
    getJson(
      `/api/network?node=${encodeURIComponent(start)}&steps=${steps}&month=${month}`,
      NetworkResponse,
      controller.signal,
    )
      .then((body) => setResult({ key: requestKey, body }))
      .catch((e: unknown) => {
        if (!controller.signal.aborted)
          setResult({ key: requestKey, error: e instanceof Error ? e.message : 'Request failed.' });
      });
    return () => controller.abort();
  }, [start, steps, month]);

  const current = result?.key === key ? result : null;
  const body = current?.body;
  const focus =
    selected &&
    body &&
    (body.nodes.some((n) => n.id === selected) || body.edges.some((e) => e.id === selected))
      ? selected
      : start;

  return (
    <section aria-labelledby="network-h">
      <h2 id="network-h">Supply network: who depends on whom</h2>
      <p className={styles.lede}>
        Germany&apos;s gallium market is real (Eurostat imports). The plants and the wafer and
        amplifier steps are <strong>synthetic</strong>: invented to show the site detail owners
        would provide, and reconciled with the real imports (they place 60% of them). Volumes are
        gallium content.
      </p>

      <div className={styles.controls}>
        <label>
          Start from{' '}
          <select
            value={start}
            onChange={(e) => {
              setStart(e.target.value);
              setSelected(null);
            }}
          >
            {(['site', 'market'] as const).map((kind) => (
              <optgroup key={kind} label={kind === 'site' ? 'Sites (synthetic)' : 'Markets'}>
                {starts
                  .filter((n) => n.kind === kind)
                  .map((n) => (
                    <option key={n.id} value={n.id}>
                      {nodeLabel(n)}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
        <fieldset className={styles.segmented}>
          <legend>Steps out</legend>
          {[1, 2, 3].map((n) => (
            <label key={n}>
              <input
                type="radio"
                name="steps"
                value={n}
                checked={steps === n}
                onChange={() => setSteps(n)}
              />
              {n}
            </label>
          ))}
        </fieldset>
        <label>
          Month{' '}
          <select value={month ?? ''} onChange={(e) => setMonth(e.target.value)}>
            {months.map((m) => (
              <option key={m} value={m}>
                {formatMonth(m)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {setupError && (
        <p role="alert" className="error">
          {setupError}
        </p>
      )}
      {current?.error && (
        <p role="alert" className="error">
          {current.error}
        </p>
      )}
      {!current && !setupError && <p role="status">Loading…</p>}
      {body && (
        <div className={styles.layout}>
          <Diagram body={body} selected={focus} onSelect={setSelected} format={format} />
          <EvidencePanel body={body} selected={focus} onSelect={setSelected} format={format} />
        </div>
      )}
      <ul className={styles.legend}>
        <li>
          <i className={styles.swMarket} aria-hidden="true" /> Market (country level, real where
          noted)
        </li>
        <li>
          <i className={styles.swSite} aria-hidden="true" /> Site (synthetic, hatched)
        </li>
        <li>
          <i className={styles.swReal} aria-hidden="true" /> Flow from public data
        </li>
        <li>
          <i className={styles.swSyn} aria-hidden="true" /> Synthetic flow
        </li>
      </ul>
    </section>
  );
}
