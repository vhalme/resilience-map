import type { CountryNode, GraphEdge, GraphNode, Observation, StockObservation } from '@resmap/db';
import {
  customerShare,
  materialStages,
  originShares,
  rampSchedule,
  siteStock,
  STOCK_HIGH,
  STOCK_LOW,
  STOCK_RULE,
  type SiteStock,
  type TracedShare,
  simulateWithBounds,
  spread,
  type BoundsRun,
  type SimInflow,
  type SimInput,
  type SimMarket,
  type SimSite,
} from '@resmap/domain';
import type { Quantity, ScenarioRequestBody, ScenarioResponseBody } from '@resmap/shared';

/**
 * Builds a scenario from the stored network, runs it with bounds, and shapes the result
 * (SPEC C2). Everything a run depends on is in `ScenarioData` plus the request, so the
 * same data and request always give the same result (reproducibility, principle 7).
 */

/** @2: a site's stock comes from its consented reading where there is one (SPEC C2a) */
export const ENGINE_VERSION = 'scenario-engine@2';
const TRADE_SOURCE = 'eurostat-comext';
const BASELINE_MONTHS = 12;
const DEFAULT_STOCK_WEEKS = 4;
const DEFAULT_UNATTRIBUTED_WEEKS = 3;
/** weeks before a buyer may use gallium from a new source, by sector (SPEC C3, minimal) */
const DEFAULT_QUALIFICATION_WEEKS: Record<string, number> = { semiconductors: 8, defence: 16 };
const FALLBACK_QUALIFICATION_WEEKS = 4;
/** ramp-up defaults: a producing source ships sooner than idle capacity restarting */
const RAMP = { producing: { start: 4, weeks: 8 }, idle: { start: 26, weeks: 26 } };

export interface ScenarioData {
  graph: { nodes: CountryNode[]; edges: GraphEdge[]; foreign: GraphNode[] };
  links: { from: string; to: string }[];
  /** first days of the baseline months, oldest first */
  months: string[];
  /** volume observations for the graph's edges in those months */
  volumes: Observation[];
  /** all trade between markets in those months, for tracing re-exports */
  trade: Observation[];
  /** newest production and capacity per producing node (USGS), for substitution */
  capacity: Observation[];
  /** the latest stock reading per site known at the run date (SPEC C2a) */
  stock: StockObservation[];
  /** the run date: readings age relative to it */
  asOf: Date;
}

export interface ScenarioSource {
  latestNodeValues(q: { material: string; fields: string[]; asOf?: Date }): Promise<Observation[]>;
  tradeFlows(q: {
    material: string;
    field: 'volume' | 'trade_value';
    fromMonth: string;
    toMonth: string;
    asOf?: Date;
  }): Promise<Observation[]>;
  countryGraph(country: string): Promise<ScenarioData['graph']>;
  materialLinks(): Promise<{ from: string; to: string }[]>;
  latestSiteStock(q: { material: string; asOf: Date }): Promise<StockObservation[]>;
  latestCoveredMonths(q: {
    sourceId: string;
    material: string;
    n: number;
    asOf?: Date;
  }): Promise<string[]>;
  latestForMonths(q: {
    subjectIds: string[];
    field: string;
    fromMonth: string;
    toMonth: string;
    asOf?: Date;
  }): Promise<Observation[]>;
}

export async function loadScenarioData(
  src: ScenarioSource,
  req: ScenarioRequestBody,
  asOf: Date,
): Promise<ScenarioData> {
  const graph = await src.countryGraph(req.country);
  const links = await src.materialLinks();
  const months = await src.latestCoveredMonths({
    sourceId: TRADE_SOURCE,
    material: req.material,
    n: BASELINE_MONTHS,
    asOf,
  });
  if (months.length === 0)
    throw new Error(`no ${req.material} data loaded as of ${asOf.toISOString()}`);
  const volumes = await src.latestForMonths({
    subjectIds: graph.edges.map((e) => e.id),
    field: 'volume',
    fromMonth: months[0]!,
    toMonth: months.at(-1)!,
    asOf,
  });
  const trade = await src.tradeFlows({
    material: req.material,
    field: 'volume',
    fromMonth: months[0]!,
    toMonth: months.at(-1)!,
    asOf,
  });
  const capacity = await src.latestNodeValues({
    material: req.material,
    fields: ['capacity', 'production'],
    asOf,
  });
  const stock = await src.latestSiteStock({ material: req.material, asOf });
  return { graph, links, months, volumes, trade, capacity, stock, asOf };
}

interface SubstituteSource {
  id: string;
  countries: string[];
  spareYearly: number;
  share: number;
  shareMethod: 'existing_customers' | 'demand_share';
  idle: boolean;
  startWeek: number;
  rampWeeks: number;
  confidence: number;
}

interface Built {
  input: SimInput;
  names: Map<
    string,
    { name: string; kind: 'site' | 'unattributed'; sector: string | null; synthetic: boolean }
  >;
  marketMaterial: Map<string, string>;
  inflowOrigin: Map<string, string>;
  originShare: Map<string, TracedShare>;
  substitutes: SubstituteSource[];
  /** weekly baseline per edge, kg */
  weekly: Map<string, number>;
  syntheticEdges: Set<string>;
  confidence: number;
  /** each simulated site's starting stock: a reading under the rule, or the assumption */
  stock: Map<string, { choice: SiteStock; assumedWeeks: number; observation?: StockObservation }>;
}

/** Simulation input from the stored network: 12-month mean volumes as weekly baselines. */
export function buildInput(data: ScenarioData, req: ScenarioRequestBody): Built {
  const { graph, months, volumes } = data;
  // A covered month without an observation for a trade edge means nothing was traded:
  // the mean over all baseline months counts it as zero.
  const sums = new Map<string, number>();
  for (const o of volumes) sums.set(o.subject_id, (sums.get(o.subject_id) ?? 0) + o.p50);
  const weekly = new Map(
    graph.edges.map((e) => [e.id, (((sums.get(e.id) ?? 0) / months.length) * 12) / 52]),
  );
  const syntheticEdges = new Set(graph.edges.filter((e) => e.synthetic).map((e) => e.id));
  const confidence = volumes.length ? Math.min(...volumes.map((o) => o.trust)) : 0;

  const markets = graph.nodes.filter((n) => n.kind === 'market');
  const marketIds = new Set(markets.map((m) => m.id));
  const stages = materialStages(
    [
      ...new Set([
        ...markets.map((m) => m.material_id!),
        ...data.links.flatMap((l) => [l.from, l.to]),
      ]),
    ],
    data.links,
  );
  const simMarkets: SimMarket[] = markets.map((m) => ({
    id: m.id,
    stage: stages.get(m.material_id!) ?? 0,
    stock: 0,
  }));
  const marketMaterial = new Map(markets.map((m) => [m.id, m.material_id!]));

  const foreignCountry = new Map(graph.foreign.map((n) => [n.id, n.country]));
  const inflows: SimInflow[] = graph.edges
    .filter(
      (e) => e.kind === 'trade' && marketIds.has(e.to_node) && foreignCountry.has(e.from_node),
    )
    .map((e) => ({ id: e.id, to: e.to_node, weekly: weekly.get(e.id) ?? 0 }));
  const inflowOrigin = new Map(
    inflows.map((f) => [
      f.id,
      foreignCountry.get(graph.edges.find((e) => e.id === f.id)!.from_node)!,
    ]),
  );

  const stockWeeks = (key: string, fallback: number) => req.stockWeeks[key] ?? fallback;
  const readings = data.stock.map((o) => ({
    id: String(o.id),
    siteId: o.subject_id,
    kg: o.p50,
    asOf: o.period_start,
    receivedAt: new Date(o.received_at),
    trust: o.trust,
  }));
  const stock: Built['stock'] = new Map();
  const names: Built['names'] = new Map();
  const sites: SimSite[] = [];
  for (const s of graph.nodes.filter((n) => n.kind === 'site')) {
    const draw = graph.edges.find((e) => e.kind === 'draw' && e.to_node === s.id);
    if (!draw) continue; // a site without a known input can't be simulated
    const output = graph.edges.find(
      (e) => e.kind === 'output' && e.from_node === s.id && marketIds.has(e.to_node),
    );
    const demand = weekly.get(draw.id) ?? 0;
    const assumedWeeks = stockWeeks(s.sector_id ?? '', DEFAULT_STOCK_WEEKS);
    const choice = siteStock(s.id, readings, data.asOf);
    const observation =
      choice.kind === 'reported' || choice.reason === 'too_old'
        ? data.stock.find((o) => String(o.id) === choice.reading.id)
        : undefined;
    stock.set(s.id, { choice, assumedWeeks, ...(observation ? { observation } : {}) });
    sites.push({
      id: s.id,
      drawsFrom: draw.from_node,
      demand,
      ...(choice.kind === 'reported'
        ? { stock: choice.kg, stockLow: choice.low, stockHigh: choice.high }
        : { stock: demand * assumedWeeks }),
      priority: s.sector_priority ?? false,
      outputTo: output?.to_node,
    });
    names.set(s.id, { name: s.name, kind: 'site', sector: s.sector_name, synthetic: s.synthetic });
  }

  // Unattributed buyers: whatever enters a market that no known site draws.
  for (const m of markets) {
    const into = graph.edges
      .filter((e) => e.to_node === m.id)
      .reduce((a, e) => a + (weekly.get(e.id) ?? 0), 0);
    const known = sites.filter((s) => s.drawsFrom === m.id).reduce((a, s) => a + s.demand, 0);
    const demand = Math.max(0, into - known);
    if (demand <= 0) continue;
    const id = `unattributed:${m.id}`;
    sites.push({
      id,
      drawsFrom: m.id,
      demand,
      stock: demand * stockWeeks('unattributed', DEFAULT_UNATTRIBUTED_WEEKS),
      priority: false,
    });
    // Derived from the known draws: synthetic if any of them is.
    const fromSynthetic = sites.some((x) => x.drawsFrom === m.id && names.get(x.id)?.synthetic);
    names.set(id, {
      name: 'Unattributed buyers',
      kind: 'unattributed',
      sector: null,
      synthetic: fromSynthetic,
    });
  }

  // Share of each supplier's flow traced to the shocked origin (re-exports, option B).
  const totals = data.trade.map((o) => {
    const [from, to] = o.subject_id.split('->');
    return { origin: from!.split(':')[1]!, destination: to!.split(':')[1]!, kg: o.p50 };
  });
  const traced = originShares(totals, [...new Set(inflowOrigin.values())], req.shock.origin);
  const none: TracedShare = { share: 0, method: 'none' };
  const originShare = new Map(
    inflows.map((f) => {
      const exporter = inflowOrigin.get(f.id)!;
      const direct = exporter === req.shock.origin;
      return [f.id, req.reexports === 'adjust' || direct ? traced.get(exporter)! : none];
    }),
  );
  const exposed = inflows
    .map((f) => ({ id: f.id, share: originShare.get(f.id)!.share }))
    .filter((f) => f.share > 0);

  // Substitute supply (C3): spare (capacity - production) or idle capacity elsewhere, the
  // focus country's share of it, arriving along a ramp; usable after qualification.
  const baseMarket = `market:${req.country}:${req.material}`;
  const substitutes: SubstituteSource[] = [];
  if (req.substitutes) {
    const bySubject = new Map<string, { capacity?: Observation; production?: Observation }>();
    for (const o of data.capacity) {
      const entry = bySubject.get(o.subject_id) ?? {};
      entry[o.field as 'capacity' | 'production'] = o;
      bySubject.set(o.subject_id, entry);
    }
    for (const [subject, v] of bySubject) {
      if (!v.capacity) continue;
      // "market:JP:gallium" -> [JP]; "countries:DE+HU+KZ+KR+UA:gallium" -> five countries
      const countries = subject.split(':')[1]!.split('+');
      if (countries.includes(req.shock.origin)) continue;
      const produced = v.production?.p50 ?? 0;
      const spareYearly = Math.max(0, v.capacity.p50 - produced);
      if (spareYearly <= 0) continue;
      const idle = produced === 0;
      // Idle capacity has no customers yet (any trade "from" those countries is re-export,
      // not production), so it is shared by demand; producing sources by past purchases.
      const { share, method } = customerShare(totals, idle ? [] : countries, req.country);
      const ramp = idle ? RAMP.idle : RAMP.producing;
      substitutes.push({
        id: `substitute:${subject}`,
        countries,
        spareYearly,
        share,
        shareMethod: method,
        idle,
        startWeek: ramp.start,
        rampWeeks: ramp.weeks,
        confidence: Math.min(v.capacity.trust, v.production?.trust ?? v.capacity.trust),
      });
    }
    for (const sub of substitutes) {
      inflows.push({
        id: sub.id,
        to: baseMarket,
        weekly: 0,
        substitute: true,
        schedule: rampSchedule(
          (sub.spareYearly * sub.share) / 52,
          sub.startWeek,
          sub.rampWeeks,
          req.horizon,
        ),
      });
    }
  }
  const qualification = (key: string) =>
    req.qualificationWeeks[key] ?? DEFAULT_QUALIFICATION_WEEKS[key] ?? FALLBACK_QUALIFICATION_WEEKS;
  const sitesQualified = sites.map((x) => {
    if (x.drawsFrom !== baseMarket) return x;
    const sector = x.id.startsWith('unattributed:')
      ? 'unattributed'
      : (graph.nodes.find((n) => n.id === x.id)?.sector_id ?? '');
    return { ...x, qualifiedFromWeek: qualification(sector) };
  });

  return {
    input: {
      markets: simMarkets,
      sites: sitesQualified,
      inflows,
      shock: {
        inflows: exposed,
        remaining: req.shock.remaining,
        fromWeek: req.shock.fromWeek,
        weeks: req.shock.weeks,
      },
      rule: req.rule,
      horizon: req.horizon,
    },
    names,
    marketMaterial,
    inflowOrigin,
    originShare,
    substitutes,
    weekly,
    syntheticEdges,
    confidence,
    stock,
  };
}

/** '2026-09-01' -> '2026-09-30' */
function monthEnd(firstDay: string): string {
  const d = new Date(`${firstDay}T00:00:00Z`);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
}

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Runs the scenario and shapes the result; deterministic for the same data and request. */
export function runScenario(
  data: ScenarioData,
  req: ScenarioRequestBody,
  meta: { id: string; asOf: Date },
): Omit<ScenarioResponseBody, 'id'> & { id: string } {
  const built = buildInput(data, req);
  const runs: BoundsRun = simulateWithBounds(built.input);
  // The same scenario without substitutes, for the "with / without" gap curve.
  const runsWithout: BoundsRun = req.substitutes
    ? simulateWithBounds({
        ...built.input,
        inflows: built.input.inflows.filter((f) => !f.substitute),
      })
    : runs;
  const start = meta.asOf.toISOString().slice(0, 10);
  const receivedAt = meta.asOf.toISOString();
  const source = { id: `rule:${ENGINE_VERSION}`, name: 'Scenario engine (v1)' };

  const q = (
    v: [number, number, number],
    unit: string,
    synthetic: boolean,
    week: number | null,
  ): Quantity => ({
    p10: v[0],
    p50: v[1],
    p90: v[2],
    unit,
    confidence: built.confidence,
    basis: 'inferred',
    synthetic,
    source,
    period:
      week === null
        ? { start: data.months[0]!, end: monthEnd(data.months.at(-1)!), fromSource: true }
        : { start: addDays(start, 7 * week), end: addDays(start, 7 * week + 6), fromSource: true },
    receivedAt,
  });
  const originShareQuantity = (inflowId: string): Quantity => {
    const t = built.originShare.get(inflowId)!;
    // A direct import is the origin by definition; a traced share is our inference.
    return {
      ...q([t.share, t.share, t.share], 'share', false, null),
      basis: t.method === 'direct' ? 'reported' : 'inferred',
    };
  };
  const siteValue = (week: number, id: string, field: 'received' | 'used' | 'short' | 'stock') =>
    spread(
      runs.central.weeks[week]!.sites[id]![field],
      runs.low.weeks[week]!.sites[id]![field],
      runs.high.weeks[week]!.sites[id]![field],
    );

  /** Where a site's stock at week 0 comes from (SPEC C2a): a reading, or the assumption. */
  const initialStock = (s: SimSite, synthetic: boolean) => {
    const st = built.stock.get(s.id);
    const c = st?.choice;
    const o = st?.observation;
    const age = (weeks: number) => Math.round(weeks * 10) / 10;
    if (c?.kind === 'reported' && o)
      return {
        kind: 'reported' as const,
        stock: {
          p10: c.low,
          p50: c.kg,
          p90: c.high,
          unit: 'kg',
          confidence: o.trust,
          basis: o.basis,
          synthetic: o.synthetic,
          source: { id: o.source_id, name: o.source_name },
          period: { start: o.period_start, end: o.period_end, fromSource: o.period_from_source },
          receivedAt: new Date(o.received_at).toISOString(),
        },
        rule: STOCK_RULE.version,
        reading: {
          observationId: String(o.id),
          asOf: o.period_start,
          ageWeeks: age(c.ageWeeks),
          consentRef: o.consent_ref,
          used: true,
        },
        note: null,
      };
    const weeks = st?.assumedWeeks ?? DEFAULT_UNATTRIBUTED_WEEKS;
    const tooOld = c?.kind === 'assumed' && c.reason === 'too_old' ? c : null;
    return {
      kind: 'assumed' as const,
      stock: {
        ...q([s.stock * STOCK_LOW, s.stock, s.stock * STOCK_HIGH], 'kg', synthetic, 0),
        source: { id: 'assumption:stock-weeks', name: `Assumption: ${weeks} weeks of cover` },
      },
      rule: 'assumption',
      reading:
        tooOld && o
          ? {
              observationId: String(o.id),
              asOf: o.period_start,
              ageWeeks: age(tooOld.ageWeeks),
              consentRef: o.consent_ref,
              used: false,
            }
          : null,
      note: tooOld
        ? `reading of ${tooOld.reading.asOf} too old (${age(tooOld.ageWeeks)} weeks; limit ${STOCK_RULE.maxAgeWeeks})`
        : null,
    };
  };

  const sites = built.input.sites.map((s) => {
    const info = built.names.get(s.id)!;
    const tts = [runs.central, runs.low, runs.high].map((r) => r.timeToSurvive[s.id] ?? null);
    const anyShort = tts.some((t) => t !== null);
    const asWeeks = tts.map((t) => t ?? req.horizon) as [number, number, number];
    // Recovery is only defined where a run ran short; one that never recovers counts as the
    // horizon (">= horizon").
    const ttr = [runs.central, runs.low, runs.high].map((r, i) =>
      tts[i] === null ? null : (r.timeToRecover[s.id] ?? req.horizon),
    );
    const ttrWeeks = ttr.map((t) => t ?? 0) as [number, number, number];
    return {
      id: s.id,
      name: info.name,
      kind: info.kind,
      market: s.drawsFrom,
      sector: info.sector,
      priority: s.priority,
      synthetic: info.synthetic,
      demand: q([s.demand, s.demand, s.demand], 'kg/week', info.synthetic, null),
      timeToSurvive: anyShort
        ? q(spread(asWeeks[0], asWeeks[1], asWeeks[2]), 'weeks', info.synthetic, null)
        : null,
      timeToRecover:
        ttr[0] === null
          ? null
          : q(spread(ttrWeeks[0], ttrWeeks[1], ttrWeeks[2]), 'weeks', info.synthetic, null),
      qualifiedFromWeek: s.qualifiedFromWeek ?? 0,
      initialStock: initialStock(s, info.synthetic),
      weeks: runs.central.weeks.map((w) => ({
        week: w.week,
        received: q(siteValue(w.week, s.id, 'received'), 'kg/week', info.synthetic, w.week),
        used: q(siteValue(w.week, s.id, 'used'), 'kg/week', info.synthetic, w.week),
        short: q(siteValue(w.week, s.id, 'short'), 'kg/week', info.synthetic, w.week),
        stock: q(siteValue(w.week, s.id, 'stock'), 'kg', info.synthetic, w.week),
      })),
    };
  });

  const syntheticMarket = (id: string) =>
    data.graph.edges.some((e) => e.to_node === id && built.syntheticEdges.has(e.id));
  const markets = built.input.markets.map((m) => ({
    id: m.id,
    material: built.marketMaterial.get(m.id)!,
    weeks: runs.central.weeks.map((w) => {
      const val = (f: 'supply' | 'demand' | 'substituteUsed') =>
        spread(
          w.markets[m.id]![f],
          runs.low.weeks[w.week]!.markets[m.id]![f],
          runs.high.weeks[w.week]!.markets[m.id]![f],
        );
      return {
        week: w.week,
        supply: q(val('supply'), 'kg/week', syntheticMarket(m.id), w.week),
        demand: q(
          val('demand'),
          'kg/week',
          syntheticMarket(m.id) || sites.some((s) => s.market === m.id && s.synthetic),
          w.week,
        ),
        substituteUsed: q(val('substituteUsed'), 'kg/week', false, w.week),
      };
    }),
  }));

  const substitutes = built.substitutes.map((sub) => {
    const flow = built.input.inflows.find((f) => f.id === sub.id)!;
    const inferred = (v: number, unit: string): Quantity => ({
      ...q([v, v, v], unit, false, null),
      confidence: sub.confidence,
      source: {
        id: 'usgs-mcs-2026',
        name: 'U.S. Geological Survey, MCS 2026 (capacity - production)',
      },
    });
    return {
      id: sub.id,
      countries: sub.countries,
      spareYearly: inferred(sub.spareYearly, 'kg/year'),
      share: { ...inferred(sub.share, 'share'), source },
      shareMethod: sub.shareMethod,
      startWeek: sub.startWeek,
      rampWeeks: sub.rampWeeks,
      idle: sub.idle,
      weeks: (flow.schedule ?? []).map((v, week) => ({
        week,
        available: q([v, v, v], 'kg/week', false, week),
      })),
    };
  });

  const materials = [...new Set(built.input.markets.map((m) => built.marketMaterial.get(m.id)!))];
  const gaps = materials.map((material) => {
    const users = sites.filter((s) => built.marketMaterial.get(s.market) === material);
    const curve = (r: BoundsRun) =>
      r.central.weeks.map((w) => {
        const sum = (run: BoundsRun['central']) =>
          users.reduce((a, s) => a + run.weeks[w.week]!.sites[s.id]!.short, 0);
        return {
          week: w.week,
          short: q(
            spread(sum(r.central), sum(r.low), sum(r.high)),
            'kg/week',
            users.some((s) => s.synthetic),
            w.week,
          ),
        };
      });
    return { material, weeks: curve(runs), weeksWithout: curve(runsWithout) };
  });

  return {
    id: meta.id,
    asOf: meta.asOf.toISOString(),
    engineVersion: ENGINE_VERSION,
    start,
    baselineMonths: data.months.map((m) => m.slice(0, 7)),
    assumptions: {
      country: req.country,
      material: req.material,
      shock: req.shock,
      rule: req.rule,
      horizon: req.horizon,
      stockWeeks: req.stockWeeks,
      reexports: req.reexports,
      substitutes: req.substitutes,
      qualificationWeeks: req.qualificationWeeks,
    },
    inflows: built.input.inflows
      .filter((f) => !f.substitute)
      .map((f) => {
        const w = built.weekly.get(f.id) ?? 0;
        return {
          id: f.id,
          origin: built.inflowOrigin.get(f.id)!,
          market: f.to,
          weekly: q([w, w, w], 'kg/week', false, null),
          shocked: (built.originShare.get(f.id)?.share ?? 0) > 0,
          originShare: originShareQuantity(f.id),
          shareMethod: built.originShare.get(f.id)!.method,
        };
      }),
    markets,
    sites,
    substitutes,
    gaps,
  };
}
