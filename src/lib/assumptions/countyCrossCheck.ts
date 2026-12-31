/**
 * The county cross-check: where the county's parcel record and a document both state the same physical fact about the property (land area,
 * year built, building area), say whether they agree. It is a tie-out for the owner to read, not an input: the engine never sees it.
 *
 * Pure. The county side is the parcel record saved on the deal (`assessorData`, the included `parcels`; the package's `totalAcreage` only when no included parcel states an area). The
 * document side is the intake record's figures that are still the document's (`source: 'document'`); a figure the owner changed is theirs,
 * not the document's, and is not compared. A figure missing on either side gives no line. Nothing is inferred or filled in.
 */

export type CountyCheckKey = 'acres' | 'yearBuilt' | 'buildingArea';

export interface CountyCheck {
  key: CountyCheckKey;
  label: string;
  county: number;
  document: number;
  agrees: boolean;
  /** One line: both figures and what the comparison found. */
  detail: string;
}

/** Land and building areas agree when they are within this share of the county's figure. */
export const AREA_TOLERANCE = 0.05;
/** Land areas this close (in acres) agree whatever the share: the two sides round differently. */
const ACRES_ROUNDING = 0.02;

const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? parseFloat(v.replace(/,/g, '')) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};
const acresText = (n: number) => `${Number(n.toFixed(2))} acres`;
const sqftText = (n: number) => `${Math.round(n).toLocaleString('en-US')} sq ft`;
const pctOff = (doc: number, county: number) => `${Math.round((Math.abs(doc - county) / county) * 100)}%`;

/** The parcels the deal underwrites: the included ones, or the single county record. */
function countyParcels(stored: Record<string, any>): any[] {
  const parcels = Array.isArray(stored.parcels) ? stored.parcels.filter((p: any) => p && typeof p === 'object' && p.included !== false) : [];
  if (parcels.length > 0) return parcels;
  return stored.assessorData && typeof stored.assessorData === 'object' ? [stored.assessorData] : [];
}

/** The document's reading of a figure, when it is still the document's. */
function documentValue(stored: Record<string, any>, key: string): number | null {
  const figures: any[] = Array.isArray(stored.intakeRecord?.figures) ? stored.intakeRecord.figures : [];
  const f = figures.find((x) => x && x.key === key && x.source === 'document');
  return f ? num(f.value) : null;
}

export function countyCrossCheck(stored: Record<string, any> | null | undefined): CountyCheck[] {
  if (!stored) return [];
  const parcels = countyParcels(stored);
  if (parcels.length === 0) return [];
  const many = parcels.length > 1;
  const checks: CountyCheck[] = [];

  /** Said when only some of the included parcels state a figure, so a partial total is never read as the whole. */
  const partial = (field: string): string => {
    const stating = parcels.filter((p) => num(p[field]) !== null).length;
    return many && stating < parcels.length ? ` (the county states it for ${stating} of ${parcels.length} parcels, so its total is partial)` : '';
  };

  // Land area: the included parcels. The saved package total is not updated when a parcel is switched off or added, so it is only the fallback
  const sumAcres = Math.round(parcels.reduce((s, p) => s + (num(p.acres) ?? 0), 0) * 1000) / 1000;
  const countyAcres = sumAcres > 0 ? sumAcres : many ? num(stored.totalAcreage) : null;
  const docAcres = documentValue(stored, 'acres');
  if (countyAcres !== null && docAcres !== null) {
    const diff = Math.abs(docAcres - countyAcres);
    const agrees = diff <= ACRES_ROUNDING || diff / countyAcres <= AREA_TOLERANCE;
    const county = many ? `${acresText(countyAcres)} across ${parcels.length} parcels` : acresText(countyAcres);
    checks.push({
      key: 'acres', label: 'Land area', county: countyAcres, document: docAcres, agrees,
      detail: (agrees
        ? `Land area agrees: the document says ${acresText(docAcres)}, the county ${county}`
        : `Land area differs: the document says ${acresText(docAcres)}, the county ${county} (${pctOff(docAcres, countyAcres)} apart)`) + partial('acres'),
    });
  }

  // Year built: the earliest building the county lists, with the range when it lists several
  const years = parcels.flatMap((p) => [num(p.yearBuilt), num(p.latestYearBuilt)]).filter((y): y is number => y !== null && y > 1700);
  const docYear = documentValue(stored, 'yearBuilt');
  if (years.length > 0 && docYear !== null) {
    const first = Math.min(...years);
    const last = Math.max(...years);
    const effective = parcels.map((p) => num(p.effectiveYearBuilt)).find((y) => y !== null && y > 1700) ?? null;
    const exact = docYear === first;
    const inRange = !exact && first !== last && docYear >= first && docYear <= last;
    const agrees = exact || inRange;
    const countyText = first === last ? `${first}` : `${first} to ${last} (several buildings)`;
    checks.push({
      key: 'yearBuilt', label: 'Year built', county: first, document: docYear, agrees,
      detail: exact ? `Year built agrees: ${docYear} in both`
        : inRange ? `Year built agrees: the document says ${docYear}, inside the county's ${countyText}`
        : effective !== null && docYear === effective ? `Year built differs: the document says ${docYear}, which is the county's effective year (after renovation); the county's year built is ${countyText}`
        : `Year built differs: the document says ${docYear}, the county ${countyText}`,
    });
  }

  // Building area: the county's floor area for every included parcel
  const sumArea = parcels.reduce((s, p) => s + (num(p.buildingSqFt) ?? 0), 0);
  const docArea = documentValue(stored, 'squareFeet');
  if (sumArea > 0 && docArea !== null) {
    const agrees = Math.abs(docArea - sumArea) / sumArea <= AREA_TOLERANCE;
    checks.push({
      key: 'buildingArea', label: 'Building area', county: sumArea, document: docArea, agrees,
      detail: (agrees
        ? `Building area agrees: the document says ${sqftText(docArea)}, the county ${sqftText(sumArea)}`
        : `Building area differs: the document says ${sqftText(docArea)}, the county ${sqftText(sumArea)} (${pctOff(docArea, sumArea)} apart). Documents often give rentable area and the county gross floor area`) + partial('buildingSqFt'),
    });
  }

  return checks;
}

/** The ledger's one-line summary of the cross-check, or null when there is nothing to compare. */
export function countyCrossCheckSummary(checks: CountyCheck[]): string | null {
  if (checks.length === 0) return null;
  const differ = checks.filter((c) => !c.agrees).map((c) => c.label.toLowerCase());
  if (differ.length === 0) return checks.length === 1 ? `Agrees on ${checks[0].label.toLowerCase()}` : `Agrees on all ${checks.length}`;
  return `Differs on ${differ.join(' and ')}`;
}
