import { useEffect, useState } from 'react';
import { AlertsView } from './alerts/AlertsView.tsx';
import { SignIn } from './auth/SignIn.tsx';
import { RequestsView } from './requests/RequestsView.tsx';
import { useSession } from './auth/useSession.ts';
import { NetworkView } from './network/NetworkView.tsx';
import { Overview } from './overview/Overview.tsx';
import { ScenarioView } from './scenario/ScenarioView.tsx';

type Route = 'overview' | 'network' | 'scenario' | 'alerts' | 'requests';

function routeOf(hash: string): Route {
  if (hash.startsWith('#/network')) return 'network';
  if (hash.startsWith('#/scenario')) return 'scenario';
  if (hash.startsWith('#/alerts')) return 'alerts';
  if (hash.startsWith('#/requests')) return 'requests';
  return 'overview';
}

export function App() {
  const [route, setRoute] = useState<Route>(() => routeOf(window.location.hash));
  useEffect(() => {
    const onHash = () => setRoute(routeOf(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const { session, signOut } = useSession();
  const signedIn = session.status === 'signed-in';

  return (
    <div className="layout">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="site-header">
        <h1>Resilience Map</h1>
        <p>Proof of concept · real public data; synthetic values are marked</p>
        <nav aria-label="Screens" className="site-nav">
          <a href="#/" aria-current={route === 'overview' ? 'page' : undefined}>
            Overview
          </a>
          <a href="#/network" aria-current={route === 'network' ? 'page' : undefined}>
            Supply network
          </a>
          <a href="#/scenario" aria-current={route === 'scenario' ? 'page' : undefined}>
            Scenario
          </a>
          <a href="#/alerts" aria-current={route === 'alerts' ? 'page' : undefined}>
            Alerts
          </a>
          <a href="#/requests" aria-current={route === 'requests' ? 'page' : undefined}>
            Ask the owners
          </a>
        </nav>
        {signedIn && (
          <div className="user">
            <span>
              {session.user.name}
              {session.user.tenant && <span className="tenant"> · {session.user.tenant}</span>}
            </span>
            <button type="button" className="link-button" onClick={() => void signOut()}>
              Sign out
            </button>
          </div>
        )}
      </header>

      <main id="main">
        {session.status === 'loading' ? (
          <p aria-busy="true">Checking sign-in…</p>
        ) : session.status === 'signed-out' ? (
          <SignIn />
        ) : session.status === 'error' ? (
          <p role="alert" className="error">
            Cannot reach the server: {session.message}
          </p>
        ) : route === 'network' ? (
          <NetworkView />
        ) : route === 'scenario' ? (
          <ScenarioView />
        ) : route === 'alerts' ? (
          <AlertsView />
        ) : route === 'requests' ? (
          <RequestsView />
        ) : (
          <Overview />
        )}
      </main>

      <footer className="site-footer">
        <p>
          Trade data: Eurostat Comext (CC BY 4.0), CN 8112 92 89. Production: U.S. Geological
          Survey, Mineral Commodity Summaries 2026. Some values are derived, inferred or synthetic
          and are marked as such.
        </p>
      </footer>
    </div>
  );
}
