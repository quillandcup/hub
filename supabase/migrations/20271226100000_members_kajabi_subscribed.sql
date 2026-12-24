set lock_timeout = '5s';

-- Marketing consent from Kajabi (expand only): members.kajabi_subscribed is the contact's `subscribed` flag (whether the
-- contact opted in to marketing email; NULL = unknown, no Kajabi contact or never synced) and kajabi_subscribed_synced_at is
-- when Bronze last fetched that contact. Kajabi is the only record of who unsubscribed, so a marketing send must treat
-- anything but TRUE as "do not send". Kajabi does not expose the unsubscribe moment on the contact, so none is stored.
ALTER TABLE public.members
  ADD COLUMN IF NOT EXISTS kajabi_subscribed boolean,
  ADD COLUMN IF NOT EXISTS kajabi_subscribed_synced_at timestamptz;

COMMENT ON COLUMN public.members.kajabi_subscribed IS 'DERIVED (reprocess members): the Kajabi contact''s subscribed flag, i.e. opted in to marketing email. NULL = unknown (no Kajabi contact, or not synced yet); only TRUE means consent. Two Kajabi contacts merged into one member: FALSE if either is FALSE.';
COMMENT ON COLUMN public.members.kajabi_subscribed_synced_at IS 'DERIVED (reprocess members): when the Kajabi contact behind kajabi_subscribed was last imported into Bronze (kajabi_contacts.imported_at).';

-- reprocess_members_atomic: the latest version (20271214100000_membership_programs_only_in_reprocess.sql) with
-- kajabi_subscribed and kajabi_subscribed_synced_at threaded through Step 2 (UPDATE) and Step 3 (INSERT and ON CONFLICT).
-- Nothing else in the function changes.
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
    kajabi_subscribed = (nd.value->>'kajabi_subscribed')::boolean,
    kajabi_subscribed_synced_at = (nd.value->>'kajabi_subscribed_synced_at')::timestamptz,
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
    photo_url, bio, instagram_url, facebook_url, twitter_url, kajabi_tags,
    kajabi_subscribed, kajabi_subscribed_synced_at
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
    ARRAY(SELECT jsonb_array_elements_text(COALESCE(value->'kajabi_tags', '[]'::jsonb))),
    (value->>'kajabi_subscribed')::boolean,
    (value->>'kajabi_subscribed_synced_at')::timestamptz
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
    kajabi_subscribed = EXCLUDED.kajabi_subscribed,
    kajabi_subscribed_synced_at = EXCLUDED.kajabi_subscribed_synced_at,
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
      JOIN programs p ON p.id = pc.program_id AND p.includes_membership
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
      JOIN programs p ON p.id = pc.program_id AND p.includes_membership
      WHERE mpe.member_id = m.id
        AND pc.expires_at < now()::date
    )
    AND NOT EXISTS (
      SELECT 1 FROM member_program_enrollments mpe
      JOIN program_cohorts pc ON pc.id = mpe.cohort_id
      JOIN programs p ON p.id = pc.program_id AND p.includes_membership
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
        JOIN programs p ON p.id = pc.program_id AND p.includes_membership
        WHERE mpe.member_id = m.id
          AND now()::date >= pc.starts_at
      )
    ),
    updated_at = NOW()
  WHERE EXISTS (
    SELECT 1 FROM member_program_enrollments mpe
    JOIN program_cohorts pc ON pc.id = mpe.cohort_id
    JOIN programs p ON p.id = pc.program_id AND p.includes_membership
    WHERE mpe.member_id = m.id
      AND now()::date >= pc.starts_at
  );

  -- Note: We do NOT delete members that aren't in new_data.
  -- This preserves historical data for members who left or were removed.
END;
$$ LANGUAGE plpgsql SET search_path = public;

NOTIFY pgrst, 'reload schema';
