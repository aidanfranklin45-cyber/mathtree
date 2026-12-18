import { describe, it, expect } from 'vitest';
import { calculatePooledIrr, solveDatedIrr, dealEquityFlows, type PooledDealResult } from './index';
import { computePooledIrr } from './compute';
import { calculateProjections } from './testEngine';
import { withLegacyDefaults } from './testInputs';

/** Independent dated IRR (Newton on the NPV), for checking the engine against a hand-built series. */
function referenceIrr(flows: Array<[number, number]>): number {
  const t0 = Math.min(...flows.map(([t]) => t));
  let r = 0.1;
  for (let i = 0; i < 100; i++) {
    let f = 0;
    let df = 0;
    for (const [t, a] of flows) {
      const y = t - t0;
      f += a / Math.pow(1 + r, y);
      df -= (y * a) / Math.pow(1 + r, y + 1);
    }
    r -= f / df;
  }
  return r * 100;
}

// +15%: $1M in January 2020, $150k a year, $1M back with the last year's cash flow at the end of 2024
const winner: PooledDealResult = {
  closingYear: 2020, closingMonth: 1, initialCashInvested: 1_000_000,
  equityCashFlows: [150_000, 150_000, 150_000, 150_000, 1_150_000],
  projections: [2020, 2021, 2022, 2023, 2024].map((calendarYear) => ({ calendarYear })),
};
// -5%: $200k in July 2023 (stub first year), nothing until the sale at the end of 2025, 2.5 years later
const loserExit = 200_000 * Math.pow(0.95, 2.5);
const loser: PooledDealResult = {
  closingYear: 2023, closingMonth: 7, initialCashInvested: 200_000,
  equityCashFlows: [0, 0, loserExit],
  projections: [2023, 2024, 2025].map((calendarYear) => ({ calendarYear })),
};

describe('pooled portfolio IRR', () => {
  it('each deal on its own gives its own dated IRR', () => {
    expect(solveDatedIrr(dealEquityFlows(winner))).toBeCloseTo(15, 1);
    expect(solveDatedIrr(dealEquityFlows(loser))).toBeCloseTo(-5, 1);
  });

  it('pools a winner and a loser of different sizes and closing years into one money-weighted IRR', () => {
    const { irr } = calculatePooledIrr([winner, loser]);
    const handBuilt = referenceIrr([
      [2020, -1_000_000], [2021, 150_000], [2022, 150_000], [2023, 150_000], [2023.5, -200_000],
      [2024, 150_000], [2025, 1_150_000], [2026, loserExit],
    ]);
    expect(irr).not.toBeNull();
    expect(irr!).toBeCloseTo(handBuilt, 1);
    expect(irr!).toBeGreaterThan(-5);
    expect(irr!).toBeLessThan(15);
  });

  it('the losing deal pulls the return down (it can no longer drop out)', () => {
    expect(calculatePooledIrr([winner, loser]).irr!).toBeLessThan(calculatePooledIrr([winner]).irr!);
  });

  it('a January closing on its own matches the deal engine IRR', () => {
    const asset = 'residential';
    const m = calculateProjections(asset, {
      purchasePrice: 300000, downPaymentPercent: 25, interestRate: 6.75, loanTerm: 30,
      monthlyRent: 2600, vacancyRate: 5, expenseRatio: 35, rentGrowth: 3,
      appreciationRate: 3, closingCosts: 6000, exitYear: 10, discountRate: 8, closingDate: '2026-01-15',
    });
    expect(calculatePooledIrr([m]).irr!).toBeCloseTo(m.irr, 1);
  });

  it('cannot-compute is null, not 0%', () => {
    expect(solveDatedIrr([{ t: 2020, amount: 100 }, { t: 2021, amount: 100 }])).toBeNull();
    expect(calculatePooledIrr([]).irr).toBeNull();
  });

  it('a deal that does not state its inputs is listed as not included, with what is missing', () => {
    const complete: any = {
      id: 'a', title: 'Complete', asset_class: 'residential', purchase_price: 300000,
      inputs: withLegacyDefaults('residential', {
        purchasePrice: 300000, downPaymentPercent: 25, interestRate: 6.75, loanTerm: 30, monthlyRent: 2600,
        vacancyRate: 5, expenseRatio: 35, rentGrowth: 3, appreciationRate: 3, closingCosts: 6000, exitYear: 10, closingDate: '2026-01-15',
      }),
    };
    const incomplete: any = { id: 'b', title: 'Bare', asset_class: 'residential', purchase_price: 0, inputs: {} };
    const r = computePooledIrr([complete, incomplete]);
    expect(r.included.map((d) => d.id)).toEqual(['a']);
    expect(r.excluded).toHaveLength(1);
    expect(r.excluded[0].id).toBe('b');
    expect(r.excluded[0].reason).toMatch(/^missing /);
    expect(r.irr).not.toBeNull();
  });
});
