-- 17: stop keeping the original documents (#193).   *** NOT APPLIED. Review, then apply by hand in two steps. ***
--
-- Documents are read and then discarded. The record of where a figure came from is what was read from it: the figures, the evidence lines
-- and the page references (`assumptionBasis` and the intake record's lineage on each deal). Holding the originals (names, contact details,
-- financials) is a liability that record does not need. The app no longer uploads anything (PR for #193); this removes what draft 16 added.
--
-- STEP 1 can run as soon as the PR is merged: no client, old or new, can add a file any more. Existing files can still be opened.
-- STEP 2 deletes every stored original and CANNOT BE UNDONE. Before it, empty the `deal-documents` bucket and then delete the bucket
--   itself, both from the Supabase dashboard (Storage, deal-documents) or through the Storage API: Supabase refuses SQL deletes on its
--   storage tables. Download anything you want to keep first.

-- STEP 1 -------------------------------------------------------------------------------------------------------------------------------
BEGIN;
DROP POLICY IF EXISTS deal_documents_files_insert ON storage.objects;
DROP POLICY IF EXISTS deal_documents_insert ON public.deal_documents;
COMMIT;

-- STEP 2 (after the bucket is empty) ---------------------------------------------------------------------------------------------------
-- BEGIN;
-- DROP POLICY IF EXISTS deal_documents_files_select ON storage.objects;
-- DROP POLICY IF EXISTS deal_documents_files_delete ON storage.objects;
-- DROP TABLE IF EXISTS public.deal_documents;
-- COMMIT;
