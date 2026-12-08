import { DataRequestList, LEGAL_BASES, MIN_K, type CreateDataRequest } from '@resmap/shared';
import { useEffect, useState } from 'react';
import { api } from '../auth/api.ts';
import { QuantityView } from '../QuantityView.tsx';
import styles from './Requests.module.css';

type Item = DataRequestList['requests'][number];

/** Groups of owners a request can target (country, material, optional sector) */
const GROUPS = [
  { id: 'group:DE:gallium', label: 'German sites using gallium' },
  { id: 'group:DE:gaas_wafer', label: 'German sites using GaAs wafers' },
  { id: 'group:DE:rf_amplifier', label: 'German sites using RF amplifiers' },
];
const groupLabel = (id: string) => GROUPS.find((g) => g.id === id)?.label ?? id;

const when = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' });
const inTwoWeeks = () => {
  const d = new Date(Date.now() + 14 * 86_400_000);
  d.setSeconds(0, 0);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

function Outcome({ r }: { r: Item }) {
  const a = r.aggregate;
  const closed = new Date(r.request.deadline) <= new Date();
  if (!a)
    return (
      <p className={styles.status}>
        {closed
          ? 'Deadline passed: waiting for both aggregators to report.'
          : `Open until ${when.format(new Date(r.request.deadline))}. Nothing is shown before then.`}
      </p>
    );
  if (a.status === 'ok' && a.value)
    return (
      <div>
        <p className={styles.status}>
          Released: the total of {a.count} answers (at least {r.request.k_min} needed).
        </p>
        <QuantityView label="Total across the answering organisations" value={a.value} />
      </div>
    );
  return (
    <p className={styles.status}>
      <strong>{a.status === 'suppressed' ? 'Suppressed' : `Not released (${a.status})`}</strong>
      {a.count !== null ? `: ${a.count} answered` : ''}
      {a.reason ? `, ${a.reason}` : ''}. No figure is shown, so no single answer can be inferred.
    </p>
  );
}

async function fetchRequests(signal?: AbortSignal): Promise<Item[]> {
  const res = await api('/api/requests', { signal });
  if (!res.ok) throw new Error(`The API answered ${res.status}.`);
  const parsed = DataRequestList.safeParse(await res.json());
  if (!parsed.success) throw new Error('The API sent requests in an unexpected shape.');
  return parsed.data.requests;
}

export function RequestsView() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    question: 'GaAs wafers held in stock at your German sites',
    field: 'stock' as CreateDataRequest['field'],
    unit: 'kg' as CreateDataRequest['unit'],
    max_value: '100000',
    k_min: '3',
    legal_basis: LEGAL_BASES[0] as CreateDataRequest['legal_basis'],
    target_group: 'group:DE:gaas_wafer',
    deadline: inTwoWeeks(),
  });

  useEffect(() => {
    const c = new AbortController();
    fetchRequests(c.signal)
      .then(setItems)
      .catch((e: unknown) => {
        if (!c.signal.aborted) setError(e instanceof Error ? e.message : 'Request failed.');
      });
    return () => c.abort();
  }, []);

  async function submit() {
    setBusy(true);
    setError(null);
    setSent(null);
    try {
      const res = await api('/api/requests', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...form,
          scale: '1000',
          deadline: new Date(form.deadline).toISOString(),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; invited?: string };
      if (!res.ok) throw new Error(body.error ?? `The API answered ${res.status}.`);
      setSent(`Signed and sent to ${body.invited ?? 'the'} organisations in the group.`);
      setItems(await fetchRequests());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed.');
    } finally {
      setBusy(false);
    }
  }

  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  return (
    <section aria-labelledby="requests-title">
      <h2 id="requests-title">Ask the owners</h2>
      <p className={styles.lede}>
        A request asks every organisation in a group for one figure. Each answer is split into two
        random shares on the company&apos;s own machine and sent to two independent aggregators;
        neither they nor this service ever sees an answer. After the deadline only the total is
        released, and only if at least <em>k</em> organisations answered. The companies here are{' '}
        <strong>synthetic</strong>.
      </p>

      <form
        className={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className={styles.wide}>
          Question{' '}
          <input
            value={form.question}
            minLength={10}
            maxLength={300}
            required
            onChange={(e) => set('question', e.target.value)}
          />
        </label>
        <label>
          Who is asked{' '}
          <select value={form.target_group} onChange={(e) => set('target_group', e.target.value)}>
            {GROUPS.map((g) => (
              <option key={g.id} value={g.id}>
                {g.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Figure{' '}
          <select
            value={form.field}
            onChange={(e) => set('field', e.target.value as CreateDataRequest['field'])}
          >
            <option value="stock">stock held</option>
            <option value="spare_capacity">spare capacity</option>
          </select>
        </label>
        <label>
          Unit{' '}
          <select
            value={form.unit}
            onChange={(e) => set('unit', e.target.value as CreateDataRequest['unit'])}
          >
            <option value="kg">kg</option>
            <option value="kg/month">kg/month</option>
          </select>
        </label>
        <label>
          Largest plausible answer{' '}
          <input
            inputMode="numeric"
            pattern="[0-9]+"
            value={form.max_value}
            onChange={(e) => set('max_value', e.target.value)}
          />
        </label>
        <label>
          <span>
            Release only if at least <em>k</em> answer
          </span>
          <input
            type="number"
            min={MIN_K}
            value={form.k_min}
            onChange={(e) => set('k_min', e.target.value)}
          />
        </label>
        <label>
          Legal basis{' '}
          <select
            value={form.legal_basis}
            onChange={(e) => set('legal_basis', e.target.value as CreateDataRequest['legal_basis'])}
          >
            {LEGAL_BASES.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        </label>
        <label>
          Deadline{' '}
          <input
            type="datetime-local"
            value={form.deadline}
            required
            onChange={(e) => set('deadline', e.target.value)}
          />
        </label>
        <button type="submit" disabled={busy}>
          {busy ? 'Signing…' : 'Sign and send'}
        </button>
      </form>

      <div aria-live="polite">
        {sent && <p className={styles.status}>{sent}</p>}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </div>

      <h3>Your body&apos;s requests</h3>
      {!items && !error && <p aria-busy="true">Loading requests…</p>}
      {items?.length === 0 && <p>No requests yet.</p>}
      {items?.map((r) => (
        <article key={r.request.request_id} className={styles.request}>
          <h4>{r.request.question}</h4>
          <p className={styles.meta}>
            {groupLabel(r.request.target_group)} · {r.invited} invited · k = {r.request.k_min} ·{' '}
            {r.request.legal_basis} · signed by {r.request.issuer.organisation}
          </p>
          <Outcome r={r} />
        </article>
      ))}
    </section>
  );
}
