/**
 * TEST SETUP ONLY (vitest `setupFiles`). The app starts with the owner's profile not yet loaded, and then fills nothing (#222). Tests run
 * as if a profile with nothing saved has loaded, so the labelled starting points apply, which is what they were written against. A test
 * about the loading state itself re-imports fresh modules (see `assumptionDefaultsLoad.test.ts`).
 */
import { setAssumptionDefaults } from '../lib/engine/assumptionDefaults';
import { suggestedStartingPoints } from '../../supabase/functions/_shared/underwritingAssumptions';

setAssumptionDefaults({
  assumptions: suggestedStartingPoints(null),
  discountRate: 8, exitYear: 10, stoplightBandPoints: 1, stoplightRedPoints: 3, stoplightCoverageFloor: 0.8, minDscr: 1.25,
});
