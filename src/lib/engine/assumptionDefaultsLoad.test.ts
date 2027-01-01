import { describe, it, expect, beforeEach, vi } from 'vitest';
import { suggestedStartingPoints } from '../../../supabase/functions/_shared/underwritingAssumptions';
import { buildAssumptionLedger } from '../assumptions/ledger';

/** A property that states its facts and relies on the owner's profile for every assumption (vacancy, expenses, hold, target rate). */
const deal: any = {
  id: 'relies-on-profile',
  asset_class: 'residential',
  purchase_price: 300000,
  created_at: '2026-01-05T00:00:00Z',
  inputs: { purchasePrice: 300000, downPaymentPercent: 25, interestRate: 6.75, loanTerm: 30, monthlyRent: 2600, closingDate: '2026-02-01' },
};

const loadedEmpty = () => ({ assumptions: suggestedStartingPoints(null), discountRate: 8, exitYear: 10 });

// The test setup marks the profile loaded for every other test; these start from a fresh module, as the app does
async function fresh() {
  vi.resetModules();
  const store = await import('./assumptionDefaults');
  const compute = await import('./compute');
  const { IncompleteInputsError } = await import('./index');
  return { ...store, ...compute, IncompleteInputsError };
}

describe('before the owner profile has loaded (#222)', () => {
  beforeEach(() => { vi.resetModules(); });

  it('starts as loading and fills nothing', async () => {
    const m = await fresh();
    expect(m.getAssumptionDefaultsStatus()).toBe('loading');
    expect(m.resolveProfileAssumptions(deal)).toEqual({ filled: {}, basis: {} });
  });

  it('asks for the profile figures instead of computing, then computes once the profile has loaded', async () => {
    const m = await fresh();
    expect(() => m.computeDealMetrics(deal)).toThrow(m.IncompleteInputsError);
    m.setAssumptionDefaults(loadedEmpty());
    expect(m.getAssumptionDefaultsStatus()).toBe('loaded');
    const metrics = m.computeDealMetrics(deal);
    expect(Number.isFinite(metrics.irr)).toBe(true);
  });

  it('keeps asking when the profile could not be read', async () => {
    const m = await fresh();
    m.markAssumptionDefaultsFailed();
    expect(m.getAssumptionDefaultsStatus()).toBe('failed');
    expect(() => m.computeDealMetrics(deal)).toThrow(m.IncompleteInputsError);
  });

  it('a failed re-read does not discard a profile that already loaded', async () => {
    const m = await fresh();
    m.setAssumptionDefaults(loadedEmpty());
    m.markAssumptionDefaultsFailed();
    expect(m.getAssumptionDefaultsStatus()).toBe('loaded');
  });

  it('assumes no closing date until the owner closing setting is known', async () => {
    const m = await fresh();
    const undated = { ...deal, inputs: { ...deal.inputs, closingDate: undefined } };
    expect(m.prepareEngineInputs(undated).closingDate).toBeUndefined();
    m.setAssumptionDefaults({ assumptions: { assets: {} } });
    expect(m.prepareEngineInputs(undated).closingDate).toBeUndefined(); // loaded, but no closing setting: asked for, not assumed
    m.setAssumptionDefaults({ assumptions: { assets: {}, assumedClosingWeeks: 4 } });
    expect(m.prepareEngineInputs(undated).closingDate).toBe('2026-02-02'); // 4 weeks after the project was created
  });

  it('labels a starting point as a starting point in the ledger, not as the owner profile', async () => {
    const m = await fresh();
    m.setAssumptionDefaults(loadedEmpty());
    const { filled, basis } = m.resolveProfileAssumptions(deal);
    const prepared = m.prepareEngineInputs(deal);
    const rows = buildAssumptionLedger({ stored: deal.inputs, prepared, filled, filledBasis: basis, assetClass: 'residential', metrics: {} });
    const vacancy = rows.find((r) => r.id === 'vacancy')!;
    expect(vacancy.source).toBe('Starting point (not yet confirmed in your profile)');

    // A figure the owner set (with their own reason) is theirs
    const own = suggestedStartingPoints({ assets: { 'single-family': { vacancyRate: 7, rationale: { vacancyRate: 'My last three years' } } } });
    m.setAssumptionDefaults({ ...loadedEmpty(), assumptions: own });
    const r2 = m.resolveProfileAssumptions(deal);
    const rows2 = buildAssumptionLedger({ stored: deal.inputs, prepared: m.prepareEngineInputs(deal), filled: r2.filled, filledBasis: r2.basis, assetClass: 'residential', metrics: {} });
    expect(rows2.find((r) => r.id === 'vacancy')!.source).toBe('Your profile (follows it)');
  });
});
