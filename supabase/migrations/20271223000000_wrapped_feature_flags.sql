-- The year in review ("Wrapped", docs/product/WRAPPED.md) starts off for everyone: `wrapped` says who can open the page (an
-- admin's own preview first, then a segment, then everyone), and `wrapped_notifications` says who gets the one-time
-- "your year is ready" message for real; for everyone else the sender only logs what it would have sent (dry run).
-- Data only, no schema change.
INSERT INTO feature_flags (feature_key, enabled_globally)
VALUES ('wrapped', false), ('wrapped_notifications', false)
ON CONFLICT (feature_key) DO NOTHING;
