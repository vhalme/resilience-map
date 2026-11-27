import { Overview } from './overview/Overview.tsx';

export function App() {
  return (
    <div className="layout">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="site-header">
        <h1>Resilience Map</h1>
        <p>Proof of concept · real public data; synthetic values are marked</p>
      </header>

      <main id="main">
        <Overview />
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
