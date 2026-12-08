import { api } from '../auth/api.ts';
import { ScenarioResponse } from '@resmap/shared';
import { useEffect, useRef, useState } from 'react';
import { countryName } from '../overview/origins.ts';
import { FlowView } from './FlowView.tsx';
import { GapChart } from './GapChart.tsx';
import { MATERIAL_NAME, materialOrder, reportedSites, type Scenario } from './model.ts';
import { SurvivalChart } from './SurvivalChart.tsx';
import styles from './Scenario.module.css';

interface Form {
  origin: string;
  remaining: number;
  duration: number | null;
  rule: 'pro_rata' | 'priority';
  reexports: 'adjust' | 'direct_only';
  substitutes: boolean;
  horizon: number;
}

const DEFAULT: Form = {
  origin: 'CN',
  remaining: 0,
  duration: null,
  rule: 'pro_rata',
  reexports: 'adjust',
  substitutes: true,
  horizon: 52,
};

const published = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' });

async function parse(res: Response): Promise<Scenario> {
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `The API answered ${res.status}.`);
  }
  const parsed = ScenarioResponse.safeParse(await res.json());
  if (!parsed.success) throw new Error('The API sent a result without valid provenance.');
  return parsed.data;
}

/**
 * A prefill from an alert (SPEC C6): #/scenario?origin=CN&remaining=0.4&from=stated.
 * Only the origin and the remaining share; everything else keeps its default.
 */
export function prefillFromHash(hash: string): { form: Form; from: 'stated' | 'assumed' } | null {
  const m = /^#\/scenario\?(.*)$/.exec(hash);
  if (!m) return null;
  const q = new URLSearchParams(m[1]);
  const origin = q.get('origin') ?? '';
  const remaining = Number(q.get('remaining'));
  if (!/^[A-Z]{2}$/.test(origin) || !(remaining >= 0 && remaining <= 1)) return null;
  return {
    form: { ...DEFAULT, origin, remaining },
    from: q.get('from') === 'stated' ? 'stated' : 'assumed',
  };
}

/** Reopens a stored run when the address names one (#/scenario/<id>). */
function idFromHash(): string | null {
  const m = /^#\/scenario\/([0-9a-f-]{36})$/.exec(window.location.hash);
  return m ? m[1]! : null;
}

export function ScenarioView() {
  const [prefill] = useState(() => prefillFromHash(window.location.hash));
  const [form, setForm] = useState<Form>(prefill?.form ?? DEFAULT);
  const [scenario, setScenario] = useState<Scenario | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [week, setWeek] = useState(0);
  const [playing, setPlaying] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    const id = idFromHash();
    if (!id) return;
    const controller = new AbortController();
    api(`/api/scenarios/${id}`, { signal: controller.signal })
      .then(parse)
      .then((s) => {
        setScenario(s);
        setWeek(0);
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : 'Request failed.');
      });
    return () => controller.abort();
  }, []);

  useEffect(
    () => () => {
      if (timer.current) window.clearInterval(timer.current);
    },
    [],
  );

  async function run() {
    setBusy(true);
    setError(null);
    try {
      const res = await api('/api/scenarios', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          shock: {
            origin: form.origin,
            remaining: form.remaining,
            fromWeek: 0,
            weeks: form.duration,
          },
          rule: form.rule,
          reexports: form.reexports,
          substitutes: form.substitutes,
          horizon: form.horizon,
        }),
      });
      const s = await parse(res);
      setScenario(s);
      setWeek(0);
      window.history.replaceState(null, '', `#/scenario/${s.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed.');
    } finally {
      setBusy(false);
    }
  }

  function togglePlay() {
    if (!scenario) return;
    if (timer.current) {
      window.clearInterval(timer.current);
      timer.current = null;
      setPlaying(false);
      return;
    }
    setPlaying(true);
    timer.current = window.setInterval(() => {
      setWeek((w) => {
        if (w >= scenario.assumptions.horizon - 1) {
          if (timer.current) window.clearInterval(timer.current);
          timer.current = null;
          setPlaying(false);
          return w;
        }
        return w + 1;
      });
    }, 350);
  }

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const horizon = scenario?.assumptions.horizon ?? form.horizon;

  return (
    <section aria-labelledby="scenario-h">
      <h2 id="scenario-h">Scenario: if supply fails, when does it hit and who can step in?</h2>
      <p className={styles.lede}>
        Germany&apos;s gallium supply, simulated week by week from the last 12 months of real
        imports. The plants and the wafer and amplifier steps are <strong>synthetic</strong>. Every
        result is a model output with a range, and the run is stored so it can be reopened and
        reproduced.
      </p>

      {prefill && (
        <p className={styles.lede} role="status">
          Prefilled from an alert: supply from {countryName(prefill.form.origin)}, with{' '}
          {prefill.from === 'stated'
            ? `${Math.round(prefill.form.remaining * 100)}% still arriving, as the item states.`
            : 'nothing arriving: the item states no share, so this assumes a full stop.'}{' '}
          Change either before running.
        </p>
      )}

      <form
        className={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <label>
          Supply stops from{' '}
          <select value={form.origin} onChange={(e) => set('origin', e.target.value)}>
            {[...new Set(['CN', 'RU', 'JP', 'TW', 'CA', 'US', form.origin])].map((c) => (
              <option key={c} value={c}>
                {countryName(c)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Still arriving{' '}
          <select value={form.remaining} onChange={(e) => set('remaining', Number(e.target.value))}>
            <option value={0}>nothing (full stop)</option>
            <option value={0.5}>half</option>
            {form.remaining !== 0 && form.remaining !== 0.5 && (
              <option value={form.remaining}>{Math.round(form.remaining * 100)}%</option>
            )}
          </select>
        </label>
        <label>
          For{' '}
          <select
            value={form.duration ?? 'all'}
            onChange={(e) =>
              set('duration', e.target.value === 'all' ? null : Number(e.target.value))
            }
          >
            <option value="all">the whole horizon</option>
            <option value={8}>8 weeks</option>
            <option value={26}>26 weeks</option>
          </select>
        </label>
        <fieldset className={styles.segmented}>
          <legend>When a market runs short</legend>
          <label>
            <input
              type="radio"
              name="rule"
              checked={form.rule === 'pro_rata'}
              onChange={() => set('rule', 'pro_rata')}
            />
            Pro rata
          </label>
          <label>
            <input
              type="radio"
              name="rule"
              checked={form.rule === 'priority'}
              onChange={() => set('rule', 'priority')}
            />
            Defence first
          </label>
        </fieldset>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={form.reexports === 'adjust'}
            onChange={(e) => set('reexports', e.target.checked ? 'adjust' : 'direct_only')}
          />
          Trace re-exports via EU members
        </label>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={form.substitutes}
            onChange={(e) => set('substitutes', e.target.checked)}
          />
          Substitute supply
        </label>
        <button type="submit" className={styles.run} disabled={busy}>
          {busy ? 'Running…' : 'Run scenario'}
        </button>
      </form>

      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}

      {scenario && (
        <>
          <p className={styles.runMeta}>
            Run <code>{scenario.id.slice(0, 8)}</code> · data as of{' '}
            {published.format(new Date(scenario.asOf))} · baseline {scenario.baselineMonths[0]} to{' '}
            {scenario.baselineMonths.at(-1)} · {scenario.engineVersion} · this address reopens it
          </p>

          <div className={styles.timeline}>
            <label htmlFor="week">
              Week <strong>{week}</strong> of {horizon}
            </label>
            <input
              id="week"
              type="range"
              min={0}
              max={horizon - 1}
              value={week}
              onChange={(e) => setWeek(Number(e.target.value))}
            />
            <button type="button" className={styles.play} onClick={togglePlay}>
              {playing ? 'Pause' : 'Play'}
            </button>
          </div>

          <div className={styles.grid}>
            <section className={styles.panel} aria-labelledby="v1">
              <h3 id="v1">1 · Who depends: flow by step, week {week}</h3>
              <FlowView scenario={scenario} week={week} />
            </section>
            <section className={styles.panel} aria-labelledby="v2">
              <h3 id="v2">2 · When it hits, who recovers</h3>
              <SurvivalChart scenario={scenario} week={week} />
            </section>
            <section className={styles.panel} aria-labelledby="v3">
              <h3 id="v3">3 · How big</h3>
              {materialOrder(scenario).map((m) => (
                <div key={m}>
                  <h4 className={styles.groupHead}>{MATERIAL_NAME[m] ?? m}</h4>
                  <GapChart scenario={scenario} week={week} material={m} />
                </div>
              ))}
            </section>
          </div>

          <details className={styles.assumptions}>
            <summary>Assumptions and limits of this run</summary>
            <ul>
              <li>
                Shock: {countryName(scenario.assumptions.shock.origin)},{' '}
                {scenario.assumptions.shock.remaining === 0
                  ? 'full stop'
                  : `${scenario.assumptions.shock.remaining * 100}% still arriving`}
                , from week {scenario.assumptions.shock.fromWeek}
                {scenario.assumptions.shock.weeks
                  ? ` for ${scenario.assumptions.shock.weeks} weeks`
                  : ' to the horizon'}
                .
              </li>
              <li>Weekly baseline: the mean of the last 12 loaded months of real imports.</li>
              <li>
                Re-exports:{' '}
                {scenario.assumptions.reexports === 'adjust'
                  ? 'traced one step via each member’s own imports (inferred)'
                  : 'direct imports only'}
                .
              </li>
              <li>
                Stock: a site&rsquo;s own count, where its company reported one on the corporate
                platform and consented to its use here (synthetic stand-in); its range is ±5% when
                fresh and widens with the square root of its age, and a count older than 13 weeks is
                not used.{' '}
                {reportedSites(scenario).length > 0
                  ? `Reported in this run: ${reportedSites(scenario).join(', ')}. `
                  : 'No site has a reported count in this run. '}
                Otherwise assumed: 4 weeks of cover per site, 3 for unattributed buyers, unless set
                otherwise, with ranges from 0.7× and 1.3× stock.
              </li>
              {scenario.assumptions.substitutes && (
                <li>
                  Substitutes:{' '}
                  {scenario.substitutes
                    .map(
                      (x) =>
                        `${x.countries.map(countryName).join(', ')} (${x.idle ? 'idle capacity, from week ' : 'spare capacity, from week '}${x.startWeek}; Germany's share ${Math.round(x.share.p50 * 100)}%)`,
                    )
                    .join('; ')}
                  . Qualification: semiconductors 8 weeks, defence 16, others 4. Trade restrictions
                  on particular sources are not modelled.
                </li>
              )}
              <li>
                Not modelled: exports, the EU as a whole, companies with several sites, optimised
                allocation.
              </li>
            </ul>
          </details>
        </>
      )}
    </section>
  );
}
