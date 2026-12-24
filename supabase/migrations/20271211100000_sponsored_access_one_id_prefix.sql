set lock_timeout = '5s';

-- Sponsored access ids all start spon_. The rows copied from supported_access (20271207100000) kept their supa_ ids, so the
-- table held two prefixes and the code accepted both. Rewrite those ids, and everything that names them as text:
-- audit_log (the Activity Log), by entity_id and by the id inside its recorded changes. Nothing else references
-- sponsored_access.id (no foreign key, no other table with a column holding it).
--
-- Idempotent: it matches only supa_ ids, so a second run, or an empty table (local and CI), changes nothing. The row's
-- own triggers are switched off for the rewrite, otherwise the Activity Log would record an id change nobody made and
-- updated_at would move.

ALTER TABLE public.sponsored_access DISABLE TRIGGER audit_row_change;
ALTER TABLE public.sponsored_access DISABLE TRIGGER sponsored_access_updated_at;

UPDATE public.audit_log
SET entity_id = 'spon_' || substr(entity_id, 6),
    changes = regexp_replace(changes::text, '"supa_([A-Za-z0-9]{12})"', '"spon_\1"', 'g')::jsonb
WHERE entity_type = 'sponsored_access' AND entity_id LIKE 'supa\_%';

UPDATE public.sponsored_access
SET id = 'spon_' || substr(id, 6)
WHERE id LIKE 'supa\_%';

ALTER TABLE public.sponsored_access ENABLE TRIGGER audit_row_change;
ALTER TABLE public.sponsored_access ENABLE TRIGGER sponsored_access_updated_at;

COMMENT ON TABLE public.sponsored_access IS
  'Local: who paid for a member''s access when the member did not (comped: Quill & Cup; gifted: another member; scholarship: reserved), for a membership period or one purchase (Kajabi purchase id or event). Read by the billing reconciliation. Admin and assistant only. [id prefix: spon_]';
