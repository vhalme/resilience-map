import { AlertsResponse, type AlertBody } from '@resmap/shared';
import { useEffect, useState } from 'react';
import { api } from '../auth/api.ts';
import { countryName } from '../overview/origins.ts';
import { QuantityView } from '../QuantityView.tsx';
import { MATERIAL_NAME } from '../scenario/model.ts';
import styles from './Alerts.module.css';

const TYPE: Record<AlertBody['type'], string> = {
  export_restriction: 'Export restriction',
  export_restriction_lifted: 'Export restriction lifted',
  production_outage: 'Production outage',
  capacity_change: 'Capacity change',
  other: 'Other supply event',
};

const day = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' });
const fmt = (d: string) => day.format(new Date(`${d}T00:00:00Z`));
const product = (p: string) => MATERIAL_NAME[p] ?? p;

/** The C2 address for an alert's prefill (SPEC C6) */
export function scenarioHref(s: NonNullable<AlertBody['scenario']>): string {
  const q = new URLSearchParams({
    origin: s.origin,
    remaining: s.remaining,
    from: s.remainingFrom,
  });
  return `#/scenario?${q.toString()}`;
}

function Alert({ a }: { a: AlertBody }) {
  const heading = `${TYPE[a.type]}: ${countryName(a.country)}, ${product(a.product)}`;
  return (
    <article className={a.synthetic ? `${styles.alert} ${styles.synthetic}` : styles.alert}>
      <h3>{heading}</h3>
      {a.synthetic && (
        <p className={styles.syntheticTag}>
          <span aria-hidden="true">◇ </span>Synthetic: a test item, not a real event
        </p>
      )}
      <p className={styles.when}>
        {a.effectiveFrom
          ? `From ${fmt(a.effectiveFrom)}`
          : `No date in the item; its publication date (${fmt(a.item.published)}) stands in`}
      </p>
      <blockquote cite={a.item.url ?? undefined}>
        <p>{a.quote}</p>
      </blockquote>
      {(a.stated.share ?? a.stated.capacity) && (
        <div className={styles.figures}>
          {a.stated.share && (
            <QuantityView label="Share still allowed (stated)" value={a.stated.share} />
          )}
          {a.stated.capacity && (
            <QuantityView label="Capacity (stated)" value={a.stated.capacity} />
          )}
        </div>
      )}
      <p className={styles.meta}>
        {a.item.url ? <a href={a.item.url}>{a.item.title}</a> : a.item.title}, {a.item.source.name}
        {a.item.source.licence ? ` (${a.item.source.licence})` : ''}, {fmt(a.item.published)}. Read
        by {a.extractedBy.model} ({a.extractedBy.promptVersion}); quote and figures checked against
        the text. Confidence {Number(a.confidence).toFixed(2)}, basis inferred.
      </p>
      {a.scenario ? (
        <p>
          <a className={styles.action} href={scenarioHref(a.scenario)}>
            Open as scenario
          </a>{' '}
          {a.scenario.remainingFrom === 'assumed' && (
            <span className={styles.note}>
              The item states no share: the scenario starts from a full stop; change it there.
            </span>
          )}
        </p>
      ) : (
        <p className={styles.note}>
          Not modelled as a scenario yet: the engine shocks gallium supply only.
        </p>
      )}
    </article>
  );
}

export function AlertsView() {
  const [alerts, setAlerts] = useState<AlertBody[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    api('/api/alerts', { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`The API answered ${res.status}.`);
        const parsed = AlertsResponse.safeParse(await res.json());
        if (!parsed.success) throw new Error('The API sent alerts without valid provenance.');
        setAlerts(parsed.data.alerts);
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : 'Request failed.');
      });
    return () => controller.abort();
  }, []);

  return (
    <section aria-labelledby="alerts-title">
      <h2 id="alerts-title">Alerts</h2>
      <p className={styles.lede}>
        Supply events read from public news by a language model. Code checks each one against its
        item before it is kept: the quote must be in the text, and any figure in the quote. Only a
        stated figure enters the model, as an inferred value.
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!alerts && !error && <p aria-busy="true">Loading alerts…</p>}
      {alerts?.length === 0 && <p>No alerts yet.</p>}
      {alerts?.map((a) => (
        <Alert key={a.id} a={a} />
      ))}
    </section>
  );
}
