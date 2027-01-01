import { describe, it, expect, vi } from 'vitest';
import { buildAssumptionLedger } from './assumptions/ledger';

/** A property that leaves the hold period and target rate to the profile. */
const deal: any = {
  id: 'relies-on-profile',
  asset_class: 'residential',
  purchase_price: 300000,
  created_at: '2026-01-05T00:00:00Z',
  inputs: { purchasePrice: 300000, downPaymentPercent: 25, interestRate: 6.75, loanTerm: 30, monthlyRent: 2600, closingDate: '2026-02-01' },
};

/** What the server returns: 8% and 10 years whether or not the owner ever saved them (the database fills both columns). */
const fromServer = { discountRate: 8, exitYear: 10, underwritingAssumptions: { assets: {} } };

async function load(serverProfile: Record<string, unknown>) {
  vi.resetModules();
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ profile: serverProfile }) })));
  const profile = await import('./profile');
  const compute = await import('./engine/compute');
  await profile.fetchProfile();
  const sources = () => {
    const { filled, basis } = compute.resolveProfileAssumptions(deal);
    const rows = buildAssumptionLedger({ stored: deal.inputs, prepared: compute.prepareEngineInputs(deal), filled, filledBasis: basis, assetClass: 'residential', metrics: {} });
    return Object.fromEntries(rows.filter((r) => r.id === 'hold' || r.id === 'discount').map((r) => [r.id, r.source]));
  };
  return { ...profile, sources };
}

const STARTING = 'Starting point (not yet confirmed in your profile)';
const YOURS = 'Your profile (follows it)';

describe('the hold period and target rate say whether the owner saved them (#222)', () => {
  it('calls the built-in 10 years and 8% starting points when nothing was saved, also after a second pass', async () => {
    const p = await load(fromServer);
    expect(p.sources()).toEqual({ hold: STARTING, discount: STARTING });
    p.loadSignedOutProfile(); // re-reads the filled-in copy held in memory
    expect(p.sources()).toEqual({ hold: STARTING, discount: STARTING });
  });

  it('calls a figure that differs from the built-in one the owner’s', async () => {
    const p = await load({ ...fromServer, discountRate: 12 });
    expect(p.sources()).toEqual({ hold: STARTING, discount: YOURS });
  });

  it('calls them the owner’s once the profile has been saved, even at 10 years and 8%', async () => {
    const p = await load({ ...fromServer, underwritingAssumptions: { assets: { 'single-family': { vacancyRate: 5 } } } });
    expect(p.sources()).toEqual({ hold: YOURS, discount: YOURS });

    const q = await load(fromServer);
    await q.saveProfile({ exitYear: 10 });
    expect(q.sources()).toEqual({ hold: YOURS, discount: YOURS });
  });
});
