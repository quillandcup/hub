-- The day an offer was really granted, for holders who have no purchase (docs/product/COURSES.md, "Access from held offers").
-- Kajabi's API does not say when an offer was granted, so access on a timed course started from first_seen_at (the day the Hub
-- first saw the holder), later than the truth. The date is on the contact's Products tab in Kajabi's admin; the logged-in-browser
-- capture (`npm run courses:content -- --course <id> --grant-dates`) reads it and sends it to
-- POST /api/import/kajabi-offer-holders/granted-on, which writes only this column.
--
-- Expand only: one nullable column. It is on the holder row itself, so the existing removal on request (which deletes the
-- member's holder rows) covers it, and a holder re-fetched or restored by the sync keeps it (the sync never writes it).

set lock_timeout = '5s';

ALTER TABLE bronze.kajabi_offer_holders ADD COLUMN granted_on date;

COMMENT ON COLUMN bronze.kajabi_offer_holders.granted_on IS
  'The day the offer was granted, as Kajabi shows it on the contact''s Products tab (an org-timezone calendar date). Null = not captured yet: access then starts from first_seen_at. Written only by the granted-on route.';

NOTIFY pgrst, 'reload schema';
