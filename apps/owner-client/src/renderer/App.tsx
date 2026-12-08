import { useEffect, useState, type FormEvent } from 'react';
import type { Status } from '../shared/api.ts';
import { Inbox } from './Inbox.tsx';

const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' });

/**
 * The owner client's window (SPEC C8). It shows what the main process answers and sends
 * it what the person types; it holds no key, no token and makes no network call.
 */
export function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState('');

  useEffect(() => {
    void window.owner.status().then(setStatus);
  }, []);

  async function run(action: () => ReturnType<typeof window.owner.login>) {
    setBusy(true);
    setError(null);
    const r = await action();
    setBusy(false);
    if (r.ok) setStatus(r.value);
    else setError(r.error);
  }

  function submitCode(e: FormEvent) {
    e.preventDefault();
    void run(() => window.owner.enrol(code)).then(() => setCode(''));
  }

  return (
    <>
      <header>
        <h1>Resilience Map</h1>
        <p className="lede">
          Answer a ministry&rsquo;s request without showing it your figures: your answer is split
          and encrypted on this computer, and only the total across several organisations is ever
          published.
        </p>
      </header>
      <main id="main">
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {!status ? (
          <p>Loading…</p>
        ) : status.configError ? (
          <p role="alert" className="error">
            {status.configError}
          </p>
        ) : !status.signedIn ? (
          <section aria-labelledby="signin">
            <h2 id="signin">Sign in as your organisation</h2>
            <p>Your browser opens for the sign-in; the app never sees your password.</p>
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(() => window.owner.login())}
            >
              {busy ? 'Waiting for the browser…' : 'Sign in'}
            </button>
          </section>
        ) : (
          <>
            <p className="who">
              Signed in for <strong>{status.signedIn.name}</strong>{' '}
              <code>{status.signedIn.organisation}</code>
            </p>
            {status.certificate ? (
              <section aria-labelledby="key">
                <h2 id="key">Your organisation&rsquo;s key</h2>
                <p>
                  Certified by the statistical office (aggregator B) until{' '}
                  {date.format(new Date(status.certificate.validUntil))}. Key{' '}
                  <code>{status.certificate.kid}</code> is stored on this computer, encrypted by the
                  system keychain, and never leaves it.
                </p>
              </section>
            ) : null}
            {status.certificate ? (
              <Inbox />
            ) : (
              <section aria-labelledby="enrol">
                <h2 id="enrol">Enrol this computer</h2>
                <p>
                  Enter the one-time code the statistical office sent you. It certifies the key this
                  app created for your organisation; you only do this once.
                </p>
                <form onSubmit={submitCode}>
                  <label htmlFor="code">Enrolment code</label>
                  <input
                    id="code"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
                    size={44}
                  />
                  <button type="submit" disabled={busy || code.trim() === ''}>
                    {busy ? 'Enrolling…' : 'Enrol'}
                  </button>
                </form>
              </section>
            )}
          </>
        )}
      </main>
    </>
  );
}
