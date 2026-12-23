-- Kajabi's sent email broadcasts and what each recipient did with them (docs/product/KAJABI_EMAIL_IMPORT.md).
-- Neither is in Kajabi's public API: `scripts/kajabi-email-broadcasts.ts` records them from a logged-in admin
-- session (like the course content capture) into Bronze. Two uses: the layouts the team really sends feed the
-- layout presets of the broadcast editor, and each member's history (sent, opened, clicked, bounced,
-- unsubscribed) is projected into member_activities (source 'kajabi').
--
-- Expand only: new tables and one partial index; nothing existing changes. Service role only: the events hold
-- recipients' addresses, the broadcasts hold the emails' text. Natural keys, no generated ids, never exposed.

set lock_timeout = '5s';

CREATE TABLE bronze.kajabi_email_broadcasts (
  -- Kajabi's id of the broadcast (the id in /admin/email_broadcasts/<id>).
  kajabi_id text PRIMARY KEY,
  -- Kajabi's id of the campaign row that wraps it in the list (what the stats call is keyed by).
  campaign_kajabi_id text,
  -- The internal name staff gave it in Kajabi.
  title text,
  subject text,
  preview_text text,
  status text NOT NULL,
  -- The list's own words ("Sent December 15, 2026 09:12 AM") and the instant read from them. The admin shows a
  -- wall-clock time with no zone; it is read in the org's zone (docs/product/KAJABI_EMAIL_IMPORT.md).
  sent_label text,
  sent_at timestamptz,
  -- Kajabi's counts as the list reported them (sent, opened, clicked, unsubscribed).
  stats jsonb,
  -- The email as Kajabi renders it (HTML, the same markup recipients get), and its hash.
  body_html text,
  body_html_hash text,
  -- Over what changes the broadcast's content (subject, preview text, sent time, body): the unchanged check.
  content_hash text NOT NULL,
  -- The responses as they came, without their expiring links.
  raw_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  -- Set when a complete listing no longer has the broadcast.
  deleted_at timestamptz
);

COMMENT ON TABLE bronze.kajabi_email_broadcasts IS
  'Bronze: Kajabi email broadcasts that were sent, recorded from the admin by scripts/kajabi-email-broadcasts.ts. Subject, preview text and the rendered email body (staff-written text). Service role only.';

ALTER TABLE bronze.kajabi_email_broadcasts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bronze.kajabi_email_broadcasts FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON bronze.kajabi_email_broadcasts TO service_role;

CREATE TABLE bronze.kajabi_email_events (
  broadcast_kajabi_id text NOT NULL,
  -- The recipient's address, lower-cased: how the Silver projection finds the member.
  email text NOT NULL,
  kajabi_contact_id text,
  -- sent, delivered, opened, clicked, bounced or unsubscribed.
  event_type text NOT NULL CHECK (event_type IN ('sent', 'delivered', 'opened', 'clicked', 'bounced', 'unsubscribed')),
  -- A clicked link without query string or fragment; '' for the other types. Part of the key: one row per link.
  link text NOT NULL DEFAULT '',
  occurred_at timestamptz NOT NULL,
  -- True when Kajabi gave no time for this event itself (its recipient list shows only a person's latest
  -- activity), so occurred_at is the nearest time it does give. Never shown as exact.
  time_approximate boolean NOT NULL DEFAULT false,
  -- Clicks on that link by this recipient, for a clicked row.
  click_count integer,
  captured_at timestamptz NOT NULL DEFAULT now(),
  -- Over what the event says (time, approximation, count): the unchanged check.
  content_hash text NOT NULL,
  -- Set when a complete capture of the broadcast no longer lists the event.
  deleted_at timestamptz,
  PRIMARY KEY (broadcast_kajabi_id, email, event_type, link)
);

CREATE INDEX kajabi_email_events_email_idx ON bronze.kajabi_email_events (email);

COMMENT ON TABLE bronze.kajabi_email_events IS
  'Bronze: what each recipient did with a Kajabi broadcast (sent, delivered, opened, clicked, bounced, unsubscribed), from the admin report pages. Holds recipients'' addresses (personal data). Service role only.';

ALTER TABLE bronze.kajabi_email_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bronze.kajabi_email_events FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON bronze.kajabi_email_events TO service_role;

-- Rebuilding one broadcast's timeline rows (delete by related_id, insert again) without scanning the table.
CREATE INDEX idx_member_activities_kajabi_related
  ON public.member_activities (related_id)
  WHERE source = 'kajabi';
