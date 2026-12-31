/**
 * The record that lets anyone justify a number in the engine: which documents were read, where each figure came from and the reasoning behind
 * it, what the seller merely claimed, the judgment calls made along the way, and what the owner decided. It is saved on the project when it is
 * created, as plain data. It holds no document text and no tenant names (only our own one-line explanations and the figures themselves).
 *
 * A figure that was read from a document or taken from the investor profile and then changed by the owner is recorded as the owner's.
 * Anything the owner simply typed, with no document or profile behind it, is theirs by default and is not listed.
 */

import type { TraceRow } from './lineage';

export interface RecordedCheck { label: string; ok: boolean; detail: string }

/** One place in one document a figure was read from. No line or page means the value could not be found in the document's text. */
export interface FigureSource {
  document: string;
  documentType: string;
  page: number | null;
  line: number | null;
  /** The line of the document, with names, phone numbers and emails hidden; the reader's quote when the line was not found. */
  snippet: string | null;
}

export interface RecordedDocument { name: string; type: string; /** The model that read it. */ model?: string }

export interface DocumentFigure {
  key: string;
  label: string;
  /** What was read, as shown to the owner. */
  text: string;
  /** The kind of document it was read from (offering_memorandum, rent_roll, ...). */
  documentType?: string;
  /** The value as the project stores it (a number or a string); undefined for a tenant list, which is compared by what it says in `text`. */
  value: number | string | undefined;
  how: string;
  reliability: string;
  /** What the project holds for this figure now, when it can be told; undefined when it cannot (so it is taken as unchanged). */
  current: number | string | undefined;
  sources?: FigureSource[];
}

export interface ProfileFigure { key: string; label: string; value: number | string; why?: string }

/** The closing date the investor profile supplied, as a figure of the record: the date, and the setting it came from. Null when the owner entered their own. */
export function closingFigure(closing: { date: string; weeks: number } | null | undefined): ProfileFigure | null {
  return closing?.date ? { key: 'closingDate', label: 'Closing date', value: closing.date, why: `set to close ${closing.weeks} weeks after the project is created` } : null;
}

export interface RecordedFigure {
  key: string;
  label: string;
  value: number | string | null;
  source: 'document' | 'profile' | 'owner';
  /** The reasoning: how it was found, or the owner's reason, or what they changed. */
  how: string;
  reliability?: string;
  /** The kind of document a figure read from a document came from. */
  documentType?: string;
  /** Where in the documents it was read. */
  sources?: FigureSource[];
}

export interface IntakeRecord {
  version: 1;
  recordedAt: string;
  documents: RecordedDocument[];
  figures: RecordedFigure[];
  claims: Array<{ label: string; value: number }>;
  notes: string[];
  /** The structural checks run on the documents (their own arithmetic) and how each came out. */
  checks?: RecordedCheck[];
  /** Each line the reader took from the documents: where it is in the document, what it was sorted into, and what that feeds. */
  lineage?: TraceRow[];
  /** What the owner decided where sources disagreed. */
  choices: Array<{ label: string; decision: string }>;
  /** The owner confirmed they reviewed everything read or filled in. The tool helps; the owner underwrites the deal. */
  verification?: { at: string; by: string; statement: string };
}

const cut = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const same = (a: number | string | undefined, b: number | string | undefined): boolean =>
  typeof a === 'number' || typeof b === 'number' ? Number(a) === Number(b) : String(a ?? '') === String(b ?? '');

export function buildIntakeRecord(args: {
  now?: Date;
  documents: RecordedDocument[];
  documentFigures: DocumentFigure[];
  profileFigures: ProfileFigure[];
  claims: Array<{ how: string; value: number }>;
  notes: string[];
  checks?: RecordedCheck[];
  lineage?: TraceRow[];
  choices: Array<{ label: string; decision: string }>;
  /** Who confirmed, when the project is created (the account that created it). */
  verifiedBy?: string;
}): IntakeRecord | null {
  const figures: RecordedFigure[] = [];
  for (const f of args.documentFigures) {
    const changed = f.current !== undefined && f.value !== undefined && !same(f.current, f.value);
    figures.push(changed
      ? { key: f.key, label: f.label, value: f.current as number | string, source: 'owner', how: cut(`Changed by you. The document said ${f.text}. ${f.how}`, 400), documentType: f.documentType, ...(f.sources ? { sources: f.sources } : {}) }
      : { key: f.key, label: f.label, value: f.value ?? null, source: 'document', how: cut(`${f.text}. ${f.how}`, 400), reliability: f.reliability, documentType: f.documentType, ...(f.sources ? { sources: f.sources } : {}) });
  }
  for (const p of args.profileFigures) {
    figures.push({ key: p.key, label: p.label, value: p.value, source: 'profile', how: cut(p.why ? `Your investor profile: ${p.why}` : 'Your investor profile', 400) });
  }
  if (args.documents.length === 0 && figures.length === 0) return null;
  return {
    version: 1,
    recordedAt: (args.now ?? new Date()).toISOString(),
    documents: args.documents.slice(0, 20).map((d) => ({ name: cut(d.name, 120), type: d.type, ...(d.model ? { model: cut(d.model, 80) } : {}) })),
    figures: figures.slice(0, 80),
    claims: args.claims.slice(0, 20).map((c) => ({ label: cut(c.how, 160), value: c.value })),
    notes: args.notes.slice(0, 20).map((n) => cut(n, 500)),
    ...(args.lineage && args.lineage.length > 0 ? { lineage: args.lineage.slice(0, 200).map((r) => ({ ...r, label: cut(r.label, 120), snippet: r.snippet ? cut(r.snippet, 160) : null })) } : {}),
    ...(args.checks && args.checks.length > 0 ? { checks: args.checks.slice(0, 20).map((c) => ({ label: cut(c.label, 120), ok: c.ok, detail: cut(c.detail, 400) })) } : {}),
    choices: args.choices.slice(0, 20).map((c) => ({ label: cut(c.label, 80), decision: cut(c.decision, 200) })),
    ...(args.verifiedBy ? { verification: { at: (args.now ?? new Date()).toISOString(), by: args.verifiedBy, statement: 'Reviewed and confirmed by the owner before the project was created.' } } : {}),
  };
}

/**
 * Adds a later reading to the record a project already has. Nothing read earlier is dropped: documents and lines accumulate, and a figure
 * applied again replaces only its own earlier entry, because the project now holds the new value.
 */
export function mergeIntakeRecord(
  prev: IntakeRecord | null | undefined,
  next: { documents: RecordedDocument[]; figures: RecordedFigure[]; lineage?: TraceRow[]; checks?: RecordedCheck[]; claims?: Array<{ how: string; value: number }>; notes?: string[]; now?: Date },
): IntakeRecord {
  const unique = <T>(items: T[], id: (t: T) => string): T[] => [...new Map(items.map((t) => [id(t), t])).values()];
  const replaced = new Set(next.figures.map((f) => f.key));
  const documents = unique([...(prev?.documents ?? []), ...next.documents.map((d) => ({ ...d, name: cut(d.name, 120) }))], (d) => `${d.name}|${d.type}`);
  const lineage = unique([...(prev?.lineage ?? []), ...(next.lineage ?? [])], (r) => JSON.stringify(r));
  const checks = unique([...(prev?.checks ?? []), ...(next.checks ?? [])], (c) => `${c.label}|${c.detail}`);
  const claims = unique([...(prev?.claims ?? []), ...(next.claims ?? []).map((c) => ({ label: cut(c.how, 160), value: c.value }))], (c) => `${c.label}|${c.value}`);
  return {
    ...prev,
    version: 1,
    recordedAt: (next.now ?? new Date()).toISOString(),
    documents: documents.slice(-40),
    figures: [...(prev?.figures ?? []).filter((f) => !replaced.has(f.key)), ...next.figures].slice(-120),
    claims: claims.slice(-40),
    notes: unique([...(prev?.notes ?? []), ...(next.notes ?? []).map((n) => cut(n, 500))], (n) => n).slice(-40),
    choices: prev?.choices ?? [],
    ...(lineage.length > 0 ? { lineage: lineage.slice(-400) } : {}),
    ...(checks.length > 0 ? { checks: checks.slice(-40) } : {}),
  };
}

/** What the fill produced and the owner has not yet turned into a saved record. Kept in the form (and its draft) until the project is created. */
export interface IntakeSnapshot {
  documents: RecordedDocument[];
  figures: Array<Omit<DocumentFigure, 'current'>>;
  claims: Array<{ how: string; value: number }>;
  notes: string[];
  checks?: RecordedCheck[];
  lineage?: TraceRow[];
}
