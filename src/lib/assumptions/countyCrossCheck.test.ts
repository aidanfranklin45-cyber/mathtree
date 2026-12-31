import { describe, it, expect } from 'vitest';
import { countyCrossCheck, countyCrossCheckSummary } from './countyCrossCheck';
import { buildAssumptionLedger } from './ledger';

const docFig = (key: string, value: number, source: 'document' | 'owner' = 'document') => ({ key, label: key, value, source, how: 'Offering memorandum' });
const deal = (county: Record<string, any>, figures: any[], over: Record<string, any> = {}) => ({
  primaryApn: '19131.1234', assessorData: county, intakeRecord: { figures }, ...over,
});
const check = (stored: Record<string, any>, key: string) => countyCrossCheck(stored).find((c) => c.key === key);

describe('county cross-check', () => {
  it('agrees when the document and the county state the same figures', () => {
    const c = countyCrossCheck(deal({ acres: 2.6, yearBuilt: 2004, buildingSqFt: 28_400 }, [docFig('acres', 2.6), docFig('yearBuilt', 2004), docFig('squareFeet', 28_400)]));
    expect(c.map((x) => [x.key, x.agrees])).toEqual([['acres', true], ['yearBuilt', true], ['buildingArea', true]]);
    expect(countyCrossCheckSummary(c)).toBe('Agrees on all 3');
  });

  it('flags figures that differ, with both numbers and how far apart they are', () => {
    const stored = deal({ acres: 2.0, yearBuilt: 1987, buildingSqFt: 20_000 }, [docFig('acres', 2.6), docFig('yearBuilt', 2004), docFig('squareFeet', 18_600)]);
    expect(check(stored, 'acres')).toMatchObject({ agrees: false, county: 2, document: 2.6 });
    expect(check(stored, 'acres')!.detail).toBe('Land area differs: the document says 2.6 acres, the county 2 acres (30% apart)');
    expect(check(stored, 'yearBuilt')!.detail).toBe('Year built differs: the document says 2004, the county 1987');
    expect(check(stored, 'buildingArea')!.detail).toContain('rentable area');
    expect(countyCrossCheckSummary(countyCrossCheck(stored))).toBe('Differs on land area and year built and building area');
  });

  it('allows for rounding and small area differences', () => {
    expect(check(deal({ acres: 0.214 }, [docFig('acres', 0.21)]), 'acres')!.agrees).toBe(true);
    expect(check(deal({ buildingSqFt: 28_400 }, [docFig('squareFeet', 27_500)]), 'buildingArea')!.agrees).toBe(true); // 3% apart
    expect(check(deal({ buildingSqFt: 28_400 }, [docFig('squareFeet', 26_000)]), 'buildingArea')!.agrees).toBe(false); // 8% apart
  });

  it('compares land area against the package total when several parcels are underwritten', () => {
    const parcels = [{ acres: 1.2, buildingSqFt: 10_000 }, { acres: 1.4, buildingSqFt: 18_400 }, { acres: 5, buildingSqFt: 50_000, included: false }];
    const stored = deal({ acres: 1.2 }, [docFig('acres', 2.6), docFig('squareFeet', 28_400)], { parcels });
    expect(check(stored, 'acres')).toMatchObject({ agrees: true, county: 2.6 });
    expect(check(stored, 'acres')!.detail).toContain('across 2 parcels');
    expect(check(stored, 'buildingArea')).toMatchObject({ agrees: true, county: 28_400 });
    // the saved package total goes stale when a parcel is switched off or added: the included parcels are what is underwritten
    expect(check({ ...stored, totalAcreage: 7.6 }, 'acres')).toMatchObject({ agrees: true, county: 2.6 });
    expect(check({ ...stored, totalAcreage: 2.6, parcels: [{}, {}] }, 'acres')).toMatchObject({ county: 2.6 });
    expect(check({ ...stored, parcels: [{ acres: 2.6 }, {}] }, 'acres')!.detail).toContain('1 of 2 parcels');
  });

  it("accepts a year inside the county's range when it lists several buildings, and names an effective-year match", () => {
    expect(check(deal({ yearBuilt: 1998, latestYearBuilt: 2006 }, [docFig('yearBuilt', 2001)]), 'yearBuilt')!.detail).toBe("Year built agrees: the document says 2001, inside the county's 1998 to 2006 (several buildings)");
    const eff = check(deal({ yearBuilt: 1962, effectiveYearBuilt: 1995 }, [docFig('yearBuilt', 1995)]), 'yearBuilt')!;
    expect(eff.agrees).toBe(false);
    expect(eff.detail).toContain("the county's effective year");
  });

  it('compares nothing that only one side states, and ignores figures the owner changed', () => {
    expect(countyCrossCheck(deal({ acres: 2.6 }, [docFig('yearBuilt', 2004)]))).toEqual([]);
    expect(countyCrossCheck(deal({ acres: 2.6, yearBuilt: 2004 }, [docFig('acres', 9, 'owner')]))).toEqual([]);
    expect(countyCrossCheck({ intakeRecord: { figures: [docFig('acres', 2.6)] } })).toEqual([]);
    expect(countyCrossCheck(undefined)).toEqual([]);
    expect(countyCrossCheckSummary([])).toBeNull();
  });
});

describe('the ledger shows the cross-check after the county parcel', () => {
  const ledger = (stored: Record<string, any>) => buildAssumptionLedger({ stored, prepared: stored, filled: {}, filledBasis: {}, assetClass: 'commercial', metrics: {} });
  it('adds one row when there is something to compare', () => {
    const rows = ledger(deal({ acres: 2.6, yearBuilt: 1987 }, [docFig('acres', 2.6), docFig('yearBuilt', 2004)], { propertyAddress: '1 Main St, Yakima, WA' }));
    const i = rows.findIndex((r) => r.id === 'parcel');
    expect(rows[i + 1]).toMatchObject({ id: 'countyCheck', label: 'County cross-check', value: 'Differs on year built', group: 'project' });
    expect(rows[i + 1].effect).toContain('Land area agrees');
  });
  it('adds nothing when no figure is stated on both sides', () => {
    expect(ledger(deal({ acres: 2.6 }, [])).some((r) => r.id === 'countyCheck')).toBe(false);
  });
});
