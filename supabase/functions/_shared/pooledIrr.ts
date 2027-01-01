/**
 * Pooled (money-weighted) portfolio IRR. Each deal's equity cash flows are dated, summed by date across deals, and one IRR is solved on
 * the pooled series. A large deal therefore weighs more than a small one, losing deals pull the return down, and each deal's own closing and
 * exit dates are respected. Nothing here assumes a hold, a rate or a date: every figure comes from the deal's own engine result.
 */

/** One equity cash flow. `t` is the date in decimal years (2026.0 = 1 Jan 2026); the amount is negative for money put in. */
export interface DatedFlow {
  t: number;
  amount: number;
}

/** The parts of a `calculateProjections` result the pooled IRR reads. */
export interface PooledDealResult {
  closingYear: number;
  closingMonth: number;
  initialCashInvested: number;
  /** The yearly equity flows the deal's own IRR is solved on (row 1 .. exit row, exit proceeds included in the exit row). */
  equityCashFlows: number[];
  projections: Array<{ calendarYear: number }>;
}

/**
 * A deal's dated equity flows: the cash invested at the start of the closing month, then each projection row's flow at the end of that
 * row's calendar year (a mid-year closing's first row is the stub from closing to 31 December). Same series as the deal's own IRR.
 */
export function dealEquityFlows(deal: PooledDealResult): DatedFlow[] {
  const flows: DatedFlow[] = [{ t: deal.closingYear + (deal.closingMonth - 1) / 12, amount: -deal.initialCashInvested }];
  deal.equityCashFlows.forEach((amount, i) => {
    const row = deal.projections[i];
    if (!row) return;
    flows.push({ t: row.calendarYear + 1, amount });
  });
  return flows;
}

/** Net present value of dated flows at `rate`, discounted to the earliest flow. */
export function datedNpv(flows: DatedFlow[], rate: number): number {
  if (flows.length === 0) return 0;
  const t0 = Math.min(...flows.map((f) => f.t));
  return flows.reduce((sum, f) => sum + f.amount / Math.pow(1 + rate, f.t - t0), 0);
}

/**
 * IRR (in percent, two decimals) of dated flows, by bisection between -99% and 1000%. Returns null when it cannot be computed: the flows
 * never change sign, or no rate in that range brings the NPV to zero. Null is shown as "N/A", never as 0%.
 */
export function solveDatedIrr(flows: DatedFlow[]): number | null {
  const live = flows.filter((f) => Number.isFinite(f.amount) && Number.isFinite(f.t) && f.amount !== 0);
  if (!live.some((f) => f.amount < 0) || !live.some((f) => f.amount > 0)) return null;
  let low = -0.99;
  let high = 10;
  let npvLow = datedNpv(live, low);
  const npvHigh = datedNpv(live, high);
  if (npvLow === 0) return Math.round(low * 10000) / 100;
  if (npvHigh === 0) return Math.round(high * 10000) / 100;
  if (Math.sign(npvLow) === Math.sign(npvHigh)) return null;
  for (let i = 0; i < 200 && high - low > 1e-12; i++) {
    const mid = (low + high) / 2;
    const npvMid = datedNpv(live, mid);
    if (npvMid === 0) { low = high = mid; break; }
    if (Math.sign(npvMid) === Math.sign(npvLow)) { low = mid; npvLow = npvMid; } else { high = mid; }
  }
  return Math.round(((low + high) / 2) * 10000) / 100 + 0;
}

/** All deals' dated flows summed by date, in date order. */
export function poolFlows(deals: PooledDealResult[]): DatedFlow[] {
  const byDate = new Map<number, number>();
  for (const deal of deals) {
    for (const f of dealEquityFlows(deal)) {
      const key = Math.round(f.t * 1e6) / 1e6;
      byDate.set(key, (byDate.get(key) ?? 0) + f.amount);
    }
  }
  return [...byDate.entries()].sort((a, b) => a[0] - b[0]).map(([t, amount]) => ({ t, amount }));
}

/** The pooled IRR of the given deals (percent, or null when it cannot be computed) and the pooled flows it was solved on. */
export function calculatePooledIrr(deals: PooledDealResult[]): { irr: number | null; flows: DatedFlow[] } {
  const flows = poolFlows(deals);
  return { irr: deals.length > 0 ? solveDatedIrr(flows) : null, flows };
}
