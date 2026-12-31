import React from 'react';
import type { IntakeRecord } from '../../lib/ingestion/intakeRecord';

/** Each figure that was read from a document, with the page and line it was read from: the record that stands in for the file. */
export const FigureSources: React.FC<{ record: Pick<IntakeRecord, 'figures'> | undefined; defaultOpen?: boolean }> = ({ record, defaultOpen = false }) => {
  const figures = (record?.figures ?? []).filter((f) => (f.sources?.length ?? 0) > 0);
  if (figures.length === 0) return null;
  return (
    <details open={defaultOpen} className="rounded-xl bg-slate-950/50 border border-slate-800">
      <summary className="cursor-pointer select-none px-3 py-2 text-xs font-bold text-slate-200">Where each applied figure was read ({figures.length})</summary>
      <ul className="px-3 pb-3 space-y-2">
        {figures.map((f) => (
          <li key={f.key} className="text-[11px] text-slate-300">
            <span className="font-bold text-slate-100">{f.label}</span>
            <span className="text-slate-500"> {f.source === 'document' ? '' : '(since changed; the document said otherwise)'}</span>
            <ul className="mt-0.5 space-y-0.5 pl-3">
              {f.sources!.map((s, i) => (
                <li key={i} className="break-words">
                  <span className="text-slate-400">{s.document}{s.page !== null ? `, page ${s.page}` : ''}{s.line !== null ? `, line ${s.line}` : ', not found in the document text'}: </span>
                  {s.snippet ? <span className="italic">“{s.snippet.replace(/\t+/g, '  |  ')}”</span> : null}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </details>
  );
};
