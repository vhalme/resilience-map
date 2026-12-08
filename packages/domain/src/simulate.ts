/**
 * Weekly shock simulation (SPEC C2). Pure: the same input always gives the same output.
 *
 * Each week, markets are processed in material-stage order:
 * 1. A market's supply = its inflows from outside the simulated set (trade, possibly
 *    shocked) + this week's output of sites feeding it + stock held in the market.
 * 2. The supply is shared among the sites drawing from it by the sharing rule. What is not
 *    drawn stays in the market as stock.
 * 3. A site uses what it receives plus its own stock, up to its weekly demand; what is
 *    missing is its shortfall. Its output (used x yield) feeds its output market the same
 *    week, so a loss travels down the steps.
 *
 * Unattributed buyers are passed in as ordinary sites (`unattributed:<market>`): they are
 * real demand and share losses like everyone else.
 *
 * Simplifications, by design for the PoC: sites never restock above their opening stock;
 * a site's output is limited by its one input (content basis); no substitution here (C3
 * adds supply as extra inflows).
 */

export type SharingRule = 'pro_rata' | 'priority';

export interface SimMarket {
  id: string;
  /** material stage: markets are processed in this order */
  stage: number;
  /** stock held in the market at week 0 (traders, reserves), kg */
  stock?: number;
}

export interface SimSite {
  id: string;
  drawsFrom: string;
  /** weekly demand, kg */
  demand: number;
  /** stock at week 0, kg */
  stock: number;
  /**
   * Stock at week 0 in the low and high runs, when the site has its own bounds (a reported
   * reading, SPEC C2a); otherwise the runs scale `stock` by STOCK_LOW and STOCK_HIGH.
   */
  stockLow?: number;
  stockHigh?: number;
  priority: boolean;
  outputTo?: string;
  /** output per unit used (gallium content basis: 1) */
  yield?: number;
  /**
   * First week this buyer may use substitute supply (qualification, SPEC C3); default 0.
   * Supply from its usual sources is usable at once.
   */
  qualifiedFromWeek?: number;
}

/** Supply into a market from outside the simulated set, e.g. imports from China. */
export interface SimInflow {
  id: string;
  to: string;
  /** baseline weekly volume, kg */
  weekly: number;
  /**
   * Substitute supply (SPEC C3): arrives by `schedule` (kg per week, from week 0) instead of
   * `weekly`, is not hit by the shock, and is usable only by qualified buyers.
   */
  substitute?: boolean;
  schedule?: readonly number[];
}

export interface Shock {
  /**
   * Inflows affected, each with the share of it that comes from the shocked origin: 1 for
   * direct imports from the origin, less for re-exports (e.g. a member state passing on
   * part of what it bought from the origin).
   */
  inflows: readonly { id: string; share: number }[];
  /** share of the origin's supply that still arrives while the shock lasts: 0 = stopped */
  remaining: number;
  fromWeek: number;
  /** null: lasts to the horizon */
  weeks: number | null;
}

export interface SimInput {
  markets: readonly SimMarket[];
  sites: readonly SimSite[];
  inflows: readonly SimInflow[];
  shock: Shock | null;
  rule: SharingRule;
  horizon: number;
}

export interface SiteWeek {
  received: number;
  used: number;
  short: number;
  stock: number;
}

export interface MarketWeek {
  supply: number;
  demand: number;
  /** left in the market after the draws (becomes next week's market stock) */
  leftover: number;
  /** substitute supply that arrived or was waiting this week */
  substituteSupply: number;
  /** substitute supply drawn by qualified buyers */
  substituteUsed: number;
}

export interface SimWeek {
  week: number;
  sites: Record<string, SiteWeek>;
  markets: Record<string, MarketWeek>;
}

export interface SimResult {
  weeks: SimWeek[];
  /** first week a site is short by more than 1% of its demand; null if never */
  timeToSurvive: Record<string, number | null>;
  /** first week after that in which it is no longer short; null if not within the horizon */
  timeToRecover: Record<string, number | null>;
}

const SHORT_THRESHOLD = 0.01;

/** Share of an inflow that still arrives: the part from the origin shrinks to `remaining`. */
export function arriving(shareFromOrigin: number, remaining: number): number {
  return 1 - shareFromOrigin * (1 - remaining);
}

export function simulate(input: SimInput): SimResult {
  validate(input);
  const markets = [...input.markets].sort((a, b) => a.stage - b.stage || a.id.localeCompare(b.id));
  const siteStock = new Map(input.sites.map((s) => [s.id, s.stock]));
  const marketStock = new Map(input.markets.map((m) => [m.id, m.stock ?? 0]));
  // Substitute supply waits in its own pool: only qualified buyers may draw on it.
  const substituteStock = new Map(input.markets.map((m) => [m.id, 0]));
  const exposed = new Map((input.shock?.inflows ?? []).map((f) => [f.id, f.share]));
  const weeks: SimWeek[] = [];

  for (let week = 0; week < input.horizon; week++) {
    const active =
      input.shock !== null &&
      week >= input.shock.fromWeek &&
      (input.shock.weeks === null || week < input.shock.fromWeek + input.shock.weeks);
    const outputs = new Map<string, number>(); // market -> this week's output into it
    const sites: Record<string, SiteWeek> = {};
    const marketWeeks: Record<string, MarketWeek> = {};

    for (const m of markets) {
      const inflow = input.inflows
        .filter((f) => f.to === m.id && !f.substitute)
        .reduce(
          (a, f) =>
            a + f.weekly * (active ? arriving(exposed.get(f.id) ?? 0, input.shock!.remaining) : 1),
          0,
        );
      const supply = inflow + (outputs.get(m.id) ?? 0) + marketStock.get(m.id)!;
      const buyers = input.sites.filter((s) => s.drawsFrom === m.id);
      const demand = buyers.reduce((a, s) => a + s.demand, 0);
      const shares = allocate(supply, buyers, input.rule);
      const drawn = [...shares.values()].reduce((a, v) => a + v, 0);
      marketStock.set(m.id, supply - drawn);

      // Substitute supply, then, to qualified buyers for what they still lack.
      const substituteSupply =
        substituteStock.get(m.id)! +
        input.inflows
          .filter((f) => f.to === m.id && f.substitute)
          .reduce((a, f) => a + (f.schedule?.[week] ?? 0), 0);
      const qualified = buyers
        .filter((s) => week >= (s.qualifiedFromWeek ?? 0))
        .map((s) => ({ id: s.id, priority: s.priority, demand: s.demand - shares.get(s.id)! }));
      const extra = allocate(substituteSupply, qualified, input.rule);
      const substituteUsed = [...extra.values()].reduce((a, v) => a + v, 0);
      substituteStock.set(m.id, substituteSupply - substituteUsed);
      marketWeeks[m.id] = {
        supply,
        demand,
        leftover: supply - drawn,
        substituteSupply,
        substituteUsed,
      };

      for (const s of buyers) {
        const received = shares.get(s.id)! + (extra.get(s.id) ?? 0);
        const available = received + siteStock.get(s.id)!;
        const used = Math.min(s.demand, available);
        siteStock.set(s.id, available - used);
        sites[s.id] = { received, used, short: s.demand - used, stock: available - used };
        if (s.outputTo)
          outputs.set(s.outputTo, (outputs.get(s.outputTo) ?? 0) + used * (s.yield ?? 1));
      }
    }
    weeks.push({ week, sites, markets: marketWeeks });
  }

  const timeToSurvive: Record<string, number | null> = {};
  const timeToRecover: Record<string, number | null> = {};
  for (const s of input.sites) {
    const short = (w: SimWeek) => w.sites[s.id]!.short > SHORT_THRESHOLD * s.demand;
    const first = weeks.find(short);
    timeToSurvive[s.id] = first ? first.week : null;
    const back = first ? weeks.find((w) => w.week > first.week && !short(w)) : undefined;
    timeToRecover[s.id] = back ? back.week : null;
  }
  return { weeks, timeToSurvive, timeToRecover };
}

/**
 * Shares a market's supply among its buyers, never more than each one's demand.
 * pro_rata: everyone gets the same fraction. priority: priority buyers are served in full
 * first (pro rata among themselves if that's not possible), the rest share what is left.
 */
export function allocate(
  supply: number,
  buyers: readonly Pick<SimSite, 'id' | 'demand' | 'priority'>[],
  rule: SharingRule,
): Map<string, number> {
  const out = new Map<string, number>();
  const share = (group: typeof buyers, amount: number) => {
    const demand = group.reduce((a, b) => a + b.demand, 0);
    const f = demand > 0 ? Math.min(1, amount / demand) : 0;
    for (const b of group) out.set(b.id, b.demand * f);
    return Math.min(amount, demand);
  };
  if (rule === 'pro_rata') {
    share(buyers, supply);
    return out;
  }
  const first = buyers.filter((b) => b.priority);
  const rest = buyers.filter((b) => !b.priority);
  const used = share(first, supply);
  share(rest, supply - used);
  return out;
}

function validate(input: SimInput): void {
  if (!Number.isInteger(input.horizon) || input.horizon < 1)
    throw new Error('horizon must be >= 1 week');
  const markets = new Set(input.markets.map((m) => m.id));
  for (const s of input.sites) {
    if (!markets.has(s.drawsFrom))
      throw new Error(`${s.id} draws from unknown market ${s.drawsFrom}`);
    if (s.outputTo && !markets.has(s.outputTo))
      throw new Error(`${s.id} outputs to unknown market ${s.outputTo}`);
    if (s.demand < 0 || s.stock < 0) throw new Error(`${s.id}: negative demand or stock`);
  }
  for (const f of input.inflows) {
    if (!markets.has(f.to)) throw new Error(`inflow ${f.id} into unknown market ${f.to}`);
    if (f.weekly < 0) throw new Error(`inflow ${f.id} is negative`);
  }
  const stage = new Map(input.markets.map((m) => [m.id, m.stage]));
  for (const s of input.sites) {
    if (s.outputTo && stage.get(s.outputTo)! <= stage.get(s.drawsFrom)!) {
      throw new Error(`${s.id} outputs to a market that is not downstream of its input`);
    }
  }
  if (input.shock && (input.shock.remaining < 0 || input.shock.remaining > 1)) {
    throw new Error('shock.remaining must be within 0..1');
  }
  for (const f of input.shock?.inflows ?? []) {
    if (f.share < 0 || f.share > 1) throw new Error(`inflow ${f.id}: share must be within 0..1`);
  }
}
