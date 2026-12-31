import { describe, expect, it } from 'vitest';
import { buildApplication, figureRows, proposeChanges } from './apply';
import { attachSources } from './evidenceTrail';
import type { IntakeDocument } from './intake';
import { found, missing } from './intake';

const rollText = 'Unit,Tenant,Rent,Start,End\n1A,Jane Roe,5600,2026-01-01,2027-12-31';
const roll = {
  documentType: 'rent_roll', asOfDate: missing(), rentPeriod: found('monthly'), reportedTotalRent: missing(), reportedUnitCount: missing(), reportedOccupancyPercent: missing(),
  rows: [{ unit: found('1A'), tenantName: found('Jane Roe'), squareFeet: missing(), monthlyRent: found(5600), leaseStartDate: found('2026-01-01'), leaseEndDate: found('2027-12-31'), status: found('occupied'), securityDeposit: missing(), note: missing() }],
} as unknown as IntakeDocument;

const loanText = '--- Page 1 ---\nTerm sheet\n--- Page 2 ---\nInterest rate: 6.25%';
const loan = { documentType: 'loan_terms', loanAmount: missing(), interestRatePercent: found(6.25), rateType: missing(), termYears: missing(), amortizationYears: missing(), interestOnlyYears: missing(), originationFeePercent: missing(), minDscr: missing(), maxLtvPercent: missing(), prepaymentPenalty: missing() } as unknown as IntakeDocument;

const read = (doc: IntakeDocument, name: string, text: string, deal: { inputs: Record<string, unknown> }) => {
  const proposal = proposeChanges([doc], deal);
  attachSources(proposal, [{ doc, name, text }]);
  const ticked = new Set(proposal.changes.map((c) => c.key));
  return { proposal, ticked, app: buildApplication(deal, proposal, ticked, { documents: [{ name, type: doc.documentType }] }) };
};

describe('the record of where figures came from, once the file is let go', () => {
  it('keeps the line of a rent roll, with the tenant name hidden', () => {
    const { proposal, ticked } = read(roll, 'roll.csv', rollText, { inputs: {} });
    const leases = figureRows(proposal, ticked).find((f) => f.key === 'leases')!;
    expect(leases.sources).toEqual([{ document: 'roll.csv', documentType: 'rent_roll', page: null, line: 2, snippet: expect.stringContaining('5600') }]);
    expect(leases.sources![0].snippet).not.toContain('Jane');
  });

  it('keeps the page and line of a loan term, and a second document adds to the record', () => {
    const first = read(roll, 'roll.csv', rollText, { inputs: {} }).app.inputsPatch;
    const second = read(loan, 'loan.pdf', loanText, { inputs: first }).app.inputsPatch.intakeRecord as any;
    expect(second.documents.map((d: any) => d.name)).toEqual(['roll.csv', 'loan.pdf']);
    expect(second.figures.find((f: any) => f.key === 'leases').sources[0].document).toBe('roll.csv');
    expect(second.figures.find((f: any) => f.key === 'interestRate').sources[0]).toMatchObject({ page: 2, line: 4, snippet: 'Interest rate: 6.25%' });
  });
});
