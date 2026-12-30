import { describe, it, expect } from 'vitest';
import { joinPages, linesFromPieces, needsReading, piecesFromWords, flatShare, unreadNotes } from './extractText';
import { redactForModel } from '@engine/redact';

const p = (str: string, x: number, y: number) => ({ str, x, y, width: str.length * 5 });

describe('linesFromPieces', () => {
  it('rebuilds rows and columns so a PDF rent roll keeps its tenant column', () => {
    const text = linesFromPieces([
      p('Rent', 300, 700), p('Unit', 50, 700.5), p('Tenant', 120, 700), p('Phone', 400, 700),
      p('101', 50, 680), p('Jane Doe', 120, 680), p('1500', 300, 680), p('509-555-1234', 400, 680),
      p('102', 50, 660), p('Vacant', 120, 660), p('0', 300, 660),
    ]);
    expect(text.split('\n')).toHaveLength(3);
    expect(text.split('\n')[1]).toBe('101\tJane Doe\t1500\t509-555-1234');
    const r = redactForModel(text);
    expect(r.text).not.toMatch(/Jane|555-1234/);
    expect(r.text).toContain('Vacant');
  });
});

describe('joinPages', () => {
  it('drops a footer repeated on every page but keeps repeated table headers and rows', () => {
    const header = 'Unit\tTenant\tRent';
    const pages = ['Acme Brokerage Confidential\n' + header + '\n101\tJane Doe\t1500', 'Acme Brokerage Confidential\n' + header + '\n102\tBob Roe\t1600', 'Acme Brokerage Confidential\n' + header + '\n103\tAnn Poe\t1700'];
    const text = joinPages(pages);
    expect(text).not.toContain('Confidential');
    expect(text.split(header).length - 1).toBe(3);
    expect(text).toContain('103\tAnn Poe\t1700');
    expect(redactForModel(text).text).not.toMatch(/Jane|Bob|Ann/);
  });

  it('starts every page with a marker, so a figure can be traced to its page', () => {
    const text = joinPages(['Page one line', 'Page two line']);
    expect(text.split('\n')).toEqual(['--- Page 1 ---', 'Page one line', '--- Page 2 ---', 'Page two line']);
  });
});

describe('needsReading', () => {
  const prose = 'This offering is for the purchase of a fully occupied leased multi-tenant investment property in downtown Yakima with four tenants on triple net leases and a stable rent roll. '.repeat(3);

  it('leaves a page with ordinary text alone', () => {
    expect(needsReading(prose)).toBeNull();
    expect(needsReading(prose + ' It’s “NNN” – 5% • 2%/year')).toBeNull();
  });

  it('flags a page with only a footer and a title (a table pasted in as a picture)', () => {
    expect(needsReading('811 W Yakima Ave | 3\nRent Roll & NOI Calcs')).toBe('empty');
  });

  it('flags a page whose font came out as symbols', () => {
    expect(needsReading('THIS OFFERING i¨ fz ¶he zz ¶¾oi¶Ý ¶z ¾ cha¨e a f¾llÝ zcc¾ied oe¶ lea¨ed m¾l¶i-¶eoao¶ ioÖe¨¶meo¶ in Yakima AÖe '.repeat(4))).toBe('garbled');
  });
});

describe('piecesFromWords', () => {
  const w = (text: string, x0: number, y0: number, x1: number, y1: number, confidence = 90) => ({ text, confidence, bbox: { x0, y0, x1, y1 } });

  it('rebuilds a picture table into rows and tab-separated columns, top to bottom', () => {
    const text = linesFromPieces(piecesFromWords([
      w('Suite', 100, 100, 180, 120), w('Rent', 700, 102, 780, 122),
      w('101', 100, 160, 150, 180), w('$1,206.64', 700, 161, 840, 181),
    ]));
    expect(text).toBe('Suite\tRent\n101\t$1,206.64');
  });

  it('drops low-confidence words, which are what OCR makes of a photograph', () => {
    const text = linesFromPieces(piecesFromWords([w('Rent', 100, 100, 180, 120), w('xq~', 300, 100, 360, 120, 20)]));
    expect(text).toBe('Rent');
  });
});

describe('flatShare', () => {
  const px = (r: number, g: number, b: number, n: number) => Array.from({ length: n }, () => [r, g, b, 255]).flat();
  const share = (...parts: number[][]) => flatShare(new Uint8ClampedArray(parts.flat()));

  it('is high for a table on white, tinted or dark paper', () => {
    expect(share(px(255, 255, 255, 80), px(10, 20, 90, 20))).toBe(1);
    expect(share(px(214, 232, 248, 85), px(20, 20, 20, 10), px(120, 130, 140, 5))).toBeCloseTo(0.95);
    expect(share(px(15, 30, 70, 85), px(255, 255, 255, 10), px(130, 140, 160, 5))).toBeCloseTo(0.95);
  });

  it('is low for a photograph, which spreads over many colours', () => {
    const photo = Array.from({ length: 100 }, (_, i) => px((i * 37) % 256, (i * 91) % 256, (i * 53) % 256, 1));
    expect(share(...photo)).toBeLessThan(0.1);
  });

  it('is zero for nothing', () => {
    expect(share()).toBe(0);
  });
});

describe('unreadNotes', () => {
  it('names every page that was not read again', () => {
    const notes = unreadNotes([2, 4], [5]);
    expect(notes[0]).toContain('Pages 2, 4');
    expect(notes[0]).toContain('not read');
    expect(notes[1]).toContain('Page 5');
    expect(notes[1]).toContain('garbled');
    expect(unreadNotes([], [])).toEqual([]);
  });
});
