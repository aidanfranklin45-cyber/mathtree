import { describe, it, expect } from 'vitest';
import engineSource from '../../../supabase/functions/_shared/math-engine.ts?raw';
import { IncompleteInputsError, calculateProjections as engineProjections } from './index';
import { calculateProjections, calculateHoldingPeriodWealth } from './testEngine';
import { withLegacyDefaults } from './testInputs';

/**
 * #224: the engine never supplies a number the owner did not state. A missing input is asked for (IncompleteInputsError);
 * a value that is not a number is asked for again, never read as 0 or replaced by a guess.
 */

// Non-zero fallbacks: `?? 2`, `|| 10`, `: 2.0`. (`?? 0` / `|| 0` mean "does not apply": see the note in calculateProjections.)
const FALLBACK = /\?\?\s*[1-9]|\|\|\s*[1-9]|:\s*\d+\.\d/;

// Every line allowed to match, by a snippet of its text, and why. Add to this only with a reason; prefer asking for the input.
const ALLOWED: Array<{ snippet: string; reason: string }> = [
  { snippet: 'inflationMultiplier ?? 1', reason: 'Not an input: null means expenses are not inflated separately, and 1 leaves the amount as it is.' },
  { snippet: "? 27.5 : 39.0", reason: 'Tax law: 27.5-year residential and 39-year non-residential recovery periods.' },
  { snippet: 'p.operatingMonths ?? 12', reason: 'Structure, not an input: a projection row without a month count is a full year.' },
  { snippet: "parseFloat(baseInputs.purchasePrice) || 200000", reason: 'Goal-seek starting point only; the search converges between its bounds whatever it starts from.' },
  // Follow-ups (#224 comments): each is an invented figure still to be replaced by asking.
  { snippet: 'lease.escalationRate !== undefined ? lease.escalationRate : 3.0', reason: 'Follow-up: calculateProjections requires every lease escalation first; other leaseRent callers are not checked.' },
  { snippet: '(unitCount || 1) * storageRent', reason: 'Follow-up: storage rent per unit with no unit count counts one unit.' },
  { snippet: 'inputs.holdYears || 10, 10)', reason: 'Follow-up: tax schedule length when called without projections.' },
  { snippet: 'deal.inputs?.holdYears || 10, 10)', reason: 'aggregatePortfolio (removed by #239).' },
  { snippet: 'parseInt(String(refiYear)) || 3', reason: 'Follow-up: refinance what-if year when none is passed.' },
  { snippet: 'Math.min(...validDscrs) : 1.5', reason: 'Follow-up: risk auditor DSCR when no year has debt service (feeds warnings only).' },
  { snippet: 'l.reletVacancyMonths ?? 12', reason: 'Follow-up: wording of a warning; the schedule reads the lease itself.' },
];

describe('no invented numbers in math-engine.ts (#224)', () => {
  it('has no non-zero fallback outside the documented allowlist', () => {
    const offenders = engineSource
      .split('\n')
      .map((text, i) => ({ line: i + 1, text: text.trim() }))
      .filter(({ text }) => !text.startsWith('//') && !text.startsWith('*') && !text.startsWith('/*'))
      .filter(({ text }) => FALLBACK.test(text))
      .filter(({ text }) => !ALLOWED.some((a) => text.includes(a.snippet)));
    expect(offenders.map((o) => `math-engine.ts:${o.line}  ${o.text}`)).toEqual([]);
  });

  it('every allowlist entry says why', () => {
    for (const a of ALLOWED) expect(a.reason.length).toBeGreaterThan(10);
  });

  it('the old 2% appreciation and 1-year hold literals are gone', () => {
    expect(engineSource).not.toMatch(/appreciationRate\s*:\s*2\.0|:\s*2\.0;/);
    expect(engineSource).not.toMatch(/KEYS\.hold\)\s*\?\?\s*1/);
  });
});

const SFR = {
  purchasePrice: 450000, downPaymentPercent: 20, interestRate: 6.5, loanTerm: 30, monthlyRent: 3200, vacancyRate: 4, rentGrowth: 3,
  appreciationRate: 3.5, expenseRatio: 30, exitYear: 10, closingCosts: 9000, closingDate: '2026-10-01', discountRate: 8,
};

function refusal(fn: () => unknown): IncompleteInputsError {
  try {
    fn();
  } catch (e) {
    if (e instanceof IncompleteInputsError) return e;
    throw e;
  }
  throw new Error('expected IncompleteInputsError');
}

// The legacy-defaults test helper replaces a value that is not a number with a default, so typed values go on after it.
const typedIn = (over: Record<string, any>): any => engineProjections('single-family', { ...withLegacyDefaults('single-family', SFR), ...over });

describe('amounts are read strictly (#224)', () => {
  it('numbers stored as plain text ("450000", "3200") read the same as the numbers', () => {
    const clean: any = calculateProjections('single-family', SFR);
    const typed = typedIn({ purchasePrice: '450000', monthlyRent: '3200', rehabCosts: '0' });
    expect(typed.initialCashInvested).toBe(clean.initialCashInvested);
    expect(typed.irr).toBe(clean.irr);
  });

  it('a monthly rent of "3,200" is asked for again, naming what was typed (was: read as $3)', () => {
    const e = refusal(() => typedIn({ monthlyRent: '3,200' }));
    expect(e.missing[0].key).toBe('monthlyRent');
    expect(e.missing[0].label).toContain('3,200');
  });

  it('a rehab cost of "$20,000" is asked for again (was: read as 0)', () => {
    const e = refusal(() => typedIn({ rehabCosts: '$20,000' }));
    expect(e.missing[0].key).toBe('rehabCosts');
  });

  it('an appreciation of "3%" is asked for again (was: silently 2%)', () => {
    const e = refusal(() => typedIn({ appreciationRate: '3%' }));
    expect(e.missing[0].key).toBe('appreciationRate');
  });

  it('a lease rent that is not a number is asked for, by lease', () => {
    const lease = { tenantName: 'Acme', monthlyRent: 'TBD', leaseStartDate: '2026-11-01', leaseEndDate: '2036-10-31', escalationRate: 3 };
    const e = refusal(() => calculateProjections('commercial', { ...SFR, targetCapRate: 7, leases: [lease] }));
    expect(e.missing[0].key).toBe('leases[0].monthlyRent');
    expect(e.missing[0].label).toContain('Acme');
  });

  it('a blank optional amount still means none', () => {
    expect(typedIn({ rehabCosts: '' }).initialCashInvested).toBe(typedIn({ rehabCosts: 0 }).initialCashInvested);
  });
});

describe('holding-period wealth uses the projections (#224)', () => {
  it('a rehab stated as rehabBudget counts in both (was: wealth ignored it)', () => {
    const inputs = { ...SFR, rehabBudget: 20000 };
    const m: any = calculateProjections('single-family', inputs);
    const w = calculateHoldingPeriodWealth(inputs, m, m.projections.length);
    expect(m.initialCashInvested).toBe(90000 + 9000 + 20000);
    expect(w.initialCashInvested).toBe(m.initialCashInvested);
    expect(w.initialLoan).toBe(m.loanAmount);
  });
});
