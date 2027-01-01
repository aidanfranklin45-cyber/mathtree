// src/lib/profile.ts
// Secure investor profile and target rate management powered directly by Supabase backend
// and the manage-profile Edge Function. Zero dependency on client localStorage caching.

import { SUPABASE_URL, SUPABASE_ANON_KEY } from './supabase/client';
import { setExpiryDefaults } from './engine/expiryDefaults';
import { setAssumptionDefaults, markAssumptionDefaultsFailed, isEmptyAssumptions } from './engine/assumptionDefaults';
import { normalizeExpiryDefaults, type ExpiryMode } from '../../supabase/functions/_shared/leaseExpiry';
import { sanitizeAssumptions, suggestedStartingPoints, type UnderwritingAssumptions, type UnsavedProfileFigure } from '../../supabase/functions/_shared/underwritingAssumptions';

export interface AssociatedCompany {
  id: string;
  name: string;
  entity_type?: string;
  formation_state?: string | null;
  notes?: string | null;
  is_primary?: boolean;
  deals_count?: number;
  created_at?: string;
}

export interface InvestorProfile {
  id?: string | null;
  email?: string | null;
  fullName: string;
  companyName: string;
  primaryEntityId?: string | null;
  associatedCompanies?: AssociatedCompany[];
  formationState?: string;
  discountRate: number;         // Target rate (%/yr): the annual return the investor requires
  /** The briefs' stoplights: green when at least this many points above the target rate. */
  stoplightBandPoints: number;
  /** Red when more than this many points below the target rate; yellow in between. */
  stoplightRedPoints: number;
  /** The first light is red whatever the yield when income covers less than this share of the loan payment (0.80 = 80 cents of each dollar). */
  stoplightCoverageFloor: number;
  /** The lender view: the coverage a lender requires (DSCR), and the sponsor facts a loan package states. Blank means not provided. */
  minDscr: number;
  sponsorExperience: string;
  sponsorLiquidity: number | null;
  sponsorNetWorth: number | null;
  exitYear: number;             // Default Hold Period (Years)
  exitCapTiming: 'amortized' | 'day1';
  /** Whether the owner has ever saved their profile. The database fills 8% and 10 years by itself, so those two cannot say. */
  savedByOwner?: boolean;
  /** The target rate and/or hold that are still the built-in figure on a profile never saved. */
  unsaved?: UnsavedProfileFigure[];
  marketTier: string;
  propertyClass: string;
  /** What the analysis assumes after a lease ends, unless a property says otherwise (Edit Inputs). */
  leaseExpiryMode: ExpiryMode;
  leaseExpiryVacancyMonths: number;
  /** The owner's underwriting assumptions per asset class: the one place defaults live. Copied onto each new deal with its rationale. */
  underwritingAssumptions?: UnderwritingAssumptions;
  notification_email?: string | null;
  alert_preferences?: Record<string, unknown> | null;
}

export const DEFAULT_PROFILE: InvestorProfile = {
  fullName: 'Investor',
  companyName: 'MathTree Capital',
  primaryEntityId: null,
  associatedCompanies: [],
  discountRate: 8.0,          // Target rate (%/yr)
  stoplightBandPoints: 1,     // Points above the target rate that read as green
  stoplightRedPoints: 3,      // Points below the target rate beyond which it reads as red
  stoplightCoverageFloor: 0.8, // Income under this share of the loan payment reads as red
  minDscr: 1.25,              // Common lender covenant minimum; lenders differ
  sponsorExperience: '',
  sponsorLiquidity: null,
  sponsorNetWorth: null,
  exitYear: 10,               // Default Hold Period (Years)
  exitCapTiming: 'amortized', // 'amortized' | 'day1'
  marketTier: 'Tier 2',       // 'Tier 1' | 'Tier 2' | 'Tier 3'
  propertyClass: 'Class B',   // 'Class A' | 'Class B' | 'Class C'
  leaseExpiryMode: 'renew',   // 'renew' | 'relet' | 'vacant'
  leaseExpiryVacancyMonths: 6,
  underwritingAssumptions: { assets: {} },
};

// In-memory runtime cache for the active session (not stored in localStorage)
let cachedProfile: InvestorProfile = { ...DEFAULT_PROFILE };
let hasFetchedFromBackend = false;

function sanitizeProfile(raw: Partial<InvestorProfile>): InvestorProfile {
  const discountRateRaw = parseFloat(String(raw.discountRate ?? ''));
  const discountRate = isNaN(discountRateRaw) ? DEFAULT_PROFILE.discountRate : Math.max(0, Math.min(100, discountRateRaw));

  const bandRaw = parseFloat(String(raw.stoplightBandPoints ?? ''));
  const stoplightBandPoints = isNaN(bandRaw) ? DEFAULT_PROFILE.stoplightBandPoints : Math.max(0.1, Math.min(10, bandRaw));

  const redRaw = parseFloat(String(raw.stoplightRedPoints ?? ''));
  const stoplightRedPoints = isNaN(redRaw) ? DEFAULT_PROFILE.stoplightRedPoints : Math.max(0.5, Math.min(20, redRaw));

  const floorRaw = parseFloat(String(raw.stoplightCoverageFloor ?? ''));
  const stoplightCoverageFloor = isNaN(floorRaw) ? DEFAULT_PROFILE.stoplightCoverageFloor : Math.max(0.5, Math.min(1, floorRaw));

  const minDscrRaw = parseFloat(String(raw.minDscr ?? ''));
  const minDscr = isNaN(minDscrRaw) ? DEFAULT_PROFILE.minDscr : Math.max(1, Math.min(3, minDscrRaw));
  const sponsorExperience = String(raw.sponsorExperience ?? '').trim().slice(0, 600);
  const money = (v: unknown): number | null => { const x = parseFloat(String(v ?? '').replace(/[$,\s]/g, '')); return Number.isFinite(x) && x >= 0 ? x : null; };
  const sponsorLiquidity = money(raw.sponsorLiquidity);
  const sponsorNetWorth = money(raw.sponsorNetWorth);

  const exitYearRaw = parseInt(String(raw.exitYear ?? ''), 10);
  const exitYear = isNaN(exitYearRaw) ? DEFAULT_PROFILE.exitYear : Math.max(1, Math.min(50, exitYearRaw));

  const exitCapTiming = (raw.exitCapTiming === 'day1' || (raw.exitCapTiming as string) === 'immediate') ? 'day1' : 'amortized';

  const expiry = normalizeExpiryDefaults(raw as Record<string, unknown>);
  setExpiryDefaults(raw as Record<string, unknown>);

  // Nothing saved yet: the labelled starting points apply (and show in the profile) until the owner sets their own
  const stored = sanitizeAssumptions(raw.underwritingAssumptions);
  // Blanks are filled with the labelled convention for them (the owner's own figures are never touched), so a standard added later
  // never leaves a property asking for something the owner would expect to be assumed
  const underwritingAssumptions = suggestedStartingPoints(stored);
  // Only a profile save stores assumptions. The flag is kept once worked out, because the filled-in copy above is never empty.
  const savedByOwner = raw.savedByOwner ?? !isEmptyAssumptions(stored);
  const unsaved: UnsavedProfileFigure[] = savedByOwner ? [] : [
    ...(discountRate === DEFAULT_PROFILE.discountRate ? ['discountRate' as const] : []),
    ...(exitYear === DEFAULT_PROFILE.exitYear ? ['exitYear' as const] : []),
  ];
  setAssumptionDefaults({ assumptions: underwritingAssumptions, discountRate, exitYear, unsaved, stoplightBandPoints, stoplightRedPoints, stoplightCoverageFloor, minDscr });

  return {
    id: raw.id ?? null,
    email: raw.email ?? null,
    fullName: (raw.fullName || (raw as any).full_name || DEFAULT_PROFILE.fullName).trim(),
    companyName: (raw.companyName || (raw as any).company_name || DEFAULT_PROFILE.companyName).trim(),
    primaryEntityId: raw.primaryEntityId || (raw as any).primary_entity_id || null,
    associatedCompanies: Array.isArray(raw.associatedCompanies)
      ? raw.associatedCompanies
      : (Array.isArray((raw as any).associated_companies) ? (raw as any).associated_companies : []),
    formationState: raw.formationState ? String(raw.formationState).trim() : undefined,
    discountRate,
    stoplightBandPoints,
    stoplightRedPoints,
    stoplightCoverageFloor,
    minDscr,
    sponsorExperience,
    sponsorLiquidity,
    sponsorNetWorth,
    exitYear,
    exitCapTiming,
    savedByOwner,
    unsaved,
    marketTier: String(raw.marketTier || DEFAULT_PROFILE.marketTier).trim(),
    propertyClass: String(raw.propertyClass || DEFAULT_PROFILE.propertyClass).trim(),
    leaseExpiryMode: expiry.mode,
    leaseExpiryVacancyMonths: expiry.vacancyMonths,
    underwritingAssumptions,
    notification_email: raw.notification_email ?? null,
    alert_preferences: raw.alert_preferences ?? null,
  };
}

/**
 * Get current in-memory investor profile synchronously.
 * Prefills from user session metadata if available.
 */
export function getProfile(currentUser?: any): InvestorProfile {
  if (currentUser) {
    const meta = currentUser.user_metadata || {};
    if (meta.full_name && cachedProfile.fullName === DEFAULT_PROFILE.fullName) {
      cachedProfile.fullName = meta.full_name;
    }
    if (meta.company_name && cachedProfile.companyName === DEFAULT_PROFILE.companyName) {
      cachedProfile.companyName = meta.company_name;
    }
    if (meta.investor_profile && typeof meta.investor_profile === 'object') {
      cachedProfile = sanitizeProfile({ ...cachedProfile, ...meta.investor_profile });
    }
  }
  return { ...cachedProfile };
}

/**
 * Fetch profile from the backend manage-profile Edge Function or database.
 */
export async function fetchProfile(supabaseClient?: any, currentUser?: any): Promise<InvestorProfile> {
  const edgeUrl = `${SUPABASE_URL}/functions/v1/manage-profile`;

  let token = SUPABASE_ANON_KEY;
  if (supabaseClient) {
    try {
      const { data: sessionData } = await supabaseClient.auth.getSession();
      if (sessionData?.session?.access_token) {
        token = sessionData.session.access_token;
      }
    } catch (e) {
      console.warn('[profile] Could not extract session token:', e);
    }
  }

  try {
    const res = await fetch(edgeUrl, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${token}`,
        'apikey': SUPABASE_ANON_KEY,
        'Content-Type': 'application/json',
      },
    });

    if (res.ok) {
      const data = await res.json();
      if (data?.profile) {
        cachedProfile = sanitizeProfile(data.profile);
        hasFetchedFromBackend = true;
        return { ...cachedProfile };
      }
    }
  } catch (err) {
    console.warn('[profile] Failed to fetch profile from edge function, falling back to direct db:', err);
  }

  // Fallback: Direct DB query via supabase client if edge function unreachable
  if (supabaseClient && currentUser && currentUser.id) {
    try {
      const { data: row, error: rowError } = await supabaseClient
        .from('profiles')
        .select('*')
        .eq('id', currentUser.id)
        .maybeSingle();
      if (rowError) throw rowError;

      if (!row) {
        // Read successfully, and nothing saved yet: a profile known to be empty, so the labelled starting points apply
        cachedProfile = sanitizeProfile({ ...cachedProfile });
        hasFetchedFromBackend = true;
        return { ...cachedProfile };
      }
      if (row) {
        const prefs = (row.preferences && typeof row.preferences === 'object') ? row.preferences : {};
        cachedProfile = sanitizeProfile({
          id: row.id,
          email: row.email,
          fullName: row.full_name,
          companyName: row.company_name,
          primaryEntityId: row.primary_entity_id || null,
          discountRate: row.discount_rate !== null && row.discount_rate !== undefined ? Number(row.discount_rate) : prefs.discountRate,
          exitYear: row.exit_year !== null && row.exit_year !== undefined ? Number(row.exit_year) : prefs.exitYear,
          exitCapTiming: row.exit_cap_timing || prefs.exitCapTiming,
          marketTier: row.market_tier || prefs.marketTier,
          propertyClass: row.property_class || prefs.propertyClass,
          ...prefs,
        });
        hasFetchedFromBackend = true;
        return { ...cachedProfile };
      }
    } catch (dbErr) {
      console.warn('[profile] Fallback db fetch failed:', dbErr);
    }
  }

  // Neither path could read the profile. Properties that rely on it keep asking rather than run on figures the owner never set
  // (profile settings carried on the session itself still apply, and a profile loaded earlier stays in use).
  const fallback = getProfile(currentUser);
  if (!hasFetchedFromBackend) markAssumptionDefaultsFailed();
  return fallback;
}

/**
 * A visit with no signed-in owner (the demo and the public sample brief) has no saved profile: it is known to be empty, so the labelled
 * starting points apply. Signed-in visits load theirs with `fetchProfile` instead.
 */
export function loadSignedOutProfile(): InvestorProfile {
  cachedProfile = sanitizeProfile({ ...cachedProfile });
  return { ...cachedProfile };
}

/**
 * Save updated profile to backend Edge function and Supabase database.
 */
export async function saveProfile(
  updates: Partial<InvestorProfile>,
  supabaseClient?: any,
  currentUser?: any
): Promise<InvestorProfile> {
  const merged = sanitizeProfile({ ...cachedProfile, ...updates, savedByOwner: true });
  cachedProfile = merged;

  const edgeUrl = `${SUPABASE_URL}/functions/v1/manage-profile`;

  let token = SUPABASE_ANON_KEY;
  if (supabaseClient) {
    try {
      const { data: sessionData } = await supabaseClient.auth.getSession();
      if (sessionData?.session?.access_token) {
        token = sessionData.session.access_token;
      }
    } catch (e) {
      console.warn('[profile] Could not extract session token for save:', e);
    }
  }

  let savedSuccessfully = false;

  try {
    const res = await fetch(edgeUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'apikey': SUPABASE_ANON_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(merged),
    });

    if (res.ok) {
      const data = await res.json();
      if (data?.profile) {
        const wanted = JSON.stringify(merged.underwritingAssumptions ?? { assets: {} });
        const echoed = JSON.stringify(sanitizeAssumptions(data.profile.underwritingAssumptions));
        cachedProfile = sanitizeProfile({ ...data.profile, underwritingAssumptions: merged.underwritingAssumptions, stoplightBandPoints: merged.stoplightBandPoints, stoplightRedPoints: merged.stoplightRedPoints, stoplightCoverageFloor: merged.stoplightCoverageFloor, minDscr: merged.minDscr, sponsorExperience: merged.sponsorExperience, sponsorLiquidity: merged.sponsorLiquidity, sponsorNetWorth: merged.sponsorNetWorth });
        savedSuccessfully = true;
        // An edge function deployed before assumptions existed saves the rest and drops them: write them directly so they are never lost
        const bandEchoed = Number(data.profile.stoplightBandPoints);
        const bandLost = !(Math.abs(bandEchoed - merged.stoplightBandPoints) < 1e-9)
          || !(Math.abs(Number(data.profile.stoplightRedPoints) - merged.stoplightRedPoints) < 1e-9)
          || !(Math.abs(Number(data.profile.stoplightCoverageFloor) - merged.stoplightCoverageFloor) < 1e-9)
          || !(Math.abs(Number(data.profile.minDscr) - merged.minDscr) < 1e-9)
          || String(data.profile.sponsorExperience ?? '') !== merged.sponsorExperience
          || (data.profile.sponsorLiquidity ?? null) !== merged.sponsorLiquidity
          || (data.profile.sponsorNetWorth ?? null) !== merged.sponsorNetWorth;
        if ((wanted !== echoed || bandLost) && supabaseClient && currentUser?.id) {
          try {
            const { data: row } = await supabaseClient.from('profiles').select('preferences').eq('id', currentUser.id).maybeSingle();
            const prefs = row?.preferences && typeof row.preferences === 'object' ? row.preferences : {};
            const { error } = await supabaseClient.from('profiles').update({ preferences: { ...prefs, underwritingAssumptions: merged.underwritingAssumptions, stoplightBandPoints: merged.stoplightBandPoints, stoplightRedPoints: merged.stoplightRedPoints, stoplightCoverageFloor: merged.stoplightCoverageFloor, minDscr: merged.minDscr, sponsorExperience: merged.sponsorExperience, sponsorLiquidity: merged.sponsorLiquidity, sponsorNetWorth: merged.sponsorNetWorth } }).eq('id', currentUser.id);
            if (error) throw error;
          } catch (e) {
            console.warn('[profile] Could not store underwriting assumptions directly:', e);
            savedSuccessfully = false;
          }
        }
      }
    }
  } catch (err) {
    console.warn('[profile] Edge function save warning:', err);
  }

  // Fallback: If edge function wasn't reached, update public.profiles directly
  if (!savedSuccessfully && supabaseClient && currentUser && currentUser.id) {
    try {
      const { error: upsertError } = await supabaseClient.from('profiles').upsert({
        id: currentUser.id,
        full_name: merged.fullName,
        company_name: merged.companyName,
        primary_entity_id: merged.primaryEntityId || null,
        discount_rate: merged.discountRate,
        exit_year: merged.exitYear,
        exit_cap_timing: merged.exitCapTiming,
        market_tier: merged.marketTier,
        property_class: merged.propertyClass,
        preferences: {
          discountRate: merged.discountRate,
          stoplightBandPoints: merged.stoplightBandPoints,
          stoplightRedPoints: merged.stoplightRedPoints,
          stoplightCoverageFloor: merged.stoplightCoverageFloor,
          minDscr: merged.minDscr,
          sponsorExperience: merged.sponsorExperience,
          sponsorLiquidity: merged.sponsorLiquidity,
          sponsorNetWorth: merged.sponsorNetWorth,
          exitYear: merged.exitYear,
          exitCapTiming: merged.exitCapTiming,
          marketTier: merged.marketTier,
          propertyClass: merged.propertyClass,
          leaseExpiryMode: merged.leaseExpiryMode,
          leaseExpiryVacancyMonths: merged.leaseExpiryVacancyMonths,
          underwritingAssumptions: merged.underwritingAssumptions,
        },
        updated_at: new Date().toISOString(),
      });
      if (upsertError) throw upsertError;
      savedSuccessfully = true;
    } catch (dbErr) {
      console.error('[profile] Direct database fallback save failed:', dbErr);
    }
  }

  // Signed-in users must hear about a save that reached neither path (demo visits have no user and stay in memory).
  if (!savedSuccessfully && currentUser && currentUser.id) {
    throw new Error('Could not save profile. Check your connection or sign in again.');
  }

  return { ...cachedProfile };
}

/**
 * Resolve the target rate (the discount rate) using hierarchy:
 * Deal Specific Input -> Profile Global Setting -> Default (8.0%)
 */
export function resolveHurdleRate(dealDiscountRate?: number | string | null, profile?: Partial<InvestorProfile>): number {
  if (dealDiscountRate !== undefined && dealDiscountRate !== null && dealDiscountRate !== '') {
    const n = parseFloat(String(dealDiscountRate));
    if (!isNaN(n)) return n;
  }
  const prof = profile || cachedProfile;
  if (prof && prof.discountRate !== undefined && !isNaN(parseFloat(String(prof.discountRate)))) {
    return parseFloat(String(prof.discountRate));
  }
  return DEFAULT_PROFILE.discountRate;
}

// Bind to window.MathTreeProfile for seamless interop with HTML pages without legacy script tags
if (typeof window !== 'undefined') {
  (window as any).MathTreeProfile = {
    DEFAULT_PROFILE,
    getProfile,
    fetchProfile,
    saveProfile,
    resolveHurdleRate,
  };
}
