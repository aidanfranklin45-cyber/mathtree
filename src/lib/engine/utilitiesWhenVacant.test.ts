import { describe, it, expect, afterEach } from 'vitest';
import { calculateProjections, checkRunInputs, IncompleteInputsError } from './index';
import { computeDealMetrics } from './compute';
import { getAssumptionDefaults, setAssumptionDefaults } from './assumptionDefaults';
import { buildBaselineDraft } from '../baselines/core';
import { formAsInputs } from '../ingestion/wizardMap';
import { sanitizeAssumptions } from '../../../supabase/functions/_shared/underwritingAssumptions';
import { buildAssumptionLedger } from '../assumptions/ledger';

/**
 * Issue #181: whether utilities are carried while a property or space is vacant is the owner's election (profile, or the deal).
 * Pure fixtures only, no database.
 */

const UTILITIES = 9000;
// A commercial building bought on Jan 1 2026 whose only lease starts Jan 1 2027: 2026 is a full year with no rent, carried at the
// stated costs; from 2027 it is leased through the end of the hold.
const vacantFirstYear: Record<string, any> = {
  purchasePrice: 1_000_000, downPaymentPercent: 100, closingDate: '2026-01-01', closingCosts: 0,
  holdingPeriod: 5, exitYear: 5, discountRate: 8, vacancyRate: 5, expenseRatio: 30, targetCapRate: 7, capexReserveAnnual: 0,
  annualTaxes: 10_000, annualInsurance: 3_000, annualMaintenance: 5_000, annualUtilities: UTILITIES,
  leases: [{ tenantName: 'Acme', monthlyRent: 8000, leaseStartDate: '2027-01-01', leaseEndDate: '2040-01-01', escalationRate: 0 }],
};

const run = (over: Record<string, any> = {}) => calculateProjections('commercial', { ...vacantFirstYear, ...over });

describe('utilities while vacant: the engine', () => {
  it('asks when a utilities amount would be carried and nobody has answered', () => {
    let err: unknown;
    try { run(); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(IncompleteInputsError);
    expect((err as IncompleteInputsError).missing.map((m) => m.key)).toContain('carryUtilitiesWhenVacant');
  });

  it('shut off: the vacant year costs exactly the utilities less; leased years are identical', () => {
    const on = run({ carryUtilitiesWhenVacant: true }).projections;
    const off = run({ carryUtilitiesWhenVacant: false }).projections;
    expect(on[0].operatingExpenses - off[0].operatingExpenses).toBeCloseTo(UTILITIES, 6);
    for (let y = 1; y < on.length; y++) expect(off[y].netOperatingIncome).toBeCloseTo(on[y].netOperatingIncome, 6);
  });

  it('carried gives the same numbers as before the election existed (no utilities question, all else equal)', () => {
    const on = run({ carryUtilitiesWhenVacant: true }).projections;
    const noUtilities = run({ annualUtilities: undefined }).projections;
    expect(on[0].operatingExpenses - noUtilities[0].operatingExpenses).toBeCloseTo(UTILITIES, 6);
  });

  it('does not ask when no utilities amount is stated', () => {
    expect(checkRunInputs('commercial', { ...vacantFirstYear, annualUtilities: undefined }).map((m) => m.key)).not.toContain('carryUtilitiesWhenVacant');
  });

  it('does not ask when the amount could never be carried (rent with no leases)', () => {
    const rented = { ...vacantFirstYear, leases: [], grossRentAnnual: 96_000, rentGrowth: 3 };
    expect(checkRunInputs('multi-unit', rented).map((m) => m.key)).not.toContain('carryUtilitiesWhenVacant');
    expect(checkRunInputs('commercial', rented).map((m) => m.key)).not.toContain('carryUtilitiesWhenVacant');
  });

  const fullyLeased = { ...vacantFirstYear, leases: [{ ...vacantFirstYear.leases[0], leaseStartDate: '2025-01-01' }] };

  it('does not ask a fully leased deal: either answer gives the same figures', () => {
    for (const asset of ['commercial', 'multi-unit']) {
      expect(checkRunInputs(asset, fullyLeased).map((m) => m.key)).not.toContain('carryUtilitiesWhenVacant');
      const on = calculateProjections(asset, { ...fullyLeased, carryUtilitiesWhenVacant: true }).projections;
      const off = calculateProjections(asset, { ...fullyLeased, carryUtilitiesWhenVacant: false }).projections;
      expect(on.map((p: any) => p.operatingExpenses)).toEqual(off.map((p: any) => p.operatingExpenses));
    }
  });

  it('asks when a lease is re-let within the hold, and not when the downtime falls after it', () => {
    const lease = { ...fullyLeased.leases[0], expiryAssumption: 'relet', reletVacancyMonths: 6 };
    const keys = (leaseEndDate: string) => checkRunInputs('multi-unit', { ...fullyLeased, leases: [{ ...lease, leaseEndDate }] }).map((m) => m.key);
    expect(keys('2028-06-30')).toContain('carryUtilitiesWhenVacant');
    expect(keys('2035-06-30')).not.toContain('carryUtilitiesWhenVacant');
  });

  it('only a yes or no is an answer', () => {
    expect(checkRunInputs('commercial', { ...vacantFirstYear, carryUtilitiesWhenVacant: 'no' }).map((m) => m.key)).toContain('carryUtilitiesWhenVacant');
  });
});

describe('utilities while vacant: profile election and per-deal override', () => {
  const saved = getAssumptionDefaults();
  afterEach(() => setAssumptionDefaults(saved));
  const withProfile = (carry: boolean | undefined) =>
    setAssumptionDefaults({ ...saved, assumptions: { ...saved.assumptions, carryUtilitiesWhenVacant: carry } });
  const year1Opex = (inputs: Record<string, any>) => computeDealMetrics({ asset_class: 'commercial', inputs } as any).projections[0].operatingExpenses;

  it('a deal that states nothing follows the profile, live', () => {
    withProfile(true);
    const carried = year1Opex(vacantFirstYear);
    withProfile(false);
    expect(carried - year1Opex(vacantFirstYear)).toBeCloseTo(UTILITIES, 6);
  });

  it("the deal's own answer wins over the profile", () => {
    withProfile(false);
    const off = year1Opex(vacantFirstYear);
    expect(year1Opex({ ...vacantFirstYear, carryUtilitiesWhenVacant: true }) - off).toBeCloseTo(UTILITIES, 6);
  });

  it('a baseline records the answer it used, so a later profile change cannot move it', () => {
    withProfile(false);
    const draft = buildBaselineDraft({ id: 'd', asset_class: 'commercial', purchase_price: 1_000_000, inputs: vacantFirstYear } as any, 'u');
    expect(draft.inputs_snapshot.carryUtilitiesWhenVacant).toBe(false);
  });

  it('the profile keeps only a yes or no, with its reason', () => {
    expect(sanitizeAssumptions({ carryUtilitiesWhenVacant: false, carryUtilitiesWhenVacantRationale: 'Shut off at the meter' }))
      .toMatchObject({ carryUtilitiesWhenVacant: false, carryUtilitiesWhenVacantRationale: 'Shut off at the meter' });
    expect(sanitizeAssumptions({ carryUtilitiesWhenVacant: 'yes', carryUtilitiesWhenVacantRationale: 'x' }).carryUtilitiesWhenVacant).toBeUndefined();
    expect(sanitizeAssumptions({ carryUtilitiesWhenVacant: 'yes', carryUtilitiesWhenVacantRationale: 'x' }).carryUtilitiesWhenVacantRationale).toBeUndefined();
  });
});

describe('utilities while vacant: the ledger', () => {
  const base = { ...vacantFirstYear, leases: [] };
  const ledger = (stored: Record<string, any>, prepared: Record<string, any>) =>
    buildAssumptionLedger({ stored, prepared, filled: {}, filledBasis: {}, assetClass: 'commercial', metrics: {}, profileUtilitiesReason: 'Landlord keeps power on' });

  it('says when the profile shuts utilities off', () => {
    const row = ledger(base, { ...base, carryUtilitiesWhenVacant: false }).find((r) => r.id === 'utilitiesVacant')!;
    expect(row).toMatchObject({ value: 'Not carried', source: 'Your profile (follows it)', reason: 'Landlord keeps power on' });
  });

  it("says when the property's own entry carries them, with the amount", () => {
    const stored = { ...base, carryUtilitiesWhenVacant: true };
    const row = ledger(stored, stored).find((r) => r.id === 'utilitiesVacant')!;
    expect(row).toMatchObject({ value: 'Carried, $9,000 a year', source: 'Your entry for this property', mode: 'entered' });
  });
});

describe('utilities while vacant: the new-project form', () => {
  const form = { price: '1000000', utilities: '9000' };

  it('carries the answer given on the card, and leaves a blank one to the profile', () => {
    expect(formAsInputs({ ...form, carryUtilities: 'false' } as any, 'commercial').carryUtilitiesWhenVacant).toBe(false);
    expect(formAsInputs({ ...form, carryUtilities: 'true' } as any, 'commercial').carryUtilitiesWhenVacant).toBe(true);
    expect('carryUtilitiesWhenVacant' in formAsInputs({ ...form, carryUtilities: '' } as any, 'commercial')).toBe(false);
  });
});
