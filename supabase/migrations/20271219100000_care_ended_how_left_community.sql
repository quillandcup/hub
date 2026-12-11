-- A care plan can end because the member left the community ("left_community"). The list is the CHECK on
-- care_engagements.ended_how and CARE_ENDED_HOW in src/lib/care-values.ts: change them together.
-- Widening only: every value the old check allowed is still allowed, so the code live during the deploy keeps working.
set lock_timeout = '5s';

ALTER TABLE public.care_engagements
  ADD CONSTRAINT care_engagements_ended_how_values
  CHECK (ended_how IN ('back_in_community', 'no_reply', 'handed_off', 'ran_its_course', 'renewed', 'left_community')) NOT VALID;

ALTER TABLE public.care_engagements VALIDATE CONSTRAINT care_engagements_ended_how_values;

-- Approved ban-drop-constraint ignore: the old CHECK is a subset of the new one added above, so no guarantee is lost.
-- squawk-ignore ban-drop-constraint
ALTER TABLE public.care_engagements DROP CONSTRAINT care_engagements_ended_how_check;
