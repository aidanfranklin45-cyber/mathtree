/**
 * The signed-in investor's underwriting assumptions (set in their profile), held here, away from the profile and network code, so the
 * engine wrapper can read them synchronously and tests stay free of the Supabase client. Same shape as `expiryDefaults.ts`.
 *
 * A property that does not state an assumption the engine needs (vacancy, expense ratio, selling costs, reserves, carrying costs, ...) is
 * computed with the owner's assumption for it, live: change the assumption in the profile and every property that relies on it follows.
 * Facts about a deal (closing date, the loan, a lease's rent) are never filled from here. Before the profile has loaded nothing is filled.
 */
import { useSyncExternalStore } from 'react';
import type { UnderwritingAssumptions, UnsavedProfileFigure } from '../../../supabase/functions/_shared/underwritingAssumptions';

export interface AssumptionDefaults {
  assumptions: UnderwritingAssumptions;
  /** The profile's target rate and hold, which sit beside the assumptions in the profile. */
  discountRate?: number;
  exitYear?: number;
  /** Which of the two the owner has never saved (a built-in 8% or 10 years), so it is not called theirs. */
  unsaved?: readonly UnsavedProfileFigure[];
  /** How far above the target rate before the light is green, in percentage points. */
  stoplightBandPoints?: number;
  /** How far below the target rate before the light is red, in percentage points. */
  stoplightRedPoints?: number;
  /** Coverage (income over loan payments) below which the first light is red whatever the yield. */
  stoplightCoverageFloor?: number;
  /** The lender's minimum debt service coverage, from the profile. */
  minDscr?: number;
}

/** No assumption has been saved yet: the labelled starting points apply until the owner sets their own. */
export const isEmptyAssumptions = (a: UnderwritingAssumptions | null | undefined): boolean =>
  !a || (Object.keys(a.assets ?? {}).length === 0 && a.taxRate === undefined && a.propertyTaxRatePercent === undefined && a.assumedClosingWeeks === undefined);

/**
 * Whether the owner's profile is known yet. Until it is `loaded`, nothing here is used to fill a property (the engine asks for what is
 * missing instead), so no screen ever shows a number built on figures the owner never set. `failed` means the profile could not be read.
 */
export type AssumptionDefaultsStatus = 'loading' | 'loaded' | 'failed';

// Nothing is known before the profile loads: no figure is held here, so none can leak into a result
let current: AssumptionDefaults = { assumptions: { assets: {} } };
let status: AssumptionDefaultsStatus = 'loading';
let version = 0;
const listeners = new Set<() => void>();

export const getAssumptionDefaults = (): AssumptionDefaults => current;
export const getAssumptionDefaultsVersion = (): number => version;
export const getAssumptionDefaultsStatus = (): AssumptionDefaultsStatus => status;

const notify = () => { version += 1; listeners.forEach((l) => l()); };

/** The owner's profile has loaded (a profile known to be empty included, which gets the labelled starting points). */
export function setAssumptionDefaults(next: AssumptionDefaults): void {
  const changed = status !== 'loaded' || JSON.stringify(next) !== JSON.stringify(current);
  if (!changed) return;
  current = next;
  status = 'loaded';
  notify();
}

/** The profile could not be read. Properties that rely on it keep asking for those figures; a profile loaded earlier stays in use. */
export function markAssumptionDefaultsFailed(): void {
  if (status !== 'loading') return;
  status = 'failed';
  notify();
}

export function subscribeAssumptionDefaults(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** Re-renders the caller when the owner's assumptions change, so figures that rely on them follow. Returns a version to use in memo deps. */
export function useAssumptionVersion(): number {
  return useSyncExternalStore(subscribeAssumptionDefaults, getAssumptionDefaultsVersion);
}
