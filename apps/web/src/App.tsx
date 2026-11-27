import type { Quantity } from '@resmap/shared';
import { QuantitySchema } from '@resmap/shared';
import { useEffect, useState } from 'react';
import { QuantityView } from './QuantityView.tsx';

type State =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; label: string; value: Quantity };

async function loadDemoValue(signal: AbortSignal): Promise<State> {
  const res = await fetch('/api/demo/value', { signal });
  if (!res.ok) return { kind: 'error', message: `The API answered ${res.status}.` };
  const body = (await res.json()) as { label: string; value: unknown };
  // Validate against the shared contract: never show a number without its provenance.
  const value = QuantitySchema.safeParse(body.value);
  if (!value.success)
    return { kind: 'error', message: 'The API sent a value without valid provenance.' };
  return { kind: 'ready', label: body.label, value: value.data };
}

export function App() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    loadDemoValue(controller.signal)
      .then(setState)
      .catch((e: unknown) => {
        if (!controller.signal.aborted) {
          setState({ kind: 'error', message: e instanceof Error ? e.message : 'Request failed.' });
        }
      });
    return () => controller.abort();
  }, []);

  return (
    <div className="layout">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="site-header">
        <h1>Resilience Map</h1>
        <p>Proof of concept · synthetic values are marked</p>
      </header>

      <main id="main">
        <h2>Gallium</h2>
        {state.kind === 'loading' && <p role="status">Loading…</p>}
        {state.kind === 'error' && (
          <p role="alert" className="error">
            {state.message}
          </p>
        )}
        {state.kind === 'ready' && <QuantityView label={state.label} value={state.value} />}
      </main>

      <footer className="site-footer">
        <p>Data: synthetic fixture only. No real company data is used.</p>
      </footer>
    </div>
  );
}
