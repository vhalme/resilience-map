import { importsInto, type MarketImports, type TradeFlow } from '@resmap/domain';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { ObservationReader } from '../reader.ts';
import { toQuantity } from '../quantity.ts';
import {
  ErrorResponse,
  ImportsQuery,
  ImportsResponse,
  ImportsSeriesQuery,
  ImportsSeriesResponse,
  MarketParams,
} from '../contracts.ts';

const FIELD = { volume: 'volume', value: 'trade_value' } as const;
/** The source whose loaded months define coverage for trade between markets */
const TRADE_SOURCE = 'eurostat-comext';

/** 'YYYY-MM' -> 'YYYY-MM-01' */
const firstDay = (month: string) => `${month}-01`;

export function registerMarketRoutes(app: FastifyInstance, reader: ObservationReader): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  async function flows(
    material: string,
    measure: keyof typeof FIELD,
    fromMonth: string,
    toMonth: string,
    asOf: string | undefined,
  ): Promise<Map<string, TradeFlow[]>> {
    const observations = await reader.tradeFlows({
      material,
      field: FIELD[measure],
      fromMonth: firstDay(fromMonth),
      toMonth: firstDay(toMonth),
      asOf: asOf ? new Date(asOf) : new Date(),
    });
    const byMonth = new Map<string, TradeFlow[]>();
    for (const o of observations) {
      const month = o.period_start.slice(0, 7);
      const { origin, destination } = reader.parseTradeEdge(o.subject_id);
      const value = toQuantity(o, (await reader.sourceName(o.source_id)) ?? o.source_id);
      byMonth.set(month, [...(byMonth.get(month) ?? []), { origin, destination, value }]);
    }
    return byMonth;
  }

  typed.get(
    '/api/markets/:market/:material/imports',
    {
      schema: {
        params: MarketParams,
        querystring: ImportsQuery,
        response: { 200: ImportsResponse, 404: ErrorResponse },
      },
    },
    async (req, reply) => {
      const { market, material } = req.params;
      const { month, measure, asOf } = req.query;
      const result = importsInto(
        market,
        (await flows(material, measure, month, month, asOf)).get(month) ?? [],
      );
      if (!result)
        return reply
          .code(404)
          .send({ error: `no ${material} imports into ${market} known for ${month}` });
      return { market, material, month, measure, ...present(result) };
    },
  );

  typed.get(
    '/api/markets/:market/:material/imports/series',
    {
      schema: {
        params: MarketParams,
        querystring: ImportsSeriesQuery,
        response: { 200: ImportsSeriesResponse },
      },
    },
    async (req) => {
      const { market, material } = req.params;
      const { from, to, measure, asOf } = req.query;
      const byMonth = await flows(material, measure, from, to, asOf);
      const covered = await reader.coveredMonths({
        sourceId: TRADE_SOURCE,
        material,
        fromMonth: firstDay(from),
        toMonth: firstDay(to),
        asOf: asOf ? new Date(asOf) : new Date(),
      });
      const months = monthRange(from, to).map((month) => {
        const result = importsInto(market, byMonth.get(month) ?? []);
        // Trade rows prove a month is loaded even where no coverage record exists yet.
        const isCovered = covered.has(month) || byMonth.has(month);
        return result
          ? { month, covered: true, total: result.total, byOrigin: present(result).byOrigin }
          : { month, covered: isCovered, total: null, byOrigin: [] };
      });
      return { market, material, measure, months };
    },
  );
}

function present(r: MarketImports) {
  const share = new Map(r.shares.map((s) => [s.origin, s.share]));
  return {
    total: r.total,
    byOrigin: r.byOrigin.map((f) => ({
      origin: f.origin,
      value: f.value,
      share: share.get(f.origin)!,
    })),
    top: r.top,
    hhi: r.hhi,
  };
}

export function monthRange(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split('-').map(Number) as [number, number];
  const [ey, em] = to.split('-').map(Number) as [number, number];
  while (y < ey || (y === ey && m <= em)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    [y, m] = m === 12 ? [y + 1, 1] : [y, m + 1];
    if (out.length > 240) throw new Error('range longer than 20 years');
  }
  return out;
}
