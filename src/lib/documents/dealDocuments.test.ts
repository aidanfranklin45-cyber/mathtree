import { describe, it, expect } from 'vitest';
import * as dealDocuments from './dealDocuments';
import { opensInTab } from './dealDocuments';

describe('documents stored before #193', () => {
  it('opens a PDF or text file in a tab and downloads anything else', () => {
    expect(opensInTab('application/pdf')).toBe(true);
    expect(opensInTab('text/csv')).toBe(false);
  });
  it('has no way to store a new file: documents are read and then discarded', () => {
    expect(Object.keys(dealDocuments).filter((k) => /upload/i.test(k))).toEqual([]);
  });
});
