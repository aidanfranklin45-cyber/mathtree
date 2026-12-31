import { describe, it, expect } from 'vitest';
import { countyFromText, isRealParcel, pickPropertyResult, streetOf } from './parcelLookup';
import { collapseUnits, expandAddressRange, parcelDigits } from './addressText';

describe('streetOf', () => {
  it('keeps the street line only, without unit, city or zip', () => {
    expect(streetOf('5101 W Powerhouse Rd #12, Yakima, WA 98908')).toBe('5101 W POWERHOUSE RD');
    expect(streetOf('5101 West Powerhouse Road Apt 4B, Yakima')).toBe('5101 W POWERHOUSE RD');
    expect(streetOf('5101 W. Powerhouse Rd., Yakima')).toBe('5101 W POWERHOUSE RD');
  });
});

describe('pickPropertyResult', () => {
  const results = [
    { formattedAddress: '5101 W Powerhouse Rd #12, Yakima, WA' },
    { formattedAddress: '5101 W Powerhouse Rd, Yakima, WA' },
    { formattedAddress: '5101 W Powerhouse Rd #3, Yakima, WA' },
    { formattedAddress: '5105 W Powerhouse Rd, Yakima, WA' },
  ];
  it('prefers the line without a unit for the same street address', () => {
    expect(pickPropertyResult(results, '5101 W Powerhouse Rd, Yakima')).toBe(results[1]);
  });
  it('falls back to a unit line of the same street when there is no plain one', () => {
    expect(pickPropertyResult([results[0], results[3]], '5101 W Powerhouse Rd')).toBe(results[0]);
  });
  it('never uses a different street number', () => {
    expect(pickPropertyResult([results[3]], '5101 W Powerhouse Rd')).toBeNull();
    expect(pickPropertyResult([], '5101 W Powerhouse Rd')).toBeNull();
  });
});

describe('isRealParcel', () => {
  it('needs county figures, not a placeholder', () => {
    expect(isRealParcel(null)).toBe(false);
    expect(isRealParcel({ owner: 'Owner of Record', zoning: 'Standard Municipal / Commercial' })).toBe(false);
    expect(isRealParcel({ totalAssessedValue: 12_500_000 })).toBe(true);
    expect(isRealParcel({ acres: 4.2 })).toBe(true);
  });
});

describe('countyFromText', () => {
  it('tells the county from the address, and does not guess', () => {
    expect(countyFromText('1 Main St, Spokane, WA')).toBe('Spokane');
    expect(countyFromText('5101 W Powerhouse Rd, Yakima, WA')).toBe('Yakima');
    expect(countyFromText('1201 3rd Ave, Seattle, WA 98101')).toBe('King');
    expect(countyFromText('400 Kirkland Way, Kirkland, WA 98033')).toBe('King');
    expect(countyFromText('950 Pacific Ave, Tacoma, WA 98402')).toBe('Pierce');
    expect(countyFromText('110 9th Ave SW, Puyallup, WA 98371')).toBe('Pierce');
    expect(countyFromText('12 Oak St, Portland, OR')).toBeNull();
  });
});

describe('collapseUnits', () => {
  const list = [
    { street: '5101 POWERHOUSE RD #39', formattedAddress: '5101 POWERHOUSE RD #39, YAKIMA, WA 98908', apn: '1' },
    { street: '5101 POWERHOUSE RD #40', formattedAddress: '5101 POWERHOUSE RD #40, YAKIMA, WA 98908', apn: '1' },
    { street: '5103 POWERHOUSE RD #1', formattedAddress: '5103 POWERHOUSE RD #1, YAKIMA, WA 98908', apn: '2' },
    { street: '5103 POWERHOUSE RD', formattedAddress: '5103 POWERHOUSE RD, YAKIMA, WA 98908', apn: '2' },
  ];
  it('shows one entry per property, without its unit', () => {
    const out = collapseUnits(list);
    expect(out.map((r) => r.formattedAddress)).toEqual(['5101 POWERHOUSE RD, YAKIMA, WA 98908', '5103 POWERHOUSE RD, YAKIMA, WA 98908']);
  });
  it('respects a limit on properties, not units', () => {
    expect(collapseUnits(list, 1)).toHaveLength(1);
  });
  it('shows a complex whose buildings have their own street numbers on one parcel as one property', () => {
    const complex = [
      { formattedAddress: '5101 POWERHOUSE RD #2, YAKIMA, WA', apn: '181316-41001' },
      { formattedAddress: '5103 POWERHOUSE RD #7, YAKIMA, WA', apn: '18131641001' },
      { formattedAddress: '5105 POWERHOUSE RD, YAKIMA, WA', apn: '181316-41001' },
      { formattedAddress: '5107 POWERHOUSE RD, YAKIMA, WA', apn: '181316-41002' },
    ];
    expect(collapseUnits(complex).map((r) => r.formattedAddress)).toEqual(['5101 POWERHOUSE RD, YAKIMA, WA', '5107 POWERHOUSE RD, YAKIMA, WA']);
    expect(collapseUnits(complex, 1)).toHaveLength(1);
  });
  it('joins street numbers linked through a shared parcel into the first listed', () => {
    const chain = [
      { formattedAddress: '10 A ST', apn: '1' },
      { formattedAddress: '12 A ST', apn: '2' },
      { formattedAddress: '12 A ST #1', apn: '1' },
    ];
    expect(collapseUnits(chain).map((r) => r.formattedAddress)).toEqual(['10 A ST']);
  });
  it('does not merge on a missing or all-zero parcel number', () => {
    const none = [
      { formattedAddress: '10 A ST', apn: '0' },
      { formattedAddress: '12 A ST', apn: '000' },
      { formattedAddress: '14 A ST' },
    ];
    expect(collapseUnits(none)).toHaveLength(3);
  });
});

describe('parcelDigits', () => {
  it('keeps digits only and treats zeros as no parcel', () => {
    expect(parcelDigits('181316-41001')).toBe('18131641001');
    expect(parcelDigits('D-12')).toBe('12');
    expect(parcelDigits('000')).toBe('');
    expect(parcelDigits(undefined)).toBe('');
  });
});

describe('expandAddressRange', () => {
  it('turns a range into one address per street number, on the same side of the street', () => {
    expect(expandAddressRange('1403\u20131407 S 18th Ave, Yakima, WA 98902')).toEqual(['1403 S 18th Ave, Yakima, WA 98902', '1405 S 18th Ave, Yakima, WA 98902', '1407 S 18th Ave, Yakima, WA 98902']);
    expect(expandAddressRange('1403-1405 S 18th Ave')).toEqual(['1403 S 18th Ave', '1405 S 18th Ave']);
  });
  it('reads a list of numbers', () => {
    expect(expandAddressRange('1403, 1405 & 1407 S 18th Ave, Yakima')).toEqual(['1403 S 18th Ave, Yakima', '1405 S 18th Ave, Yakima', '1407 S 18th Ave, Yakima']);
  });
  it('leaves a single address, or a range too wide to be one group, alone', () => {
    expect(expandAddressRange('5101 W Powerhouse Rd, Yakima')).toEqual(['5101 W Powerhouse Rd, Yakima']);
    expect(expandAddressRange('100-900 Main St')).toEqual(['100-900 Main St']);
  });
});
