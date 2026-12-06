import { api } from '../auth/api.ts';
import { ImportsSeriesResponse } from '@resmap/shared';
import { useEffect, useMemo, useState } from 'react';
import { GALLIUM_EVENTS } from './events.ts';
import { ImportsChart } from './ImportsChart.tsx';
import { MonthDetail } from './MonthDetail.tsx';
import { SERIES, SERIES_COLOR, countryName } from './origins.ts';
import { formatMonth, toStacks, trimTrailingEmpty, type MonthStack } from './stack.ts';
import styles from './Overview.module.css';

const MARKETS = [
  'EU',
  'AT',
  'BE',
  'BG',
  'CY',
  'CZ',
  'DE',
  'DK',
  'EE',
  'ES',
  'FI',
  'FR',
  'GR',
  'HR',
  'HU',
  'IE',
  'IT',
  'LT',
  'LU',
  'LV',
  'MT',
  'NL',
  'PL',
  'PT',
  'RO',
  'SE',
  'SI',
  'SK',
];
const FROM = '2021-01';

function currentMonth(): string {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

const kg = new Intl.NumberFormat('en', { maximumFractionDigits: 0 });
const eur = new Intl.NumberFormat('en', {
  style: 'currency',
  currency: 'EUR',
  notation: 'compact',
  maximumFractionDigits: 1,
});

export function Overview() {
  const [market, setMarket] = useState('EU');
  const [measure, setMeasure] = useState<'volume' | 'value'>('volume');
  const [selected, setSelected] = useState<string | null>(null);
  // Each result remembers which request it answers; while it doesn't match the current
  // one, the view is loading. No state reset is needed when the market or measure changes.
  const [result, setResult] = useState<{
    key: string;
    stacks?: MonthStack[];
    error?: string;
  } | null>(null);
  const key = `${market}|${measure}`;
  const current = result?.key === key ? result : null;
  const stacks = current?.stacks ?? null;
  const error = current?.error ?? null;

  useEffect(() => {
    const controller = new AbortController();
    const requestKey = `${market}|${measure}`;
    const url = `/api/markets/${market}/gallium/imports/series?from=${FROM}&to=${currentMonth()}&measure=${measure}`;
    api(url, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok)
          return setResult({ key: requestKey, error: `The API answered ${res.status}.` });
        const parsed = ImportsSeriesResponse.safeParse(await res.json());
        if (!parsed.success) {
          return setResult({
            key: requestKey,
            error: 'The API sent values without valid provenance.',
          });
        }
        const s = trimTrailingEmpty(toStacks(parsed.data));
        setResult({ key: requestKey, stacks: s });
        setSelected((prev) =>
          prev && s.some((m) => m.month === prev) ? prev : (s.at(-1)?.month ?? null),
        );
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) {
          setResult({ key: requestKey, error: e instanceof Error ? e.message : 'Request failed.' });
        }
      });
    return () => controller.abort();
  }, [market, measure]);

  const format = useMemo(
    () =>
      measure === 'volume' ? (v: number) => `${kg.format(v)} kg` : (v: number) => eur.format(v),
    [measure],
  );

  const summary = useMemo(() => {
    const s = stacks?.find((m) => m.month === selected);
    if (!s) return '';
    if (!s.covered) return `${formatMonth(s.month)}: no data loaded.`;
    if (s.total === null) return `${formatMonth(s.month)}: no imports recorded.`;
    const parts = SERIES.filter((k) => s.values[k] > 0)
      .sort((a, b) => s.values[b] - s.values[a])
      .slice(0, 3)
      .map((k) => `${countryName(k)} ${format(s.values[k])}`);
    return `${formatMonth(s.month)}: total ${format(s.total)}; ${parts.join(', ')}.`;
  }, [stacks, selected, format]);

  const chartLabel = `Monthly gallium imports into ${countryName(market)} by origin, ${measure === 'volume' ? 'kilograms' : 'euros'}`;

  return (
    <section aria-labelledby="overview-h">
      <h2 id="overview-h">Gallium: where the EU&apos;s supply comes from</h2>
      <p className={styles.lede}>
        Imports of unwrought gallium and gallium powders (CN 8112 92 89), by origin and month. Real
        data from Eurostat; gallium scrap is not included because no trade code separates it.
      </p>

      <div className={styles.controls}>
        <label>
          Market{' '}
          <select value={market} onChange={(e) => setMarket(e.target.value)}>
            {MARKETS.map((m) => (
              <option key={m} value={m}>
                {m === 'EU' ? 'European Union (imports from outside the EU)' : countryName(m)}
              </option>
            ))}
          </select>
        </label>
        <fieldset className={styles.segmented}>
          <legend>Measure</legend>
          {(['volume', 'value'] as const).map((m) => (
            <label key={m}>
              <input
                type="radio"
                name="measure"
                value={m}
                checked={measure === m}
                onChange={() => setMeasure(m)}
              />
              {m === 'volume' ? 'Quantity (kg)' : 'Value (EUR)'}
            </label>
          ))}
        </fieldset>
      </div>

      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!error && !stacks && <p role="status">Loading…</p>}
      {stacks && stacks.length === 0 && <p>No imports recorded for this market.</p>}

      {stacks && stacks.length > 0 && (
        <>
          <ul className={styles.legend} aria-label="Origins">
            {SERIES.map((k) => (
              <li key={k}>
                <i style={{ background: SERIES_COLOR[k] }} aria-hidden="true" />
                {countryName(k)}
              </li>
            ))}
            {stacks.some((s) => !s.covered) && (
              <li>
                <i className={styles.noData} aria-hidden="true" />
                No data loaded
              </li>
            )}
          </ul>
          <ImportsChart
            stacks={stacks}
            format={format}
            selected={selected}
            onSelect={setSelected}
            label={chartLabel}
          />
          <p className={styles.srOnly} aria-live="polite">
            {summary}
          </p>
          <ul className={styles.events}>
            {GALLIUM_EVENTS.map((e) => (
              <li key={e.month}>
                <b>{formatMonth(e.month)}</b> {e.label}. <span>{e.source}</span>
              </li>
            ))}
          </ul>
          <details className={styles.tableView}>
            <summary>Show the data as a table</summary>
            <table className={styles.table}>
              <caption>{chartLabel}</caption>
              <thead>
                <tr>
                  <th scope="col">Month</th>
                  {SERIES.map((k) => (
                    <th key={k} scope="col" className={styles.num}>
                      {countryName(k)}
                    </th>
                  ))}
                  <th scope="col" className={styles.num}>
                    Total
                  </th>
                </tr>
              </thead>
              <tbody>
                {stacks.map((s) => (
                  <tr key={s.month}>
                    <th scope="row">{formatMonth(s.month)}</th>
                    {SERIES.map((k) => (
                      <td key={k} className={styles.num}>
                        {s.values[k] ? format(s.values[k]) : '–'}
                      </td>
                    ))}
                    <td className={styles.num}>
                      {!s.covered ? 'no data' : s.total === null ? '0' : format(s.total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
          {selected && (
            <MonthDetail
              market={market}
              month={selected}
              measure={measure}
              format={format}
              covered={stacks.find((s) => s.month === selected)?.covered ?? false}
            />
          )}
        </>
      )}
    </section>
  );
}
