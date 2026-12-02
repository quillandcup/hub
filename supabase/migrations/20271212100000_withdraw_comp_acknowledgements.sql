-- Withdraw the old "Complimentary" billing acknowledgements. Who paid (comped, gifted, scholarship) is recorded as
-- Sponsored access (`sponsored_access`), which the billing reconciliation reads; staff re-entered every comp mark there,
-- and billing rows are now only ever dismissed with a note. A comp mark left active would still hide its row from the
-- to-do count, so it is withdrawn the way the table itself withdraws a mark: revoked, never deleted (the row, its note
-- and who made it stay as history). The person who made the mark is recorded as the one who withdrew it, since
-- `revoked_by` must name a user and this is the retiring of their own decision. A mark whose maker is unknown (none in
-- production) cannot be revoked here; it stays a plain dismissal like the other old reasons.
-- Data only: no column, constraint or table changes (the contract step drops the old reasons later, docs/TODO.md,
-- "Sponsored access: the rest of the series"). Idempotent: a second run finds nothing active.

set lock_timeout = '5s';

UPDATE public.billing_acknowledgements
SET revoked_at = now(), revoked_by = acknowledged_by
WHERE reason = 'comp'
  AND revoked_at IS NULL
  AND acknowledged_by IS NOT NULL;
