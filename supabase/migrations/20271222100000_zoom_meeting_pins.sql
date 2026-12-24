-- Staff can say "this Zoom meeting link belongs to this prickle" (docs/architecture/ZOOM_ACCOUNTS.md, "Pinning a Zoom link to a prickle").
-- Attendance processing used to match a Zoom meeting to prickles by time overlap alone, so a meeting in one room counted as attendance
-- at any prickle that ran at the same time in another. A pin is the explicit choice that fixes it: a pinned meeting attaches only to the
-- prickles it is pinned to, and a prickle with a pin attaches only to meetings pinned to it. Meetings and prickles with no pin match as before.
--
-- Expand only: one new table, nothing existing changes, so the code live during a deploy is unaffected (it has no pins to read).
-- The pin is keyed by Zoom's meeting id (the series: it names a link, not one occurrence), digits only, so it also holds for a meeting
-- of an account the Hub does not import yet. Prickle ids are stable across reprocessing, so a pin survives a rebuild and goes with its prickle.

set lock_timeout = '5s';

CREATE TABLE public.zoom_meeting_pins (
  id text PRIMARY KEY DEFAULT public.new_id('zpin'),
  zoom_meeting_id text NOT NULL CHECK (zoom_meeting_id ~ '^[0-9]{6,15}$'),
  prickle_id text NOT NULL REFERENCES public.prickles(id) ON DELETE CASCADE,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (zoom_meeting_id, prickle_id)
);

CREATE INDEX zoom_meeting_pins_prickle_id_idx ON public.zoom_meeting_pins (prickle_id);

COMMENT ON TABLE public.zoom_meeting_pins IS
  'LOCAL: an admin''s choice that a Zoom meeting link (Zoom''s meeting id, digits only) belongs to a prickle. Attendance matching then attaches a pinned meeting only to the prickles it is pinned to, and a pinned prickle only to meetings pinned to it. Tier 2: the id is never shown. [id prefix: zpin_]';

ALTER TABLE public.zoom_meeting_pins ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins read zoom_meeting_pins" ON public.zoom_meeting_pins
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
CREATE POLICY "Admins add zoom_meeting_pins" ON public.zoom_meeting_pins
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_admin()));
CREATE POLICY "Admins remove zoom_meeting_pins" ON public.zoom_meeting_pins
  FOR DELETE TO authenticated USING ((SELECT public.is_admin()));

REVOKE ALL ON public.zoom_meeting_pins FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, DELETE ON public.zoom_meeting_pins TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.zoom_meeting_pins TO service_role;

-- One audit entry per pin added or removed, written as the admin who did it (their own client). The server's own writes (a test, a
-- script, a prickle deleted with its pins) are not a person's action.
CREATE TRIGGER audit_row_change AFTER INSERT OR UPDATE OR DELETE ON public.zoom_meeting_pins
  FOR EACH ROW WHEN (auth.uid() IS NOT NULL)
  EXECUTE FUNCTION public.audit_row_change('zoom_meeting_pin', 'id');

-- The Activity Log names a pin entry by its prickle: audit_entity_label() as of 20271126100001, plus the 'zoom_meeting_pin' case
-- (the prickle's title, else its type's name).
CREATE OR REPLACE FUNCTION public.audit_entity_label(entity text, subject jsonb)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
    SELECT left(COALESCE(
        CASE entity
            WHEN 'member_badge' THEN (SELECT b.name FROM badge_types b WHERE b.id = (subject ->> 'badge_type_id'))
            WHEN 'event' THEN (SELECT e.title FROM community_event_details e WHERE e.id = (subject ->> 'id'))
            WHEN 'event_attendee' THEN (SELECT e.title FROM community_event_details e WHERE e.id = (subject ->> 'event_id'))
            WHEN 'event_photo' THEN (SELECT e.title FROM community_event_details e WHERE e.id = (subject ->> 'event_id'))
            WHEN 'segment_member' THEN (SELECT s.name FROM segments s WHERE s.id = (subject ->> 'segment_id'))
            WHEN 'feature_flag' THEN subject ->> 'feature_key'
            WHEN 'user_feature_preview' THEN subject ->> 'feature_key'
            WHEN 'feature_flag_segment' THEN
                concat_ws(' · ', subject ->> 'feature_key', (SELECT s.name FROM segments s WHERE s.id = (subject ->> 'segment_id')))
            WHEN 'program_cohort' THEN
                concat_ws(' · ', (SELECT p.name FROM programs p WHERE p.id = (subject ->> 'program_id')), subject ->> 'name')
            WHEN 'program_enrollment' THEN
                (SELECT concat_ws(' · ', p.name, c.name) FROM program_cohorts c JOIN programs p ON p.id = c.program_id
                  WHERE c.id = (subject ->> 'cohort_id')::uuid)
            WHEN 'prickle_schedule' THEN
                concat_ws(' · ', (SELECT t.name FROM prickle_types t WHERE t.id = (subject ->> 'type_id')), subject ->> 'month')
            WHEN 'prickle_host_vibe' THEN (SELECT t.name FROM prickle_types t WHERE t.id = (subject ->> 'type_id'))
            WHEN 'user_profile' THEN subject ->> 'email'
            WHEN 'user_role' THEN (SELECT up.email FROM user_profiles up WHERE up.id = (subject ->> 'user_id')::uuid)
            WHEN 'member_email_alias' THEN subject ->> 'alias_email'
            WHEN 'member_status_override' THEN subject ->> 'override_type'
            WHEN 'ignored_slack_user' THEN subject ->> 'user_id'
            WHEN 'quiz' THEN (SELECT l.title FROM course_lessons l WHERE l.id = (subject ->> 'lesson_id'))
            WHEN 'course_instructor' THEN (SELECT c.title FROM courses c WHERE c.id = (subject ->> 'course_id'))
            WHEN 'zoom_meeting_pin' THEN
                (SELECT COALESCE(NULLIF(p.title, ''), t.name) FROM prickles p LEFT JOIN prickle_types t ON t.id = p.type_id
                  WHERE p.id = (subject ->> 'prickle_id'))
        END,
        NULLIF(subject ->> 'title', ''), NULLIF(subject ->> 'name', ''),
        NULLIF(subject ->> 'alias', ''), NULLIF(subject ->> 'award_name', '')), 120);
$function$;

NOTIFY pgrst, 'reload schema';
