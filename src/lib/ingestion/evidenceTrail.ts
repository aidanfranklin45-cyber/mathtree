/**
 * Where each proposed figure was read. The originals are not kept (#193), so before a document is let go, every figure built from it is tied to
 * the page and line of its text, with that line saved. Works for every document type, because it follows the fields `toDealInputs` used.
 *
 * Tenant names, phone numbers and emails are hidden in the saved lines, the same way they are hidden from the reader. Pure.
 */

import { redactForModel } from '../../../supabase/functions/_shared/redact';
import type { IntakeDocument } from './intake';
import { val } from './intake';
import type { Proposal } from './apply';
import type { FigureSource } from './intakeRecord';
import { documentLines, locate, locateText, UNGROUNDED_NOTE } from './lineage';
import type { FieldRead } from './toDealInputs';

export interface ReadText { doc: IntakeDocument; name: string; text: string }

/** The most places recorded for one figure (a long rent roll); the rest are counted, never silently dropped. */
export const MAX_SOURCES = 60;

const tenantNames = (doc: IntakeDocument): string[] => {
  const names = doc.documentType === 'rent_roll' ? doc.rows.map((r) => val(r.tenantName)) : doc.documentType === 'lease' ? [val(doc.tenantName)] : [];
  return names.filter((n): n is string => !!n && !/^\[TENANT_\d+\]$/.test(n));
};

const cut = (s: string): string => (s.length > 160 ? `${s.slice(0, 159)}…` : s);

/** Adds `sources` to every change (and each competing reading) of a proposal made from these documents. Changes the proposal in place. */
export function attachSources(proposal: Proposal, reads: ReadText[]): void {
  const docs = new Map(reads.map((r) => {
    const names = tenantNames(r.doc);
    const hidden = (s: string) => redactForModel(s, { knownNames: names }).text;
    // The whole text is redacted once, so a name found under a table's header is hidden in its row; line numbers are unchanged
    const safeLines = hidden(r.text).split('\n');
    return [r.doc, { ...r, lines: documentLines(r.text), safeLines, hidden }] as const;
  }));

  const place = (f: FieldRead): FigureSource | null => {
    const d = docs.get(f.doc);
    if (!d) return null;
    const quote = f.quote && f.quote !== UNGROUNDED_NOTE ? f.quote : undefined;
    const quoted = quote ? locateText(d.lines, quote) : null;
    const quotedHasIt = quoted && (typeof f.value !== 'number' || locate([{ text: quoted.snippet, line: quoted.line, page: quoted.page }], f.value) !== null);
    const hit = quotedHasIt ? quoted : typeof f.value === 'number' ? locate(d.lines, f.value) : locateText(d.lines, f.value) ?? quoted;
    const snippet = hit ? cut((d.safeLines[hit.line - 1] ?? '').trim()) : quote ? cut(d.hidden(quote)) : null;
    return { document: d.name, documentType: d.doc.documentType, page: hit?.page ?? null, line: hit?.line ?? null, snippet };
  };

  // One entry per line of a document: several fields of a rent roll row sit on the same line
  const sourcesOf = (fields: FieldRead[] | undefined): FigureSource[] => {
    const all = (fields ?? []).flatMap((f) => place(f) ?? []);
    const unique = [...new Map(all.map((s) => [`${s.document}|${s.line ?? s.snippet}`, s])).values()];
    if (unique.length <= MAX_SOURCES) return unique;
    const first = unique[0];
    return [...unique.slice(0, MAX_SOURCES - 1), { document: first.document, documentType: first.documentType, page: null, line: null, snippet: `${unique.length - MAX_SOURCES + 1} more lines not saved` }];
  };

  const provenance = proposal.patch.provenance;
  for (const c of proposal.changes) {
    const keys = [c.key, ...(c.also ?? []).map((a) => a.key)];
    const own = keys.flatMap((k) => provenance[k]?.reads ?? []);
    const sources = sourcesOf(own);
    if (sources.length > 0) c.sources = sources;
    for (const a of c.alternatives ?? []) {
      const other = (proposal.patch.alternatives[c.key] ?? []).find((x) => x.value === a.value);
      const found = sourcesOf(other?.reads);
      if (found.length > 0) a.sources = found;
    }
  }
}
