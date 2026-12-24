set lock_timeout = '5s';

-- Sponsored access, under its final name. Who paid for a member's access when the member did not (kind comped, gifted or
-- scholarship; a membership period or one purchase) was first the table sponsored_access (20271201200001, with a `sponsor`
-- column) and then supported_access (20271203000000, with `kind`). The owner settled on "Sponsored access" as the name, so
-- the table is sponsored_access again, in today's shape. docs/architecture/BILLING_RECONCILIATION.md, "Sponsored access".
--
-- Expand and switch (the contract is docs/TODO.md, "Drop the supported_access table"):
--   1. The old sponsored_access (the `sponsor` shape) is dropped. It has been empty since supported_access replaced it, and
--      the guard below stops this migration if it holds a row.
--   2. A new sponsored_access with exactly supported_access's shape: columns, constraints, indexes, the admin and assistant
--      policies (is_assistant(), 20271202000000), the audit trigger, the member_data_handling rows, the comments.
--   3. Every row of supported_access is copied with its id, created_by and timestamps (idempotent: ON CONFLICT on the id).
--      The ids are kept, so the Activity Log and anything else that names a row still finds it.
--   4. The Activity Log rows already written for supported_access are relabelled sponsored_access (same ids, same rows).
--   5. Until the contract drops it, supported_access stays as it is (the code live during the deploy reads and writes it,
--      since migrations run before the deploy), and a mirror trigger copies every insert, update and delete made there into
--      sponsored_access, so nothing staff record in that window is lost. The mirror also moves that change's Activity Log
--      row over, so one change is logged once, as sponsored_access. Once the new code is live nothing writes supported_access.
--   6. reprocess_members_atomic reads sponsored_access (Step 4).
--
-- Id prefix: new rows get spon_. A prefix is unique across tables (resource-ids.md) and supported_access keeps supa_ until it
-- is dropped, so the new table cannot share it; spon_ is the name's own prefix and belonged only to the old sponsored_access,
-- which never held a row in production and has no Activity Log row. The rows copied in keep their supa_ ids.
-- Admin and assistant only (permissions members.sponsored_access.read / .write).

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.sponsored_access) THEN
    RAISE EXCEPTION 'sponsored_access (the old shape) holds rows; it was expected to be empty. Stop and look before dropping it.';
  END IF;
END $$;

-- Approved ban-drop-table ignore: the owner approved dropping the old, empty sponsored_access table on 2026-12-01; no code reads it since PR #1901, and the guard above stops this migration if it holds a row.
-- squawk-ignore ban-drop-table
DROP TABLE public.sponsored_access;

CREATE TABLE public.sponsored_access (
  id text PRIMARY KEY DEFAULT public.new_id('spon'),
  member_id text NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  covers text NOT NULL CHECK (covers IN ('membership', 'event', 'course', 'program')),
  starts_on date,
  ends_on date,
  kajabi_purchase_id text CHECK (kajabi_purchase_id IS NULL OR btrim(kajabi_purchase_id) <> ''),
  event_id text REFERENCES public.community_events(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('comped', 'gifted', 'scholarship')),
  giver_member_id text REFERENCES public.members(id) ON DELETE SET NULL,
  in_exchange_for text CHECK (in_exchange_for IS NULL OR char_length(in_exchange_for) <= 300),
  note text CHECK (note IS NULL OR char_length(note) <= 1000),
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sponsored_access_dates_in_order CHECK (ends_on IS NULL OR starts_on IS NULL OR ends_on >= starts_on),
  CONSTRAINT sponsored_access_membership_is_a_period CHECK (covers <> 'membership' OR (starts_on IS NOT NULL AND kajabi_purchase_id IS NULL AND event_id IS NULL)),
  CONSTRAINT sponsored_access_purchase_has_a_reference CHECK (covers = 'membership' OR kajabi_purchase_id IS NOT NULL OR event_id IS NOT NULL),
  CONSTRAINT sponsored_access_event_id_on_events CHECK (event_id IS NULL OR covers = 'event'),
  CONSTRAINT sponsored_access_giver_is_someone_else CHECK (giver_member_id IS NULL OR giver_member_id <> member_id)
);

CREATE INDEX idx_sponsored_access_member_id ON public.sponsored_access (member_id);
CREATE INDEX idx_sponsored_access_giver_member_id ON public.sponsored_access (giver_member_id) WHERE giver_member_id IS NOT NULL;
CREATE INDEX idx_sponsored_access_event_id ON public.sponsored_access (event_id) WHERE event_id IS NOT NULL;

COMMENT ON TABLE public.sponsored_access IS
  'Local: who paid for a member''s access when the member did not (comped: Quill & Cup; gifted: another member; scholarship: reserved), for a membership period or one purchase (Kajabi purchase id or event). Read by the billing reconciliation. Admin and assistant only. Rows copied from supported_access keep their supa_ ids. [id prefix: spon_]';
COMMENT ON COLUMN public.sponsored_access.kind IS 'Who paid: comped (Quill & Cup), gifted (another member, giver_member_id), scholarship (the scholarship fund; reserved, not offered yet).';
COMMENT ON COLUMN public.sponsored_access.ends_on IS 'Last day covered (Eastern), inclusive; null on a membership period is open-ended.';
COMMENT ON COLUMN public.sponsored_access.giver_member_id IS 'Who gave it, when kind = gifted. Required by the app, not by a CHECK (ON DELETE SET NULL).';

CREATE TRIGGER sponsored_access_updated_at BEFORE UPDATE ON public.sponsored_access
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Row-level security follows the permissions: the admin, and the assistant through is_assistant(), never a widened is_admin().
ALTER TABLE public.sponsored_access ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins can view sponsored_access" ON public.sponsored_access
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
CREATE POLICY "Admins can insert sponsored_access" ON public.sponsored_access
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_admin()));
CREATE POLICY "Admins can update sponsored_access" ON public.sponsored_access
  FOR UPDATE TO authenticated USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));
CREATE POLICY "Admins can delete sponsored_access" ON public.sponsored_access
  FOR DELETE TO authenticated USING ((SELECT public.is_admin()));
CREATE POLICY "Assistants can view sponsored_access" ON public.sponsored_access
  FOR SELECT TO authenticated USING ((SELECT public.is_assistant()));
CREATE POLICY "Assistants can insert sponsored_access" ON public.sponsored_access
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_assistant()));
CREATE POLICY "Assistants can update sponsored_access" ON public.sponsored_access
  FOR UPDATE TO authenticated USING ((SELECT public.is_assistant())) WITH CHECK ((SELECT public.is_assistant()));
CREATE POLICY "Assistants can delete sponsored_access" ON public.sponsored_access
  FOR DELETE TO authenticated USING ((SELECT public.is_assistant()));

REVOKE ALL ON public.sponsored_access FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sponsored_access TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sponsored_access TO service_role;

-- The Activity Log: added, changed, removed. What staff typed (the note, what it was in exchange for) is logged as changed and never with its value.
CREATE TRIGGER audit_row_change AFTER INSERT OR UPDATE OR DELETE ON public.sponsored_access
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('sponsored_access', 'id', 'note,in_exchange_for');

-- The old table's rows here went with it (DROP TABLE does not touch this list); the same decisions, for the new table.
INSERT INTO public.member_data_handling (table_name, column_name, action, why) VALUES
  ('sponsored_access', 'member_id', 'delete', 'a staff record of who paid for the member''s access, with free text that can name them'),
  ('sponsored_access', 'giver_member_id', 'null', 'who gave another member their access: the receiver keeps the row and loses the link')
ON CONFLICT (table_name, column_name) DO UPDATE SET action = EXCLUDED.action, why = EXCLUDED.why;

-- Every row of supported_access, with its id. Logged as nothing: the rows are not new, their history is relabelled below.
INSERT INTO public.sponsored_access (id, member_id, covers, starts_on, ends_on, kajabi_purchase_id, event_id, kind, giver_member_id, in_exchange_for, note, created_by, created_at, updated_at)
SELECT id, member_id, covers, starts_on, ends_on, kajabi_purchase_id, event_id, kind, giver_member_id, in_exchange_for, note, created_by, created_at, updated_at
FROM public.supported_access
ON CONFLICT (id) DO NOTHING;

DELETE FROM public.audit_log
WHERE entity_type = 'sponsored_access' AND txid = txid_current() AND action = 'insert';

UPDATE public.audit_log SET entity_type = 'sponsored_access' WHERE entity_type = 'supported_access';

-- The deploy window: the code live until the deploy writes supported_access. Mirror each write into sponsored_access, with
-- the same id, and move the Activity Log row that write made (supported_access's audit trigger fires first: AFTER
-- triggers on a table run in name order, and audit_row_change sorts before sponsored_access_mirror) onto sponsored_access,
-- so the change is logged once. Dropped with supported_access.
--
-- After the deploy, supported_access goes stale while the new code edits sponsored_access, and it can still be written
-- indirectly: a member merge or removal deletes the old member (cascading to supported_access), and a removed giver is set
-- null. So the mirror never copies a whole stale row over a newer one: an update changes a column of sponsored_access only
-- where it still holds the value supported_access had before (a three-way merge), and a delete removes the row only if it
-- still matches supported_access's row. sponsored_access's own foreign keys cascade for it anyway.
CREATE FUNCTION public.mirror_supported_access_to_sponsored_access() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.sponsored_access (id, member_id, covers, starts_on, ends_on, kajabi_purchase_id, event_id, kind, giver_member_id, in_exchange_for, note, created_by, created_at, updated_at)
    VALUES (NEW.id, NEW.member_id, NEW.covers, NEW.starts_on, NEW.ends_on, NEW.kajabi_purchase_id, NEW.event_id, NEW.kind, NEW.giver_member_id, NEW.in_exchange_for, NEW.note, NEW.created_by, NEW.created_at, NEW.updated_at)
    ON CONFLICT (id) DO NOTHING;
  ELSIF TG_OP = 'UPDATE' THEN
    UPDATE public.sponsored_access s SET
      member_id = CASE WHEN s.member_id IS NOT DISTINCT FROM OLD.member_id THEN NEW.member_id ELSE s.member_id END,
      covers = CASE WHEN s.covers IS NOT DISTINCT FROM OLD.covers THEN NEW.covers ELSE s.covers END,
      starts_on = CASE WHEN s.starts_on IS NOT DISTINCT FROM OLD.starts_on THEN NEW.starts_on ELSE s.starts_on END,
      ends_on = CASE WHEN s.ends_on IS NOT DISTINCT FROM OLD.ends_on THEN NEW.ends_on ELSE s.ends_on END,
      kajabi_purchase_id = CASE WHEN s.kajabi_purchase_id IS NOT DISTINCT FROM OLD.kajabi_purchase_id THEN NEW.kajabi_purchase_id ELSE s.kajabi_purchase_id END,
      event_id = CASE WHEN s.event_id IS NOT DISTINCT FROM OLD.event_id THEN NEW.event_id ELSE s.event_id END,
      kind = CASE WHEN s.kind IS NOT DISTINCT FROM OLD.kind THEN NEW.kind ELSE s.kind END,
      giver_member_id = CASE WHEN s.giver_member_id IS NOT DISTINCT FROM OLD.giver_member_id THEN NEW.giver_member_id ELSE s.giver_member_id END,
      in_exchange_for = CASE WHEN s.in_exchange_for IS NOT DISTINCT FROM OLD.in_exchange_for THEN NEW.in_exchange_for ELSE s.in_exchange_for END,
      note = CASE WHEN s.note IS NOT DISTINCT FROM OLD.note THEN NEW.note ELSE s.note END
    WHERE s.id = NEW.id;
  ELSE
    DELETE FROM public.sponsored_access s
     WHERE s.id = OLD.id
       AND (s.member_id, s.covers, s.starts_on, s.ends_on, s.kajabi_purchase_id, s.event_id, s.kind, s.giver_member_id, s.in_exchange_for, s.note)
           IS NOT DISTINCT FROM
           (OLD.member_id, OLD.covers, OLD.starts_on, OLD.ends_on, OLD.kajabi_purchase_id, OLD.event_id, OLD.kind, OLD.giver_member_id, OLD.in_exchange_for, OLD.note);
  END IF;

  DELETE FROM public.audit_log
   WHERE txid = txid_current() AND entity_type = 'supported_access'
     AND entity_id = CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END;
  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION public.mirror_supported_access_to_sponsored_access() IS
  'Temporary (20271207100000): copies each write to supported_access into sponsored_access while the code that writes supported_access may still be live. Dropped with supported_access (docs/TODO.md, "Drop the supported_access table").';
REVOKE ALL ON FUNCTION public.mirror_supported_access_to_sponsored_access() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER sponsored_access_mirror AFTER INSERT OR UPDATE OR DELETE ON public.supported_access
  FOR EACH ROW EXECUTE FUNCTION public.mirror_supported_access_to_sponsored_access();

COMMENT ON TABLE public.supported_access IS
  'Replaced by sponsored_access (20271207100000), which every write here is mirrored into until this table is dropped (docs/TODO.md, "Drop the supported_access table"). Read and written by nothing once that change is deployed. [id prefix: supa_]';

-- reprocess_members_atomic: the latest version (20271205100000_retire_status_overrides.sql) with Step 4 reading
-- sponsored_access.
CREATE OR REPLACE FUNCTION reprocess_members_atomic(
  new_data JSONB
) RETURNS void AS $$
BEGIN
  -- Step 1: Clean up stale duplicates created by previous email-change bug.
  -- Scenario: member X has (kajabi_id=ABC, email=old@x.com) and a stale dup Y
  -- has (kajabi_id=ABC, email=new@x.com) inserted by the old broken UPSERT.
  --
  -- For each such pair, we:
  --   a) Reassign Y's prickle_attendance and email aliases to X
  --   b) Delete Y so the UPDATE in Step 2 can safely set X's email to new@x.com.

  -- Step 1a: Reassign attendance from stale duplicates to the canonical member
  -- (the one whose email does NOT match the incoming data = still has old email)
  UPDATE prickle_attendance pa
  SET member_id = original.id
  FROM members stale
  JOIN members original
    ON original.kajabi_id = stale.kajabi_id
    AND original.id != stale.id
    AND original.email != stale.email  -- original still has old email
  JOIN jsonb_array_elements(new_data) nd ON TRUE
  WHERE pa.member_id = stale.id
    AND nd.value->>'kajabi_id' IS NOT NULL
    AND stale.kajabi_id = nd.value->>'kajabi_id'
    AND stale.email = nd.value->>'email';   -- stale has the NEW (incoming) email

  -- Step 1a': Same for email aliases.
  UPDATE member_email_aliases mea
  SET member_id = original.id
  FROM members stale
  JOIN members original
    ON original.kajabi_id = stale.kajabi_id
    AND original.id != stale.id
    AND original.email != stale.email
  JOIN jsonb_array_elements(new_data) nd ON TRUE
  WHERE mea.member_id = stale.id
    AND nd.value->>'kajabi_id' IS NOT NULL
    AND stale.kajabi_id = nd.value->>'kajabi_id'
    AND stale.email = nd.value->>'email';

  -- Step 1b: Now safe to delete the stale duplicate (no attendance left on it)
  DELETE FROM members m
  WHERE EXISTS (
    SELECT 1 FROM jsonb_array_elements(new_data) nd
    WHERE nd.value->>'kajabi_id' IS NOT NULL
      AND m.kajabi_id = nd.value->>'kajabi_id'
      AND m.email = nd.value->>'email'
  )
  AND EXISTS (
    SELECT 1 FROM members m2
    WHERE m2.kajabi_id = m.kajabi_id
      AND m2.id != m.id
  );

  -- Step 2-pre: Auto-alias the old email when a kajabi_id-matched member's
  -- email changes. Must run BEFORE Step 2 so m.email still holds the old
  -- value. If the old email was already an alias of someone else, it now
  -- belongs to this member (it was this member's own email).
  INSERT INTO member_email_aliases (member_id, canonical_email, alias_email, source)
  SELECT DISTINCT ON (lower(m.email))
    m.id,
    m.email,
    lower(m.email),
    'auto_detected'
  FROM members m
  JOIN jsonb_array_elements(new_data) nd(value)
    ON m.kajabi_id = nd.value->>'kajabi_id'
    AND nd.value->>'kajabi_id' IS NOT NULL
    AND lower(m.email) != lower(nd.value->>'email')
  ORDER BY lower(m.email), m.id
  ON CONFLICT (alias_email) DO UPDATE
    SET member_id = EXCLUDED.member_id;

  -- Step 2: Update existing members matched by kajabi_id (handles email changes).
  UPDATE members m
  SET
    email = nd.value->>'email',
    name = nd.value->>'name',
    joined_at = (nd.value->>'joined_at')::date,
    first_joined_at = (nd.value->>'first_joined_at')::date,
    most_recent_joined_at = (nd.value->>'most_recent_joined_at')::date,
    total_active_months = COALESCE((nd.value->>'total_active_months')::integer, 0),
    inactive_periods = NULLIF(nd.value->'inactive_periods', 'null'::jsonb),
    status = nd.value->>'status',
    is_trial = COALESCE((nd.value->>'is_trial')::boolean, false),
    has_trialed = COALESCE((nd.value->>'has_trialed')::boolean, false),
    plan = nd.value->>'plan',
    source = nd.value->>'source',
    staff_role = nd.value->>'staff_role',
    user_id = COALESCE((nd.value->>'user_id')::uuid, m.user_id),
    kajabi_id = nd.value->>'kajabi_id',
    stripe_customer_id = nd.value->>'stripe_customer_id',
    photo_url = nd.value->>'photo_url',
    bio = nd.value->>'bio',
    instagram_url = nd.value->>'instagram_url',
    facebook_url = nd.value->>'facebook_url',
    twitter_url = nd.value->>'twitter_url',
    kajabi_tags = ARRAY(SELECT jsonb_array_elements_text(COALESCE(nd.value->'kajabi_tags', '[]'::jsonb))),
    updated_at = NOW()
  FROM jsonb_array_elements(new_data) nd(value)
  WHERE m.kajabi_id = nd.value->>'kajabi_id'
    AND nd.value->>'kajabi_id' IS NOT NULL;

  -- Step 3: UPSERT remaining entries by email.
  -- Covers: staff members (kajabi_id IS NULL) and brand-new Kajabi contacts
  -- not yet present in the members table.
  INSERT INTO members (
    email, name, joined_at, first_joined_at, most_recent_joined_at, total_active_months, inactive_periods,
    status, is_trial, has_trialed, plan, source, staff_role, user_id,
    kajabi_id, stripe_customer_id,
    photo_url, bio, instagram_url, facebook_url, twitter_url, kajabi_tags
  )
  SELECT
    value->>'email',
    value->>'name',
    (value->>'joined_at')::date,
    (value->>'first_joined_at')::date,
    (value->>'most_recent_joined_at')::date,
    COALESCE((value->>'total_active_months')::integer, 0),
    NULLIF(value->'inactive_periods', 'null'::jsonb),
    value->>'status',
    COALESCE((value->>'is_trial')::boolean, false),
    COALESCE((value->>'has_trialed')::boolean, false),
    value->>'plan',
    value->>'source',
    value->>'staff_role',
    (value->>'user_id')::uuid,
    value->>'kajabi_id',
    value->>'stripe_customer_id',
    value->>'photo_url',
    value->>'bio',
    value->>'instagram_url',
    value->>'facebook_url',
    value->>'twitter_url',
    ARRAY(SELECT jsonb_array_elements_text(COALESCE(value->'kajabi_tags', '[]'::jsonb)))
  FROM jsonb_array_elements(new_data)
  WHERE value->>'kajabi_id' IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM members WHERE kajabi_id = value->>'kajabi_id'
     )
  ON CONFLICT (email) DO UPDATE SET
    name = EXCLUDED.name,
    joined_at = EXCLUDED.joined_at,
    first_joined_at = EXCLUDED.first_joined_at,
    most_recent_joined_at = EXCLUDED.most_recent_joined_at,
    total_active_months = EXCLUDED.total_active_months,
    inactive_periods = EXCLUDED.inactive_periods,
    status = EXCLUDED.status,
    is_trial = EXCLUDED.is_trial,
    has_trialed = EXCLUDED.has_trialed,
    plan = EXCLUDED.plan,
    source = EXCLUDED.source,
    staff_role = EXCLUDED.staff_role,
    user_id = COALESCE(EXCLUDED.user_id, members.user_id),
    kajabi_id = EXCLUDED.kajabi_id,
    stripe_customer_id = EXCLUDED.stripe_customer_id,
    photo_url = EXCLUDED.photo_url,
    bio = EXCLUDED.bio,
    instagram_url = EXCLUDED.instagram_url,
    facebook_url = EXCLUDED.facebook_url,
    twitter_url = EXCLUDED.twitter_url,
    kajabi_tags = EXCLUDED.kajabi_tags,
    updated_at = NOW();

  -- Step 4: A sponsored access membership period (sponsored_access: comped, gifted or scholarship)
  -- covering today, an Eastern day, forces status='active': someone else paid for the membership,
  -- which no Kajabi purchase shows. Both ends are inclusive. A membership paid directly in Stripe is
  -- not here: it comes from Bronze, so the members processing derives it in new_data above
  -- (src/lib/membership-coverage.ts). This replaced the old gift/direct_stripe status overrides.
  UPDATE members m
  SET status = 'active', updated_at = NOW()
  WHERE m.status IS DISTINCT FROM 'active'
    AND EXISTS (
      SELECT 1 FROM sponsored_access sa
      WHERE sa.member_id = m.id
        AND sa.covers = 'membership'
        AND (now() AT TIME ZONE public.org_timezone())::date BETWEEN sa.starts_on AND COALESCE(sa.ends_on, 'infinity'::date)
    );

  -- Step 4a: A currently-active program-cohort enrollment (member_program_enrollments
  -- + program_cohorts — see 20260903000000) forces status='active', the same
  -- way a sponsored access period does (Step 4). Placed before 4b (hiatus) so
  -- hiatus still wins via ordering, same as Step 4.
  UPDATE members m
  SET status = 'active', updated_at = NOW()
  WHERE m.status IS DISTINCT FROM 'active'
    AND EXISTS (
      SELECT 1 FROM member_program_enrollments mpe
      JOIN program_cohorts pc ON pc.id = mpe.cohort_id
      WHERE mpe.member_id = m.id
        AND now()::date BETWEEN pc.starts_at AND pc.expires_at
    );

  -- Step 4b: An active hiatus (member_hiatus_history) always forces
  -- on_hiatus, overriding whatever Step 4 (or 4a above) just set — hiatus is
  -- the more restrictive state, and running after them makes it win without
  -- needing a cross-table tie-break.
  UPDATE members m
  SET status = 'on_hiatus', updated_at = NOW()
  FROM member_hiatus_history hh
  WHERE hh.member_id = m.id
    AND current_date BETWEEN hh.start_date AND COALESCE(hh.end_date, 'infinity'::date)
    AND m.status IS DISTINCT FROM 'on_hiatus';

  -- Step 4c: A member whose program-cohort enrollment(s) have all lapsed
  -- (cohort expires_at in the past, none currently active) and who is still
  -- Kajabi-derived 'lead' becomes 'cancelled' rather than reverting to
  -- 'lead' — they had a real, bounded enrollment window and left, they
  -- were never "just a lead" who never subscribed. Analogous to old Step 4b
  -- for '180_program' overrides.
  UPDATE members m
  SET status = 'cancelled', updated_at = NOW()
  WHERE m.status = 'lead'
    AND EXISTS (
      SELECT 1 FROM member_program_enrollments mpe
      JOIN program_cohorts pc ON pc.id = mpe.cohort_id
      WHERE mpe.member_id = m.id
        AND pc.expires_at < now()::date
    )
    AND NOT EXISTS (
      SELECT 1 FROM member_program_enrollments mpe
      JOIN program_cohorts pc ON pc.id = mpe.cohort_id
      WHERE mpe.member_id = m.id
        AND now()::date BETWEEN pc.starts_at AND pc.expires_at
    );

  -- Step 4d: total_active_months is computed upstream (route.ts) purely from
  -- real Kajabi/Stripe subscription stints, which a one-time program-cohort
  -- purchase never produces — without this, a member Step 4a/4c just
  -- touched would show 0 active months forever. Derive it from elapsed time
  -- since each enrollment's cohort starts_at (capped at expires_at, so the
  -- count freezes at lapse rather than growing after the fact), same
  -- days/30 floored convention as computeMemberTenure
  -- (lib/member-tenure.ts). Takes the longest single enrollment window
  -- (not summed) — same semantics as the old single-override backfill.
  -- GREATEST guards against ever lowering a value a real stint already
  -- produced.
  UPDATE members m
  SET
    total_active_months = GREATEST(
      m.total_active_months,
      (
        -- pc.starts_at/expires_at are DATE, so this subtraction is already
        -- an integer day count (no EXTRACT(EPOCH ...) needed/valid here).
        SELECT MAX(FLOOR((LEAST(now()::date, pc.expires_at) - pc.starts_at) / 30.0))::integer
        FROM member_program_enrollments mpe
        JOIN program_cohorts pc ON pc.id = mpe.cohort_id
        WHERE mpe.member_id = m.id
          AND now()::date >= pc.starts_at
      )
    ),
    updated_at = NOW()
  WHERE EXISTS (
    SELECT 1 FROM member_program_enrollments mpe
    JOIN program_cohorts pc ON pc.id = mpe.cohort_id
    WHERE mpe.member_id = m.id
      AND now()::date >= pc.starts_at
  );

  -- Note: We do NOT delete members that aren't in new_data.
  -- This preserves historical data for members who left or were removed.
END;
$$ LANGUAGE plpgsql SET search_path = public;

COMMENT ON COLUMN public.members.inactive_periods IS 'DERIVED (reprocess members): dated cancel/resubscribe gaps between membership stints, [{start, end}] as YYYY-MM-DD, end null = still away. Coverage no Kajabi stint backs (programs, sponsored access, a membership paid directly in Stripe) closes a gap. Hiatus windows are not included (read live from member_hiatus_history). NULL = not computed yet.';

NOTIFY pgrst, 'reload schema';
