import { api } from '../auth/api.ts';
import { ImportsResponse, type ImportsResponseBody, type Quantity } from '@resmap/shared';
import { useEffect, useState } from 'react';
import { QuantityView } from '../QuantityView.tsx';
import { countryName } from './origins.ts';
import { formatMonth } from './stack.ts';
import styles from './Overview.module.css';

type Body = ImportsResponseBody;

interface Props {
  market: string;
  month: string;
  measure: 'volume' | 'value';
  format: (v: number) => string;
  /** false: the month hasn't been loaded, so a 404 means "no data", not "no imports" */
  covered: boolean;
}

const pct = (v: number) => `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`;

function shareText(q: Quantity): string {
  return q.p10 === q.p90 ? pct(q.p50) : `${pct(q.p50)} (${pct(q.p10)}–${pct(q.p90)})`;
}

const published = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' });

export function MonthDetail({ market, month, measure, format, covered }: Props) {
  const [state, setState] = useState<{ body?: Body; error?: string }>({});

  useEffect(() => {
    const controller = new AbortController();
    const url = `/api/markets/${market}/gallium/imports?month=${month}&measure=${measure}`;
    api(url, { signal: controller.signal })
      .then(async (res) => {
        if (res.status === 404) {
          return setState({
            error: covered
              ? 'No imports recorded this month.'
              : 'No data loaded for this month yet.',
          });
        }
        if (!res.ok) return setState({ error: `The API answered ${res.status}.` });
        const parsed = ImportsResponse.safeParse(await res.json());
        setState(
          parsed.success ? { body: parsed.data } : { error: 'Invalid provenance in the response.' },
        );
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted)
          setState({ error: e instanceof Error ? e.message : 'Request failed.' });
      });
    return () => controller.abort();
  }, [market, month, measure, covered]);

  const title = `${countryName(market)}, ${formatMonth(month)}`;
  if (state.error) {
    return (
      <section className={styles.detail} aria-labelledby="detail-h">
        <h3 id="detail-h">{title}</h3>
        <p>{state.error}</p>
      </section>
    );
  }
  const b = state.body;
  if (!b) {
    return (
      <section className={styles.detail} aria-labelledby="detail-h">
        <h3 id="detail-h">{title}</h3>
        <p role="status">Loading…</p>
      </section>
    );
  }

  const summedOverMembers = b.byOrigin.some((o) => o.value.basis === 'derived');
  const receivedAt = b.total.receivedAt;

  return (
    <section className={styles.detail} aria-labelledby="detail-h">
      <h3 id="detail-h">{title}</h3>
      <div className={styles.detailTop}>
        <QuantityView
          label={`Imports, ${measure === 'volume' ? 'quantity' : 'value'}`}
          value={b.total}
        />
        <dl className={styles.facts}>
          <div>
            <dt>Largest origin</dt>
            <dd>
              {countryName(b.top.origin)}, {shareText(b.top.share)}
            </dd>
          </div>
          <div>
            <dt>
              Concentration (
              <abbr title="Herfindahl-Hirschman index: sum of squared percentage shares; 10,000 = one supplier">
                HHI
              </abbr>
              )
            </dt>
            <dd>{Math.round(b.hhi.p50).toLocaleString('en')} of 10,000</dd>
          </div>
        </dl>
      </div>
      <table className={styles.table}>
        <caption>By origin</caption>
        <thead>
          <tr>
            <th scope="col">Origin</th>
            <th scope="col" className={styles.num}>
              {measure === 'volume' ? 'Quantity' : 'Value'}
            </th>
            <th scope="col" className={styles.num}>
              Share
            </th>
          </tr>
        </thead>
        <tbody>
          {b.byOrigin.map((o) => (
            <tr key={o.origin}>
              <th scope="row">{countryName(o.origin)}</th>
              <td className={styles.num}>{format(o.value.p50)}</td>
              <td className={styles.num}>{shareText(o.share)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className={styles.note}>
        Source: Eurostat Comext, CN 8112 92 89, release of {published.format(new Date(receivedAt))}.
        {summedOverMembers
          ? ' Figures per origin are summed over member states (imports from outside the EU only).'
          : ' Figures per origin as reported.'}{' '}
        Shares, total and HHI are derived. Quantities under 0.5 kg are reported as 0.
      </p>
    </section>
  );
}
