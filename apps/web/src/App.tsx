import { useEffect, useState } from 'react';
import { NetworkView } from './network/NetworkView.tsx';
import { Overview } from './overview/Overview.tsx';
import { ScenarioView } from './scenario/ScenarioView.tsx';

type Route = 'overview' | 'network' | 'scenario';

function routeOf(hash: string): Route {
  if (hash.startsWith('#/network')) return 'network';
  if (hash.startsWith('#/scenario')) return 'scenario';
  return 'overview';
}

export function App() {
  const [route, setRoute] = useState<Route>(() => routeOf(window.location.hash));
  useEffect(() => {
    const onHash = () => setRoute(routeOf(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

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
        </nav>
      </header>

      <main id="main">
        {route === 'network' ? (
          <NetworkView />
        ) : route === 'scenario' ? (
          <ScenarioView />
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
