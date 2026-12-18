import type { DealRecord } from '../math/types';
import { resolvePointInTimeDealMetrics } from '../math/pointInTime';
import { computePooledIrr, type PooledIrrResult } from '../engine/compute';

/**
 * The four dashboard headline tiles, as one pure function. The dashboard and the portfolio brief both call this,
 * so the PDF cannot show a different number from the screen.
 */
export interface PortfolioKpis {
  ownedVal: number;
  ownedDebt: number;
  ownedEquity: number;
  ownedCashflow: number;
  /** Whether the owned cash flow rests on collected rent (`collected`), the forecast (`estimated`), or a mix of owned deals. Null with none. */
  ownedCashflowBasis: 'collected' | 'estimated' | 'mixed' | null;
  ownedLtv: number;
  avgCoc: number;
  pipelineVal: number;
  pipelineCount: number;
  /** Money-weighted IRR of the pipeline deals' pooled, dated equity flows (percent, one decimal); null when it cannot be computed. */
  pooledIrr: number | null;
  /** The pipeline deals the pooled IRR covers, and those left out with what each is missing. */
  pooledIrrDeals: Pick<PooledIrrResult, 'included' | 'excluded'>;
}

export function computePortfolioKpis(deals: DealRecord[], today: Date = new Date()): PortfolioKpis {
  // 1. Owned portfolio metrics (point in time)
  const ownedDeals = deals.filter((d) => d.status === 'owned');
  let ownedVal = 0;
  let ownedDebt = 0;
  let ownedEquity = 0;
  let ownedCashflow = 0;
  const bases = new Set<string>();
  let weightedCocSum = 0;

  ownedDeals.forEach((d) => {
    const pit = resolvePointInTimeDealMetrics(d, today);
    ownedVal += pit.currentVal;
    ownedDebt += pit.currentDebt;
    ownedEquity += pit.currentEquity;
    ownedCashflow += pit.currentCashFlow;
    bases.add(pit.state.cashFlow.basis === 'estimated' ? 'estimated' : 'collected');
    if (pit.currentEquity > 0) {
      weightedCocSum += (pit.currentCashFlow / pit.currentEquity) * pit.currentEquity;
    }
  });

  const ownedLtv = ownedVal > 0 ? (ownedDebt / ownedVal) * 100 : 0;
  const avgCoc = ownedEquity > 0 ? (weightedCocSum / ownedEquity) * 100 : 0;

  // 2. Pipeline metrics
  const pipelineDeals = deals.filter((d) => d.status !== 'owned');
  let pipelineVal = 0;

  pipelineDeals.forEach((d) => {
    const price = Number(d.purchase_price) || Number(d.inputs?.purchasePrice || 0);
    pipelineVal += price;
  });

  // One IRR on the pooled, dated cash flows of every pipeline deal, losing deals included (not an average of each deal's IRR)
  const pooled = computePooledIrr(pipelineDeals);

  return {
    ownedVal: Math.round(ownedVal),
    ownedDebt: Math.round(ownedDebt),
    ownedEquity: Math.round(ownedEquity),
    ownedCashflow: Math.round(ownedCashflow),
    ownedCashflowBasis: bases.size === 0 ? null : bases.size > 1 ? 'mixed' : (bases.has('collected') ? 'collected' : 'estimated'),
    ownedLtv: Math.round(ownedLtv * 10) / 10,
    avgCoc: Math.round(avgCoc * 10) / 10,
    pipelineVal: Math.round(pipelineVal),
    pipelineCount: pipelineDeals.length,
    pooledIrr: pooled.irr === null ? null : Math.round(pooled.irr * 10) / 10,
    pooledIrrDeals: { included: pooled.included, excluded: pooled.excluded },
  };
}
