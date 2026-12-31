/**
 * Version stamp of the financial engine's math. Baselines (frozen pro-formas) record it so you can tell which model
 * produced an expectation. Bump it whenever a change alters computed results (fixes included), and add a line here.
 *
 *  2026-09-30.1  partial-first-year fixed-rate payment no longer drifts; headline DSCR = first full year
 *  2026-09-30.2  lease expiry assumptions (extension option, vacancy then re-let)
 *  2026-09-30.3  a lease with no stated expiry assumption renews on current terms (was: income stops); investor default in Profile
 *  2026-09-30.4  going-in cap rate uses the first full year when year 1 is a partial lease year (was partial NOI / price, ~4%)
 *  2026-10-04.1  no hidden defaults: the engine refuses a deal that does not state its inputs; selling costs come off exit proceeds;
 *                loan amortization and maturity are separate; closing date, escalation, reserves, management, payroll and carrying
 *                costs are stated, not assumed
 *  2026-10-05.1  an apartment building is valued on its income at the exit cap rate (was: appreciation; single-family keeps appreciation);
 *                other income besides rent is an input (grows with rent, takes vacancy, carries no expense ratio)
 *  2026-12-18.1  portfolio IRR is one money-weighted IRR on the deals' pooled, dated equity flows (was: average of deal IRRs above 0%);
 *                aggregatePortfolio removed
 *  2026-12-23.1  no invented numbers (#224): an amount that is not a number ("1,200", "$950", "3%") is asked for again (was: read as
 *                0, as 1, or as a 2% appreciation); holding-period wealth uses the projections' cash invested and loan (was: ignored rehabBudget)
 */
export const ENGINE_VERSION = '2026-12-23.1';
