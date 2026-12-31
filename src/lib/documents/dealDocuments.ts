/**
 * Original documents stored with a deal before #193. New documents are read and then discarded: the deal keeps the figures, the evidence lines
 * and the page references (`assumptionBasis`, the intake record's lineage), never the file. Nothing here uploads.
 *
 * What remains lets the owner open files stored earlier until they remove them (supabase/migrations_draft/17_stop_storing_documents.sql).
 * Once the bucket and the `deal_documents` table are gone, the list is simply empty.
 */

import { supabase } from '../supabase/client';

export const DEAL_DOCUMENT_BUCKET = 'deal-documents';

export interface StoredDocument {
  id: string;
  deal_id: string;
  file_name: string;
  storage_path: string;
  mime_type: string | null;
  size_bytes: number;
  doc_type: string | null;
  uploaded_at: string;
}

/** The documents stored with a deal before #193, newest first. Empty when there are none, or when the storage has been removed. */
export async function listDealDocuments(dealId: string): Promise<StoredDocument[]> {
  try {
    const { data, error } = await supabase.from('deal_documents' as never).select('*').eq('deal_id', dealId).order('uploaded_at', { ascending: false });
    if (error) return [];
    return (data as unknown as StoredDocument[]) ?? [];
  } catch {
    return [];
  }
}

/** The stored file itself, fetched through the signed-in session (no link is made, so there is nothing to share or expire). Null when it cannot be read. */
export async function downloadDealDocument(path: string): Promise<Blob | null> {
  try {
    const { data, error } = await supabase.storage.from(DEAL_DOCUMENT_BUCKET).download(path);
    return error ? null : data ?? null;
  } catch {
    return null;
  }
}

/** Whether a browser can show the file in a tab (a PDF or plain text); any other file is downloaded. */
export const opensInTab = (mime: string | null): boolean => mime === 'application/pdf' || mime === 'text/plain';
