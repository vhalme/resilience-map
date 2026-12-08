import { useEffect, useState, type FormEvent } from 'react';
import type { InboxItem, ReceiptView } from '../shared/api.ts';

const when = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'UTC',
});
const at = (iso: string) => `${when.format(new Date(iso))} UTC`;
const PARTY = { A: 'Aggregator A', B: 'Aggregator B' } as const;

/**
 * The requests for this organisation (SPEC C8): who asks, on what legal basis, what exactly
 * will be published, and a form to answer. The figure typed here goes to the main process,
 * which splits and encrypts it; this window only ever gets receipts back.
 */
export function Inbox() {
  const [items, setItems] = useState<InboxItem[] | null>(null);
  const [receipts, setReceipts] = useState<ReceiptView[]>([]);
  const [error, setError] = useState<string | null>(null);

  /** Bumped to reload after an answer */
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    void (async () => {
      const r = await window.owner.listRequests();
      const kept = await window.owner.receipts();
      if (!live) return;
      if (r.ok) setItems(r.value);
      else setError(r.error);
      setReceipts(kept);
    })();
    return () => {
      live = false;
    };
  }, [version]);

  return (
    <section aria-labelledby="inbox">
      <h2 id="inbox">Requests for your organisation</h2>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {items === null ? (
        <p>Loading…</p>
      ) : items.length === 0 ? (
        <p>No requests for your organisation.</p>
      ) : (
        <ul className="requests">
          {items.map((item) => (
            <Request
              key={item.requestId}
              item={item}
              receipts={receipts.filter((r) => r.requestId === item.requestId)}
              onAnswered={() => setVersion((v) => v + 1)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function Request(p: { item: InboxItem; receipts: ReceiptView[]; onAnswered: () => void }) {
  const { item } = p;
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const labelId = `q-${item.requestId}`;

  if (item.refused)
    return (
      <li className="request refused" aria-labelledby={labelId}>
        <h3 id={labelId}>{item.question || 'Unreadable request'}</h3>
        <p role="alert" className="error">
          Refused: {item.refused}
        </p>
      </li>
    );

  const last = latest(p.receipts);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    const r = await window.owner.answer(item.requestId, value);
    setBusy(false);
    if (r.ok) {
      setValue('');
      setMessage({ ok: true, text: 'Sent. Both aggregators confirmed receipt.' });
    } else setMessage({ ok: false, text: r.error });
    p.onAnswered();
  }

  return (
    <li className="request" aria-labelledby={labelId}>
      <h3 id={labelId}>{item.question}</h3>
      <dl className="facts">
        <dt>Asked by</dt>
        <dd>{item.issuer}</dd>
        <dt>Legal basis</dt>
        <dd>{item.legalBasis}</dd>
        <dt>Answer</dt>
        <dd>
          in {item.unit}, from 0 to {item.maxValue}
          {item.decimals > 0 ? `, up to ${item.decimals} decimals` : ', whole numbers'}
        </dd>
        <dt>Deadline</dt>
        <dd>
          {at(item.deadline)}
          {!item.open && ' (closed)'}
        </dd>
        <dt>What will be published</dt>
        <dd>
          Only the total across at least {item.kMin} organisations; nothing if fewer answer. Your
          figure is split in two on this computer and each part, encrypted, goes to a different
          organisation; neither part on its own says anything about it.
        </dd>
      </dl>
      {last.length > 0 && (
        <div className="receipts">
          <p>Your latest answer was received:</p>
          <ul>
            {last.map((r) => (
              <li key={r.party}>
                {PARTY[r.party]}: {at(r.receivedAt)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {item.open && (
        <form onSubmit={(e) => void submit(e)}>
          <label htmlFor={`v-${item.requestId}`}>
            {last.length > 0 ? 'New answer (replaces the last one)' : 'Your answer'} ({item.unit})
          </label>
          <input
            id={`v-${item.requestId}`}
            inputMode="decimal"
            autoComplete="off"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <button type="submit" disabled={busy || value.trim() === ''}>
            {busy ? 'Sending…' : 'Send answer'}
          </button>
        </form>
      )}
      {message && (
        <p role={message.ok ? 'status' : 'alert'} className={message.ok ? 'ok' : 'error'}>
          {message.text}
        </p>
      )}
    </li>
  );
}

/** The receipts of the latest answer: one per aggregator, from the newest submission */
function latest(receipts: ReceiptView[]): ReceiptView[] {
  const newest = [...receipts].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))[0];
  return newest ? receipts.filter((r) => r.submissionId === newest.submissionId) : [];
}
